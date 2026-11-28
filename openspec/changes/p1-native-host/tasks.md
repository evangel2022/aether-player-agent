# Tasks --p1-native-host (P1-1)

Legend: `[x]` done with a persistent artifact  `[ ]` open  `[-]` deliberately deferred
Evidence root: `test-artifacts/p1-1-host-003/`

## Stage 0 --Preflight (read-only)

- [x] Branch `main`, HEAD `84b84fc`, working tree clean
- [x] .NET SDK 10.0.404 present; WindowsDesktop targeting pack 10.0.15
- [x] WebView2 Runtime installed (Evergreen 158.0.4370.33)
- [x] `Microsoft.Web.WebView2` 1.0.4370.26 (pinned)
- [x] `native/` did not exist -> no overwrite risk

## Stage 1 --Host project

- [x] `native/AetherPlayer.Host/AetherPlayer.Host.csproj` --net10.0-windows, x64, WinExe, UseWindowsForms
- [x] WebView2 pinned to 1.0.4370.26; no other third-party packages
- [x] `app.manifest` (OS compatibility only; DPI via `ApplicationHighDpiMode`)
- [x] `Program.cs` entry point with `--selftest` and `--dump-info`
- [x] Build succeeds with 0 warnings, 0 errors in BOTH configurations
      (`build-debug.log`, `build-release.log`)

## Stage 2 --P0 UI integration

- [x] `UiRoot.cs` locates the UI by walking ancestors
- [x] Virtual-host mapping serves the repository's own `src/` tree (no copy, no fork)
- [x] P0 UI rendered unchanged in the native window
- [x] No external network requests
- [x] Load failure shows a readable diagnostic

## Stage 2b --Mapping scope narrowed to `src/` only (HOST-003-A)

- [x] `UiRoot.ServedDirectory = "src"`; mapping root is `<repo>/src`
- [x] Start URL is `https://app.aether.local/index.html`
- [x] `index.html`, 4 stylesheets, ES modules and `rotation.js` all load
      (`mapping-and-bridge-results.json`, `A.served.*`)
- [x] `DenyCors` retained
- [x] Paths outside `src/` are unreachable: `../docs/...`, `../openspec/...`,
      `../.gitignore`, `../package.json` all fail to fetch
      (`A.forbidden*`, 4 checks)
- [x] Non-UI navigation still blocked; non-UI-origin messages still dropped

## Stage 3 --Native/Web communication

- [x] Versioned JSON protocol (`v`, `type`, `payload`)
- [x] `host.ping` -> `host.pong` round trip verified against the live WebView2
- [x] `host.getInfo` -> `host.info` round trip verified
- [x] Unknown type rejected (`UNKNOWN_MESSAGE_TYPE`)
- [x] Malformed JSON rejected (`MALFORMED_JSON`)
- [x] Version mismatch rejected (`UNSUPPORTED_PROTOCOL_VERSION`)
- [x] Missing type rejected (`MISSING_TYPE`)
- [x] Playback verbs return `ENGINE_NOT_CONNECTED`
- [x] No shell / process / filesystem / environment exposure
- [x] Messages from a non-UI origin are dropped

## Stage 4 --Runtime lifecycle

- [x] Window launches with title "Aether Player Agent" (`lifecycle-checklist.json` L1/L2)
- [x] WebView2 initialises; UI navigation completes (L4: 6 browser children)
- [x] Real native resize via Win32 `MoveWindow` (NOT Playwright viewport)
- [x] Client area 1280x800 measured on the real HWND (`window-measurements.json`)
- [x] Client area 1600x900 measured on the real HWND
- [x] Maximise measured (client 1920x1009); restore measured (client 1600x900)
- [x] Screenshots exist at the matching TRUE pixel sizes
      (`client-1280x800__window.png` = 1280x800, `client-1600x900__window.png` = 1600x900,
      different SHA-256 --the HOST-002 defect is closed)
- [x] Close exits the process; zero orphaned WebView2 processes (L5/L6)
- [x] Reopen after close works (L7)
- [x] Offline: UI loads with no network access
- [x] Error state readable when the UI cannot be found

## Stage 5 --Build-configuration hardening (HOST-003-B/C)

- [x] Debug: DevTools enabled; CDP hook available (`release-security-check.json`)
- [x] Debug: valid port produces `--remote-debugging-port=<n> --remote-debugging-address=127.0.0.1`
- [x] Debug: out-of-range (80, 70000) and non-numeric ports produce baseline args only
- [x] Debug: listener bound to `127.0.0.1` only (measured: 0 non-loopback listeners)
- [x] Release: `AreDevToolsEnabled = false`, unconditionally
- [x] Release: `--cdp-port=<n>` produces baseline args only --no debugging switch possible
- [x] Release: launching with `--cdp-port=9222` opens no listener; endpoint unreachable
- [x] Release: byte-level scan finds no `remote-debugging-port` / `remote-debugging-address`

## Stage 6 --Test evidence persistence (HOST-003-E)

- [x] `build-debug.log`, `build-release.log` (0 warnings / 0 errors each)
- [x] `self-test-results.json` (11 checks)
- [x] `mapping-and-bridge-results.json` (25 assertions)
- [x] `lifecycle-checklist.json` (7 machine-observed checks)
- [x] `window-measurements.json` (4 real HWND measurements)
- [x] `release-security-check.json`
- [x] `restore-isolated.log`, `build-isolated-{debug,release}.log`
- [x] `summary.json`

## Stage 7 --Dependency reproducibility (HOST-003-F)

- [x] Restore into an isolated cache (`%TEMP%\aether-host-003-nuget-cache`) from the official
      nuget.org v3 source only
- [x] Package SHA-512 matches the official published hash
- [x] nuspec, targets, WinForms assemblies and x64 loader all extracted by normal restore
- [x] Debug and Release both build using the isolated cache exclusively
      (`packageFolders` = isolated path only)
- [x] No extra package was introduced; the global cache was not modified

## Deferred (not authorised in P1-1)

- [-] libmpv / FFmpeg / libVLC integration
- [-] Native video surface and Z-order composition
- [-] Installer, packaging, code signing
- [-] Hardware decoding, audio tracks, subtitles, AI pipeline
