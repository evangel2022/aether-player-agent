# OpenSpec — Aether Player Agent

OpenSpec is the source of truth for *intent* in this repository. Code may drift;
the specs explain why it is allowed to look the way it does.

## Layout

```
openspec/
  project.md                     Project conventions shared by every change
  specs/
    player-core/spec.md          Long-lived capability spec: playback + media I/O
    player-ui/spec.md            Long-lived capability spec: window, layout, control bar
    platform-integration/spec.md Long-lived capability spec: browser limits, future native core
  changes/
    <change-id>/
      proposal.md                Why + what + scope boundaries
      tasks.md                   Checkable implementation checklist
      design.md                  (optional) decision records where trade-offs matter
      specs/<capability>/spec.md Delta spec: ADDED / MODIFIED / REMOVED requirements
```

## Workflow

1. A change starts as a directory under `openspec/changes/<change-id>/`.
2. Requirements use `SHALL` and carry `#### Scenario:` blocks in `WHEN/THEN` form.
3. Deltas are marked `## ADDED Requirements`, `## MODIFIED Requirements`, or
   `## REMOVED Requirements`, and name the capability directory they touch.
4. Implementation and tests reference requirement IDs from these files
   (e.g. `player-core: playback-controls`, `player-ui: hover-controls`).
5. When a change is verified, its delta is folded into `openspec/specs/` and the
   change directory is marked `Status: implemented` in `proposal.md`.

## Requirement ID convention

`<capability>:<kebab-case-name>` — stable for the lifetime of the requirement.
The P0 test report cites these IDs next to each PASS/FAIL result.

## Current state

| Change | Status |
| --- | --- |
| `p0-ui-demo` | implemented (P0) |
