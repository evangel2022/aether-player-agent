/** Diagnostic: render the app in a visible window at a specific zoom level. */
import { chromium } from 'playwright-core';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { ROOT, findBrowser, startServer } from '../tests/e2e/helpers/harness.mjs';

const OUT = join(ROOT, 'test-artifacts', 'p0-002-diagnosis');
const MEDIA = join(ROOT, 'test-media', 'aether-test-720p.mp4');

async function sample(page, rect) {
  const buf = await page.screenshot({ clip: rect });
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
    let dark = 0;
    let bright = 0;
    for (let i = 0; i < d.length; i += 4) {
      const lum = d[i] + d[i + 1] + d[i + 2];
      if (lum < 20) dark += 1;
      if (lum > 90) bright += 1;
    }
    return { w: bmp.width, h: bmp.height, dark: +(dark / (d.length / 4)).toFixed(3), bright: +(bright / (d.length / 4)).toFixed(3) };
  }, buf.toString('base64'));
}

async function main() {
  await mkdir(OUT, { recursive: true });
  const server = await startServer();
  const browser = await chromium.launch({ executablePath: findBrowser(), headless: false });
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  const out = { runs: [] };
  await page.goto(`${server.origin}/`, { waitUntil: 'load' });
  await page.waitForFunction(() => Boolean(window.__aether), null, { timeout: 15000 });

  for (const zoom of [1, 1.25, 1.2239010857415449, 2]) {
    await page.setInputFiles('#fileMedia', MEDIA).catch(() => {});
    // Restart the file each run so timing is comparable.
    await page.evaluate(async (z) => {
      const v = document.querySelector('#video');
      if (v.currentSrc) v.currentTime = 1.0;
      document.body.style.zoom = z === 1 ? '' : String(z);
    }, zoom);
    await page.waitForTimeout(1200);
    const st = await page.evaluate(() => {
      const v = document.querySelector('#video');
      const r = v.getBoundingClientRect();
      const stage = document.querySelector('.stage').getBoundingClientRect();
      const bar = document.querySelector('#bar').getBoundingClientRect();
      return {
        vw: v.videoWidth,
        vh: v.videoHeight,
        readyState: v.readyState,
        paused: v.paused,
        t: +v.currentTime.toFixed(2),
        videoRect: { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height) },
        stageRect: { w: Math.round(stage.width), h: Math.round(stage.height) },
        barRect: { y: Math.round(bar.y), h: Math.round(bar.height) },
        devicePixelRatio,
        visualScale: Number(getComputedStyle(v).scale ?? 1),
        zoom: getComputedStyle(document.documentElement).zoom,
      };
    });
    const px = await sample(page, { x: Math.max(0, st.videoRect.x) + 4, y: Math.max(0, st.videoRect.y) + 4, width: Math.min(st.videoRect.w - 8, 1000), height: Math.min(st.videoRect.h - 8, 240) });
    await page.screenshot({ path: join(OUT, `zoom-${String(zoom).replace('.', '_')}.png`) });
    out.runs.push({ zoom, ...st, pixels: px });
    console.log(`zoom=${String(zoom).padEnd(20)} vw×vh=${st.vw}×${st.vh} ready=${st.readyState} paused=${st.paused} t=${st.t} videoRect=${st.videoRect.w}×${st.videoRect.h}@(${st.videoRect.x},${st.videoRect.y}) dpr=${st.devicePixelRatio} pixels=${JSON.stringify(px)}`);
  }

  await writeFile(join(OUT, 'zoom.json'), `${JSON.stringify(out, null, 2)}\n`, 'utf8');
  await browser.close();
  await server.close();
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
