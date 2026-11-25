# Delta — platform-integration (change `p0-ui-002-video-rendering-rotation`)

## MODIFIED Requirements

### Requirement: capability-reporting
Picture-in-Picture is no longer reported, because the feature is removed by product
decision. The remaining probes are fullscreen, `audioTracks` enumeration and text
track support.

#### Scenario: PiP no longer probed
- **WHEN** the capabilities object is read
- **THEN** it contains no Picture-in-Picture field
- **AND** no `document.pictureInPictureEnabled` read is performed by the app

## ADDED Requirements

### Requirement: container-decodability-gate
The player SHALL decide up-front whether the platform can decode the chosen
container/codec family and SHALL refuse files it cannot decode, naming the family.

#### Scenario: Unsupported container
- **WHEN** a `.rmvb`, `.rm`, `.avi` (or other unsupported container) is chosen
- **THEN** the refusal happens before any `blob:` URL is created
- **AND** the message names the detected container family

#### Scenario: Supported container
- **WHEN** an `.mp4`, `.m4v`, `.webm`, `.ogv`, `.mp3`, `.m4a`, `.wav`, `.ogg` or
  `.flac` file is chosen
- **THEN** the player proceeds to load it and reports browser-level decode errors
  separately if they occur
