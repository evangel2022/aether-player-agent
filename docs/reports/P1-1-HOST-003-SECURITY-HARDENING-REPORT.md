# P1-1-HOST-003 — Host Security Hardening & Evidence Closure

**Task:** P1-1-HOST-003
**Project:** `E:\openMedia\aetherPlayerAgent`
**Date:** 2026-11-26 00:52 – 00:58 (+08:00, China Standard Time)
**Mode:** Authorized implementation (host hardening only; no playback engine)

---

## FINAL VERDICT: **ACCEPTED**

All six hardening objectives (A–F) are implemented and verified with persistent, machine-
readable evidence. 43 machine-observed checks passed, 0 failed, 0 manual-attested.

---

## 1. Git baseline before changes

| Item | Value |
| --- | --- |
| Branch | `main` |
| HEAD | `84b84fc73a34df89960285ad728ae735a607c2f2` ✔ matches expected |
| `git status --short` | 4 entries: ` M .gitignore`, `?? docs/reports/`, `?? native/`, `?? openspec/changes/p1-native-host/` |
| Six restored screenshots | **all match HEAD blobs** |
| R2 snapshot | 221 files, manifest `E198D706…C279CEBF` |

`.gitignore` diff was the 5-line `native/**/bin/` + `native/**/obj/` addition. No unexplained
changes → proceeded.

---

## 2. Complete list of modified / created files

### Modified (5)

```
native/AetherPlayer.Host/UiRoot.cs            mapping root -> <repo>/src
native/AetherPlayer.Host/HostForm.cs          DevTools gate, CDP gate, explicit loopback bind
native/AetherPlayer.Host/Program.cs           --dump-info probe added
native/AetherPlayer.Host/Messaging/MessageDispatcher.cs   ASCII normalization
openspec/changes/p1-native-host/tasks.md      corrected task states + evidence links
openspec/changes/p1-native-host/design.md     D7 (mapping scope), D8 (build scoping), D6 update
```

### Created (2 source + 1 report + 12 evidence)

```
native/AetherPlayer.Host/BuildInfo.cs                      NEW: compile-time configuration switches
docs/reports/P1-1-HOST-003-SECURITY-HARDENING-REPORT.md    NEW: this report
test-artifacts/p1-1-host-003/                              NEW: 12 evidence files (see §7)
```

**P0 `src/`, `tests/`, `screenshots/`, `package.json`: untouched** (`git status` clean for all).

---

## 3. Security changes with source locations

### 3.1 HOST-003-A — Mapping narrowed to `src/`

| Element | File:line | Change |
| --- | --- | --- |
| `ServedDirectory` | `UiRoot.cs:26` | `public const string ServedDirectory = "src";` |
| `EntryPoint` | `UiRoot.cs:29` | changed from `src/index.html` to `index.html` (relative to the served dir) |
| `Find()` | `UiRoot.cs:35-45` | resolves `<ancestor>/src` and requires `<ancestor>/src/index.html` to exist |
| `ToStartUrl()` | `UiRoot.cs:78` | `https://app.aether.local/index.html` |
| Mapping call | `HostForm.cs:124-127` | unchanged shape, root is now the `src` directory; **`DenyCors` retained** |

**Verified by live fetch from the page** (`mapping-and-bridge-results.json`):

| Path | Result |
| --- | --- |
| `/index.html` | 200, 13,123 B |
| `/styles/tokens.css` | 200, 1,936 B |
| `/styles/app.css` | 200, 20,233 B |
| `/js/main.js` | 200, 41,612 B |
| `/js/rotation.js` | 200, 13,146 B |
| `/js/media-engine.js` | 200, 9,716 B |
| `/../docs/TEST_REPORT-P0-002-R2.md` | **blocked** |
| `/../openspec/changes/p1-native-host/proposal.md` | **blocked** |
| `/../.gitignore` | **blocked** |
| `/../package.json` | **blocked** |

`document.styleSheets.length = 4`; title bar present; 15 controls; empty state intact.

**Known consequence (documented, not a defect):** the "load sample clip" button reads
`test-media/` from the repository root, which is now outside the mapping. It degrades to its
existing caught error path (toast). The empty state and all player controls are unaffected.
Recorded in `design.md` D7 as a decision for a later packaging stage.

### 3.2 HOST-003-B — DevTools off in Release

| Element | File:line | Change |
| --- | --- | --- |
| `EnableDevTools` | `BuildInfo.cs:19/29` | `true` under `#if DEBUG`, `false` otherwise |
| Settings | `HostForm.cs:152` | `settings.AreDevToolsEnabled = BuildInfo.EnableDevTools;` (was hard-coded `true`) |

No message handler, page script or CLI argument can alter it: the value is a compile-time
constant with no runtime setter exposed.

### 3.3 HOST-003-C — CDP hook compiled out of Release

| Element | File:line | Change |
| --- | --- | --- |
| `BuildBrowserArguments()` | `HostForm.cs:201-228` | entire parse path inside `#if DEBUG`; `#else` returns baseline only |
| Port validation | `HostForm.cs:215` | `port < 1024 \|\| port > 65535` → baseline |
| Explicit loopback bind | `HostForm.cs:223` | adds `--remote-debugging-address=127.0.0.1` (was relying on Chromium's default) |
| Probe | `HostForm.cs:242-264` | same `#if DEBUG` scoping; Release branch returns baseline |
| `--dump-info` | `Program.cs:43-73` | runtime-built argument prefix (non-`const`, to avoid IL constant folding) |

**Measured behaviour:**

| Scenario | Debug | Release |
| --- | --- | --- |
| No argument | baseline only | baseline only |
| `--cdp-port=9222` | `… --remote-debugging-port=9222 --remote-debugging-address=127.0.0.1` | baseline only |
| `--cdp-port=80` | baseline only | baseline only |
| `--cdp-port=70000` | baseline only | baseline only |
| `--cdp-port=abc` | baseline only | baseline only |
| Actual listener on launch | **`127.0.0.1:9223` only**, 0 non-loopback | **none**, endpoint unreachable |

**Byte-level IL scan** (UTF-16LE literal heap):

| Literal | Debug | Release |
| --- | --- | --- |
| `remote-debugging-port` | present | **absent** |
| `remote-debugging-address` | present | **absent** |
| `--cdp-port=` | present | present (1 occurrence) |

The single residual occurrence is the **receiver name** `DescribeBrowserArgumentsForTest`
in the `--dump-info` probe — it is not a switch and cannot open a port. This is disclosed
rather than hidden. Release was also launched with `--cdp-port=9222` and produced **no
listening socket** and an unreachable DevTools endpoint.

A non-obvious pitfall found and fixed during this task: `const string flag = "--cdp" +
"-port="` is **folded at compile time**, so the finished literal still landed in Release IL.
It was changed to a non-`const` local so concatenation happens at runtime.

---

## 4. Debug / Release configuration differences

| Aspect | Debug | Release |
| --- | --- | --- |
| `DefineConstants` (measured via `dotnet msbuild -getProperty`) | `TRACE;DEBUG` | `TRACE;RELEASE` |
| DevTools | **enabled** | **disabled** |
| CDP hook | available, 1024–65535, loopback-bound | **compiled out** |
| `--dump-info` | reports hook as enabled | reports hook as disabled |
| Build result | 0 warnings, 0 errors | 0 warnings, 0 errors |
| Output path | `bin\Debug\net10.0-windows\win-x64\` | `bin\Release\net10.0-windows\win-x64\` |

---

## 5. Real HWND / client-area measurements

Obtained via Win32 `MoveWindow` / `ShowWindow` / `GetWindowRect` / `GetClientRect` /
`GetDpiForWindow`. **No Playwright `setViewportSize()` was used.**

| Label | HWND | Window rect | **Client rect** | DPI |
| --- | --- | --- | --- | --- |
| client-1280x800 | 6422690 | 1296×839 | **1280×800** | 96 |
| client-1600x900 | 6422690 | 1616×939 | **1600×900** | 96 |
| maximized | 6422690 | 1936×1048 | **1920×1009** | 96 |
| restored | 6422690 | 1616×939 | **1600×900** | 96 |

Screenshot pixel sizes (verified from image metadata, not from filenames):

| File | Pixels | SHA-256 (first 16) |
| --- | --- | --- |
| `client-1280x800__window.png` | **1280×800** | `6A956BA61EFF90B9` |
| `client-1600x900__window.png` | **1600×900** | `549D906B62419D34` |

The two files are **different** and have the **correct, distinct** pixel dimensions. The
HOST-002 defect (a 1600×900-claimed file that was actually a 1280×800 duplicate) is closed.

---

## 6. NuGet isolation evidence

| Step | Result |
| --- | --- |
| Isolated cache | `%TEMP%\aether-host-003-nuget-cache` (separate from the global cache) |
| Restore command | `dotnet restore --source https://api.nuget.org/v3/index.json --packages <isolated>` |
| Result | **exit 0**, "已还原 … (用时 7.01 秒)" — a genuine download from the official feed |
| Packages obtained | exactly **1** (`microsoft.web.webview2 1.0.4370.26`); no transitive packages |
| SHA-512 of isolated `.nupkg` | matches official `6y+vm…FZ5w==` |
| Payload | nuspec, `buildTransitive/`, both WinForms assemblies, x64 `WebView2Loader.dll`, `LICENSE.txt` all present |
| Build from isolated only | Debug **exit 0**, Release **exit 0** |
| `packageFolders` during that build | `["C:\\Users\\evangel\\AppData\\Local\\Temp\\aether-host-003-nuget-cache"]` — **global cache not used** |
| Global cache modified? | **no** |
| Extra packages introduced? | **none** |

### 6.1 Correction to a HOST-002 finding

HOST-002 flagged `.nupkg.metadata contentHash` as evidence of a non-canonical, hand-made
cache entry. **That inference was wrong.** A normal restore into a clean isolated cache
produces the *identical* `contentHash`
(`fCmdjhw8Gg+…NCEA==`), which is NuGet's internal package hash — not the `.nupkg` SHA-512.
The only genuine difference between the two cache entries was the **nuspec filename casing**
(`Microsoft.Web.WebView2.nuspec` vs `microsoft.web.webview2.nuspec`), which is cosmetic and
does not affect restore or build.

The earlier `NU5037` failure was real and is explained by the cache having lacked an
extracted payload entirely; it has since been exercised by a clean normal restore.

**NuGet reproducibility: PASS.**

---

## 7. Evidence index (`test-artifacts/p1-1-host-003/`)

| File | Content | Checks |
| --- | --- | --- |
| `build-debug.log` | full Debug build output | 0 warnings, 0 errors |
| `build-release.log` | full Release build output | 0 warnings, 0 errors |
| `build-isolated-debug.log` | Debug build using only the isolated cache | exit 0 |
| `build-isolated-release.log` | Release build using only the isolated cache | exit 0 |
| `restore-isolated.log` | isolated restore output | exit 0 |
| `self-test-results.json` | headless protocol + UI discovery | **11 checks** |
| `mapping-and-bridge-results.json` | mapping scope, UI load, IPC, resize, lifecycle | **25 assertions** |
| `lifecycle-checklist.json` | machine-observed launch/close/reopen/orphans | **7 checks** |
| `window-measurements.json` | 4 real HWND + client measurements | 4 records |
| `release-security-check.json` | Debug vs Release DevTools/CDP behaviour | recorded |
| `client-1280x800__window.png` | 1280×800 capture | — |
| `client-1600x900__window.png` | 1600×900 capture | — |
| `summary.json` | aggregated counts + manifest | — |

**Totals: 43 machine checks, 43 passed, 0 failed, 0 manual-attested, 0 skipped.**

Units are reported separately as required: **11 self-test checks**, **25 live assertions**,
**7 lifecycle checks** — never merged into a single ambiguous "N/N".

---

## 8. P0 screenshot integrity

| Check | Result |
| --- | --- |
| `git status --short -- screenshots` | **clean** |
| Six restored files vs HEAD blobs (`git hash-object`) | **all match** |
| Any write into `screenshots/` by this task | **none** |
| `npm run test:e2e` executed | **NO** (prohibited; not attempted) |

---

## 9. R2 snapshot integrity

| Item | Before | After |
| --- | --- | --- |
| File count | 221 | **221** |
| Manifest SHA-256 | `E198D706…C279CEBF` | **`E198D706…C279CEBF`** |
| Any modification | — | **none** |

---

## 10. Acceptance matrix

| Dimension | Verdict | Basis |
| --- | --- | --- |
| Git / P0 baseline integrity | **PASS** | HEAD unchanged, P0 clean, six screenshots match blobs |
| WebView2 mapping scope | **PASS** | `src` served; 4 forbidden paths blocked by live fetch |
| P0 UI resource compatibility | **PASS** | index + 4 CSS + 3 JS modules 200; 15 controls; empty state |
| IPC security boundary | **PASS** | ping/info round trip; unknown/version/playback all correctly rejected |
| Release DevTools disabled | **PASS** | `devToolsEnabled=false` in Release probe; compile-time constant |
| Release CDP excluded | **PASS** | no debugging switch in IL; `--cdp-port=9222` opens no port |
| Debug CDP isolation | **PASS** | listener `127.0.0.1` only, 0 non-loopback; invalid ports rejected |
| Native window size evidence | **PASS** | 1280×800 / 1600×900 / maximized / restored, real HWND, distinct screenshots |
| Test evidence persistence | **PASS** | 43 checks across 5 JSON files + 5 logs, all with timestamps |
| NuGet dependency reproducibility | **PASS** | isolated restore + isolated build; SHA-512 verified |
| OpenSpec consistency | **PASS** | tasks corrected; D7/D8 added; evidence paths real; libmpv still deferred |
| Lifecycle & shutdown | **PASS** | 7/7 machine-observed; 0 orphaned processes |

---

## 11. Remaining items and residual risks

| # | Item | Status | Note |
| --- | --- | --- | --- |
| R1 | Sample-clip button cannot load `test-media/` under the narrowed mapping | **Known, accepted** | Degrades to a caught toast; empty state unaffected. Packaging decision for a later stage. |
| R2 | `--cdp-port=` receiver name still present in Release IL (1 occurrence) | **Known, harmless** | Not a switch; cannot open a port. Disclosed rather than hidden. |
| R3 | Z-order / overlap with a native video surface | **NOT VERIFIED** | No child surface exists yet; belongs to P1-2 |
| R4 | libmpv `wid=HWND` vs render API | **NOT VERIFIED** | P1-0 was research only; no runtime measurement |
| R5 | Installer / code signing / WebView2 runtime prerequisite | **Not started** | Out of scope for P1-1 |
| R6 | DPI verified at 96 only | **Limited** | 100% scaling on this machine; other scalings untested |
| R7 | Global NuGet cache still has original-case nuspec | **Cosmetic** | Does not affect restore or build; isolated restore proves the standard path works |

---

## 12. Protection confirmation

| Check | Result |
| --- | --- |
| P0 `src/`, `tests/`, `screenshots/`, `package.json` modified | **NO** |
| Six restored screenshots still match HEAD blobs | **YES** |
| R2 snapshot files / manifest changed | **NO** (221 / `E198D706…`) |
| Git HEAD | `84b84fc73a34df89960285ad728ae735a607c2f2` — **unchanged** |
| Commit / push / reset / checkout / clean | **none** |
| `.r1-backup` touched | **no** |
| Toolchain / libmpv / FFmpeg installed | **none** |

Final `git status --short`:

```
 M .gitignore
?? docs/reports/
?? native/
?? openspec/changes/p1-native-host/
```

(`test-artifacts/p1-1-host-003/` is covered by the pre-existing `test-artifacts/` ignore rule,
so the evidence is present on disk without adding a new Git entry.)

---

## 13. Conclusion

### **ACCEPTED**

All six hardening objectives are implemented and independently verified:

- **A** — the virtual host now serves **only `src/`**; repository files outside it are unreachable from the page.
- **B** — Release DevTools is a compile-time `false` with no runtime override path.
- **C** — the CDP hook is absent from Release IL; Debug binds explicitly to `127.0.0.1` and validates the port range.
- **D** — native window sizes are measured on the real HWND, and the misleading HOST-002 screenshot is replaced with correct, distinct captures.
- **E** — all 43 checks now have persistent, timestamped, machine-readable evidence.
- **F** — dependency reproducibility is proven from an isolated cache using a normal restore.

P0 sources, tests, screenshots and the R2 snapshot are byte-identical to the starting state,
and no Git history was written. **No playback engine was integrated; P1-2 has not been started.**
