using System.Runtime.InteropServices;
using AetherPlayer.Host.Engine;
using AetherPlayer.Host.Messaging;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

namespace AetherPlayer.Host;

/// <summary>
/// The native application window: a WebView2 control filling a WinForms form, on top of a
/// native video child window that libmpv renders into, plus the bidirectional message
/// channel to the P0 UI.
///
/// Layering (bottom to top):
///   form background  ->  native video HWND (libmpv 'wid')  ->  WebView2 (transparent page)
///
/// The page is transparent so the video underneath is visible; the P0 control bar still
/// paints normally because its own background is opaque.
/// </summary>
public sealed class HostForm : Form
{
    private const string WebMessagePrefix = "aether:";
    private const int MinWidth = 800;
    private const int MinHeight = 560;

    /// <summary>Environment variable naming the external libmpv DLL to load.</summary>
    public const string LibmpvPathVariable = "AETHER_LIBMPV_PATH";

    /// <summary>Optional companion variable pinning the expected DLL hash.</summary>
    public const string LibmpvHashVariable = "AETHER_LIBMPV_SHA256";

    private readonly WebView2 _webView;
    private readonly MessageDispatcher _dispatcher;
    private readonly VideoHost _videoHost = new();
    private readonly MpvEngine _engine = new();
    private EventPump? _pump;
    private readonly Label _errorLabel;
    private bool _initialized;
    private string? _uiRoot;

    public HostForm()
    {
        // Transparent background so the native video surface below shows through. The
        // previous opaque value (5,6,10) completely hid the video -- measured in P1-2E:
        // 1 distinct colour with the opaque host vs 310 with a transparent one.
        _webView = new WebView2
        {
            Dock = DockStyle.Fill,
            DefaultBackgroundColor = Color.Transparent,
        };

        _dispatcher = new MessageDispatcher(
            MessageDispatcher.ReadHostVersion(),
            () => _webView.CoreWebView2?.Environment.BrowserVersionString ?? "unavailable",
            _engine,
            requestFileDialog: ChooseMediaFile,
            snapshotStatus: () => _engine.Snapshot(),
            requestPlayback: null,
            requestOpenDialog: RequestOpenDialog,
            requestFullscreen: SetNativeFullscreen,
            currentFullscreen: () => _isFullscreen);

        Text = "Aether Player Agent";
        StartPosition = FormStartPosition.CenterScreen;
        MinimumSize = new Size(MinWidth, MinHeight);
        ClientSize = new Size(1280, 800);
        BackColor = Color.FromArgb(5, 6, 10);
        DoubleBuffered = true;
        AutoScaleMode = AutoScaleMode.Dpi;

        _errorLabel = new Label
        {
            Dock = DockStyle.Fill,
            ForeColor = Color.FromArgb(255, 180, 180),
            BackColor = Color.FromArgb(48, 20, 24),
            TextAlign = ContentAlignment.MiddleCenter,
            Font = new Font("Segoe UI", 11F),
            Padding = new Padding(24),
            Visible = false,
        };

        // Order matters for Z-order: video first (bottom), WebView2 second (top).
        Controls.Add(_webView);
        Controls.Add(_errorLabel);

        _engine.StatusChanged += OnEngineStatusChanged;
        _engine.Diagnostic += line => MessageLog.Add(line);

        Load += OnFormLoad;
        FormClosed += OnFormClosed;
        Resize += OnFormResize;
        KeyPreview = true;
        KeyDown += OnFormKeyDown;
    }

    // ---------------------------------------------------------------- native fullscreen

    /// <summary>Window geometry captured at the moment fullscreen was entered.</summary>
    private sealed record WindowSnapshot(
        FormWindowState State,
        FormBorderStyle Border,
        Rectangle Bounds,
        bool TopMost);

    private WindowSnapshot? _preFullscreen;
    private bool _isFullscreen;

    /// <summary>
    /// The always-on-top flag to restore when leaving fullscreen.
    ///
    /// Pulled out as a pure function so the self-test can assert the restore rule without
    /// creating a window: the previous implementation hardcoded <c>false</c>, which silently
    /// dropped a caller's always-on-top setting.
    /// </summary>
    internal static bool RestoreTopMost(bool? snapshotTopMost) => snapshotTopMost ?? false;

    /// <summary>True while the host window itself is fullscreen (not the page).</summary>
    public bool IsFullscreen => _isFullscreen;

    /// <summary>
    /// Enters or leaves true native fullscreen.
    ///
    /// The page's Fullscreen API only scales the DOM inside a fixed native window, so the
    /// video HWND kept its old size and the picture stayed boxed in the old client area.
    /// This drives the actual Win32 window instead: border and caption are removed, the
    /// window is pushed to the monitor bounds and marked topmost so the taskbar cannot
    /// cover it.
    ///
    /// Re-entering while already fullscreen is a no-op, which keeps repeated clicks and
    /// key repeats from stacking snapshots and losing the original geometry.
    /// </summary>
    public void SetNativeFullscreen(bool fullscreen)
    {
        if (!IsHandleCreated || IsDisposed) return;
        if (fullscreen == _isFullscreen) return;

        if (fullscreen)
        {
            _preFullscreen = new WindowSnapshot(
                WindowState,
                FormBorderStyle,
                Bounds,
                TopMost);

            // Order matters: leave Maximized before clearing the border, or Windows keeps
            // the restored-to-maximized geometry and the borderless window stops short of
            // the screen edges.
            if (WindowState == FormWindowState.Maximized)
            {
                WindowState = FormWindowState.Normal;
            }

            FormBorderStyle = FormBorderStyle.None;
            TopMost = true;

            var screen = Screen.FromControl(this);
            Bounds = screen.Bounds;

            _isFullscreen = true;
            MessageLogLog($"fullscreen ON {screen.Bounds.Width}x{screen.Bounds.Height}");
        }
        else
        {
            var snapshot = _preFullscreen;
            // Restore the window's own always-on-top flag, not a hardcoded false: a caller
            // that had pinned the window before going fullscreen would otherwise silently
            // lose that setting on exit.
            TopMost = RestoreTopMost(snapshot?.TopMost);
            FormBorderStyle = snapshot?.Border ?? FormBorderStyle.Sizable;

            if (snapshot is not null)
            {
                Bounds = snapshot.Bounds;
                if (snapshot.State == FormWindowState.Maximized)
                {
                    WindowState = FormWindowState.Maximized;
                }
            }

            _preFullscreen = null;
            _isFullscreen = false;
            MessageLogLog("fullscreen OFF");
        }

        // The video surface follows the client area; a borderless window changes the client
        // size by the caption and border, so re-sync before the next paint.
        _videoHost.Resize(ClientSize.Width, ClientSize.Height);
        _videoHost.SendToBack();

        PushWindowState();
    }

    /// <summary>
    /// Escape leaves fullscreen even when the page does not have focus (the video HWND can
    /// hold it). Handled here so the shortcut works regardless of where the click landed.
    /// </summary>
    private void OnFormKeyDown(object? sender, KeyEventArgs e)
    {
        if (!_isFullscreen) return;
        if (e.KeyCode != Keys.Escape) return;
        e.Handled = true;
        e.SuppressKeyPress = true;
        SetNativeFullscreen(false);
    }

    private static void MessageLogLog(string message) => MessageLog.Add(message);

    /// <summary>Tells the page what the window really is, so its button state matches.</summary>
    private void PushWindowState()
    {
        PostToWeb(new HostResponse
        {
            Type = "host.windowState",
            Payload = new
            {
                fullscreen = _isFullscreen,
                clientWidth = ClientSize.Width,
                clientHeight = ClientSize.Height,
            },
        });
    }

    /// <summary>True once WebView2 finished initialising and the UI was navigated to.</summary>
    public bool IsInitialized => _initialized;

    /// <summary>The WebView2 control, exposed for automated tests.</summary>
    public WebView2 WebView => _webView;

    /// <summary>The mpv engine, exposed for automated tests.</summary>
    public MpvEngine Engine => _engine;

    private void OnFormLoad(object? sender, EventArgs e)
    {
        // Create the native video surface before WebView2 so it sits at the bottom of the
        // sibling stack from the very first paint.
        try
        {
            _videoHost.Create(Handle, ClientSize.Width, ClientSize.Height);
            MessageLog.Add($"video hwnd = 0x{_videoHost.Handle:X}");

            // The video surface is a raw Win32 window, so its keys never reach this form.
            // Route Escape from there explicitly; leave fullscreen only, never enter it.
            _videoHost.EscapeRequested = () =>
            {
                if (!_isFullscreen) return false;
                // The subclass runs inside a native window procedure; marshal the actual
                // window-state change onto the UI thread instead of doing it there.
                BeginInvoke(new Action(() =>
                {
                    if (_isFullscreen) SetNativeFullscreen(false);
                }));
                return true;
            };
        }
        catch (Exception ex)
        {
            MessageLog.Add($"! video window creation failed: {ex.GetType().Name}");
        }

        _ = InitialiseWebViewAsync();
    }

    private void OnFormResize(object? sender, EventArgs e)
    {
        _videoHost.Resize(ClientSize.Width, ClientSize.Height);
    }

    /// <summary>
    /// Creates the WebView2 environment and navigates to the P0 UI.
    ///
    /// Every failure path shows a readable, diagnosable message on screen --the window is
    /// never left blank.
    /// </summary>
    public async Task InitialiseWebViewAsync()
    {
        try
        {
            var userDataFolder = Path.Combine(
                Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
                "AetherPlayerAgent",
                "WebView2");
            Directory.CreateDirectory(userDataFolder);

            var options = new CoreWebView2EnvironmentOptions
            {
                // Keep the demo strictly local: no proxy negotiation, no external navigation.
                AdditionalBrowserArguments = BuildBrowserArguments(),
            };

            var environment = await CoreWebView2Environment.CreateAsync(
                browserExecutableFolder: null,
                userDataFolder: userDataFolder,
                options: options);

            await _webView.EnsureCoreWebView2Async(environment);

            var core = _webView.CoreWebView2
                ?? throw new InvalidOperationException("WebView2 returned no core object after initialisation.");

            ConfigureCoreWebView2(core);

            _uiRoot = UiRoot.Find();
            if (_uiRoot is null)
            {
                ShowFatal(
                    "UI not found.\n\n" +
                    $"The host could not locate '{UiRoot.EntryPoint}' in any parent folder of:\n{AppContext.BaseDirectory}\n\n" +
                    "Build or run the host from inside the repository, or ship the UI folder next to the executable.");
                return;
            }

            // Serve the repository's own src/ tree under a local virtual host. This gives the
            // page a normal https origin (ES modules and relative assets work exactly as in the
            // browser) while reading only from disk --no network, no dev server.
            _webView.CoreWebView2.SetVirtualHostNameToFolderMapping(
                UiRoot.VirtualHostName,
                UiRoot.ToVirtualHostRoot(_uiRoot),
                CoreWebView2HostResourceAccessKind.DenyCors);

            _webView.CoreWebView2.NavigationCompleted += OnNavigationCompleted;
            _webView.CoreWebView2.Navigate(UiRoot.ToStartUrl());
        }
        catch (WebView2RuntimeNotFoundException ex)
        {
            ShowFatal(
                "WebView2 Runtime is not installed.\n\n" +
                "Install the Microsoft Edge WebView2 Evergreen Runtime and start again.\n\n" +
                $"Details: {ex.Message}");
        }
        catch (Exception ex)
        {
            ShowFatal(
                "WebView2 failed to initialise.\n\n" +
                $"{ex.GetType().Name}: {ex.Message}\n\n" +
                "The window stays open so this message can be read or reported.");
        }
    }

    /// <summary>
    /// Starts the playback engine once the UI is up.
    ///
    /// libmpv is discovered by <see cref="LibmpvLocator"/>: the copy bundled next to the
    /// executable is used by default, so a user double-clicking the host gets playback
    /// with no configuration. <c>AETHER_LIBMPV_PATH</c> remains as a developer/diagnostic
    /// override and wins when set. When nothing is found the host still runs -- playback
    /// commands report ENGINE_DEPENDENCY_NOT_CONFIGURED, and the failure message lists the
    /// paths that were probed so a broken deployment is diagnosable.
    /// </summary>
    private void TryStartEngine()
    {
        var location = LibmpvLocator.ResolveForApplication();
        if (!location.Found)
        {
            foreach (var candidate in location.Probed)
            {
                MessageLog.Add($"! probed {candidate.Path} (exists={candidate.Exists})");
            }

            MessageLog.Add("! libmpv not found; playback disabled.");
            PostToWeb(new HostResponse
            {
                Type = "engine.unavailable",
                Ok = false,
                Code = HostErrorCodes.EngineDependencyNotConfigured,
                Message = location.DescribeFailure(),
            });
            return;
        }

        var libraryPath = location.Path!;
        MessageLog.Add($"libmpv source = {location.Source} ({libraryPath})");

        var expectedHash = Environment.GetEnvironmentVariable(LibmpvHashVariable);
        try
        {
            _engine.Initialize(libraryPath, expectedHash, _videoHost.Handle.ToInt64().ToString());
            MessageLog.Add($"engine ready, api={(uint)0}");

            _pump = new EventPump(_engine, SynchronizationContext.Current ?? new SynchronizationContext());
            _pump.Start();

            PostToWeb(new HostResponse
            {
                Type = "engine.ready",
                Payload = new
                {
                    libraryPath,
                    apiVersion = _engine.ApiVersion,
                },
            });
        }
        catch (MpvNative.DependencyNotConfiguredException ex)
        {
            MessageLog.Add($"! engine not configured: {ex.Message}");
            PostToWeb(new HostResponse
            {
                Type = "engine.unavailable",
                Ok = false,
                Code = HostErrorCodes.EngineDependencyNotConfigured,
                Message = ex.Message,
            });
        }
        catch (Exception ex)
        {
            MessageLog.Add($"! engine initialisation failed: {ex.GetType().Name}: {ex.Message}");
            PostToWeb(new HostResponse
            {
                Type = "engine.unavailable",
                Ok = false,
                Code = HostErrorCodes.InternalError,
                Message = $"Engine initialisation failed ({ex.GetType().Name}).",
            });
        }
    }

    /// <summary>Native file picker. The page never supplies a path itself.</summary>
    private string? ChooseMediaFile()
    {
        using var dialog = new OpenFileDialog
        {
            Title = "打开媒体文件",
            Filter = "媒体文件|*.mp4;*.mkv;*.webm;*.avi;*.mov;*.m4v;*.rmvb|所有文件|*.*",
            CheckFileExists = true,
        };
        return dialog.ShowDialog(this) == DialogResult.OK ? dialog.FileName : null;
    }

    /// <summary>
    /// Queues the native file dialog AFTER the current message has been answered.
    ///
    /// The dialog is modal and blocks the UI thread; calling it inside the WebMessageReceived
    /// handler starved the page's request timeout, so a successful open still surfaced as
    /// "host did not answer". Posting it to the message loop keeps the reply immediate.
    /// </summary>
    private void RequestOpenDialog()
    {
        if (!IsHandleCreated) return;

        BeginInvoke(new Action(() =>
        {
            try
            {
                var path = ChooseMediaFile();
                if (string.IsNullOrWhiteSpace(path))
                {
                    PostToWeb(new HostResponse
                    {
                        Type = "player.result",
                        Payload = new { command = "open", cancelled = true },
                    });
                    return;
                }

                var accepted = _engine.Open(path);
                if (!accepted)
                {
                    PostToWeb(new HostResponse
                    {
                        Type = "host.error",
                        Ok = false,
                        Code = HostErrorCodes.InternalError,
                        Message = "The engine rejected the open command.",
                    });
                    return;
                }

                PostToWeb(new HostResponse
                {
                    Type = "player.result",
                    Payload = new { command = "open", accepted = true, path, awaitedSelection = true },
                });
            }
            catch (Exception ex)
            {
                MessageLog.Add($"! open dialog failed: {ex.GetType().Name}");
                PostToWeb(new HostResponse
                {
                    Type = "host.error",
                    Ok = false,
                    Code = HostErrorCodes.InternalError,
                    Message = $"Open dialog failed ({ex.GetType().Name}).",
                });
            }
        }));
    }

    // ---------------------------------------------------------------- external file opens

    /// <summary>Files handed over on the command line or by a second launch, before the UI is ready.</summary>
    private readonly List<string> _pendingFiles = new();

    /// <summary>
    /// Records files to open once the page has loaded. Called by Program before the window is
    /// shown, because at that point the engine does not exist yet and WebView2 has no document
    /// to receive a message.
    /// </summary>
    public void QueueInitialFiles(IReadOnlyList<string> files)
    {
        if (files is null) return;
        foreach (var f in files)
        {
            if (!string.IsNullOrWhiteSpace(f))
            {
                _pendingFiles.Add(f);
            }
        }
    }

    /// <summary>
    /// Entry point for a second launch. Marshals onto the UI thread: the pipe listener runs on
    /// its own thread and must never touch the engine or the window directly.
    /// </summary>
    public void EnqueueExternalFiles(IReadOnlyList<string> files)
    {
        if (files is null || files.Count == 0) return;

        if (InvokeRequired)
        {
            try
            {
                BeginInvoke(new Action(() => EnqueueExternalFiles(files)));
            }
            catch (Exception ex) when (ex is ObjectDisposedException or InvalidOperationException)
            {
                // Window is closing; dropping the request is correct.
            }
            return;
        }

        if (IsDisposed) return;

        QueueInitialFiles(files);
        DrainPendingFiles();
    }

    /// <summary>
    /// Opens whatever is queued. A request that arrives before the page finished loading is
    /// held until the UI is ready.
    /// </summary>
    private void DrainPendingFiles()
    {
        if (_pendingFiles.Count == 0) return;
        // _initialized flips once the page completed navigation, and the engine only starts
        // after that. Opening before the handle exists would be rejected by MpvEngine.Open.
        if (!_initialized) return;
        if (!_engine.IsConnected) return;

        // The first queued file is the one the user meant to watch.
        var first = _pendingFiles[0];
        var all = _pendingFiles.ToArray();
        _pendingFiles.Clear();

        try
        {
            if (!File.Exists(first))
            {
                MessageLog.Add($"! file not found: {first}");
                PostToWeb(new HostResponse
                {
                    Type = "host.error",
                    Ok = false,
                    Code = HostErrorCodes.InternalError,
                    Message = $"File not found: {Path.GetFileName(first)}",
                });
                return;
            }

            if (!_engine.Open(first))
            {
                MessageLog.Add($"! engine rejected external open: {first}");
                return;
            }

            MessageLog.Add($"+ opened from shell: {first} ({all.Length} file(s))");
        }
        catch (Exception ex)
        {
            MessageLog.Add($"! external open failed: {ex.GetType().Name}");
        }
    }

    private void OnEngineStatusChanged(EngineStatus status)
    {
        // Already marshalled onto the UI thread by the pump's SynchronizationContext.
        if (IsDisposed) return;

        // The video child must stay at the bottom of the sibling stack; WebView2 reparenting
        // during navigation can otherwise put it on top of the page.
        _videoHost.SendToBack();

        PostToWeb(new HostResponse
        {
            Type = "player.status",
            Payload = status,
        });
    }

    private void ConfigureCoreWebView2(CoreWebView2 core)
    {
        var settings = core.Settings;
        settings.AreDefaultContextMenusEnabled = false;
        // HOST-003-B: DevTools exists only in Debug. In Release this is a hard `false`,
        // and there is no message, script or CLI path that can turn it back on.
        settings.AreDevToolsEnabled = BuildInfo.EnableDevTools;
        settings.IsStatusBarEnabled = false;
        settings.AreBrowserAcceleratorKeysEnabled = true;
        settings.IsZoomControlEnabled = false;

        core.WebMessageReceived += OnWebMessageReceived;

        // Restrict unexpected navigation: only the local UI origin may be loaded.
        core.NavigationStarting += (_, args) =>
        {
            if (!IsUiUri(args.Uri))
            {
                args.Cancel = true;
                ShowTransientMessage($"Blocked navigation to an external address: {args.Uri}");
            }
        };

        // No new windows, no external links leaving the app shell.
        core.NewWindowRequested += (_, args) =>
        {
            args.Handled = true;
        };

        core.ProcessFailed += (_, args) =>
        {
            ShowTransientMessage($"WebView2 process failure: {args.ProcessFailedKind}");
        };
    }

    private static bool IsUiUri(string uri) =>
        Uri.TryCreate(uri, UriKind.Absolute, out var parsed) &&
        parsed.Scheme == Uri.UriSchemeHttps &&
        string.Equals(parsed.Host, UiRoot.VirtualHostName, StringComparison.OrdinalIgnoreCase);

    /// <summary>
    /// Browser arguments for the WebView2 runtime.
    ///
    /// HOST-003-C: the <c>--cdp-port</c> test hook is a **Debug-only** facility. In Release
    /// the whole code path is compiled out, so a shipped binary cannot open a DevTools
    /// endpoint no matter what argument is passed.
    /// </summary>
    private static string BuildBrowserArguments()
    {
        const string baseline = "--disable-features=msWebOOUI,msPdfOOUI,msSmartScreenProtection";

#if DEBUG
        var cdpPort = Environment.GetCommandLineArgs()
            .FirstOrDefault(a => a.StartsWith("--cdp-port=", StringComparison.OrdinalIgnoreCase));

        if (cdpPort is null)
        {
            return baseline;
        }

        var value = cdpPort["--cdp-port=".Length..];
        if (!int.TryParse(value, out var port) || port < 1024 || port > 65535)
        {
            MessageLog.Add($"! ignored --cdp-port '{Truncate(value)}': outside 1024-65535");
            return baseline;
        }

        MessageLog.Add($"+ cdp debugging port {port} on 127.0.0.1 (debug build only)");
        // Explicit address binding: do not depend on Chromium's default listen address.
        return $"{baseline} --remote-debugging-port={port} --remote-debugging-address=127.0.0.1";
#else
        // Release: the test hook is not compiled into the binary at all.
        return baseline;
#endif
    }

    /// <summary>Caps untrusted console/log text so a malformed argument cannot flood the log.</summary>
    private static string Truncate(string value) =>
        value.Length <= 32 ? value : value[..32] + "...";

    /// <summary>
    /// Test-only probe: returns the browser arguments the host would use if the given
    /// command-line argument were present.
    /// </summary>
    internal static string DescribeBrowserArgumentsForTest(string? simulatedArgument = null)
    {
        const string baseline = "--disable-features=msWebOOUI,msPdfOOUI,msSmartScreenProtection";

#if DEBUG
        if (simulatedArgument is null)
        {
            return baseline;
        }

        var value = simulatedArgument["--cdp-port=".Length..];
        if (!int.TryParse(value, out var port) || port < 1024 || port > 65535)
        {
            return baseline;
        }

        return $"{baseline} --remote-debugging-port={port} --remote-debugging-address=127.0.0.1";
#else
        // Release: no argument can produce a debugging endpoint.
        _ = simulatedArgument;
        return baseline;
#endif
    }

    private void OnNavigationCompleted(object? sender, CoreWebView2NavigationCompletedEventArgs e)
    {
        if (!e.IsSuccess)
        {
            ShowFatal(
                "The UI failed to load.\n\n" +
                $"Navigation error: {e.WebErrorStatus}\n" +
                $"UI root: {_uiRoot ?? "(not resolved)"}\n" +
                $"URL: {_webView.CoreWebView2?.Source ?? "(unknown)"}");
            return;
        }

        _initialized = true;
        _errorLabel.Visible = false;

        // Announce readiness to the UI. The UI may not have attached its listener yet, so the
        // UI also calls host.ping on start-up; whichever arrives second proves the round trip.
        PostToWeb(new HostResponse
        {
            Type = "host.initialized",
            Payload = new
            {
                protocolVersion = HostMessage.CurrentVersion,
                hostVersion = MessageDispatcher.ReadHostVersion(),
            },
        });

        // Bring the engine up only after the UI can receive status messages.
        TryStartEngine();

        // Shell-opened files waited for both the page and the engine; drain them now.
        DrainPendingFiles();
    }

    /// <summary>
    /// Receives UI --host messages. The UI must still be on its own origin: anything else is
    /// rejected before the dispatcher ever sees it.
    /// </summary>
    private void OnWebMessageReceived(object? sender, CoreWebView2WebMessageReceivedEventArgs e)
    {
        if (!IsUiUri(e.Source))
        {
            return;
        }

        string? raw;
        try
        {
            raw = e.WebMessageAsJson;
        }
        catch (Exception)
        {
            raw = null;
        }

        var response = _dispatcher.Dispatch(raw);
        PostToWeb(response);
    }

    /// <summary>
    /// Wire naming for messages sent to the page.
    ///
    /// Every payload the page consumes is camelCase (it is JavaScript). The strongly-typed
    /// <c>EngineStatus</c> record is the one payload whose properties are PascalCase, so
    /// without this policy the page read <c>status.state</c> and got <c>undefined</c> --
    /// the empty-state panel never went away while video played underneath it.
    ///
    /// Scope is deliberately narrow: this instance is used ONLY for the WebView2 outbound
    /// call in <see cref="PostToWeb"/>. Inbound deserialization keeps its own defaults, and
    /// <c>[JsonPropertyName]</c> on <see cref="HostResponse"/> still pins the envelope keys
    /// (v / type / ok / code / message / payload) regardless of this policy.
    /// </summary>
    private static readonly System.Text.Json.JsonSerializerOptions WebJson = new()
    {
        PropertyNamingPolicy = System.Text.Json.JsonNamingPolicy.CamelCase,
    };

    /// <summary>
    /// The exact options used on the WebView2 wire, exposed so the self-test asserts the
    /// real contract instead of a parallel copy that could drift from it.
    /// </summary>
    internal static System.Text.Json.JsonSerializerOptions WebWireOptions => WebJson;

    /// <summary>Sends a response back to the page using the WebView2 JSON message channel.</summary>
    public void PostToWeb(HostResponse response)
    {
        if (_webView.CoreWebView2 is null)
        {
            return;
        }

        var json = System.Text.Json.JsonSerializer.Serialize(response, WebJson);
        _webView.CoreWebView2.PostWebMessageAsJson(json);
        MessageLog.Add("-> " + response.Type + " ok=" + response.Ok);
    }

    /// <summary>Minimal in-memory log used by diagnostics and tests (no file writes).</summary>
    public static class MessageLog
    {
        private static readonly List<string> Entries = new();

        public static void Add(string entry)
        {
            lock (Entries)
            {
                Entries.Add(entry);
                if (Entries.Count > 500)
                {
                    Entries.RemoveAt(0);
                }
            }
        }

        public static IReadOnlyList<string> Snapshot()
        {
            lock (Entries)
            {
                return Entries.ToArray();
            }
        }
    }

    private void ShowFatal(string message)
    {
        _errorLabel.Text = message;
        _errorLabel.Visible = true;
        _errorLabel.BringToFront();
        _initialized = false;
        MessageLog.Add($"! fatal: {message.Split('\n')[0]}");
    }

    private void ShowTransientMessage(string message)
    {
        MessageLog.Add($"! {message}");
    }

    private void OnFormClosed(object? sender, FormClosedEventArgs e)
    {
        // Order matters: stop the pump FIRST so no thread is inside mpv_wait_event when the
        // handle is destroyed, then release mpv, then the window, then WebView2.
        try
        {
            if (_pump is not null)
            {
                var joined = _pump.StopAndJoin(3000);
                MessageLog.Add(joined ? "event pump stopped" : "! event pump did not stop in time");
                _pump.Dispose();
                _pump = null;
            }
        }
        catch (Exception ex)
        {
            MessageLog.Add($"! pump shutdown failed: {ex.GetType().Name}");
        }

        try
        {
            _engine.Dispose();
            MessageLog.Add("engine disposed");
        }
        catch (Exception ex)
        {
            MessageLog.Add($"! engine dispose failed: {ex.GetType().Name}");
        }

        try
        {
            _videoHost.Dispose();
        }
        catch (Exception ex)
        {
            MessageLog.Add($"! video host dispose failed: {ex.GetType().Name}");
        }

        // Dispose the WebView2 control explicitly so the browser processes exit with the app.
        try
        {
            _webView.Dispose();
        }
        catch (Exception ex)
        {
            MessageLog.Add($"! dispose failed: {ex.GetType().Name}");
        }
    }
}
