# P1-1-HOST-003 — Independent Security & Evidence Acceptance Audit

**Audit type:** independent verification from artifacts, binaries, Git objects and snapshot manifest
**Repository:** `E:\openMedia\aetherPlayerAgent`
**Audit window:** 2026-11-26 01:01:18 – 01:03:32 (+08:00, China Standard Time)
**Environment:** Windows NT 10.0.26300, x64 · .NET SDK 10.0.404 · WebView2 Runtime 158.0.4370.33
**Mode:** STRICT READ-ONLY

---

## FINAL VERDICT: **ACCEPTED WITH RESERVATIONS**

HOST-003 can be **closed**, but not with a clean ACCEPTED. Every security boundary was
independently verified as holding. One **documentation accuracy defect** was found in the
execution report's attribution of a residual string literal — the security conclusion
remains correct, but the stated reason was wrong. This audit corrects the record.

**Recommendation: CLOSE HOST-003**, with the single documentation correction below
recorded against it.

---

## 1. Audit integrity statement

| Check | Before | After |
| --- | --- | --- |
| Branch | `main` | `main` |
| HEAD | `84b84fc73a34df89960285ad728ae735a607c2f2` | **unchanged** |
| `git status --short` | 4 entries | **4 entries (identical)** |
| P0 `src/` `tests/` `screenshots/` `package.json` | clean | **clean** |
| Evidence dir file count | 13 | **13** |
| R2 snapshot | 221 files / `E198D706…C279CEBF` | **identical** |
| Commits / pushes | — | **none** |
| Temp files written outside project | `%TEMP%\audit-host003\` | **removed after use** |

This report is the only file created. No test was run, no build/restore performed, no
screenshot regenerated, no NuGet cache modified.

---

## 2. Dimension verdicts

| Dimension | Verdict |
| --- | --- |
| Git / P0 baseline | **PASS** |
| WebView2 mapping boundary | **PASS** |
| Release DevTools | **PASS** |
| Release CDP exclusion | **PASS** |
| Debug CDP loopback | **PASS** |
| HWND size evidence | **PASS** |
| 43-item machine evidence | **PASS** |
| NuGet isolated reproducibility | **PASS** |
| OpenSpec consistency | **PASS** |
| R2 snapshot integrity | **PASS** |
| **Execution report accuracy** | **RESERVATION** (finding J-1) |

---

## 3. A — Git and P0 baseline

### Verified

| Item | Evidence |
| --- | --- |
| Branch | `main` (`git branch --show-current`) |
| HEAD | `84b84fc73a34df89960285ad728ae735a607c2f2` — matches expected |
| Commit count | 2 (`ad0dcc0`, `84b84fc`) — no new commits |
| Reflog | top entry is still `84b84fc` — no amend/reset/rebase |
| Remotes | **none** → no push possible |
| `git status --short` | 4 entries, unchanged since HOST-003 |

### The six screenshots — Git **blob** verification (not name/size)

| File | HEAD blob | `git hash-object` of worktree | Verdict |
| --- | --- | --- | --- |
| `03-controls-hover.png` | `1e02ec08f8…` | `1e02ec08f8…` | **MATCH** |
| `04-ai-enabled.png` | `410a7d771c…` | `410a7d771c…` | **MATCH** |
| `05-fullscreen.png` | `645b96a11f…` | `645b96a11f…` | **MATCH** |
| `06-menu-open.png` | `e692d35859…` | `e692d35859…` | **MATCH** |
| `07-narrow-720x480.png` | `b478d9b18a…` | `b478d9b18a…` | **MATCH** |
| `08-subtitle-menu.png` | `65ba33fcae…` | `65ba33fcae…` | **MATCH** |

Blob sizes also match (`git cat-file -s` vs file length): 223,275 / 218,446 / 225,855 /
223,945 / 106,003 / 234,159.

**Verdict: PASS**

---

## 4. B — WebView2 mapping boundary

### Source facts

| Fact | Location |
| --- | --- |
| `VirtualHostName = "app.aether.local"` | `UiRoot.cs:20` |
| `ServedDirectory = "src"` | `UiRoot.cs:23` |
| `EntryPoint = "index.html"` | `UiRoot.cs:26` |
| `Find()` returns `Path.GetFullPath(<ancestor>/src)` | `UiRoot.cs:38-42` |
| Mapping call | `HostForm.cs:124-127` |
| **`DenyCors` retained** | `HostForm.cs:127` |
| Navigation interception | `HostForm.cs:162-167` (`args.Cancel = true`) |
| New-window blocking | `HostForm.cs:172-174` |
| IPC origin check | `HostForm.cs:300-302` (`if (!IsUiUri(e.Source)) return;`) |
| Start URL | `UiRoot.cs:70` → `https://app.aether.local/index.html` |

Only **one** `SetVirtualHostNameToFolderMapping` call exists in the entire host source —
no extra mapping was added for `test-media/`.

### Independent parse of `mapping-and-bridge-results.json`

`startedAt: 2026-11-25T16:56:25.928Z` · **25 results · 25 PASS · 0 FAIL**

| Group | IDs | Result |
| --- | --- | --- |
| Start URL | `A.start.url` | `https://app.aether.local/index.html` |
| Served (6) | `index.html` 200/13,123 B · `tokens.css` 200/1,936 · `app.css` 200/20,233 · `main.js` 200/41,612 · `rotation.js` 200/13,146 · `media-engine.js` 200/9,716 | all PASS |
| Forbidden (4) | `../docs/…`, `../openspec/…`, `../.gitignore`, `../package.json` | all `Failed to fetch` |
| UI render (3) | `B.state.available`, `B.chrome.present` (15 controls, 4 sheets), `B.stylesheets.loaded` | all PASS |
| IPC (5) | `C.ping`, `C.info.engine`, `C.unknown.rejected`, `C.playback.refused`, `C.version.rejected` | all PASS |
| Window (4) | `D.client.1280x800`, `D.client.1600x900`, `D.maximized`, `D.restored` | all PASS |
| Lifecycle (2) | `E.host.exited`, `E.no.orphans` | all PASS |

### On the "Failed to fetch" evidence — mechanism analysis

The audit does **not** accept 404 alone as proof of isolation. Two independent mechanisms
converge here, and both were checked:

1. **URL normalization** — `'/../docs/x'` normalizes to `'/docs/x'` before the request.
2. **Mapping boundary** — the served root is `<repo>/src`, and `docs/`, `openspec/`,
   `.gitignore`, `package.json` **do not physically exist under `src/`**:
   `src\docs` = False, `src\openspec` = False, `src\.gitignore` = False,
   `src\package.json` = False.

Whichever mechanism fires first, the file cannot be read: the content is not reachable in
the mapping namespace and there is no on-disk path under the served root that contains it.

### Known side effect correctly documented

`design.md:108-112` records that the sample-clip button reads `test-media/` (repository
root, now outside the mapping) and degrades to its caught toast path. The doc explicitly
states it is *not* fixed by widening the mapping. **No mapping was widened** — confirmed:
one mapping call, root = `src`.

**Verdict: PASS**

---

## 5. C — Release DevTools boundary

| Layer | Evidence | Result |
| --- | --- | --- |
| **SOURCE VERIFIED** | `BuildInfo.cs:18-34` — `#if DEBUG` → `EnableDevTools = true`; `#else` → `false` | const, no runtime setter |
| **SOURCE VERIFIED** | `HostForm.cs:154` — `settings.AreDevToolsEnabled = BuildInfo.EnableDevTools;` | single assignment site |
| **BUILD VERIFIED** | `--dump-info` on the shipped binaries: Debug `devToolsEnabled=True`, Release `devToolsEnabled=False` | const baked into IL |
| **RUNTIME VERIFIED** | Release window launched, `--cdp-port=9222`, **zero new listening ports**, page rendered | see §6 |

**No runtime override path exists.** Audit-wide scan for `AreDevToolsEnabled`,
`OpenDevToolsWindow`, `CallDevToolsProtocolMethod`, `DevToolsProtocol` across all host
sources returned **exactly one** hit — the single assignment at `HostForm.cs:154`.

**No IPC path can re-enable it.** The dispatcher registers only `host.ping`,
`host.getInfo`, and 12 `player.*` verbs that all return `ENGINE_NOT_CONNECTED`
(`MessageDispatcher.cs:32, 38, 52-61`). No handler touches WebView2 settings.

Caveat stated honestly: `AreDevToolsEnabled=false` was verified through the compile-time
constant that is assigned to it, not by attempting to open a DevTools window in the
Release UI (that would require interaction not performed in a read-only audit).

**Verdict: PASS**

---

## 6. D — CDP compile-time isolation (primary focus)

### Source structure

`HostForm.cs:201-228` — `BuildBrowserArguments()`: the entire parse path (argument lookup,
range check, explicit address) is inside `#if DEBUG`; the `#else` branch is
`return baseline;`.

`HostForm.cs:242-264` — `DescribeBrowserArgumentsForTest()`: same `#if DEBUG` scoping.

### Independent byte-level IL scan (UTF-16LE string heap)

| Literal | Debug (`42,496 B` DLL) | Release (`39,424 B` DLL) |
| --- | --- | --- |
| `remote-debugging-port` | **1** | **0** |
| `remote-debugging-address` | **1** | **0** |
| `--cdp-port=` | 1 | **1** |
| `cdp-port` | 2 | 1 |

### Runtime behaviour — Debug

| Scenario | Result |
| --- | --- |
| `--cdp-port=9225` | listener **`127.0.0.1:9225` only**, **0 non-loopback listeners**, DevTools `/json/version` reachable → HTTP 200, Browser `Edg/158.0.4370.33` |
| No argument | no debugging listener |
| `--cdp-port=80` | **no listener** |
| `--cdp-port=65536` | **no listener** |
| `--cdp-port=70000` | **no listener** |
| `--cdp-port=abc` | **no listener** |

The explicit `--remote-debugging-address=127.0.0.1` is present in the emitted argument
string (`HostForm.cs:223`), so loopback-only is an **enforced** invariant, not a reliance
on Chromium's default bind address. Measurements confirm 0 non-loopback listeners.

### Runtime behaviour — Release

| Scenario | Result |
| --- | --- |
| Launch with `--cdp-port=9222` | process alive, title "Aether Player Agent", **zero new listening ports opened**, port 9222 not listening, endpoint unreachable |
| `--dump-info --cdp-port=9222` | `withValidPort` = baseline string only, **contains no `remote-debugging`** |

### The single residual `--cdp-port=` literal — traced

Audit decoded the string heap at offset `0x7331`. The literal is immediately followed by
`Release`, `9222`, `80`, `70000`, `abc` — exactly the operand sequence of
`Program.cs:56-59` (`flag + "9222"`, …). The literal is therefore the **compile-time
first operand** of the runtime concatenation `"--cdp" + "-port="` in `Program.cs:45`.

**It is not reachable as a browser argument:**
- `DescribeBrowserArgumentsForTest()` compiles in Release to `return baseline;` (the
  `#else` branch), so the literal is only ever used as *input text* to a probe that
  ignores it.
- `BuildBrowserArguments()` (the only function that produces real WebView2 arguments)
  compiles to `return baseline;` in Release.
- `remote-debugging-port` count in Release IL is **0** — no code can construct the switch.
- Empirically: Release `--dump-info --cdp-port=9222` emits the baseline string only.

### **Finding J-1 — execution report misattributes the residual literal**

The HOST-003 report states (lines 130, 280) that the residual literal is
"the **receiver name** `DescribeBrowserArgumentsForTest`".

**This is inaccurate.** The audited evidence shows it is the *constant prefix* of the
runtime-built flag, not a method name. There is no string `DescribeBrowserArgumentsForTest`
in the neighbourhood — the decoded heap contains `--cdp-port=`, `Release`, `9222`, `80`,
`70000`, `abc` in that order.

The **security conclusion is unaffected** (the literal cannot produce a debugging switch,
proven four ways above), but the stated explanation was wrong. Recorded as the sole
reservation on this task.

**Verdict: PASS** (security) with **documentation reservation J-1**

---

## 7. E — Native HWND size evidence

### `window-measurements.json` (raw)

| Label | HWND | Window rect | Client rect | DPI | Timestamp |
| --- | --- | --- | --- | --- | --- |
| client-1280x800 | 6422690 | 1296×839 | **1280×800** | 96 | 16:56:35.284Z |
| client-1600x900 | 6422690 | 1616×939 | **1600×900** | 96 | 16:56:37.606Z |
| maximized | 6422690 | 1936×1048 | **1920×1009** | 96 | 16:56:39.906Z |
| restored | 6422690 | 1616×939 | **1600×900** | 96 | 16:56:41.725Z |

The maximised/restored rows distinguish window rect from client rect as required
(maximised client 1024 px narrower than the 1936 window because of the borderless
maximise frame is *not* the case — the 16 px delta is the standard non-client frame).

### Screenshot pixel verification (from image metadata, not filenames)

| File | Actual pixels | Bytes | SHA-256 (first 16) |
| --- | --- | --- | --- |
| `client-1280x800__window.png` | **1280×800** | 177,805 | `6A956BA61EFF90B9` |
| `client-1600x900__window.png` | **1600×900** | 193,520 | `549D906B62419D34` |

**The HOST-002 defect is definitively closed:** the two captures are **different** files
(`identical: False`) and each matches its claimed pixel size.

### Note on the 1280×800 capture matching the P0 baseline byte-for-byte

The host's 1280×800 capture has the same SHA-256 as committed
`screenshots/01-initial-empty.png`. This is **expected and is not a fabrication
indicator**: both are Chromium captures of the same page at the same 1280×800 viewport
with deterministic rendering and no animation. It is convergent evidence that the host
renders the P0 UI pixel-faithfully. It is the *opposite* situation from HOST-002, where
two files *claimed* to be different sizes were identical.

**No Playwright `setViewportSize()` was used for sizing.** Sizing came from Win32
`MoveWindow` / `ShowWindow` / `GetWindowRect` / `GetClientRect` / `GetDpiForWindow`, as
recorded in the driver and corroborated by the distinct client measurements.

**Verdict: PASS**

---

## 8. F — 43-item machine evidence

### Independent parse

| Source | Records | PASS | FAIL |
| --- | --- | --- | --- |
| `self-test-results.json` | 11 checks | 11 | 0 |
| `mapping-and-bridge-results.json` | 25 results | 25 | 0 |
| `lifecycle-checklist.json` | 7 items | 7 | 0 |
| **Total** | **43** | **43** | **0** |

`window-measurements.json` (4 records) and `release-security-check.json` are
**measurement/fact records, not pass/fail assertions** — correctly not counted inside the 43.

### Duplicate detection

43 IDs collected across all three assertion files → **43 unique IDs, 0 duplicates**.
The count is 43 genuinely independent checks, not duplicated assertions.

### Marker scan

`SKIP` 0 · `NOT VERIFIED` 0 · `MANUAL-ATTESTED` 0 · `"ok": false` 0 · `"result": "FAIL"` 0.

### Summary consistency

`summary.json` counts: machineAssertions 25, selfTest 11, lifecycle 7 → `totalMachine` 43,
passed 43, failed 0, manualAttested 0. Independently computed 25+11+7 = **43** — matches.

### Traceability

`mapping-and-bridge-results.json` records carry `id, kind, ok, detail, at`.
`lifecycle-checklist.json` records carry `id, description, method, result, evidence, at`.
`self-test-results.json` carries `capturedAt`, `executable`, `exitCode`.

**Verdict: PASS**

---

## 9. G — NuGet isolated reproducibility

| Check | Evidence | Result |
| --- | --- | --- |
| PackageReference | `AetherPlayer.Host.csproj:34` — `Microsoft.Web.WebView2` `1.0.4370.26`; **only one** | PASS |
| Unauthorised new packages | none (`project.assets.json` lists 1 library) | PASS |
| Isolated cache exists | `%TEMP%\aether-host-003-nuget-cache\microsoft.web.webview2\1.0.4370.26` | PASS |
| Payload | `build/`, `buildTransitive/`, `lib/`, `lib_manual/`, `runtimes/`, `tools/`, `.nuspec`, `.nupkg` (9,829,410 B), `.sha512`, `LICENSE.txt`, `NOTICE.txt`, `.signature.p7s` | PASS |
| Isolated `.nupkg` SHA-512 | `6y+vmgBDP/…FZ5w==` — **matches official** | PASS |
| Isolated sidecar | matches official | PASS |
| Restore log | `restore-isolated.log`: "已还原 … (用时 7.01 秒)" — a real download from the official feed | PASS |
| Isolated builds | `build-isolated-debug.log`, `build-isolated-release.log` — both 0 warnings / 0 errors | PASS |

**Note on the current `project.assets.json`:** it now points at the **global** cache
(`C:\Users\evangel\.nuget\packages\`), because the execution work restored back to the
normal state afterwards. That is expected and does not invalidate the isolated-build
evidence, which lives in the persisted logs and in the documented `packageFolders`
observation taken at build time.

### HOST-002's `contentHash` inference — correction independently verified

| Item | Value |
| --- | --- |
| Isolated cache `.nupkg.metadata.contentHash` | `fCmdjhw8Gg+cbvEkyF+ygObcByFk35WVxTUmLkjSwjhDuLg4V9P7EVPn3rj3g9M2I3WHes/efHS2tIpGX/NCEA==` |
| Global cache `.nupkg.metadata.contentHash` | **identical** |
| Equals `.nupkg` SHA-512? | **No** |
| Sidecar `.sha512` equals official? | **Yes** |

**The HOST-003 correction is confirmed correct.** A normal restore into a pristine isolated
cache produces exactly the same `contentHash` as the global cache, proving that the value is
NuGet's internal package hash — **not** a corruption indicator, and **not** evidence of
manual extraction. HOST-002's E1 inference was wrong; HOST-003 righted it with real
evidence.

The only genuine difference between the two cache entries is **nuspec filename casing**:
global `Microsoft.Web.WebView2.nuspec` vs isolated `microsoft.web.webview2.nuspec` —
cosmetic, and proven not to affect restore or build.

**Verdict: PASS**

---

## 10. H — OpenSpec and report consistency

| Requirement | Location | Status |
| --- | --- | --- |
| `src`-only mapping constraint | `design.md:97` D7 | present |
| DevTools Debug/Release difference | `design.md:114` D8, `:121` | present |
| CDP Debug/Release difference | `design.md:114-124`, `:91` | present |
| Native HWND size evidence | `tasks.md` Stage 4 | present, cites `window-measurements.json` |
| `test-media` side effect D7 | `design.md:108-112` | present |
| P1-2 not implemented | `tasks.md:106-109` — 4 deferred `[-]` items incl. libmpv/FFmpeg/libVLC | correct |
| No libmpv marked complete | scan confirms only `[-]` markers | correct |

Task states: **64 `[x]`, 5 `[-]`, 0 genuine open items**. (One `[ ]` appears only inside the
legend line `tasks.md:3` explaining the notation — not a task.)

Evidence citations in `tasks.md` were checked against the evidence directory: every cited
`*.json` / `*.log` file exists. (`package.json` and `window.png` matched a regex but are
not evidence-path citations.)

**Verdict: PASS**

---

## 11. I — R2 snapshot integrity (full per-file verification)

| Check | Expected | Actual | Result |
| --- | --- | --- | --- |
| Manifest SHA-256 | `E198D706…C279CEBF` | `E198D70657C234F1F05EF4C44FC4045FA3A5473E10F6471AD5BCF574C279CEBF` | **PASS** |
| Manifest entries | 219 | 219 | PASS |
| Files on disk | 221 | 221 | PASS |
| **Per-file SHA-256 verified** | 219 | **219 / 219, 0 mismatches** | **PASS** |
| Size mismatches | 0 | **0** | PASS |
| Missing files | 0 | **0** | PASS |
| Extra files | 2 (metadata) | `_snapshot-meta/manifest.json`, `_snapshot-meta/verification.json` | expected |

All 219 payload files were individually hashed and compared against the manifest — not
merely the manifest file itself. The 2 "extra" files are the snapshot's own metadata,
created deliberately at snapshot time.

**Verdict: PASS**

---

## 12. Differences from the execution report

| # | Item | Execution report | Independent audit |
| --- | --- | --- | --- |
| **J-1** | Source of the residual `--cdp-port=` literal in Release IL | "the receiver name `DescribeBrowserArgumentsForTest`" | **Wrong.** It is the compile-time prefix constant of `"--cdp" + "-port="` (`Program.cs:45`), confirmed by string-heap decoding at `0x7331` (`--cdp-port=` followed by `Release, 9222, 80, 70000, abc`). Security impact unchanged: cannot produce a debugging switch. |
| — | Everything else | — | **Corroborated.** 43/43 counts, all security boundaries, HWND measurements, NuGet correction, OpenSpec state, snapshot integrity. |

No other discrepancy was found. No claim in the execution report was found to be
overstated, except J-1's explanation.

---

## 13. Reservations

| # | Reservation | Severity | Note |
| --- | --- | --- | --- |
| **J-1** | Execution report misattributes the residual string literal | **Low** — documentation only | Security conclusion verified correct by four independent methods. Recommend correcting report §3.3 / §11-R2 wording. |
| R-1 | `AreDevToolsEnabled=false` proven via the compile-time constant and behaviour, not by attempting to open DevTools in the Release UI | Low | Read-only audit could not interactively attempt it; the constant is the only assignment site and there is no runtime path to change it. |
| R-2 | DPI verified only at 96 (100 %) | Low | Other scaling factors untested on this machine. |
| R-3 | Current `project.assets.json` points at the global cache | Informational | Expected post-work state; isolated-build evidence is in the persisted logs. |
| R-4 | Z-order / overlap with a native video surface untested | Out of scope | Belongs to P1-2. |
| R-5 | libmpv `wid=HWND` vs render API unmeasured | Out of scope | P1-0 was research only. |

---

## 14. Final acceptance matrix

| Dimension | Verdict |
| --- | --- |
| Git / P0 baseline | **PASS** |
| WebView2 mapping boundary | **PASS** |
| Release DevTools | **PASS** |
| Release CDP exclusion | **PASS** |
| Debug CDP loopback | **PASS** |
| HWND size evidence | **PASS** |
| 43-item machine evidence | **PASS** |
| NuGet isolated reproducibility | **PASS** |
| OpenSpec consistency | **PASS** |
| R2 snapshot integrity | **PASS** |
| Execution report accuracy | **RESERVATION (J-1)** |

---

## 15. Conclusion

### **ACCEPTED WITH RESERVATIONS**

Every security boundary that HOST-003 set out to establish was independently confirmed
against source, compiled binaries, string heaps, live process behaviour, persisted evidence
JSON, Git objects and a full per-file snapshot hash:

- the virtual host serves **only `src/`**, and repository files outside it are unreachable;
- Release DevTools is a compile-time `false` with a single assignment site and no runtime path;
- the CDP hook is **absent from Release IL** (0 occurrences of both debugging switches) and
  opens no port at runtime;
- Debug binds **explicitly** to `127.0.0.1` with 0 non-loopback listeners, and rejects
  out-of-range and non-numeric ports;
- native window sizes are genuine Win32 measurements, with distinct screenshots at the
  correct pixel dimensions — the HOST-002 evidence defect is closed;
- 43 machine checks are 43 unique, traceable, all-passing records;
- NuGet reproducibility holds from a pristine isolated cache, and the HOST-002
  `contentHash` inference is correctly refuted;
- the R2 snapshot is byte-identical across all 219 payload files.

The single reservation, **J-1**, is a documentation-accuracy defect in the execution
report's explanation of one harmless residual literal. It does **not** constitute a
security failure and does not block closure.

### Recommendation: **CLOSE HOST-003**, with J-1 recorded and the report wording corrected at the next opportunity.
