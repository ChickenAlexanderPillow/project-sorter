import test from 'node:test';
import assert from 'node:assert/strict';
import { audioPosition } from '../src/components/audioPosition.ts';
test('A/B preserves position and subtracts only the selected stream delay', () => {
  assert.equal(audioPosition(12.9, 0, 0), 12.9);
  assert.equal(audioPosition(1, 0, 6000), 1.125);
  assert.equal(audioPosition(1.125, 6000, 0), 1);
  assert.equal(audioPosition(0.02, 6000, 0), 0);
});
