# Delta --platform-integration (change `p1-native-host`)

## ADDED Requirements

### Requirement: native-host-shell
The product SHALL provide a native Windows desktop shell (x64) that hosts the accepted P0
UI without forking or copying it.

#### Scenario: UI served from the repository
- **WHEN** the host starts with the repository available
- **THEN** it locates `src/index.html` by walking ancestors of the executable
- **AND** serves that directory through a local virtual host origin
- **AND** the page renders with its title bar, controls and empty state intact

#### Scenario: UI not found
- **WHEN** no ancestor of the executable contains `src/index.html`
- **THEN** the window shows a readable message naming the entry point and the search root
- **AND** the window does not present a blank surface

### Requirement: host-message-protocol
The host SHALL expose a versioned, allow-listed message protocol and SHALL NOT expose any
command execution, filesystem or environment capability to the web layer.

#### Scenario: Handshake round trip
- **WHEN** the UI posts `{"v":1,"type":"host.ping"}`
- **THEN** the host replies with type `host.pong` and `ok: true`

#### Scenario: Unknown message
- **WHEN** the UI posts an unrecognised `type`
- **THEN** the host replies `host.error` with code `UNKNOWN_MESSAGE_TYPE`

#### Scenario: Malformed input
- **WHEN** the UI posts text that is not valid JSON, or omits `type`, or uses another `v`
- **THEN** the host replies with `MALFORMED_JSON`, `MISSING_TYPE` or
  `UNSUPPORTED_PROTOCOL_VERSION` respectively

#### Scenario: Playback before an engine exists
- **WHEN** the UI posts any `player.*` command
- **THEN** the host replies with code `ENGINE_NOT_CONNECTED`
- **AND** the host never claims playback succeeded

### Requirement: window-lifecycle
The host window SHALL support resize, minimise, restore, maximise and close, and SHALL
release WebView2 resources on close.

#### Scenario: Clean shutdown
- **WHEN** the window is closed
- **THEN** the host process exits
- **AND** no WebView2 browser process from that instance remains

### Requirement: offline-ui-loading
The UI SHALL load without any network access.

#### Scenario: No external requests
- **WHEN** the UI finishes loading
- **THEN** every resource URL is the local virtual host origin (or `data:` / `blob:`)
- **AND** no external host is contacted

## MODIFIED Requirements

### Requirement: capability-reporting
The capabilities object no longer reports Picture-in-Picture (removed in R2); in the host
skeleton it additionally reports `engine: "not-connected"` so the UI can state honestly
that no playback engine is present.
