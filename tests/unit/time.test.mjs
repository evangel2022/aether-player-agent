import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  fmtTime,
  fmtTimecodeShort,
  parseTimestamp,
  fmtVttTimestamp,
  srtToVtt,
  clamp,
  seekTarget,
  splitFileName,
} from '../../src/js/utils/time.js';

test('fmtTime formats mm:ss below one hour', () => {
  assert.equal(fmtTime(0), '00:00');
  assert.equal(fmtTime(5.9), '00:05');
  assert.equal(fmtTime(65), '01:05');
  assert.equal(fmtTime(599), '09:59');
});

test('fmtTime switches to h:mm:ss at one hour', () => {
  assert.equal(fmtTime(3600), '1:00:00');
  assert.equal(fmtTime(3661), '1:01:01');
  assert.equal(fmtTime(7325), '2:02:05');
});

test('fmtTime is defensive for bad input', () => {
  assert.equal(fmtTime(NaN), '00:00');
  assert.equal(fmtTime(Infinity), '00:00');
  assert.equal(fmtTime(-3), '00:00');
  assert.equal(fmtTime(undefined), '00:00');
});

test('fmtTimecodeShort is filename safe', () => {
  assert.equal(fmtTimecodeShort(0), '0m00s');
  assert.equal(fmtTimecodeShort(5.4), '0m05s');
  assert.equal(fmtTimecodeShort(727), '12m07s');
  assert.equal(fmtTimecodeShort(3799), '1h03m19s');
  assert.equal(fmtTimecodeShort(NaN), '0m00s');
});

test('parseTimestamp accepts SRT and VTT separators', () => {
  assert.equal(parseTimestamp('00:00:01,500'), 1500);
  assert.equal(parseTimestamp('00:00:01.500'), 1500);
  assert.equal(parseTimestamp('01:02:03,004'), 3_723_004);
  assert.equal(parseTimestamp('02:03.250'), 123_250);
  assert.equal(parseTimestamp('not a time'), null);
});

test('fmtVttTimestamp pads correctly', () => {
  assert.equal(fmtVttTimestamp(0), '00:00:00.000');
  assert.equal(fmtVttTimestamp(1500), '00:00:01.500');
  assert.equal(fmtVttTimestamp(3_723_004), '01:02:03.004');
});

test('srtToVtt replaces commas, drops counters, keeps text', () => {
  const srt = '1\r\n00:00:00,000 --> 00:00:06,500\r\nAETHER TEST MEDIA\r\n\r\n2\r\n00:00:06,500 --> 00:00:13,500\r\nSecond line\r\n';
  const vtt = srtToVtt(srt);
  assert.ok(vtt.startsWith('WEBVTT\n\n'));
  assert.ok(vtt.includes('00:00:00.000 --> 00:00:06.500'));
  assert.ok(vtt.includes('AETHER TEST MEDIA'));
  assert.ok(!vtt.includes('\r'));
  assert.equal((vtt.match(/-->/g) || []).length, 2);
  // Cue counters must not survive as standalone lines.
  assert.ok(!/^\d+$/m.test(vtt.split('WEBVTT')[1] || ''));
});

test('srtToVtt is idempotent on our own output', () => {
  const srt = '1\n00:00:01,000 --> 00:00:02,000\nHello\n';
  const once = srtToVtt(srt);
  const twice = srtToVtt(once);
  assert.equal(twice, once);
});

test('srtToVtt handles an empty document', () => {
  assert.equal(srtToVtt(''), 'WEBVTT\n\n');
  assert.equal(srtToVtt(null), 'WEBVTT\n\n');
});

test('clamp bounds values', () => {
  assert.equal(clamp(5, 0, 10), 5);
  assert.equal(clamp(-5, 0, 10), 0);
  assert.equal(clamp(50, 0, 10), 10);
  assert.equal(clamp(NaN, 3, 10), 3);
});

test('seekTarget clamps at both ends', () => {
  assert.equal(seekTarget(10, 5, 20), 15);
  assert.equal(seekTarget(18, 5, 20), 20);
  assert.equal(seekTarget(2, -5, 20), 0);
  assert.equal(seekTarget(10, 5, NaN), 15);
  assert.equal(seekTarget(10, -20, NaN), 0);
});

test('splitFileName separates stem and lowercase extension', () => {
  assert.deepEqual(splitFileName('clip.mp4'), { stem: 'clip', ext: 'mp4' });
  assert.deepEqual(splitFileName('C:\\Videos\\My.Movie.SRT'), { stem: 'My.Movie', ext: 'srt' });
  assert.deepEqual(splitFileName('noext'), { stem: 'noext', ext: '' });
  assert.deepEqual(splitFileName('.hidden'), { stem: '.hidden', ext: '' });
});
