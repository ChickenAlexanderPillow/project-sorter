import {test} from 'node:test';
import assert from 'node:assert/strict';
import {joinFsPath} from '../src/components/fsPath.ts';

test('Mac client paths keep POSIX separators for approval playback',()=>{
  assert.equal(
    joinFsPath('/Volumes/The Huddle/Production/Client_SOCIAL','03_EXPORTS','APPROVAL/V1.mp4'),
    '/Volumes/The Huddle/Production/Client_SOCIAL/03_EXPORTS/APPROVAL/V1.mp4',
  );
});

test('Windows client paths keep backslash separators',()=>{
  assert.equal(
    joinFsPath('Z:\\The Huddle\\Production\\Client_SOCIAL','03_EXPORTS','APPROVAL\\V1.mp4'),
    'Z:\\The Huddle\\Production\\Client_SOCIAL\\03_EXPORTS\\APPROVAL\\V1.mp4',
  );
});
