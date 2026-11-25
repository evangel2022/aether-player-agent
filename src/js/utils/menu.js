/**
 * Popover menu manager.
 *
 * One menu may be open at a time. Menus are anchored above the control that
 * triggered them, clamped into the window, and dismissed by outside click or
 * Escape. Keeping this generic means every secondary feature (rate, subtitles,
 * audio tracks, more) shares identical behaviour and keyboard handling.
 */

export class MenuManager {
  /**
   * @param {{
   *   layer: HTMLElement,
   *   onOpenChange?: (id: string|null) => void,
   * }} opts
   */
  constructor({ layer, onOpenChange }) {
    this.layer = layer;
    this.onOpenChange = onOpenChange || (() => {});
    /** @type {string|null} */
    this.activeId = null;
    /** @type {HTMLElement|null} */
    this.trigger = null;
    /** @type {HTMLElement|null} */
    this.panel = null;

    this._onDocPointer = (event) => {
      if (!this.activeId) return;
      const target = /** @type {Node} */ (event.target);
      if (this.panel?.contains(target) || this.trigger?.contains(target)) return;
      this.close();
    };
    this._onKey = (event) => {
      if (!this.activeId) return;
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        this.close({ restoreFocus: true });
        return;
      }
      if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
        event.preventDefault();
        this._moveFocus(event.key === 'ArrowDown' ? 1 : -1);
        return;
      }
      if (event.key === 'Enter' || event.key === ' ') {
        const focused = document.activeElement;
        if (focused instanceof HTMLElement && this.panel?.contains(focused) && focused.getAttribute('role') === 'menuitem' && !focused.hasAttribute('disabled')) {
          event.preventDefault();
          focused.click();
        }
      }
    };
    this._onResize = () => this.reposition();
  }

  get isOpen() {
    return this.activeId !== null;
  }

  /**
   * @param {string} id
   * @param {HTMLElement} panel
   * @param {HTMLElement} trigger
   * @param {{ focusFirst?: boolean }} [opts]
   */
  open(id, panel, trigger, opts = {}) {
    if (this.activeId === id) {
      this.close();
      return;
    }
    this.close({ silent: true });
    this.activeId = id;
    this.panel = panel;
    this.trigger = trigger;
    this.layer.hidden = false;
    panel.hidden = false;
    trigger.setAttribute('aria-expanded', 'true');
    this.reposition();
    document.addEventListener('pointerdown', this._onDocPointer, true);
    document.addEventListener('keydown', this._onKey, true);
    window.addEventListener('resize', this._onResize);
    if (opts.focusFirst !== false) {
      const first = panel.querySelector('[role="menuitem"]:not([disabled])');
      if (first instanceof HTMLElement) first.focus({ preventScroll: true });
    }
    this.onOpenChange(id);
  }

  /** @param {{ restoreFocus?: boolean, silent?: boolean }} [opts] */
  close(opts = {}) {
    const { restoreFocus = false, silent = false } = opts;
    const had = this.activeId !== null;
    if (this.panel) this.panel.hidden = true;
    if (this.trigger) {
      this.trigger.setAttribute('aria-expanded', 'false');
      if (restoreFocus) this.trigger.focus({ preventScroll: true });
    }
    this.activeId = null;
    this.panel = null;
    this.trigger = null;
    this.layer.hidden = true;
    document.removeEventListener('pointerdown', this._onDocPointer, true);
    document.removeEventListener('keydown', this._onKey, true);
    window.removeEventListener('resize', this._onResize);
    if (!silent && had) this.onOpenChange(null);
  }

  /** Re-anchor the open panel above its trigger, clamped to the window. */
  reposition() {
    if (!this.panel || !this.trigger) return;
    const layerRect = this.layer.getBoundingClientRect();
    const triggerRect = this.trigger.getBoundingClientRect();
    this.panel.style.visibility = 'hidden';
    this.panel.style.left = '0px';
    this.panel.style.top = '0px';
    const panelRect = this.panel.getBoundingClientRect();
    const margin = 10;
    const gap = 10;

    let left = triggerRect.left + triggerRect.width / 2 - panelRect.width / 2 - layerRect.left;
    left = Math.min(Math.max(margin, left), layerRect.width - panelRect.width - margin);

    let top = triggerRect.top - panelRect.height - gap - layerRect.top;
    if (top < margin) {
      // Not enough room above (short window): anchor below the trigger instead.
      top = Math.min(triggerRect.bottom + gap - layerRect.top, layerRect.height - panelRect.height - margin);
    }
    if (top < margin) top = margin;

    this.panel.style.left = `${Math.round(left)}px`;
    this.panel.style.top = `${Math.round(top)}px`;
    this.panel.style.visibility = '';
  }

  /** @param {1|-1} direction */
  _moveFocus(direction) {
    if (!this.panel) return;
    const items = [...this.panel.querySelectorAll('[role="menuitem"]:not([disabled]):not([aria-disabled="true"])')];
    if (items.length === 0) return;
    const active = document.activeElement;
    const idx = items.indexOf(/** @type {Element} */ (active));
    const next = idx === -1 ? (direction === 1 ? 0 : items.length - 1) : (idx + direction + items.length) % items.length;
    /** @type {HTMLElement} */ (items[next]).focus({ preventScroll: true });
  }
}

/**
 * Small DOM helper for building menu nodes without innerHTML templating.
 *
 * @param {string} tag
 * @param {Record<string, string|boolean|undefined>} [attrs]
 * @param {(Node|string)[]} [children]
 * @returns {HTMLElement}
 */
export function h(tag, attrs = {}, children = []) {
  const el = document.createElement(tag);
  for (const [key, value] of Object.entries(attrs)) {
    if (value === undefined || value === false || value === null) continue;
    if (value === true) el.setAttribute(key, '');
    else el.setAttribute(key, String(value));
  }
  for (const child of children) {
    el.append(typeof child === 'string' ? document.createTextNode(child) : child);
  }
  return el;
}

/** Inline SVG check mark reused by every menu. */
export function checkIcon() {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('aria-hidden', 'true');
  const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
  path.setAttribute('d', 'M5 12.5l4.2 4.2L19 7');
  svg.append(path);
  return svg;
}
