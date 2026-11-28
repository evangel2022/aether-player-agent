/**
 * Native bridge contract tests.
 *
 * These import the production parsing functions directly, so the assertions cover the code
 * that actually runs in the browser instead of a copy of its logic.
 *
 * Contract under test (P1-2G Stage 1-B): the host serialises to the WebView2 wire with
 * camelCase property names (HostForm.WebJson). Anything still speaking PascalCase is a
 * broken contract and must fail loudly here rather than silently degrade in the UI.
 */

import test from 'node:test';
import assert from 'node:assert/strict';

import {
  statusHasMedia,
  describeStatus,
} from '../../src/js/native-mode.js';

/** A realistic player.status payload as the fixed host now sends it. */
function playingStatus(overrides = {}) {
  return {
    state: 'Playing',
    mediaPath: 'C:\\media\\clip.mkv',
    message: null,
    videoWidth: 1280,
    videoHeight: 720,
    durationSeconds: 961.994,
    positionSeconds: 5.5,
    videoCodec: 'H.264 / AVC',
    audioCodec: 'aac',
    audioOutputActive: true,
    decodeErrorCount: 0,
    sawFirstFrame: true,
    sawFileLoaded: true,
    failureKind: null,
    failureDetail: null,
    ...overrides,
  };
}

// ---------------------------------------------------------------- 1. camelCase parsing
test('camelCase Playing payload reports media present', () => {
  const s = playingStatus();
  assert.equal(statusHasMedia(s), true);
  assert.equal(describeStatus(s).state, 'Playing');
  assert.equal(describeStatus(s).hasMedia, true);
});

// ---------------------------------------------------------------- 2-4. state sweep
test('Loaded state reports media present', () => {
  assert.equal(statusHasMedia(playingStatus({ state: 'Loaded', sawFirstFrame: false })), true);
});

test('FirstFrame state is recognised and flagged', () => {
  const s = playingStatus({ state: 'FirstFrame' });
  assert.equal(statusHasMedia(s), true);
  assert.equal(describeStatus(s).isFirstFrame, true);
});

test('Playing state needs no frame flags to count as media', () => {
  // Some engines emit Playing before any reconfig event reaches the page.
  const s = playingStatus({ state: 'Playing', sawFileLoaded: false, sawFirstFrame: false });
  assert.equal(statusHasMedia(s), true);
});

test('Paused and Ended still count as media present', () => {
  assert.equal(statusHasMedia(playingStatus({ state: 'Paused' })), true);
  const ended = describeStatus(playingStatus({ state: 'Ended' }));
  assert.equal(ended.hasMedia, true);
  assert.equal(ended.isEnded, true);
});

// ---------------------------------------------------------------- 5. Failed
test('Failed state exposes the failure facts', () => {
  const s = playingStatus({
    state: 'Failed',
    sawFileLoaded: false,
    sawFirstFrame: false,
    failureKind: 'MEDIA_INVALID',
    failureDetail: 'unrecognized file format',
    message: 'playback failed',
  });
  const d = describeStatus(s);
  assert.equal(d.isFailed, true);
  assert.equal(d.isInvalidMedia, true);
  assert.equal(d.failureDetail, 'unrecognized file format');
  assert.equal(d.message, 'playback failed');
});

test('Failed without MEDIA_INVALID is a generic playback failure', () => {
  const d = describeStatus(playingStatus({ state: 'Failed', failureKind: 'MEDIA_LOAD_FAILED' }));
  assert.equal(d.isFailed, true);
  assert.equal(d.isInvalidMedia, false);
});

// ---------------------------------------------------------------- 6. Ended
test('Ended state alone reports the end', () => {
  const d = describeStatus(playingStatus({ state: 'Ended' }));
  assert.equal(d.isEnded, true);
  assert.equal(d.isFailed, false);
});

// ---------------------------------------------------------------- 7-8. missing / null
test('missing fields do not throw and report no media', () => {
  assert.equal(statusHasMedia({}), false);
  assert.doesNotThrow(() => describeStatus({}));
  const d = describeStatus({});
  assert.equal(d.hasMedia, false);
  assert.equal(d.isFailed, false);
  assert.equal(d.decodeErrors, 0);
});

test('null and non-object inputs are handled defensively', () => {
  for (const bad of [null, undefined, 0, '', 'Playing', false, []]) {
    assert.doesNotThrow(() => statusHasMedia(bad), `statusHasMedia(${String(bad)})`);
    assert.doesNotThrow(() => describeStatus(bad), `describeStatus(${String(bad)})`);
  }
  assert.equal(statusHasMedia(null), false);
  assert.equal(describeStatus(null).hasMedia, false);
});

test('null field values do not produce bogus states', () => {
  const d = describeStatus({
    state: null,
    sawFileLoaded: null,
    sawFirstFrame: null,
    decodeErrorCount: null,
    message: null,
    failureDetail: null,
  });
  assert.equal(d.state, '');
  assert.equal(d.hasMedia, false);
  assert.equal(d.decodeErrors, 0);
  assert.equal(d.message, '');
});

test('decode error counts are surfaced but do not imply failure', () => {
  const d = describeStatus(playingStatus({ decodeErrorCount: 3 }));
  assert.equal(d.decodeErrors, 3);
  assert.equal(d.isFailed, false);
});

// ---------------------------------------------------------------- 9. contract guard
test('PascalCase payloads are rejected, not silently accepted', () => {
  // If the host ever regresses to PascalCase, this must fail loudly. Treating the old
  // spelling as valid is what let the empty-state bug hide in the first place.
  const legacy = {
    State: 'Playing',
    SawFileLoaded: true,
    SawFirstFrame: true,
    DecodeErrorCount: 0,
    FailureKind: 'MEDIA_INVALID',
    Message: 'x',
  };
  assert.equal(statusHasMedia(legacy), false, 'PascalCase must NOT count as media');

  const d = describeStatus(legacy);
  assert.equal(d.state, '', 'PascalCase State must not be read');
  assert.equal(d.isFailed, false, 'PascalCase FailureKind must not be read');
  assert.equal(d.decodeErrors, 0, 'PascalCase DecodeErrorCount must not be read');
});

// ---------------------------------------------------------------- 10. state labels
test('every production state is recognised without falling back to a raw enum ordinal', () => {
  const states = ['Idle', 'Opening', 'Loaded', 'FirstFrame', 'Playing', 'Paused', 'Stopped', 'Ended', 'Failed'];
  for (const state of states) {
    const d = describeStatus(playingStatus({ state }));
    assert.equal(d.state, state);
    assert.equal(typeof d.hasMedia, 'boolean');
  }
});

test('a numeric state (the pre-1B serialisation) is treated as unknown', () => {
  // The host used to emit the enum ordinal. Numbers must not silently map to a state.
  const d = describeStatus({ state: 4, sawFileLoaded: true });
  assert.equal(d.hasMedia, true, 'sawFileLoaded is still authoritative');
  assert.equal(d.state, '');
  assert.equal(d.isFailed, false);
  assert.equal(d.isEnded, false);
});
