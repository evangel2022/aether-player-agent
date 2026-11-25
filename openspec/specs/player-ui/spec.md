# player-ui Specification

Baseline capability specification. Requirements are added by changes under
`openspec/changes/`.

---

## Requirements

### Requirement: window-chrome
The application window SHALL present a dark, rounded, QuickTime-like surface with
a compact title bar and three coloured window dots at the top left as a purely
decorative visual reference.

#### Scenario: Chrome is decorative
- **WHEN** the user clicks a window dot in the browser demo
- **THEN** an explanatory toast appears and the window SHALL NOT close,
  minimise or enter fullscreen from that click

#### Scenario: No sidebars
- **WHEN** any media is loaded
- **THEN** no sidebar, library, queue or history pane exists in the layout

*Origin: change `p0-ui-demo`.*

---

### Requirement: video-stage
The video SHALL be centred on a black stage, preserve its aspect ratio, and
reflow without distortion or clipping when the window is resized.

#### Scenario: Resize
- **WHEN** the window is resized down to 720×480 and up to 1600×900
- **THEN** the video keeps its aspect ratio, stays centred, and no control
  overlaps another control

*Origin: change `p0-ui-demo`.*

---

### Requirement: hover-controls
A floating, translucent, frosted bottom control bar SHALL be visible while the
pointer is over the window, SHALL auto-hide after inactivity during playback, and
SHALL reappear on pointer or keyboard input.

#### Scenario: Auto-hide
- **WHEN** media is playing and the pointer has been still for the configured
  idle delay
- **THEN** the control bar hides and the cursor becomes hidden

#### Scenario: Never hide while paused or in a menu
- **WHEN** playback is paused, or a popover menu is open
- **THEN** the control bar SHALL remain visible

*Origin: change `p0-ui-demo`.*

---

### Requirement: ai-enhance-toggle
The control bar SHALL contain one blue-accented ✦ button on the right that toggles
a simulated AI enhancement state, changing colour and label, and SHALL state that
no real model is connected.

#### Scenario: Toggle on and off
- **WHEN** the user clicks *✦ 一键画面处理*
- **THEN** the button switches to an active style with label *AI 画面处理 · 已开启*
  and an *AI 模拟* badge appears on the stage
- **AND** a second click restores the original label, colour and badge

#### Scenario: No parameter panel
- **WHEN** the AI toggle is activated
- **THEN** no parameter sheet or settings dialog opens

*Origin: change `p0-ui-demo`.*

---

### Requirement: shortcut-guard
Keyboard shortcuts SHALL NOT fire while focus is inside a text input, textarea,
select, or `contenteditable` region, or while a native picker is open.

#### Scenario: Typing in a field
- **WHEN** the user types "m" inside a focused text field
- **THEN** the media SHALL NOT mute

*Origin: change `p0-ui-demo`.*

---

### Requirement: accent-and-legibility
Control labels SHALL NOT overflow their containers and the control bar SHALL keep
a legible contrast ratio over bright video content.

#### Scenario: Narrow window
- **WHEN** the window width is below 760 px
- **THEN** non-essential labels (time total, button text labels) collapse and only
  icons remain, with no wrapped or clipped text

*Origin: change `p0-ui-demo`.*
