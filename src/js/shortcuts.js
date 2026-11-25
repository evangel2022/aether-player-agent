/**
 * Keyboard shortcut mapping.
 *
 * This module is deliberately DOM-free: `resolveShortcut(eventLike, context)`
 * takes the fields it needs from an event and a context describing where focus
 * is and whether a popover/menu is open. That makes the guard rules — which the
 * product requirements are strict about — testable in isolation.
 */

/** @typedef {'playPause'|'seekBack'|'seekForward'|'volUp'|'volDown'|'mute'|'fullscreen'|'escape'|'open'|'screenshot'|'loop'|'cycleSubtitles'} ShortcutAction */

export const SEEK_STEP_SECONDS = 5;
export const VOLUME_STEP = 5;

const TAG_BLOCKLIST = new Set(['INPUT', 'TEXTAREA', 'SELECT', 'OPTION', 'BUTTON']);

/**
 * @param {string} tagName
 * @param {boolean} isContentEditable
 * @returns {boolean}
 */
export function isEditableTarget(tagName, isContentEditable = false) {
  if (isContentEditable) return true;
  return TAG_BLOCKLIST.has(String(tagName || '').toUpperCase());
}

/**
 * Resolve a keydown event-like object to a shortcut action.
 *
 * @param {{ key: string, ctrlKey?: boolean, metaKey?: boolean, altKey?: boolean, shiftKey?: boolean }} event
 * @param {{ tagName?: string, isContentEditable?: boolean, menuOpen?: boolean, hasMedia?: boolean }} [context]
 * @returns {ShortcutAction|null}
 */
export function resolveShortcut(event, context = {}) {
  const { tagName = 'BODY', isContentEditable = false, menuOpen = false } = context;
  const key = event.key;

  // Ctrl/Cmd shortcuts bind to the platform's own file dialog semantics and are
  // allowed even while an input has focus (they never conflict with typing).
  if ((event.ctrlKey || event.metaKey) && !event.altKey) {
    if (key === 'o' || key === 'O') return 'open';
    return null;
  }
  if (event.altKey) return null;

  // While a popover is open, only Escape is meaningful; the menu handles arrows
  // and Enter itself so they cannot leak into playback control.
  if (menuOpen) return key === 'Escape' ? 'escape' : null;

  // Never hijack typing.
  if (isEditableTarget(tagName, isContentEditable)) return null;

  switch (key) {
    case ' ':
    case 'Spacebar':
      return 'playPause';
    case 'ArrowLeft':
      return 'seekBack';
    case 'ArrowRight':
      return 'seekForward';
    case 'ArrowUp':
      return 'volUp';
    case 'ArrowDown':
      return 'volDown';
    case 'm':
    case 'M':
      return 'mute';
    case 'f':
    case 'F':
      return 'fullscreen';
    case 'Escape':
      return 'escape';
    case 's':
    case 'S':
      return 'screenshot';
    case 'l':
    case 'L':
      return 'loop';
    case 'c':
    case 'C':
      return 'cycleSubtitles';
    default:
      return null;
  }
}

/**
 * Compute the next volume after a Up/Down press.
 *
 * @param {number} current 0..1
 * @param {1|-1} direction +1 louder, -1 quieter
 * @param {number} [step] 0..1 step, defaults to VOLUME_STEP percent
 * @returns {number} 0..1, rounded to 2 decimals
 */
export function stepVolume(current, direction, step = VOLUME_STEP / 100) {
  const next = (Number.isFinite(current) ? current : 0) + direction * step;
  return Math.round(Math.min(1, Math.max(0, next)) * 100) / 100;
}

/** Ordered list surfaced in the UI's keyboard help. */
export const SHORTCUT_HELP = [
  ['Space', '播放 / 暂停'],
  ['←  /  →', '后退 / 前进 5 秒'],
  ['↑  /  ↓', '音量 增 / 减'],
  ['M', '静音切换'],
  ['F', '全屏切换'],
  ['双击画面', '进入全屏'],
  ['ESC', '退出全屏 / 关闭菜单'],
  ['S', '截图'],
  ['L', '循环播放'],
  ['Ctrl + O', '打开文件'],
];
