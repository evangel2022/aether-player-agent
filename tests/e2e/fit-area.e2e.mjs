/**
 * E2E acceptance — Fit-to-Available-Area across 4 window sizes × 4 angles.
 *
 * This is the permanent version of the R2 measurement probe: it drives the real
 * player in real Chrome and reads the real bounding boxes of the video, the stage,
 * the control bar and the subtitle overlay. Nothing is asserted from CSS values or
 * from the app's own precomputed expectations.
 *
 * Acceptance rules (P0-UI-002-R2):
 *   - video entirely inside the stage
 *   - video does not overlap the control bar (≤1px measuring tolerance)
 *   - aspect ratio preserved for the current rotation
 *   - video is the largest aspect-correct fit of the available area
 *   - subtitle overlay stays horizontal and clear of the control bar
 */
import { after, describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { Results, appState, closeAllBrowsers, loadSample, startHarness } from './helpers/harness.mjs';

const SIZES = [
  { width: 1280, height: 800 },
  { width: 1600, height: 900 },
  { width: 720, height: 480 },
  { width: 600, height: 700 },
];
const ANGLES = [0, 90, 180, 270];
const EPS = 1;

const r = new Results('fit-area');

function boxes(page) {
  return page.evaluate(() => {
    const q = (sel) => {
      const el = document.querySelector(sel);
      const b = el.getBoundingClientRect();
      return { x: Math.round(b.left), y: Math.round(b.top), w: Math.round(b.width), h: Math.round(b.height) };
    };
    const cue = document.querySelector('.cue-overlay');
    const cueMatrix = new DOMMatrixReadOnly(getComputedStyle(cue).transform);
    const video = document.querySelector('#video');
    return {
      video: q('#video'),
      stage: q('.stage'),
      bar: q('#bar'),
      subtitle: cue && !cue.hidden ? q('.cue-overlay') : null,
      subtitleDeg: Math.round((Math.atan2(cueMatrix.b, cueMatrix.a) * 180) / Math.PI),
      videoDeg: Math.round((() => {
        const m = new DOMMatrixReadOnly(getComputedStyle(video).transform);
        return (Math.atan2(m.b, m.a) * 180) / Math.PI;
      })()),
      source: { w: video.videoWidth, h: video.videoHeight },
    };
  });
}

describe('fit-to-available-area E2E', () => {
  after(async () => {
    await r.flush();
    await closeAllBrowsers();
  });

  it('FA-01 4 种窗口 × 4 个角度：真实 bounding box 全部满足验收规则', async () => {
    const harness = await startHarness({ viewport: SIZES[0] });
    const page = await harness.newPage('fit-area', SIZES[0]);
    await page.goto(`${harness.origin}/`, { waitUntil: 'load' });
    await page.waitForFunction(() => Boolean(window.__aether), null, { timeout: 15000 });

    const rows = [];
    const failures = [];
    for (const size of SIZES) {
      await page.setViewportSize(size);
      await page.waitForTimeout(300);
      if (!(await page.evaluate(() => window.__aether.state.hasMedia))) {
        await loadSample(page);
      }
      // Seat a subtitle cue so the overlay is measurable.
      await page.evaluate(() => {
        document.querySelector('#video').currentTime = 1.6;
      });
      await page.waitForTimeout(400);

      for (const angle of ANGLES) {
        let guard = 0;
        while ((await page.evaluate(() => window.__aether.state.rotation)) !== angle && guard < 4) {
          await page.click('#btnRotateCw');
          await page.waitForTimeout(260);
          guard += 1;
        }
        const state = await appState(page);
        const b = await boxes(page);
        const sideways = angle % 180 !== 0;
        const rotW = sideways ? b.source.h : b.source.w;
        const rotH = sideways ? b.source.w : b.source.h;
        const availW = b.stage.w;
        const availH = b.bar.y - b.stage.y;
        const best = Math.min(availW / rotW, availH / rotH);
        const checks = {
          insideStage:
            b.video.x >= b.stage.x - EPS &&
            b.video.y >= b.stage.y - EPS &&
            b.video.x + b.video.w <= b.stage.x + b.stage.w + EPS &&
            b.video.y + b.video.h <= b.stage.y + b.stage.h + EPS,
          clearOfBar: b.video.y + b.video.h <= b.bar.y + EPS,
          aspectOk: Math.abs(b.video.w / b.video.h - rotW / rotH) < 0.02,
          maximal: b.video.w >= Math.floor(rotW * best) - 2 && b.video.h >= Math.floor(rotH * best) - 2,
          subtitleUpright: b.subtitle === null || Math.abs(((b.subtitleDeg % 360) + 360) % 360) < 1,
          subtitleClear: b.subtitle === null || b.subtitle.y + b.subtitle.h <= b.bar.y + EPS,
        };
        const ok = Object.values(checks).every(Boolean);
        rows.push({
          size: `${size.width}x${size.height}`,
          angle,
          video: `${b.video.w}×${b.video.h}@${b.video.x},${b.video.y}`,
          stage: `${b.stage.w}×${b.stage.h}`,
          barTop: b.bar.y,
          scale: Number(state.picture.scale.toFixed(3)),
          best: Number(best.toFixed(3)),
          ...checks,
        });
        if (!ok) failures.push({ size, angle, checks, b });
      }
    }
    await harness.close();

    const ok = failures.length === 0 && rows.length === SIZES.length * ANGLES.length;
    r.record('player-ui: picture-rotation', '16 window/angle combinations satisfy the fit-area rules', {
      ok,
      expected: 'all 16 combinations: inside stage, clear of bar, correct aspect, maximal, subtitle upright and clear',
      actual: `${rows.length} combinations, ${failures.length} failing. ` +
        rows.map((x) => `${x.size}@${x.angle}°: ${x.video} scale=${x.scale}/${x.best} inside=${x.insideStage} bar=${x.clearOfBar} aspect=${x.aspectOk} max=${x.maximal} subUp=${x.subtitleUpright} subClear=${x.subtitleClear}`).join(' | '),
      evidence: 'test-artifacts/p0-002-r2/measurements.json (16 screenshots)',
    });
    assert.deepEqual(failures, []);
  });
});
