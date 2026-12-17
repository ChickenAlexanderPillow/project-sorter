const assert = require('node:assert/strict')
const { readFileSync } = require('node:fs')
const [built, extracted] = process.argv.slice(2).map(path => readFileSync(path))
assert.equal(extracted.length, built.length, 'App size changed')
if (!built.equals(extracted)) {
  // The marker is a Rust string slice. The next byte is unrelated binary data.
  const marker = Buffer.from('__TAURI_BUNDLE_TYPE_VAR_UNK')
  const offset = built.indexOf(marker)
  assert.notEqual(offset, -1, 'Missing Tauri bundle marker')
  assert.equal(built.lastIndexOf(marker), offset, 'Ambiguous Tauri bundle marker')
  built.write('NSS', offset + marker.length - 3, 'ascii')
  assert.ok(built.equals(extracted), 'Expected only the NSIS marker change')
}
console.log('Installed app matches Cargo output')
