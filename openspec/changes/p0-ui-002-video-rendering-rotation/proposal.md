# Change: p0-ui-002-video-rendering-rotation

**Status:** implemented (P0 fix, pending user acceptance)
**Stage:** P0 — UI Demo fix
**Date:** 2026-11-25
**Supersedes nothing; follows `p0-ui-demo`.**

## Why

Manual acceptance reported a severe symptom: *the player has sound but no picture*.
A fix must be preceded by a root-cause investigation, because two very different
classes produce that symptom:

- **Class A** — the media decodes, but CSS/DOM/layering hides it.
- **Class B** — the media itself cannot be decoded by the platform, so nothing is
  painted (an audio-only track, or a container Chromium cannot open).

Separately, two product decisions were taken: remove Picture-in-Picture entirely,
and add manual 90° rotation of the picture.

## What changed

### 1. Video rendering — investigation result

A zero-change diagnostic (`scripts/diagnose-video-rendering.mjs`,
`diagnose-open-paths.mjs`, `diagnose-zoom.mjs`, `diagnose-black-band.mjs`) measured
the application in a real browser. Summary (full matrix in
`test-artifacts/p0-002-diagnosis/`):

| Path tested | Decoder | Picture painted |
| --- | --- | --- |
| MP4 H.264+AAC via file picker (headless) | `readyState=4`, 1280×720 | yes (~90 % bright pixels) |
| MP4 via drag & drop | same | yes |
| MP4 via "载入测试素材" | same | yes |
| WebM VP9+Opus | same | yes |
| MP4 in a **headed** window (real GPU) | same | yes |
| MP4 at browser zoom 125 % / 150 % / 200 % | same | yes |

**Live user window** (real Chrome 158, separate profile, actual display) also
renders the picture correctly.

Therefore the reported symptom is **not aClass A defect in the shipped code**, and
it is **not reproducible with the supported fixtures**. The one environmental fact
that matches the symptom is the media itself: the user's media folder contains
`.AVI` and `.RMVB` files — containers Chromium cannot demux. Class B.

P0 cannot make those playable; that is a decoder capability, scheduled for the
native core (P2, libmpv/FFmpeg). What P0 **can and must** do is stop presenting
"sound-only or nothing" as a healthy state, and stop any layout condition that
could hide a picture that does decode.

#### What this change fixes concretely

1. **Honest failure state (Class B).** A file whose container cannot be decoded now
   produces a named error with the reason and the supported-format list, instead of
   a paused player with sound or a black stage. Detection is done up front with
   `canPlayType` / container sniffing, not by waiting for a silent failure.
2. **Layout hardening (removes Class A risk).** The stage previously reserved the
   control-bar lane with `padding-bottom` while the video filled the padded box; at
   narrow windows the video's bottom edge sat under the bar, and any future overlay
   change could cover the picture. The video now gets its own aspect-correct box
   that can never exceed the stage, never sits under the bar, and is re-measured on
   every resize, zoom and fullscreen change.
3. **Rendering verification built into the suite.** A picture-visible assertion
   (composited pixels, not `video.paused`) is now part of the automated tests, so a
   future regression that hides the video fails the build.

### 2. Picture-in-Picture — removed

Removed entirely: control button, the `more`-menu entry, `data-pip` state,
`enterpictureinpicture` / `leavepictureinpicture` listeners, the engine's `PiP`
capability field, the E2E test and the spec requirement. No dead code is retained.
Fullscreen is untouched.

### 3. Rotation — added

Two icon buttons (rotate counter-clockwise, rotate clockwise) placed after
screenshot, away from primary transport controls.

- State lives once, in `rotation.js` (`0 | 90 | 180 | 270`).
- The view applies the angle through a single CSS variable on the stage, and the
  video is sized from an effective aspect ratio (swapped at 90°/270°), so the
  rotated picture is always fully inside the stage and never under the bar.
- Subtitles, badges and the control bar do **not** rotate: only the picture layer
  receives the transform.
- Rotation never touches `currentTime`, never pauses playback and never writes to
  the media file.
- When the picture is rotated 90°/270°, each control-bar button's one-shot icon
  glyph is also rotated to match the video's orientation, while label, text and
  hit-box stay upright.

## Scope boundaries

Out of scope and untouched: native Windows shell, real AI inference, other
projects, Git history (append-only), any file outside this project directory.

## Impact

| Area | Files |
| --- | --- |
| Rotation state | `src/js/rotation.js` (new) |
| Layout / rendering | `src/styles/app.css`, `src/styles/controls.css` |
| PiP removal + rotation wiring | `src/js/main.js`, `src/js/media-engine.js`, `src/js/utils/menu.js`, `src/index.html` |
| Format guard | `src/js/media-engine.js`, `src/js/utils/mime-hints.js` (new) |
| Tests | `tests/unit/*`, `tests/e2e/*` |
| Docs / specs | this change, `openspec/specs/*`, `docs/*` |

## Acceptance

See `tasks.md`; objective evidence is folded into `docs/TEST_REPORT-P0-002.md`.
