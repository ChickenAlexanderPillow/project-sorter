export type IssueType = '' | 'note' | 'remove' | 'fix' | 'replace' | 'insert' | 'check';
export type Drawing = {id:string; shape:'circle'|'arrow'|'box'|'freehand'; points?:[number,number][]; x:number; y:number; end_x:number; end_y:number; at:number};
export type NoteReference = { issue?: IssueType; completed?: boolean; replacement?:string; drawings?:Drawing[]; id: string; relative_path: string; name: string; timecode: string; end_timecode?: string; text?: string };
export type NoteTask = { owner?: string; read_only?: boolean; issue?: IssueType; id: string; text: string; completed: boolean; references: NoteReference[] };
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

// Rebase edits made during an outstanding request onto its returned snapshot.
// Stable IDs preserve focus and the blank input row in the component.
export function rebaseNotes(base: NoteTask[], local: NoteTask[], remote: NoteTask[]): NoteTask[] {
  const result = remote.map(task => ({ ...task }));
  for (const before of base) {
    if (!local.some(task => task.id === before.id)) {
      const index = result.findIndex(task => task.id === before.id);
      if (index >= 0 && !result[index].read_only && same(result[index], before)) result.splice(index, 1);
    }
  }
  for (const task of local) {
    const before = base.find(item => item.id === task.id);
    if (same(task, before)) continue;
    const index = result.findIndex(item => item.id === task.id);
    if (result[index]?.read_only || task.read_only) {
      // Reapply only pending checkmarks to the latest owner's content.
      if (!before || index < 0) continue;
      const saved = result[index];
      const references = saved.references.map(ref => {
        const old = before.references.find(r => r.id === ref.id);
        const next = task.references.find(r => r.id === ref.id);
        return ref.timecode && old && next && !!old.completed !== !!next.completed
          ? { ...ref, completed: !!next.completed } : ref;
      });
      const markers = references.filter(ref => ref.timecode);
      const completed = markers.length ? markers.every(ref => ref.completed)
        : task.completed !== before.completed ? task.completed : saved.completed;
      result[index] = { ...saved, references, completed };
      continue;
    }
    if (index < 0 || !before) {
      if (index < 0) result.push(task); else result[index] = task;
      continue;
    }
    const merged = { ...result[index] };
    if (task.issue !== before.issue) merged.issue = task.issue;
    if (task.text !== before.text) merged.text = task.text;
    if (task.completed !== before.completed) merged.completed = task.completed;
    const refs = [...merged.references];
    for (const old of before.references) {
      if (!task.references.some(ref => ref.id === old.id)) {
        const ri = refs.findIndex(ref => ref.id === old.id);
        if (ri >= 0 && same(refs[ri], old)) refs.splice(ri, 1);
      }
    }
    for (const ref of task.references) {
      const old = before.references.find(item => item.id === ref.id);
      if (same(ref, old)) continue;
      const ri = refs.findIndex(item => item.id === ref.id);
      if (ri < 0) refs.push(ref);
      else refs[ri] = { ...refs[ri], ...Object.fromEntries(Object.entries(ref).filter(([key, value]) => !old || !same(value, old[key as keyof NoteReference]))) };
    }
    merged.references = refs;
    result[index] = merged;
  }
  const reordered = !same(base.filter(t => local.some(l => l.id === t.id)).map(t => t.id), local.filter(t => base.some(b => b.id === t.id)).map(t => t.id));
  if (reordered) {
    const order = local.map(t => t.id);
    result.sort((a, b) => (order.indexOf(a.id) < 0 ? Infinity : order.indexOf(a.id)) - (order.indexOf(b.id) < 0 ? Infinity : order.indexOf(b.id)));
  }
  return result;
}

type Transport = {
  load: () => Promise<NoteTask[]>;
  save: (tasks: NoteTask[], base: NoteTask[]) => Promise<NoteTask[]>;
};
export class ClientNotesSync {
  private base: NoteTask[] | null = null;
  private local: NoteTask[] = [];
  private running = false;
  private refreshRequested = false;
  private readRequested = false;
  private write: { started: number; reading: boolean } | null = null;
  private stopped = false;
  private changedAt = 0;
  private dirtySince = 0;
  private transport: Transport;
  private onTasks: (tasks: NoteTask[]) => void;
  private onStatus: (status: 'saved' | 'saving' | 'error', error: string) => void;
  constructor(transport: Transport, onTasks: (tasks: NoteTask[]) => void,
    onStatus: (status: 'saved' | 'saving' | 'error', error: string) => void) {
    this.transport = transport;
    this.onTasks = onTasks;
    this.onStatus = onStatus;
  }

  update(tasks: NoteTask[]) {
    if (same(tasks, this.local)) return false;
    if (same(this.local, this.base)) this.dirtySince = Date.now();
    this.local = tasks;
    this.changedAt = Date.now();
    this.onStatus('saving', '');
    return true;
  }

  // A stalled share must not block all subsequent polls. Ignore late reads.
  private async read() {
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      return await Promise.race([
        this.transport.load(),
        new Promise<never>((_, reject) => {
          timer = setTimeout(() => reject(Error('Shared notes read timed out')), 10000);
        }),
      ]);
    } finally {
      clearTimeout(timer);
    }
  }

  private accept(remote: NoteTask[], before: NoteTask[] | null) {
    const next = before === null ? remote : rebaseNotes(before, this.local, remote);
    const changed = this.base === null || !same(next, this.local);
    this.base = remote;
    this.local = next;
    if (!this.stopped && changed) this.onTasks(next);
  }

  // Watch notifications can arrive during a read or our own atomic save.
  // Read again after it settles, without flushing a half-typed local edit.
  async remoteChanged(): Promise<void> {
    if (this.stopped) return;
    if (this.running) {
      this.readRequested = true;
      return;
    }
    await this.refresh(true, true);
  }

  async refresh(force = false, readOnly = false): Promise<void> {
    if (this.stopped) return;
    if (this.running) {
      const write = this.write;
      if (!write) {
        if (force) this.refreshRequested = true;
        return;
      }
      // Allow a read while waiting for the NAS writer lock. Never start a
      // second write or apply a late read after the write has finished.
      if (write.reading || (!force && Date.now() - write.started < 1000)) return;
      write.reading = true;
      try {
        const remote = await this.read();
        if (this.write === write && !this.stopped) {
          if (!same(remote, this.base)) this.accept(remote, this.base);
          if (Date.now() - write.started >= 10000) this.onStatus('error', 'Still waiting for the shared folder to save notes.');
        }
      } catch (reason) {
        if (this.write === write && !this.stopped) this.onStatus('error', String(reason));
      } finally {
        write.reading = false;
      }
      return;
    }
    const dirty = !readOnly && this.base !== null && !same(this.local, this.base);
    if (dirty && !force && Date.now() - this.changedAt < 350 && Date.now() - this.dirtySince < 1000) return;
    this.running = true;
    const submitted = this.local;
    const original = this.base;
    try {
      if (dirty) {
        this.write = { started: Date.now(), reading: false };
        let saved: NoteTask[];
        try {
          saved = await this.transport.save(submitted, original!);
        } finally {
          this.write = null;
        }
        // A concurrent poll may already have seen a newer revision.
        if (this.base !== original && !this.stopped) saved = await this.read();
        this.accept(saved, submitted);
      } else {
        this.accept(await this.read(), original);
      }
      if (!this.stopped) this.onStatus(same(this.local, this.base) ? 'saved' : 'saving', '');
    } catch (reason) {
      if (!this.stopped) this.onStatus('error', String(reason));
      // Repeated save failures used to prevent every future read.
      if (dirty && !this.stopped) {
        try { this.accept(await this.read(), this.base); }
        catch { /* Keep the save error and retry on the next poll. */ }
      }
    } finally {
      this.running = false;
      if (this.readRequested && !this.stopped) {
        this.readRequested = false;
        void this.remoteChanged();
      } else if (this.refreshRequested && !this.stopped) {
        this.refreshRequested = false;
        void this.refresh(true);
      }
      // Leaving a client must not discard its debounce or edits made during a save.
      if (this.stopped && this.base !== null && !same(this.local, this.base)) {
        const pending = this.local;
        try { this.base = await this.transport.save(pending, this.base); } catch (reason) { console.error('Could not finish saving client notes', reason); }
      }
    }
  }

  stop() {
    // Start the final save before suppressing UI callbacks.
    if (!this.running) void this.refresh(true);
    this.stopped = true;
  }
}

export function setTaskDone(task: NoteTask, completed: boolean): NoteTask {
  return { ...task, completed, references: task.references.map(ref => ref.timecode ? {...ref, completed} : ref) };
}

export function patchMarker(task: NoteTask, id: string, patch: Partial<NoteReference> | null): NoteTask {
  const references = patch ? task.references.map(ref => ref.id === id ? {...ref, ...patch} : ref)
    : task.references.filter(ref => ref.id !== id);
  const markers = references.filter(ref => ref.timecode);
  const recalculate = !patch || patch.completed !== undefined;
  const completed = recalculate && markers.length ? markers.every(ref => ref.completed ?? task.completed) : task.completed;
  return {...task, references, completed};
}

// Older markers can contain a copy of the parent instruction. Keep the stored
// value intact and only suppress it when presenting the marker.
export function markerCaption(task:string, caption = '') {
  const normalize=(text:string)=>text.trim().replace(/\s+/g,' ').toLowerCase();
  return normalize(task)===normalize(caption)?'':caption;
}
