# Change: p1-native-host

**Status:** implemented (P1-1 host skeleton)
**Stage:** P1-1 --Native host skeleton
**Date:** 2026-11-26
**Predecessor:** `p0-ui-002-video-rendering-rotation` (accepted), `P1-0` engine selection (READY FOR P1-1)

## Why

The P0 UI is accepted, but it runs in a browser that cannot decode the user's real media
library (`.avi`, `.rmvb`, `.mkv`). P1 replaces the browser tab with a native Windows
application. Before wiring a playback engine (P1-2+), the shell itself must exist and be
proven: a real WinForms window that hosts the unchanged P0 UI through WebView2, with a
controlled message channel to native code.

This change deliberately contains **no playback engine**. It exists to answer one
question with evidence: *can the accepted P0 UI run unmodified inside a native Windows
host, offline, with a safe native bridge?*

## What changed

1. **Native host project** at `native/AetherPlayer.Host/` --.NET 10 WinForms, x64, WinExe.
2. **WebView2 integration** --the P0 UI is served from the repository's own `src/` tree
   through a virtual host (`https://app.aether.local`), so ES modules, relative CSS and
   relative assets work exactly as in a browser, from disk, with no network.
3. **Message protocol v1** --versioned JSON, explicit type, strict validation, stable
   error codes, and an explicit `ENGINE_NOT_CONNECTED` reply for playback commands.
4. **Failure surfacing** --missing UI folder, missing WebView2 runtime, or a failed
   navigation each produce a readable in-window diagnostic instead of a blank screen.
5. **Headless self-test** (`--selftest`) so the protocol and UI discovery can be verified
   without a desktop session.

## Scope boundaries (explicit non-goals)

- No libmpv, FFmpeg, GStreamer or libVLC integration.
- No media decoding, no audio/video pipeline, no subtitle engine.
- No AI processing.
- No changes to P0 source files, tests, or visual design.
- No installer, no packaging, no code signing.
- No toolchain installation.

## Impact

| Area | Change |
| --- | --- |
| `native/AetherPlayer.Host/` | new: 8 source files (csproj, manifest, 6 C# files) |
| `openspec/changes/p1-native-host/` | new: this proposal, design, tasks, spec deltas |
| `.gitignore` | add `native/**/bin/` and `native/**/obj/` |
| P0 `src/`, `tests/`, `openspec/specs/` | **unchanged** |
| NuGet | one pinned package: `Microsoft.Web.WebView2` 1.0.4370.26 |

## Acceptance

`A1`A13` from the P1-1 task; evidence in
`docs/reports/P1-1-HOST-001-EXECUTION-REPORT.md`.
