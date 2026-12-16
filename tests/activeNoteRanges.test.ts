import {test} from 'node:test';
import assert from 'node:assert/strict';
import {noteRangeContains,activeNoteRangeIds,visibleNoteDrawings,scrubMarker} from '../src/components/activeNoteRanges.ts';

test('scrubbing retains a selection inside it, switches at Out and clears in gaps',()=>{
  const first={seconds:2,endSeconds:6,selected:true},next={seconds:6,endSeconds:9};
  const markers=[first,next];
  assert.equal(scrubMarker(markers,1.99),undefined);
  assert.equal(scrubMarker(markers,5.99),first);
  assert.equal(scrubMarker(markers,6),next);
  assert.equal(scrubMarker(markers,9),undefined);
});
test('points occupy one second and overlaps keep the selection before preferring narrower hits',()=>{
  const wide={seconds:1,endSeconds:15},short={seconds:3,endSeconds:9},point={seconds:5};
  const markers=[wide,short,point];
  assert.equal(scrubMarker(markers,5.99),point);
  assert.equal(scrubMarker(markers,6),short);
  assert.equal(scrubMarker(markers,9),wide);
  const selected={...wide,selected:true};
  assert.equal(scrubMarker([short,point,selected],5),selected);
  assert.equal(scrubMarker([point],6),undefined);
  assert.equal(scrubMarker([],5),undefined);
});

test('highlight starts at In and ends at Out',()=>{
  assert.equal(noteRangeContains(9.99,10,20),false);
  assert.equal(noteRangeContains(10,10,20),true);
  assert.equal(noteRangeContains(19.99,10,20),true);
  assert.equal(noteRangeContains(20,10,20),false);
  assert.equal(noteRangeContains(21,10,20),false);
});
test('all overlapping ranges highlight independently of selection',()=>{
  const markers=[
    {taskId:'a',referenceId:'one',timecode:'00:00:10',end_timecode:'00:00:20'},
    {taskId:'b',referenceId:'two',timecode:'00:00:15',end_timecode:'00:00:25'},
    {taskId:'c',referenceId:'point',timecode:'00:00:17'},
  ];
  assert.deepEqual(activeNoteRangeIds(markers,17),['a:one','b:two']);
  assert.deepEqual(activeNoteRangeIds(markers,20),['b:two']);
  assert.deepEqual(activeNoteRangeIds(markers,25),[]);
});
test('missing, reversed or invalid ranges never highlight',()=>{
  assert.equal(noteRangeContains(10,10),false);
  assert.equal(noteRangeContains(10,20,10),false);
  assert.equal(noteRangeContains(NaN,10,20),false);
  assert.deepEqual(activeNoteRangeIds([{taskId:'a',referenceId:'bad',timecode:'invalid',end_timecode:'00:00:20'}],15),[]);
});

test('annotations follow one note through multiple timestamps on a shared clip',()=>{
  const markers=[
    {activeNote:true,seconds:2,drawings:['arrow']},
    {activeNote:false,seconds:2,drawings:['other note']},
    {activeNote:true,seconds:8,endSeconds:10,drawings:['circle','line']},
  ];
  assert.deepEqual(visibleNoteDrawings(markers,2),['arrow']);
  assert.deepEqual(visibleNoteDrawings(markers,6),[]);
  assert.deepEqual(visibleNoteDrawings(markers,8),['circle','line']);
  assert.deepEqual(visibleNoteDrawings(markers,10),[]);
});
