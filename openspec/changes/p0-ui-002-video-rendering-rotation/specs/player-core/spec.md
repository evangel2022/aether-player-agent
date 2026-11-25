# Delta — player-core (change `p0-ui-002-video-rendering-rotation`)

## ADDED Requirements

### Requirement: picture-rendering-guarantee
Whenever a media file is decoded successfully, the player SHALL paint a visible
picture, and the picture SHALL be entirely inside the video stage and entirely
above the control bar.

#### Scenario: MP4 fixture paints
- **WHEN** `test-media/aether-test-720p.mp4` is opened
- **THEN** `videoWidth === 1280`, `videoHeight === 720`, `readyState >= 3`
- **AND** a screenshot of the picture area contains more than 50 % bright pixels
- **AND** the displayed picture keeps a 16:9 aspect ratio

#### Scenario: WebM fixture paints
- **WHEN** `test-media/aether-test-clip.webm` is opened
- **THEN** the same picture-visible assertion passes with a 16:9 ratio

#### Scenario: Picture is never hidden by the stage or bar
- **WHEN** the window is at 720×480 and at 1600×900
- **THEN** the picture box's bottom edge is above the bar's top edge
- **AND** the picture box fits within the stage

### Requirement: undecodable-format-reporting
The player SHALL detect that the platform cannot decode the chosen container or
codec and SHALL report it by name instead of showing a black stage or an
apparently working player.

#### Scenario: RealMedia file
- **WHEN** a `.rmvb` file is opened in Chromium
- **THEN** an error overlay names the file, the detected format (`RealMedia`)
  and lists the supported formats
- **AND** `hasMedia` remains false
- **AND** the player returns to the empty state and stays operable

#### Scenario: Audio-only file
- **WHEN** a file the browser reports as `audio/*` is opened successfully
- **THEN** it plays and the toast/preview indicates `仅音频` rather than an error

## MODIFIED Requirements

### Requirement: frame-capture
Unchanged behaviour; the capture path MUST keep working after the rendering
rework and MUST capture the frame independent of the display rotation.

#### Scenario: Capture while rotated
- **WHEN** the picture is rotated 90° and Screenshot is pressed
- **THEN** the downloaded PNG has the media's native orientation and size
  (`1280×720`), not the rotated display orientation
