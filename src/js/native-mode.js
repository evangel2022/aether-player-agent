/**
 * NativeMode — opt-in adapter that routes "open file" through the native host.
 *
 * Activated only when `chrome.webview` exists (i.e. inside AetherPlayer.Host). In a plain
 * browser this module is never loaded, so P0 behaviour is byte-for-byte unchanged.
 *
 * Responsibilities:
 *   - load the transparency stylesheet the native layering requires;
 *   - intercept the P0 "open" buttons so the host shows its own native file dialog;
 *   - surface engine state (loading / first frame / failed / ended) through the existing
 *     toast + error-dialog UI rather than inventing new chrome.
 *
 * It deliberately does NOT try to drive playback: libmpv owns the video surface, so the
 * page's <video> element and its MediaEngine stay idle in native mode.
 */

import { hostBridge } from './host-bridge.js';

/** Human-readable label per engine state, matching the P0 copy language. */
const STATE_LABELS = {
  idle: '空闲',
  opening: '正在打开…',
  loaded: '已加载',
  firstframe: '首帧已输出',
  playing: '播放中',
  paused: '已暂停',
  stopped: '已停止',
  ended: '播放结束',
  failed: '播放失败',
};

/**
 * States in which the engine still has a file open. Lower-case.
 *
 * 'ended' is deliberately excluded: reaching the end is the end of the session.
 * libmpv clears the surface to its default background at that point, so treating
 * 'ended' as "media is present" kept the empty state hidden over a flat rectangle.
 * The engine now also drops sawFileLoaded/sawFirstFrame on every end reason, so the
 * two signals agree.
 */
const MEDIA_STATES = Object.freeze(['loaded', 'firstframe', 'playing', 'paused']);

/** @param {any} state */
function labelFor(state) {
  return STATE_LABELS[String(state).toLowerCase()] ?? String(state);
}

/**
 * Does this `player.status` payload mean media is loaded?
 *
 * Pure and exported so the unit tests exercise this exact function instead of a copy of
 * its logic. The host sends camelCase keys (HostForm.WebJson); a PascalCase payload is a
 * broken contract and is treated as "no media" rather than being quietly tolerated --
 * a silent fallback would hide the next regression instead of failing loudly.
 *
 * @param {any} status
 * @returns {boolean}
 */
export function statusHasMedia(status) {
  if (!status || typeof status !== 'object') return false;
  if (status.sawFileLoaded === true) return true;
  if (status.sawFirstFrame === true) return true;

  const state = String(status.state ?? '').toLowerCase();
  return MEDIA_STATES.includes(state);
}

/**
 * Normalises a status payload into the facts the UI branches on.
 *
 * @param {any} status
 * @returns {{
 *   hasMedia: boolean,
 *   state: string,
 *   isFailed: boolean,
 *   isInvalidMedia: boolean,
 *   isEnded: boolean,
 *   isFirstFrame: boolean,
 *   decodeErrors: number,
 *   message: string,
 *   failureDetail: string,
 * }}
 */
export function describeStatus(status) {
  const s = status && typeof status === 'object' ? status : {};
  const state = typeof s.state === 'string' ? s.state : '';
  const lower = state.toLowerCase();

  return {
    hasMedia: statusHasMedia(s),
    state,
    isFailed: lower === 'failed',
    isInvalidMedia: lower === 'failed' && s.failureKind === 'MEDIA_INVALID',
    isEnded: lower === 'ended',
    isFirstFrame: lower === 'firstframe',
    decodeErrors: Number.isFinite(s.decodeErrorCount) ? s.decodeErrorCount : 0,
    message: typeof s.message === 'string' ? s.message : '',
    failureDetail: typeof s.failureDetail === 'string' ? s.failureDetail : '',
  };
}

export class NativeMode {
  /**
   * @param {{
   *   toast: {push: (message: string, kind?: string) => void},
   *   showError?: (message: string) => void,
   *   hideError?: () => void,
   *   onStatus?: (status: any) => void,
   * }} deps
   */
  constructor(deps) {
    this.deps = deps;
    this.active = false;
    this.lastStatus = null;
    this.lastWindowState = null;
    this._stylesheet = null;
  }

  /** Loads the native transparency layer. Idempotent. */
  _loadStyles() {
    if (this._stylesheet) return;
    const link = document.createElement('link');
    link.rel = 'stylesheet';
    link.href = './styles/native-host.css';
    link.dataset.nativeHost = 'true';
    document.head.appendChild(link);
    this._stylesheet = link;
  }

  /** @param {HTMLElement[]} openButtons */
  activate(openButtons) {
    if (this.active) return this;
    this.active = true;

    this._loadStyles();

    // Replace the page's <input type=file> path with the host's native dialog.
    for (const button of openButtons) {
      if (!button) continue;
      button.addEventListener(
        'click',
        (event) => {
          event.preventDefault();
          event.stopImmediatePropagation();
          void this.openViaHost();
        },
        { capture: true },
      );
    }

    hostBridge.on((message) => this._onHostMessage(message));
    void this._handshake();
    return this;
  }

  async _handshake() {
    const ping = await hostBridge.ping();
    if (!ping.ok) {
      this.deps.toast.push('宿主未响应，播放功能不可用。', 'warn');
      return;
    }
    const info = await hostBridge.getInfo();
    if (info.ok && info.payload?.engine === 'not-configured') {
      this.deps.toast.push('未配置播放引擎，仅界面可用。', 'warn');
    }
  }

  // ---------------------------------------------------------------- transport
  //
  // These are the only playback verbs the native path exposes. The host owns the state;
  // nothing here guesses the outcome, and every call returns the host's answer so a UI
  // handler can react to a rejection instead of assuming success.

  /**
   * Toggles play/pause from the host's current state, not from a cached one.
   *
   * Asking the host each time costs one round trip but removes a whole class of inverted
   * toggles: the cached status can lag behind a state change the user did not initiate
   * (end of file, an error, a stop from elsewhere).
   */
  async togglePause() {
    const reply = await hostBridge.getStatus();
    const state = String(reply.payload?.state ?? '').toLowerCase();
    const isPaused = state === 'paused';
    const action = isPaused ? await hostBridge.resume() : await hostBridge.pause();
    if (!action.ok) this._reportTransportFailure(action, '切换播放状态');
    return action;
  }

  async pause() {
    const reply = await hostBridge.pause();
    if (!reply.ok) this._reportTransportFailure(reply, '暂停');
    return reply;
  }

  async resume() {
    const reply = await hostBridge.resume();
    if (!reply.ok) this._reportTransportFailure(reply, '恢复播放');
    return reply;
  }

  async stop() {
    const reply = await hostBridge.stop();
    if (!reply.ok) this._reportTransportFailure(reply, '停止');
    return reply;
  }

  /** Seek to an absolute position in seconds. */
  async seekTo(seconds) {
    const reply = await hostBridge.seek(seconds);
    if (!reply.ok) this._reportTransportFailure(reply, '跳转');
    return reply;
  }

  /** Seek by a relative delta in seconds (the −5 s / +5 s buttons). */
  async seekBy(deltaSeconds) {
    const reply = await hostBridge.seekBy(deltaSeconds);
    if (!reply.ok) this._reportTransportFailure(reply, '跳转');
    return reply;
  }

  /** Sets the player volume (mpv 0..100 scale). @param {number} volume0to100 */
  async setVolume(volume0to100) {
    const reply = await hostBridge.setVolume(volume0to100);
    if (!reply.ok) this._reportTransportFailure(reply, '调节音量');
    return reply;
  }

  /** Mutes or unmutes. @param {boolean} mute */
  async setMute(mute) {
    const reply = await hostBridge.setMute(mute);
    if (!reply.ok) this._reportTransportFailure(reply, '切换静音');
    return reply;
  }

  /** Sets the playback speed. @param {number} rate */
  async setRate(rate) {
    const reply = await hostBridge.setRate(rate);
    if (!reply.ok) this._reportTransportFailure(reply, '设置倍速');
    return reply;
  }

  /** Enables or disables single-file looping. @param {boolean} loop */
  async setLoop(loop) {
    const reply = await hostBridge.setLoop(loop);
    if (!reply.ok) this._reportTransportFailure(reply, '切换循环');
    return reply;
  }

  /** Asks the host for its current window state. */
  async getWindowState() {
    const reply = await hostBridge.getWindowState();
    if (reply.ok) this.lastWindowState = reply.payload ?? null;
    return reply;
  }

  /** Enters or leaves native window fullscreen. @param {boolean} fullscreen */
  async setFullscreen(fullscreen) {
    const reply = await hostBridge.setFullscreen(fullscreen);
    if (!reply.ok) this._reportTransportFailure(reply, '切换全屏');
    return reply;
  }

  /** Sets display rotation in degrees (0/90/180/270). */
  async setRotation(degrees) {
    const reply = await hostBridge.setRotation(degrees);
    if (!reply.ok) this._reportTransportFailure(reply, '旋转');
    return reply;
  }

  /** Fetches the engine's current track table. */
  async getTracks() {
    return hostBridge.getTracks();
  }

  /** Selects an audio track id, or -1 to disable. */
  async selectAudioTrack(id) {
    const reply = await hostBridge.selectAudioTrack(id);
    if (!reply.ok) this._reportTransportFailure(reply, '切换音轨');
    return reply;
  }

  /** Selects a subtitle track id, or -1 to turn subtitles off. */
  async selectSubtitle(id) {
    const reply = await hostBridge.selectSubtitle(id);
    if (!reply.ok) this._reportTransportFailure(reply, '切换字幕');
    return reply;
  }

  /** Loads an external subtitle file the host selected. */
  async loadSubtitle(path) {
    const reply = await hostBridge.loadSubtitle(path);
    if (!reply.ok) this._reportTransportFailure(reply, '加载字幕');
    return reply;
  }

  /** Captures the current native frame. */
  async screenshot(path) {
    const reply = await hostBridge.screenshot(path);
    if (!reply.ok) this._reportTransportFailure(reply, '截图');
    return reply;
  }

  /** @param {any} reply @param {string} action */
  _reportTransportFailure(reply, action) {
    switch (reply.code) {
      case 'NO_MEDIA_LOADED':
        // Not an error the user needs a dialog for -- the controls are disabled in this
        // state anyway. Log quietly so a real ordering bug stays discoverable.
        this.deps.toast.push(`${action}失败：尚未打开媒体`, 'warn');
        return;
      case 'ENGINE_NOT_CONNECTED':
      case 'ENGINE_DEPENDENCY_NOT_CONFIGURED':
        this.deps.showError?.('播放引擎不可用，无法控制播放。');
        return;
      case 'INVALID_PAYLOAD':
        this.deps.toast.push(`${action}失败：目标位置无效`, 'warn');
        return;
      default:
        this.deps.toast.push(`${action}失败：${reply.message || '未知错误'}`, 'warn');
    }
  }

  /** Opens the host's native file picker, then asks the engine to play. */
  async openViaHost() {
    this.deps.hideError?.();
    const reply = await hostBridge.open();

    if (!reply.ok) {
      this.deps.showError?.(this._explain(reply));
      return;
    }
    if (reply.payload?.cancelled) return; // user dismissed the dialog

    // "Accepted" is not "playing": the outcome arrives as player.status messages.
    this.deps.toast.push('已提交打开请求，正在加载…', 'ok');
  }

  /** @param {any} reply */
  _explain(reply) {
    switch (reply.code) {
      case 'ENGINE_DEPENDENCY_NOT_CONFIGURED':
        return '播放引擎未配置（AETHER_LIBMPV_PATH 未设置），无法播放本地文件。';
      case 'ENGINE_NOT_CONNECTED':
        return '播放引擎不可用，无法播放本地文件。';
      case 'FILE_NOT_FOUND':
        return '找不到该文件，可能已被移动或删除。';
      case 'INVALID_PAYLOAD':
        return '打开请求参数无效。';
      default:
        return reply.message || '打开文件失败，请重试。';
    }
  }

  /** @param {any} message */
  _onHostMessage(message) {
    switch (message.type) {
      case 'engine.unavailable':
        // A startup-time toast is gone within seconds, so anyone who opens the window a
        // moment later sees a healthy-looking player whose open button silently does
        // nothing. The host already computes a diagnostic listing every path it probed
        // (LibmpvLocator.DescribeFailure), so surface it as a persistent error panel
        // rather than losing it to a timed toast.
        this.deps.showError?.(
          (typeof message.message === 'string' && message.message.trim())
            ? message.message
            : '播放引擎不可用：仅界面功能可用。',
        );
        break;

      case 'host.windowState': {
        const ws = message.payload ?? {};
        this.lastWindowState = ws;
        this.deps.onWindowState?.(ws);
        break;
      }

      case 'engine.ready':
        this.deps.toast.push('播放引擎已就绪。', 'ok');
        break;

      case 'player.status': {
        const status = message.payload ?? {};
        this.lastStatus = status;
        const facts = describeStatus(status);
        this.deps.onStatus?.(status);

        // A decode-error count is reported separately from playback failure: a damaged
        // file can play partway and still end cleanly.
        if (facts.decodeErrors > 0 && !facts.isFailed) {
          this.deps.showError?.(
            `解码错误 ${facts.decodeErrors} 次，文件可能已损坏。`,
          );
        }

        if (facts.isFailed) {
          // Two distinct failure classes, so "the file is gone" never reads the same as
          // "the file is there but is not playable media".
          if (facts.isInvalidMedia) {
            this.deps.showError?.(
              `该文件存在，但不是可播放的媒体文件${facts.failureDetail ? `（${facts.failureDetail}）` : ''}。`,
            );
          } else {
            this.deps.showError?.(
              facts.message || '播放失败：文件无法加载或解码。',
            );
          }
        } else if (facts.isEnded) {
          this.deps.toast.push('播放结束。', 'ok');
        } else if (facts.isFirstFrame) {
          this.deps.toast.push(`首帧已输出（${labelFor(facts.state)}）。`, 'ok');
        }
        break;
      }

      default:
        break;
    }
  }
}
