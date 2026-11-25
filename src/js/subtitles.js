/**
 * SubtitleController — real subtitle loading for the browser demo.
 *
 * Supported today (and honestly labelled in the UI):
 *   - external `.vtt` (loaded as-is)
 *   - external `.srt` (converted to WebVTT in memory with srtToVtt)
 *   - auto-detection of a same-basename sidecar next to the demo fixtures
 *
 * Not supported by browsers and therefore not faked:
 *   - subtitle streams embedded inside MKV/MP4 containers
 *
 * The track is always the single track managed by this controller: adding one
 * removes the previous, so the menu state maps 1:1 to what is on screen.
 */

import { srtToVtt, splitFileName } from './utils/time.js';

const VTT_MIME = 'text/vtt; charset=utf-8';

export class SubtitleController {
  /**
   * @param {HTMLVideoElement} video
   * @param {{ onChange?: (state: SubtitleState) => void, note?: (msg: string) => void }} [opts]
   */
  constructor(video, opts = {}) {
    this.video = video;
    this.onChange = opts.onChange || (() => {});
    this.note = opts.note || (() => {});
    /** @type {{ name: string, kind: 'vtt'|'srt'|'sidecar', url: string, cues: number }|null} */
    this.current = null;
    /** @type {HTMLTrackElement|null} */
    this.trackEl = null;
    this._enabled = true;
  }

  get isLoaded() {
    return this.current !== null;
  }

  get isEnabled() {
    const track = this._textTrack();
    return Boolean(track && track.mode === 'hidden');
  }

  _textTrack() {
    return this.video.textTracks?.[0] ?? null;
  }

  /** @returns {SubtitleState} */
  state() {
    const track = this._textTrack();
    return {
      loaded: Boolean(this.current),
      name: this.current?.name ?? '',
      kind: this.current?.kind ?? '',
      enabled: Boolean(track && track.mode === 'hidden'),
      cues: track?.cues?.length ?? this.current?.cues ?? 0,
      activeCue: this._activeCueText(),
    };
  }

  _activeCueText() {
    const track = this._textTrack();
    if (!track || track.mode !== 'hidden' || !track.activeCues) return '';
    const texts = [];
    for (let i = 0; i < track.activeCues.length; i += 1) {
      const cue = track.activeCues[i];
      if ('text' in cue) texts.push(cue.text);
    }
    return texts.join('\n');
  }

  _emit() {
    this.onChange(this.state());
  }

  _resetTrack() {
    if (this.trackEl) {
      this.trackEl.remove();
      this.trackEl = null;
    }
    if (this.current?.url) {
      URL.revokeObjectURL(this.current.url);
    }
    this.current = null;
  }

  /**
   * Normalise SRT text into WebVTT. Falls back to the original text when no cue
   * could be parsed so that a malformed file surfaces as "0 条字幕" rather than
   * a silent no-op.
   *
   * @param {string} text
   * @returns {{ vtt: string, cues: number }}
   */
  static toVtt(text) {
    const vtt = srtToVtt(text);
    const cues = (vtt.match(/-->/g) || []).length;
    return { vtt: cues > 0 ? vtt : `WEBVTT\n\n${text}`, cues };
  }

  /**
   * Load subtitles from a File.
   * @param {File} file
   * @returns {Promise<SubtitleState>}
   */
  async loadFile(file) {
    const { ext, stem } = splitFileName(file.name);
    if (ext !== 'vtt' && ext !== 'srt') {
      throw new Error(`不支持的字幕格式 “.${ext || '未知'}”，请使用 .vtt 或 .srt`);
    }
    const raw = await file.text();
    let vttText = raw;
    let cues = (raw.match(/-->/g) || []).length;
    if (ext === 'srt') {
      const converted = SubtitleController.toVtt(raw);
      vttText = converted.vtt;
      cues = converted.cues;
    }
    this.attach(vttText, { name: file.name, kind: ext, cues: cues || 0, stem });
    return this.state();
  }

  /**
   * Register a WebVTT document as the active subtitle track.
   *
   * @param {string} vttText
   * @param {{ name: string, kind: 'vtt'|'srt'|'sidecar', cues: number, stem?: string }} meta
   */
  attach(vttText, meta) {
    this._resetTrack();
    const blob = new Blob([vttText], { type: VTT_MIME });
    const url = URL.createObjectURL(blob);
    const track = document.createElement('track');
    track.kind = 'subtitles';
    track.label = meta.name;
    track.srclang = 'zh';
    track.src = url;
    if (this._enabled) track.default = true;
    this.video.append(track);
    this.trackEl = track;
    this.current = { name: meta.name, kind: meta.kind, url, cues: meta.cues, stem: meta.stem };

    const textTrack = this.video.textTracks[this.video.textTracks.length - 1];
    if (textTrack) {
      // `hidden` (not `showing`) keeps the track's cues available for
      // SubtitleOverlay to mirror while suppressing the browser's native
      // viewport-sized cue box. `mode='hidden'` still parses cues and fires
      // cuechange, so this is observable, not a no-op.
      textTrack.mode = this._enabled ? 'hidden' : 'disabled';
      textTrack.addEventListener('cuechange', () => this._emit());
    }
    this._emit();
  }

  /** @private */
  _applyMode() {
    const track = this._textTrack();
    if (!track) return;
    track.mode = this._enabled ? 'hidden' : 'disabled';
  }

  /**
   * Look for a same-basename sidecar inside the bundled demo fixture folder.
   * Only applies when the opened file name matches a shipped fixture; this is
   * exactly what a "the .srt sits next to the movie" workflow feels like, while
   * staying within what a browser is allowed to do (no filesystem scanning).
   *
   * @param {File} mediaFile
   * @param {string} [dir] directory relative to the app root
   * @returns {Promise<{ name: string, text: string, ext: string }|null>}
   */
  static async detectSidecar(mediaFile, dir = 'test-media') {
    const { stem } = splitFileName(mediaFile.name);
    if (!stem) return null;
    for (const ext of ['vtt', 'srt']) {
      const url = new URL(`${dir}/${encodeURIComponent(stem)}.${ext}`, document.baseURI);
      try {
        const res = await fetch(url, { method: 'GET' });
        if (!res.ok) continue;
        const text = await res.text();
        if (text.includes('-->')) return { name: `${stem}.${ext}`, text, ext };
      } catch {
        /* network-less or missing file: just continue */
      }
    }
    return null;
  }

  /** @param {boolean} enabled */
  setEnabled(enabled) {
    this._enabled = Boolean(enabled);
    this._applyMode();
    this._emit();
  }

  toggle() {
    if (!this.isLoaded) return false;
    this.setEnabled(!this.isEnabled);
    return this.isEnabled;
  }

  /** Remove the loaded subtitle entirely. */
  clear() {
    this._resetTrack();
    this._enabled = true;
    this._emit();
  }
}

/**
 * @typedef {Object} SubtitleState
 * @property {boolean} loaded
 * @property {string} name
 * @property {string} kind
 * @property {boolean} enabled
 * @property {number} cues
 * @property {string} activeCue
 */
