/**
 * MediaEngine — a thin, promise-friendly wrapper around the HTML5 <video>.
 *
 * Everything that talks to the media element goes through this class. In P1/P2
 * a libmpv-backed implementation replaces this file and the UI layer is not
 * touched. It owns:
 *   - object-URL lifecycle (revoking the previous source)
 *   - play() promise rejection handling (autoplay policy / interruption)
 *   - a typed event bus the UI subscribes to
 */

const PLAYABLE_HINT = /^(video|audio)\//i;
/**
 * "Could this be media at all?" — deliberately broad. It includes containers the
 * platform cannot decode (.avi, .rmvb, .wmv, …) so that those files reach the
 * decodability gate, which can explain the refusal by name. Only clearly unrelated
 * files (documents, images, archives) are rejected here.
 */
const MEDIA_EXT_HINT =
  /\.(mp4|m4v|mov|webm|ogv|ogg|ogm|mkv|avi|flv|wmv|asf|rm|rmvb|ts|m2ts|vob|3gp|mpg|mpeg|m2v|divx|xvid|mp3|m4a|aac|wav|flac|opus|weba|wma|ape|alac)$/i;

/**
 * @typedef {'loadstart'|'loadedmetadata'|'canplay'|'play'|'pause'|'playing'|'ended'|'timeupdate'|'progress'|'ratechange'|'volumechange'|'error'|'waiting'|'seeking'|'seeked'|'durationchange'|'trackchange'} EngineEvent
 */

export class MediaEngine {
  /** @param {HTMLVideoElement} video */
  constructor(video) {
    this.video = video;
    /** @type {string|null} */
    this.objectUrl = null;
    /** @type {File|null} */
    this.file = null;
    /** @type {Map<string, Set<Function>>} */
    this.listeners = new Map();
    this._bound = false;
  }

  /**
   * @param {EngineEvent|string} type
   * @param {(detail?: any) => void} fn
   * @returns {() => void} unsubscribe
   */
  on(type, fn) {
    if (!this.listeners.has(type)) this.listeners.set(type, new Set());
    this.listeners.get(type).add(fn);
    return () => this.listeners.get(type)?.delete(fn);
  }

  /**
   * @param {string} type
   * @param {any} [detail]
   */
  emit(type, detail) {
    for (const fn of this.listeners.get(type) || []) {
      try {
        fn(detail);
      } catch (err) {
        console.error(`[MediaEngine] listener for "${type}" failed`, err);
      }
    }
  }

  /** Attach native media element events to the bus exactly once. */
  _bind() {
    if (this._bound) return;
    this._bound = true;
    /** @type {[string, EngineEvent][]} */
    const relay = [
      ['loadedmetadata', 'loadedmetadata'],
      ['durationchange', 'durationchange'],
      ['canplay', 'canplay'],
      ['play', 'play'],
      ['playing', 'playing'],
      ['pause', 'pause'],
      ['ended', 'ended'],
      ['timeupdate', 'timeupdate'],
      ['progress', 'progress'],
      ['ratechange', 'ratechange'],
      ['volumechange', 'volumechange'],
      ['waiting', 'waiting'],
      ['seeking', 'seeking'],
      ['seeked', 'seeked'],
    ];
    for (const [native, bus] of relay) {
      this.video.addEventListener(native, () => this.emit(bus));
    }
    this.video.addEventListener('error', () => {
      this.emit('error', this.errorInfo());
    });
  }

  /**
   * Returns `{ code, message }` for the current MediaError, or null.
   * @returns {{ code: number, message: string }|null}
   */
  errorInfo() {
    const err = this.video.error;
    if (!err) return null;
    const messages = {
      1: '播放被中止 (MEDIA_ERR_ABORTED)',
      2: '网络读取错误 (MEDIA_ERR_NETWORK)',
      3: '媒体解码失败，可能是不支持的编码或损坏的文件 (MEDIA_ERR_DECODE)',
      4: '当前浏览器不支持该媒体格式或容器 (MEDIA_ERR_SRC_NOT_SUPPORTED)',
    };
    return { code: err.code, message: messages[err.code] || err.message || '未知媒体错误' };
  }

  /**
   * Whether a File looks like something the browser should attempt to decode.
   * This is a cheap pre-check; the definitive answer is `canPlayType`.
   *
   * @param {File} file
   * @returns {boolean}
   */
  static isProbablyMedia(file) {
    return PLAYABLE_HINT.test(file.type) || MEDIA_EXT_HINT.test(file.name);
  }

  /**
   * Ask the browser whether it claims to support the type of this file.
   * @param {File} file
   * @returns {'probably'|'maybe'|''}
   */
  static supportLevel(file) {
    const video = document.createElement('video');
    const mime = file.type || '';
    const ext = (file.name.match(/\.[^.]+$/) || [''])[0].toLowerCase();
    const type = mime || ({ '.mkv': 'video/x-matroska', '.mp4': 'video/mp4', '.webm': 'video/webm', '.ogg': 'video/ogg', '.mp3': 'audio/mpeg', '.m4a': 'audio/mp4', '.wav': 'audio/wav', '.flac': 'audio/flac' }[ext] || '');
    if (!type) return 'maybe';
    if (video.canPlayType(type)) return video.canPlayType(type);
    // For containers Chromium rejects, MKV is the common case; report honestly.
    return '';
  }

  /**
   * Load a File into the element. Resolves when metadata is known (or rejects
   * when the browser refuses to even start decoding).
   *
   * @param {File} file
   * @param {{ autoplay?: boolean }} [opts]
   * @returns {Promise<void>}
   */
  async load(file, opts = {}) {
    this._bind();
    this.release();
    this.file = file;
    this.objectUrl = URL.createObjectURL(file);

    const meta = new Promise((resolve, reject) => {
      const cleanup = () => {
        this.video.removeEventListener('loadedmetadata', onMeta);
        this.video.removeEventListener('error', onErr);
      };
      const onMeta = () => {
        cleanup();
        resolve();
      };
      const onErr = () => {
        cleanup();
        const info = this.errorInfo();
        reject(Object.assign(new Error(info?.message || '媒体加载失败'), { code: info?.code ?? -1 }));
      };
      this.video.addEventListener('loadedmetadata', onMeta, { once: true });
      this.video.addEventListener('error', onErr, { once: true });
    });

    this.video.src = this.objectUrl;
    this.video.load();
    this.emit('loadstart');
    await meta;
    delete this.video.dataset.failed;
    if (opts.autoplay !== false) {
      // Autoplay failures are reported, never fatal: the UI shows a paused state.
      await this.play({ quiet: true });
    }
  }

  /** Revoke the previous object URL and reset the element. */
  release() {
    if (this.objectUrl) {
      const stale = this.objectUrl;
      this.objectUrl = null;
      try {
        this.video.removeAttribute('src');
        this.video.load();
      } finally {
        URL.revokeObjectURL(stale);
      }
    }
    this.file = null;
  }

  /**
   * @param {{ quiet?: boolean }} [opts]
   * @returns {Promise<boolean>} true when playback started
   */
  async play(opts = {}) {
    try {
      await this.video.play();
      return true;
    } catch (err) {
      if (!opts.quiet) throw err;
      return false;
    }
  }

  pause() {
    this.video.pause();
  }

  async togglePlay() {
    if (this.video.paused) return this.play({ quiet: true });
    this.pause();
    return false;
  }

  /** Stop and rewind to the first frame. */
  stop() {
    this.video.pause();
    try {
      this.video.currentTime = 0;
    } catch {
      /* seeking before metadata is harmless */
    }
  }

  /**
   * @param {number} seconds
   */
  seek(seconds) {
    if (!Number.isFinite(seconds)) return;
    this.video.currentTime = seconds;
  }

  get duration() {
    const d = this.video.duration;
    return Number.isFinite(d) ? d : 0;
  }

  get currentTime() {
    return this.video.currentTime || 0;
  }

  get paused() {
    return this.video.paused;
  }

  get ended() {
    return this.video.ended;
  }

  get hasMedia() {
    return Boolean(this.objectUrl);
  }

  /**
   * @param {number} value 0..1
   */
  setVolume(value) {
    this.video.volume = Math.min(1, Math.max(0, value));
    if (this.video.volume > 0 && this.video.muted) this.video.muted = false;
  }

  get volume() {
    return this.video.volume;
  }

  /**
   * @param {boolean} muted
   */
  setMuted(muted) {
    this.video.muted = Boolean(muted);
  }

  get muted() {
    return this.video.muted;
  }

  /** @param {number} rate */
  setRate(rate) {
    this.video.playbackRate = rate;
  }

  get rate() {
    return this.video.playbackRate;
  }

  /** @param {boolean} loop */
  setLoop(loop) {
    this.video.loop = Boolean(loop);
  }

  get loop() {
    return this.video.loop;
  }

  /**
   * Audio tracks exposed by the platform. Chromium 138 does not implement
   * `HTMLMediaElement.audioTracks`, so this is frequently an empty array — the
   * UI must say so rather than invent tracks.
   *
   * @returns {{ length: number, items: { id: string, label: string, language: string, enabled: boolean }[] }}
   */
  audioTracks() {
    const list = /** @type {any} */ (this.video).audioTracks;
    if (!list || typeof list.length !== 'number') return { length: 0, items: [] };
    const items = [];
    for (let i = 0; i < list.length; i += 1) {
      const t = list[i];
      items.push({
        id: String(i),
        label: t.label || t.language || `音轨 ${i + 1}`,
        language: t.language || '',
        enabled: Boolean(t.enabled),
      });
    }
    return { length: list.length, items };
  }

  /**
   * Enable exactly one audio track by index.
   * @param {number} index
   * @returns {boolean} whether the platform honoured the request
   */
  setAudioTrack(index) {
    const list = /** @type {any} */ (this.video).audioTracks;
    if (!list) return false;
    for (let i = 0; i < list.length; i += 1) list[i].enabled = i === Number(index);
    this.emit('trackchange', { kind: 'audio', index: Number(index) });
    return true;
  }

  /** Small capability report surfaced in the UI. */
  capabilities() {
    return {
      fullscreen: Boolean(document.fullscreenEnabled ?? document.webkitFullscreenEnabled),
      audioTracksApi: Boolean(/** @type {any} */ (this.video).audioTracks),
      textTracks: typeof this.video.addTextTrack === 'function',
    };
  }
}
