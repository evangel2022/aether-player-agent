import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  resolveShortcut,
  isEditableTarget,
  stepVolume,
  SHORTCUT_HELP,
} from '../../src/js/shortcuts.js';

const key = (k, mods = {}) => ({ key: k, ctrlKey: false, metaKey: false, altKey: false, shiftKey: false, ...mods });

test('core playback keys map to actions', () => {
  assert.equal(resolveShortcut(key(' ')), 'playPause');
  assert.equal(resolveShortcut(key('ArrowLeft')), 'seekBack');
  assert.equal(resolveShortcut(key('ArrowRight')), 'seekForward');
  assert.equal(resolveShortcut(key('ArrowUp')), 'volUp');
  assert.equal(resolveShortcut(key('ArrowDown')), 'volDown');
  assert.equal(resolveShortcut(key('m')), 'mute');
  assert.equal(resolveShortcut(key('M')), 'mute');
  assert.equal(resolveShortcut(key('f')), 'fullscreen');
  assert.equal(resolveShortcut(key('Escape')), 'escape');
});

test('letters case-insensitively map for extra actions', () => {
  assert.equal(resolveShortcut(key('s')), 'screenshot');
  assert.equal(resolveShortcut(key('L')), 'loop');
  assert.equal(resolveShortcut(key('c')), 'cycleSubtitles');
});

test('Ctrl/Cmd+O opens files', () => {
  assert.equal(resolveShortcut(key('o', { ctrlKey: true })), 'open');
  assert.equal(resolveShortcut(key('O', { metaKey: true })), 'open');
});

test('unmapped and modified keys are ignored', () => {
  assert.equal(resolveShortcut(key('x')), null);
  assert.equal(resolveShortcut(key('m', { ctrlKey: true })), null);
  assert.equal(resolveShortcut(key(' ', { altKey: true })), null);
});

test('typing in inputs never triggers shortcuts', () => {
  for (const tag of ['INPUT', 'TEXTAREA', 'SELECT']) {
    for (const k of [' ', 'm', 'f', 'ArrowLeft', 'ArrowUp', 's']) {
      assert.equal(resolveShortcut(key(k), { tagName: tag }), null, `${tag} + ${k}`);
    }
  }
});

test('contenteditable regions are treated as editable', () => {
  assert.equal(isEditableTarget('DIV', true), true);
  assert.equal(isEditableTarget('DIV', false), false);
  assert.equal(resolveShortcut(key(' '), { tagName: 'DIV', isContentEditable: true }), null);
});

test('Ctrl+O still works while an input has focus', () => {
  assert.equal(resolveShortcut(key('o', { ctrlKey: true }), { tagName: 'INPUT' }), 'open');
});

test('open menus suppress all shortcuts except Escape', () => {
  assert.equal(resolveShortcut(key(' '), { menuOpen: true }), null);
  assert.equal(resolveShortcut(key('ArrowLeft'), { menuOpen: true }), null);
  assert.equal(resolveShortcut(key('m'), { menuOpen: true }), null);
  assert.equal(resolveShortcut(key('Escape'), { menuOpen: true }), 'escape');
});

test('stepVolume moves by 5% and clamps', () => {
  assert.equal(stepVolume(0.8, 1), 0.85);
  assert.equal(stepVolume(0.8, -1), 0.75);
  assert.equal(stepVolume(1, 1), 1);
  assert.equal(stepVolume(0, -1), 0);
  assert.equal(stepVolume(NaN, 1), 0.05);
});

test('shortcut help covers the required keys', () => {
  const keys = SHORTCUT_HELP.map(([k]) => k).join(' ');
  for (const expected of ['Space', '←', '→', '↑', '↓', 'M', 'F', 'ESC']) {
    assert.ok(keys.includes(expected), `help is missing ${expected}`);
  }
});
