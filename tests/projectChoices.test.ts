import { test } from 'node:test';
import assert from 'node:assert/strict';
import { projectAge, projectChoices } from '../src/components/projectChoices.ts';

test('picker orders by modification but opens the newest Premiere project', () => {
  const older = {name:'old.prproj', modified_ms:10};
  const latest = {name:'new.PRPROJ', modified_ms:20};
  const graphics = {name:'lower thirds.aep', modified_ms:30};
  const files = [older, latest, graphics];
  assert.deepEqual(projectChoices(files), {primary:latest, projects:[graphics, latest, older]});
  assert.equal(files[0], older);
});

test('picker falls back to latest other project, missing dates last, or no project', () => {
  const dated = {name:'final.drp', modified_ms:42};
  const unknown = {name:'test.blend', modified_ms:null};
  assert.equal(projectChoices([unknown, dated]).primary, dated);
  assert.equal(projectChoices([]).primary, undefined);
});

test('relative modification time handles minutes, hours, days and missing metadata', () => {
  assert.equal(projectAge(null), '');
  assert.equal(projectAge(1, 0), 'Just now');
  assert.equal(projectAge(0, 60_000), '1m ago');
  assert.equal(projectAge(0, 3_600_000), '1h ago');
  assert.equal(projectAge(0, 86_400_000), '1d ago');
});
