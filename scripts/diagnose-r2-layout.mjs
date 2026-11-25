/**
 * P0-UI-002-R2 — real bounding-box capture for the Fit-to-Available-Area layout.
 *
 * For every window size × rotation angle it records the *actual* browser geometry
 * (getBoundingClientRect on the video, stage, controls and subtitle overlay), checks
 * the acceptance rules, and asserts that the picture is as large as the available
 * area allows. Nothing here reads the app's precomputed expectations.
 */
import { chromium } from 'playwright-core';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { ROOT, findBrowser, startServer } from '../tests/e2e/helpers/harness.mjs';

const OUT = join(ROOT, 'test-artifacts', 'p0-002-r2');
const SIZES = [
  { width: 1280, height: 800 },
  { width: 1600, height: 900 },
  { width: 720, height: 480 },
  { width: 600, height: 700 },
];
const ANGLES = [0, 90, 180, 270];

function overlap(a, b) {
  const x = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x);
  const y = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
  return x > 1 && y > 1 ? { x, y } : null;
}

async function measure(page, angle) {
  return page.evaluate((ang) => {
    const v = document.querySelector('#video');
    const stage = document.querySelector('.stage');
    const controls = document.querySelector('#bar');
    const controlsBox = document.querySelector('#controls');
    const cue = document.querySelector('.cue-overlay');
    const r = (el) => {
      const q = el.getBoundingClientRect();
      return { x: Math.round(q.left), y: Math.round(q.top), w: Math.round(q.width), h: Math.round(q.height) };
    };
    return {
      angle: ang,
      video: r(v),
      stage: r(stage),
      controls: r(controls),
      controlsLane: r(controlsBox),
      subtitle: cue && !cue.hidden ? r(cue) : null,
      videoBox: { w: v.videoWidth, h: v.videoHeight },
      transform: getComputedStyle(v).transform,
      inlineWidth: v.style.width,
      inlineHeight: v.style.height,
      state: window.__aether.state.picture,
    };
  }, angle);
}

async function main() {
  await mkdir(OUT, { recursive: true });
  const server = await startServer();
  const browser = await chromium.launch({ executablePath: findBrowser(), headless: true });
  const report = { generatedAt: new Date().toISOString(), model: 'fit-to-available-area', runs: [] };
  let failures = 0;

  for (const size of SIZES) {
    const page = await browser.newPage({ viewport: size });
    await page.goto(`${server.origin}/`, { waitUntil: 'load' });
    await page.waitForFunction(() => Boolean(window.__aether), null, { timeout: 15000 });
    await page.click('#btnLoadSample');
    await page.waitForFunction(() => window.__aether.state.hasMedia, null, { timeout: 20000 });
    await page.waitForTimeout(900);
    // Advance to a time where a subtitle cue is on screen.
    await page.evaluate(() => {
      document.querySelector('#video').currentTime = 1.6;
    });
    await page.waitForTimeout(500);

    for (const angle of ANGLES) {
      const current = await page.evaluate(() => window.__aether.state.rotation);
      if (current !== angle) {
        let guard = 0;
        while ((await page.evaluate(() => window.__aether.state.rotation)) !== angle && guard < 4) {
          await page.click('#btnRotateCw');
          await page.waitForTimeout(320);
          guard += 1;
        }
      }
      const m = await measure(page, angle);
      const eps = 1;
      const insideStage =
        m.video.x >= m.stage.x - eps &&
        m.video.y >= m.stage.y - eps &&
        m.video.x + m.video.w <= m.stage.x + m.stage.w + eps &&
        m.video.y + m.video.h <= m.stage.y + m.stage.h + eps;
      const clearOfControls = m.video.y + m.video.h <= m.controls.y + eps && !overlap(m.video, m.controls);
      const subtitleClear = !m.subtitle || (m.subtitle.y >= m.stage.y - eps && m.subtitle.y + m.subtitle.h <= m.controls.y + eps);
      const sideways = angle % 180 !== 0;
      const expectedAspect = sideways ? m.videoBox.h / m.videoBox.w : m.videoBox.w / m.videoBox.h;
      const actualAspect = m.video.w / m.video.h;
      const aspectOk = Math.abs(actualAspect - expectedAspect) < 0.02;
      // Maximality: the on-screen picture must be the largest aspect-correct fit of
      // the available area (stage above the controls), within rounding.
      const availW = m.stage.w;
      const availH = m.controls.y - m.stage.y;
      const sidewaysNow = angle % 180 !== 0;
      const rotW = sidewaysNow ? m.videoBox.h : m.videoBox.w;
      const rotH = sidewaysNow ? m.videoBox.w : m.videoBox.h;
      const bestScale = Math.min(availW / rotW, availH / rotH);
      const expectedW = Math.floor(rotW * bestScale);
      const expectedH = Math.floor(rotH * bestScale);
      const fillsW = m.video.w >= expectedW - 2;
      const fillsH = m.video.h >= expectedH - 2;
      const maximal = fillsW && fillsH;
      const row = { size, ...m, insideStage, clearOfControls, subtitleClear, aspectOk, actualAspect, expectedAspect, bestScale, maximal };
      report.runs.push(row);
      const ok = insideStage && clearOfControls && subtitleClear && aspectOk && maximal;
      if (!ok) failures += 1;
      console.log(
        `${ok ? 'PASS' : 'FAIL'} ${size.width}x${size.height} ${String(angle).padStart(3)}° ` +
          `video=${m.video.w}x${m.video.h}@${m.video.x},${m.video.y} stage=${m.stage.w}x${m.stage.h}@${m.stage.y} ` +
          `controlsTop=${m.controls.y} inside=${insideStage} clearBar=${clearOfControls} aspectOk=${aspectOk} ` +
          `subClear=${subtitleClear} maximal=${maximal} scale=${m.state.scale.toFixed(3)} best=${bestScale.toFixed(3)}`,
      );
      await page.screenshot({ path: join(OUT, `${size.width}x${size.height}-${angle}.png`) });
    }
    await page.close();
  }

  report.summary = { total: report.runs.length, failures };
  await writeFile(join(OUT, 'measurements.json'), `${JSON.stringify(report, null, 2)}\n`, 'utf8');
  console.log(`\n${report.runs.length} combinations, ${failures} failing`);
  await browser.close();
  await server.close();
  process.exitCode = failures === 0 ? 0 : 1;
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
