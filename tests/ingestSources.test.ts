import {test} from 'node:test';
import assert from 'node:assert/strict';
import {verifiedOrigins,sourceCardLabel,visibleIngestSources,ingestSourceGroups,sourceContains,type CopySession} from '../src/components/ingestSources.ts';
const file=(path:string,root='E:/',label='Camera card')=>({path,name:path.split('/').pop()!,kind:'video',role:'Full-resolution video',size:100,modified:'123',source_root:root,source_label:label,device_root:root,removable:true});
const a=file('E:/A.mp4'),b=file('E:/B.mp4'),c=file('F:/C.mp4','F:/','Audio recorder');
const progress={phase:'collecting',source:b.path,bytes_copied:42,file_size:100,completed_sources:[a.path]};
const session:CopySession={id:'copy',machine:'IMPORT-PC',local:false,sources:[a,b,c]};
const verified=(source:typeof a)=>({source:source.path,relative_path:source.name,inbox_path:'Z:/project/_INGEST/'+source.name,size:source.size,source_modified:source.modified,status:'Verified',sha256:'verified'});
test('a receiving PC sees every queued file despite a different local draft',()=>{
 const draft=[file('G:/Local.mp4','G:/','My card')];
 const visible=visibleIngestSources(draft,session,progress,true);
 assert.deepEqual(visible.map(f=>f.path),[a.path,b.path,c.path,draft[0].path]);
 assert.ok(visible.slice(0,3).every(f=>f.remote&&f.source_machine==='IMPORT-PC'));
 const groups=ingestSourceGroups(visible,[verified(a)],progress,true);
 assert.equal(groups[0].status,'copying');assert.equal(groups[0].current?.name,b.name);
 assert.equal(groups[0].done,1);assert.equal(groups[0].total,2);assert.equal(groups[1].status,'queued');
});
test('a completed card is ready while another card is copying',()=>{
 const visible=visibleIngestSources([], {...session,local:true}, {...progress,source:c.path},true);
 const groups=ingestSourceGroups(visible,[verified(a),verified(b)],{...progress,source:c.path},true);
 assert.equal(groups[0].status,'copied');assert.equal(groups[0].done,2);assert.equal(groups[1].status,'copying');
});
test('progress hints cannot mark a source copied before its manifest commit',()=>{
 const groups=ingestSourceGroups([a],[],{...progress,source:a.path,completed_sources:[a.path]},true);
 assert.equal(groups[0].done,0);assert.equal(groups[0].status,'copying');
});
test('older importers still expose their current file when no shared queue exists',()=>{
 const visible=visibleIngestSources([],null,progress,true);
 assert.equal(visible.length,1);assert.equal(visible[0].path,b.path);assert.equal(visible[0].size,100);assert.equal(visible[0].remote,true);
 assert.equal(visibleIngestSources([],null,{...progress,source:'reading metadata'},true).length,0);
});
test('a new local selection supersedes the previous finished version',()=>{
 const changed={...a,size:200,modified:'456'};
 const visible=visibleIngestSources([changed],{...session,local:true},null,false);
 assert.equal(visible.find(f=>f.path===a.path)?.size,200);
 assert.equal(ingestSourceGroups(visible,[verified(a)],null,false)[0].done,0);
});
test('volume membership is bounded and path separators are normalised',()=>{
 assert.equal(sourceContains('E:/','e:\\DCIM\\A.mp4'),true);
 assert.equal(sourceContains('E:/Card','E:/Card Two/A.mp4'),false);
});

test('each active source shows its own file and phase, with no early copied tick',()=>{
 const both={...progress,transfers:[progress,{...progress,source:c.path,phase:'verifying'}]};
 const groups=ingestSourceGroups([a,b,c],[verified(a)],both,true);
 assert.deepEqual(groups.map(g=>[g.current?.path,g.phase,g.done]),[[b.path,'collecting',1],[c.path,'verifying',0]]);
});

test('idle import ignores a previous folder inventory, retaining a paused plan',()=>{
 const old={...a,removable:false,device_root:undefined};
 const paused={...b,removable:false,device_root:undefined};
 assert.deepEqual(visibleIngestSources([paused],{...session,sources:[old,paused]},null,false).map(f=>f.path),[b.path]);
});
test('verified media is independent of the current copy and excludes filed or unverified files',()=>{
 const row=(path:string)=>verified(file(path));
 const rows=[row('F:/PRIVATE/M4ROOT/CLIP/C0778.MP4'),row('D:/00001_Guest.WAV'),row('D:/00002_Guest.WAV'),row('D:/00003_Interviewer.WAV'),{...verified(a),status:'Filed'},{...verified(b),sha256:''}];
 assert.deepEqual(verifiedOrigins(rows).map(o=>[o.label,o.count]),[['Camera',1],['Guest',2],['Interviewer',1]]);
});
test('same-named folders show the distinguishing ancestor',()=>{
 const roots=['Z:/shoot-002/Event/Main Camera','Z:/shoot-004/Event/Main Camera'];
 assert.equal(sourceCardLabel(roots[1],'Main Camera',roots),'shoot-004 / Main Camera');
});
