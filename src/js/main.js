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
import { canActOnMedia } from './utils/media-guard.js';
import { fmtTime, fmtTimecodeShort, seekTarget, clamp, splitFileName } from './utils/time.js';
import { resolveShortcut, stepVolume, SEEK_STEP_SECONDS, VOLUME_STEP, SHORTCUT_HELP } from './shortcuts.js';
import { RotationController, isSideways, normalizeRotation } from './rotation.js';
import { classifyFile, SUPPORTED_FORMATS_HINT } from './utils/mime-hints.js';
import { NativeMode, statusHasMedia } from './native-mode.js';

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

/**
 * The single writer for the "is there media?" presentation.
 *
 * Two playback paths exist: the browser <video> element (P0) and the native host, where
 * libmpv paints its own surface and the page's MediaEngine stays empty forever. Both must
 * drive the same UI state, so the class is toggled in exactly one place -- otherwise the
 * native path sets it and a P0 re-render reads `engine.hasMedia === false` and undoes it.
 *
 * @param {boolean} has
 */
function setHasMedia(has) {
  els.app.classList.toggle('is-empty', !has);
}

function renderMediaState() {
  const has = engine.hasMedia;
  setHasMedia(has);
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
  // Native mode has no <video> volume to read: libmpv owns the audio, and its 0..100
  // value arrives in the status payload.
  const native = isNative();
  const status = native ? (nativeControl.lastStatus ?? {}) : null;
  const volume0to1 = native
    ? (Number.isFinite(status.volume) ? status.volume / 100 : 1)
    : els.video.volume;
  const muted = native ? status.mute === true : els.video.muted;

  els.volume.value = String(Math.round(volume0to1 * 100));
  els.volume.style.setProperty('--vol', `${Math.round(volume0to1 * 100)}%`);
  els.volume.setAttribute('aria-valuetext', `${Math.round(volume0to1 * 100)}%${muted ? '（已静音）' : ''}`);
  els.app.classList.toggle('is-muted', muted);
  const low = volume0to1 < 0.5;
  els.app.dataset.volume = muted ? 'muted' : low ? 'low' : 'high';
  els.btnMute.setAttribute('aria-pressed', String(muted));
  els.btnMute.setAttribute('aria-label', muted ? '取消静音 (M)' : '静音 (M)');
  els.btnMute.title = els.video.muted ? '取消静音 (M)' : '静音 (M)';
}

function renderRate() {
  // The label must show the engine's real speed, not the menu selection: a rejected rate
  // (or a speed mpv clamped) would otherwise be advertised as active.
  const native = isNative();
  const status = native ? (nativeControl.lastStatus ?? {}) : null;
  const rate = native && Number.isFinite(status.speed) ? status.speed : ui.rate;
  els.rateLabel.textContent = `${rate}×`;
  els.btnRate.setAttribute('aria-label', `播放倍速 ${rate}×`);
}

function renderLoop() {
  // Same rule as renderRate: read the engine, not the cached toggle.
  const native = isNative();
  const status = native ? (nativeControl.lastStatus ?? {}) : null;
  const looping = native ? status.loopFile === true : ui.loop;
  els.btnLoop.setAttribute('aria-pressed', String(looping));
  els.btnLoop.title = looping ? '循环播放：已开启' : '循环播放：已关闭';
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
  if (isNative()) {
    event.preventDefault();
    scrubState.dragging = true;
    scrubState.pointerId = event.pointerId;
    scrubState.wasPlaying =
      String(nativeControl.lastStatus?.state ?? '').toLowerCase() === 'playing';
    els.scrub.classList.add('is-dragging');
    els.scrub.setPointerCapture(event.pointerId);
    const nativeRatio = eventToRatio(event);
    els.scrubPlayed.style.width = `${nativeRatio * 100}%`;
    return;
  }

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
  if (!isNative() && !engine.hasMedia) return;
  const ratio = eventToRatio(event);
  els.scrubTip.textContent = fmtTime(ratioToTimeFromSource(ratio));
  els.scrubTip.style.left = `${ratio * 100}%`;
  if (!scrubState.dragging) return;
  els.scrubPlayed.style.width = `${ratio * 100}%`;
  els.scrub.setAttribute('aria-valuenow', String(Math.round(ratio * 100)));
  els.timeCur.textContent = fmtTime(ratioToTimeFromSource(ratio));

  if (isNative()) {
    // While the thumb is moving only the preview updates: issuing a seek per pointermove
    // would flood the IPC channel and make libmpv thrash. The commit happens on release.
    return;
  }
  els.video.currentTime = ratioToTime(ratio);
});

function endScrub(/** @type {PointerEvent} */ event) {
  if (!scrubState.dragging) return;
  const ratio = eventToRatio(event);
  scrubState.dragging = false;
  els.scrub.classList.remove('is-dragging');
  try {
    els.scrub.releasePointerCapture(scrubState.pointerId);
  } catch {
    /* pointer already released */
  }

  if (isNative()) {
    // One absolute seek on release: the target is computed from the final pointer
    // position, so the result cannot drift from where the user let go.
    void nativeControl.seekTo(ratioToTimeFromSource(ratio));
    renderTimeFromSource();
    renderPlayState();
    return;
  }

  els.video.currentTime = ratioToTime(ratio);
  renderTime();
  if (scrubState.wasPlaying) engine.play({ quiet: true });
  renderPlayState();
}
els.scrub.addEventListener('pointerup', endScrub);
els.scrub.addEventListener('pointercancel', endScrub);

// Keyboard access for the progress bar.
els.scrub.addEventListener('keydown', (event) => {
  if (isNative()) {
    if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
      event.preventDefault();
      event.stopPropagation();
      void nativeControl.seekBy(
        event.key === 'ArrowLeft' ? -SEEK_STEP_SECONDS : SEEK_STEP_SECONDS);
    } else if (event.key === 'Home') {
      event.preventDefault();
      void nativeControl.seekTo(0);
    } else if (event.key === 'End') {
      event.preventDefault();
      const dur = Number(nativeControl.lastStatus?.durationSeconds);
      if (Number.isFinite(dur) && dur > 0) void nativeControl.seekTo(dur);
    }
    return;
  }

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

/**
 * Holds the NativeMode instance once it is created, so the transport handlers defined far
 * above it can branch on it. Null in a plain browser, which is exactly the Browser Mode
 * path those handlers already had.
 *
 * @type {NativeMode|null}
 */
let nativeControl = null;

/** @returns {boolean} true when the native host owns the video surface. */
function isNative() {
  return nativeControl !== null;
}

/**
 * Renders the transport clock from whatever the current mode says is authoritative.
 *
 * In Browser Mode this is the <video> element. In Native Mode the browser element is empty
 * forever, so the numbers come from the host's pushed status instead -- reading
 * `engine.currentTime` there would pin the clock at 0:00.
 *
 * Mirrors renderTime() exactly (clock, scrub fill, aria), so the bar looks the same in
 * both modes.
 */
function renderTimeFromSource() {
  if (!isNative()) {
    renderTime();
    return;
  }

  const status = nativeControl.lastStatus ?? {};
  const cur = Number.isFinite(status.positionSeconds) ? status.positionSeconds : 0;
  const dur = Number.isFinite(status.durationSeconds) ? status.durationSeconds : 0;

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

/**
 * Maps a 0..1 scrub position to a time, using whichever duration the active mode owns.
 * @param {number} ratio
 */
function ratioToTimeFromSource(ratio) {
  if (!isNative()) return ratioToTime(ratio);
  const dur = Number(nativeControl.lastStatus?.durationSeconds);
  return Number.isFinite(dur) && dur > 0 ? ratio * dur : 0;
}

els.btnPlay.addEventListener('click', () => {
  if (isNative()) { void nativeControl.togglePause(); return; }
  if (!engine.hasMedia) return;
  engine.togglePlay();
});

els.cue.addEventListener('click', () => {
  if (isNative()) { void nativeControl.togglePause(); return; }
  if (!engine.hasMedia) return;
  engine.togglePlay();
});

els.btnBack.addEventListener('click', () => {
  if (isNative()) { void nativeControl.seekBy(-SEEK_STEP_SECONDS); return; }
  seekBy(-SEEK_STEP_SECONDS);
});
els.btnForward.addEventListener('click', () => {
  if (isNative()) { void nativeControl.seekBy(SEEK_STEP_SECONDS); return; }
  seekBy(SEEK_STEP_SECONDS);
});

els.btnStop.addEventListener('click', () => {
  if (isNative()) {
    void nativeControl.stop();
    toast.show('已停止');
    return;
  }
  if (!engine.hasMedia) return;
  engine.stop();
  renderTime();
  renderPlayState();
  toast.show('已停止并回到起点');
});

els.btnMute.addEventListener('click', toggleMute);

function toggleMute() {
  if (isNative()) {
    const status = nativeControl.lastStatus ?? {};
    void nativeControl.setMute(status.mute !== true);
    return;
  }
  if (!engine.hasMedia) return;
  engine.setMuted(!els.video.muted);
  if (!els.video.muted && els.video.volume === 0) {
    engine.setVolume(ui.lastVolume || 0.8);
  }
  renderVolume();
}

els.volume.addEventListener('input', () => {
  const sliderValue = Number(els.volume.value);
  if (isNative()) {
    const status = nativeControl.lastStatus ?? {};
    const muted = status.mute === true;
    // Dragging to a non-zero level while muted unmutes, matching the browser behaviour.
    if (muted && sliderValue > 0) void nativeControl.setMute(false);
    void nativeControl.setVolume(sliderValue);
    return;
  }
  const value = sliderValue / 100;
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
  if (!canActOnMedia({ isNative: isNative(), hasMedia: engine.hasMedia })) return;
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
  if (isNative()) {
    const status = nativeControl.lastStatus ?? {};
    const next = status.loopFile !== true;
    void nativeControl.setLoop(next);
    toast.show(next ? '循环播放已开启' : '循环播放已关闭', { tone: next ? 'ok' : 'info' });
    return;
  }
  ui.loop = !ui.loop;
  engine.setLoop(ui.loop);
  renderLoop();
  toast.show(ui.loop ? '循环播放已开启' : '循环播放已关闭', { tone: ui.loop ? 'ok' : 'info' });
});

els.btnFullscreen.addEventListener('click', toggleFullscreen);

// ---- Picture rotation (P0-UI-002) ----------------------------------------
// Display only: the media file, the playhead and the playback state are untouched.
els.btnRotateCcw.addEventListener('click', () => {
  if (isNative()) {
    // Rotate the engine's decoded output, not the (empty) HTML video element.
    const current = Number(nativeControl.lastStatus?.rotation ?? 0);
    const next = normalizeRotation(current - 90);
    void nativeControl.setRotation(next);
    return;
  }
  if (!engine.hasMedia) return;
  applyRotation(rotation.rotateCounterClockwise());
});
els.btnRotateCw.addEventListener('click', () => {
  if (isNative()) {
    const current = Number(nativeControl.lastStatus?.rotation ?? 0);
    const next = normalizeRotation(current + 90);
    void nativeControl.setRotation(next);
    return;
  }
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
  // Native mode: the synthetic fixture lives in test-media/, which sits OUTSIDE the
  // WebView2 virtual-host mapping (only src/ is served), so the page cannot fetch it and
  // has no absolute path to hand the native engine. Falling through to loadMedia() would
  // start browser playback underneath libmpv's surface, so refuse explicitly instead.
  if (globalThis.chrome?.webview) {
    toast.show('原生模式下暂不支持载入测试素材，请使用「打开文件」', { tone: 'warn' });
    return false;
  }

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

  // Native mode owns the video surface; a drop must not fall through to the browser
  // MediaEngine, which would leave the page's <video> playing behind libmpv.
  //
  // The dropped File exposes no absolute path (Chromium does not hand one to the page),
  // so the native engine cannot be pointed at it directly. Rather than silently doing
  // nothing -- or worse, starting browser playback -- say so and offer the native picker.
  if (globalThis.chrome?.webview) {
    const dropped = [...(event.dataTransfer?.files || [])];
    const media = dropped.filter((f) => MediaEngine.isProbablyMedia(f));
    if (media.length === 0) {
      toast.show('拖入的文件不是可识别的媒体文件', { tone: 'warn' });
      return;
    }
    if (media.length > 1) {
      // Native playback is single-file in this stage; a drop must not invent a playlist.
      toast.show('原生模式一次只能打开一个文件，已忽略多余文件', { tone: 'warn' });
    }
    toast.show('原生模式无法读取拖入文件的路径，请使用「打开文件」选择', { tone: 'warn' });
    document.getElementById('btnOpenTop')?.click();
    return;
  }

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
  // Native mode: the page's Fullscreen API only scales the DOM inside a fixed native
  // window, leaving the video HWND at its old size. Ask the host to make the real window
  // fullscreen instead.
  if (isNative()) {
    const current = Boolean(nativeControl.lastWindowState?.fullscreen);
    await nativeControl.setFullscreen(!current);
    return;
  }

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
  // Native mode: the page's <video> is empty, so a canvas grab would produce a blank
  // image. Ask the engine to write the decoded frame instead.
  if (isNative()) {
    if (ui.shotBusy) return;
    ui.shotBusy = true;
    const previousLabel = els.btnShot.title;
    try {
      const reply = await nativeControl.screenshot();
      if (!reply.ok) {
        toast.show(`截图失败：${reply.message || '未知错误'}`, { tone: 'err' });
        return;
      }
      const savedPath = reply.payload?.path ?? '';
      const name = savedPath.split(/[\\/]/).pop() || savedPath;
      els.btnShot.title = `已保存 ${name}`;
      window.setTimeout(() => (els.btnShot.title = previousLabel), 2200);
      toast.show(`已保存截图：${name}`, { tone: 'ok' });
      window.__aetherLastShot = { filename: name, path: savedPath, source: 'libmpv' };
    } finally {
      ui.shotBusy = false;
    }
    return;
  }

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
        if (isNative()) {
          void nativeControl.setRate(rate);
          toast.show(`播放倍速 ${rate}×`);
          return;
        }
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

  // Native mode: the track table comes from libmpv, so the menu reflects real embedded
  // and external subtitle tracks instead of the page's <track> elements.
  if (isNative()) {
    buildNativeSubtitleMenu(menu);
    return;
  }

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

/**
 * Parses the engine's `trackList` JSON into the tracks the menus need.
 *
 * Returns an empty array when the engine has not published a table yet, so the caller can
 * show "nothing available" instead of inventing entries.
 *
 * @param {any} status
 * @returns {Array<{id:number,type:string,label:string,selected:boolean,external:boolean}>}
 */
function parseNativeTracks(status) {
  const raw = status?.trackList;
  if (typeof raw !== 'string' || raw.length === 0) return [];
  let list;
  try {
    list = JSON.parse(raw);
  } catch {
    return [];
  }
  if (!Array.isArray(list)) return [];

  return list
    .filter((t) => t && typeof t.id === 'number')
    .map((t) => {
      const desc = t['codec-desc'] || t.codec || t.type;
      const lang = t.lang ? ` · ${t.lang}` : '';
      const ext = t.external ? '（外挂）' : '';
      return {
        id: t.id,
        type: String(t.type ?? ''),
        label: `${t.title || desc}${lang}${ext}`,
        selected: t.selected === true,
        external: t.external === true,
      };
    });
}

/**
 * Builds the native subtitle menu from the engine's track table.
 * @param {HTMLElement} menu
 */
function buildNativeSubtitleMenu(menu) {
  const status = nativeControl.lastStatus ?? {};
  const subs = parseNativeTracks(status).filter((t) => t.type === 'sub');

  const head = h('div', { class: 'menu__head-row' });
  head.append(h('span', { class: 'menu__head' }, ['字幕']));
  head.append(
    h('span', { class: `menu__badge ${subs.length > 0 ? 'menu__badge--ok' : 'menu__badge--warn'}` }, [
      `${subs.length} 条可用`,
    ]),
  );
  menu.append(head);

  if (subs.length === 0) {
    const none = h('button', { class: 'menu__item', type: 'button', role: 'menuitem', disabled: true });
    none.append(h('span', { class: 'menu__check' }), h('span', { class: 'menu__grow' }, ['当前文件没有字幕轨']));
    menu.append(none);
  } else {
    fillMenu(
      menu,
      subs.map((t) => ({
        label: t.label,
        meta: `#${t.id}`,
        checked: t.selected,
        onClick: () => { void nativeControl.selectSubtitle(t.id); },
      })),
    );
  }

  fillMenu(menu, [
    {
      label: '关闭字幕',
      checked: (status.subtitleTrackId ?? -1) < 0,
      onClick: () => { void nativeControl.selectSubtitle(-1); },
    },
    {
      label: '载入外挂字幕…',
      onClick: () => { void loadNativeSubtitleFile(); },
    },
  ]);
}

/**
 * Builds the native audio menu from the engine's track table.
 * @param {HTMLElement} menu
 */
function buildNativeAudioMenu(menu) {
  const status = nativeControl.lastStatus ?? {};
  const audio = parseNativeTracks(status).filter((t) => t.type === 'audio');

  const head = h('div', { class: 'menu__head-row' });
  head.append(h('span', { class: 'menu__head' }, ['音轨']));
  head.append(
    h('span', { class: `menu__badge ${audio.length > 0 ? 'menu__badge--ok' : 'menu__badge--warn'}` }, [
      `${audio.length} 条可用`,
    ]),
  );
  menu.append(head);

  if (audio.length === 0) {
    const none = h('button', { class: 'menu__item', type: 'button', role: 'menuitem', disabled: true });
    none.append(h('span', { class: 'menu__check' }), h('span', { class: 'menu__grow' }, ['当前文件没有音轨']));
    menu.append(none);
    return;
  }

  fillMenu(
    menu,
    audio.map((t) => ({
      label: t.label,
      meta: `#${t.id}`,
      checked: t.selected,
      onClick: () => { void nativeControl.selectAudioTrack(t.id); },
    })),
  );
}

/** Opens the host's subtitle file dialog and hands the path to the engine. */
async function loadNativeSubtitleFile() {
  const reply = await nativeControl.loadSubtitle('');
  if (!reply.ok) {
    toast.show(`字幕加载失败：${reply.message || '未选择文件'}`, { tone: 'warn' });
    return;
  }
  toast.show('字幕已加载', { tone: 'ok' });
}

function buildAudioMenu() {
  const menu = /** @type {HTMLElement} */ ($('#menu-audiotrack'));
  clearMenu(menu);

  // Native mode: enumerate the engine's real audio tracks.
  if (isNative()) {
    buildNativeAudioMenu(menu);
    return;
  }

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

/**
 * Whether the native engine currently holds a file that playback keys may act on.
 *
 * Deliberately keyed on the STATE, not on statusHasMedia(): that helper trusts
 * `sawFileLoaded`, which stays true after stop() and across a page reload, so an engine sitting
 * in Idle still reports "has media". Idle is the engine's own "nothing loaded" state, and after
 * a failed load the media is unusable too.
 *
 * @returns {boolean}
 */
export function nativeMediaReady() {
  const status = nativeControl?.lastStatus;
  if (!status) return false;
  const state = String(status.state ?? '').toLowerCase();
  if (!state) return false;
  return state !== 'idle' && state !== 'failed';
}

function handleShortcut(action) {
  // Actions that may run with no media loaded. Everything else needs an engine holding a file,
  // so pressing a playback key on an empty player must be a no-op rather than a command that
  // flips Idle to Paused.
  const MEDIA_FREE_ACTIONS = new Set(['open', 'escape', 'fullscreen', 'mute', 'volUp', 'volDown']);
  if (isNative() && !MEDIA_FREE_ACTIONS.has(action) && !nativeMediaReady()) {
    return;
  }

  switch (action) {
    case 'open':
      openPicker();
      break;
    case 'playPause':
      // Native mode owns no page media, so the browser branch below would fall through to
      // openPicker() and pop a file dialog instead of toggling playback.
      if (isNative()) {
        void nativeControl.togglePause();
        break;
      }
      if (engine.hasMedia) engine.togglePlay();
      else openPicker();
      break;
    case 'seekBack':
      if (isNative()) {
        void nativeControl.seekBy(-SEEK_STEP_SECONDS);
        break;
      }
      seekBy(-SEEK_STEP_SECONDS);
      break;
    case 'seekForward':
      if (isNative()) {
        void nativeControl.seekBy(SEEK_STEP_SECONDS);
        break;
      }
      seekBy(SEEK_STEP_SECONDS);
      break;
    case 'volUp':
    case 'volDown': {
      const direction = action === 'volUp' ? 1 : -1;
      if (isNative()) {
        // The engine reports volume on a 0..100 scale, unlike the 0..1 <video> property.
        const status = nativeControl.lastStatus ?? {};
        const current = Number.isFinite(status.volume) ? status.volume : 100;
        const next = Math.min(100, Math.max(0, Math.round(current + direction * VOLUME_STEP)));
        if (status.mute === true && next > 0) void nativeControl.setMute(false);
        void nativeControl.setVolume(next);
        toast.show('音量 ' + next + '%');
        break;
      }
      const next = stepVolume(els.video.muted ? 0 : els.video.volume, direction);
      if (els.video.muted) engine.setMuted(false);
      engine.setVolume(next);
      ui.lastVolume = next || ui.lastVolume;
      renderVolume();
      toast.show('音量 ' + Math.round(next * 100) + '%');
      break;
    }
    case 'mute':
      toggleMute();
      break;
    case 'fullscreen':
      toggleFullscreen();
      break;
    case 'escape':
      if (isNative()) {
        // The host's Escape handler only fires when the form itself has focus; once the
        // user has clicked inside the page, WebView2 owns the keyboard and the page has to
        // forward the request itself.
        //
        // Ask the host rather than trusting the cached flag: the page may have started up
        // while fullscreen was already on, and a cached null would make Escape a no-op.
        void (async () => {
          const state = await nativeControl.getWindowState();
          if (state.ok && state.payload?.fullscreen === true) {
            await nativeControl.setFullscreen(false);
          }
        })();
      } else if (document.fullscreenElement) {
        document.exitFullscreen().catch(() => {});
      }
      break;
    case 'screenshot':
      captureFrame();
      break;
    case 'loop':
      // Click the button so the key and the button can never diverge; both carry their own
      // native branch.
      if (isNative() || engine.hasMedia) els.btnLoop.click();
      break;
    case 'cycleSubtitles':
      if (isNative()) {
        // The product binding for C is "open the subtitle menu", which is also the only way
        // to pick an embedded track in native mode. The menu builds itself from the engine's
        // track table (buildNativeSubtitleMenu), so it stays in sync.
        els.btnSubtitles.click();
        break;
      }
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
  //
  // In native mode the page owns no media element, so engine.hasMedia is permanently false
  // and testing it alone silently disabled every playback shortcut (space, arrows, M/F/S/L/C)
  // even with a file playing. canActOnMedia() is the shared predicate that knows the
  // difference; it is already used by the track menu, and this is the same class of bug.
  if (
    !canActOnMedia({ isNative: isNative(), hasMedia: engine.hasMedia })
    && !(event.ctrlKey || event.metaKey)
    && event.key !== 'Escape'
  ) {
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
      //
      // Goes through setHasMedia so this and renderMediaState() can never disagree.
      setHasMedia(statusHasMedia(status));

      // The transport clock and the play/pause glyph follow the host's status, not the
      // (permanently empty) browser <video> element.
      renderTimeFromSource();
      renderNativePlayState(status);
      renderNativeTransportEnabled(status);
      // Audio, speed and loop follow the engine's observed values, so a rejected or
      // clamped setting never stays advertised in the UI.
      renderVolume();
      renderRate();
      renderLoop();
    },
    onWindowState: (ws) => {
      renderNativeFullscreen(ws?.fullscreen === true);
    },
  });

  // Publish it before wiring anything: the transport handlers defined above branch on
  // this reference, and they can be clicked as soon as the UI is interactive.
  nativeControl = nativeMode;

  nativeMode.activate([els.btnOpenTop, els.btnOpenEmpty]);
}

/**
 * Reflects the engine state on the play/pause glyph and cue button.
 *
 * Deliberately a separate function from renderPlayState(): that one reads
 * `engine.paused`, which never changes in native mode.
 *
 * @param {any} status
 */
function renderNativePlayState(status) {
  const state = String(status?.state ?? '').toLowerCase();
  const playing = state === 'playing';
  const hasMedia = statusHasMedia(status);

  els.app.classList.toggle('is-playing', playing);
  els.btnPlay.setAttribute('aria-label', playing ? '暂停 (Space)' : '播放 (Space)');
  els.cue.setAttribute('aria-label', playing ? '暂停' : '播放');
  els.cue.innerHTML = playing
    ? '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 5v14M16 5v14" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"/></svg>'
    : '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 5l11 7-11 7z"/></svg>';

  if (!hasMedia) els.btnPlay.disabled = true;
  else els.btnPlay.disabled = false;

  if (playing) controls.scheduleHide();
  else controls.forceShow();
}

/**
 * Reflects the host's real fullscreen state on the UI.
 *
 * The class and aria-pressed are driven by the host, not by whatever the page last
 * clicked: Escape is handled natively, so the page would otherwise keep showing
 * "exit fullscreen" after the window already left it.
 *
 * @param {boolean} fullscreen
 */
function renderNativeFullscreen(fullscreen) {
  els.app.classList.toggle('is-fullscreen', fullscreen);
  els.btnFullscreen.setAttribute('aria-pressed', String(fullscreen));
  els.btnFullscreen.title = fullscreen ? '退出全屏 (F / ESC)' : '全屏 (F)';
  if (fullscreen) controls.reveal();
}

/**
 * Enables the transport controls that this stage wires to the native engine, and leaves
 * the rest disabled rather than letting them look usable and do nothing.
 *
 * @param {any} status
 */
function renderNativeTransportEnabled(status) {
  const hasMedia = statusHasMedia(status);
  const state = String(status?.state ?? '').toLowerCase();
  // A stopped or ended file keeps its media, but there is nothing to seek to until the
  // engine has a position again.
  const seekable = hasMedia && state !== 'failed' && state !== 'idle';

  for (const el of [els.btnBack, els.btnForward]) {
    if (el) el.disabled = !seekable;
  }
  if (els.scrub) {
    els.scrub.setAttribute('aria-disabled', String(!seekable));
    els.scrub.style.cursor = seekable ? '' : 'default';
  }
  if (els.btnStop) els.btnStop.disabled = !hasMedia;

  // No page media means renderMediaState() disabled every media-dependent control. While the
  // engine holds a file these two menus must be usable again, otherwise the subtitle and
  // audio-track shortcuts have nothing to click.
  if (els.btnSubtitles) els.btnSubtitles.disabled = !hasMedia;
  if (els.btnAudio) els.btnAudio.disabled = !hasMedia;
  if (els.btnShot) els.btnShot.disabled = !hasMedia;
}