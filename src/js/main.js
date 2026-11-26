/**
 * Aether Player Agent — P0 UI Demo application.
 *
 * Wiring only: element lookups, event bindings and view rendering. Playback
 * behaviour lives in MediaEngine, subtitles in SubtitleController, AI state in
 * AiEnhanceController and bar visibility in ControlsController.
 */

import { MediaEngine } from './media-engine.js';
import { SubtitleController } from './subtitles.js';
import { SubtitleOverlay } from './subtitle-overlay.js';
import { AiEnhanceController, AI_LABELS } from './ai-enhance.js';
import { ControlsController } from './controls.js';
import { Toaster } from './utils/toast.js';
import { MenuManager, h, checkIcon } from './utils/menu.js';
import { fmtTime, fmtTimecodeShort, seekTarget, clamp, splitFileName } from './utils/time.js';
import { resolveShortcut, stepVolume, SEEK_STEP_SECONDS, SHORTCUT_HELP } from './shortcuts.js';
import { RotationController, isSideways } from './rotation.js';
import { classifyFile, SUPPORTED_FORMATS_HINT } from './utils/mime-hints.js';
import { NativeMode } from './native-mode.js';

const RATES = [0.5, 0.75, 1, 1.25, 1.5, 2];

const $ = (/** @type {string} */ sel) => /** @type {HTMLElement} */ (document.querySelector(sel));

const els = {
  app: $('#app'),
  titlebar: $('#titlebar'),
  mediaTitle: $('#mediaTitle'),
  video: /** @type {HTMLVideoElement} */ ($('#video')),
  stage: $('#stage'),
  empty: $('#emptyState'),
  dropzone: $('#dropzone'),
  errorBox: $('#errorBox'),
  errorMsg: $('#errorMsg'),
  cue: $('#cuePlay'),
  controls: $('#controls'),
  bar: $('#bar'),
  scrub: $('#scrub'),
  scrubPlayed: $('#scrubPlayed'),
  scrubBuffered: $('#scrubBuffered'),
  scrubTip: $('#scrubTip'),
  timeCur: $('#timeCur'),
  timeDur: $('#timeDur'),
  btnPlay: $('#btnPlay'),
  btnBack: $('#btnBack'),
  btnForward: $('#btnForward'),
  btnStop: $('#btnStop'),
  btnMute: $('#btnMute'),
  volume: /** @type {HTMLInputElement} */ ($('#volume')),
  btnRate: $('#btnRate'),
  rateLabel: $('#rateLabel'),
  btnSubtitles: $('#btnSubtitles'),
  btnAudio: $('#btnAudioTrack'),
  btnShot: $('#btnShot'),
  btnLoop: $('#btnLoop'),
  btnRotateCw: $('#btnRotateCw'),
  btnRotateCcw: $('#btnRotateCcw'),
  btnFullscreen: $('#btnFullscreen'),
  btnMore: $('#btnMore'),
  btnAi: $('#btnAi'),
  aiLabel: $('#aiLabel'),
  aiBadge: $('#aiBadge'),
  btnOpenTop: $('#btnOpenTop'),
  btnOpenEmpty: $('#btnOpenEmpty'),
  btnSample: $('#btnLoadSample'),
  btnErrorDismiss: $('#btnErrorDismiss'),
  fileMedia: /** @type {HTMLInputElement} */ ($('#fileMedia')),
  fileSubtitle: /** @type {HTMLInputElement} */ ($('#fileSubtitle')),
  menuLayer: $('#menuLayer'),
  toasts: $('#toasts'),
  spinner: $('#spinner'),
};

const toast = new Toaster(els.toasts);
const engine = new MediaEngine(els.video);

/** UI state that is not owned by the engine. */
const ui = {
  rate: 1,
  lastVolume: 0.8,
  loop: false,
  shotBusy: false,
  /** @type {string} name of the currently loaded media file */
  mediaName: '',
  /** @type {string|null} how the current media arrived: 'picker' | 'drop' | 'sample' */
  loadedVia: null,
};

const subtitles = new SubtitleController(els.video, {
  onChange: () => {
    renderSubtitleTrigger();
    overlay.sync();
  },
});

const overlay = new SubtitleOverlay({ stage: els.stage, video: els.video, bottomOffset: 96 });

// Owns the picture's rotation state and on-screen box. Display only: it never
// touches the media, the playhead or the play/pause state.
const rotation = new RotationController({
  video: els.video,
  stage: els.stage,
  bar: els.bar,
  onRotate: (angle) => {
    if (typeof applyRotation === 'function') applyRotation(angle);
    else {
      els.app.dataset.rotation = String(angle);
      els.bar.classList.toggle('is-sideways', isSideways(angle));
    }
  },
});

// Cue changes normally arrive through a `cuechange` event on the track, but the
// event also has to fire to us while seeking and pausing; a light timer keeps the
// overlay exact for a negligible cost (one string comparison).
window.setInterval(() => overlay.sync(), 150);
window.addEventListener('resize', () => overlay.syncScale());

const ai = new AiEnhanceController({
  onChange: (state) => renderAi(state),
});

const controls = new ControlsController({
  root: els.app,
  bar: els.bar,
  titlebar: els.titlebar,
  isPlaying: () => !els.video.paused && !els.video.ended && engine.hasMedia,
  isMenuOpen: () => menus.isOpen,
  isDragging: () => scrubState.dragging,
});

const menus = new MenuManager({
  layer: els.menuLayer,
  onOpenChange: (id) => {
    if (id === null) controls.scheduleHide();
    else controls.reveal();
  },
});

/* ==========================================================================
   Rendering
   ========================================================================== */

function renderPlayState() {
  const playing = !els.video.paused && !els.video.ended && engine.hasMedia;
  els.app.classList.toggle('is-playing', playing);
  els.app.classList.toggle('is-paused', !playing && engine.hasMedia);
  els.btnPlay.setAttribute('aria-label', playing ? '暂停 (Space)' : '播放 (Space)');
  els.cue.setAttribute('aria-label', playing ? '暂停' : '播放');
  els.cue.innerHTML = playing
    ? '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 5v14M16 5v14" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"/></svg>'
    : '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 5l11 7-11 7z"/></svg>';
  if (playing) controls.scheduleHide();
  else controls.forceShow();
}

function renderMediaState() {
  const has = engine.hasMedia;
  els.app.classList.toggle('is-empty', !has);
  els.mediaTitle.textContent = has ? ui.mediaName : 'Aether Player Agent';
  els.mediaTitle.title = has ? ui.mediaName : '';
  document.title = has ? `${ui.mediaName} — Aether Player Agent` : 'Aether Player Agent — P0 UI Demo';
  els.btnStop.disabled = !has;
  els.btnBack.disabled = !has;
  els.btnForward.disabled = !has;
  els.btnShot.disabled = !has;
  els.btnSubtitles.disabled = !has;
  els.btnAudio.disabled = !has;
  if (has) hideError();
}

function renderTime() {
  const cur = engine.currentTime;
  const dur = engine.duration;
  els.timeCur.textContent = fmtTime(cur);
  els.timeDur.textContent = dur > 0 ? fmtTime(dur) : '--:--';
  const pct = dur > 0 ? clamp((cur / dur) * 100, 0, 100) : 0;
  if (!scrubState.dragging) {
    els.scrubPlayed.style.width = `${pct}%`;
    els.scrub.setAttribute('aria-valuenow', String(Math.round(pct)));
  }
  els.scrub.setAttribute('aria-valuetext', `${fmtTime(cur)} / ${dur > 0 ? fmtTime(dur) : '--:--'}`);
  els.scrub.setAttribute('aria-valuemax', '100');
}

function renderBuffered() {
  const { buffered, duration } = els.video;
  let pct = 0;
  if (buffered && buffered.length && Number.isFinite(duration) && duration > 0) {
    pct = clamp((buffered.end(buffered.length - 1) / duration) * 100, 0, 100);
  }
  els.scrubBuffered.style.width = `${pct}%`;
}

function renderVolume() {
  els.volume.value = String(Math.round(els.video.volume * 100));
  els.volume.style.setProperty('--vol', `${Math.round(els.video.volume * 100)}%`);
  els.volume.setAttribute('aria-valuetext', `${Math.round(els.video.volume * 100)}%${els.video.muted ? '（已静音）' : ''}`);
  els.app.classList.toggle('is-muted', els.video.muted);
  const low = els.video.volume < 0.5;
  els.app.dataset.volume = els.video.muted ? 'muted' : low ? 'low' : 'high';
  els.btnMute.setAttribute('aria-pressed', String(els.video.muted));
  els.btnMute.setAttribute('aria-label', els.video.muted ? '取消静音 (M)' : '静音 (M)');
  els.btnMute.title = els.video.muted ? '取消静音 (M)' : '静音 (M)';
}

function renderRate() {
  els.rateLabel.textContent = `${ui.rate}×`;
  els.btnRate.setAttribute('aria-label', `播放倍速 ${ui.rate}×`);
}

function renderLoop() {
  els.btnLoop.setAttribute('aria-pressed', String(ui.loop));
  els.btnLoop.title = ui.loop ? '循环播放：已开启' : '循环播放：已关闭';
}

function renderSubtitleTrigger() {
  const st = subtitles.state();
  els.btnSubtitles.setAttribute('aria-pressed', String(st.loaded && st.enabled));
  els.btnSubtitles.title = st.loaded
    ? `字幕：${st.name}${st.enabled ? '' : '（已关闭）'}`
    : '字幕：未加载';
}

function renderAi(state) {
  els.app.dataset.ai = state;
  const on = state === 'on';
  els.btnAi.setAttribute('aria-pressed', String(on));
  els.btnAi.setAttribute('aria-busy', String(state === 'analysing'));
  els.aiLabel.textContent = AI_LABELS[state];
  els.btnAi.title = on
    ? 'AI 画面处理已开启（模拟状态 · 尚未连接真实模型）· 再次点击关闭'
    : '一键画面处理（模拟状态 · 尚未连接真实 AI 模型）';
  els.aiBadge.setAttribute('aria-hidden', String(!on));
  els.aiBadge.querySelector('.ai-badge__text').textContent =
    state === 'analysing' ? 'AI 模拟 · 正在分析画面…' : 'AI 模拟 · 尚未连接真实模型';
}

function renderCapabilities() {
  const caps = engine.capabilities();
  if (!caps.fullscreen) {
    els.btnFullscreen.setAttribute('aria-disabled', 'true');
    els.btnFullscreen.title = '全屏：当前环境不支持 Fullscreen API';
  }
}

function renderBuffering(show) {
  els.app.classList.toggle('is-buffering', show);
}

function showError(message) {
  els.errorMsg.textContent = message;
  els.errorBox.hidden = false;
}

function hideError() {
  els.errorBox.hidden = true;
}

/* ==========================================================================
   Loading
   ========================================================================== */

/** @param {File} file @param {'picker'|'drop'|'sample'} via */
async function loadMedia(file, via) {
  if (!MediaEngine.isProbablyMedia(file)) {
    showError(`“${file.name}” 不是可识别的媒体文件`);
    toast.show(`无法识别 “${file.name}”`, { tone: 'warn' });
    return false;
  }
  // Refuse containers the platform cannot demux BEFORE creating a blob URL. Without
  // this guard Chromium paints nothing at all, which reads to the user as "the
  // player has sound but no picture".
  const gate = classifyFile(file, (mime) => document.createElement('video').canPlayType(mime));
  if (gate.status === 'unsupported') {
    showError(`${file.name}：${gate.reason}。${SUPPORTED_FORMATS_HINT}`);
    toast.show(`无法播放 ${file.name}：${gate.container} 容器不受支持`, { tone: 'err', duration: 4200 });
    return false;
  }
  renderBuffering(true);
  hideError();
  const previous = engine.file ? { file: engine.file, name: ui.mediaName, via: ui.loadedVia } : null;
  try {
    await engine.load(file, { autoplay: true });
    ui.mediaName = file.name;
    ui.loadedVia = via;
    renderMediaState();
    renderTime();
    renderPlayState();
    // A new file starts upright, as required by the rotation spec.
    rotation.reset();
    const v = els.video;
    const info = v.videoWidth ? `${v.videoWidth}×${v.videoHeight} · ${fmtTime(engine.duration)}` : `仅音频 · ${fmtTime(engine.duration)}`;
    toast.show(`已打开 ${file.name} · ${info}`, { tone: 'ok' });
    if (!v.videoWidth) {
      toast.show('该文件不含视频画面（仅音频），控制栏中的画面相关按钮将不可用', { tone: 'warn', duration: 4200 });
    }
    if (els.video.paused) {
      toast.show('浏览器阻止了自动播放，请按 Space 或点击播放', { tone: 'warn' });
    }
    await autoAttachSubtitles(file);
    return true;
  } catch (err) {
    const detail = err && typeof err === 'object' && 'code' in err ? `（错误码 ${/** @type {any} */ (err).code}）` : '';
    showError(`无法播放 ${file.name}${detail}：${/** @type {Error} */ (err).message || '未知错误'}`);
    toast.show(`“${file.name}” 无法解码`, { tone: 'err' });
    engine.release();
    subtitles.clear();
    // Keep the previous media loadable: a failed open must not strand the UI in
    // a "hasMedia" state whose element has no source.
    if (previous?.file) {
      try {
        await engine.load(previous.file, { autoplay: false });
        ui.mediaName = previous.name;
        ui.loadedVia = previous.via;
        renderMediaState();
        renderPlayState();
        controls.forceShow();
      } catch {
        ui.mediaName = '';
        renderMediaState();
      }
    } else {
      ui.mediaName = '';
      renderMediaState();
      renderPlayState();
    }
    return false;
  } finally {
    renderBuffering(false);
  }
}

/**
 * Attempt same-basename subtitle auto-attach for the bundled fixtures. Real
 * user files live outside the served origin, so this quietly does nothing there
 * and the menu keeps its explicit "load subtitles" path.
 *
 * @param {File} file
 */
async function autoAttachSubtitles(file) {
  subtitles.clear();
  if (ui.loadedVia !== 'sample') return;
  const found = await SubtitleController.detectSidecar(file);
  if (!found) return;
  if (found.ext === 'srt') {
    const { vtt, cues } = SubtitleController.toVtt(found.text);
    subtitles.attach(vtt, { name: found.name, kind: 'sidecar', cues });
  } else {
    const cues = (found.text.match(/-->/g) || []).length;
    subtitles.attach(found.text, { name: found.name, kind: 'sidecar', cues });
  }
  toast.show(`已自动加载同名字幕 ${found.name}`, { tone: 'ok' });
}

/* ==========================================================================
   Progress bar interaction
   ========================================================================== */

const scrubState = { dragging: false, wasPlaying: false, pointerId: -1 };

function eventToRatio(/** @type {PointerEvent} */ event) {
  const rect = els.scrub.getBoundingClientRect();
  const x = clamp(event.clientX - rect.left, 0, rect.width);
  return rect.width > 0 ? x / rect.width : 0;
}

function ratioToTime(/** @type {number} */ ratio) {
  const dur = engine.duration;
  return dur > 0 ? ratio * dur : 0;
}

els.scrub.addEventListener('pointerdown', (event) => {
  if (!engine.hasMedia) return;
  event.preventDefault();
  scrubState.dragging = true;
  scrubState.pointerId = event.pointerId;
  scrubState.wasPlaying = !els.video.paused;
  els.scrub.classList.add('is-dragging');
  els.scrub.setPointerCapture(event.pointerId);
  const ratio = eventToRatio(event);
  els.scrubPlayed.style.width = `${ratio * 100}%`;
  els.video.pause();
  els.video.currentTime = ratioToTime(ratio);
  renderTime();
});

els.scrub.addEventListener('pointermove', (event) => {
  if (!engine.hasMedia) return;
  const ratio = eventToRatio(event);
  els.scrubTip.textContent = fmtTime(ratioToTime(ratio));
  els.scrubTip.style.left = `${ratio * 100}%`;
  if (!scrubState.dragging) return;
  els.scrubPlayed.style.width = `${ratio * 100}%`;
  els.scrub.setAttribute('aria-valuenow', String(Math.round(ratio * 100)));
  els.timeCur.textContent = fmtTime(ratioToTime(ratio));
  els.video.currentTime = ratioToTime(ratio);
});

function endScrub(/** @type {PointerEvent} */ event) {
  if (!scrubState.dragging) return;
  const ratio = eventToRatio(event);
  els.video.currentTime = ratioToTime(ratio);
  scrubState.dragging = false;
  els.scrub.classList.remove('is-dragging');
  try {
    els.scrub.releasePointerCapture(scrubState.pointerId);
  } catch {
    /* pointer already released */
  }
  renderTime();
  if (scrubState.wasPlaying) engine.play({ quiet: true });
  renderPlayState();
}
els.scrub.addEventListener('pointerup', endScrub);
els.scrub.addEventListener('pointercancel', endScrub);

// Keyboard access for the progress bar.
els.scrub.addEventListener('keydown', (event) => {
  if (!engine.hasMedia) return;
  if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
    event.preventDefault();
    event.stopPropagation();
    const delta = event.key === 'ArrowLeft' ? -SEEK_STEP_SECONDS : SEEK_STEP_SECONDS;
    engine.seek(seekTarget(engine.currentTime, delta, engine.duration));
    renderTime();
  } else if (event.key === 'Home') {
    event.preventDefault();
    engine.seek(0);
    renderTime();
  } else if (event.key === 'End') {
    event.preventDefault();
    engine.seek(engine.duration);
    renderTime();
  }
});

/* ==========================================================================
   Buttons
   ========================================================================== */

function seekBy(/** @type {number} */ delta) {
  if (!engine.hasMedia) return;
  engine.seek(seekTarget(engine.currentTime, delta, engine.duration));
  renderTime();
}

els.btnPlay.addEventListener('click', () => {
  if (!engine.hasMedia) return;
  engine.togglePlay();
});

els.cue.addEventListener('click', () => {
  if (!engine.hasMedia) return;
  engine.togglePlay();
});

els.btnBack.addEventListener('click', () => seekBy(-SEEK_STEP_SECONDS));
els.btnForward.addEventListener('click', () => seekBy(SEEK_STEP_SECONDS));

els.btnStop.addEventListener('click', () => {
  if (!engine.hasMedia) return;
  engine.stop();
  renderTime();
  renderPlayState();
  toast.show('已停止并回到起点');
});

els.btnMute.addEventListener('click', toggleMute);

function toggleMute() {
  if (!engine.hasMedia) return;
  engine.setMuted(!els.video.muted);
  if (!els.video.muted && els.video.volume === 0) {
    engine.setVolume(ui.lastVolume || 0.8);
  }
  renderVolume();
}

els.volume.addEventListener('input', () => {
  const value = Number(els.volume.value) / 100;
  if (els.video.muted && value > 0) engine.setMuted(false);
  engine.setVolume(value);
  if (value > 0) ui.lastVolume = value;
  renderVolume();
});

els.btnRate.addEventListener('click', () => {
  if (menus.isOpen && menus.activeId === 'rate') return menus.close();
  buildRateMenu();
  menus.open('rate', $('#menu-rate'), els.btnRate);
});

els.btnSubtitles.addEventListener('click', () => {
  if (menus.isOpen && menus.activeId === 'subtitles') return menus.close();
  buildSubtitleMenu();
  menus.open('subtitles', $('#menu-subtitles'), els.btnSubtitles);
});

els.btnAudio.addEventListener('click', () => {
  if (!engine.hasMedia) return;
  if (menus.isOpen && menus.activeId === 'audiotrack') return menus.close();
  buildAudioMenu();
  menus.open('audiotrack', $('#menu-audiotrack'), els.btnAudio);
});

els.btnMore.addEventListener('click', () => {
  if (menus.isOpen && menus.activeId === 'more') return menus.close();
  buildMoreMenu();
  menus.open('more', $('#menu-more'), els.btnMore);
});

els.btnShot.addEventListener('click', captureFrame);

els.btnLoop.addEventListener('click', () => {
  ui.loop = !ui.loop;
  engine.setLoop(ui.loop);
  renderLoop();
  toast.show(ui.loop ? '循环播放已开启' : '循环播放已关闭', { tone: ui.loop ? 'ok' : 'info' });
});

els.btnFullscreen.addEventListener('click', toggleFullscreen);

// ---- Picture rotation (P0-UI-002) ----------------------------------------
// Display only: the media file, the playhead and the playback state are untouched.
els.btnRotateCcw.addEventListener('click', () => {
  if (!engine.hasMedia) return;
  applyRotation(rotation.rotateCounterClockwise());
});
els.btnRotateCw.addEventListener('click', () => {
  if (!engine.hasMedia) return;
  applyRotation(rotation.rotateClockwise());
});

/**
 * Reflect a rotation change in the UI. All visual state derives from
 * `rotation.current`, so repeated clicks cannot accumulate transform error.
 * @param {0|90|180|270} angle
 */
let lastAnnouncedRotation = 0;
function applyRotation(angle) {
  const sideways = isSideways(angle);
  // Match the bar glyphs to the picture; labels and hit-boxes stay upright.
  els.bar.classList.toggle('is-sideways', sideways);
  els.btnRotateCw.title = `顺时针旋转 90° · 当前 ${angle}°`;
  els.btnRotateCcw.title = `逆时针旋转 90° · 当前 ${angle}°`;
  els.btnRotateCw.setAttribute('aria-label', `顺时针旋转 90°（当前 ${angle}°）`);
  els.btnRotateCcw.setAttribute('aria-label', `逆时针旋转 90°（当前 ${angle}°）`);
  if (angle !== lastAnnouncedRotation) {
    lastAnnouncedRotation = angle;
    toast.show(`画面旋转 ${angle}°`, { duration: 1400 });
  }
}

els.btnAi.addEventListener('click', () => {
  const state = ai.toggle();
  if (state === 'on') toast.show('AI 画面处理已开启（模拟状态 · 尚未连接真实模型）', { tone: 'ok' });
  if (state === 'off') toast.show('AI 画面处理已关闭');
});

els.btnErrorDismiss.addEventListener('click', hideError);

// Traffic lights: decorative in the browser demo (D8 in the change design doc).
for (const dot of document.querySelectorAll('[data-traffic]')) {
  dot.addEventListener('click', () => {
    const kind = /** @type {HTMLElement} */ (dot).dataset.traffic;
    if (kind === 'fullscreen-instead') {
      toggleFullscreen();
      return;
    }
    toast.show(
      kind === 'close'
        ? '浏览器 Demo：关闭按钮为视觉参考，不会关闭浏览器标签页'
        : '浏览器 Demo：最小化按钮为视觉参考，不控制真实窗口',
    );
  });
}

/* ==========================================================================
   File opening
   ========================================================================== */

function openPicker() {
  els.fileMedia.value = '';
  els.fileMedia.click();
}

els.btnOpenTop.addEventListener('click', openPicker);
els.btnOpenEmpty.addEventListener('click', openPicker);
els.fileMedia.addEventListener('change', async () => {
  const files = [...(els.fileMedia.files || [])];
  if (files.length === 0) return;
  const media = files.find((f) => MediaEngine.isProbablyMedia(f));
  const subs = files.filter((f) => /\.(vtt|srt)$/i.test(f.name));
  if (!media) {
    toast.show('所选文件中没有可识别的媒体文件', { tone: 'warn' });
    return;
  }
  await loadMedia(media, 'picker');
  if (subs.length) await attachSubtitleFiles(subs);
});

els.btnSample.addEventListener('click', async () => {
  // Synthetic watermark-labelled fixture served by the demo server. It is not
  // real footage and every screenshot of it carries that label.
  const url = new URL('test-media/aether-test-720p.mp4', document.baseURI);
  try {
    const res = await fetch(url);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const blob = await res.blob();
    const file = new File([blob], 'aether-test-720p.mp4', { type: 'video/mp4' });
    ui.loadedVia = 'sample';
    const ok = await loadMedia(file, 'sample');
    if (!ok) toast.show('测试素材无法播放：请确认 Chrome 支持 H.264 解码', { tone: 'err' });
    return ok;
  } catch (err) {
    toast.show(`测试素材加载失败：${/** @type {Error} */ (err).message}`, { tone: 'err' });
    return false;
  }
});

/** @param {File[]} files */
async function attachSubtitleFiles(files) {
  const usable = files.filter((f) => /\.(vtt|srt)$/i.test(f.name));
  if (usable.length === 0) {
    toast.show('没有可用的字幕文件（仅支持 .vtt / .srt）', { tone: 'warn' });
    return;
  }
  const file = usable[0];
  try {
    const st = await subtitles.loadFile(file);
    toast.show(`已加载字幕 ${st.name} · ${st.cues} 条`, { tone: 'ok' });
    if (usable.length > 1) toast.show('一次仅加载一条字幕，已使用第一个文件');
  } catch (err) {
    toast.show(/** @type {Error} */ (err).message, { tone: 'err' });
  }
}

els.fileSubtitle.addEventListener('change', async () => {
  const files = [...(els.fileSubtitle.files || [])];
  els.fileSubtitle.value = '';
  await attachSubtitleFiles(files);
});

/* ==========================================================================
   Drag & drop
   ========================================================================== */

let dragDepth = 0;

function hasFiles(/** @type {DragEvent} */ event) {
  const types = event.dataTransfer?.types;
  return Boolean(types && Array.from(types).includes('Files'));
}

window.addEventListener('dragenter', (event) => {
  if (!hasFiles(event)) return;
  event.preventDefault();
  dragDepth += 1;
  els.app.classList.add('is-dragover');
  controls.reveal();
});

window.addEventListener('dragover', (event) => {
  if (!hasFiles(event)) return;
  event.preventDefault();
  if (event.dataTransfer) event.dataTransfer.dropEffect = 'copy';
});

window.addEventListener('dragleave', (event) => {
  if (!hasFiles(event)) return;
  dragDepth = Math.max(0, dragDepth - 1);
  if (dragDepth === 0) els.app.classList.remove('is-dragover');
});

window.addEventListener('drop', async (event) => {
  if (!hasFiles(event)) return;
  event.preventDefault();
  dragDepth = 0;
  els.app.classList.remove('is-dragover');
  const files = [...(event.dataTransfer?.files || [])];
  if (files.length === 0) return;
  const subs = files.filter((f) => /\.(vtt|srt)$/i.test(f.name));
  const target = files.find((f) => MediaEngine.isProbablyMedia(f));
  if (!target) {
    if (subs.length && engine.hasMedia) {
      await attachSubtitleFiles(subs);
      return;
    }
    toast.show('拖入的文件不是可识别的媒体文件', { tone: 'warn' });
    return;
  }
  const ok = await loadMedia(target, 'drop');
  if (ok && subs.length) await attachSubtitleFiles(subs);
});

/* ==========================================================================
   Fullscreen
   ========================================================================== */

async function toggleFullscreen() {
  try {
    if (document.fullscreenElement) {
      await document.exitFullscreen();
    } else if (document.fullscreenEnabled) {
      await els.app.requestFullscreen();
    } else {
      toast.show('当前环境不支持全屏 API', { tone: 'warn' });
    }
  } catch (err) {
    toast.show(`全屏切换失败：${/** @type {Error} */ (err).message}`, { tone: 'err' });
  }
}

document.addEventListener('fullscreenchange', () => {
  const fs = Boolean(document.fullscreenElement);
  els.app.classList.toggle('is-fullscreen', fs);
  els.btnFullscreen.setAttribute('aria-pressed', String(fs));
  els.btnFullscreen.title = fs ? '退出全屏 (F / ESC)' : '全屏 (F)';
  controls.reveal();
});

els.stage.addEventListener('dblclick', (event) => {
  const target = /** @type {HTMLElement} */ (event.target);
  if (target.closest('.errorbox') || target.closest('.dropzone')) return;
  toggleFullscreen();
});

/* ==========================================================================
   Screenshot
   ========================================================================== */

async function captureFrame() {
  if (!engine.hasMedia || ui.shotBusy) return;
  ui.shotBusy = true;
  const previousLabel = els.btnShot.title;
  try {
    const w = els.video.videoWidth;
    const h = els.video.videoHeight;
    if (!w || !h) throw new Error('当前帧尚未解码，请稍候再试');
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('无法创建画布上下文');
    ctx.drawImage(els.video, 0, 0, w, h);
    const blob = await new Promise((resolve, reject) => {
      try {
        canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('导出 PNG 失败'))), 'image/png');
      } catch (err) {
        reject(err);
      }
    });
    const { stem } = splitFileName(ui.mediaName || 'aether-frame');
    const filename = `${stem}-${fmtTimecodeShort(engine.currentTime)}.png`;
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.rel = 'noopener';
    document.body.append(a);
    a.click();
    a.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 10_000);
    els.btnShot.title = `已保存 ${filename}`;
    window.setTimeout(() => (els.btnShot.title = previousLabel), 2200);
    toast.show(`已保存截图 ${filename}（${w}×${h}）`, { tone: 'ok' });
    window.__aetherLastShot = { filename, width: w, height: h, at: engine.currentTime };
  } catch (err) {
    const message = /** @type {Error} */ (err).message;
    if (/** @type {Error} */ (err).name === 'SecurityError') {
      toast.show('截图失败：视频帧跨越来源限制（跨域媒体无法导出）', { tone: 'err' });
    } else {
      toast.show(`截图失败：${message}`, { tone: 'err' });
    }
  } finally {
    ui.shotBusy = false;
  }
}

/* ==========================================================================
   Menus
   ========================================================================== */

function clearMenu(/** @type {HTMLElement} */ menu) {
  menu.replaceChildren();
}

/**
 * @param {HTMLElement} menu
 * @param {{ label: string, checked?: boolean, meta?: string, accent?: boolean, onClick?: () => void, disabled?: boolean }[]} items
 */
function fillMenu(menu, items) {
  for (const item of items) {
    const btn = h('button', {
      class: `menu__item${item.accent ? ' menu__item--accent' : ''}`,
      type: 'button',
      role: 'menuitem',
      'aria-checked': item.checked ? 'true' : undefined,
      'data-checked': item.checked ? 'true' : undefined,
      disabled: item.disabled ? true : undefined,
    });
    const check = h('span', { class: 'menu__check' });
    check.append(checkIcon());
    btn.append(check);
    const grow = h('span', { class: 'menu__grow' }, [item.label]);
    btn.append(grow);
    if (item.meta) btn.append(h('span', { class: 'menu__meta' }, [item.meta]));
    if (item.onClick && !item.disabled) {
      btn.addEventListener('click', () => {
        menus.close();
        item.onClick?.();
      });
    }
    menu.append(btn);
  }
}

function buildRateMenu() {
  const menu = /** @type {HTMLElement} */ ($('#menu-rate'));
  clearMenu(menu);
  menu.append(h('div', { class: 'menu__head' }, ['播放倍速']));
  fillMenu(
    menu,
    RATES.map((rate) => ({
      label: rate === 1 ? '正常速度' : `${rate}×`,
      meta: `${rate}×`,
      checked: ui.rate === rate,
      onClick: () => {
        ui.rate = rate;
        engine.setRate(rate);
        renderRate();
        toast.show(`播放倍速 ${rate}×`);
      },
    })),
  );
  menu.append(
    h('div', { class: 'menu__note' }, [
      '倍速通过播放内核原生 playbackRate 实现；音频变调为浏览器默认行为。',
    ]),
  );
}

function buildSubtitleMenu() {
  const menu = /** @type {HTMLElement} */ ($('#menu-subtitles'));
  clearMenu(menu);
  const st = subtitles.state();
  const head = h('div', { class: 'menu__head-row' });
  head.append(h('span', { class: 'menu__head' }, ['字幕']));
  head.append(
    h('span', { class: `menu__badge ${st.loaded ? 'menu__badge--ok' : 'menu__badge--warn'}` }, [
      st.loaded ? '已加载' : '未加载',
    ]),
  );
  menu.append(head);

  if (st.loaded) {
    fillMenu(menu, [
      {
        label: st.name,
        meta: `${st.cues} 条`,
        checked: st.enabled,
        onClick: () => {
          subtitles.setEnabled(!st.enabled);
        },
      },
      {
        label: '关闭字幕',
        checked: !st.enabled,
        onClick: () => subtitles.setEnabled(false),
      },
    ]);
    menu.append(h('div', { class: 'menu__sep' }));
  } else {
    const none = h('button', { class: 'menu__item', type: 'button', role: 'menuitem', 'aria-disabled': 'true', disabled: true }, [
      h('span', { class: 'menu__check' }),
      h('span', { class: 'menu__grow' }, ['尚未加载字幕文件']),
    ]);
    menu.append(none);
  }

  menu.append(
    h('button', {
      class: 'menu__item menu__item--accent',
      type: 'button',
      role: 'menuitem',
      id: 'menu-load-subtitle',
    }),
  );
  const loadBtn = /** @type {HTMLElement} */ (menu.querySelector('#menu-load-subtitle'));
  loadBtn.append(h('span', { class: 'menu__check' }), h('span', { class: 'menu__grow' }, ['加载字幕文件…（.vtt / .srt）']));
  loadBtn.addEventListener('click', () => {
    menus.close();
    els.fileSubtitle.value = '';
    els.fileSubtitle.click();
  });

  if (st.loaded) {
    const remove = h('button', { class: 'menu__item menu__item--danger', type: 'button', role: 'menuitem' });
    remove.append(h('span', { class: 'menu__check' }), h('span', { class: 'menu__grow' }, ['移除字幕']));
    remove.addEventListener('click', () => {
      menus.close();
      subtitles.clear();
      toast.show('已移除字幕');
    });
    menu.append(remove);
  }

  menu.append(
    h('div', { class: 'menu__note' }, [
      '浏览器限制：MKV/MP4 内嵌字幕流无法读取，仅支持外挂 ',
      h('strong', {}, ['.vtt / .srt']),
      '（SRT 会自动转换为 WebVTT）。完整内嵌字幕支持将在原生内核版本提供。',
    ]),
  );
}

function buildAudioMenu() {
  const menu = /** @type {HTMLElement} */ ($('#menu-audiotrack'));
  clearMenu(menu);
  const tracks = engine.audioTracks();
  const head = h('div', { class: 'menu__head-row' });
  head.append(h('span', { class: 'menu__head' }, ['音轨']));
  head.append(
    h('span', { class: `menu__badge ${tracks.length > 0 ? 'menu__badge--ok' : 'menu__badge--warn'}` }, [
      `${tracks.length} 条可用`,
    ]),
  );
  menu.append(head);

  if (tracks.length === 0) {
    const none = h('button', { class: 'menu__item', type: 'button', role: 'menuitem', 'aria-disabled': 'true', disabled: true });
    none.append(h('span', { class: 'menu__check' }), h('span', { class: 'menu__grow' }, ['浏览器未暴露音轨信息（检测到 0 条）']));
    menu.append(none);
  } else {
    fillMenu(
      menu,
      tracks.items.map((track, index) => ({
        label: track.label,
        meta: track.language ? track.language.toUpperCase() : '',
        checked: track.enabled,
        onClick: () => {
          engine.setAudioTrack(index);
          toast.show(`已切换到音轨 ${track.label}`, { tone: 'ok' });
        },
      })),
    );
  }

  menu.append(
    h('div', { class: 'menu__note' }, [
      '浏览器限制：现行 Chromium 未实现 ',
      h('strong', {}, ['HTMLMediaElement.audioTracks']),
      '，无法枚举或切换多音轨。切换能力将在 ',
      h('strong', {}, ['libmpv 原生内核']),
      ' 版本提供；Safari/Firefox 若暴露该接口，本菜单会直接列出真实音轨。',
    ]),
  );
}

function buildMoreMenu() {
  const menu = /** @type {HTMLElement} */ ($('#menu-more'));
  clearMenu(menu);
  menu.append(h('div', { class: 'menu__head' }, ['更多操作']));

  fillMenu(menu, [
    {
      label: '打开文件…',
      meta: 'Ctrl+O',
      accent: true,
      onClick: () => openPicker(),
    },
    {
      label: ai.isOn ? '关闭 AI 画面处理' : '开启 AI 画面处理（模拟）',
      accent: true,
      meta: ai.isOn ? '已开启' : '模拟',
      onClick: () => {
        ai.toggle();
        toast.show(ai.isOn ? 'AI 画面处理已开启（模拟状态）' : 'AI 画面处理已关闭');
      },
    },
  ]);
  menu.append(h('div', { class: 'menu__sep' }));

  const caps = engine.capabilities();
  fillMenu(menu, [
    {
      label: '全屏',
      meta: 'F',
      disabled: !caps.fullscreen,
      onClick: () => toggleFullscreen(),
    },
    {
      label: '截图当前帧',
      meta: 'S',
      disabled: !engine.hasMedia,
      onClick: () => captureFrame(),
    },
    {
      label: '循环播放',
      checked: ui.loop,
      disabled: !engine.hasMedia,
      onClick: () => els.btnLoop.click(),
    },
  ]);

  menu.append(h('div', { class: 'menu__sep' }));
  menu.append(h('div', { class: 'menu__head' }, ['键盘快捷键']));
  for (const [key, label] of SHORTCUT_HELP) {
    const row = h('div', { class: 'menu__item', role: 'menuitem', 'aria-disabled': 'true' });
    row.append(h('span', { class: 'menu__key' }, [key]));
    row.append(h('span', { class: 'menu__grow' }, [label]));
    menu.append(row);
  }

  menu.append(
    h('div', { class: 'menu__note' }, [
      'Aether Player Agent · P0 UI Demo · 浏览器版。AI 画面处理为模拟状态，尚未连接真实模型；媒体文件仅在本机读取，不会上传。',
    ]),
  );
}

/* ==========================================================================
   Keyboard
   ========================================================================== */

function handleShortcut(action) {
  switch (action) {
    case 'open':
      openPicker();
      break;
    case 'playPause':
      if (engine.hasMedia) engine.togglePlay();
      else openPicker();
      break;
    case 'seekBack':
      seekBy(-SEEK_STEP_SECONDS);
      break;
    case 'seekForward':
      seekBy(SEEK_STEP_SECONDS);
      break;
    case 'volUp': {
      const next = stepVolume(els.video.muted ? 0 : els.video.volume, 1);
      if (els.video.muted) engine.setMuted(false);
      engine.setVolume(next);
      ui.lastVolume = next || ui.lastVolume;
      renderVolume();
      toast.show(`音量 ${Math.round(next * 100)}%`);
      break;
    }
    case 'volDown': {
      const next = stepVolume(els.video.muted ? 0 : els.video.volume, -1);
      engine.setVolume(next);
      renderVolume();
      toast.show(`音量 ${Math.round(next * 100)}%`);
      break;
    }
    case 'mute':
      toggleMute();
      break;
    case 'fullscreen':
      toggleFullscreen();
      break;
    case 'escape':
      if (document.fullscreenElement) {
        document.exitFullscreen().catch(() => {});
      }
      break;
    case 'screenshot':
      captureFrame();
      break;
    case 'loop':
      if (engine.hasMedia) els.btnLoop.click();
      break;
    case 'cycleSubtitles':
      if (subtitles.isLoaded) {
        subtitles.toggle();
        toast.show(subtitles.isEnabled ? '字幕已开启' : '字幕已关闭');
      } else {
        toast.show('尚未加载字幕，可从控制栏「字幕」菜单加载');
      }
      break;
    default:
      break;
  }
}

document.addEventListener('keydown', (event) => {
  if (event.defaultPrevented) return;
  if (event.isComposing) return;
  const target = /** @type {HTMLElement} */ (event.target);
  // Unmodified playback keys are scoped to media that is actually loaded;
  // otherwise ArrowUp/Down would scroll-capture an empty window.
  if (!engine.hasMedia && !(event.ctrlKey || event.metaKey) && event.key !== 'Escape') {
    if (!menus.isOpen) return;
  }
  const action = resolveShortcut(event, {
    tagName: target?.tagName || 'BODY',
    isContentEditable: Boolean(target?.isContentEditable),
    menuOpen: menus.isOpen,
    hasMedia: engine.hasMedia,
  });
  if (!action) return;
  // Space on a focused button should still activate the button natively.
  if (action === 'playPause' && target?.tagName === 'BUTTON') return;
  event.preventDefault();
  handleShortcut(action);
});

/* ==========================================================================
   Engine events
   ========================================================================== */

engine.on('timeupdate', () => {
  renderTime();
  if (subtitles.isLoaded) renderSubtitleTrigger();
});
engine.on('durationchange', () => renderTime());
engine.on('loadedmetadata', () => {
  renderTime();
  renderCapabilities();
});
engine.on('progress', () => renderBuffered());
engine.on('play', () => {
  renderPlayState();
  controls.scheduleHide();
});
engine.on('pause', () => renderPlayState());
engine.on('playing', () => {
  renderBuffering(false);
  renderPlayState();
});
engine.on('waiting', () => renderBuffering(true));
engine.on('canplay', () => renderBuffering(false));
engine.on('ended', () => {
  renderPlayState();
  if (!ui.loop) controls.forceShow();
});
engine.on('ratechange', () => {
  ui.rate = els.video.playbackRate;
  renderRate();
});
engine.on('volumechange', () => renderVolume());
engine.on('error', (info) => {
  if (!engine.hasMedia) return;
  showError(`播放错误：${info?.message ?? '未知错误'}`);
  renderBuffering(false);
});

/* ==========================================================================
   Boot
   ========================================================================== */

renderMediaState();
renderTime();
renderPlayState();
renderRate();
renderLoop();
renderVolume();
renderCapabilities();
renderAi('off');

// Small dev/test hook: read-only snapshot of state for automated verification.
window.__aether = {
  get state() {
    return {
      hasMedia: engine.hasMedia,
      mediaName: ui.mediaName,
      loadedVia: ui.loadedVia,
      paused: els.video.paused,
      currentTime: els.video.currentTime,
      duration: engine.duration,
      muted: els.video.muted,
      volume: els.video.volume,
      rate: els.video.playbackRate,
      loop: els.video.loop,
      ai: ai.state,
      subtitles: subtitles.state(),
      controlsHidden: els.app.classList.contains('controls-hidden'),
      fullscreen: Boolean(document.fullscreenElement),
      cueOverlay: (() => {
        const node = document.querySelector('.cue-overlay');
        if (!node) return null;
        const rect = node.getBoundingClientRect();
        return { hidden: node.hidden, text: node.textContent, bottom: Math.round(rect.bottom), top: Math.round(rect.top) };
      })(),
      rotation: rotation.current,
      picture: (() => {
        // Report the layout the controller applied. The on-screen picture IS the
        // element box after rotation, so the applied geometry is authoritative.
        const layout = rotation.lastLayout;
        if (!layout) return null;
        const hostEl = els.video.parentElement || els.stage;
        const hostRect = hostEl.getBoundingClientRect();
        const derived = rotation.describeLayout(hostRect);
        const barRect = els.bar.getBoundingClientRect();
        return {
          angle: rotation.current,
          transform: getComputedStyle(els.video).transform,
          source: layout.source,
          rotated: layout.rotated,
          display: layout.display,
          scale: layout.scale,
          element: layout.element,
          cssWidth: Math.round(parseFloat(els.video.style.width) || 0),
          cssHeight: Math.round(parseFloat(els.video.style.height) || 0),
          host: { x: Math.round(hostRect.x), y: Math.round(hostRect.y), w: Math.round(hostRect.width), h: Math.round(hostRect.height) },
          barTop: Math.round(barRect.top),
          controlBar: { x: Math.round(barRect.x), y: Math.round(barRect.y), w: Math.round(barRect.width), h: Math.round(barRect.height) },
          ...derived,
        };
      })(),
      capabilities: engine.capabilities(),
    };
  },
};

// Keep the subtitle overlay clear of the control bar: lift cues by the bar's
// measured height so they never hide behind it at any window size.
function syncCueBottom() {
  const bar = els.bar.getBoundingClientRect();
  const stage = els.stage.getBoundingClientRect();
  // The overlay is positioned against the stage, whose bottom edge is the window
  // bottom; the bar appears to reach lower because of its own bottom padding.
  // The bar's height does not change while it hides (only opacity and a small
  // translateY), so this measurement stays stable during menus and auto-hide.
  const gap = stage.bottom - bar.top + 14;
  // Only write when the value actually changes: the ResizeObserver below must not
  // be re-triggered by the style write itself.
  const next = `${Math.round(Math.max(28, gap))}px`;
  if (overlay.container.style.getPropertyValue('--cue-bottom') !== next) {
    overlay.container.style.setProperty('--cue-bottom', next);
  }
}
syncCueBottom();
window.addEventListener('resize', syncCueBottom);
if (typeof ResizeObserver === 'function') {
  new ResizeObserver(() => syncCueBottom()).observe(els.bar);
}
document.addEventListener('fullscreenchange', syncCueBottom);
// ---------------------------------------------------------------------------
// Native host mode (P1-2G Phase 1)
//
// Only active when the page runs inside AetherPlayer.Host (chrome.webview present).
// In a plain browser this block does nothing, so P0 behaviour is unchanged.
// libmpv owns the video surface in native mode, so the page's MediaEngine stays idle
// and the "open" buttons are routed to the host's native file dialog instead.
// ---------------------------------------------------------------------------
if (globalThis.chrome?.webview) {
  const nativeMode = new NativeMode({
    toast: { push: (message, kind) => toast.show(message, { tone: kind === 'warn' ? 'warn' : 'info' }) },
    showError,
    hideError,
    onStatus: (status) => {
      // Hide the empty-state panel as soon as the engine has a file in hand: leaving it
      // up would draw the "drag a file here" prompt over the live video.
      const state = String(status?.state ?? '').toLowerCase();
      const hasMedia = status?.sawFileLoaded === true
        || status?.sawFirstFrame === true
        || ['loaded', 'firstframe', 'playing', 'paused', 'ended'].includes(state);
      document.getElementById('app')?.classList.toggle('is-empty', !hasMedia);
    },
  });
  nativeMode.activate([els.btnOpenTop, els.btnOpenEmpty]);
}