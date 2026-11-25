/**
 * E2E acceptance suite — player-ui.
 *
 * Covers the interaction shell: hover-to-show / auto-hide control bar, the AI
 * toggle, fullscreen (button, double-click, ESC), the decorative traffic lights,
 * responsive layout at 720×480 and 1600×900 with overlap/overflow detection.
 */
import { after, describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { Results, appState, centreOf, closeAllBrowsers, loadSample, startHarness } from './helpers/harness.mjs';

const VIEWPORT = { width: 1280, height: 800 };
const r = new Results('player-ui');

async function openPage(viewport = VIEWPORT) {
  const harness = await startHarness({ viewport });
  const page = await harness.newPage('ui', viewport);
  return { page, close: () => harness.close(), harness };
}

/** Waits for a CSS opacity to settle around a target value. */
async function waitOpacity(page, selector, predicate, timeout = 4000) {
  const start = Date.now();
  let value = NaN;
  while (Date.now() - start < timeout) {
    value = await page.evaluate((sel) => Number(getComputedStyle(document.querySelector(sel)).opacity), selector);
    if (predicate(value)) return value;
    await page.waitForTimeout(80);
  }
  return value;
}

describe('player-ui E2E', () => {
  after(async () => {
    await r.flush();
    await closeAllBrowsers();
  });

  it('TC-21 鼠标移入显示控制栏，播放中静止后自动隐藏', async () => {
    const { page, close } = await openPage();
    await loadSample(page);
    const stage = await centreOf(page, '#stage');

    // Movement reveals the bar.
    await page.mouse.move(stage.x - 60, stage.y - 40);
    await page.mouse.move(stage.x, stage.y, { steps: 6 });
    const shown = await waitOpacity(page, '#controls', (v) => v > 0.9);
    const hiddenClassAfterMove = await page.evaluate(() => document.querySelector('#app').classList.contains('controls-hidden'));

    // Idle during playback → hides (idle budget is 2.6 s; allow transition).
    const hidden = await waitOpacity(page, '#controls', (v) => v < 0.1, 6000);
    const hiddenClass = await page.evaluate(() => document.querySelector('#app').classList.contains('controls-hidden'));
    const cursorHidden = await page.evaluate(() => getComputedStyle(document.querySelector('#app')).cursor);

    // Moving again reveals it.
    await page.mouse.move(stage.x + 20, stage.y + 10);
    const revealed = await waitOpacity(page, '#controls', (v) => v > 0.9, 3000);

    const ok = shown > 0.9 && hiddenClassAfterMove === false && hidden < 0.1 && hiddenClass === true && cursorHidden === 'none' && revealed > 0.9;
    r.record('player-ui: hover-controls', 'reveal on move, auto-hide when idle during playback, reveal again', {
      ok,
      expected: 'opacity 1 → 0 (class controls-hidden, cursor none) → 1',
      actual: `shown=${shown}, hidden=${hidden}, revealed=${revealed}, cursor=${cursorHidden}`,
      evidence: 'screenshots/03-controls-hover.png',
    });
    assert.ok(ok);
    await close();
  });

  it('TC-22 暂停时控制栏不自动隐藏', async () => {
    const { page, close } = await openPage();
    await loadSample(page);
    await page.click('#btnPlay');
    await page.waitForTimeout(3600);
    const opacity = await page.evaluate(() => Number(getComputedStyle(document.querySelector('#controls')).opacity));
    const hidden = await page.evaluate(() => document.querySelector('#app').classList.contains('controls-hidden'));
    const ok = opacity > 0.9 && hidden === false;
    r.record('player-ui: hover-controls', 'paused playback keeps the bar visible after the idle delay', {
      ok,
      expected: 'opacity > 0.9 and no controls-hidden class',
      actual: `opacity=${opacity}, hidden=${hidden}`,
      evidence: '3.6 s idle while paused',
    });
    assert.ok(ok);
    await close();
  });

  it('TC-23 AI 按钮：开启/关闭、颜色与文字变化、无参数面板', async () => {
    const { page, close } = await openPage();
    await loadSample(page);
    const before = await page.evaluate(() => {
      const btn = document.querySelector('#btnAi');
      const cs = getComputedStyle(btn);
      return { label: document.querySelector('#aiLabel').textContent, bg: cs.backgroundImage, pressed: btn.getAttribute('aria-pressed') };
    });

    await page.click('#btnAi');
    // Analysing is a short simulated pipeline; wait for the settled "on" state.
    await page.waitForFunction(() => window.__aether.state.ai === 'on', null, { timeout: 4000 });
    await page.waitForTimeout(200);
    const on = await page.evaluate(() => {
      const btn = document.querySelector('#btnAi');
      const cs = getComputedStyle(btn);
      return {
        label: document.querySelector('#aiLabel').textContent,
        bg: cs.backgroundImage,
        pressed: btn.getAttribute('aria-pressed'),
        badgeVisible: Number(getComputedStyle(document.querySelector('#aiBadge')).opacity) > 0.9,
        badgeText: document.querySelector('#aiBadge').textContent.replace(/\s+/g, ' ').trim(),
        openMenus: document.querySelectorAll('.menu:not([hidden])').length,
        dialogs: document.querySelectorAll('dialog').length,
        tooltip: btn.getAttribute('title'),
      };
    });

    await page.click('#btnAi');
    // `.ai` animates background/box-shadow over --speed (200 ms); measuring
    // immediately would compare mid-transition colours. Also move the pointer off
    // the button, otherwise the measured colour is the :hover variant.
    await page.mouse.move(300, 300);
    await page.waitForTimeout(420);
    const off = await page.evaluate(() => {
      const btn = document.querySelector('#btnAi');
      return {
        label: document.querySelector('#aiLabel').textContent,
        bg: getComputedStyle(btn).backgroundImage,
        pressed: btn.getAttribute('aria-pressed'),
        badgeVisible: Number(getComputedStyle(document.querySelector('#aiBadge')).opacity) > 0.9,
      };
    });

    const colourChanged = on.bg !== before.bg && off.bg !== on.bg;
    const ok =
      before.pressed === 'false' &&
      on.pressed === 'true' &&
      on.label.includes('已开启') &&
      on.badgeVisible &&
      /模拟/.test(on.badgeText) &&
      on.openMenus === 0 &&
      on.dialogs === 0 &&
      /尚未连接真实模型|真实模型/.test(on.tooltip || '') &&
      off.pressed === 'false' &&
      off.label === '一键画面处理' &&
      !off.badgeVisible &&
      colourChanged &&
      before.bg === off.bg;
    r.record('player-ui: ai-enhance-toggle', 'toggle on changes colour+label+shows 模拟 badge; toggle off restores; no panel', {
      ok,
      expected: 'aria-pressed false→true→false, label 一键画面处理→AI 画面处理 · 已开启→一键画面处理, gradient changes, badge toggles, 0 menus open',
      actual: JSON.stringify({ before, on, off, colourChanged }),
      evidence: 'screenshots/04-ai-enabled.png',
    });
    assert.ok(ok);
    await close();
  });

  it('TC-24 全屏：按钮切换、双击画面进入、ESC 退出', async () => {
    const { page, close } = await openPage();
    await loadSample(page);
    const trace = [];
    const fsNow = () => page.evaluate(() => Boolean(document.fullscreenElement));
    /**
     * Escape is a browser-chrome shortcut for leaving fullscreen. Playwright's
     * `keyboard.press` routes keys through the "widget" input channel, which does
     * not reach that browser-level handler, so the escape path is exercised with
     * raw (non-widget) CDP key events instead — the same delivery a real key press
     * gets.
     */
    const session = await page.context().newCDPSession(page);
    const pressRealEscape = async () => {
      const base = { windowsVirtualKeyCode: 27, nativeVirtualKeyCode: 27, code: 'Escape', key: 'Escape' };
      await session.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', ...base });
      await session.send('Input.dispatchKeyEvent', { type: 'keyUp', ...base });
      await page.waitForTimeout(700);
    };

    await page.click('#btnFullscreen');
    await page.waitForFunction(() => Boolean(document.fullscreenElement), null, { timeout: 5000 });
    await page.waitForTimeout(300);
    const entered = await appState(page);
    const barInFs = await page.evaluate(() => {
      const bar = document.querySelector('#bar').getBoundingClientRect();
      return { visible: Number(getComputedStyle(document.querySelector('#controls')).opacity) > 0.5, width: bar.width, windowW: innerWidth };
    });
    trace.push(`button→${await fsNow()}`);

    await pressRealEscape();
    const exited = { fullscreen: await fsNow() };
    trace.push(`ESC→${exited.fullscreen}`);

    // Double click on the video area enters fullscreen too. Move the pointer off
    // the bar first: the bar floats over the stage's bottom edge and would
    // otherwise swallow the double click.
    await page.mouse.move(640, 240);
    await page.waitForTimeout(150);
    await page.mouse.dblclick(640, 240);
    await page.waitForTimeout(800);
    const afterDblFs = await fsNow();
    trace.push(`dblclick→${afterDblFs}`);

    await pressRealEscape();
    const finalFs = await fsNow();
    trace.push(`ESC→${finalFs}`);

    // F-key toggle inside the page (page-level shortcut, driven with a real key).
    await page.evaluate(() => document.activeElement instanceof HTMLElement && document.activeElement.blur());
    await page.keyboard.press('f');
    await page.waitForTimeout(700);
    const afterKeyF = await fsNow();
    trace.push(`F→${afterKeyF}`);
    await pressRealEscape();
    const afterKeyFExit = await fsNow();
    trace.push(`ESC→${afterKeyFExit}`);

    const ok =
      entered.fullscreen === true &&
      barInFs.visible &&
      exited.fullscreen === false &&
      afterDblFs === true &&
      finalFs === false &&
      afterKeyF === true &&
      afterKeyFExit === false;
    r.record('player-ui: video-stage', 'fullscreen via button, F key and double-click; ESC (real key) exits', {
      ok,
      expected: 'fullscreen true ↔ false through every path',
      actual: `${trace.join(', ')}; barVisibleInFs=${barInFs.visible} (${Math.round(barInFs.width)}/${barInFs.windowW}px)`,
      evidence: 'screenshots/05-fullscreen.png',
    });
    assert.ok(ok);
    await close();
  });

  it('TC-25 窗口缩放 720×480 ↔ 1600×900：等比居中、无重叠、无文字溢出', async () => {
    const { page, close } = await openPage({ width: 1600, height: 900 });
    await loadSample(page);

    const measure = async (label) => {
      // Fit-to-Available-Area: the picture is centred in the stage above the control
      // bar, measured from the bar's real top edge (not a CSS constant).
      const barLane = await page.evaluate(() => {
        const stage = document.querySelector('.stage').getBoundingClientRect();
        const bar = document.querySelector('#bar').getBoundingClientRect();
        return Math.max(0, stage.bottom - bar.top);
      });
      // Keep the pointer on the bar so it cannot auto-hide while measuring.
      const bar = await centreOf(page, '#bar');
      await page.mouse.move(bar.x, bar.y);
      await page.waitForTimeout(250);
      return page.evaluate((barLane) => {
        const visible = (el) => {
          const cs = getComputedStyle(el);
          const rect = el.getBoundingClientRect();
          return cs.display !== 'none' && cs.visibility !== 'hidden' && Number(cs.opacity) > 0.05 && rect.width > 0 && rect.height > 0;
        };
        const video = document.querySelector('#video');
        // The player letterboxes with object-fit: contain, so the visible picture
        // is the maximal aspect-correct box inside the element.
        const vr = video.getBoundingClientRect();
        const mediaAspect = video.videoWidth / video.videoHeight;
        let pictureW = vr.width;
        let pictureH = vr.width / mediaAspect;
        if (pictureH > vr.height) {
          pictureH = vr.height;
          pictureW = vr.height * mediaAspect;
        }
        const picture = {
          x: vr.left + (vr.width - pictureW) / 2,
          y: vr.top + (vr.height - pictureH) / 2,
          width: pictureW,
          height: pictureH,
        };
        const stage = document.querySelector('#stage').getBoundingClientRect();
        const controls = [...document.querySelectorAll('#bar .ico, #bar .ai, #bar #volume, #bar .time, #bar .divider')].filter(visible);
        const rects = controls.map((el) => ({ el, rect: el.getBoundingClientRect() }));
        const overlaps = [];
        for (let i = 0; i < rects.length; i += 1) {
          for (let j = i + 1; j < rects.length; j += 1) {
            const a = rects[i];
            const b = rects[j];
            const intersect =
              a.rect.left < b.rect.right - 0.5 &&
              b.rect.left < a.rect.right - 0.5 &&
              a.rect.top < b.rect.bottom - 0.5 &&
              b.rect.top < a.rect.bottom - 0.5;
            if (intersect) overlaps.push(`${a.el.id || a.el.className}×${b.el.id || b.el.className}`);
          }
        }
        const overflow = [...document.querySelectorAll('#bar button, #bar .time__cur, #bar .time__dur, #aiLabel')]
          .filter(visible)
          .filter((el) => el.scrollWidth > el.clientWidth + 1)
          .map((el) => `${el.id || el.className}:${el.scrollWidth}>${el.clientWidth}`);
        const barRect = document.querySelector('#bar').getBoundingClientRect();
        return {
          stage: { w: stage.width, h: stage.height },
          video: { w: vr.width, h: vr.height, cx: vr.left + vr.width / 2, cy: vr.top + vr.height / 2 },
          picture: { w: picture.width, h: picture.height, cx: picture.x + pictureW / 2, cy: picture.y + pictureH / 2, aspect: pictureW / pictureH },
          stageCentre: { cx: stage.left + stage.width / 2, cy: stage.top + stage.height / 2 },
          stageZone: {
            cx: stage.left + stage.width / 2,
            cy: stage.top + (stage.height - barLane) / 2,
          },
          aspect: pictureW / pictureH,
          overlaps,
          overflow,
          barBlackOverflow: [barRect.left < 0, barRect.right > innerWidth, barRect.bottom > innerHeight],
          barRect: { left: barRect.left, right: barRect.right, bottom: barRect.bottom, top: barRect.top },
          window: { w: innerWidth, h: innerHeight },
          visibleControls: controls.length,
          barLane,
        };
      }, barLane);
    };

    const wide = await measure('1600x900');
    await page.setViewportSize({ width: 720, height: 480 });
    await page.waitForTimeout(400);
    const narrow = await measure('720x480');

    const check = (m) => ({
      aspectOk: Math.abs(m.aspect - 16 / 9) < 0.06,
      centredOk: Math.abs(m.picture.cx - m.stageZone.cx) < 2 && Math.abs(m.picture.cy - m.stageZone.cy) < 2,
      fitsOk: m.picture.h <= m.stage.h - m.barLane + 2,
      noOverlap: m.overlaps.length === 0,
      noOverflow: m.overflow.length === 0,
      barInside: m.barBlackOverflow.every((v) => v === false),
    });
    const cw = check(wide);
    const cn = check(narrow);
    const ok = Object.values(cw).every(Boolean) && Object.values(cn).every(Boolean) && narrow.visibleControls < wide.visibleControls;
    r.record('player-ui: video-stage', 'resize keeps 16:9, centred, no overlap/overflow', {
      ok,
      expected: 'aspect 16:9 ±3 %, centred, fits stage, zero overlaps, zero clipped labels at both sizes',
      actual: `1600×900 ${JSON.stringify(cw)} video=${JSON.stringify(wide.video)}; 720×480 ${JSON.stringify(cn)} controls ${wide.visibleControls}→${narrow.visibleControls}`,
      evidence: 'bounding-box sweep',
    });
    r.record('player-ui: accent-and-legibility', 'narrow window collapses labels without overflow', {
      ok: cn.noOverflow && narrow.visibleControls < wide.visibleControls,
      expected: 'fewer visible controls and no clipped text at 720×480',
      actual: `visible ${wide.visibleControls}→${narrow.visibleControls}, overflow=${JSON.stringify(narrow.overflow)}`,
      evidence: 'screenshots/07-narrow-720x480.png',
    });
    assert.ok(ok);
    await close();
  });

  it('TC-26 窗口控制点为视觉参考，不改变窗口状态', async () => {
    const { page, close } = await openPage();
    const before = await appState(page);
    await page.click('[data-traffic="close"]');
    await page.waitForTimeout(200);
    const toastText = await page.locator('.toast').last().textContent();
    const after = await appState(page);
    const ok = /视觉参考/.test(toastText || '') && after.fullscreen === false && page.isClosed() === false && before.fullscreen === false;
    r.record('player-ui: window-chrome', 'traffic lights are decorative and explain themselves', {
      ok,
      expected: 'toast explains the browser demo limitation; no state change',
      actual: `toast="${toastText}"`,
      evidence: 'screenshots/01-initial-empty.png',
    });
    assert.ok(ok);
    await close();
  });

  it('TC-27 菜单打开时控制栏保持可见并阻止误触', async () => {
    const { page, close } = await openPage();
    await loadSample(page);
    await page.click('#btnMore');
    await page.waitForTimeout(3400);
    const opacity = await page.evaluate(() => Number(getComputedStyle(document.querySelector('#controls')).opacity));
    const menuOpen = await page.locator('#menu-more').isVisible();
    // Escape closes the menu, not fullscreen.
    await page.keyboard.press('Escape');
    await page.waitForTimeout(200);
    const menuClosed = await page.locator('#menu-more').isHidden();
    const state = await appState(page);
    const ok = menuOpen && opacity > 0.9 && menuClosed && state.fullscreen === false;
    r.record('player-ui: hover-controls', 'open menu pins the bar visible and consumes Escape', {
      ok,
      expected: 'bar opacity > 0.9 after 3.4 s idle, Escape closes menu only',
      actual: `menuOpen=${menuOpen}, opacity=${opacity}, menuClosed=${menuClosed}, fullscreen=${state.fullscreen}`,
      evidence: 'screenshots/06-menu-open.png',
    });
    assert.ok(ok);
    await close();
  });

  it('TC-28 字幕在任何窗口尺寸都不被控制栏遮挡', async () => {
    const { page, close } = await openPage();
    await loadSample(page);
    await page.waitForFunction(() => !window.__aether.state.cueOverlay?.hidden, null, { timeout: 8000 });
    const results = [];
    for (const size of [
      { width: 1600, height: 900 },
      { width: 1280, height: 800 },
      { width: 900, height: 600 },
      { width: 720, height: 480 },
    ]) {
      await page.setViewportSize(size);
      await page.waitForTimeout(450);
      // Give the first cue a moment to become active at this size.
      await page.evaluate(() => {
        document.querySelector('#video').currentTime = 1.5;
      });
      await page.waitForTimeout(450);
      const measured = await page.evaluate(() => {
        const cue = document.querySelector('.cue-overlay').getBoundingClientRect();
        const bar = document.querySelector('#bar').getBoundingClientRect();
        const line = document.querySelector('.cue-overlay__line');
        const video = document.querySelector('#video').getBoundingClientRect();
        return {
          cueBottom: Math.round(cue.bottom),
          barTop: Math.round(bar.top),
          visible: !document.querySelector('.cue-overlay').hidden,
          fontSize: line ? Number.parseFloat(getComputedStyle(line).fontSize) : 0,
          videoHeight: Math.round(video.height),
        };
      });
      results.push({ size: `${size.width}x${size.height}`, ...measured, overlap: measured.cueBottom > measured.barTop });
    }
    const ok = results.every((r2) => r2.visible && !r2.overlap && r2.fontSize >= 14);
    r.record('player-ui: hover-controls', 'cue overlay stays above the bar at 4 window sizes', {
      ok,
      expected: 'visible cue, no overlap with the bar, font ≥ 14 px at every size',
      actual: results.map((x) => `${x.size}: cueBottom=${x.cueBottom} barTop=${x.barTop} overlap=${x.overlap} font=${x.fontSize}`).join(' | '),
      evidence: 'screenshots/02-video-playing.png, 07-narrow-720x480.png',
    });
    assert.ok(ok);
    await close();
  });
});
