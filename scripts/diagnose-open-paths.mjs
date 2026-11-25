/**
 * Phase 0 — controlled A/B/C experiment.
 *
 * Compares three ways of opening the SAME file so the difference between
 * "healthy" and "audio but no picture" can be attributed to a code path:
 *
 *   A. file picker  (user path)
 *   B. drag & drop  (user path)
 *   C. built-in "载入测试素材" sample button
 *   D. picker in a HEADED (visible) browser window
 *
 * Each run also samples the composed page pixels, so a black picture would be
 * caught even though the media element looks healthy.
 */
import { chromium } from 'playwright-core';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { ROOT, findBrowser, startServer } from '../tests/e2e/helpers/harness.mjs';

const OUT = join(ROOT, 'test-artifacts', 'p0-002-diagnosis');
const MEDIA = join(ROOT, 'test-media', 'aether-test-720p.mp4');
const WEBM = join(ROOT, 'test-media', 'aether-test-clip.webm');

async function samplePixels(page, clip) {
  const buf = await page.screenshot({ clip });
  return page.evaluate(async (b64) => {
    const raw = atob(b64);
    const bytes = new Uint8Array(raw.length);
    for (let i = 0; i < raw.length; i += 1) bytes[i] = raw.charCodeAt(i);
    const bmp = await createImageBitmap(new Blob([bytes], { type: 'image/png' }));
    const c = document.createElement('canvas');
    c.width = bmp.width;
    c.height = bmp.height;
    c.getContext('2d').drawImage(bmp, 0, 0);
    const d = c.getContext('2d').getImageData(0, 0, bmp.width, bmp.height).data;
    let dark = 0;
    let bright = 0;
    for (let i = 0; i < d.length; i += 4) {
      const lum = d[i] + d[i + 1] + d[i + 2];
      if (lum < 20) dark += 1;
      if (lum > 90) bright += 1;
    }
    return { dark: +(dark / (d.length / 4)).toFixed(3), bright: +(bright / (d.length / 4)).toFixed(3) };
  }, buf.toString('base64'));
}

async function run(label, { headless = true, open }) {
  const server = await startServer();
  const browser = await chromium.launch({ executablePath: findBrowser(), headless });
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  const out = { label, headless };
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));

  await page.goto(`${server.origin}/`, { waitUntil: 'load' });
  await page.waitForFunction(() => Boolean(window.__aether), null, { timeout: 15_000 });
  await open(page);
  await page.waitForTimeout(2500);

  out.state = await page.evaluate(() => {
    const v = document.querySelector('#video');
    const cs = getComputedStyle(v);
    const r = v.getBoundingClientRect();
    return {
      vw: v.videoWidth,
      vh: v.videoHeight,
      readyState: v.readyState,
      paused: v.paused,
      t: +v.currentTime.toFixed(2),
      error: v.error && v.error.code,
      display: cs.display,
      visibility: cs.visibility,
      opacity: cs.opacity,
      position: cs.position,
      objectFit: cs.objectFit,
      rect: { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height) },
      appClass: document.querySelector('#app').className,
      isPlayingClass: document.querySelector('#app').classList.contains('is-playing'),
      isPausedClass: document.querySelector('#app').classList.contains('is-paused'),
    };
  });
  const r0 = out.state.rect;
  out.pixels = await samplePixels(page, {
    x: Math.max(0, r0.x) + 4,
    y: Math.max(0, r0.y) + 4,
    width: Math.max(1, Math.min(r0.w - 8, 1200)),
    height: Math.max(1, Math.min(r0.h - 8, 300)),
  });
  // Advance playback and re-sample to prove the picture is live, not a still.
  const before = await page.evaluate(() => document.querySelector('#video').currentTime);
  await page.waitForTimeout(1200);
  const after = await page.evaluate(() => document.querySelector('#video').currentTime);
  out.advanced = +(after - before).toFixed(2);
  out.pixels2 = await samplePixels(page, {
    x: Math.max(0, r0.x) + 4,
    y: Math.max(0, r0.y) + 4,
    width: Math.max(1, Math.min(r0.w - 8, 1200)),
    height: Math.max(1, Math.min(r0.h - 8, 300)),
  });
  await page.screenshot({ path: join(OUT, `${label}.png`) });
  out.errors = errors;
  await browser.close();
  await server.close();
  return out;
}

async function main() {
  await mkdir(OUT, { recursive: true });
  const results = [];

  results.push(await run('A-picker-mp4', { open: (p) => p.setInputFiles('#fileMedia', MEDIA) }));
  results.push(await run('B-dragdrop-mp4', {
    open: async (p) => {
      const dt = await p.evaluateHandle(async () => {
        const res = await fetch('/test-media/aether-test-720p.mp4');
        const buf = await res.arrayBuffer();
        const d = new DataTransfer();
        d.items.add(new File([buf], 'dropped-720p.mp4', { type: 'video/mp4' }));
        return d;
      });
      await p.dispatchEvent('#stage', 'dragenter', { dataTransfer: dt });
      await p.dispatchEvent('#stage', 'drop', { dataTransfer: dt });
    },
  }));
  results.push(await run('C-sample-button', { open: (p) => p.click('#btnLoadSample') }));
  results.push(await run('D-picker-webm', { open: (p) => p.setInputFiles('#fileMedia', WEBM) }));
  results.push(await run('E-headed-picker', { headless: false, open: (p) => p.setInputFiles('#fileMedia', MEDIA) }));

  await writeFile(join(OUT, 'abc.json'), `${JSON.stringify(results, null, 2)}\n`, 'utf8');
  for (const r of results) {
    console.log(
      `${r.label.padEnd(18)} headless=${String(r.headless).padEnd(5)} vw×vh=${r.state.vw}×${r.state.vh} ready=${r.state.readyState} paused=${r.state.paused} display=${r.state.display} rect=${r.state.rect.w}×${r.state.rect.h} advanced=${r.advanced}s pixels=${JSON.stringify(r.pixels)}→${JSON.stringify(r.pixels2)} errors=${r.errors.length}`,
    );
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
