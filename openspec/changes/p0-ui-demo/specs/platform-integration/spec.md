# Delta — platform-integration (change `p0-ui-demo`)

## ADDED Requirements

### Requirement: capability-reporting
The player SHALL detect PiP, fullscreen and track-enumeration support and reflect
each in the UI instead of assuming it.

#### Scenario: PiP detection
- **WHEN** `document.pictureInPictureEnabled` is false
- **THEN** the PiP control has `disabled` and a tooltip stating the reason

#### Scenario: Zero exposed audio tracks
- **WHEN** `video.audioTracks` is undefined or length 0
- **THEN** the audio menu shows the discovered count and a disabled native-core
  note

### Requirement: browser-limits-disclosure
Browser-limited features SHALL carry a short visible note.

#### Scenario: Subtitle limits
- **WHEN** the subtitle menu opens
- **THEN** a `.menu-note` explains MKV embedded subtitles are not readable by the
  browser and external subtitle files are supported

### Requirement: no-network-guarantee
The app SHALL issue no requests other than its own loopback static assets.

#### Scenario: Request audit
- **WHEN** the E2E suite records every request for a full playback session
- **THEN** every request URL starts with the loopback demo origin
