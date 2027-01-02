import test from 'node:test';
import assert from 'node:assert/strict';
import { matchedLocalRange, rangeFractions } from '../src/components/syncMatchRegions.ts';

test('a lead-in that is not shared stays outside the matched region', () => {
  const spans = [
    { path: 'a', offset: 0, duration: 20 },
    { path: 'b', offset: 10, duration: 10 },
  ];
  assert.deepEqual(matchedLocalRange('a', spans), { start: 10, end: 20 });
  assert.deepEqual(matchedLocalRange('b', spans), { start: 0, end: 10 });
  assert.deepEqual(rangeFractions(matchedLocalRange('a', spans), 20), { start: 0.5, end: 1 });
  assert.deepEqual(rangeFractions(matchedLocalRange('b', spans), 10), { start: 0, end: 1 });
});

test('three overlapping tracks share the same timeline window on each waveform', () => {
  const spans = [
    { path: 'cam-a', offset: 0, duration: 12 },
    { path: 'cam-b', offset: 2, duration: 12 },
    { path: 'lav', offset: 1, duration: 8 },
  ];
  assert.deepEqual(matchedLocalRange('cam-a', spans), { start: 1, end: 12 });
  assert.deepEqual(matchedLocalRange('cam-b', spans), { start: 0, end: 10 });
  assert.deepEqual(matchedLocalRange('lav', spans), { start: 0, end: 8 });
});

test('clips with no overlap have no matched region', () => {
  assert.equal(matchedLocalRange('a', [
    { path: 'a', offset: 0, duration: 4 },
    { path: 'b', offset: 5, duration: 4 },
  ]), null);
});
