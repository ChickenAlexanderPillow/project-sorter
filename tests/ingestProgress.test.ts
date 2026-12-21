import {test} from 'node:test';
import assert from 'node:assert/strict';
import {advanceCollectProgress,emptyCollectProgress,pendingCollectFiles,recategorizePendingFiles,copySessionActive,currentFilePercent,ingestActivityLabel,overallCopiedPercent} from '../src/components/ingestProgress.ts';
const sources=[{path:'E:/small.mov',size:100},{path:'E:/large.mov',size:900}];
const snapshot=(source:string,phase='collecting',bytes_copied=0,file_size=0,completed_sources:string[]=[])=>({source,phase,bytes_copied,file_size,completed_sources,completed:0,total:1});
test('global progress spans all sources and weights a large file by bytes',()=>{
 let state=advanceCollectProgress(emptyCollectProgress(),sources,snapshot(sources[0].path,'collecting',50,100));
 assert.equal(state.percent,4);
 state=advanceCollectProgress(state,sources,snapshot(sources[1].path,'collecting',450,900,[sources[0].path]));
 assert.equal(state.count,1);assert.equal(state.total,2);assert.equal(state.percent,50);
});
test('verification does not make progress go backwards or finish before readback',()=>{
 let state=advanceCollectProgress(emptyCollectProgress(),sources,snapshot(sources[0].path,'collecting',100,100));
 assert.equal(state.percent,9);assert.equal(state.count,0);
 state=advanceCollectProgress(state,sources,snapshot(sources[0].path,'verifying'));
 assert.equal(state.percent,9);assert.equal(state.count,0);
 state=advanceCollectProgress(state,sources,snapshot(sources[0].path,'collecting',100,100,[sources[0].path]));
 assert.equal(state.percent,10);assert.equal(state.count,1);
 state=advanceCollectProgress(state,sources,snapshot('', 'complete',0,0,sources.map(file=>file.path)));
 assert.equal(state.percent,100);assert.equal(state.count,2);
});
test('completed paths persist across backend source counter resets',()=>{
 let state=advanceCollectProgress(emptyCollectProgress(),sources,snapshot(sources[0].path,'collecting',100,100,[sources[0].path]));
 state=advanceCollectProgress(state,sources,snapshot(sources[1].path,'inventorying'));
 assert.equal(state.count,1);assert.equal(state.percent,10);
 state=advanceCollectProgress(state,sources,snapshot(sources[1].path,'collecting',900,900,[sources[1].path]));
 assert.equal(state.count,2);assert.equal(state.percent,100);
});
test('source order and terminal phases never imply a verified copy',()=>{
 for(const phase of ['inventorying','metadata','verifying','complete','paused']){
  const state=advanceCollectProgress(emptyCollectProgress(),sources,snapshot(sources[1].path,phase));
  assert.equal(state.count,0);assert.equal(state.percent,0);
 }
});
test('reopening during verification restores only explicit completed paths',()=>{
 const state=advanceCollectProgress(emptyCollectProgress(),sources,snapshot(sources[1].path,'verifying',0,0,[sources[0].path]));
 assert.equal(state.count,1);assert.equal(state.percent,10);
});
test('copied and assigned media remain in Collect until successfully filed',()=>{
 const copied={id:'a',status:'Verified',client:'ACME'},unassigned={id:'b',status:'Verified',client:null},filed={id:'c',status:'Filed',client:'ACME'};
 assert.deepEqual(pendingCollectFiles([copied,unassigned,filed]),[copied,unassigned]);
 assert.deepEqual(pendingCollectFiles([{...copied,status:'Filed'},unassigned,filed]),[unassigned]);
});
test('recategorising preserves original evidence and assignments and never edits filed media',()=>{
 const pending={id:'a',status:'Verified',role:'Full-resolution video',sha256:'evidence',client_paths:['ACME'],destinations:[] as string[]};
 const filed={...pending,id:'b',status:'Filed',destinations:['final.mov']};
 const partial={...pending,id:'c',destinations:['one-client.mov']};
 const next=recategorizePendingFiles([pending,filed,partial],['a','b','c'],'Stock');
 assert.equal(next[0].role,'Stock');assert.equal(next[0].sha256,'evidence');assert.deepEqual(next[0].client_paths,['ACME']);
 assert.equal(next[1],filed);assert.equal(next[2],partial);assert.equal(pending.role,'Full-resolution video');
});

test('legacy writer locks expose live copying in Collect',()=>{
 assert.equal(copySessionActive({locked:true,stale:false},snapshot('F:/C0791.MP4')),true);
 assert.equal(copySessionActive({locked:true,stale:false},snapshot('F:/C0791.MP4','verifying')),true);
 assert.equal(copySessionActive({locked:false,stale:false},snapshot('F:/C0791.MP4')),false);
 assert.equal(copySessionActive({locked:true,stale:true},snapshot('F:/C0791.MP4')),false);
});
test('project status reports the current filename and measured percentage, never 0/1',()=>{
 const progress=snapshot('F:/PRIVATE/M4ROOT/CLIP/C0791.MP4','collecting',25,100);
 assert.equal(currentFilePercent(progress),25);
 assert.equal(ingestActivityLabel(progress),'Copying C0791.MP4 - 25%');
 assert.equal(ingestActivityLabel({...progress,phase:'verifying'}),'Checking C0791.MP4');
 assert.equal(ingestActivityLabel({...progress,file_size:0}),'Copying C0791.MP4');
});

test('overall percentage measures all batch bytes rather than just the current file',()=>{
 const progress={...snapshot(sources[1].path,'collecting',450,900,[sources[0].path]),total:2};
 assert.equal(currentFilePercent(progress),50);assert.equal(overallCopiedPercent(progress,sources),55);
 assert.equal(overallCopiedPercent({...progress,phase:'verifying'},sources),55);
 assert.equal(overallCopiedPercent({...progress,bytes_copied:900,completed_sources:sources.map(file=>file.path)},sources),100);
});
test('overall stays unknown when the importing PC has not published the full inventory',()=>{
 assert.equal(overallCopiedPercent(snapshot(sources[0].path,'collecting',50,100),[]),null);
 assert.equal(overallCopiedPercent(snapshot(sources[0].path,'collecting',50,100),sources),null);
});

test('both transfers contribute once and verification gates completion',()=>{
 const [a,b]=sources;
 const progress={...snapshot(a.path,'collecting',50,a.size),total:2,transfers:[
  snapshot(a.path,'collecting',50,a.size),snapshot(b.path,'collecting',450,b.size)
 ]};
 assert.equal(overallCopiedPercent(progress,sources),50);
 progress.completed_sources=[a.path];
 assert.equal(overallCopiedPercent(progress,sources),55);
 progress.transfers[1]=snapshot(b.path,'verifying',900,900);
 assert.equal(overallCopiedPercent(progress,sources),99);
 progress.completed_sources.push(b.path);
 assert.equal(overallCopiedPercent(progress,sources),100);
});

test('a live writer with an expired collector cannot revive retained copy progress',()=>{
 assert.equal(copySessionActive({locked:true,stale:false,collecting:false},snapshot('F:/C0090.MP4')),false);
 assert.equal(copySessionActive({locked:true,stale:false,collecting:true},null),true);
});
