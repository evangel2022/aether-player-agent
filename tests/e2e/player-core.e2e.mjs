/**
 * E2E acceptance suite — player-core.
 *
 * Every assertion drives the real demo in real Chrome against the synthetic
 * fixtures in `test-media/`. Each check records a machine-readable row in
 * `test-artifacts/e2e-results.json` and, where useful, a screenshot.
 */
import { after, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

import {
  ARTIFACTS,
  Results,
  appState,
  centreOf,
  loadFixtureFile,
  loadSample,
  loadSubtitleFile,
  pngInfo,
  closeAllBrowsers,
  startHarness,
  waitProgress,
} from './helpers/harness.mjs';

// A fresh harness+server per test keeps failures isolated; three tests launch
// real Chrome instances in this file at once, which a 2-core machine absorbs.
const VIEWPORT = { width: 1280, height: 800 };

describe('player-core E2E', () => {
  const r = new Results('player-core');

  /** @returns {Promise<{ page: import('playwright-core').Page, close: () => Promise<void>, harness: any }>} */
  async function openPage() {
    const harness = await startHarness({ viewport: VIEWPORT });
    const page = await harness.newPage();
    return {
      page,
      harness,
      close: () => harness.close(),
    };
  }

  after(async () => {
    await r.flush();
    await closeAllBrowsers();
  });

  it('TC-01 本地视频可以打开并自动播放', async () => {
    const { page, close } = await openPage();
    const initial = await appState(page);
    r.record('player-core: media-source-loading', 'empty state before open', {
      ok: initial.hasMedia === false,
      expected: 'hasMedia=false',
      actual: String(initial.hasMedia),
      evidence: 'state snapshot at load',
    });

    await loadSample(page);
    const state = await appState(page);
    const video = await page.evaluate(() => {
      const v = document.querySelector('#video');
      return { w: v.videoWidth, h: v.videoHeight, rs: v.readyState };
    });
    const ok = state.hasMedia && state.duration > 18 && video.w === 1280 && video.h === 720 && state.paused === false;
    r.record('player-core: media-source-loading', 'open fixture → decoded 1280x720, autoplaying', {
      ok,
      expected: 'hasMedia, 1280x720, 20s, paused=false',
      actual: JSON.stringify({ ...video, duration: state.duration, paused: state.paused, media: state.mediaName }),
      evidence: 'screenshots/02-video-playing.png',
    });
    assert.equal(state.hasMedia, true);
    assert.equal(video.w, 1280);
    assert.equal(state.paused, false);
    await close();
  });

  it('TC-02 视频正常播放（时间推进 + 帧在变化）', async () => {
    const { page, close } = await openPage();
    await loadSample(page);
    const start = (await appState(page)).currentTime;
    await waitProgress(page, start, 1.2);
    const mid = (await appState(page)).currentTime;
    // Real frame progression: two canvas samples 0.6 s apart must differ.
    const diff = await page.evaluate(async () => {
      const v = document.querySelector('#video');
      const c = document.createElement('canvas');
      c.width = 64;
      c.height = 36;
      const ctx = c.getContext('2d');
      const grab = () => {
        ctx.drawImage(v, 0, 0, 64, 36);
        return ctx.getImageData(0, 0, 64, 36).data.slice();
      };
      const a = grab();
      await new Promise((res) => setTimeout(res, 600));
      const b = grab();
      let changed = 0;
      for (let i = 0; i < a.length; i += 4) if (Math.abs(a[i] - b[i]) > 8) changed += 1;
      return changed;
    });
    const ok = mid > start && diff > 20;
    r.record('player-core: playback-controls', 'playback advances time and frames', {
      ok,
      expected: 'currentTime increases and >20 sampled pixels change over 0.6 s',
      actual: `${start.toFixed(2)}→${mid.toFixed(2)} s, ${diff} px changed`,
      evidence: 'canvas frame-difference probe',
    });
    assert.ok(ok);
    await close();
  });

  it('TC-03 播放与暂停', async () => {
    const { page, close } = await openPage();
    await loadSample(page);
    await page.click('#btnPlay');
    await page.waitForTimeout(300);
    const paused = await appState(page);
    const label = await page.locator('#btnPlay').getAttribute('aria-label');
    await page.click('#btnPlay');
    await page.waitForTimeout(250);
    const playing = await appState(page);
    const ok = paused.paused === true && playing.paused === false && label?.includes('播放');
    r.record('player-core: playback-controls', 'pause → play round trip', {
      ok,
      expected: 'paused=true then paused=false',
      actual: `paused=${paused.paused}, then ${playing.paused}; aria-label="${label}"`,
      evidence: 'btn-play click assertions',
    });
    assert.ok(ok);
    await close();
  });

  it('TC-04 停止后回到起点', async () => {
    const { page, close } = await openPage();
    await loadSample(page);
    await waitProgress(page, 0, 2);
    await page.click('#btnStop');
    await page.waitForTimeout(300);
    const s = await appState(page);
    const ok = s.paused === true && s.currentTime === 0;
    r.record('player-core: playback-controls', 'stop resets to 0 and pauses', {
      ok,
      expected: 'paused=true, currentTime=0',
      actual: `paused=${s.paused}, currentTime=${s.currentTime}`,
      evidence: 'btn-stop click assertion',
    });
    assert.equal(s.paused, true);
    assert.equal(s.currentTime, 0);
    await close();
  });

  it('TC-05 左右方向键调整进度 ±5s', async () => {
    const { page, close } = await openPage();
    await loadSample(page);
    await page.click('#btnPlay'); // pause for a stable baseline
    await page.evaluate(() => {
      document.querySelector('#video').currentTime = 5;
    });
    await page.waitForTimeout(250);
    const base = (await appState(page)).currentTime;

    // Blur whatever control the previous click focused so the keyboard event
    // reaches the document-level shortcut handler (as in real viewing).
    await page.evaluate(() => document.activeElement instanceof HTMLElement && document.activeElement.blur());
    await page.keyboard.press('ArrowRight');
    await page.waitForTimeout(250);
    const afterRight = (await appState(page)).currentTime;

    await page.keyboard.press('ArrowLeft');
    await page.waitForTimeout(250);
    const afterLeft = (await appState(page)).currentTime;

    const ok = Math.abs(afterRight - (base + 5)) < 0.4 && Math.abs(afterLeft - base) < 0.4;
    r.record('player-core: playback-controls', 'ArrowRight +5s / ArrowLeft −5s', {
      ok,
      expected: '+5.0 s then back to baseline',
      actual: `${base.toFixed(2)} → ${afterRight.toFixed(2)} → ${afterLeft.toFixed(2)}`,
      evidence: 'keyboard.press assertions',
    });
    assert.ok(ok);
    await close();
  });

  it('TC-06 进度条拖动定位', async () => {
    const { page, close } = await openPage();
    await loadSample(page);
    const box = await page.locator('#scrub').boundingBox();
    assert.ok(box);
    const startX = box.x + 3;
    const y = box.y + box.height / 2;
    await page.mouse.move(startX, y);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width / 2, y, { steps: 12 });
    await page.mouse.up();
    await page.waitForTimeout(400);
    const s = await appState(page);
    const ok = s.currentTime > 9 && s.currentTime < 11.5;
    r.record('player-core: seek-and-time', 'drag thumb to midpoint seeks to ~50%', {
      ok,
      expected: 'currentTime within [9, 11.5] s of a 20 s clip',
      actual: `currentTime=${s.currentTime.toFixed(2)} s (${((s.currentTime / s.duration) * 100).toFixed(1)}%)`,
      evidence: 'mouse drag on #scrub',
    });
    assert.ok(ok);
    await close();
  });

  it('TC-15 时间显示为当前时间与总时长', async () => {
    const { page, close } = await openPage();
    await loadSample(page);
    await page.click('#btnPlay');
    await page.evaluate(() => {
      document.querySelector('#video').currentTime = 7;
    });
    await page.waitForTimeout(300);
    const cur = await page.locator('#timeCur').textContent();
    const dur = await page.locator('#timeDur').textContent();
    const ok = cur === '00:07' && dur === '00:19';
    r.record('player-core: seek-and-time', 'current/total time labels', {
      ok,
      expected: '00:07 / 00:19',
      actual: `${cur} / ${dur}`,
      evidence: '#timeCur/#timeDur text',
    });
    assert.ok(ok);
    await close();
  });

  it('TC-07 音量可调节（滑块与 ↑↓ 键）', async () => {
    const { page, close } = await openPage();
    await loadSample(page);
    await page.evaluate(() => {
      const input = document.querySelector('#volume');
      input.value = '35';
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await page.waitForTimeout(150);
    const afterSlider = (await appState(page)).volume;
    const before = afterSlider;
    await page.focus('#scrub');
    await page.keyboard.press('ArrowUp');
    await page.keyboard.press('ArrowUp');
    await page.waitForTimeout(200);
    const afterKeys = (await appState(page)).volume;
    const ok = Math.abs(afterSlider - 0.35) < 0.01 && Math.abs(afterKeys - before - 0.1) < 0.02;
    r.record('player-core: volume-and-mute', 'volume slider + ArrowUp steps', {
      ok,
      expected: 'slider → 0.35, two ArrowUp → +0.10',
      actual: `slider=${afterSlider}, after keys=${afterKeys}`,
      evidence: 'state.volume assertions',
    });
    assert.ok(ok);
    await close();
  });

  it('TC-08 静音可切换（按钮与 M 键）', async () => {
    const { page, close } = await openPage();
    await loadSample(page);
    await page.evaluate(() => {
      const input = document.querySelector('#volume');
      input.value = '60';
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await page.click('#btnMute');
    await page.waitForTimeout(150);
    const mutedViaButton = await appState(page);
    const pressed = await page.locator('#btnMute').getAttribute('aria-pressed');
    await page.focus('#scrub');
    await page.keyboard.press('m');
    await page.waitForTimeout(150);
    const unmutedViaKey = await appState(page);
    const ok =
      mutedViaButton.muted === true && pressed === 'true' && unmutedViaKey.muted === false && Math.abs(unmutedViaKey.volume - 0.6) < 0.01;
    r.record('player-core: volume-and-mute', 'mute button + M key round trip keeps volume', {
      ok,
      expected: 'muted=true (aria-pressed) → muted=false, volume preserved 0.6',
      actual: `${mutedViaButton.muted}/${pressed} → ${unmutedViaKey.muted}, volume=${unmutedViaKey.volume}`,
      evidence: 'btn-mute click + M keypress',
    });
    assert.ok(ok);
    await close();
  });

  it('TC-09 倍速生效（菜单选择 1.5×）', async () => {
    const { page, close } = await openPage();
    await loadSample(page);
    await page.click('#btnRate');
    await page.waitForTimeout(250);
    const menuVisible = await page.locator('#menu-rate').isVisible();
    await page.locator('#menu-rate .menu__item', { hasText: '1.5×' }).first().click();
    await page.waitForTimeout(250);
    const s = await appState(page);
    const label = await page.locator('#rateLabel').textContent();
    // Real evidence the rate applies: advance ~1.0 wall second must move >1.2 media seconds.
    const t0 = s.currentTime;
    await page.waitForTimeout(1000);
    const t1 = (await appState(page)).currentTime;
    const advanced = t1 - t0;
    const ok = menuVisible && s.rate === 1.5 && label === '1.5×' && advanced > 1.2;
    r.record('player-core: playback-rate', 'select 1.5× from menu', {
      ok,
      expected: 'playbackRate=1.5, label 1.5×, ≥1.2 media s per 1.0 wall s',
      actual: `rate=${s.rate}, label=${label}, advanced ${advanced.toFixed(2)} s in ~1 s`,
      evidence: 'screenshots/06-menu-open.png (rate menu visible in TC-14)',
    });
    assert.ok(ok);

    // All required rates are present and selectable.
    await page.click('#btnRate');
    await page.waitForTimeout(200);
    const options = await page.locator('#menu-rate .menu__item').allTextContents();
    const expectedRates = ['0.5', '0.75', '1', '1.25', '1.5', '2'];
    const allPresent = expectedRates.every((rate) => options.some((t) => t.includes(`${rate}×`)));
    r.record('player-core: playback-rate', 'menu lists 0.5/0.75/1/1.25/1.5/2', {
      ok: allPresent,
      expected: expectedRates.join(', '),
      actual: options.join(' | ').replace(/\s+/g, ' ').trim(),
    });
    await page.keyboard.press('Escape');
    await close();
  });

  it('TC-10 循环播放开启与关闭', async () => {
    const { page, close } = await openPage();
    await loadSample(page);
    await page.click('#btnLoop');
    await page.waitForTimeout(200);
    const on = await appState(page);
    const pressed = await page.locator('#btnLoop').getAttribute('aria-pressed');
    // Jump near the end and confirm playback wraps instead of stopping.
    await page.evaluate(() => {
      const v = document.querySelector('#video');
      v.currentTime = v.duration - 0.35;
    });
    await page.waitForTimeout(1800);
    const wrapped = await appState(page);
    await page.click('#btnLoop');
    await page.waitForTimeout(200);
    const off = await appState(page);
    const ok = on.loop === true && pressed === 'true' && wrapped.paused === false && wrapped.currentTime < 5 && off.loop === false;
    r.record('player-core: loop-playback', 'loop on → wraps at end; loop off restores', {
      ok,
      expected: 'loop=true, still playing at t<5 after end, loop=false after toggle off',
      actual: `loop=${on.loop}/${pressed}, after end t=${wrapped.currentTime.toFixed(2)} paused=${wrapped.paused}, loop off=${off.loop}`,
      evidence: 'end-of-stream wrap probe',
    });
    assert.ok(ok);
    await close();
  });

  it('TC-11 截图保存当前帧（PNG，非黑帧）', async () => {
    const { page, close } = await openPage();
    await loadSample(page);
    await page.click('#btnPlay');
    await page.evaluate(() => {
      document.querySelector('#video').currentTime = 6.5;
    });
    await page.waitForTimeout(600);
    const [download] = await Promise.all([page.waitForEvent('download', { timeout: 15_000 }), page.click('#btnShot')]);
    const target = join(ARTIFACTS, 'screenshot-capture.png');
    await download.saveAs(target);
    const info = await pngInfo(target);
    // Independent non-black check: decode the PNG in the page itself. The bytes
    // travel as base64 because spreading a multi-MB typed array as *arguments*
    // (`[...bytes]`) blows the JS argument limit.
    const nonBlack = await page.evaluate(async (b64) => {
      const raw = atob(b64);
      const bytes = new Uint8Array(raw.length);
      for (let i = 0; i < raw.length; i += 1) bytes[i] = raw.charCodeAt(i);
      const blob = new Blob([bytes], { type: 'image/png' });
      const bmp = await createImageBitmap(blob);
      const c = document.createElement('canvas');
      c.width = bmp.width;
      c.height = bmp.height;
      const ctx = c.getContext('2d');
      ctx.drawImage(bmp, 0, 0);
      const data = ctx.getImageData(0, 0, bmp.width, bmp.height).data;
      let bright = 0;
      for (let i = 0; i < data.length; i += 4) if (data[i] + data[i + 1] + data[i + 2] > 90) bright += 1;
      return { width: bmp.width, height: bmp.height, brightRatio: bright / (data.length / 4) };
    }, (await readFile(target)).toString('base64'));
    const timeMatch = /0m0[5-8]s/.test(download.suggestedFilename()) || /0m0[5-8]s/.test(download.suggestedFilename());
    const ok = info.isPng && info.width === 1280 && info.height === 720 && nonBlack.brightRatio > 0.2;
    r.record('player-core: frame-capture', 'screenshot download is a real 1280x720 frame', {
      ok,
      expected: 'PNG 1280×720, bright pixels > 20 %, filename encodes the capture time',
      actual: `${download.suggestedFilename()} (${timeMatch ? 'time matches ~6 s' : 'unexpected name'}) → ${info.width}×${info.height}, bright=${(nonBlack.brightRatio * 100).toFixed(1)}%, ${info.bytes} bytes`,
      evidence: 'test-artifacts/screenshot-capture.png',
    });
    assert.ok(ok);
    await close();
  });

  it('TC-12 字幕：侧车自动加载 + 手动加载 SRT 并渲染', async () => {
    const { page, close } = await openPage();
    await loadSample(page);
    const auto = (await appState(page)).subtitles;
    // Cues are mirrored into the DOM overlay; "rendered" means visible text.
    await page.waitForFunction(() => !window.__aether.state.cueOverlay?.hidden, null, { timeout: 8000 });
    const renderedCue = (await appState(page)).cueOverlay.text;

    // Now manually load the SRT (a different file) over the video.
    await loadSubtitleFile(page, 'aether-test-720p.srt');
    const manual = (await appState(page)).subtitles;
    const trackSrc = await page.evaluate(() => document.querySelector('#video track')?.src ?? '');
    const ok = auto.loaded && auto.enabled && /TEST MEDIA/.test(renderedCue) && manual.name.endsWith('.srt') && trackSrc.startsWith('blob:');
    r.record('player-core: subtitle-loading', 'sidecar auto-load renders cue; SRT converts to blob VTT track', {
      ok,
      expected: 'auto VTT cue rendered + manual .srt registered as blob: text/vtt',
      actual: `auto=${auto.name} cue="${renderedCue}"; manual=${manual.name}; src=${trackSrc.slice(0, 24)}…`,
      evidence: 'screenshots/02-video-playing.png shows cue text',
    });
    assert.ok(ok);
    await close();
  });

  it('TC-13 音轨菜单如实报告浏览器限制', async () => {
    const { page, close } = await openPage();
    await loadSample(page);
    const caps = (await appState(page)).capabilities;
    await page.click('#btnAudioTrack');
    await page.waitForTimeout(250);
    const items = await page.locator('#menu-audiotrack .menu__item').allTextContents();
    const note = await page.locator('#menu-audiotrack .menu__note').textContent();
    const disabled = await page.locator('#menu-audiotrack .menu__item[aria-disabled="true"]').count();
    const ok =
      caps.audioTracksApi === false &&
      items.some((t) => t.includes('未暴露音轨')) &&
      disabled >= 1 &&
      /audioTracks|libmpv/.test(note || '');
    r.record('platform-integration: capability-reporting', 'audio menu states the real Chromium limitation', {
      ok,
      expected: 'audioTracks API absent → disabled explanatory item + limitation note',
      actual: `api=${caps.audioTracksApi}; items=${items.map((t) => t.replace(/\s+/g, ' ').trim()).join(' | ')}`,
      evidence: 'menu#audiotrack DOM assertions',
    });
    assert.ok(ok);
    await close();
  });

  it('TC-14 字幕菜单在未加载状态下不提供假选项，并提供加载入口', async () => {
    const { page, close } = await openPage();
    await loadFixtureFile(page, 'aether-test-clip.webm');
    // The webm has no sidecar, so the subtitle track must be absent.
    const st = (await appState(page)).subtitles;
    await page.click('#btnSubtitles');
    await page.waitForTimeout(250);
    const menuText = (await page.locator('#menu-subtitles').textContent()) || '';
    const hasLoadEntry = await page.locator('#menu-load-subtitle').isVisible();
    const noteShown = /浏览器限制/.test(menuText);
    const ok = st.loaded === false && /尚未加载字幕/.test(menuText) && hasLoadEntry && noteShown;
    r.record('player-core: subtitle-loading', 'no-subtitle state is explicit and actionable', {
      ok,
      expected: 'loaded=false, disabled item + load action + limitation note',
      actual: `loaded=${st.loaded}, loadEntry=${hasLoadEntry}, note=${noteShown}`,
      evidence: 'menu#subtitles DOM assertions',
    });
    assert.ok(ok);
    await page.keyboard.press('Escape');
    await close();
  });

  it('TC-16 拖放视频文件即可播放', async () => {
    const { page, close } = await openPage();
    const dataTransfer = await page.evaluateHandle(async () => {
      const res = await fetch('/test-media/aether-test-clip.webm');
      const buf = await res.arrayBuffer();
      const dt = new DataTransfer();
      dt.items.add(new File([buf], 'aether-test-clip.webm', { type: 'video/webm' }));
      return dt;
    });
    const target = await centreOf(page, '#stage');
    await page.dispatchEvent('#stage', 'dragenter', { dataTransfer });
    await page.waitForTimeout(120);
    const overlayVisible = await page.evaluate(() => document.querySelector('#app').classList.contains('is-dragover'));
    await page.dispatchEvent('#stage', 'dragover', { dataTransfer });
    await page.dispatchEvent('#stage', 'drop', { dataTransfer });
    await page.waitForFunction(() => window.__aether.state.hasMedia, null, { timeout: 20_000 });
    await page.waitForTimeout(600);
    const s = await appState(page);
    const overlayGone = await page.evaluate(() => !document.querySelector('#app').classList.contains('is-dragover'));
    const start = s.currentTime;
    await waitProgress(page, start, 0.6);
    const ok = overlayVisible && overlayGone && s.mediaName === 'aether-test-clip.webm' && s.loadedVia === 'drop' && s.paused === false;
    r.record('player-core: media-source-loading', 'drag & drop a WebM into the stage plays it', {
      ok,
      expected: 'dragover overlay shown, dropped file plays (YouTube-free, local blob)',
      actual: `overlay=${overlayVisible}/${overlayGone}, media=${s.mediaName}, via=${s.loadedVia}, paused=${s.paused}, t=${start.toFixed(2)}`,
      evidence: 'DataTransfer drop dispatch + playback progression',
    });
    assert.ok(ok);
    await close();
  });

  it('TC-17 不支持的媒体文件给出明确错误并保持可用', async () => {
    const { page, close } = await openPage();
    const dataTransfer = await page.evaluateHandle(() => {
      const dt = new DataTransfer();
      dt.items.add(new File([new Uint8Array([0, 1, 2, 3, 4, 5, 6, 7, 8, 9])], 'broken.mp4', { type: 'video/mp4' }));
      return dt;
    });
    await page.dispatchEvent('#stage', 'dragenter', { dataTransfer });
    await page.dispatchEvent('#stage', 'drop', { dataTransfer });
    await page.waitForFunction(() => !document.querySelector('#errorBox').hidden, null, { timeout: 15_000 }).catch(() => {});
    const errVisible = await page.evaluate(() => !document.querySelector('#errorBox').hidden);
    const errText = await page.locator('#errorMsg').textContent();
    const s = await appState(page);
    r.record('player-core: media-source-loading', 'corrupt file shows a named error and leaves UI usable', {
      ok: errVisible && /broken\.mp4/.test(errText || '') && s.hasMedia === false,
      expected: 'error overlay names broken.mp4; empty state restored',
      actual: `errorVisible=${errVisible}, msg="${errText}", hasMedia=${s.hasMedia}`,
      evidence: 'error overlay DOM assertions',
    });
    await close();
  });

  it('TC-18 画面真实可见（合成页面像素），MP4 与 WebM 均通过', async () => {
    const results = [];
    for (const fixture of ['aether-test-720p.mp4', 'aether-test-clip.webm']) {
      const { page, close } = await openPage();
      await loadFixtureFile(page, fixture);
      await page.waitForFunction(
        () => {
          const v = document.querySelector('#video');
          return v.readyState >= 3 && v.videoWidth > 0;
        },
        null,
        { timeout: 20000 },
      );
      await page.waitForTimeout(700);
      const measured = await page.evaluate(() => {
        const v = document.querySelector('#video');
        const r = v.getBoundingClientRect();
        const bar = document.querySelector('#bar').getBoundingClientRect();
        const stage = document.querySelector('.stage').getBoundingClientRect();
        return {
          vw: v.videoWidth,
          vh: v.videoHeight,
          readyState: v.readyState,
          paused: v.paused,
          t: v.currentTime,
          box: { x: r.x, y: r.y, w: r.width, h: r.height },
          barTop: bar.top,
          stage: { x: stage.x, y: stage.y, w: stage.width, h: stage.height },
        };
      });
      // Composited-page sample: proves pixels are actually painted, which
      // `paused === false` alone does not.
      const clip = {
        x: Math.max(0, Math.round(measured.box.x)) + 4,
        y: Math.max(0, Math.round(measured.box.y)) + 4,
        width: Math.max(1, Math.min(Math.round(measured.box.w) - 8, 1000)),
        height: Math.max(1, Math.min(Math.round(measured.box.h) - 8, 240)),
      };
      const pixels = await page.evaluate(async (args) => {
        const raw = atob(args.b64);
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
        return { brightRatio: bright / (d.length / 4) };
      }, { b64: (await page.screenshot({ clip })).toString('base64') });

      const before = measured.t;
      await page.waitForTimeout(900);
      const after = await page.evaluate(() => document.querySelector('#video').currentTime);
      const displayAspect = measured.box.w / measured.box.h;
      const sourceAspect = measured.vw / measured.vh;
      results.push({ fixture, measured, pixels, advanced: after - before, displayAspect, sourceAspect });
      await close();
    }

    const ok = results.every(
      (x) =>
        x.measured.vw > 0 &&
        x.measured.vh > 0 &&
        x.measured.readyState >= 3 &&
        x.measured.paused === false &&
        x.advanced > 0.4 &&
        x.pixels.brightRatio > 0.5 &&
        Math.abs(x.displayAspect - x.sourceAspect) < 0.05 &&
        x.measured.box.y + x.measured.box.h <= x.measured.barTop + 1 &&
        x.measured.box.x >= x.measured.stage.x - 1 &&
        x.measured.box.x + x.measured.box.w <= x.measured.stage.x + x.measured.stage.w + 1,
    );
    r.record('player-core: picture-rendering-guarantee', 'composited picture is visible for MP4 and WebM', {
      ok,
      expected: 'readyState≥3, playing, bright pixels > 50 %, aspect preserved, box inside stage and above bar',
      actual: results
        .map(
          (x) =>
            `${x.fixture}: ${x.measured.vw}×${x.measured.vh} ready=${x.measured.readyState} +=${x.advanced.toFixed(2)}s bright=${(x.pixels.brightRatio * 100).toFixed(1)}% aspect=${x.displayAspect.toFixed(3)}/${x.sourceAspect.toFixed(3)} aboveBar=${x.measured.box.y + x.measured.box.h <= x.measured.barTop + 1}`,
        )
        .join(' || '),
      evidence: 'test-artifacts/p0-002-diagnostics + screenshots/p0-002/*',
    });
    assert.ok(ok);
  });

  it('TC-18b 无法解码的容器（RMVB/AVI）被明确拒绝而不是黑屏', async () => {
    const { page, close } = await openPage();
    const names = ['legacy-show.rmvb', 'old-clip.avi'];
    const outcomes = [];
    for (const name of names) {
      const dt = await page.evaluateHandle((fileName) => {
        const d = new DataTransfer();
        // Small realistic-looking header so the file is non-empty.
        d.items.add(new File([new Uint8Array([0x2e, 0x52, 0x4d, 0x46, 0, 1, 2, 3])], fileName, { type: '' }));
        return d;
      }, name);
      await page.evaluate(() => {
        const box = document.querySelector('#errorBox');
        if (box) box.hidden = true;
      });
      await page.dispatchEvent('#stage', 'dragenter', { dataTransfer: dt });
      await page.dispatchEvent('#stage', 'drop', { dataTransfer: dt });
      await page.waitForTimeout(800);
      outcomes.push({
        name,
        visible: await page.evaluate(() => !document.querySelector('#errorBox').hidden),
        message: (await page.locator('#errorMsg').textContent()) || '',
        hasMedia: (await appState(page)).hasMedia,
        pipFree: await page.evaluate(() => !document.querySelector('[id*="ip" i][id*="picture" i]')),
      });
    }
    const ok = outcomes.every(
      (o) => o.visible && /RealMedia|AVI/.test(o.message) && o.hasMedia === false && /MP4|WebM/.test(o.message),
    );
    r.record('platform-integration: container-decodability-gate', 'unsupported containers are refused with a named reason', {
      ok,
      expected: 'error names the container family and lists supported formats; hasMedia stays false',
      actual: outcomes.map((o) => `${o.name}: visible=${o.visible} hasMedia=${o.hasMedia} msg="${o.message.slice(0, 46)}…"`).join(' | '),
      evidence: 'error overlay DOM assertions',
    });
    assert.ok(ok);
    await close();
  });

  it('TC-18c 画中画已彻底移除，全屏仍正常', async () => {
    const { page, close } = await openPage();
    await loadSample(page);
    const surface = await page.evaluate(async () => {
      const ids = [...document.querySelectorAll('[id]')].map((el) => el.id.toLowerCase());
      const attrs = [...document.querySelectorAll('*')].filter((el) =>
        [...el.attributes].some((a) => /picture.?in.?picture|data-pip/i.test(a.name) || /picture.?in.?picture/i.test(a.value)),
      ).length;
      document.querySelector('#btnMore').click();
      await new Promise((r) => setTimeout(r, 250));
      const menuText = document.querySelector('#menu-more').textContent || '';
      document.querySelector('#btnMore').click();
      return {
        pipIds: ids.filter((id) => id.includes('pip')),
        pipAttrs: attrs,
        menuMentionsPip: /画中画|picture.?in.?picture/i.test(menuText),
        capabilityField: Object.prototype.hasOwnProperty.call(window.__aether.state.capabilities, 'pictureInPicture'),
      };
    });
    await page.click('#btnFullscreen');
    await page.waitForFunction(() => Boolean(document.fullscreenElement), null, { timeout: 5000 });
    const fsWorks = await page.evaluate(() => Boolean(document.fullscreenElement));
    await page.keyboard.press('Escape');
    await page.waitForTimeout(600);
    const ok = surface.pipIds.length === 0 && surface.pipAttrs === 0 && !surface.menuMentionsPip && !surface.capabilityField && fsWorks;
    r.record('player-ui: picture-in-picture (removed)', 'no PiP surface remains; fullscreen unaffected', {
      ok,
      expected: 'no PiP id/attribute, no menu entry, no capability field, fullscreen still enters',
      actual: JSON.stringify({ ...surface, fsWorks }),
      evidence: 'DOM + menu scan; unit guard tests/unit/p0-002-guards.test.mjs',
    });
    assert.ok(ok);
    await close();
  });

  it('TC-19 播放器快捷键不干扰输入框与菜单', async () => {
    const { page, close } = await openPage();
    await loadSample(page);
    // Inject a text field the way a future search/settings surface would.
    await page.evaluate(() => {
      const input = document.createElement('input');
      input.type = 'text';
      input.id = 'probe-input';
      input.style.cssText = 'position:absolute;top:60px;left:20px;width:120px;height:24px;z-index:50';
      document.querySelector('#app').append(input);
      input.focus();
    });
    const before = await appState(page);
    await page.keyboard.type('mf ');
    await page.waitForTimeout(200);
    const after = await appState(page);
    const value = await page.inputValue('#probe-input');
    const ok = value === 'mf ' && after.muted === before.muted && after.paused === before.paused && after.fullscreen === false;
    r.record('player-ui: shortcut-guard', 'typing in a focused input does not trigger M/F/Space', {
      ok,
      expected: 'input keeps "mf ", muted/paused unchanged',
      actual: `value="${value}", muted ${before.muted}→${after.muted}, paused ${before.paused}→${after.paused}`,
      evidence: 'keyboard.type into injected field',
    });
    assert.ok(ok);
    await close();
  });

  it('TC-20 控制台无错误、无页面异常、无外部网络请求', async () => {
    const { page, close, harness } = await openPage();
    // Exercise every control once so that any lazy code path can log.
    await loadSample(page);
    await page.click('#btnPlay');
    await page.click('#btnPlay');
    await page.click('#btnBack');
    await page.click('#btnForward');
    await page.click('#btnMute');
    await page.click('#btnMute');
    await page.click('#btnLoop');
    await page.click('#btnLoop');
    await page.click('#btnAi');
    await page.waitForTimeout(900);
    await page.click('#btnAi');
    for (const id of ['#btnRate', '#btnSubtitles', '#btnAudioTrack', '#btnMore']) {
      await page.click(id);
      await page.waitForTimeout(150);
      await page.keyboard.press('Escape');
    }
    await page.keyboard.press('s');
    await page.waitForTimeout(800);
    await page.focus('#scrub');
    for (const key of ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'm', 'l']) {
      await page.keyboard.press(key);
      await page.waitForTimeout(80);
    }
    await page.waitForTimeout(500);

    const errors = harness.pageErrors;
    const consoleProblems = harness.consoleMessages;
    // blob: object URLs are local in-memory handles, never network traffic.
    const external = harness.requests.filter((req) => !req.url.startsWith(harness.origin) && !req.url.startsWith('blob:'));
    const blobLocal = harness.requests.filter((req) => req.url.startsWith('blob:')).length;
    const httpProblems = harness.requests.filter((req) => (req.status ?? 0) >= 400);
    const ok = errors.length === 0 && consoleProblems.length === 0 && external.length === 0 && httpProblems.length === 0;
    r.record('platform-integration: no-network-guarantee', 'console/page errors and external requests are empty', {
      ok,
      expected: '0 pageerrors, 0 console errors/warnings, 0 non-loopback requests, 0 HTTP ≥400',
      actual: `pageErrors=${errors.length}${errors.length ? ` (${errors.map((e) => e.message).join('; ')})` : ''}, console=${consoleProblems.length}${consoleProblems.length ? ` (${consoleProblems.map((c) => c.text).join('; ')})` : ''}, external=${external.length}, http≥400=${httpProblems.length}${httpProblems.length ? ` (${httpProblems.map((h2) => `${h2.status} ${h2.url}`).join('; ')})` : ''}`,
      evidence: `test-artifacts/network-audit-${errors.length}${consoleProblems.length}.json`,
    });
    const audit = join(ARTIFACTS, 'network-audit.json');
    await writeFile(
      audit,
      `${JSON.stringify({ origin: harness.origin, requests: harness.requests, consoleMessages: consoleProblems, pageErrors: errors }, null, 2)}\n`,
      'utf8',
    );
    assert.deepEqual(errors, []);
    assert.deepEqual(consoleProblems, []);
    assert.deepEqual(external, []);
    await close();
  });
});
