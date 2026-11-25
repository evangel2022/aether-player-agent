# Design — P0-UI-002-R2: adaptive rotation layout (final)

Supersedes the rotation-layout parts of `design.md` (D3). The product decision is
**Fit-to-Available-Area**: the picture is always shown as large as it can be while
staying inside the area above the control bar. The bar is never covered, and the
picture is never pushed outside the stage.

## D6 — The measured boundary is the rotated picture, not a circumscribing square

The earlier attempt sized the `<video>` as a square that circumscribes the picture so
that a CSS `rotate()` could never clip it. That produced a large, mostly empty box:
the square's side is the picture's diagonal (≈1.31× the long side), it inevitably
collided with the control-bar lane, and keeping it inside the stage forced the
picture itself to shrink.

**Decision.** The element box is sized to the *rotated picture*:

```
sideways  = (θ ∈ {90°, 270°})
rotatedW  = sideways ? H : W
rotatedH  = sideways ? W : H
scale     = min(availableWidth / rotatedW, availableHeight / rotatedH)
elementW  = sideways ? displayH : displayW      (the pre-rotation transpose)
elementH  = sideways ? displayW : displayH
transform = translate(-50%,-50%) rotate(θdeg)
```

Because the element *is* the picture after rotation, `getBoundingClientRect()` on the
video returns the real picture corners — which is exactly what the acceptance tests
must measure. No counter-scale is applied: the transpose is rotated, so the on-screen
picture already has the fitted size.

**Rejected:** scaling by a fixed percentage (explicitly forbidden by the task); sizing
to the circumscribing square (described above).

## D7 — The available area is measured from the real boxes

```
availableWidth  = stage.offsetWidth
lane            = ceil(stageRect.bottom − min(controlsStrip.top, bar.top)) + 1
availableHeight = stage.offsetHeight − lane
```

- The lane is derived from the **controls strip and the bar**, whichever starts
  higher, so the bar's hover shadow margin is included.
- The lane is published to CSS as `--bar-lane` and the stage reserves it as
  `padding-bottom`, so the DOM reservation and this calculation cannot drift.
- `+1px` guarantees the picture never touches the bar; the acceptance tests allow a
  ≤1px measuring tolerance, and the measurements land well inside it.

**Rejected:** a hard-coded bar height (drifts with responsive breakpoints and with the
rotation glyph styles).

## D8 — Acceptance rules (asserted from real bounding boxes only)

For every window size × angle:

| Rule | Measurement |
| --- | --- |
| Picture inside the stage | `video` rect within `stage` rect (±1px) |
| Never covers the bar | `video.bottom ≤ bar.top` (±1px) |
| Aspect preserved | `video.w / video.h ≈ rotatedW / rotatedH` |
| Maximal | `video.w ≥ floor(rotatedW·bestScale) − 2` and likewise for height |
| Subtitle upright | subtitle overlay transform angle ≈ 0° |
| Subtitle clear of bar | `subtitle.bottom ≤ bar.top` (±1px) |

CSS properties are never used as evidence.

## D9 — Why TR-03/TR-05 changed

Their original assertions encoded the circumscribing-square model (a square element
box enclosing the picture, `cssWidth ≥ drawn.w`). Under the final product rule the
element box *is* the rotated picture, so those assertions would contradict the
design. They were replaced with the six rules above, measured from live geometry.
No case was deleted and no geometry check was weakened to only inspect CSS values —
containment and bar clearance are still mandatory, and a new maximality rule was
added that did not exist before. The change is recorded here and in the delta spec.

## D10 — Keyboard/bar glyphs at 90°/270°

The one-shot glyph inside each control-bar button is drawn rotated at 90°/270° so its
"up" matches the picture. Labels, tooltips, focus rings and hit boxes stay upright.
This is presentation-only and is covered by TR-02.
