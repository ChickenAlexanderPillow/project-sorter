const assert = require('node:assert/strict')
const { readFileSync } = require('node:fs')
const [built, extracted] = process.argv.slice(2).map(path => readFileSync(path))
assert.equal(extracted.length, built.length, 'App size changed')
if (!built.equals(extracted)) {
  const offset = built.findIndex((byte, i) => byte !== extracted[i])
  assert.equal(built.subarray(offset, offset + 4).toString('hex'), '554e4b00', 'Expected UNK marker')
  built.write('NSS', offset, 'ascii')
  assert.ok(built.equals(extracted), 'Expected only the NSIS marker change')
}
console.log('Installed app matches Cargo output')
