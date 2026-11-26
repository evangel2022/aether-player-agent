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
            requestOpenDialog: RequestOpenDialog);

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
    /// The libmpv library is located through <c>AETHER_LIBMPV_PATH</c>; nothing is embedded
    /// in the binary, and the DLL is never copied into the build output. When the variable
    /// is absent the host still runs -- playback commands report
    /// ENGINE_DEPENDENCY_NOT_CONFIGURED.
    /// </summary>
    private void TryStartEngine()
    {
        var libraryPath = Environment.GetEnvironmentVariable(LibmpvPathVariable);
        if (string.IsNullOrWhiteSpace(libraryPath))
        {
            MessageLog.Add($"! {LibmpvPathVariable} is not set; playback disabled.");
            PostToWeb(new HostResponse
            {
                Type = "engine.unavailable",
                Ok = false,
                Code = HostErrorCodes.EngineDependencyNotConfigured,
                Message = $"{LibmpvPathVariable} is not set. Playback is unavailable.",
            });
            return;
        }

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

    /// <summary>Sends a response back to the page using the WebView2 JSON message channel.</summary>
    public void PostToWeb(HostResponse response)
    {
        if (_webView.CoreWebView2 is null)
        {
            return;
        }

        var json = System.Text.Json.JsonSerializer.Serialize(response);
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
