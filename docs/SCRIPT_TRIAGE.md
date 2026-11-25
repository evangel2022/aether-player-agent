# Diagnostic script triage — P0-UI-002-R2

Triage of the scripts created during the video-rendering / rotation work.
Rule applied: delete only files that were **one-off investigation steps whose finding
is already recorded** (in `design.md`, `design-r2.md` or `docs/`), and keep anything
that still produces evidence or is a useful support tool.

## Keep — reproduce evidence or remain useful

| Script | Why it stays |
| --- | --- |
| `scripts/serve.mjs` | The demo server (product). |
| `scripts/make-test-media.mjs` | Regenerates the synthetic fixtures. |
| `scripts/headed-esc-probe.mjs` | Support tool for browser-UI-dependent checks (fullscreen ESC). |
| `scripts/diagnose-video-rendering.mjs` | Evidence for the Class A/B root-cause investigation (P0-UI-002). |
| `scripts/diagnose-open-paths.mjs` | Evidence that picker / drag-drop / sample / WebM / headed all paint. |
| `scripts/diagnose-zoom.mjs` | Evidence for the browser-zoom matrix. |
| `scripts/diagnose-black-band.mjs` | Evidence for the black-band experiment matrix. |
| `scripts/diagnose-r1-ground-truth.mjs` | Evidence for the R1 root cause (layout box vs. reported rect). |
| `scripts/diagnose-r1-layout.mjs` | Evidence for the R1 per-angle measurements. |
| `scripts/diagnose-r2-layout.mjs` | **Primary evidence**: the 16 window×angle combinations behind the final report. |

## Delete — one-off investigation steps (finding recorded elsewhere)

All 61 `scripts/dbg-*.mjs` files (listed below by their basename, all under `scripts/`) were created while bisecting a single layout defect.
Each answered one narrow question; their answers are captured in
`openspec/changes/p0-ui-002-video-rendering-rotation/design-r2.md` and in
`docs/TEST_REPORT-P0-002-R2.md`. None of them is referenced by `package.json`, the
test suites, or any documentation.

```
dbg-appheight.mjs        dbg-hostchange.mjs      dbg-rebuild-state.mjs*
dbg-bisect-size.mjs      dbg-inline.mjs          dbg-recompute.mjs
dbg-box-current.mjs      dbg-inset.mjs           dbg-rewrite.mjs
dbg-boxvisual.mjs        dbg-lane.mjs            dbg-rmvb.mjs
dbg-candidates.mjs       dbg-lane2.mjs           dbg-ro.mjs
dbg-check3.mjs           dbg-lane3.mjs           dbg-rot-mult.mjs
dbg-clone.mjs            dbg-lane80.mjs          dbg-rotation-geo.mjs
dbg-computed.mjs         dbg-lanecheck.mjs       dbg-rotation-geo2.mjs
dbg-drag.mjs             dbg-lastlayout.mjs      dbg-sideways.mjs
dbg-final-check.mjs      dbg-lefttop.mjs         dbg-span.mjs
dbg-final-css.mjs        dbg-lefttop2.mjs        dbg-specific.mjs
dbg-forced.mjs           dbg-loadsteps.mjs       dbg-squares.mjs
dbg-geo-final.mjs        dbg-maxremoved.mjs      dbg-stagebox.mjs
dbg-honor.mjs            dbg-maxwidth.mjs        dbg-state.mjs
                         dbg-minimal.mjs         dbg-stray.mjs
                         dbg-modulecheck.mjs     dbg-timeline.mjs
                         dbg-outline2.mjs        dbg-timing2.mjs
                         dbg-overflow.mjs        dbg-toggles.mjs
                         dbg-overflowprobe.mjs   dbg-trace.mjs
                         dbg-picturecalc.mjs     dbg-transform.mjs
                         dbg-position.mjs        dbg-truth.mjs
                         dbg-r1.mjs              dbg-variants.mjs
                         dbg-ratchet.mjs         dbg-why-scale.mjs
                                                 dbg-wrap-probe.mjs
                                                 dbg-wrapfollows.mjs
```

\* `dbg-rebuild-state.mjs` and the other `_*.cjs` / `_*.mjs` helper scripts used
during the fix were already removed as soon as they had run.

## Also removed

- `.r1-backup/` — the safety copy of `src/`, `tests/` and `openspec/` taken before the
  R1 fix. The work it protected is now covered by the test suites and the working
  tree; it was never part of the project.

## Not touched

Files outside `E:\openMedia\aetherPlayerAgent`, the user's media folder, and the
user's own Chrome profile.
