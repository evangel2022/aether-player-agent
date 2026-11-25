# Delta — player-core (change `p0-ui-demo`)

## ADDED Requirements

### Requirement: media-source-loading
The player SHALL load a local media file chosen through the system file picker
or supplied by drag & drop, and SHALL begin playback automatically after a
successful load.

#### Scenario: Open via file picker
- **GIVEN** the empty state
- **WHEN** the user activates *Open* and selects `test-media/aether-test-720p.mp4`
- **THEN** `video.currentSrc` becomes a `blob:` URL for that file, the title bar
  shows `aether-test-720p.mp4`, and `video.paused === false`
- **AND** the `empty` state class is removed from the app root

#### Scenario: Unsupported file
- **WHEN** a file the decoder rejects is opened
- **THEN** an error overlay names the file and the `MediaError` code and returns
  to the empty state

### Requirement: playback-controls
The player SHALL provide play, pause, stop (return to start), rewind 5 s, and
forward 5 s bound to buttons and to Space / ArrowLeft / ArrowRight.

#### Scenario: Play and pause
- **WHEN** the user activates Play while paused
- **THEN** `video.paused === false`; activating Pause sets it back to `true`

#### Scenario: Stop semantics
- **WHEN** the user activates Stop
- **THEN** `video.paused === true` and `video.currentTime === 0`

#### Scenario: Seek step clamp
- **WHEN** ArrowRight is pressed at t = D − 2 s for duration D
- **THEN** `currentTime` becomes D (not D + 3)

### Requirement: seek-and-time
The player SHALL display current position and total duration and SHALL allow
dragging or clicking the progress bar to seek.

#### Scenario: Drag to seek
- **GIVEN** a 20 s fixture
- **WHEN** the progress thumb is dragged to the bar midpoint and released
- **THEN** `currentTime` is within `[9.0, 11.0]` s
- **AND** the previous play/pause state is restored

### Requirement: volume-and-mute
The player SHALL expose a volume slider and a mute toggle, reachable from Up /
Down / M.

#### Scenario: Mute round-trip
- **WHEN** the user mutes and then unmutes
- **THEN** `video.muted` is `true` then `false`, volume is preserved, and the
  mute button receives `aria-pressed`

### Requirement: playback-rate
The player SHALL offer 0.5, 0.75, 1, 1.25, 1.5 and 2 and apply the selection
immediately.

#### Scenario: Rate change while playing
- **WHEN** 1.5× is selected while playing
- **THEN** `video.playbackRate === 1.5` and the trigger label reads `1.5×`

### Requirement: loop-playback
The player SHALL support toggling loop playback.

#### Scenario: Loop enabled
- **WHEN** loop is on and the media reaches its end
- **THEN** `video.loop === true` and playback continues from the start

### Requirement: frame-capture
The player SHALL save the current frame as `"<basename>-<mmm>m<ss>s.png"` and
SHALL report a tainted-canvas failure instead of saving a blank image.

#### Scenario: Capture during playback
- **WHEN** Screenshot is activated while the fixture is playing at ~5 s
- **THEN** a PNG download completes, is a valid `1268×712`-or-larger image and
  contains non-black pixels

### Requirement: subtitle-loading
The player SHALL load subtitles via a file picker, via drag & drop together with
the media, or by same-basename sidecar detection, and SHALL convert SubRip to
WebVTT in memory.

#### Scenario: SRT loading
- **WHEN** `aether-test-720p.srt` is loaded on top of `aether-test-720p.mp4`
- **THEN** the track is registered with a `blob: text/vtt` source, captions are
  enabled, and the cue text is rendered during playback

#### Scenario: None loaded
- **WHEN** no subtitle file has been loaded
- **THEN** the menu contains a disabled explanatory item plus a working
  *Load subtitles…* action

### Requirement: audio-track-selection
The player SHALL enumerate real audio tracks, allow switching between them and
report explicitly when the platform exposes none.

#### Scenario: Chromium limit
- **WHEN** the menu is opened in Chromium
- **THEN** the item states the exposed count and the native-core limitation, and
  no synthetic track is listed
