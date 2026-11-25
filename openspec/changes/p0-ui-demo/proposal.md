# Change: p0-ui-demo

**Status:** implemented (P0 deliverable, pending user acceptance)
**Stage:** P0 — UI Demo
**Date:** 2026-11-25

## Why

Before investing in a libmpv-based Windows shell and embedded AI models, the
product's core interaction — *open a file and watch it with one unobtrusive
control bar* — must be validated cheaply. A browser demo on native HTML5
`<video>` reaches an operable player in hours, exercises every common control,
and exposes exactly which capabilities (multi-track, embedded subtitles,
frame-accurate capture) will require the native core later.

## What changes

Build a self-contained, dependency-free (no framework, no bundler) UI demo that:

1. Renders a QuickTime-flavoured window: dark ground, compact title bar, three
   decorative traffic lights, rounded corners, centred video, no sidebars.
2. Provides a floating frosted-glass bottom control bar that appears on hover and
   auto-hides during playback.
3. Implements the full common control set: open, drag & drop, play, pause, stop,
   ±5 s, draggable progress, time display, volume, mute, 0.5–2× rate, fullscreen,
   double-click fullscreen, PiP, subtitle loading (sidecar + picker + SRT→VTT),
   audio-track menu, frame screenshot, loop, and keyboard shortcuts.
4. Implements one blue `✦ 一键画面处理` button that owns a clearly simulated
   enhancement state and says no model is connected.
5. Ships synthetic, watermark-labelled test media and an automated real-browser
   test suite so that every PASS in the report has evidence.

## Scope boundaries (explicit)

- **Out of scope:** history list, media library, play queue, accounts, AI
  parameter console, cloud services, real AI inference, native playback core.
- The demo is a *browser* demo. Browsers cannot read embedded subtitle or
  multi-track audio streams from MKV/MP4; the UI reports this limitation instead
  of faking it.

## Impact

| Area | Impact |
| --- | --- |
| `src/` | New: `index.html`, `styles/`, `js/` ES modules |
| `scripts/serve.mjs` | Loopback static server (needed so `<track src>` can load) |
| `scripts/make-test-media.mjs` | Synthetic fixture generator (Chrome needed) |
| `tests/unit` | `node:test` pure-logic tests (time formatting, SRT→VTT, shortcuts) |
| `tests/e2e` | Playwright-driven real browser suite + screenshot capture |
| Docs | `README.md`, `AGENTS.md`, `docs/TEST_REPORT.md`, `docs/KNOWN_ISSUES.md` |

## Acceptance

See `tasks.md`. Objective acceptance lives in `docs/TEST_REPORT.md`, where every
row is PASS / FAIL / BLOCKED / NOT TESTED with the artifact that proves it.
