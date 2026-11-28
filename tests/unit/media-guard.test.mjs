/**
 * Media-dependent control guard.
 *
 * Regression under test (PH2-1d-R1): the audio-track menu used a bare `engine.hasMedia`
 * check. In native mode the page has no <video> element, so that flag is always false and
 * the menu could never open -- the click was swallowed with no feedback.
 *
 * The fix routes the decision through canActOnMedia(), and these assertions pin both halves:
 * native mode must act, and browser mode must keep its old behaviour.
 */

import test from 'node:test';
import assert from 'node:assert/strict';

import { canActOnMedia } from '../../src/js/utils/media-guard.js';

test('native mode acts even though the page has no media element', () => {
  // This is the exact combination that used to block the track menu.
  assert.equal(canActOnMedia({ isNative: true, hasMedia: false }), true);
});

test('native mode acts when a status happens to report media', () => {
  assert.equal(canActOnMedia({ isNative: true, hasMedia: true }), true);
});

test('browser mode still blocks when no media is loaded', () => {
  // Preserved pre-existing behaviour: clicking the control before opening a file is a no-op.
  assert.equal(canActOnMedia({ isNative: false, hasMedia: false }), false);
});

test('browser mode acts once media is loaded', () => {
  assert.equal(canActOnMedia({ isNative: false, hasMedia: true }), true);
});

test('treats a truthy non-boolean isNative as native', () => {
  // The callers pass isNative() directly; keep the contract tolerant of a truthy result.
  assert.equal(canActOnMedia({ isNative: 1, hasMedia: false }), true);
});

test('treats undefined/false hasMedia as "no media" in browser mode', () => {
  assert.equal(canActOnMedia({ isNative: false, hasMedia: undefined }), false);
  assert.equal(canActOnMedia({ isNative: false, hasMedia: 0 }), false);
});

test('the guard does not mutate its argument', () => {
  const state = Object.freeze({ isNative: true, hasMedia: false });
  assert.equal(canActOnMedia(state), true);
  assert.deepEqual(state, { isNative: true, hasMedia: false });
});
