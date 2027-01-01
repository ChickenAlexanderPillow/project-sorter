import {test} from 'node:test';
import assert from 'node:assert/strict';
import {sliderPercent,sliderTime} from '../src/components/previewSeek.ts';

test('timeline mapping stays 1:1 with the painted slider width',()=>{
  assert.equal(sliderPercent(9,9,462),0);
  assert.equal(sliderPercent(240,9,462),0.5);
  assert.equal(sliderPercent(471,9,462),1);
  assert.equal(sliderTime(79,9,462,1.024),((79-9)/462)*1.024);
  const start=sliderTime(29,9,462,1.024);
  const end=sliderTime(79,9,462,1.024);
  assert.ok(Math.abs((end-start)-(50/462)*1.024)<1e-12);
});

test('timeline mapping clamps to the recording and ignores an empty track',()=>{
  assert.equal(sliderPercent(-20,9,462),0);
  assert.equal(sliderPercent(900,9,462),1);
  assert.equal(sliderTime(240,9,0,12),0);
  assert.equal(sliderTime(240,9,462,0),0);
});
