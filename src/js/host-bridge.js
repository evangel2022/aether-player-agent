/**
 * HostBridge — the page side of the WebView2 message channel.
 *
 * The page never touches native pointers, file paths or the OS. It only knows the JSON
 * protocol defined in native/AetherPlayer.Host/Messaging/HostMessage.cs:
 *
 *   page -> host : { v, type, payload }
 *   host -> page : { v, type, ok, code?, message?, payload? }
 *
 * Outside the native host (`chrome.webview` absent) every method resolves to a typed
 * "not available" result, so the browser build of the P0 page keeps working unchanged.
 */

const PROTOCOL_VERSION = 1;
const REQUEST_TIMEOUT_MS = 15000;

/** Stable error codes mirrored from the host. */
export const BRIDGE_ERRORS = Object.freeze({
  NOT_AVAILABLE: 'BRIDGE_NOT_AVAILABLE',
  TIMEOUT: 'BRIDGE_TIMEOUT',
});

/**
 * Returns the WebView2 message channel, or null when the page runs in a plain browser.
 * @returns {any|null}
 */
function channel() {
  const webview = globalThis.chrome?.webview;
  return webview && typeof webview.postMessage === 'function' ? webview : null;
}

/** Maps a request type to the response type the host answers with. */
const RESPONSE_FOR_REQUEST = Object.freeze({
  'host.ping': 'host.pong',
  'host.getInfo': 'host.info',
  'host.setFullscreen': 'host.windowStateReply',
  'host.getWindowState': 'host.windowStateReply',
  'player.open': 'player.result',
  'player.pause': 'player.result',
  'player.resume': 'player.result',
  'player.stop': 'player.result',
  'player.seek': 'player.result',
  'player.setVolume': 'player.result',
  'player.setMute': 'player.result',
  'player.setRate': 'player.result',
  'player.setLoop': 'player.result',
  'player.setRotation': 'player.result',
  'player.getTracks': 'player.tracks',
  'player.selectAudioTrack': 'player.result',
  'player.selectSubtitle': 'player.result',
  'player.loadSubtitle': 'player.result',
  'player.screenshot': 'player.result',
  'player.close': 'player.result',
  'player.getStatus': 'player.statusReply',
});

export class HostBridge {
  /**
   * @param {{ timeoutMs?: number }} [opts]
   */
  constructor(opts = {}) {
    this.timeoutMs = opts.timeoutMs ?? REQUEST_TIMEOUT_MS;
    this.available = channel() !== null;
    /** @type {Array<(message: any) => void>} */
    this._listeners = [];
    /**
     * Pending requests, oldest first. The host protocol carries no request id, so a reply
     * is matched by its response type: the oldest request expecting that type is resolved.
     * @type {Array<{requestType: string, expect: string, resolve: (v:any)=>void, timer:any}>}
     */
    this._pending = [];
    this._attached = false;
  }

  /** Attaches the incoming-message listener exactly once. */
  attach() {
    const webview = channel();
    if (!webview || this._attached) return this;
    this._attached = true;
    webview.addEventListener('message', (event) => this._onMessage(event.data));
    return this;
  }

  /**
   * Subscribes to unsolicited host messages (player.status, engine.ready, ...).
   * @param {(message: any) => void} listener
   * @returns {() => void} unsubscribe
   */
  on(listener) {
    this._listeners.push(listener);
    return () => {
      const i = this._listeners.indexOf(listener);
      if (i >= 0) this._listeners.splice(i, 1);
    };
  }

  /** @private */
  _onMessage(data) {
    let message = data;
    if (typeof data === 'string') {
      try { message = JSON.parse(data); } catch { return; }
    }
    if (!message || typeof message !== 'object') return;

    // A reply resolves the oldest pending request waiting for that type. `host.error` is a
    // rejection that can answer ANY request, so it resolves the oldest one overall.
    //
    // Unsolicited pushes (player.status, engine.ready, engine.unavailable) must NOT be
    // consumed here: they are broadcast to listeners so the UI actually sees state changes.
    const replyType = message.type;
    const isPush = !Object.values(RESPONSE_FOR_REQUEST).includes(replyType)
      && replyType !== 'host.error';

    if (!isPush) {
      const index = message.ok === false || replyType === 'host.error'
        ? 0
        : this._pending.findIndex((entry) => entry.expect === replyType);

      if (index >= 0 && index < this._pending.length) {
        const entry = this._pending[index];
        this._pending.splice(index, 1);
        clearTimeout(entry.timer);
        entry.resolve(message);
        return;
      }
    }

    for (const listener of this._listeners.slice()) {
      try { listener(message); } catch { /* a bad listener must not break the channel */ }
    }
  }

  /**
   * Sends one request and waits for a reply that either matches the request id or is a
   * direct response type. Resolves; never rejects — callers branch on `ok`.
   *
   * @param {string} type
   * @param {object} [payload]
   * @returns {Promise<{ok: boolean, type: string, code?: string, message?: string, payload?: any}>}
   */
  request(type, payload = {}) {
    const webview = channel();
    if (!webview) {
      return Promise.resolve({
        ok: false,
        type: 'bridge.error',
        code: BRIDGE_ERRORS.NOT_AVAILABLE,
        message: 'Running outside the native host.',
      });
    }

    const expect = RESPONSE_FOR_REQUEST[type] ?? null;
    const envelope = { v: PROTOCOL_VERSION, type, payload };

    return new Promise((resolve) => {
      /** @type {{requestType: string, expect: string, resolve: (v:any)=>void, timer:any}} */
      const entry = { requestType: type, expect, resolve, timer: null };

      entry.timer = setTimeout(() => {
        const i = this._pending.indexOf(entry);
        if (i >= 0) this._pending.splice(i, 1);
        resolve({
          ok: false,
          type: 'bridge.error',
          code: BRIDGE_ERRORS.TIMEOUT,
          message: `The host did not answer '${type}' within ${this.timeoutMs} ms.`,
        });
      }, this.timeoutMs);

      this._pending.push(entry);
      try {
        webview.postMessage(envelope);
      } catch (error) {
        const i = this._pending.indexOf(entry);
        if (i >= 0) this._pending.splice(i, 1);
        clearTimeout(entry.timer);
        resolve({
          ok: false,
          type: 'bridge.error',
          code: BRIDGE_ERRORS.NOT_AVAILABLE,
          message: `postMessage failed: ${String(error)}`,
        });
      }
    });
  }

  // ---------------------------------------------------------------- typed helpers

  ping() { return this.request('host.ping'); }
  getInfo() { return this.request('host.getInfo'); }
  setFullscreen(fullscreen) { return this.request('host.setFullscreen', { fullscreen }); }
  getWindowState() { return this.request('host.getWindowState'); }
  open(path) { return this.request('player.open', path ? { path } : {}); }
  pause() { return this.request('player.pause'); }
  resume() { return this.request('player.resume'); }
  stop() { return this.request('player.stop'); }
  seek(positionSeconds) { return this.request('player.seek', { positionSeconds }); }
  seekBy(deltaSeconds) { return this.request('player.seek', { deltaSeconds }); }
  setVolume(volume) { return this.request('player.setVolume', { volume }); }
  setMute(mute) { return this.request('player.setMute', { mute }); }
  setRate(rate) { return this.request('player.setRate', { rate }); }
  setLoop(loop) { return this.request('player.setLoop', { loop }); }
  setRotation(degrees) { return this.request('player.setRotation', { degrees }); }
  getTracks() { return this.request('player.getTracks'); }
  selectAudioTrack(id) { return this.request('player.selectAudioTrack', { id }); }
  selectSubtitle(id) { return this.request('player.selectSubtitle', { id }); }
  loadSubtitle(path) { return this.request('player.loadSubtitle', { path }); }
  screenshot(path) { return this.request('player.screenshot', path ? { path } : {}); }
  getStatus() { return this.request('player.getStatus'); }
}

export const hostBridge = new HostBridge().attach();
