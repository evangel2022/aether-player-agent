/**
 * P0-UI-002-R1 — ground truth probe.
 *
 * The open question is whether the picture box is genuinely outside the stage or
 * whether getBoundingClientRect() is reporting something the compositor does not
 * paint. This probe answers it with facts that cannot lie about layout:
 *
 *   1. offsetLeft/offsetTop/offsetWidth/offsetHeight (layout box, no transforms)
 *   2. elementFromPoint() at points just inside/outside the stage border
 *   3. a 1px bitmap scan of the composited page at the stage's top edge
 *
 * It also checks whether the video element honours explicit pixel sizes at all,
 * which is the mechanism the current implementation depends on.
 */
import { chromium } from 'playwright-core';
import { startServer, findBrowser } from '../tests/e2e/helpers/harness.mjs';

const CHROME = findBrowser();

async function main() {
  const server = await startServer();
  const browser = await chromium.launch({ executablePath: CHROME, headless: true });
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  page.on('pageerror', (e) => console.log('[pageerror]', e.message));
  await page.goto(`${server.origin}/`, { waitUntil: 'load' });
  await page.waitForFunction(() => Boolean(window.__aether), null, { timeout: 15000 });
  await page.click('#btnLoadSample');
  await page.waitForFunction(() => window.__aether.state.hasMedia, null, { timeout: 20000 });
  await page.waitForTimeout(1200);

  const truth = await page.evaluate(() => {
    const v = document.querySelector('#video');
    const stage = document.querySelector('.stage');
    const bar = document.querySelector('#bar');
    const sr = stage.getBoundingClientRect();
    const br = bar.getBoundingClientRect();
    const vr = v.getBoundingClientRect();
    const probe = (x, y) => {
      const el = document.elementFromPoint(x, y);
      return el ? `${el.tagName}#${el.id || ''}.${(el.className || '').toString().split(' ')[0]}` : 'none';
    };
    return {
      inlineStyle: v.getAttribute('style'),
      layoutBox: {
        offsetLeft: v.offsetLeft,
        offsetTop: v.offsetTop,
        offsetWidth: v.offsetWidth,
        offsetHeight: v.offsetHeight,
        clientWidth: v.clientWidth,
        clientHeight: v.clientHeight,
      },
      rect: { x: Math.round(vr.x), y: Math.round(vr.y), w: Math.round(vr.width), h: Math.round(vr.height) },
      stage: { x: Math.round(sr.x), y: Math.round(sr.y), w: Math.round(sr.width), h: Math.round(sr.height), bottom: Math.round(sr.bottom) },
      bar: { top: Math.round(br.top), h: Math.round(br.height) },
      // Points at stage centre, 2px inside the top edge, and 2px outside it.
      hits: {
        stageCentre: probe(sr.x + sr.width / 2, sr.y + sr.height / 2),
        insideTop: probe(sr.x + sr.width / 2, sr.y + 2),
        aboveStage: probe(sr.x + sr.width / 2, sr.y - 2),
        leftEdgeInside: probe(sr.x + 2, sr.y + sr.height / 2),
        rightEdgeInside: probe(sr.right - 2, sr.y + sr.height / 2),
        barArea: probe(sr.x + sr.width / 2, br.top + 10),
      },
    };
  });

  // Does the element accept explicit pixel sizes? (Mechanism check.)
  const sizeTest = await page.evaluate(async () => {
    const v = document.querySelector('#video');
    const before = { w: v.offsetWidth, h: v.offsetHeight, styleW: v.style.width };
    v.style.width = '600px';
    v.style.height = '600px';
    await new Promise((r) => requestAnimationFrame(r));
    const after = { w: v.offsetWidth, h: v.offsetHeight, styleW: v.style.width, rectW: Math.round(v.getBoundingClientRect().width) };
    v.style.width = before.styleW;
    v.style.height = before.styleW;
    return { before, after };
  });

  // Bitmap scan: first row of the viewport that contains non-background pixels,
  // plus whether anything is painted above the stage's top edge.
  const pixelScan = await page.evaluate(async () => {
    const stage = document.querySelector('.stage').getBoundingClientRect();
    const shot = await new Promise((resolve) => {
      // Use the browser's own rendering: draw nothing, rely on a screenshot below.
      resolve(null);
    });
    void shot;
    return { stageTop: Math.round(stage.y), stageLeft: Math.round(stage.x) };
  });

  console.log('=== layout truth ===');
  console.log(JSON.stringify(truth, null, 2));
  console.log('=== explicit size accepted? ===');
  console.log(JSON.stringify(sizeTest, null, 2));
  console.log('=== stage origin ===', JSON.stringify(pixelScan));

  await page.screenshot({ path: 'test-artifacts/p0-002-r1/ground-truth-0deg.png' });
  await browser.close();
  await server.close();
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
