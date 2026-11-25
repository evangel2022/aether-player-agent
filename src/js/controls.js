/**
 * Control bar controller.
 *
 * Owns the hover-to-show / idle-to-hide behaviour of the floating bar:
 *   - visible while the pointer is over the window
 *   - auto-hides after IDLE_MS of no pointer/keyboard activity *while playing*
 *   - never hides while paused, while a menu is open, during a drag, or while
 *     focus is on a control inside the bar (keyboard users must not lose it)
 */

export const IDLE_MS = 2600;
const REVEAL_EVENT_THROTTLE_MS = 40;

export class ControlsController {
  /**
   * @param {{
   *   root: HTMLElement,
   *   bar: HTMLElement,
   *   titlebar: HTMLElement,
   *   isPlaying: () => boolean,
   *   isMenuOpen: () => boolean,
   *   isDragging: () => boolean,
   *   idleMs?: number,
   * }} opts
   */
  constructor(opts) {
    this.root = opts.root;
    this.bar = opts.bar;
    this.titlebar = opts.titlebar;
    this.isPlaying = opts.isPlaying;
    this.isMenuOpen = opts.isMenuOpen;
    this.isDragging = opts.isDragging;
    this.idleMs = opts.idleMs ?? IDLE_MS;

    /** @type {number|null} */
    this.timer = null;
    this.visible = true;
    this._lastReveal = 0;
    /** @type {(() => void)[]} */
    this._teardown = [];

    this._listen();
  }

  _listen() {
    const on = (target, type, handler, options) => {
      target.addEventListener(type, handler, options);
      this._teardown.push(() => target.removeEventListener(type, handler, options));
    };

    const activity = (event) => {
      if (event.type === 'pointermove') {
        const now = performance.now();
        if (now - this._lastReveal < REVEAL_EVENT_THROTTLE_MS) {
          this.scheduleHide();
          return;
        }
        this._lastReveal = now;
      }
      this.reveal();
    };

    on(this.root, 'pointermove', activity);
    on(this.root, 'pointerdown', activity);
    on(this.root, 'pointerenter', activity);
    on(this.root, 'focusin', () => this.reveal());
    on(window, 'keydown', () => this.reveal(), true);
    on(this.root, 'pointerleave', () => this.scheduleHide(true));
    on(this.bar, 'pointerenter', () => this.pin('bar-enter'));
    on(this.bar, 'pointerleave', () => this.unpin('bar-enter'));
    on(this.bar, 'focusin', () => this.pin('bar-focus'));
    on(this.bar, 'focusout', (event) => {
      const next = /** @type {Event} */ (event);
      const related = /** @type {any} */ (next).relatedTarget;
      if (!related || !this.bar.contains(related)) this.unpin('bar-focus');
    });

    this.reveal();
  }

  /** @type {Set<string>} */
  pins = new Set();

  /** @param {string} reason */
  pin(reason) {
    this.pins.add(reason);
    this.reveal();
  }

  /** @param {string} reason */
  unpin(reason) {
    this.pins.delete(reason);
    this.scheduleHide();
  }

  /** Make the bar visible and restart the idle countdown. */
  reveal() {
    this._clearTimer();
    if (!this.visible) {
      this.visible = true;
      this.root.classList.remove('controls-hidden');
    }
    this.scheduleHide();
  }

  /** @param {boolean} [pointerLeftWindow] */
  scheduleHide(pointerLeftWindow = false) {
    this._clearTimer();
    if (!this.isPlaying()) return;
    if (this.isMenuOpen() || this.isDragging() || this.pins.size > 0) return;
    const delay = pointerLeftWindow ? 500 : this.idleMs;
    this.timer = window.setTimeout(() => this._maybeHide(), delay);
  }

  _maybeHide() {
    this.timer = null;
    if (!this.isPlaying()) return;
    if (this.isMenuOpen() || this.isDragging() || this.pins.size > 0) return;
    const active = document.activeElement;
    if (active && this.bar.contains(active)) return;
    this.visible = false;
    this.root.classList.add('controls-hidden');
  }

  /** Force a state; used when playback pauses (bar must stay). */
  forceShow() {
    this.reveal();
  }

  _clearTimer() {
    if (this.timer !== null) {
      window.clearTimeout(this.timer);
      this.timer = null;
    }
  }

  /**
   * Measured opacity of the bar — the E2E suite asserts on this rather than on
   * a class name so that the CSS transition is also verified.
   * @returns {number}
   */
  opacity() {
    return Number(getComputedStyle(this.bar.closest('.controls') || this.bar).opacity);
  }

  destroy() {
    this._clearTimer();
    for (const off of this._teardown) off();
    this._teardown = [];
  }
}
