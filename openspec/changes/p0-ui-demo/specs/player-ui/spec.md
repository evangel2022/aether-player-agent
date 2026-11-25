# Delta — player-ui (change `p0-ui-demo`)

## ADDED Requirements

### Requirement: window-chrome
The window SHALL be dark, rounded, with a compact title bar and three decorative
coloured dots at the top left; no sidebars in any state.

#### Scenario: Dots are decorative
- **WHEN** a dot is clicked
- **THEN** a toast explains the browser demo cannot control a real window and no
  window state changes

#### Scenario: No sidebars
- **WHEN** media is loaded
- **THEN** the layout contains no sidebar / library / queue / history element

### Requirement: video-stage
The video SHALL be centred on a black stage, preserve aspect ratio, and reflow
without overlap when the window is resized.

#### Scenario: Resize sweep
- **WHEN** the viewport is 720×480 and then 1600×900
- **THEN** the video stage is centred and the measured aspect ratio is within
  3 % of the media's 16:9
- **AND** no two visible controls on the bar overlap
- **AND** no label is clipped (`scrollWidth <= clientWidth + 1`)

### Requirement: hover-controls
A floating frosted translucent bottom bar SHALL show on pointer activity and SHALL
auto-hide after idle during playback.

#### Scenario: Auto-hide during playback
- **WHEN** the fixture is playing and 3.5 s pass without pointer movement
- **THEN** the app root has class `controls-hidden` and `barOpacity < 0.1`

#### Scenario: Reveal on move
- **WHEN** the pointer moves anywhere over the window
- **THEN** `controls-hidden` is removed and `barOpacity > 0.9`

#### Scenario: Paused never hides
- **WHEN** playback is paused and 4 s pass
- **THEN** the bar stays visible

### Requirement: ai-enhance-toggle
One blue ✦ button on the bar's right side SHALL toggle a simulated AI state,
changing colour and label, without opening a parameter panel.

#### Scenario: Toggle on
- **WHEN** the button is clicked
- **THEN** it gains `active`, its label becomes `AI 画面处理 · 已开启`, the
  `AI 模拟` badge becomes visible, and no dialog/popover opens

#### Scenario: Toggle off
- **WHEN** it is clicked again
- **THEN** `active` is removed, the label returns to `一键画面处理` and the badge
  is hidden

### Requirement: shortcut-guard
Shortcuts SHALL NOT fire while focus is in an input, textarea, select or
`contenteditable`, or while a popover is open.

#### Scenario: Input focus
- **WHEN** "m" is typed inside a focused `<input type="text">`
- **THEN** `video.muted` does not change (see `tests/unit/shortcuts.test.mjs`)

### Requirement: accent-and-legibility
Labels SHALL NOT overflow and the bar SHALL remain legible over bright video.

#### Scenario: Narrow window
- **WHEN** the viewport is 720×480
- **THEN** `.label` text on secondary buttons collapses, only icons remain, and no
  overflow is detected
