# Tasks — p0-ui-002-video-rendering-rotation

Legend: `[x]` done + evidenced · `[ ]` open · `[-]` deliberately deferred

## Phase 0 — Read-only diagnosis

- [x] Git branch / HEAD / working tree recorded (`main`, `ad0dcc0`, clean)
- [x] Project structure and video implementation reviewed
- [x] Media element state captured (videoWidth/Height, readyState, networkState, error)
- [x] Lifecycle events captured (loadstart → … → playing; no error/stalled)
- [x] Computed styles captured (display/visibility/opacity/position/z-index/object-fit/transform)
- [x] Geometry and layering captured (video vs stage vs bar; `elementFromPoint`)
- [x] Composited-pixel sampling of the picture area (not just `paused=false`)
- [x] All open paths compared: picker, drag & drop, sample button, WebM, headed window
- [x] Zoom matrix: 100/125/150/200 %
- [x] Live user window inspected through CDP (real display, real GPU)
- [x] Cause classified: **Class B** (user media are `.AVI`/`.RMVB`, undecodable by Chromium); no Class A defect reproducible with supported media
- [x] Class A risk identified: video box could extend under the control bar at narrow widths

## Phase 1 — Video rendering

- [x] Single aspect-correct, rotation-aware picture box owner (`rotation.js`)
- [x] Video can never exceed the stage or sit under the bar
- [x] Re-measure on resize, browser zoom, fullscreen change, metadata change
- [x] Undecodable container/format detected up-front and reported by name
- [x] Audio-only files stay playable and are labelled `仅音频`
- [x] Black background and macOS-style chrome unchanged
- [x] Subtitles, progress bar and transport unaffected

## Phase 2 — Picture-in-Picture removal

- [x] Control button removed from HTML
- [x] `more`-menu PiP entry removed
- [x] `requestPictureInPicture` / `exitPictureInPicture` calls removed
- [x] PiP capability field removed from the engine
- [x] `enterpictureinpicture` / `leavepictureinpicture` listeners removed
- [x] `data-pip` state removed
- [x] Old E2E PiP test replaced by a regression guard asserting absence
- [x] Fullscreen path untouched and re-verified

## Phase 3 — Rotation feature

- [x] `rotation.js` state machine `0 | 90 | 180 | 270`
- [x] Clockwise button and counter-clockwise button in the main bar
- [x] Rotation applies to the picture only; subtitles stay upright
- [x] 90°/270° swap display width/height constraints
- [x] Rotated picture stays inside the stage and above the bar
- [x] Playback progress and pause state untouched by rotation
- [x] Repeated rotation cannot accumulate transform error (state-derived styles)
- [x] Control-bar glyphs rotate with the picture at 90°/270° (labels stay upright)
- [x] Unit tests for the transition table (including mixed sequences)

## Phase 4 — UI adjustment

- [x] Rotation buttons placed after screenshot (low-frequency group)
- [x] Control spacing and responsive collapse preserved
- [x] No sidebar / library / queue added

## Phase 5 — Tests

- [x] Unit: rotation math, format classification, PiP-absence source guard, SRT/VTT
- [x] E2E: picture-visible assertions (composited pixels) for MP4 and WebM
- [x] E2E: rotation matrix (12 cases from the task table)
- [x] E2E: rotation × playback, × seeking, × resize, × subtitles
- [x] E2E: PiP absent from DOM and menu; fullscreen still works
- [x] E2E: undecodable file reports a named error
- [x] Full regression: `npm run test:all`
- [x] Before/after screenshots and rotation screenshots saved
