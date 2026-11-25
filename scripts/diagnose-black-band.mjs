/**
 * Controlled experiment for the "picture starts below a black band at high zoom"
 * defect. Each case changes ONE thing vs. the baseline and reports where the
 * first non-black row appears, so the cause can be attributed rather than guessed.
 */
import { chromium } from 'playwright-core';
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { ROOT, findBrowser, startServer } from '../tests/e2e/helpers/harness.mjs';

const OUT = join(ROOT, 'test-artifacts', 'p0-002-diagnosis');
const MEDIA = join(ROOT, 'test-media', 'aether-test-720p.mp4');

async function firstPictureRow(page, region) {
  const buf = await page.screenshot({ clip: region });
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
    let firstRow = -1;
    for (let y = 0; y < bmp.height; y += 1) {
      for (let x = 0; x < bmp.width; x += 1) {
        const i = (y * bmp.width + x) * 4;
        if (d[i] + d[i + 1] + d[i + 2] > 60) {
          firstRow = y;
          break;
        }
      }
      if (firstRow >= 0) break;
    }
    return { w: bmp.width, h: bmp.height, firstPictureRow: firstRow };
  }, buf.toString('base64'));
}

const CASE_CSS = {
  baseline: '',
  // (a) emulate the pre-P0 fix behaviour: video fills the stage including the bar lane
  fillStage: '.stage{padding-bottom:0!important}',
  // (b) no bottom scrim overlay
  noShade: '.shade{display:none!important}',
  // (c) no DOM subtitle overlay
  noCueOverlay: '.cue-overlay{display:none!important}',
  // (d) no centred element (overlay positions everything else)
  noOverlays: '.shade,.cue-overlay,.ai-badge,.cue,.spinner,.empty,.dropzone,.errorbox{display:none!important}',
  // (e) video keeps its own size (current design) but stage has no padding
  noStagePad: '.stage{padding-bottom:0!important}',
};

async function main() {
  await mkdir(OUT, { recursive: true });
  const server = await startServer();
  const browser = await chromium.launch({ executablePath: findBrowser(), headless: false });

  const rows = [];
  for (const width of [1280, 720, 520]) {
    for (const zoom of [1, 1.5, 2]) {
      for (const [name, css] of Object.entries(CASE_CSS)) {
        const page = await browser.newPage({ viewport: { width, height: Math.round(width * 0.625) } });
        await page.goto(`${server.origin}/`, { waitUntil: 'load' });
        await page.waitForFunction(() => Boolean(window.__aether), null, { timeout: 15000 });
        if (css) await page.addStyleTag({ content: css });
        await page.setInputFiles('#fileMedia', MEDIA);
        await page.waitForFunction(() => {
          const v = document.querySelector('#video');
          return v.readyState >= 3 && v.videoWidth > 0;
        }, null, { timeout: 20000 });
        await page.evaluate((z) => { document.body.style.zoom = z === 1 ? '' : String(z); }, zoom);
        await page.waitForTimeout(700);
        const geo = await page.evaluate(() => {
          const v = document.querySelector('#video');
          const r = v.getBoundingClientRect();
          const stage = document.querySelector('.stage').getBoundingClientRect();
          return { video: { y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height) }, stage: { y: Math.round(stage.y), h: Math.round(stage.height) } };
        });
        const region = { x: 0, y: Math.max(0, geo.video.y), width, height: Math.max(1, Math.min(geo.video.h, 700)) };
        const px = await firstPictureRow(page, region);
        rows.push({ width, zoom, case: name, firstPictureRowRel: px.firstPictureRow >= 0 ? px.firstPictureRow : 'NO_PICTURE', videoY: geo.video.y, videoH: geo.video.h, stageY: geo.stage.y, stageH: geo.stage.h, firstPictureRow: px.firstPictureRow, sampled: region });
        await page.screenshot({ path: join(OUT, `exp-${width}-${String(zoom).replace('.', '_')}-${name}.png`) });
        await page.close();
      }
    }
  }
  for (const r of rows) console.log(`w=${String(r.width).padEnd(4)} zoom=${String(r.zoom).padEnd(4)} case=${r.case.padEnd(13)} videoY=${String(r.videoY).padEnd(4)} videoH=${String(r.videoH).padEnd(4)} firstPicRow=${r.firstPictureRowRel}`);
  await browser.close();
  await server.close();
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
