# Delta — player-ui (change `p0-ui-002-video-rendering-rotation`)

## ADDED Requirements

### Requirement: picture-rotation
The control bar SHALL provide one clockwise and one counter-clockwise 90° rotation
control for the picture. Rotation SHALL affect display only and SHALL NOT modify
the media file, the playback position or the playback state.

#### Scenario: Clockwise cycle
- **GIVEN** a freshly opened media at rotation 0°
- **WHEN** the clockwise control is activated four times
- **THEN** the reported rotation is 90°, 180°, 270°, 0° in that order

#### Scenario: Counter-clockwise
- **WHEN** the counter-clockwise control is activated from 0°
- **THEN** the rotation becomes 270°
- **AND** activating the clockwise control once then returns it to 0°

#### Scenario: Mixed sequence
- **WHEN** the controls are used in any mix
- **THEN** `rotation === (sum of quarter turns mod 360)`
- **AND** no CSS transform value other than `rotate(0|90|180|270 deg)` is produced

#### Scenario: Rotation does not disturb playback
- **WHEN** the picture is rotated while playing
- **THEN** `paused` stays `false`, `currentTime` keeps advancing and does not reset
- **AND** seeking right after a rotation lands on the requested position

#### Scenario: Rotated picture stays fitted
- **WHEN** the rotation is 90° or 270° and the window is resized
- **THEN** the displayed picture width and height are swapped relative to 0°
- **AND** the picture remains fully inside the stage, above the control bar, with
  its original aspect ratio preserved

#### Scenario: Subtitles stay upright
- **WHEN** the picture is rotated 90°
- **THEN** the subtitle text remains horizontal and upright
- **AND** the subtitle overlay stays above the control bar

#### Scenario: Bar glyphs follow the picture
- **WHEN** the rotation is 90° or 270°
- **THEN** each control-bar button's icon is drawn oriented with the picture
- **AND** button labels, tooltips and hit-boxes remain upright and unchanged

## REMOVED Requirements

### Requirement: picture-in-picture
Reason: product decision for P0-UI-002 — the feature is removed entirely so that no
misleading or dead control remains. The control, its menu entry, its state, its
event listeners and its platform-capability probe are all deleted; fullscreen
remains.

#### Scenario: No PiP surface remains
- **WHEN** the player is inspected in any state
- **THEN** no element, menu item or keyboard shortcut refers to Picture-in-Picture
- **AND** the application never calls `requestPictureInPicture` or
  `exitPictureInPicture`

#### Scenario: Fullscreen unaffected
- **WHEN** the fullscreen control is used
- **THEN** entering and leaving fullscreen still works
