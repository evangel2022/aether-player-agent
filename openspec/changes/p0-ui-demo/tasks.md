# Tasks — p0-ui-demo

Legend: `[x]` done and evidenced · `[ ]` open · `[-]` intentionally deferred.

## Phase 0 — Environment & directory

- [x] Verify `E:\openMedia\aetherPlayerAgent` exists and is empty (0 files, no Git repo)
- [x] Record toolchain: Node 26.13, npm 11.20, Git 2.56, Chrome, Edge
- [x] Confirm no ffmpeg on PATH → plan browser-side fixture generation

## Phase 1 — Initialisation & OpenSpec

- [x] Create `package.json`, `.gitignore`, `README.md`, `AGENTS.md`
- [x] Create `openspec/project.md`, `openspec/README.md`
- [x] Create baseline specs for `player-core`, `player-ui`, `platform-integration`
- [x] Create change `p0-ui-demo` (proposal, design, tasks, delta specs)
- [x] Generate synthetic, watermark-labelled test media + sidecar subtitles
- [x] Initialise Git repository with a first commit (local only, no remote)

## Phase 2 — Player UI

- [x] Window chrome: dark ground, compact title bar, traffic lights, rounded corners
- [x] Video stage: centred, aspect-preserving, black, empty state
- [x] Frosted translucent bottom control bar layout
- [x] Hierarchical popover menu component (rate, subtitles, audio, more)
- [x] AI accent button and simulated-state visuals + badge
- [x] Loading / error / drag-over overlays
- [x] Responsive collapse below 760 px

## Phase 3 — Playback features

- [x] Open via file picker (accept matrix) and drag & drop
- [x] Play / pause / stop-to-start
- [x] ±5 s buttons and ArrowLeft / ArrowRight
- [x] Draggable + clickable progress bar with buffered range
- [x] Current / total time display
- [x] Volume slider, volume keys, mute button and M key
- [x] Playback rate 0.5 / 0.75 / 1 / 1.25 / 1.5 / 2 with active check mark
- [x] Fullscreen via button, F key, double-click; ESC exits via browser
- [x] Picture-in-Picture with capability detection and disabled reason
- [x] Subtitles: picker, drag & drop, sidecar auto-detect, SRT→VTT, on/off
- [x] Audio tracks: enumerate real tracks, switch, or report browser limit
- [x] Screenshot of current frame → PNG download with toast
- [x] Loop toggle
- [x] Keyboard shortcuts with input/menu guard
- [-] Real AI inference — deferred to P3 (button is an explicitly simulated state)

## Phase 4 — Test

- [x] `node:test` unit tests for pure logic (fmtTime, SRT→VTT, shortcut mapping, clamp)
- [x] Real-browser E2E: playback, seek, drag seek, volume, mute, rate, stop
- [x] Real-browser E2E: fullscreen, double-click fullscreen, ESC exit
- [x] Real-browser E2E: AI toggle on/off
- [x] Real-browser E2E: control bar hover show / auto-hide
- [x] Real-browser E2E: resize 720×480 → 1600×900 with overlap check
- [x] Real-browser E2E: drag & drop fixture plays
- [x] Real-browser E2E: console/page error collection must be empty
- [x] Real-browser E2E: subtitles load and render cue text
- [x] Real-browser E2E: screenshot produces a PNG with non-black pixels
- [x] Machine-readable results in `test-artifacts/`

## Phase 5 — Visual acceptance & delivery

- [x] Six screenshots: empty, playing, hover controls, AI on, fullscreen, menu open
- [x] Written `docs/TEST_REPORT.md` distinguishing PASS / FAIL / BLOCKED / NOT TESTED
- [x] Written `docs/KNOWN_ISSUES.md` with browser limits and next-phase plan
