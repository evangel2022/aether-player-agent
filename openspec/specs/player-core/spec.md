# player-core Specification

Baseline capability specification. Requirements are added by changes under
`openspec/changes/`. Folded deltas appear below with their originating change id.

---

## Requirements

### Requirement: media-source-loading
The player SHALL load a local media file chosen through the system file picker
or supplied by drag & drop, and SHALL begin playback automatically after a
successful load.

#### Scenario: Open via file picker
- **WHEN** the user activates *Open* and selects a media file
- **THEN** the file is loaded into the player, the title bar shows its name and
  playback starts
- **AND** no bytes of the file are transmitted off the machine

#### Scenario: Unsupported file
- **WHEN** the user selects a file the platform decoder rejects
- **THEN** the player shows a readable error naming the file and the browser's
  error code, and returns to the empty state

*Origin: change `p0-ui-demo`.*

---

### Requirement: playback-controls
The player SHALL provide play, pause, stop (return to start), rewind 5 s, and
forward 5 s operations bound to buttons and to Space / ArrowLeft / ArrowRight.

#### Scenario: Stop semantics
- **WHEN** the user activates *Stop*
- **THEN** playback halts and the playhead is at 0 s

#### Scenario: Seek step
- **WHEN** the user presses ArrowRight while the player is focused and the
  current media has a duration D
- **THEN** the playhead advances by min(5 s, D − t) and SHALL NOT pass D

*Origin: change `p0-ui-demo`.*

---

### Requirement: seek-and-time
The player SHALL display current position and total duration, and SHALL allow
the user to seek by dragging or clicking the progress bar.

#### Scenario: Drag to seek
- **WHEN** the user drags the progress thumb to 50 %
- **THEN** the playhead is set to 50 % of the duration within 0.5 s of release
- **AND** playback state (playing / paused) is preserved across the drag

*Origin: change `p0-ui-demo`.*

---

### Requirement: volume-and-mute
The player SHALL expose a volume control (0–100 %) and a mute toggle, both
reachable from the keyboard (Up / Down / M).

#### Scenario: Mute round-trip
- **WHEN** the user toggles mute on and then off
- **THEN** the media is muted then unmuted and the previously set volume level is
  restored

*Origin: change `p0-ui-demo`.*

---

### Requirement: playback-rate
The player SHALL offer playback rates 0.5, 0.75, 1, 1.25, 1.5 and 2 and apply the
selection to the running media immediately.

#### Scenario: Rate change while playing
- **WHEN** the user selects 1.5× while the media is playing
- **THEN** the media `playbackRate` becomes 1.5 and the control shows `1.5×`

*Origin: change `p0-ui-demo`.*

---

### Requirement: loop-playback
The player SHALL support toggling loop playback on and off.

#### Scenario: Loop enabled
- **WHEN** loop is enabled and the media reaches its end
- **THEN** playback continues from 0 s without user interaction

*Origin: change `p0-ui-demo`.*

---

### Requirement: frame-capture
The player SHALL save the current video frame as an image file named after the
media, containing the frame displayed at the moment of capture.

#### Scenario: Capture the current frame
- **WHEN** the user activates *Screenshot* during playback
- **THEN** an image file `"<media-basename>-<mm>m<ss>s.png"` is written to the
  browser download location, and toasts confirm the write

*Origin: change `p0-ui-demo`.*

---

### Requirement: subtitle-loading
The player SHALL load subtitles from a sidecar file picked by the user, from
drag & drop, or detected next to the opened media by matching basename
(`.vtt`, `.srt`), and SHALL convert SubRip to WebVTT in memory.

#### Scenario: Sidecar detected
- **WHEN** the user opens `clip.mp4` and `clip.srt` exists next to it
- **THEN** the subtitle track is offered and auto-enabled if captions are on

#### Scenario: Missing sidecar
- **WHEN** no sidecar file exists
- **THEN** the menu states that no subtitles are loaded and offers the load
  action, and SHALL NOT render an enabled subtitle item that does nothing

*Origin: change `p0-ui-demo`.*

---

### Requirement: audio-track-selection
The player SHALL list the real audio tracks exposed by the platform, allow
switching between them, and report explicitly when the platform exposes none.

#### Scenario: Chromium single-track limitation
- **WHEN** the media is played in a browser that does not surface
  `audioTracks`
- **THEN** the menu shows the detected track count (0 exposed) and a disabled
  item explaining that multi-track switching arrives with the native core

*Origin: change `p0-ui-demo`.*
