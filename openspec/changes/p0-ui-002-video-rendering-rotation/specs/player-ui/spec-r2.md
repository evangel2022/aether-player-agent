# Delta — player-ui (change `p0-ui-002-video-rendering-rotation`, revision R2)

This delta **replaces** the `picture-rotation` requirement added by the first
revision. The behaviour changed because the original sizing model (a circumscribing
square) could not simultaneously satisfy "picture as large as possible" and "never
cover the control bar". Product decision: **Fit-to-Available-Area**.

## MODIFIED Requirements

### Requirement: picture-rotation
The control bar SHALL provide one clockwise and one counter-clockwise 90° rotation
control for the picture. Rotation SHALL affect display only.

The picture SHALL be displayed as the largest aspect-correct fit of the area above
the control bar, for every rotation angle and window size.

#### Scenario: Clockwise / counter-clockwise cycle
- **GIVEN** a freshly opened media at rotation 0°
- **WHEN** the clockwise control is activated four times
- **THEN** the reported rotation is 90°, 180°, 270°, 0° in that order
- **AND** from 0° the counter-clockwise control yields 270°, then 180°, 90°, 0°

#### Scenario: Geometry after rotation (Fit-to-Available-Area)
- **GIVEN** a window of W×H pixels and media of w×h
- **WHEN** the rotation is 90° or 270°
- **THEN** the on-screen picture is measured as (h, w) and is scaled by
  `min(availableWidth / rotatedWidth, availableHeight / rotatedHeight)`
- **AND** the picture's four corners lie inside the stage
- **AND** the picture's bottom edge is at or above the control bar's top edge
- **AND** the aspect ratio equals the rotated aspect ratio

#### Scenario: Available area comes from the DOM
- **WHEN** the available height is computed
- **THEN** it is the stage height minus the lane measured from the real control-bar
  box, never a hard-coded percentage or an estimated constant

#### Scenario: Rotation does not disturb playback
- **WHEN** the picture is rotated while playing
- **THEN** `paused` stays `false`, `currentTime` keeps advancing and does not reset
- **AND** seeking right after a rotation lands on the requested position

#### Scenario: Subtitles stay upright and visible
- **WHEN** the picture is rotated to any angle
- **THEN** the subtitle overlay is not rotated and its bottom edge stays above the
  control bar

#### Scenario: Resize after rotation
- **WHEN** the window is resized while rotated
- **THEN** the picture is recomputed and still satisfies every rule above
- **AND** no fixed percentage zoom is ever applied

## ADDED Requirements

### Requirement: fit-area-acceptance
For each of the required window sizes (1280×800, 1600×900, 720×480, 600×700) and
each rotation angle (0°, 90°, 180°, 270°) the player SHALL satisfy: picture inside
the stage, picture clear of the control bar, correct aspect ratio, and the picture is
the maximal aspect-correct fit. These SHALL be asserted from real bounding boxes.

#### Scenario: Full matrix
- **WHEN** the automated E2E suite runs the 4×4 matrix
- **THEN** all 16 combinations pass, with at most 1 px measuring tolerance

## REMOVED Requirements

### Requirement: picture-in-picture
Unchanged from the first revision — Picture-in-Picture remains completely removed.
