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

/** @param {any} state */
function labelFor(state) {
  return STATE_LABELS[String(state).toLowerCase()] ?? String(state);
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
        this.deps.toast.push('播放引擎不可用：仅界面功能可用。', 'warn');
        break;

      case 'engine.ready':
        this.deps.toast.push('播放引擎已就绪。', 'ok');
        break;

      case 'player.status': {
        const status = message.payload ?? {};
        this.lastStatus = status;
        this.deps.onStatus?.(status);

        // A decode-error count is reported separately from playback failure: a damaged
        // file can play partway and still end cleanly.
        if (status.decodeErrorCount > 0 && status.state !== 'Failed') {
          this.deps.showError?.(
            `解码错误 ${status.decodeErrorCount} 次，文件可能已损坏。`,
          );
        }

        if (status.state === 'Failed') {
          // Two distinct failure classes, so "the file is gone" never reads the same as
          // "the file is there but is not playable media".
          if (status.failureKind === 'MEDIA_INVALID') {
            this.deps.showError?.(
              `该文件存在，但不是可播放的媒体文件${status.failureDetail ? `（${status.failureDetail}）` : ''}。`,
            );
          } else {
            this.deps.showError?.(
              status.message || '播放失败：文件无法加载或解码。',
            );
          }
        } else if (status.state === 'Ended') {
          this.deps.toast.push('播放结束。', 'ok');
        } else if (status.state === 'FirstFrame') {
          this.deps.toast.push(`首帧已输出（${labelFor(status.state)}）。`, 'ok');
        }
        break;
      }

      default:
        break;
    }
  }
}
