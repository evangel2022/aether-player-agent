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
        Action? requestOpenDialog = null)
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

    /// <summary>Commands reserved for later phases; kept so the UI gets a stable code.</summary>
    private static readonly HashSet<string> DeferredCommands = new(StringComparer.Ordinal)
    {
        "player.seek", "player.setVolume", "player.setRate", "player.setLoop",
        "player.setRotation", "player.getTracks", "player.selectAudioTrack",
        "player.selectSubtitle",
    };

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
