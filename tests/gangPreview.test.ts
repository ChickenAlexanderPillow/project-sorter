import {test} from 'node:test';
import assert from 'node:assert/strict';
import {gangPreviewFiles,isVideoCallHuddle} from '../src/components/gangPreview.ts';
import type {ClientAsset} from '../src/components/clientFileGroups.ts';
import type {RecordingMetadata} from '../src/components/recordingGroups.ts';

const file=(path:string,variant='Raw',kind='video'):ClientAsset=>({path,name:path,relative_path:path,variant,kind,size:1,modified_ms:0});
const duration=(seconds:number):RecordingMetadata=>({duration_ns:String(Math.round(seconds*1e9)),start_ns:null,start_source:null,duration_source:'stream.duration',warning:null,probe_error:null});

test('only video call huddles enable gang preview',()=>{
  assert.equal(isVideoCallHuddle('huddle','VIDEO_CALL'),true);
  for(const [type,template] of [['HUDDLE','IN_PERSON'],['EXHIBITOR','VIDEO_CALL'],['HUDDLE',null],[null,'VIDEO_CALL']])assert.equal(isVideoCallHuddle(type,template),false);
});
test('all raw videos matching the selected whole-second duration are grouped, preserving order',()=>{
  const files=[file('a'),file('b'),file('c'),file('other')];
  const metadata={a:duration(60),b:duration(60.04),c:duration(59.97),other:duration(61)};
  assert.deepEqual(gangPreviewFiles(files,'b',metadata).map(file=>file.path),['a','b','c']);
  assert.deepEqual(gangPreviewFiles(files,'other',metadata),[]);
});
test('Mindway AI cameras group from either selection despite an early departure',()=>{
  const files=[file('00-00-00_Tim-Poole_PRIMARY_CAM_Dec-18-2026.mp4'),file('00-00-00_Yardena-Almagor_PRIMARY_CAM_Dec-18-2026.mp4')];
  const metadata={[files[0].path]:duration(1173.689),[files[1].path]:duration(1174.5)};
  for(const selected of files)assert.deepEqual(gangPreviewFiles(files,selected.path,metadata),files);
});
test('extra tolerance requires matching camera dates and offsets and stops at five seconds',()=>{
  const files=['00-00-00_A_PRIMARY_CAM_Dec-18-2026.mp4','00-00-00_B_PRIMARY_CAM_Dec-18-2026.mp4',
    '00-00-01_C_PRIMARY_CAM_Dec-18-2026.mp4','00-00-00_D_PRIMARY_CAM_Dec-19-2026.mp4',
    '00-00-00_E_PRIMARY_CAM_Dec-18-2026.mp4'].map(name=>file(name));
  const metadata=Object.fromEntries(files.map((f,i)=>[f.path,duration([600,605,603,603,605.01][i])]));
  assert.deepEqual(gangPreviewFiles(files,files[0].path,metadata),files.slice(0,2));
});
test('proxies, audio, unknown, invalid and failed durations are excluded',()=>{
  const files=[file('a'),file('b','Proxy'),file('c','Raw','audio'),file('d'),file('e'),file('f'),file('g')];
  const metadata={a:duration(60),b:duration(60),c:duration(60),e:duration(0),f:{...duration(60),duration_ns:'NaN'},g:{...duration(60),probe_error:'failed'}};
  assert.deepEqual(gangPreviewFiles(files,'a',metadata),[]);
  assert.deepEqual(gangPreviewFiles(files,'b',metadata),[]);
  assert.deepEqual(gangPreviewFiles(files,null,metadata),[]);
});
test('creation date warnings do not prevent valid duration matching',()=>{
  const files=[file('a'),file('b')];
  assert.equal(gangPreviewFiles(files,'a',{a:{...duration(60),warning:'Creation date unavailable'},b:duration(60)}).length,2);
});
test('Mallory raw recordings match metadata from the All listing despite mixed Windows separators',()=>{
  const root='Z:\\The Huddle\\Production\\1_Remote\\WorldGaming_Mallory_HUDDLE';
  const files=[file(`${root}\\01_MEDIA/020_VIDEO_RAW\\Mallory.mp4`),file(`${root}\\01_MEDIA/020_VIDEO_RAW\\Mariya.mp4`)];
  const metadata={
    [`${root}\\01_MEDIA\\020_VIDEO_RAW\\Mallory.mp4`]:duration(640.933333),
    [`${root}\\01_MEDIA\\020_VIDEO_RAW\\Mariya.mp4`.toLowerCase()]:duration(640.84),
  };
  assert.deepEqual(gangPreviewFiles(files,files[0].path,metadata),files);
});
