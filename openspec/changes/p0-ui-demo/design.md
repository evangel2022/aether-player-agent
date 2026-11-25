# Design — p0-ui-demo

Short decision records for the non-obvious choices. Each entry states the
decision, the alternatives rejected, and the consequence for later stages.

## D1 — Browser demo on native `<video>`, no framework, no bundler

**Decision.** Plain HTML + CSS + ES modules, served by a ~100-line Node static
server. No React/Vue/Svelte, no Vite, no TypeScript build.

**Alternatives.** React + Vite (faster component iteration but adds ~200 KB,
a toolchain and an install surface for a UI that has one screen); Electron
immediately (premature: the interaction model is what P0 validates).

**Consequence.** Zero cold-start cost and a landing page that a WebView2 shell can
host unchanged in P1. Modules are organised so the player engine is decoupled
from DOM rendering (`src/js/`), which lets a native-core adapter replace
`media-engine.js` without touching the UI layer.

## D2 — Loopback static server instead of opening `index.html` directly

**Decision.** `npm run dev` serves the app on `http://127.0.0.1:<port>/`.

**Reason.** Chromium refuses to load `<track src>` from a `file://` document
("Not allowed to load local resource"), which would make the subtitle feature
untestable and dishonest. ES modules also require a proper origin.

**Consequence.** One extra terminal command. The server is loopback-only and
starts with `Cache-Control: no-store`; it is *not* part of the product, only the
demo harness.

## D3 — Sidecar subtitle auto-detection beyond the file picker

**Decision.** Browsers cannot open two files in one dialog reliably across
platforms, so:
1. A dedicated *Load subtitles* action (multi-select) covers the general case.
2. Opening a media file also probes for a same-basename `.vtt` / `.srt` sibling
   via an `HTTP HEAD` against `/test-media/<basename>.vtt` when the chosen file
   came from the bundled fixture folder.
3. Dragging a video and a subtitle together in one `DataTransfer` attaches them.

**Consequence.** The "typical" case (a film and its `.srt` next to it) works in a
way a user can discover, while the limit is stated in the menu note.

## D4 — `audioTracks` is enumerated, never synthesised

**Decision.** The audio menu reads `video.audioTracks` if the platform provides
it (Safari/WebKit does; Chromium 138 does not). With zero exposed tracks it shows
a disabled item: *"浏览器未暴露音轨信息（检测到 0 条）"* plus the count of tracks
actually present in the container when detectable.

**Rejected.** Listing fake "Track 1 / Track 2" entries — that is precisely the
decorative-button failure the brief forbids.

**Consequence.** In the target environment (Chromium) multi-track switching is a
documented P2 capability, not a P0 claim.

## D5 — AI state is a state machine with an explicit dishonesty guard

**Decision.** `aiEnhance: off | analysing | on`. Turning it on briefly shows
*分析中…* (~600 ms simulated pipeline) then a persistent `AI 模拟` badge on the
stage and an `active` blue→violet gradient on the button. The tooltip and the
badge both contain the words *模拟 / 尚未连接真实模型*.

**Consequence.** The visual language (state, colour, label, badge) is ready for a
real pipeline in P3; only the engine behind `AiEnhanceController` changes.

## D6 — Screenshot via canvas, with a cross-origin guard

**Decision.** Draw `video` into an `OffscreenCanvas`, export PNG, and trigger a
download named `<basename>-<mmm>m<ss>s.png`. If the frame is tainted
(cross-origin media) the player catches `SecurityError` and reports it in a toast
instead of silently saving a black image.

## D7 — Testing strategy: unit for logic, real browser for behaviour

**Decision.**
- `node:test` covers pure functions (time formatting, SRT→VTT, shortcut mapping,
  volume clamping) — fast, no browser.
- `playwright-core` drives the locally installed Chrome with real decoding of the
  generated fixtures. No browser download; `CHROME_PATH` is auto-detected.
- Screenshots are produced by the *same* run that asserts behaviour, so a
  screenshot can never exist without its assertions passing first.

**Consequence.** The test report cites artifact paths, never "by inspection".

## D8 — Traffic lights are decorative

**Decision.** The three dots are plain CSS circles with hover glyphs. Clicking one
shows a toast: *"浏览器 Demo：窗口按钮为视觉参考，不控制真实窗口"*. Real window
control arrives with the Windows shell (P1) where DWM close/minimise/fullscreen
can be wired to native APIs.
