/**
 * Toast notifications — small, stacked, auto-dismissing.
 */

const DEFAULT_DURATION = 2600;

export class Toaster {
  /** @param {HTMLElement} host */
  constructor(host) {
    this.host = host;
    /** @type {HTMLElement[]} */
    this.items = [];
  }

  /**
   * @param {string} message
   * @param {{ tone?: 'ok'|'warn'|'err'|'info', duration?: number }} [opts]
   * @returns {HTMLElement}
   */
  show(message, opts = {}) {
    const { tone = 'info', duration = DEFAULT_DURATION } = opts;
    const el = document.createElement('div');
    el.className = `toast${tone === 'info' ? '' : ` toast--${tone}`}`;
    el.textContent = message;
    this.host.append(el);
    this.items.push(el);
    while (this.items.length > 3) {
      const oldest = this.items.shift();
      oldest?.remove();
    }
    window.setTimeout(() => this.dismiss(el), duration);
    return el;
  }

  /** @param {HTMLElement} el */
  dismiss(el) {
    const idx = this.items.indexOf(el);
    if (idx !== -1) this.items.splice(idx, 1);
    if (!el.isConnected) return;
    el.classList.add('is-leaving');
    window.setTimeout(() => el.remove(), 220);
  }

  /** @returns {string[]} currently visible messages */
  messages() {
    return this.items.map((el) => el.textContent || '');
  }
}
