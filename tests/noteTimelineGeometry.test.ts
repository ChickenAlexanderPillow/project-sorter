import {test} from 'node:test';
import assert from 'node:assert/strict';
import {timelinePercent,defaultRangeEnd,rulerTicks,rangeFromDrag,markerLanes,markerViewport,timelineSecond,moveRangeBoundary,timelineZoomScroll} from '../src/components/noteTimelineGeometry.ts';

test('a short range uses the exact playhead scale even below the click target width',()=>{
  for(const width of [720,1440,7200]){
    const x=(time:number)=>timelinePercent(time,180)*width/100;
    assert.ok(Math.abs(x(31)-x(30)-width/180)<1e-8);
    assert.ok(x(30.99)<x(31));
    assert.equal(x(180),width);
  }
  assert.equal(timelinePercent(2,0),0);
});

test('a short range in a long recording gets a useful zoom with both ends visible',()=>{
  const view=markerViewport(1568,1365,1385);
  const span=1568/view.zoom;
  assert.equal(span,32);
  assert.ok(view.center-span/2<1365);
  assert.ok(view.center+span/2>1385);
});
test('focus stays within the recording at either edge and for a whole-recording range',()=>{
  assert.deepEqual(markerViewport(100,0),{zoom:10,center:5});
  assert.deepEqual(markerViewport(100,99),{zoom:10,center:95});
  assert.deepEqual(markerViewport(100,0,100),{zoom:1,center:50});
  assert.deepEqual(markerViewport(0,0),{zoom:1,center:0});
});
test('drag coordinates use the scrolled track origin and clamp to whole seconds',()=>{
  assert.equal(timelineSecond(150,-100,1000,100),25);
  assert.equal(timelineSecond(-200,-100,1000,100),0);
  assert.equal(timelineSecond(1200,-100,1000,100.9),100);
});
test('range handles cannot cross or leave the source and retain a one-second range',()=>{
  assert.deepEqual(moveRangeBoundary(10,20,25,'in',30),{start:19,end:20});
  assert.deepEqual(moveRangeBoundary(10,20,5,'out',30),{start:10,end:11});
  assert.deepEqual(moveRangeBoundary(10,20,-5,'in',30),{start:0,end:20});
  assert.deepEqual(moveRangeBoundary(10,20,45,'out',30),{start:10,end:30});
});
test('overlapping ranges and crowded point targets use distinct marker rows',()=>{
  const layout=markerLanes([
    {key:'a',seconds:3,endSeconds:8,selected:true},
    {key:'b',seconds:6,endSeconds:11},
    {key:'c',seconds:12},
    {key:'d',seconds:12},
  ],16,640);
  assert.notEqual(layout.rows.a,layout.rows.b);
  assert.notEqual(layout.rows.c,layout.rows.d);
  assert.equal(layout.rows.c,0);
});
test('wheel zoom keeps the time beneath the pointer anchored',()=>{
  const oldWidth=1000,newWidth=2000,scroll=200,pointer=150,viewport=400;
  const next=timelineZoomScroll(scroll,oldWidth,newWidth,pointer,viewport);
  const before=(scroll+pointer-12)/(oldWidth-24);
  const after=(next+pointer-12)/(newWidth-24);
  assert.ok(Math.abs(before-after)<.000001);
});
test('zoom scroll clamps at both edges and Fit returns to the beginning',()=>{
  assert.equal(timelineZoomScroll(0,1000,500,0,500),0);
  assert.equal(timelineZoomScroll(600,1000,500,200,400),100);
  assert.equal(timelineZoomScroll(500,1000,400,200,400),0);
});

test('range dragging accepts both directions and ignores zero-length selections',()=>{
  assert.deepEqual(rangeFromDrag(3.15,7.92,20),{start:3,end:8});
  assert.deepEqual(rangeFromDrag(7.92,3.15,20),{start:3,end:8});
  assert.deepEqual(rangeFromDrag(12,-1,10.8),{start:0,end:10});
  assert.equal(rangeFromDrag(4.1,4.2,20),null);
});
test('ruler labels stay separated and only visible ticks are generated at high zoom',()=>{
  const ticks=rulerTicks(36000,3600000,1800000,800);
  assert.ok(ticks.length<70&&ticks.length>0);
  const major=ticks.filter(t=>t.major);
  assert.ok(major.every((t,i)=>!i||t.x-major[i-1].x>=72));
  assert.ok(major.some(t=>t.seconds===18000));
  assert.deepEqual(rulerTicks(0,600,0,600),[]);
});
test('short ranges have space for trim grips without shifting on selection',()=>{
  const pair=[{key:'a',seconds:2,endSeconds:3},{key:'b',seconds:4}];
  const layout=markerLanes(pair,60,600);
  assert.notEqual(layout.rows.a,layout.rows.b);
  assert.deepEqual(markerLanes([{...pair[0],selected:true},pair[1]],60,600),layout);
});

test('converting a marker preserves its start and caps the end at the clip boundary',()=>{
  assert.equal(defaultRangeEnd(4,20),9);
  assert.equal(defaultRangeEnd(18,20.8),20);
  assert.equal(defaultRangeEnd(20,20.8),null);
});

test('a subpixel range reserves its icon and both grips before selection',()=>{
  const markers=[{key:'short',seconds:100,endSeconds:101},{key:'near',seconds:130}];
  const layout=markerLanes(markers,600,600);
  assert.notEqual(layout.rows.short,layout.rows.near);
  assert.deepEqual(markerLanes([{...markers[0],selected:true},markers[1]],600,600),layout);
});
