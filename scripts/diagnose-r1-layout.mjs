/**
 * P0-UI-002-R1 — measure the REAL browser layout at every rotation angle.
 *
 * Reads only actual layout results (offset*, getBoundingClientRect, elementFromPoint)
 * — never the app's own computed targets — and prints a table per window size.
 */
import { chromium } from 'playwright-core';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { ROOT, findBrowser, startServer } from '../tests/e2e/helpers/harness.mjs';

const OUT = join(ROOT, 'test-artifacts', 'p0-002-r1');
const SIZES = [
  { width: 1280, height: 800 },
  { width: 1600, height: 900 },
  { width: 720, height: 480 },
  { width: 600, height: 700 },
];

async function measure(page) {
  return page.evaluate(() => {
    const v = document.querySelector('#video');
    const stage = document.querySelector('.stage');
    const bar = document.querySelector('#bar');
    const stageRect = stage.getBoundingClientRect();
    const barRect = bar.getBoundingClientRect();
    const rect = v.getBoundingClientRect();
    const style = getComputedStyle(v);
    const m = new DOMMatrixReadOnly(style.transform);
    const deg = Math.round((Math.atan2(m.b, m.a) * 180) / Math.PI);
    // Corners of the element's rendered box.
    const corners = [
      [rect.left, rect.top],
      [rect.right, rect.top],
      [rect.right, rect.bottom],
      [rect.left, rect.bottom],
    ].map(([x, y]) => [Math.round(x), Math.round(y)]);
    const eps = 1;
    const insideStage =
      rect.left >= stageRect.left - eps &&
      rect.right <= stageRect.right + eps &&
      rect.top >= stageRect.top - eps &&
      rect.bottom <= stageRect.bottom + eps;
    const aboveBar = rect.bottom <= barRect.top + eps;
    // Pixel probes at the four extremes of the element box.
    const probe = (x, y) => {
      const el = document.elementFromPoint(Math.max(0, Math.min(innerWidth - 1, x)), Math.max(0, Math.min(innerHeight - 1, y)));
      return el ? el.tagName : 'none';
    };
    return {
      angle: ((deg % 360) + 360) % 360,
      transform: style.transform,
      layoutBox: { left: v.offsetLeft, top: v.offsetTop, w: v.offsetWidth, h: v.offsetHeight },
      videoRect: { x: Math.round(rect.left), y: Math.round(rect.top), w: Math.round(rect.width), h: Math.round(rect.height) },
      corners,
      stageRect: { x: Math.round(stageRect.left), y: Math.round(stageRect.top), w: Math.round(stageRect.width), h: Math.round(stageRect.height) },
      barRect: { x: Math.round(barRect.left), y: Math.round(barRect.top), w: Math.round(barRect.width), h: Math.round(barRect.height) },
      videoWidth: v.videoWidth,
      videoHeight: v.videoHeight,
      insideStage,
      aboveBar,
      hits: {
        topLeft: probe(rect.left + 2, rect.top + 2),
        topRight: probe(rect.right - 2, rect.top + 2),
        bottomLeft: probe(rect.left + 2, rect.bottom - 2),
        belowBar: probe(stageRect.left + stageRect.width / 2, barRect.top + 8),
      },
    };
  });
}

async function main() {
  await mkdir(OUT, { recursive: true });
  const server = await startServer();
  const browser = await chromium.launch({ executablePath: findBrowser(), headless: true });
  const report = { headless: true, generatedAt: new Date().toISOString(), runs: [] };

  for (const size of SIZES) {
    const page = await browser.newPage({ viewport: size });
    await page.goto(`${server.origin}/`, { waitUntil: 'load' });
    await page.waitForFunction(() => Boolean(window.__aether), null, { timeout: 15000 });
    await page.click('#btnLoadSample');
    await page.waitForFunction(() => window.__aether.state.hasMedia, null, { timeout: 20000 });
    await page.waitForTimeout(900);
    console.log(`\n=== ${size.width}×${size.height} ===`);
    for (const step of ['0', '90', '180', '270']) {
      if (step !== '0') {
        await page.click('#btnRotateCw');
        await page.waitForTimeout(320);
      }
      const m = await measure(page);
      report.runs.push({ size, ...m });
      console.log(
        `${String(m.angle).padStart(3)}° box=${m.layoutBox.w}×${m.layoutBox.h} rect=${m.videoRect.w}×${m.videoRect.h}@${m.videoRect.x},${m.videoRect.y} ` +
          `stage=${m.stageRect.w}×${m.stageRect.h}@${m.stageRect.x},${m.stageRect.y} barTop=${m.barRect.y} ` +
          `inside=${m.insideStage} aboveBar=${m.aboveBar} corners=${JSON.stringify(m.corners)} hits=${JSON.stringify(m.hits)}`,
      );
      await page.screenshot({ path: join(OUT, `angle-${step}-${size.width}x${size.height}.png`) });
    }
    await page.close();
  }

  await writeFile(join(OUT, 'layout-measurements.json'), `${JSON.stringify(report, null, 2)}\n`, 'utf8');
  await browser.close();
  await server.close();
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
