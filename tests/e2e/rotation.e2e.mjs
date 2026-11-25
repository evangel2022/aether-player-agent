/**
 * E2E acceptance suite — picture rotation (P0-UI-002).
 *
 * Covers the rotation table from the task, plus the interaction requirements:
 * rotation must not disturb playback, seeking, resizing or subtitles, and the
 * rotated picture must always stay inside the stage and above the control bar.
 */
import { after, describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { Results, appState, centreOf, closeAllBrowsers, loadFixtureFile, loadSample, startHarness } from './helpers/harness.mjs';

const VIEWPORT = { width: 1280, height: 800 };
const r = new Results('rotation');

async function openPage(viewport = VIEWPORT) {
  const harness = await startHarness({ viewport });
  const page = await harness.newPage('rotation', viewport);
  return { page, close: () => harness.close() };
}

/** Read the rotation angle the app reports (state, not the CSS text). */
const angleOf = async (page) => (await appState(page)).rotation;

/** Click the clock/counter-clock control and return the resulting angle. */
async function click(page, which) {
  await page.click(which === 'cw' ? '#btnRotateCw' : '#btnRotateCcw');
  await page.waitForTimeout(120);
  return angleOf(page);
}

/** Sample composited pixels inside the picture to prove it is actually drawn. */
async function pictureBright(page) {
  const box = (await appState(page)).picture.drawn;
  const clip = {
    x: Math.max(0, box.x) + 6,
    y: Math.max(0, box.y) + 6,
    width: Math.max(1, Math.min(box.w - 12, 600)),
    height: Math.max(1, Math.min(box.h - 12, 300)),
  };
  const buf = await page.screenshot({ clip });
  return page.evaluate(async (b64) => {
    const raw = atob(b64);
    const bytes = new Uint8Array(raw.length);
    for (let i = 0; i < raw.length; i += 1) bytes[i] = raw.charCodeAt(i);
    const bmp = await createImageBitmap(new Blob([bytes], { type: 'image/png' }));
    const c = document.createElement('canvas');
    c.width = bmp.width;
    c.height = bmp.height;
    const ctx = c.getContext('2d');
    ctx.drawImage(bmp, 0, 0);
    const d = ctx.getImageData(0, 0, bmp.width, bmp.height).data;
    let bright = 0;
    for (let i = 0; i < d.length; i += 4) if (d[i] + d[i + 1] + d[i + 2] > 90) bright += 1;
    return bright / (d.length / 4);
  }, buf.toString('base64'));
}

describe('rotation E2E', () => {
  after(async () => {
    await r.flush();
    await closeAllBrowsers();
  });

  it('TR-01 旋转状态机：顺时针、逆时针与混合序列', async () => {
    const { page, close } = await openPage();
    await loadSample(page);

    const initial = await angleOf(page);
    const cwSequence = [await click(page, 'cw'), await click(page, 'cw'), await click(page, 'cw'), await click(page, 'cw')];
    const ccwSequence = [await click(page, 'ccw'), await click(page, 'ccw'), await click(page, 'ccw'), await click(page, 'ccw')];
    // 90° then counter-clockwise must return to 0°.
    await click(page, 'cw');
    const afterCw = await angleOf(page);
    const afterCcwFrom90 = await click(page, 'ccw');

    // Mixed sequence: derive the expectation independently (sum of quarter turns).
    const mixedOps = ['cw', 'cw', 'ccw', 'cw', 'ccw', 'ccw', 'cw', 'cw'];
    let expected = 0;
    const mixed = [];
    for (const op of mixedOps) {
      expected = (((expected + (op === 'cw' ? 90 : -90)) % 360) + 360) % 360;
      const got = await click(page, op);
      mixed.push({ op, got, expected });
    }

    const ok =
      initial === 0 &&
      JSON.stringify(cwSequence) === JSON.stringify([90, 180, 270, 0]) &&
      JSON.stringify(ccwSequence) === JSON.stringify([270, 180, 90, 0]) &&
      afterCw === 90 &&
      afterCcwFrom90 === 0 &&
      mixed.every((m) => m.got === m.expected);
    r.record('player-ui: picture-rotation', 'clockwise / counter-clockwise / mixed rotation table', {
      ok,
      expected: '0 → cw[90,180,270,0]; ccw[270,180,90,0]; 90 then ccw → 0; mixed = sum mod 360',
      actual: `initial=${initial}, cw=${JSON.stringify(cwSequence)}, ccw=${JSON.stringify(ccwSequence)}, 90→ccw=${afterCcwFrom90}, mixed=${JSON.stringify(mixed)}`,
      evidence: 'state.rotation after real button clicks',
    });
    assert.ok(ok);
    await close();
  });

  it('TR-02 旋转只作用于画面：字幕保持水平、控制栏文字不转', async () => {
    const { page, close } = await openPage();
    await loadSample(page);
    await page.waitForFunction(() => !window.__aether.state.cueOverlay?.hidden, null, { timeout: 8000 });

    const read = () =>
      page.evaluate(() => {
        const cueLine = document.querySelector('.cue-overlay__line');
        const video = document.querySelector('#video');
        const bar = document.querySelector('#bar');
        const label = document.querySelector('#btnPlay');
        const m = new DOMMatrixReadOnly(getComputedStyle(video).transform);
        const cueM = new DOMMatrixReadOnly(getComputedStyle(document.querySelector('.cue-overlay')).transform);
        return {
          videoDeg: Math.round((Math.atan2(m.b, m.a) * 180) / Math.PI),
          cueDeg: Math.round((Math.atan2(cueM.b, cueM.a) * 180) / Math.PI),
          barDeg: Math.round((() => { const q = new DOMMatrixReadOnly(getComputedStyle(bar).transform); return (Math.atan2(q.b, q.a) * 180) / Math.PI; })()),
          labelDeg: Math.round((() => { const q = new DOMMatrixReadOnly(getComputedStyle(label).transform); return (Math.atan2(q.b, q.a) * 180) / Math.PI; })()),
          cueVisible: !document.querySelector('.cue-overlay').hidden,
          cueText: cueLine ? cueLine.textContent : '',
        };
      });

    const at0 = await read();
    await click(page, 'cw');
    await page.waitForTimeout(400);
    const at90 = await read();
    await click(page, 'cw');
    await page.waitForTimeout(400);
    const at180 = await read();

    const norm = (d) => ((d % 360) + 360) % 360;
    const ok =
      norm(at0.videoDeg) === 0 &&
      norm(at90.videoDeg) === 90 &&
      norm(at180.videoDeg) === 180 &&
      norm(at90.cueDeg) === 0 &&
      norm(at90.barDeg) === 0 &&
      norm(at90.labelDeg) === 0 &&
      at90.cueVisible &&
      at90.cueText.length > 0;
    r.record('player-ui: picture-rotation', 'only the picture layer rotates; subtitles and bar stay upright', {
      ok,
      expected: 'video 0/90/180°, cue overlay 0°, bar 0°, labels 0°, cue still visible',
      actual: `video=${norm(at0.videoDeg)}/${norm(at90.videoDeg)}/${norm(at180.videoDeg)}, cue@90=${norm(at90.cueDeg)}, bar@90=${norm(at90.barDeg)}, label@90=${norm(at90.labelDeg)}, cueVisible=${at90.cueVisible}`,
      evidence: 'computed transform matrices; screenshots/p0-002/rotation-90.png',
    });
    assert.ok(ok);
    await close();
  });

  it('TR-03 画面完整位于可用区域、不遮控制栏，且为最大等比适配', async () => {
    const { page, close } = await openPage();
    await loadFixtureFile(page, 'aether-test-720p.mp4');
    const measurements = [];
    const record = async (label) => {
      const s = await appState(page);
      // Real browser boxes, not precomputed expectations.
      const live = await page.evaluate(() => {
        const v = document.querySelector('#video').getBoundingClientRect();
        const stage = document.querySelector('.stage').getBoundingClientRect();
        const bar = document.querySelector('#bar').getBoundingClientRect();
        return {
          video: { x: Math.round(v.left), y: Math.round(v.top), w: Math.round(v.width), h: Math.round(v.height) },
          stage: { x: Math.round(stage.left), y: Math.round(stage.top), w: Math.round(stage.width), h: Math.round(stage.height) },
          barTop: Math.round(bar.top),
        };
      });
      measurements.push({ label, angle: s.rotation, state: s.picture, live });
    };
    await record('0°');
    await click(page, 'cw');
    await page.waitForTimeout(280);
    await record('90°');
    await page.click('#btnRotateCw');
    await page.click('#btnRotateCw');
    await page.waitForTimeout(280);
    await record('270°');

    const rules = measurements.map((m) => {
      const { live, state } = m;
      const availW = live.stage.w;
      const availH = live.barTop - live.stage.y;
      const sideways = m.angle % 180 !== 0;
      const rotW = sideways ? state.source.height : state.source.width;
      const rotH = sideways ? state.source.width : state.source.height;
      const best = Math.min(availW / rotW, availH / rotH);
      const eps = 1;
      return {
        insideStage:
          live.video.x >= live.stage.x - eps &&
          live.video.y >= live.stage.y - eps &&
          live.video.x + live.video.w <= live.stage.x + live.stage.w + eps &&
          live.video.y + live.video.h <= live.stage.y + live.stage.h + eps,
        clearOfBar: live.video.y + live.video.h <= live.barTop + eps,
        maximal: live.video.w >= Math.floor(rotW * best) - 2 && live.video.h >= Math.floor(rotH * best) - 2,
        aspectOk: Math.abs(live.video.w / live.video.h - rotW / rotH) < 0.02,
        text: `${m.label}: ${live.video.w}×${live.video.h}@${live.video.x},${live.video.y} barTop=${live.barTop} scale=${state.scale.toFixed(3)}`,
      };
    });
    const ok = rules.every((r2) => r2.insideStage && r2.clearOfBar && r2.maximal && r2.aspectOk);
    r.record('player-ui: picture-rotation', 'picture fits the available area at 0/90/270 and is maximal', {
      ok,
      expected: 'inside stage, clear of the control bar, largest aspect-correct fit, correct aspect',
      actual: rules.map((r2) => `${r2.text} inside=${r2.insideStage} clearBar=${r2.clearOfBar} maximal=${r2.maximal} aspectOk=${r2.aspectOk}`).join(' | '),
      evidence: 'test-artifacts/p0-002-r2/measurements.json',
    });
    assert.ok(ok);
    await close();
  });

  it('TR-04 旋转不打断播放、不重置进度；旋转后仍可拖动进度', async () => {
    const { page, close } = await openPage();
    await loadSample(page);
    await page.waitForFunction(() => window.__aether.state.currentTime > 0.5, null, { timeout: 10000 });
    const before = await appState(page);

    await click(page, 'cw');
    await click(page, 'cw');
    await page.waitForTimeout(700);
    const during = await appState(page);

    // Seek by dragging the scrub bar while rotated.
    const box = await page.locator('#scrub').boundingBox();
    const y = box.y + box.height / 2;
    await page.mouse.move(box.x + box.width * 0.75, y);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width * 0.7, y, { steps: 6 });
    await page.mouse.up();
    await page.waitForTimeout(400);
    const afterSeek = await appState(page);

    const ok =
      before.paused === false &&
      during.paused === false &&
      during.currentTime >= before.currentTime - 0.2 &&
      Math.abs(during.currentTime - before.currentTime) >= 0.1 &&
      afterSeek.currentTime > before.currentTime + 2;
    r.record('player-ui: picture-rotation', 'rotation keeps playing; seeking still works while rotated', {
      ok,
      expected: 'paused stays false, time keeps advancing, drag-seek moves to ~70 %',
      actual: `before t=${before.currentTime.toFixed(2)} paused=${before.paused}; after rotation t=${during.currentTime.toFixed(2)} paused=${during.paused}; after seek t=${afterSeek.currentTime.toFixed(2)} (${afterSeek.rotation}°)`,
      evidence: 'state assertions across rotation + drag',
    });
    assert.ok(ok);
    await close();
  });

  it('TR-05 旋转后调整窗口仍完整适配且无变形（720×480 ↔ 1600×900）', async () => {
    const { page, close } = await openPage();
    await loadFixtureFile(page, 'aether-test-720p.mp4');
    await click(page, 'cw');
    await page.waitForTimeout(280);

    const sizes = [
      { width: 1600, height: 900 },
      { width: 900, height: 600 },
      { width: 720, height: 480 },
      { width: 600, height: 700 },
    ];
    const rows = [];
    for (const size of sizes) {
      await page.setViewportSize(size);
      await page.waitForTimeout(450);
      const s = await appState(page);
      const live = await page.evaluate(() => {
        const v = document.querySelector('#video').getBoundingClientRect();
        const stage = document.querySelector('.stage').getBoundingClientRect();
        const bar = document.querySelector('#bar').getBoundingClientRect();
        return {
          video: { x: Math.round(v.left), y: Math.round(v.top), w: Math.round(v.width), h: Math.round(v.height) },
          stage: { x: Math.round(stage.left), y: Math.round(stage.top), w: Math.round(stage.width), h: Math.round(stage.height) },
          barTop: Math.round(bar.top),
        };
      });
      const availW = live.stage.w;
      const availH = live.barTop - live.stage.y;
      const rotW = s.picture.source.height;
      const rotH = s.picture.source.width;
      const best = Math.min(availW / rotW, availH / rotH);
      rows.push({
        size: `${size.width}x${size.height}`,
        angle: s.rotation,
        video: `${live.video.w}×${live.video.h}`,
        inside: live.video.x >= live.stage.x - 1 && live.video.y >= live.stage.y - 1 && live.video.x + live.video.w <= live.stage.x + live.stage.w + 1 && live.video.y + live.video.h <= live.stage.y + live.stage.h + 1,
        clearBar: live.video.y + live.video.h <= live.barTop + 1,
        maximal: live.video.w >= Math.floor(rotW * best) - 2 && live.video.h >= Math.floor(rotH * best) - 2,
        aspectOk: Math.abs(live.video.w / live.video.h - rotW / rotH) < 0.02,
      });
    }
    const ok = rows.every((x) => x.angle === 90 && x.inside && x.clearBar && x.maximal && x.aspectOk);
    r.record('player-ui: picture-rotation', 'rotated picture refits on resize without distortion', {
      ok,
      expected: 'still 90°, inside stage, clear of bar, maximal fit, correct aspect at every size',
      actual: rows.map((x) => `${x.size}: video=${x.video} inside=${x.inside} clearBar=${x.clearBar} maximal=${x.maximal} aspectOk=${x.aspectOk}`).join(' | '),
      evidence: 'test-artifacts/p0-002-r2/measurements.json',
    });
    assert.ok(ok);
    await close();
  });

  it('TR-06 多次旋转不累积 transform 误差，新文件重置为 0°', async () => {
    const { page, close } = await openPage();
    await loadSample(page);
    const transforms = [];
    // 12 clockwise turns: every 4th must be back to 0° with an identical box.
    for (let i = 0; i < 12; i += 1) {
      await click(page, 'cw');
      const s = await appState(page);
      transforms.push({ angle: s.rotation, css: `${s.picture.display.width}x${s.picture.display.height}`, transform: s.picture.transform });
    }
    const at0 = transforms.filter((t) => t.angle === 0);
    const identityTransform = transforms.filter((t) => t.angle === 0).every((t) => /matrix\(1, 0, 0, 1,/.test(t.transform));
    const boxesStable = new Set(at0.map((t) => t.css)).size === 1;

    // Loading another file resets the rotation.
    await loadFixtureFile(page, 'aether-test-clip.webm');
    const afterReload = await angleOf(page);

    const ok = at0.length === 3 && identityTransform && boxesStable && afterReload === 0;
    r.record('player-ui: picture-rotation', 'repeated rotation is idempotent; new media resets to 0°', {
      ok,
      expected: 'three returns to 0° with identity matrix and identical box; reload → 0°',
      actual: `returns=${at0.length}, identity=${identityTransform}, boxStable=${boxesStable} (${[...new Set(at0.map((t) => t.css))].join(',')}), afterReload=${afterReload}`,
      evidence: '12 consecutive rotations + file reload',
    });
    assert.ok(ok);
    await close();
  });

  it('TR-07 旋转后截图仍为原始分辨率与方向', async () => {
    const { page, close } = await openPage();
    await loadSample(page);
    await click(page, 'cw');
    await page.waitForTimeout(300);
    const [download] = await Promise.all([page.waitForEvent('download', { timeout: 15000 }), page.click('#btnShot')]);
    const path = await download.path();
    const { readFile } = await import('node:fs/promises');
    const buf = await readFile(path);
    const width = buf.readUInt32BE(16);
    const height = buf.readUInt32BE(20);
    const ok = width === 1280 && height === 720;
    r.record('player-core: frame-capture', 'screenshot while rotated keeps native orientation', {
      ok,
      expected: '1280×720 PNG (not the rotated display orientation)',
      actual: `${download.suggestedFilename()} → ${width}×${height}`,
      evidence: 'downloaded PNG header',
    });
    assert.ok(ok);
    await close();
  });

  it('TR-08 窄窗口下旋转按钮不被裁切且无文字溢出', async () => {
    const { page, close } = await openPage({ width: 720, height: 480 });
    await loadSample(page);
    await page.mouse.move(360, 300);
    await page.waitForTimeout(200);
    const info = await page.evaluate(() => {
      const cw = document.querySelector('#btnRotateCw');
      const ccw = document.querySelector('#btnRotateCcw');
      const visible = (el) => {
        const cs = getComputedStyle(el);
        const rect = el.getBoundingClientRect();
        return cs.display !== 'none' && rect.width > 0 && rect.height > 0;
      };
      const bar = document.querySelector('#bar').getBoundingClientRect();
      const rects = [...document.querySelectorAll('#bar .ico, #bar .ai')].filter(visible).map((el) => el.getBoundingClientRect());
      const overlaps = [];
      for (let i = 0; i < rects.length; i += 1) {
        for (let j = i + 1; j < rects.length; j += 1) {
          if (rects[i].left < rects[j].right - 0.5 && rects[j].left < rects[i].right - 0.5 && rects[i].top < rects[j].bottom - 0.5 && rects[j].top < rects[i].bottom - 0.5) overlaps.push(`${i}×${j}`);
        }
      }
      return {
        cwVisible: visible(cw),
        ccwVisible: visible(ccw),
        cwInsideBar: cw.getBoundingClientRect().right <= bar.right + 0.5 && cw.getBoundingClientRect().left >= bar.left - 0.5,
        overlaps,
      };
    });
    const ok = info.cwVisible && info.ccwVisible && info.cwInsideBar && info.overlaps.length === 0;
    r.record('player-ui: accent-and-legibility', 'rotation controls remain usable at 720x480', {
      ok,
      expected: 'both rotation buttons visible, inside the bar, no overlapping controls',
      actual: JSON.stringify(info),
      evidence: 'screenshots/p0-002/rotation-720x480.png',
    });
    assert.ok(ok);
    await close();
  });
});
