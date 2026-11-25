import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  normalizeRotation,
  rotateClockwise,
  rotateCounterClockwise,
  isSideways,
  fitBox,
  computePictureLayout,
  ROTATIONS,
} from '../../src/js/rotation.js';

test('normalizeRotation folds any degree value into 0/90/180/270', () => {
  assert.equal(normalizeRotation(0), 0);
  assert.equal(normalizeRotation(90), 90);
  assert.equal(normalizeRotation(360), 0);
  assert.equal(normalizeRotation(450), 90);
  assert.equal(normalizeRotation(-90), 270);
  assert.equal(normalizeRotation(-450), 270);
  assert.equal(normalizeRotation(270), 270);
  assert.deepEqual([...new Set([0, 90, 180, 270, 360, 720, -90, -180].map(normalizeRotation))].sort((a, b) => a - b), [...ROTATIONS]);
});

test('clockwise cycle is 0→90→180→270→0', () => {
  const seen = [];
  let r = 0;
  for (let i = 0; i < 4; i += 1) {
    r = rotateClockwise(r);
    seen.push(r);
  }
  assert.deepEqual(seen, [90, 180, 270, 0]);
});

test('counter-clockwise cycle is 0→270→180→90→0', () => {
  const seen = [];
  let r = 0;
  for (let i = 0; i < 4; i += 1) {
    r = rotateCounterClockwise(r);
    seen.push(r);
  }
  assert.deepEqual(seen, [270, 180, 90, 0]);
});

test('90° then counter-clockwise returns to 0°', () => {
  assert.equal(rotateCounterClockwise(rotateClockwise(0)), 0);
});

test('mixed sequences always equal the sum of quarter turns modulo 360', () => {
  const ops = [
    ['cw', 1],
    ['ccw', -1],
    ['cw', 1],
    ['cw', 1],
    ['ccw', -1],
    ['ccw', -1],
    ['ccw', -1],
    ['cw', 1],
  ];
  let r = 0;
  let quarterTurns = 0;
  for (const [name, delta] of ops) {
    r = name === 'cw' ? rotateClockwise(r) : rotateCounterClockwise(r);
    quarterTurns += delta;
    assert.equal(r, normalizeRotation(quarterTurns * 90), `after ${quarterTurns} quarter turns`);
  }
});

test('isSideways is true only at 90 and 270', () => {
  assert.equal(isSideways(0), false);
  assert.equal(isSideways(90), true);
  assert.equal(isSideways(180), false);
  assert.equal(isSideways(270), true);
  assert.equal(isSideways(360), false);
});

test('fitBox preserves aspect within a height-limited box', () => {
  const r = fitBox(16 / 9, 1280, 600);
  assert.ok(Math.abs(r.width / r.height - 16 / 9) < 1e-9);
  assert.equal(r.height, 600);
  assert.ok(Math.abs(r.width - 600 * (16 / 9)) < 1e-9);
});

test('fitBox preserves aspect within a tall box', () => {
  const r = fitBox(16 / 9, 2000, 450);
  assert.equal(r.height, 450);
  assert.ok(Math.abs(r.width - 800) < 1e-9);
});

test('fitBox guards degenerate sizes', () => {
  assert.deepEqual(fitBox(16 / 9, 0, 500), { width: 0, height: 0 });
  assert.deepEqual(fitBox(16 / 9, 500, 0), { width: 0, height: 0 });
  assert.ok(Number.isFinite(fitBox(NaN, 800, 600).width));
});

test('computePictureLayout returns a circumscribing square and the fitted picture', () => {
  const l = computePictureLayout({ rotation: 0, mediaAspect: 16 / 9, stageWidth: 1200, stageHeight: 600 });
  assert.equal(l.transform, 'rotate(0deg)');
  // Upright, the stage is height-limited: 600 tall, 1066.7 wide.
  assert.ok(Math.abs(l.picture.height - 600) < 1e-9);
  assert.ok(Math.abs(l.picture.width - 600 * (16 / 9)) < 1e-9);
  // The element box is the circumscribing square, so a CSS rotate() about its
  // centre always contains the picture at any quarter turn.
  const side = Math.hypot(l.picture.width, l.picture.height);
  assert.ok(Math.abs(l.width - side) < 1e-9);
  assert.ok(Math.abs(l.height - side) < 1e-9);
});

test('computePictureLayout keeps the fitted picture identical at every angle', () => {
  const base = computePictureLayout({ rotation: 0, mediaAspect: 16 / 9, stageWidth: 1200, stageHeight: 600 });
  for (const angle of [90, 180, 270]) {
    const l = computePictureLayout({ rotation: angle, mediaAspect: 16 / 9, stageWidth: 1200, stageHeight: 600 });
    // The fillable box is angle-independent: the picture always fills the stage as
    // much as its aspect allows, and the element square never changes size.
    assert.ok(Math.abs(l.picture.width - base.picture.width) < 1e-9, `picture width at ${angle}`);
    assert.ok(Math.abs(l.picture.height - base.picture.height) < 1e-9, `picture height at ${angle}`);
    assert.ok(Math.abs(l.width - base.width) < 1e-9, `square width unchanged at ${angle}`);
    assert.ok(Math.abs(l.picture.width / l.picture.height - 16 / 9) < 1e-9, `aspect at ${angle}`);
    assert.equal(l.transform, `rotate(${angle}deg)`);
  }
});

test('the picture fills the stage identically whether upright or turned', () => {
  const up = computePictureLayout({ rotation: 0, mediaAspect: 16 / 9, stageWidth: 1200, stageHeight: 600 });
  const side = computePictureLayout({ rotation: 90, mediaAspect: 16 / 9, stageWidth: 1200, stageHeight: 600 });
  // Landscape picture, height-limited: 600 tall.
  assert.ok(Math.abs(up.picture.height - 600) < 1e-9);
  // Turning it must not make it grow or shrink: the drawn picture keeps the same
  // box (it is the same pixels, drawn sideways).
  assert.ok(Math.abs(side.picture.height - 600) < 1e-9);
  assert.ok(Math.abs(side.picture.width - up.picture.width) < 1e-9);
  // The element square circumscribes the picture, so it is larger than either side.
  assert.ok(side.width > side.picture.width && side.width > side.picture.height);
});

test('computePictureLayout at 180° matches 0° in size', () => {
  const a = computePictureLayout({ rotation: 0, mediaAspect: 16 / 9, stageWidth: 900, stageHeight: 500 });
  const b = computePictureLayout({ rotation: 180, mediaAspect: 16 / 9, stageWidth: 900, stageHeight: 500 });
  assert.equal(a.width, b.width);
  assert.equal(a.height, b.height);
  assert.notEqual(a.transform, b.transform);
});

test('rotated picture never exceeds the stage box', () => {
  const stageW = 1000;
  const stageH = 560;
  for (const angle of ROTATIONS) {
    const l = computePictureLayout({ rotation: angle, mediaAspect: 16 / 9, stageWidth: stageW, stageHeight: stageH });
    assert.ok(l.picture.width <= stageW + 1e-9, `picture width at ${angle}`);
    assert.ok(l.picture.height <= stageH + 1e-9, `picture height at ${angle}`);
  }
});

test('only rotate(0|90|180|270deg) transforms are ever produced', () => {
  for (const angle of ROTATIONS) {
    const l = computePictureLayout({ rotation: angle, mediaAspect: 4 / 3, stageWidth: 800, stageHeight: 600 });
    const match = l.transform.match(/rotate\((\d+)deg\)$/);
    assert.ok(match, l.transform);
    assert.ok(ROTATIONS.includes(Number(match[1])));
  }
});
