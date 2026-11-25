import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { classifyFile, CONTAINER_NAMES, UNSUPPORTED_CONTAINERS, SUPPORTED_FORMATS_HINT } from '../../src/js/utils/mime-hints.js';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));

/** A stand-in for the browser's canPlayType: "probably" only for known-good types. */
function canPlayType(type) {
  const t = String(type).toLowerCase();
  if (t.startsWith('video/mp4') || t.startsWith('video/webm') || t.startsWith('audio/mpeg') || t.startsWith('audio/mp4') || t.startsWith('audio/wav') || t.startsWith('video/ogg')) return 'probably';
  return '';
}

const file = (name, type = '') => ({ name, type });

test('RealMedia files are refused with a named container', () => {
  for (const name of ['movie.rmvb', 'show.RMVB', 'clip.rm']) {
    const r = classifyFile(file(name), canPlayType);
    assert.equal(r.status, 'unsupported', name);
    assert.match(r.container, /RealMedia/);
    assert.match(r.reason, /RealMedia/);
  }
});

test('AVI is refused as unsupported', () => {
  const r = classifyFile(file('a.AVI'), canPlayType);
  assert.equal(r.status, 'unsupported');
  assert.match(r.container, /AVI/);
});

test('MP4 and WebM pass the gate', () => {
  assert.equal(classifyFile(file('a.mp4', 'video/mp4'), canPlayType).status, 'ok');
  assert.equal(classifyFile(file('a.webm', 'video/webm'), canPlayType).status, 'ok');
  assert.equal(classifyFile(file('a.m4a', 'audio/mp4'), canPlayType).status, 'ok');
});

test('MP4 is accepted even when the File carries no MIME type', () => {
  assert.equal(classifyFile(file('clip.mp4'), canPlayType).status, 'ok');
});

test('a conditional container the browser refuses is unsupported, one it accepts is ok', () => {
  assert.equal(classifyFile(file('a.mkv', 'video/x-matroska'), canPlayType).status, 'unsupported');
  assert.equal(classifyFile(file('a.mkv', 'video/x-matroska'), () => 'maybe').status, 'ok');
});

test('unknown extensions without a MIME type are left to the element', () => {
  assert.equal(classifyFile(file('mystery.bin'), canPlayType).status, 'unknown');
  assert.equal(classifyFile(file('noextension'), canPlayType).status, 'unknown');
});

test('a declared media MIME the browser rejects is unsupported', () => {
  const r = classifyFile(file('x.dat', 'video/x-msvideo'), canPlayType);
  assert.equal(r.status, 'unsupported');
  assert.match(r.reason, /不支持该媒体类型/);
});

test('canPlayType throwing does not crash classification', () => {
  const r = classifyFile(file('a.mp4', 'video/mp4'), () => {
    throw new Error('boom');
  });
  assert.ok(['unsupported', 'ok'].includes(r.status));
});

test('supported format hint names the containers the demo can play', () => {
  assert.match(SUPPORTED_FORMATS_HINT, /MP4/);
  assert.match(SUPPORTED_FORMATS_HINT, /WebM/);
});

test('container table covers the extensions users actually have', () => {
  for (const ext of ['rmvb', 'avi', 'mkv', 'mp4', 'webm']) {
    assert.ok(CONTAINER_NAMES[ext], ext);
  }
  assert.ok(UNSUPPORTED_CONTAINERS.has('rmvb'));
  assert.ok(UNSUPPORTED_CONTAINERS.has('avi'));
});

/* -------------------------------------------------------------------------- */
/* Source-level regression guards                                             */
/* -------------------------------------------------------------------------- */

function walk(dir, acc = []) {
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) walk(full, acc);
    else acc.push(full);
  }
  return acc;
}

const SOURCE_FILES = walk(join(ROOT, 'src')).filter((f) => /\.(js|html|css)$/.test(f));

test('Picture-in-Picture is fully removed from the shipped source', () => {
  const offenders = [];
  for (const f of SOURCE_FILES) {
    const text = readFileSync(f, 'utf8');
    // Case-insensitive scan for the API, the DOM hooks and the CSS selector.
    const hits = text.match(/picture[-_ ]?in[-_ ]?picture|requestPictureInPicture|exitPictureInPicture|btnPip|data-pip/gi);
    if (hits) offenders.push(`${f}: ${[...new Set(hits)].join(', ')}`);
  }
  assert.deepEqual(offenders, [], 'PiP remnants found');
});

test('the rotation controls exist exactly once in the markup', () => {
  const html = readFileSync(join(ROOT, 'src', 'index.html'), 'utf8');
  assert.equal((html.match(/id="btnRotateCw"/g) || []).length, 1);
  assert.equal((html.match(/id="btnRotateCcw"/g) || []).length, 1);
});

test('package.json test scripts reference existing test files', () => {
  const pkg = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8'));
  for (const script of ['test', 'test:e2e', 'test:all']) {
    assert.ok(pkg.scripts[script], script);
    for (const token of pkg.scripts[script].split(/\s+/)) {
      if (!token.includes('/') || !/\.mjs$/.test(token)) continue;
      // Globs are expanded by the shell; assert the referenced directory exists.
      const target = join(ROOT, token.replace(/\/?\*.*$/, ''));
      assert.ok(statSync(target).isDirectory() || statSync(target).isFile(), `${script}: missing ${token}`);
    }
  }
});
