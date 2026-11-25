# platform-integration Specification

Baseline capability specification covering what the platform can and cannot do.
P0 runs in a Chromium browser; later stages run in a Windows shell with a native
playback core. This file records the boundary so UI copy stays honest.

---

## Requirements

### Requirement: capability-reporting
The player SHALL detect and report the following platform capabilities rather
than assuming them: Picture-in-Picture, fullscreen, `audioTracks` enumeration,
and per-stream audio/subtitle track support.

#### Scenario: PiP unsupported
- **WHEN** `document.pictureInPictureEnabled` is false or
  `requestPictureInPicture` is missing
- **THEN** the PiP control is disabled and its tooltip states the reason

#### Scenario: Track enumeration limit
- **WHEN** the platform exposes zero `audioTracks` for a container that may hold
  several
- **THEN** the audio-track menu says so explicitly instead of listing guesses

*Origin: change `p0-ui-demo`.*

---

### Requirement: browser-limits-disclosure
Any experience limited by the browser SHALL carry a visible, short limitation note
reachable from the control it affects.

#### Scenario: Subtitle limits
- **WHEN** the user opens the subtitle menu
- **THEN** a note explains that embedded subtitle streams in MKV are not readable
  by the browser and that external subtitle files work today

*Origin: change `p0-ui-demo`.*

---

### Requirement: no-network-guarantee
The application SHALL NOT perform network requests other than loading its own
static assets from the loopback demo server.

#### Scenario: Media privacy
- **WHEN** any media is opened
- **THEN** no request leaves `127.0.0.1` and no telemetry is emitted

*Origin: change `p0-ui-demo`.*

---

## Reserved for later stages (not implemented in P0)

These are recorded so P0 does not over-build. Nothing below exists yet.

| Area | Reserved technology |
| --- | --- |
| Windows shell | WebView2 host, native file associations, Explorer drag & drop |
| Playback core | libmpv (hardware decode, embedded tracks, full format matrix) |
| Video processing | FFmpeg (filters, frame-accurate capture, format transcode) |
| AI runtime | ONNX Runtime / Windows ML, embedded models, GPU/CPU auto-select |
