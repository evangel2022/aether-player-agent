/**
 * Phase 0 diagnostic for "audio plays but no picture".
 *
 * This probe does NOT assume the cause. It captures, for the same file that a
 * user opens:
 *   1. media element state (videoWidth/Height, readyState, networkState, errors)
 *   2. lifecycle events actually fired
 *   3. computed styles that could hide the picture
 *   4. geometry of the element vs. its ancestors
 *   5. a pixel sample of the composed page in the picture area
 *   6. whether the file is drawn into a canvas (proves decoding vs. rendering)
 */
import { chromium } from 'playwright-core';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { ROOT, findBrowser, startServer } from '../tests/e2e/helpers/harness.mjs';

const OUT = join(ROOT, 'test-artifacts', 'p0-002-diagnosis');
const MEDIA = join(ROOT, 'test-media', 'aether-test-720p.mp4');

async function diagnose(label, { headless = true, viewport = { width: 1280, height: 800 } } = {}) {
  const server = await startServer();
  const browser = await chromium.launch({ executablePath: findBrowser(), headless });
  const context = await browser.newContext({ viewport, acceptDownloads: true });
  const page = await context.newPage();
  const report = { label, headless, viewport, events: [], console: [], pageErrors: [], requests: [] };

  page.on('console', (m) => {
    if (m.type() === 'error' || m.type() === 'warning') report.console.push(`${m.type()}: ${m.text()}`);
  });
  page.on('pageerror', (e) => report.pageErrors.push(e.message));
  page.on('response', (r) => report.requests.push({ url: r.url().slice(0, 120), status: r.status(), type: r.request().resourceType() }));

  await page.goto(`${server.origin}/`, { waitUntil: 'load' });
  await page.waitForFunction(() => Boolean(window.__aether), null, { timeout: 15_000 });

  // Instrument media lifecycle BEFORE loading anything.
  await page.evaluate(() => {
    const v = document.querySelector('#video');
    window.__diagEvents = [];
    const names = ['loadstart', 'loadedmetadata', 'loadeddata', 'canplay', 'canplaythrough', 'play', 'playing', 'pause', 'seeking', 'seeked', 'stalled', 'suspend', 'waiting', 'error', 'emptied', 'abort', 'resize', 'durationchange'];
    for (const n of names) v.addEventListener(n, () => window.__diagEvents.push({ n, t: Math.round(performance.now()) }));
  });

  // Open the real file through the real file input (same path a user takes).
  await page.setInputFiles('#fileMedia', MEDIA);
  await page.waitForTimeout(3500);

  const state = await page.evaluate(() => {
    const v = document.querySelector('#video');
    const r = v.getBoundingClientRect();
    const cs = getComputedStyle(v);
    const wrap = document.querySelector('.video-wrap');
    const wrapCs = getComputedStyle(wrap);
    const stage = document.querySelector('.stage');
    const stageCs = getComputedStyle(stage);
    const app = document.querySelector('#app');
    return {
      media: {
        videoWidth: v.videoWidth,
        videoHeight: v.videoHeight,
        readyState: v.readyState,
        networkState: v.networkState,
        paused: v.paused,
        currentTime: v.currentTime,
        duration: v.duration,
        currentSrc: (v.currentSrc || '').slice(0, 60),
        error: v.error ? { code: v.error.code, message: v.error.message } : null,
        hasSrcObject: Boolean(v.srcObject),
        attrs: { src: v.getAttribute('src')?.slice(0, 40), preload: v.preload },
      },
      style: {
        display: cs.display,
        visibility: cs.visibility,
        opacity: cs.opacity,
        position: cs.position,
        zIndex: cs.zIndex,
        width: cs.width,
        height: cs.height,
        objectFit: cs.objectFit,
        objectPosition: cs.objectPosition,
        transform: cs.transform,
        clipPath: cs.clipPath,
        overflow: cs.overflow,
        mixBlendMode: cs.mixBlendMode,
        filter: cs.filter,
        inset: cs.inset,
        backgroundColor: cs.backgroundColor,
      },
      geometry: {
        video: { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height) },
        wrap: (() => { const q = wrap.getBoundingClientRect(); return { x: Math.round(q.x), y: Math.round(q.y), w: Math.round(q.width), h: Math.round(q.height), overflow: wrapCs.overflow, display: wrapCs.display }; })(),
        stage: (() => { const q = stage.getBoundingClientRect(); return { x: Math.round(q.x), y: Math.round(q.y), w: Math.round(q.width), h: Math.round(q.height), overflow: stageCs.overflow, paddingBottom: stageCs.paddingBottom }; })(),
        appClass: app.className,
      },
      topElementAtCentre: (() => {
        const el = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
        return el ? `${el.tagName}#${el.id || ''}.${el.className || ''}` : 'none';
      })(),
      decodingProbe: (() => {
        // If this succeeds with non-black pixels, the decoder produced a frame;
        // the failure is then in rendering/layout, not in media loading.
        try {
          const c = document.createElement('canvas');
          c.width = 64;
          c.height = 36;
          const ctx = c.getContext('2d');
          ctx.drawImage(v, 0, 0, 64, 36);
          const d = ctx.getImageData(0, 0, 64, 36).data;
          let sum = 0;
          let max = 0;
          for (let i = 0; i < d.length; i += 4) {
            const lum = d[i] + d[i + 1] + d[i + 2];
            sum += lum;
            if (lum > max) max = lum;
          }
          return { drawOk: true, avgLum: Math.round(sum / (d.length / 4)), maxLum: max };
        } catch (err) {
          return { drawOk: false, error: String(err) };
        }
      })(),
    };
  });
  report.state = state;
  report.events = await page.evaluate(() => window.__diagEvents);

  // Pixel sample of the *composed page* in the video area (not via canvas).
  const shot = await page.screenshot({ clip: { x: Math.max(0, state.geometry.video.x), y: Math.max(0, state.geometry.video.y), width: Math.max(1, Math.min(state.geometry.video.w, viewport.width)), height: Math.max(1, Math.min(state.geometry.video.h, viewport.height - Math.max(0, state.geometry.video.y), 600)) } });
  await page.screenshot({ path: join(OUT, `${label}-full.png`) });
  const pixel = await page.evaluate(async (b64) => {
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
    return { w: bmp.width, h: bmp.height, darkRatio: +(dark / (d.length / 4)).toFixed(3), brightRatio: +(bright / (d.length / 4)).toFixed(3) };
  }, shot.toString('base64'));
  report.composedPagePixels = pixel;

  await browser.close();
  await server.close();
  return report;
}

async function main() {
  await mkdir(OUT, { recursive: true });
  const reports = [];
  reports.push(await diagnose('repro-headless'));
  await writeFile(join(OUT, 'diagnosis.json'), `${JSON.stringify(reports, null, 2)}\n`, 'utf8');
  for (const r of reports) {
    console.log(`\n=== ${r.label} ===`);
    console.log('media   :', JSON.stringify(r.state.media));
    console.log('style   :', JSON.stringify(r.state.style));
    console.log('geometry:', JSON.stringify(r.state.geometry));
    console.log('topEl   :', r.state.topElementAtCentre);
    console.log('decode  :', JSON.stringify(r.state.decodingProbe));
    console.log('pixels  :', JSON.stringify(r.composedPagePixels));
    console.log('events  :', r.events.map((e) => e.n).join(' → '));
    console.log('console :', r.console.length ? r.console.join(' | ') : 'none');
    console.log('errors  :', r.pageErrors.length ? r.pageErrors.join(' | ') : 'none');
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
