/**
 * Keyboard shortcut guard.
 *
 * Two regressions are pinned here:
 *
 *   PH2-2 WP1    -- the keydown handler was gated by a bare `engine.hasMedia` check. In native
 *                   mode the page owns no <video>, so that flag is permanently false and every
 *                   unmodified playback key (space, arrows, M/F/S/L/C) was discarded even while
 *                   libmpv was playing. Only ESC and Ctrl/Meta combinations got through.
 *
 *   PH2-2 WP1-R1 -- after that gate was fixed, handleShortcut()'s native branches still issued
 *                   engine commands with nothing loaded, so SPACE drove the player from Idle to
 *                   Paused. statusHasMedia() cannot be used as the new gate: it trusts
 *                   `sawFileLoaded`, which survives stop() and a page reload, so an Idle engine
 *                   still reports "has media".
 *
 * `keyboardGateAllows` mirrors the keydown gate in main.js exactly. `nativeMediaReady` is
 * extracted from main.js source, because that module has DOM side effects and cannot be
 * imported under node.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

import { canActOnMedia } from '../../src/js/utils/media-guard.js';

const here = dirname(fileURLToPath(import.meta.url));
const MAIN_JS = join(here, '..', '..', 'src', 'js', 'main.js');

/**
 * Reproduces the early-return condition from main.js's keydown handler.
 *
 * @param {{ isNative: boolean, hasMedia: boolean, key?: string, ctrlKey?: boolean, metaKey?: boolean, menuOpen?: boolean }} ctx
 * @returns {boolean} true when the handler allows the key through
 */
function keyboardGateAllows({ isNative, hasMedia, key = ' ', ctrlKey = false, metaKey = false, menuOpen = false }) {
  const blocked = !canActOnMedia({ isNative, hasMedia }) && !ctrlKey && !metaKey && key !== 'Escape';
  if (blocked) {
    // The production guard only swallows the key when no menu is open; an open menu still
    // needs its own Escape/arrow handling.
    return menuOpen;
  }
  return true;
}

/** Builds a nativeMediaReady bound later to a fake nativeControl. */
function loadNativeMediaReady() {
  const src = readFileSync(MAIN_JS, 'utf8');
  const match = src.match(/export function nativeMediaReady\(\) \{[\s\S]*?\n\}/);
  assert.ok(match, 'nativeMediaReady() must exist in src/js/main.js and be exported');
  // eslint-disable-next-line no-new-func
  const factory = new Function('nativeControl', `${match[0].replace('export ', '')}\nreturn nativeMediaReady;`);
  return (control) => factory(control);
}

const makeReady = loadNativeMediaReady();
/** @param {any} lastStatus */
const ready = (lastStatus) => makeReady({ lastStatus })();

/* =========================================================================
   WP1 -- the keydown gate
   ========================================================================= */

test('native mode + no page media: playback keys reach the handler', () => {
  // Exact combination that used to swallow every shortcut.
  assert.equal(keyboardGateAllows({ isNative: true, hasMedia: false, key: ' ' }), true);
  assert.equal(keyboardGateAllows({ isNative: true, hasMedia: false, key: 'ArrowLeft' }), true);
});

test('native mode: every unmodified playback key is allowed', () => {
  for (const key of [' ', 'ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'm', 'M', 'f', 'F', 's', 'S', 'l', 'L', 'c', 'C']) {
    assert.equal(keyboardGateAllows({ isNative: true, hasMedia: false, key }), true, `key "${key}" must pass in native mode`);
  }
});

test('native mode + status reports media: playback keys still allowed', () => {
  assert.equal(keyboardGateAllows({ isNative: true, hasMedia: true, key: ' ' }), true);
});

test('browser mode + no media: playback keys stay blocked', () => {
  for (const key of [' ', 'ArrowLeft', 'ArrowUp', 'm', 'f', 's', 'l', 'c']) {
    assert.equal(keyboardGateAllows({ isNative: false, hasMedia: false, key }), false, `key "${key}" must stay blocked in browser mode`);
  }
});

test('browser mode + media: playback keys allowed', () => {
  assert.equal(keyboardGateAllows({ isNative: false, hasMedia: true, key: ' ' }), true);
  assert.equal(keyboardGateAllows({ isNative: false, hasMedia: true, key: 'ArrowRight' }), true);
});

test('Escape passes even with no media and no menu', () => {
  assert.equal(keyboardGateAllows({ isNative: false, hasMedia: false, key: 'Escape' }), true);
  assert.equal(keyboardGateAllows({ isNative: true, hasMedia: false, key: 'Escape' }), true);
});

test('Ctrl combinations pass with no media', () => {
  assert.equal(keyboardGateAllows({ isNative: false, hasMedia: false, key: 'o', ctrlKey: true }), true);
  assert.equal(keyboardGateAllows({ isNative: true, hasMedia: false, key: 'o', ctrlKey: true }), true);
});

test('Meta combinations pass with no media', () => {
  assert.equal(keyboardGateAllows({ isNative: false, hasMedia: false, key: 'o', metaKey: true }), true);
});

test('an open menu still lets keys through to resolveShortcut in browser mode', () => {
  assert.equal(keyboardGateAllows({ isNative: false, hasMedia: false, key: 'ArrowDown', menuOpen: true }), true);
});

test('menu-open does not make the gate depend on native mode', () => {
  assert.equal(
    keyboardGateAllows({ isNative: false, hasMedia: false, menuOpen: true }),
    keyboardGateAllows({ isNative: true, hasMedia: false, menuOpen: true }),
  );
});

test('the gate delegates to canActOnMedia rather than re-deriving media state', () => {
  assert.equal(canActOnMedia({ isNative: true, hasMedia: false }), true);
  assert.equal(canActOnMedia({ isNative: false, hasMedia: false }), false);
  assert.equal(keyboardGateAllows({ isNative: true, hasMedia: false }), true);
  assert.equal(keyboardGateAllows({ isNative: false, hasMedia: false }), false);
});

/* =========================================================================
   WP1-R1 -- the native no-media gate inside handleShortcut
   ========================================================================= */

test('Idle engine is NOT ready, even when stale sawFileLoaded flags survive', () => {
  // The exact combination that let SPACE drive Idle -> Paused.
  assert.equal(ready({ state: 'Idle', sawFileLoaded: true, sawFirstFrame: true }), false);
});

test('Idle engine without any flags is NOT ready', () => {
  assert.equal(ready({ state: 'Idle' }), false);
  assert.equal(ready({ state: 'idle' }), false);
});

test('a failed load is NOT ready', () => {
  assert.equal(ready({ state: 'Failed', sawFileLoaded: true }), false);
});

test('every state that holds a file IS ready', () => {
  for (const state of ['Opening', 'Loaded', 'FirstFrame', 'Playing', 'Paused', 'Ended', 'Stopped']) {
    assert.equal(ready({ state }), true, `state "${state}" must be ready`);
  }
});

test('state matching is case-insensitive', () => {
  assert.equal(ready({ state: 'PLAYING' }), true);
  assert.equal(ready({ state: 'Idle' }), false);
  assert.equal(ready({ state: 'paused' }), true);
});

test('no status at all is NOT ready', () => {
  assert.equal(makeReady({ lastStatus: null })(), false);
  assert.equal(makeReady(undefined)(), false);
});

test('status without a state is NOT ready', () => {
  assert.equal(ready({}), false);
  assert.equal(ready({ state: null }), false);
  assert.equal(ready({ state: '' }), false);
});

test('the gate disagrees with statusHasMedia exactly on the Idle-with-stale-flags case', async () => {
  const { statusHasMedia } = await import('../../src/js/native-mode.js');
  const stale = { state: 'Idle', sawFileLoaded: true, sawFirstFrame: true };

  // statusHasMedia says "has media"; the guard must say otherwise. If these ever agree, the
  // regression is back.
  assert.equal(statusHasMedia(stale), true);
  assert.equal(ready(stale), false);
});

test('handleShortcut keeps media-free actions runnable with no media', () => {
  // Documents the allow-list: these must not be blocked by the new gate, otherwise a user with
  // an empty player could not open a file, leave fullscreen, or adjust volume.
  const src = readFileSync(MAIN_JS, 'utf8');
  const match = src.match(/const MEDIA_FREE_ACTIONS = new Set\(\[([^\]]*)\]\)/);
  assert.ok(match, 'MEDIA_FREE_ACTIONS allow-list must exist');
  const actions = match[1].split(',').map((s) => s.trim().replace(/^'|'$/g, '')).filter(Boolean);

  for (const required of ['open', 'escape', 'fullscreen', 'mute', 'volUp', 'volDown']) {
    assert.ok(actions.includes(required), `"${required}" must stay usable with no media`);
  }
  // Playback keys must NOT be in the allow-list.
  for (const forbidden of ['playPause', 'seekBack', 'seekForward', 'screenshot', 'loop']) {
    assert.ok(!actions.includes(forbidden), `"${forbidden}" must require media`);
  }
});
