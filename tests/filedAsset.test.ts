import {test} from 'node:test';
import assert from 'node:assert/strict';
import {filedAssetForMove} from '../src/components/filedAsset.ts';

const file = {id:'1', status:'Filed', role:'Stock', destinations:['Z:\\A\\01_MEDIA/090_STOCK\\C0778.MP4']};
const path = 'z:/a/01_MEDIA/090_STOCK/c0778.mp4';

test('matches the exact filed copy across Windows path formats',()=>{
  const other = {...file,id:'2',destinations:[path.replace('/a/','/b/')]};
  assert.equal(filedAssetForMove([other,file],path),file);
  assert.throws(()=>filedAssetForMove([other],path),/no filing record/);
});

test('blocks ambiguous, multi-client and unfinished moves',()=>{
  assert.throws(()=>filedAssetForMove([file,{...file,id:'2'}],path),/shared/);
  assert.throws(()=>filedAssetForMove([{...file,destinations:[path,'another']}],path),/shared/);
  assert.throws(()=>filedAssetForMove([{...file,status:'Verified'}],path),/Finish organising/);
});
