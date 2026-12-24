import { test } from 'node:test';
import assert from 'node:assert/strict';
import { markerCaption, ClientNotesSync, rebaseNotes, patchMarker, setTaskDone, type NoteTask } from '../src/components/clientNotesSync.ts';

const task = (id: string, text = id): NoteTask => ({ id, text, completed: false, references: [] });

test('range endpoints survive a poll alongside a teammate marker note edit',()=>{
  const base=[{...task('one'),references:[{id:'ref',relative_path:'clip.mp4',name:'Clip',timecode:'00:00:10.000',end_timecode:'',text:'Original'}]}];
  const local=structuredClone(base);local[0].references[0].end_timecode='00:00:12.345';
  const remote=structuredClone(base);remote[0].references[0].text='Updated elsewhere';
  const merged=rebaseNotes(base,local,remote);
  assert.equal(merged[0].references[0].end_timecode,'00:00:12.345');
  assert.equal(merged[0].references[0].text,'Updated elsewhere');
  const cleared=structuredClone(merged);cleared[0].references[0].end_timecode='';
  assert.equal(rebaseNotes(merged,cleared,merged)[0].references[0].end_timecode,'');
});
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>(done => { resolve = done; });
  return { promise, resolve };
}

test('two open editors receive locked additions, edits and deletions without committing a draft', async () => {
  let disk: NoteTask[] = [];
  let shown: NoteTask[] = [];
  let unexpectedWrites = 0;
  const writer = new ClientNotesSync({
    load: async () => disk,
    save: async rows => disk = rows.map(row => ({...row, owner:'A'})),
  }, () => {}, () => {});
  const reader = new ClientNotesSync({
    load: async () => disk.map(row => ({...row, read_only:true})),
    save: async rows => { unexpectedWrites++; return rows; },
  }, rows => { shown = rows; }, () => {});
  await Promise.all([writer.refresh(), reader.refresh()]);
  const draft = task('mine', 'still typing');
  reader.update([draft]);
  for (const text of ['first', 'edited', '']) {
    writer.update(text ? [task('other', text)] : []);
    await writer.refresh(true);
    await reader.remoteChanged();
    assert.deepEqual(shown, [...disk.map(row => ({...row, read_only:true})), draft]);
  }
  assert.equal(unexpectedWrites, 0);
});

test('a watcher event during a stale poll schedules a fresh read', async () => {
  const stale = deferred<NoteTask[]>();
  let reads = 0;
  let shown: NoteTask[] = [];
  const reader = new ClientNotesSync({
    load: async () => ++reads === 1 ? stale.promise : [task('new')],
    save: async rows => rows,
  }, rows => { shown = rows; }, () => {});
  const poll = reader.refresh();
  await reader.remoteChanged();
  stale.resolve([]);
  await poll;
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(shown, [task('new')]);
});

test('an already open view receives shared changes after a save and edit reversal', async () => {
  let shared = [task('one')];
  let shown: NoteTask[] = [];
  const sync = new ClientNotesSync({ load: async () => shared, save: async tasks => { shared = tasks; return tasks; } }, tasks => { shown = tasks; }, () => {});
  await sync.refresh();
  sync.update([task('one', 'edited')]);
  await sync.refresh(true);
  sync.update([task('one', 'temporary')]);
  sync.update([task('one', 'edited')]);
  shared = [...shared, task('teammate')];
  await sync.refresh();
  assert.deepEqual(shown, shared);
});

test('serializes requests and rebases typing during an outstanding save', async () => {
  const pending = deferred<NoteTask[]>();
  let calls = 0;
  let shown: NoteTask[] = [];
  let submittedBase: NoteTask[] = [];
  const sync = new ClientNotesSync({ load: async () => [task('one')], save: async (_tasks, base) => { calls++; submittedBase = base; return pending.promise; } }, tasks => { shown = tasks; }, () => {});
  await sync.refresh();
  sync.update([task('one', 'first edit')]);
  const saving = sync.refresh(true);
  sync.update([task('one', 'still typing')]);
  await sync.refresh(true);
  assert.equal(calls, 1);
  pending.resolve([task('one', 'first edit'), task('remote')]);
  await saving;
  assert.deepEqual(submittedBase, [task('one')]);
  assert.deepEqual(shown, [task('one', 'still typing'), task('remote')]);
});

test('load and save failures recover without reopening the client', async () => {
  let fail = true;
  let shown: NoteTask[] = [];
  let status = '';
  const sync = new ClientNotesSync({ load: async () => { if (fail) throw Error('offline'); return []; }, save: async tasks => { if (fail) throw Error('offline'); return tasks; } }, tasks => { shown = tasks; }, next => { status = next; });
  await sync.refresh();
  assert.equal(status, 'error');
  fail = false;
  await sync.refresh();
  shown = [task('one')]; // The editor already displays its own input.
  sync.update(shown);
  fail = true;
  await sync.refresh(true);
  assert.equal(status, 'error');
  fail = false;
  await sync.refresh(true);
  assert.equal(status, 'saved');
  assert.deepEqual(shown, [task('one')]);
});

test('leaving flushes edits made during an active save', async () => {
  const pending = deferred<NoteTask[]>();
  const saved: NoteTask[][] = [];
  const sync = new ClientNotesSync({ load: async () => [], save: async tasks => { saved.push(tasks); return saved.length === 1 ? pending.promise : tasks; } }, () => {}, () => {});
  await sync.refresh();
  sync.update([task('one', 'first')]);
  const saving = sync.refresh(true);
  sync.update([task('one', 'last')]);
  sync.stop();
  pending.resolve([task('one', 'first')]);
  await saving;
  assert.deepEqual(saved, [[task('one', 'first')], [task('one', 'last')]]);
});

test('rebasing preserves independent fields, references, remote additions and changed deletions', () => {
  const base = [task('one'), task('two')];
  const local = [{ ...task('one', 'typing'), references: [{ id: 'ref', relative_path: 'clip.mp4', name: 'clip', timecode: '00:10' }] }];
  const remote = [{ ...task('one'), completed: true }, task('two', 'remote edit'), task('three')];
  const merged = rebaseNotes(base, local, remote);
  assert.equal(merged[0].text, 'typing');
  assert.equal(merged[0].completed, true);
  assert.equal(merged[0].references.length, 1);
  assert.deepEqual(merged.slice(1), remote.slice(1));
});

test('polling an unchanged document does not rerender inputs or media markers', async () => {
  let updates = 0;
  const sync = new ClientNotesSync({ load: async () => [task('one')], save: async tasks => tasks }, () => { updates++; }, () => {});
  await sync.refresh();
  await sync.refresh();
  await sync.refresh();
  assert.equal(updates, 1);
});

test('a late poll preserves typing started while the read was outstanding', async () => {
  const pending = deferred<NoteTask[]>();
  let reads = 0;
  let shown: NoteTask[] = [];
  const sync = new ClientNotesSync({ load: async () => ++reads === 1 ? [task('one')] : pending.promise, save: async tasks => tasks }, tasks => { shown = tasks; }, () => {});
  await sync.refresh();
  const polling = sync.refresh();
  sync.update([task('one', 'Typing now')]);
  pending.resolve([task('one'), task('remote')]);
  await polling;
  assert.deepEqual(shown, [task('one', 'Typing now'), task('remote')]);
});

test('continuous typing still saves within one second', async () => {
  const realNow = Date.now;
  let now = 10_000;
  Date.now = () => now;
  try {
    let saves = 0;
    const sync = new ClientNotesSync({ load: async () => [], save: async tasks => { saves++; return tasks; } }, () => {}, () => {});
    await sync.refresh();
    sync.update([task('one', 'a')]);
    now += 500;
    sync.update([task('one', 'ab')]);
    await sync.refresh();
    assert.equal(saves, 0);
    now += 500;
    sync.update([task('one', 'abc')]);
    await sync.refresh();
    assert.equal(saves, 1);
  } finally { Date.now = realNow; }
});

const correction = (): NoteTask => ({
  ...task('edit'), issue: 'fix',
  references: ['', '00:00:04', '00:00:12'].map((timecode,i) => ({
    id:String(i), timecode, name:'Interview', relative_path:'Interview.mp4', completed:false
  }))
});

test('completing timestamps ignores the file chip and reopening one keeps the rest done', () => {
  const partial = patchMarker(correction(),'1',{completed:true});
  assert.equal(partial.completed,false);
  const done = patchMarker(partial,'2',{completed:true});
  assert.equal(done.completed,true);
  const reopened = patchMarker(done,'1',{completed:false});
  assert.equal(reopened.completed,false);
  assert.equal(reopened.references[2].completed,true);
  assert.equal(patchMarker(reopened,'1',null).completed,true);
  assert.deepEqual(setTaskDone(reopened,true).references.map(r=>r.completed),[false,true,true]);
  assert.deepEqual(setTaskDone(done,false).references.map(r=>r.completed),[false,false,false]);
});

test('a pending override and replacement preserve another editor?s frame drawing', () => {
  const before=correction();
  const local=patchMarker({...before,issue:'check'},'1',{issue:'replace',replacement:'product.mp4'});
  const remote=patchMarker(before,'1',{drawings:[{id:'ring',at:4.15,shape:'circle',x:1,y:2,end_x:30,end_y:40}]});
  const [result]=rebaseNotes([before],[local],[remote]);
  assert.equal(result.issue,'check');
  assert.equal(result.references[1].issue,'replace');
  assert.equal(result.references[1].replacement,'product.mp4');
  assert.equal(result.references[1].drawings?.[0].at,4.15);
});

test('a copied instruction is displayed once without losing distinct marker text',()=>{
  assert.equal(markerCaption('Cut the pause','  CUT  the\npause '),'');
  assert.equal(markerCaption('Cut the pause','Cut the pause after the question'),'Cut the pause after the question');
  assert.equal(markerCaption('Title'),'');
});

test('an ownership change during a request wins over stale edits or deletion', () => {
  const old = task('legacy');
  const claimed = {...old, text:'Saved elsewhere', owner:'PC-B', read_only:true};
  assert.deepEqual(rebaseNotes([old], [{...old,text:'stale',completed:true}], [claimed]), [{...claimed,completed:true}]);
  assert.deepEqual(rebaseNotes([old], [], [claimed]), [claimed]);
});

test('teammates can complete and reopen without replacing the owner’s markers', () => {
  const ref = {id:'one', relative_path:'a', name:'a', timecode:'00:01', completed:false};
  const base = {...task('locked'), owner:'A', read_only:true, references:[ref,{...ref,id:'two'}]};
  const remote = {...patchMarker(base,'two',{completed:true}),text:'Updated'};
  const local = patchMarker(base,'one',{completed:true,text:'not allowed'});
  const done = setTaskDone(remote,true);
  assert.deepEqual(rebaseNotes([base],[local],[remote]),[done]);
  assert.deepEqual(rebaseNotes([done],[setTaskDone(done,false)],[done]),[setTaskDone(remote,false)]);
  assert.deepEqual(rebaseNotes([base],[local],[]),[]);
});

test('rejected saves still show remote updates without losing the draft', async () => {
  let shared = [task('local')];
  let shown: NoteTask[] = [];
  let status = '';
  const sync = new ClientNotesSync({
    load: async () => shared,
    save: async () => { throw Error('share is read-only'); },
  }, rows => { shown = rows; }, value => { status = value; });
  await sync.refresh();
  sync.update([task('local', 'draft')]);
  shared = [task('local'), task('other')];
  await sync.refresh(true);
  assert.deepEqual(shown, [task('local', 'draft'), task('other')]);
  assert.equal(status, 'error');
  shared = [task('local'), task('other', 'changed again')];
  await sync.refresh(true);
  assert.equal(shown[1].text, 'changed again');
});

test('a stalled write allows reads and a late save cannot roll back another PC', async () => {
  const pending = deferred<NoteTask[]>();
  let shared = [task('mine')];
  let shown: NoteTask[] = [];
  let writes = 0;
  const sync = new ClientNotesSync({
    load: async () => structuredClone(shared),
    save: async () => { writes++; return pending.promise; },
  }, rows => { shown = rows; }, () => {});
  await sync.refresh();
  sync.update([task('mine', 'sent')]);
  const saving = sync.refresh(true);
  sync.update([task('mine', 'still typing')]);
  shared = [task('mine', 'sent'), {...task('theirs'), owner:'B', read_only:true}];
  await sync.refresh(true);
  assert.equal(shown[1].text, 'theirs');
  pending.resolve([task('mine', 'sent')]);
  await saving;
  assert.equal(writes, 1);
  assert.deepEqual(shown, [task('mine','still typing'), shared[1]]);
});
