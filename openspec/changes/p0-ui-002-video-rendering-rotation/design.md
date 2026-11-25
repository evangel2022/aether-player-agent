# Design — p0-ui-002-video-rendering-rotation

Decision records for this fix. Numbers refer to the diagnosis in
`test-artifacts/p0-002-diagnosis/`.

## D1 — Root cause: Class B (undecodable container), with a Class A hardening follow-through

**Evidence.** Every supported fixture (MP4/H.264+AAC, WebM/VP9+Opus) renders a real
picture in headless and headed Chrome, at 100/125/150/200 % zoom, through picker,
drag & drop and the sample button, in the live user window too. The user's media
folder (`C:\movie\Media1`) contains `.AVI` and `.RMVB` — containers Chromium
cannot demux (RMVB/RealMedia and most AVI codecs are unsupported), which yields
exactly "no picture" (or audio-only) with no page error.

**Decision.** Treat the report as a Class B capability gap, and close the two gaps
P0 can actually close:

1. **Fail loudly instead of silently.** Before loading, classify the file with
   `canPlayType` on the sniffed container/codec. If the browser answers `''`, do
   not silently show a black stage: show a named error listing the reason
   (e.g. `RealMedia (.rmvb)`) and the supported formats. Audio-only media is
   allowed and clearly labelled `仅音频`.
2. **Remove the Class A risk.** The previous layout put the video in
   `stage − padding-bottom` but let the element's box extend under the bar at
   narrow sizes. The picture is now sized by one aspect-correct box (`rotation.js`
   → CSS variables) that is clamped to the stage and re-applied on resize, zoom and
   fullscreen.

**Rejected:** patching CSS blindly (no evidence it was the cause); adding a codec
shim (out of scope, needs FFmpeg from P2).

## D2 — Rotation state is a single module

`rotation.js` owns `rotateCw() / rotateCcw() / current / apply()`. Expected
state after N clockwise clicks is `(90·N) mod 360`; after M counter-clockwise
clicks is `(360 − 90·M mod 360) mod 360`. The tests assert the transition table
directly and exhaustively.

## D3 — Rotate the picture layer, not the stage

Only the `<video>` element carries `transform: rotate(<deg>deg)`. The stage,
subtitle overlay, badges and the control bar stay upright, which satisfies
"subtitles must not rotate with the video" without any counter-rotation math.

Sizing uses the effective aspect ratio:

```
ratio = 0°/180° ? (vw / vh) : (vh / vw)
fit box into (stageW, stageH − barLane) → boxW, boxH
0°/180°: video.style.width  = boxW, height = boxH
90°/270°: video.style.width  = boxH, height = boxW   (pre-rotation size)
transform: translate(-50%,-50%) rotate(deg)  anchored at the stage centre
```

Because the pre-rotation box is the rotated box swapped, the rotated picture
exactly fills the same box → always fully visible, never under the bar, aspect
preserved. Multiple rotations are idempotent: the style is derived from state, not
accumulated (`rotate(360deg)` never appears because state is modulo 360).

## D4 — Glyph rotation inside buttons at 90°/270°

At 90°/270° (portrait picture), the control-bar glyphs are drawn rotated so their
"up" matches the video's up. The button's accessible name, tooltip and hit-box stay
unrotated, so this changes appearance only and cannot break pointer or keyboard
interaction. Implemented as a single class on `.row` toggled by rotation state.

## D5 — PiP removal is total

No `pictureInPicture`, no `requestPictureInPicture`, no `exitPictureInPicture`, no
`data-pip`, no PiP listeners anywhere in `src/`. A unit test reads the shipped
source files and fails if any of those tokens reappear, so the removal cannot
silently regress.
