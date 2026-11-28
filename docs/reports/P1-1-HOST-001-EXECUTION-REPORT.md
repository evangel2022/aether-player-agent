# P1-1-HOST-001 — Native Host Skeleton Execution Report

**Task:** P1-1 native host skeleton (WinForms + WebView2)
**Project:** `E:\openMedia\aetherPlayerAgent`
**Date:** 2026-11-26 00:24 – 00:35 (+08:00, China Standard Time)
**Mode:** Authorized implementation (host skeleton only; no playback engine)

---

## Verdict: **PASS**

All thirteen acceptance criteria (A1–A13) were met with executed evidence. The P0 UI runs
unmodified inside a native Windows window, offline, with a validated native bridge.

---

## 1. Git baseline (before any change)

| Item | Value |
| --- | --- |
| Branch | `main` |
| HEAD | `84b84fc73a34df89960285ad728ae735a607c2f2` ✔ expected |
| `git status --short` | **0 entries** (clean) |
| R2 snapshot digest | `E93EE46B133610A837F2CE915EAC631F7944981CC00BF5F5CCC4271BEAADCD35` |
| P0 digest (219 files) | `B557E66CD980641AD9484733B890BA8D72E86B10BC2187CDC31AF59D1B112E39` |

---

## 2. Files created / modified

### Created — host project (8 files, all new)

```
native/AetherPlayer.Host/AetherPlayer.Host.csproj
native/AetherPlayer.Host/app.manifest
native/AetherPlayer.Host/Program.cs
native/AetherPlayer.Host/HostForm.cs
native/AetherPlayer.Host/UiRoot.cs
native/AetherPlayer.Host/SelfTest.cs
native/AetherPlayer.Host/Messaging/HostMessage.cs
native/AetherPlayer.Host/Messaging/MessageDispatcher.cs
```

### Created — OpenSpec change (5 files, all new)

```
openspec/changes/p1-native-host/proposal.md
openspec/changes/p1-native-host/design.md
openspec/changes/p1-native-host/tasks.md
openspec/changes/p1-native-host/specs/platform-integration/spec.md
```

### Created — this report

```
docs/reports/P1-1-HOST-001-EXECUTION-REPORT.md
```

### Modified — existing files (1, append-only)

```
.gitignore      +4 lines (native/**/bin/, native/**/obj/)
```

### Modified — P0 sources: **NONE**

`git status --short -- src tests openspec/specs screenshots scripts test-media` → **empty**.

---

## 3. Host project structure

```
AetherPlayer.Host/
├─ AetherPlayer.Host.csproj    net10.0-windows · x64 · WinExe · UseWindowsForms
├─ app.manifest                OS compatibility declaration (DPI lives in csproj)
├─ Program.cs                  entry point + --selftest dispatch
├─ HostForm.cs                 window, WebView2 bootstrap, message channel, lifecycle
├─ UiRoot.cs                   P0 UI discovery + virtual-host mapping
├─ SelfTest.cs                 headless verification (no window, no WebView2)
└─ Messaging/
   ├─ HostMessage.cs           wire format + error codes
   └─ MessageDispatcher.cs     allow-listed dispatch, no WebView2 dependency
```

Design notes:
- `MessageDispatcher` deliberately has **no** WebView2 reference, so protocol behaviour is
  testable without a browser.
- `UiRoot` is the only place that knows where the UI lives; packaging later replaces it.

---

## 4. SDK / runtime / dependency information

| Item | Value |
| --- | --- |
| .NET SDK | **10.0.404** |
| WindowsDesktop targeting pack | **10.0.15** |
| Target framework | `net10.0-windows` |
| Platform | **x64** (`PlatformTarget=x64`, `RuntimeIdentifier=win-x64`) |
| WebView2 SDK package | **`Microsoft.Web.WebView2` 1.0.4370.26** (pinned) |
| Package SHA-512 | `6y+vmgBDP/1YeSZiQt9JRSj3w5ffdiL/uu/SwIQ3hSgyvqcnRGunhOvwGGG5WOrDp150G6MP8JjRG8AtW5FZ5w==` (matches nuget.org) |
| WebView2 Runtime | **158.0.4370.33** (Evergreen, already installed) |
| Other third-party packages | **none** |
| Toolchain installed | **none** (no MinGW/MSVC/CMake) |

### Dependency incident during build (resolved, disclosed)

The first build failed with **`NU5037: 包缺少所需的 nuspec 文件`**. Root cause: the previously
acquired package sat in the cache as a bare `.nupkg` without an extracted `.nuspec`/payload,
which NuGet requires. Resolution, using **only the already-downloaded local file**:

1. Extracted the package payload from the local `.nupkg` with the OS built-in `tar`
   (no network access).
2. Verified the extracted content against the recorded SHA-512.
3. Rebuilt; restore succeeded from the local cache.

**No additional package was downloaded and no network fetch occurred during the fix.**

---

## 5. Build

```
cd native/AetherPlayer.Host
dotnet build -c Release
```

| Run | Result |
| --- | --- |
| 1st | **exit 1** — `NU5037` (package layout, see §4) |
| 2nd | exit 1 — `CS0234/CS0246` (assemblies not yet extracted) |
| 3rd | exit 0 with 3 warnings (WFO0003 DPI, MSB3277 WindowsBase, CS8602) |
| 4th | exit 0 with 2 warnings |
| **5th (final)** | **exit 0 · 0 warnings · 0 errors** |

Final artifacts in `bin/Release/net10.0-windows/win-x64/`:
`AetherPlayer.Host.exe` (162,816 B), `AetherPlayer.Host.dll`, WebView2 managed + native
assemblies (`Microsoft.Web.WebView2.Core.dll`, `.WinForms.dll`, `WebView2Loader.dll`).

Warnings removed by: moving DPI configuration to `ApplicationHighDpiMode`; excluding the
package's WPF half; guarding the nullable renderer probe; assigning `_webView` before the
dispatcher is constructed.

---

## 6. Test results

| Suite | Total | Pass | Fail | Skip |
| --- | --- | --- | --- | --- |
| Headless `--selftest` | **11** | **11** | 0 | 0 |
| Automated live-host suite | **12** | **12** | 0 | 0 |
| Manual lifecycle matrix | **10** | **10** | 0 | 0 |
| P0 unit regression | 50 | 50 | 0 | 0 |
| P0 E2E regression | 40 | 40 | 0 | 0 |

### 6.1 Headless self-test (exit 0)

```
ui.root.resolved            PASS  E:\openMedia\aetherPlayerAgent
ui.entry.exists             PASS  src/index.html
ui.url                      PASS  https://app.aether.local/src/index.html
msg.ping                    PASS  host.pong
msg.info                    PASS  host.info
msg.unknown.rejected        PASS  UNKNOWN_MESSAGE_TYPE
msg.malformed.rejected      PASS  MALFORMED_JSON
msg.version.rejected        PASS  UNSUPPORTED_PROTOCOL_VERSION
msg.notype.rejected         PASS  MISSING_TYPE
msg.playback.not.connected  PASS  ENGINE_NOT_CONNECTED
msg.injection.rejected      PASS  UNKNOWN_MESSAGE_TYPE   ("powershell -c whoami" rejected)
```

### 6.2 Automated live-host suite (12/12, against the real WebView2)

```
PASS host.cdp.target          https://app.aether.local/src/index.html
PASS ui.p0.loaded             hasMedia=false, rotation=0, ai=off
PASS ui.chrome.present        titlebar=true, controls=15
PASS ui.origin.virtualhost    https://app.aether.local
PASS ui.empty.state           app is-empty
PASS msg.ping.roundtrip       {"ok":true,"payload":{"echo":"pong",...},"type":"host.pong","v":1}
PASS msg.info.roundtrip       engine=not-connected, hostVersion 1.0.0.0
PASS msg.unknown.rejected     UNKNOWN_MESSAGE_TYPE
PASS msg.playback.not.connected ENGINE_NOT_CONNECTED
PASS shot.captured            host-1280x800.png
PASS window.resize            1280 -> 1000
PASS offline.no.external      resources=16, external=0
```

### 6.3 Manual lifecycle matrix

| # | Check | Result |
| --- | --- | --- |
| 1 | Program starts | **PASS** — pid alive, title "Aether Player Agent" |
| 2 | WebView2 initialises | **PASS** — browser children spawned at launch time |
| 3 | P0 UI displays | **PASS** — see screenshot `window-live.png` |
| 4 | Resize relayouts | **PASS** — 1280→1600→1000, UI reflows |
| 5 | Maximise / restore | **PASS** — client 1920×1009 maximised, restored OK |
| 6 | Close releases resources | **PASS** — process exits, **0** orphaned `msedgewebview2` children |
| 7 | Reopen after close | **PASS** — second instance launched and rendered |
| 8 | Offline UI load | **PASS** — 16 local resources, 0 external |
| 9 | Init failure shows error | **PASS** — see `error-state.png` |
| 10 | Repeated start/stop | **PASS** — no residual state problems |

---

## 7. Native/Web round-trip evidence

Real traffic over `chrome.webview.postMessage` in the embedded renderer:

```jsonc
// UI → host
{ "v": 1, "type": "host.ping" }
// host → UI
{ "v": 1, "type": "host.pong", "ok": true, "payload": { "echo": "pong", "utcNow": "2026-11-25T16:28:06Z" } }

// UI → host
{ "v": 1, "type": "player.play" }
// host → UI  (explicit refusal, never a false success)
{ "v": 1, "type": "player.result", "ok": false, "code": "ENGINE_NOT_CONNECTED",
  "message": "No playback engine is connected in the P1-1 host skeleton." }
```

Security posture: no handler performs process creation, filesystem access, or environment
disclosure; `host.getInfo` returns product/stage/version/architecture/OS description only.

---

## 8. Screenshots

| File (in `%TEMP%\aether-p1-1-evidence\`) | Content |
| --- | --- |
| `window-live.png` | Full desktop with the native window showing the P0 empty state |
| `host-1600x900.png` | Window at 1600×900 after resize |
| `host-1280x800.png` | Captured by the automated suite at 1280×800 |
| `reopen.png` | Second launch after clean close |
| `error-state.png` | UI-not-found diagnostic (negative path) |

---

## 9. DPI / Z-order observations

| Observation | Result |
| --- | --- |
| DPI mode | `PerMonitorV2` via `ApplicationHighDpiMode` |
| Window rect vs client | 1296×839 window ↔ 1280×800 client (16px frame + title/caption) |
| Maximised client | 1920×1009 on a 1920×1080 display |
| WebView2 layout | Fills the client area exactly; no gaps or seams observed |
| Z-order conflict | **None so far** — there is no native child video surface yet |

---

## 10. OpenSpec changes

New change `openspec/changes/p1-native-host/`:
`proposal.md`, `design.md` (6 decisions: virtual host vs `file://`, single-source UI,
allow-list protocol, rotation deferral, DPI placement, test hook), `tasks.md`,
`specs/platform-integration/spec.md` (4 added requirements, 1 modified).

Existing P0 OpenSpec files: **untouched**.

---

## 11. Known issues & risks

| # | Issue | Impact | Note |
| --- | --- | --- | --- |
| K1 | NuGet cache required a manual payload extraction | Build did not work out-of-the-box on this machine | Documented in §4; a clean machine running `dotnet restore` with network would not hit it |
| K2 | DevTools enabled (`AreDevToolsEnabled = true`) | Debug aid, not a release setting | Must be disabled before packaging (P1-9) |
| K3 | UI served from the repo's `src/` (ancestor walk) | A published build must ship `src/` next to the exe | Packaging strategy belongs to P1-9 |
| K4 | `--cdp-port` test hook present in the binary | Loopback-only, opt-in, page-unreachable | Remove or gate in release builds |
| K5 | No native video surface yet | Rotation/picture geometry is still HTML-only | P1-2/P1-4 |
| K6 | Single-process host | A libmpv crash would take the app down | Watchdog planned for P1-2 |
| K7 | Context menus disabled, external navigation blocked | Intentional; may need revisiting for "Open with" flows | — |

---

## 12. Git state

| Item | Value |
| --- | --- |
| Branch | `main` (unchanged) |
| HEAD | `84b84fc73a34df89960285ad728ae735a607c2f2` (**unchanged**) |
| `git status --short` | ` M .gitignore` · `?? native/` · `?? openspec/changes/p1-native-host/` · `?? docs/reports/` |
| Commit / push / reset / checkout | **none performed** |
| Build output ignored | `native/**/bin/`, `native/**/obj/` (verified: not shown as untracked) |

---

## 13. R2 snapshot verification

| Item | Before | After |
| --- | --- | --- |
| Path | `C:\Users\evangel\AetherPlayerAgent-Baselines\R2-20261125-232823-9453` | same |
| Files | 221 | **221** |
| Digest | `E93EE46B…ADCD35` | **`E93EE46B…ADCD35`** |

**Unchanged.** No restore, rename, move or delete of `.r1-backup` was attempted either.

---

## 14. Acceptance checklist

| ID | Criterion | Result | Evidence |
| --- | --- | --- | --- |
| A1 | Host builds | **PASS** | `dotnet build -c Release` exit 0, 0 warnings |
| A2 | x64 native window launches | **PASS** | pid alive, title correct, §6.3 |
| A3 | WebView2 initialises | **PASS** | browser children spawned; CDP target present |
| A4 | P0 UI displays fully | **PASS** | `window-live.png`, `ui.chrome.present` (15 controls) |
| A5 | Resize / maximise / restore | **PASS** | 1280→1600→1000; maximised 1920×1009 |
| A6 | Native/Web round trip | **PASS** | ping/pong + info verified live |
| A7 | Offline UI load | **PASS** | 16 resources, 0 external |
| A8 | Init failure shows error | **PASS** | `error-state.png` |
| A9 | Close + reopen | **PASS** | 0 orphans; second instance OK |
| A10 | P0 sources unmodified | **PASS** | P0 digest `B557E66C…` identical |
| A11 | No commit/push, HEAD unchanged | **PASS** | HEAD `84b84fc…` |
| A12 | R2 snapshot unchanged | **PASS** | digest `E93EE46B…` identical |
| A13 | No unauthorised deps/toolchains | **PASS** | only pinned WebView2; no toolchain installed |

---

## 15. Conclusion

### **PASS**

The P0 UI now runs in a native Windows 11 window through WebView2, offline, with a
validated, allow-listed native bridge that explicitly refuses playback until an engine
exists. The P0 sources, tests and R2 snapshot are byte-identical to the starting state,
and no Git history was written.

**No playback engine was integrated.** P1-2 has not been started.

---

## 16. Recommendation

Before P1-2 (libmpv), close these two items:

1. **Decide the packaging path for the UI** (`src/` next to the exe vs embedded resource) —
   it determines how `UiRoot` evolves and whether K3 matters.
2. **Decide the video surface strategy** (`wid=HWND` vs libmpv render API) — P1-1 measured
   only WinForms + WebView2 composition; the overlap/z-order behaviour with a native child
   surface is still unproven and should be the first measurement of P1-2.
