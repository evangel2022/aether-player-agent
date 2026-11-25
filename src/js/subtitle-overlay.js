/**
 * SubtitleOverlay — renders the active cue as DOM inside the stage.
 *
 * Why not rely on the native cue renderer? Browsers size the native cue box in
 * viewport units and pin it to the bottom of the media element, so at 720×480
 * the captions either hide behind the floating control bar or shrink to an
 * unreadable size. Rendering the active cue ourselves gives:
 *   - a fixed lift above the control bar (never covered),
 *   - a font size tied to the video height, not the viewport,
 *   - styling that matches the player instead of the OS default.
 *
 * The `<track>` element is still the source of truth: this class only mirrors
 * `activeCues`, so all subtitle parsing/conversion logic stays in
 * SubtitleController and the track's `mode` still means "subtitles on/off".
 */

export class SubtitleOverlay {
  /**
   * @param {{ stage: HTMLElement, video: HTMLVideoElement, bottomOffset?: number }} opts
   */
  constructor({ stage, video, bottomOffset = 96 }) {
    this.video = video;
    this.container = document.createElement('div');
    this.container.className = 'cue-overlay';
    this.container.setAttribute('aria-live', 'polite');
    this.container.style.setProperty('--cue-bottom', `${bottomOffset}px`);
    this.container.hidden = true;
    stage.append(this.container);
    /** @type {string} */
    this.lastText = '';
  }

  /** Show the given text, or hide the overlay when the text is empty. */
  /** @param {string} text */
  render(text) {
    const clean = String(text || '').trim();
    if (clean === this.lastText) {
      this.container.hidden = clean === '';
      return;
    }
    this.lastText = clean;
    if (!clean) {
      this.container.hidden = true;
      this.container.replaceChildren();
      return;
    }
    // Preserve line breaks from the cue without using innerHTML.
    const lines = clean.split('\n');
    const nodes = [];
    for (const line of lines) {
      const span = document.createElement('span');
      span.className = 'cue-overlay__line';
      span.textContent = line;
      nodes.push(span);
    }
    this.container.replaceChildren(...nodes);
    this.container.hidden = false;
  }

  /** Scale the caption size to the rendered video height. */
  syncScale() {
    const height = this.video.clientHeight || 0;
    const size = Math.round(Math.min(26, Math.max(14, height * 0.042)));
    this.container.style.setProperty('--cue-size', `${size}px`);
  }

  /**
   * Read the active cues of the first text track and mirror them.
   * @returns {string} the rendered text
   */
  sync() {
    this.syncScale();
    const track = this.video.textTracks?.[0];
    let text = '';
    if (track && track.mode === 'hidden' && track.activeCues && track.activeCues.length) {
      const parts = [];
      for (let i = 0; i < track.activeCues.length; i += 1) {
        const cue = track.activeCues[i];
        if ('text' in cue) parts.push(cue.text);
      }
      text = parts.join('\n');
    }
    this.render(text);
    return text;
  }

  get currentText() {
    return this.lastText;
  }

  destroy() {
    this.container.remove();
  }
}
