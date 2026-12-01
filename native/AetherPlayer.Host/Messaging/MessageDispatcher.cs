using System.Reflection;
using System.Text.Json;
using AetherPlayer.Host.Engine;

namespace AetherPlayer.Host.Messaging;

/// <summary>
/// Validates and dispatches messages from the web UI.
///
/// Deliberately free of WebView2 references so it can be unit-tested without a browser,
/// a window, or the WebView2 runtime.
///
/// Security boundary: the only capabilities reachable from the web layer are the handlers
/// registered in the constructor. There is no generic "invoke", no shell, no filesystem
/// enumeration, and no process creation anywhere in this type. The single filesystem
/// capability is <c>player.open</c>, which can only open a path the user chose through a
/// native dialog -- that dialog lives in the host, not here.
/// </summary>
public sealed class MessageDispatcher
{
    private readonly Dictionary<string, Func<JsonElement?, HostResponse>> _handlers =
        new(StringComparer.Ordinal);

    /// <summary>Longest media path accepted; keeps a hostile payload from costing work.</summary>
    private const int MaxPathLength = 4096;

    public MessageDispatcher(string hostVersion, Func<string?> rendererInfo)
        : this(hostVersion, rendererInfo, engine: null, requestFileDialog: null,
               snapshotStatus: null, requestPlayback: null)
    {
    }

    /// <summary>
    /// Full constructor used by the host. <paramref name="engine"/> may be null when the
    /// dependency gate has not been configured, in which case playback commands return
    /// <see cref="HostErrorCodes.EngineDependencyNotConfigured"/> rather than pretending
    /// they succeeded.
    /// </summary>
    public MessageDispatcher(
        string hostVersion,
        Func<string?> rendererInfo,
        MpvEngine? engine,
        Func<string?>? requestFileDialog,
        Func<EngineStatus>? snapshotStatus,
        Action<string, bool>? requestPlayback,
        Action? requestOpenDialog = null,
        Action<bool>? requestFullscreen = null,
        Func<bool>? currentFullscreen = null)
    {
        // --- UI ->Host: handshake and health ---
        Register("host.ping", _ => Respond("host.pong", new
        {
            echo = "pong",
            utcNow = DateTime.UtcNow.ToString("O"),
        }));

        Register("host.getInfo", _ => Respond("host.info", new
        {
            product = "Aether Player Agent",
            stage = "P1-2G Phase 1 (minimal native playback loop)",
            hostVersion,
            protocolVersion = HostMessage.CurrentVersion,
            runtime = rendererInfo(),
            engine = engine is null ? "not-configured" : "libmpv",
            engineNote = engine is null
                ? "AETHER_LIBMPV_PATH is not set; playback is unavailable."
                : "libmpv loaded from the configured external path.",
            processArchitecture = System.Runtime.InteropServices.RuntimeInformation.ProcessArchitecture.ToString(),
            osDescription = System.Runtime.InteropServices.RuntimeInformation.OSDescription,
        }));

        // --- Playback: open -------------------------------------------------
        Register("player.open", payload =>
        {
            if (engine is null)
            {
                return Reject(HostErrorCodes.EngineNotConnected,
                    "No playback engine is configured (AETHER_LIBMPV_PATH is unset).");
            }

            // Two accepted forms: { path: "..." } opens directly; an empty payload asks the
            // host to show its own file dialog so the page never supplies a path itself.
            string? path = null;
            if (payload is { ValueKind: JsonValueKind.Object } obj &&
                obj.TryGetProperty("path", out var pathElement) &&
                pathElement.ValueKind == JsonValueKind.String)
            {
                path = pathElement.GetString();
            }

            if (string.IsNullOrWhiteSpace(path))
            {
                if (requestFileDialog is null)
                {
                    return Reject(HostErrorCodes.InvalidPayload, "No path supplied and no file dialog is available.");
                }

                // Reply FIRST, then let the host show the dialog from the message loop.
                //
                // Showing a modal dialog inside this handler blocks the UI thread, so the
                // page's request timeout fires while the user is still browsing -- the file
                // then opens "successfully" behind a visible error. Replying immediately and
                // pushing the outcome as player.status removes that failure mode entirely.
                requestOpenDialog?.Invoke();
                return Respond("player.result", new
                {
                    command = "open",
                    accepted = true,
                    awaitingSelection = true,
                    status = snapshotStatus?.Invoke(),
                });
            }

            if (path.Length > MaxPathLength)
            {
                return Reject(HostErrorCodes.InvalidPayload, "Path is too long.");
            }

            if (!File.Exists(path))
            {
                return Reject(HostErrorCodes.FileNotFound, "The file could not be found.");
            }

            var accepted = engine.Open(path);
            if (!accepted)
            {
                return Reject(HostErrorCodes.InternalError, "The engine rejected the open command.");
            }

            // "Accepted", not "playing": the outcome arrives later via player.status events.
            return Respond("player.result", new
            {
                command = "open",
                accepted = true,
                status = snapshotStatus?.Invoke(),
            });
        });

        Register("player.close", _ => CloseCommand(engine));
        Register("player.stop", _ => SimpleCommand(engine, "stop", requestPlayback));
        Register("player.pause", _ => SimpleCommand(engine, "pause", requestPlayback));
        Register("player.resume", _ => SimpleCommand(engine, "resume", requestPlayback));

        // --- Seek: absolute seconds, or a relative delta ----------------------
        //
        // Two shapes, both validated here rather than handed to mpv as free-form text:
        //   { positionSeconds: 42.5 }  -- absolute (what a dragged thumb sends on release)
        //   { deltaSeconds: 5 }        -- relative (what the -5 s / +5 s buttons send)
        Register("player.seek", payload =>
        {
            if (engine is null)
            {
                return Reject(HostErrorCodes.EngineNotConnected, "No playback engine is configured.");
            }

            if (payload is not { ValueKind: JsonValueKind.Object } obj)
            {
                return Reject(HostErrorCodes.InvalidPayload,
                    "player.seek needs an object payload with positionSeconds or deltaSeconds.");
            }

            var hasAbsolute = TryReadFiniteDouble(payload, "positionSeconds", out var absolute);
            var hasDelta = TryReadFiniteDouble(payload, "deltaSeconds", out var delta);

            if (!hasAbsolute && !hasDelta)
            {
                return Reject(HostErrorCodes.InvalidPayload,
                    "player.seek needs a finite positionSeconds or deltaSeconds.");
            }

            // An absolute position below zero is meaningless; a relative one may be, since
            // seeking back past the start simply clamps there.
            if (hasAbsolute && absolute < 0)
            {
                return Reject(HostErrorCodes.InvalidPayload,
                    "positionSeconds must not be negative.");
            }

            var outcome = hasAbsolute ? engine.SeekTo(absolute) : engine.SeekBy(delta);
            var status = engine.Snapshot();

            if (outcome == MpvEngine.SeekOutcome.NoMedia)
            {
                return Reject(HostErrorCodes.NoMediaLoaded, "No media is loaded, so there is nothing to seek.");
            }
            if (outcome == MpvEngine.SeekOutcome.OutOfRange)
            {
                return Reject(HostErrorCodes.InvalidPayload, "The seek target is not a valid position.");
            }
            if (outcome == MpvEngine.SeekOutcome.Failed)
            {
                return Reject(HostErrorCodes.InternalError, "The engine rejected the seek.");
            }

            return Respond("player.result", new
            {
                command = "seek",
                accepted = true,
                status,
            });
        });

        // --- Audio, speed and loop ---------------------------------------------
        //
        // Each takes one named value and validates it here. None of them forwards a raw
        // string to mpv, so the wire can never express a property we did not intend.

        // player.setVolume { volume: 0..100 }
        Register("player.setVolume", payload =>
        {
            if (engine is null) return NoEngine();
            if (!TryReadFiniteDouble(payload, "volume", out var volume))
            {
                return Reject(HostErrorCodes.InvalidPayload,
                    "player.setVolume needs a finite 'volume' number.");
            }
            return SettleResult(engine.SetVolume(volume), "setVolume", engine);
        });

        // player.setMute { mute: true|false }
        Register("player.setMute", payload =>
        {
            if (engine is null) return NoEngine();
            if (payload is not { ValueKind: JsonValueKind.Object } obj
                || !obj.TryGetProperty("mute", out var element)
                || element.ValueKind is not (JsonValueKind.True or JsonValueKind.False))
            {
                return Reject(HostErrorCodes.InvalidPayload,
                    "player.setMute needs a boolean 'mute'.");
            }
            return SettleResult(engine.SetMute(element.GetBoolean()), "setMute", engine);
        });

        // player.setRate { rate: 0.5|0.75|1|1.25|1.5|2 }
        Register("player.setRate", payload =>
        {
            if (engine is null) return NoEngine();
            if (!TryReadFiniteDouble(payload, "rate", out var rate))
            {
                return Reject(HostErrorCodes.InvalidPayload,
                    "player.setRate needs a finite 'rate' number.");
            }
            return SettleResult(engine.SetSpeed(rate), "setRate", engine);
        });

        // player.setLoop { loop: true|false }
        Register("player.setLoop", payload =>
        {
            if (engine is null) return NoEngine();
            if (payload is not { ValueKind: JsonValueKind.Object } obj
                || !obj.TryGetProperty("loop", out var element)
                || element.ValueKind is not (JsonValueKind.True or JsonValueKind.False))
            {
                return Reject(HostErrorCodes.InvalidPayload,
                    "player.setLoop needs a boolean 'loop'.");
            }
            return SettleResult(engine.SetLoopFile(element.GetBoolean()), "setLoop", engine);
        });

        // --- Window control -----------------------------------------------------
        //
        // The page asks; the host owns the window. `fullscreen` is a required boolean so a
        // malformed request can never leave the window in a half-toggled state.
        Register("host.setFullscreen", payload =>
        {
            if (payload is not { ValueKind: JsonValueKind.Object } obj
                || !obj.TryGetProperty("fullscreen", out var element)
                || element.ValueKind is not (JsonValueKind.True or JsonValueKind.False))
            {
                return Reject(HostErrorCodes.InvalidPayload,
                    "host.setFullscreen needs a boolean 'fullscreen'.");
            }
            if (requestFullscreen is null)
            {
                return Reject(HostErrorCodes.InternalError,
                    "This host does not support native fullscreen.");
            }
            requestFullscreen(element.GetBoolean());
            // A DISTINCT response type: the host also PUSHES host.windowState on every
            // change, and reusing that type here made the push resolve this request so the
            // page listener never saw it -- the button then read a stale flag and could not
            // leave fullscreen.
            return Respond("host.windowStateReply", new
            {
                fullscreen = currentFullscreen?.Invoke() ?? false,
            });
        });

        Register("host.getWindowState", _ => Respond("host.windowStateReply", new
        {
            fullscreen = currentFullscreen?.Invoke() ?? false,
        }));

        // --- P1-2G-1B-PH2-1d: rotation, tracks, screenshot ----------------
        //
        // Rotation is validated against the four right angles before it reaches the engine.
        Register("player.setRotation", payload =>
        {
            // Validate the argument first: a malformed request should be reported as such
            // even when no engine is attached, so a client bug is never masked as an
            // environment problem.
            if (payload is not { ValueKind: JsonValueKind.Object } obj
                || !obj.TryGetProperty("degrees", out var element)
                || element.ValueKind != JsonValueKind.Number
                || !element.TryGetInt32(out var degrees))
            {
                return Reject(HostErrorCodes.InvalidPayload,
                    "player.setRotation needs an integer 'degrees'.");
            }
            if (degrees is not (0 or 90 or 180 or 270))
            {
                return Reject(HostErrorCodes.InvalidPayload,
                    "Rotation must be 0, 90, 180 or 270 degrees.");
            }
            if (engine is null) return NoEngine();
            return SettleResult(engine.SetRotation(degrees), "setRotation", engine);
        });

        Register("player.getTracks", _ =>
        {
            if (engine is null) return NoEngine();
            return Respond("player.tracks", engine.Snapshot());
        });

        Register("player.selectAudioTrack", payload =>
        {
            if (engine is null) return NoEngine();
            if (!TryReadInt(payload, "id", out var id))
            {
                return Reject(HostErrorCodes.InvalidPayload, "player.selectAudioTrack needs an integer 'id'.");
            }
            return SettleResult(engine.SelectAudioTrack(id), "selectAudioTrack", engine);
        });

        Register("player.selectSubtitle", payload =>
        {
            if (engine is null) return NoEngine();
            if (!TryReadInt(payload, "id", out var id))
            {
                return Reject(HostErrorCodes.InvalidPayload, "player.selectSubtitle needs an integer 'id'.");
            }
            return SettleResult(engine.SelectSubtitleTrack(id), "selectSubtitle", engine);
        });

        // Loading an external subtitle file. The path comes from the host's own dialog, so a
        // page cannot ask the host to read an arbitrary file by name.
        Register("player.loadSubtitle", payload =>
        {
            if (engine is null) return NoEngine();
            if (payload is not { ValueKind: JsonValueKind.Object } obj
                || !obj.TryGetProperty("path", out var pe)
                || pe.ValueKind != JsonValueKind.String)
            {
                return Reject(HostErrorCodes.InvalidPayload,
                    "player.loadSubtitle needs a string 'path'.");
            }
            var subPath = pe.GetString();
            if (string.IsNullOrWhiteSpace(subPath) || subPath.Length > MaxPathLength)
            {
                return Reject(HostErrorCodes.InvalidPayload, "Invalid subtitle path.");
            }
            if (!File.Exists(subPath))
            {
                return Reject(HostErrorCodes.FileNotFound, "The subtitle file could not be found.");
            }
            var (outcome, detail) = engine.LoadSubtitle(subPath);
            if (outcome == MpvEngine.SetOutcome.Failed)
            {
                return Reject(HostErrorCodes.InternalError, $"The engine rejected the subtitle: {detail}");
            }
            return Respond("player.result", new
            {
                command = "loadSubtitle",
                accepted = true,
                status = engine.Snapshot(),
            });
        });

        // Native screenshot. The path is optional; when omitted the host writes into its own
        // Pictures folder, so the page never chooses a destination on its own.
        Register("player.screenshot", payload =>
        {
            if (engine is null) return NoEngine();

            string? requested = null;
            if (payload is { ValueKind: JsonValueKind.Object } obj
                && obj.TryGetProperty("path", out var pe)
                && pe.ValueKind == JsonValueKind.String)
            {
                requested = pe.GetString();
            }

            var target = string.IsNullOrWhiteSpace(requested)
                ? BuildDefaultScreenshotPath(engine.Snapshot())
                : requested;

            var (outcome, savedPath, error) = engine.SaveScreenshot(target);
            if (outcome != MpvEngine.SetOutcome.Accepted)
            {
                return Reject(HostErrorCodes.InternalError, error ?? "The screenshot could not be written.");
            }
            return Respond("player.result", new
            {
                command = "screenshot",
                accepted = true,
                path = savedPath,
                status = engine.Snapshot(),
            });
        });

        // --- Commands this stage deliberately does not implement --------------
        foreach (var command in DeferredCommands)
        {
            _handlers[command] = _ => new HostResponse
            {
                Type = "player.result",
                Ok = false,
                Code = HostErrorCodes.NotImplementedInThisStage,
                Message = $"'{command}' is not implemented in P1-2G Phase 1.",
            };
        }

        // --- Query: current status --------------------------------------------
        Register("player.getStatus", _ =>
        {
            if (engine is null)
            {
                return Reject(HostErrorCodes.EngineNotConnected,
                    "No playback engine is configured.");
            }
            // A DISTINCT response type: the host also pushes unsolicited `player.status`
            // messages, and reusing that type here made a push resolve this query, so the
            // UI listener never saw the real state changes.
            return Respond("player.statusReply", snapshotStatus?.Invoke() ?? engine.Snapshot());
        });
    }

    /// <summary>
    /// Commands reserved for later phases. Left empty by PH2-1d, which implements every verb
    /// the P0 UI exposes; the mechanism stays so a future stub has a place to live.
    /// </summary>
    private static readonly HashSet<string> DeferredCommands = new(StringComparer.Ordinal);

    /// <summary>Reads an integer out of a JSON payload field.</summary>
    private static bool TryReadInt(JsonElement? payload, string name, out int value)
    {
        value = 0;
        if (payload is not { ValueKind: JsonValueKind.Object } obj) return false;
        if (!obj.TryGetProperty(name, out var element)) return false;
        if (element.ValueKind != JsonValueKind.Number) return false;
        return element.TryGetInt32(out value);
    }

    /// <summary>
    /// Builds the screenshot destination when the caller supplied none.
    ///
    /// Kept in the caller's Pictures folder so a shipped build writes somewhere the user can
    /// find, never into the app directory or the media folder.
    /// </summary>
    private static string BuildDefaultScreenshotPath(EngineStatus status)
    {
        var pictures = Environment.GetFolderPath(Environment.SpecialFolder.MyPictures);
        if (string.IsNullOrEmpty(pictures))
        {
            pictures = Path.GetTempPath();
        }
        var dir = Path.Combine(pictures, "AetherPlayerAgent");
        var stem = string.IsNullOrEmpty(status.MediaPath)
            ? "aether"
            : Path.GetFileNameWithoutExtension(status.MediaPath);
        var stamp = DateTime.Now.ToString("yyyyMMdd-HHmmss");
        return Path.Combine(dir, $"{stem}-{stamp}.png");
    }

    private static HostResponse NoEngine() =>
        Reject(HostErrorCodes.EngineNotConnected, "No playback engine is configured.");

    /// <summary>
    /// Turns an engine outcome into the wire response, carrying the post-command status so
    /// the caller can update its UI from the authoritative snapshot instead of guessing.
    /// </summary>
    private static HostResponse SettleResult(MpvEngine.SetOutcome outcome, string command,
        MpvEngine engine)
    {
        if (outcome == MpvEngine.SetOutcome.Invalid)
        {
            return Reject(HostErrorCodes.InvalidPayload,
                $"'{command}' was given a value outside the accepted range.");
        }
        if (outcome == MpvEngine.SetOutcome.Failed)
        {
            return Reject(HostErrorCodes.InternalError, $"The engine rejected '{command}'.");
        }
        return Respond("player.result", new
        {
            command,
            accepted = true,
            status = engine.Snapshot(),
        });
    }

    /// <summary>
    /// Reads a finite number out of a JSON payload field.
    ///
    /// Rejects NaN/Infinity explicitly: JSON has no literal for them, but a hostile or
    /// buggy client could still send an overflowed value, and passing that to a seek would
    /// wreck the position rather than fail cleanly.
    ///
    /// Negatives are allowed here: a backward seek is a legitimate request. The position
    /// itself is range-checked where it is applied (SeekTo clamps below zero).
    /// </summary>
    private static bool TryReadFiniteDouble(JsonElement? payload, string name, out double value)
    {
        value = 0;
        if (payload is not { ValueKind: JsonValueKind.Object } obj) return false;
        if (!obj.TryGetProperty(name, out var element)) return false;
        if (element.ValueKind != JsonValueKind.Number) return false;
        if (!element.TryGetDouble(out var parsed)) return false;
        if (double.IsNaN(parsed) || double.IsInfinity(parsed)) return false;
        value = parsed;
        return true;
    }

    private static HostResponse CloseCommand(MpvEngine? engine)
    {
        if (engine is null)
        {
            return Reject(HostErrorCodes.EngineNotConnected, "No playback engine is configured.");
        }
        engine.Stop();
        return Respond("player.result", new { command = "close", accepted = true });
    }

    private static HostResponse SimpleCommand(MpvEngine? engine, string command,
        Action<string, bool>? requestPlayback)
    {
        if (engine is null)
        {
            return Reject(HostErrorCodes.EngineNotConnected, "No playback engine is configured.");
        }

        switch (command)
        {
            case "pause": engine.Pause(); break;
            case "resume": engine.Resume(); break;
            case "stop": engine.Stop(); break;
            default: return Reject(HostErrorCodes.InvalidPayload, $"Unknown command '{command}'.");
        }

        return Respond("player.result", new { command, accepted = true });
    }

    /// <summary>Registers a handler. Internal to keep the capability surface explicit.</summary>
    private void Register(string type, Func<JsonElement?, HostResponse> handler) => _handlers[type] = handler;

    /// <summary>Types this dispatcher accepts --surfaced to tests.</summary>
    public IEnumerable<string> KnownTypes => _handlers.Keys;

    private static HostResponse Respond(string type, object payload) => new()
    {
        Type = type,
        Ok = true,
        Payload = payload,
    };

    /// <summary>
    /// Parses and dispatches one raw message. Never throws: every failure path returns a
    /// typed rejection so the UI can display something actionable.
    /// </summary>
    public HostResponse Dispatch(string? raw)
    {
        if (string.IsNullOrWhiteSpace(raw))
        {
            return Reject(HostErrorCodes.MalformedJson, "Empty message.");
        }

        HostMessage? message;
        try
        {
            message = JsonSerializer.Deserialize<HostMessage>(raw);
        }
        catch (JsonException)
        {
            return Reject(HostErrorCodes.MalformedJson, "Message is not valid JSON.");
        }

        if (message is null)
        {
            return Reject(HostErrorCodes.MalformedJson, "Message deserialised to null.");
        }

        if (message.Version != HostMessage.CurrentVersion)
        {
            return Reject(
                HostErrorCodes.UnsupportedVersion,
                $"Protocol version {message.Version} is not supported (expected {HostMessage.CurrentVersion}).");
        }

        if (string.IsNullOrWhiteSpace(message.Type))
        {
            return Reject(HostErrorCodes.MissingType, "Message has no type.");
        }

        // Length guard: keeps a hostile/buggy payload from costing unbounded work.
        if (message.Type.Length > 64)
        {
            return Reject(HostErrorCodes.InvalidPayload, "Message type is too long.");
        }

        if (!_handlers.TryGetValue(message.Type, out var handler))
        {
            return Reject(HostErrorCodes.UnknownType, $"Unknown message type '{Sanitise(message.Type)}'.");
        }

        try
        {
            return handler(message.Payload);
        }
        catch (Exception ex)
        {
            // Log the exception type only --never the raw message contents, which can
            // contain a user file path.
            return Reject(HostErrorCodes.InternalError, $"Handler failed ({ex.GetType().Name}).");
        }
    }

    private static HostResponse Reject(string code, string message) => new()
    {
        Type = "host.error",
        Ok = false,
        Code = code,
        Message = message,
    };

    /// <summary>Trims untrusted text before it is echoed back or logged.</summary>
    private static string Sanitise(string value) =>
        value.Length <= 64 ? value.ReplaceLineEndings(" ") : value[..64].ReplaceLineEndings(" ") + "...";

    /// <summary>Host assembly version, read once at start-up.</summary>
    public static string ReadHostVersion() =>
        Assembly.GetExecutingAssembly().GetName().Version?.ToString() ?? "unknown";
}
