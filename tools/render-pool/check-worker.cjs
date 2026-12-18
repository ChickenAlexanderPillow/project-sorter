// Exercise the packaged executable against a newly created temporary workspace.
const assert = require('node:assert/strict')
const { spawnSync } = require('node:child_process')
const path = require('node:path')
const root = path.resolve(process.argv[2] || 'src-tauri/resources')
const run = (args) => {
  const child = spawnSync(path.join(root, 'approvals', 'RenderPool.exe'), args, {
    windowsHide: true, encoding: 'utf8', timeout: 20000,
    env: { ...process.env, PATH: process.env.SystemRoot + '\\System32', DOTNET_ROOT: 'X:\\missing' }
  })
  assert.ifError(child.error)
  return child
}
for (const args of [[], ['--phase2-simulator', 'a'.repeat(32), 'a'],
  ['--phase3-approvals', 'b'.repeat(32), 'b'], ['--check-disabled', 'extra']]) {
  assert.equal(run(args).status, 2)
}
const check = run(['--check-disabled'])
assert.equal(check.status, 0)
const result = JSON.parse(check.stdout)
assert.equal(result.enabled, false)
assert.equal(result.hardware.metrics.origin, 'observed')
console.log('Disabled worker passed argument rejection, isolated runtime, telemetry and exit checks')

// The same hidden executable Pepper uses, with no developer runtime on PATH.
// No live paths or delegation receipts are accepted by this check.
const { spawn } = require('node:child_process')
const { createInterface } = require('node:readline')
const { once } = require('node:events')
const fs = require('node:fs')
const os = require('node:os')
const { randomUUID } = require('node:crypto')

async function managed() {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'PepperPreflight-'))
  const workspace = path.join(base, 'The Huddle', 'Production')
  const exportsDir = path.join(workspace, 'Show', 'Sample_GAME', '03_EXPORTS')
  fs.mkdirSync(exportsDir, { recursive: true })
  fs.writeFileSync(path.join(exportsDir, 'sample.mp4'), 'fixture')
  const children = []
  const rows = new Map()
  const wait = async condition => {
    const end = Date.now() + 60000
    while (!condition()) {
      assert.ok(Date.now() < end && children.every(c => c.exitCode === null), 'Worker registration failed')
      await new Promise(resolve => setTimeout(resolve, 250))
    }
  }
  try {
    for (let i = 0; i < 2; i++) {
      const id = randomUUID().replaceAll('-', '')
      const child = spawn(path.join(root, 'approvals', 'RenderPool.exe'),
        ['--managed', workspace, path.join(base, id), id], {
          windowsHide: true,
          env: { ...process.env, PATH: path.join(process.env.SystemRoot, 'System32'), DOTNET_ROOT: 'X:\\missing' }
        })
      children.push(child)
      child.stderr.resume()
      createInterface({ input: child.stdout }).on('line', line => rows.set(id, JSON.parse(line)))
      await wait(() => rows.get(id)?.mode === 'disabled')
    }
    await wait(() => [...rows.values()].every(row => row.workers.length === 2 &&
      row.workers.every(w => w.status.sequence >= 2 && w.availability !== 'offline')))
    for (const [id, row] of rows) {
      assert.equal(row.workerId, id)
      assert.equal(row.mode, 'disabled')
      assert.equal(row.ready, false)
      assert.ok(row.gpu === null || (Number.isFinite(row.gpu) && row.gpu >= 0 && row.gpu <= 100))
      assert.deepEqual(row.jobs, [])
      for (const { status } of row.workers) {
        assert.equal(status.load.origin, 'observed')
        assert.equal(status.adobeOrigin, 'observed')
      }
    }
    assert.deepEqual(fs.readdirSync(exportsDir), ['sample.mp4'])
    assert.equal(fs.readFileSync(path.join(exportsDir, 'sample.mp4'), 'utf8'), 'fixture')
  } finally {
    await Promise.all(children.map(async child => {
      if (child.exitCode !== null) return
      const exited = once(child, 'exit')
      const timeout = setTimeout(() => child.kill(), 20000)
      child.stdin.end()
      try { assert.equal((await exited)[0], 0) } finally { clearTimeout(timeout) }
    }))
  }
  console.log('Two packaged workers registered disabled, observed each other and exited cleanly')
}
managed().catch(error => { console.error(error); process.exitCode = 1 })
