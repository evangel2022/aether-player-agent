# AGENTS.md — working rules for Aether Player Agent

This file tells an AI coding agent (or a human) how to work in this repository.
Product context lives in [README.md](README.md); intent lives in
[openspec/](openspec/).

## 1. Non-negotiables

These are product prohibitions, not backlog items. Do not add them without an
explicit written request from the user:

1. No playback history list.
2. No media library / collection management.
3. No play-queue management.
4. No user accounts.
5. No complex AI parameter console.
6. No cloud service dependency. User media must never be uploaded.
7. No remote Git operations (no `git push`, no remote creation) without explicit
   authorisation. Commit history is append-only.
8. No deleting or rewriting user files outside this project directory.
9. No faking. Never mark a feature PASS without an executed test artifact, never
   synthesise a screenshot, never present synthetic fixtures as real footage.
10. No copying Apple icons, logos or proprietary UI assets. The traffic lights are
    generic coloured circles; every icon in `src/` is original inline SVG.

## 2. Scope discipline

- Current stage is **P0 (browser UI demo)**. P1–P3 (WebView2 shell, libmpv core,
  ONNX/Windows ML models) are *reserved*: document them in
  `openspec/specs/platform-integration/spec.md`, do not build them.
- Do not introduce a framework, bundler or transpiler in P0. Plain HTML/CSS/ES
  modules only. New runtime dependencies require justification; dev-only tooling
  (tests) may add a package if there is no lighter option.
- Anything a browser cannot do must be shown as a limitation with a reason, not
  as a working-looking control. See D4/D5 in
  [openspec/changes/p0-ui-demo/design.md](openspec/changes/p0-ui-demo/design.md).

## 3. How to run and verify

```powershell
npm install
npm run dev        # prints AETHER_URL=http://127.0.0.1:<port>/
npm test           # unit tests: node --test tests/unit/
npm run test:e2e   # real Chrome end-to-end: node --test tests/e2e/
```

- E2E tests drive the locally installed Chrome through `playwright-core`; set
  `CHROME_PATH` if the default paths are wrong.
- Node's test runner applies a **30 s default timeout per test**. Long UI
  scenarios must pass an explicit `{ timeout }` to each `waitFor*` call or use
  `it(name, { timeout: 90000 }, fn)`.
- Playwright test files must be `.mjs` with `node:test` semantics; helpers live in
  `tests/e2e/helpers/`.
- After changing a fixture, regenerate with
  `node scripts/make-test-media.mjs` (Chrome required) and update
  `test-media/manifest.json` (the script does it).

## 4. Where things live

| Concern | File |
| --- | --- |
| App bootstrap and DOM wiring | `src/js/main.js` |
| Media element abstraction (replace me in P2) | `src/js/media-engine.js` |
| Subtitle parsing / conversion | `src/js/subtitles.js` |
| Subtitle rendering (DOM overlay) | `src/js/subtitle-overlay.js` |
| AI button state machine | `src/js/ai-enhance.js` |
| Bar hover/auto-hide | `src/js/controls.js` |
| Keyboard mapping + guard | `src/js/shortcuts.js` |
| Pure helpers | `src/js/utils/*.js` |
| Design tokens | `src/styles/tokens.css` |

Keep `main.js` a wiring layer. Player behaviour belongs in a module with a
DOM-free surface where possible, so it stays unit-testable.

## 5. Change protocol (OpenSpec)

1. Pick a change id, e.g. `p1-shell`.
2. Create `openspec/changes/<id>/` with `proposal.md`, `tasks.md`, and delta specs
   under `specs/<capability>/spec.md` (`## ADDED/MODIFIED/REMOVED Requirements`).
3. Implement; add or extend tests; record evidence.
4. Update `docs/TEST_REPORT.md` (PASS / FAIL / BLOCKED / NOT TESTED — each PASS
   needs an artifact) and `docs/KNOWN_ISSUES.md`.
5. Fold verified deltas into `openspec/specs/` and mark the change implemented.

## 6. Testing rules

- PASS requires a captured artifact: an assertion log (`e2e-results.json`), a
  screenshot path, or a downloaded file that was independently inspected.
- If a check cannot run on this machine, record **BLOCKED** with the reason. If it
  has not been attempted, record **NOT TESTED**.
- A failing test is a finding, not an obstacle: fix the product when the product
  is wrong, fix the test when the test is wrong, and say which in the report.
- Keep console-cleanliness assertions: a passing suite must also show zero
  console errors, zero page exceptions and zero non-loopback requests.

## 7. Style

- 2-space indent, semicolons, single quotes in JS.
- Comments explain *why*, especially where a browser quirk is being worked
  around (layout, media, fullscreen). Never leave a comment that only restates
  the code.
- UI copy is Simplified Chinese; code, comments and docs are English.
- Accessibility basics are mandatory: every control has an accessible name, states
  are exposed via `aria-pressed`/`aria-expanded`, and focus rings are visible.

## 8. Known traps

- `<track src>` does not load from `file://`; always verify through
  `npm run dev`.
- Chromium does not implement `HTMLMediaElement.audioTracks`; do not invent tracks.
- Headless Chrome does not always exit fullscreen on a synthetic (CDP) `Escape`
  key event: the browser-UI exit path is not driven by page key events. Assert
  fullscreen through `document.fullscreenElement`; verify ESC exit on a headed
  browser. Do not "fix" this by hijacking Escape in the page (that would break the
  gesture requirement for re-entering fullscreen).
- The floating bar overlaps the lower part of the video, so pointer coordinates in
  tests must avoid the bar lane (bottom ~86 px) when the stage is the target.
- Object URLs must be revoked after the element stops using them; see
  `MediaEngine.release()`.
