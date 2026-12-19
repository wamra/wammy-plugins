// Run with: node --test plugins/index-status/scripts
import test from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const SCRIPT = path.join(path.dirname(fileURLToPath(import.meta.url)), 'index-status.mjs')

const stage = (id, label, total, done, pending = 0, failed = 0) => ({ id, label, unit: 'items', total, done, pending, failed })

// A fake plugin binary: answers `version` and `status --json` with a fixed envelope.
function fake(dir, name, envelope, { version = 'v9.9.9' } = {}) {
  const f = path.join(dir, name)
  const body = envelope === null
    ? `#!/bin/sh\nif [ "$1" = version ]; then echo "${name} ${version}"; exit 0; fi\necho "unknown command status" >&2; exit 2\n`
    : `#!/bin/sh\nif [ "$1" = version ]; then echo "${name} ${version}"; exit 0; fi\ncat <<'EOF'\n${JSON.stringify(envelope)}\nEOF\n`
  fs.writeFileSync(f, body, { mode: 0o755 })
  return f
}

const envelope = (plugin, indexes) => ({ schema: 'index-status/1', plugin, version: 'v9.9.9', taken: new Date().toISOString(), indexes })
const sessions = envelope('session-index', [{
  id: 'archive', kind: 'sessions', path: '/x', state: 'warn', size_bytes: 1 << 30,
  stages: [stage('files', 'Transcript files', 10, 10), stage('embedded', 'Embedded', 100, 90, 10)],
  counts: { sessions: 3, records: 50, chunks: 100, chunks_embedded: 90, summaries_done: 5, summaries_failed: 0, summaries_pending: 2, files: 10 },
  attention: [{ severity: 'medium', text: '10 chunks are not embedded yet.', command: 'session-index embed' }],
  checks: [], last_run: { finished: new Date().toISOString(), outcome: 'ok', summary: 'ok' },
}])

function setup(t, bins) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ixs-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  const args = []
  for (const [name, env, opts] of bins) args.push('--bin', `${name}=${fake(dir, name, env, opts)}`)
  return { dir, args }
}

const run = (args, cwd) => spawnSync('node', [SCRIPT, ...args], { cwd, encoding: 'utf8', env: { ...process.env, CLAUDE_CONFIG_DIR: '/nonexistent', INDEX_STATUS_SCAN: '' } })

test('console summary lists the index and its attention item, exit 0 without failures', t => {
  const { dir, args } = setup(t, [['session-index', sessions]])
  const r = run([...args, '--only', 'session-index'], dir)
  assert.equal(r.status, 0, r.stderr)
  assert.match(r.stdout, /sessions {2}archive/)
  assert.match(r.stdout, /NEEDS ATTENTION/)
  assert.match(r.stdout, /session-index embed/)
})

test('runs when started through a symlinked plugin folder (synced or relocated ~/.claude)', t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ixs-link-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  const link = path.join(dir, 'scripts')
  fs.symlinkSync(path.dirname(SCRIPT), link, 'dir')
  const r = spawnSync('node', [path.join(link, 'index-status.mjs'), '--help'], { encoding: 'utf8' })
  assert.equal(r.status, 0, r.stderr)
  assert.match(r.stdout, /^index-status: status of every installed index plugin/)
})

test('a failing index gives exit 1', t => {
  const bad = structuredClone(sessions)
  bad.indexes[0].state = 'fail'
  const { dir, args } = setup(t, [['session-index', bad]])
  assert.equal(run([...args, '--only', 'session-index'], dir).status, 1)
})

test('a binary without status is reported as needing an update, not as a crash', t => {
  const { dir, args } = setup(t, [['session-index', null]])
  const r = run([...args, '--only', 'session-index'], dir)
  assert.equal(r.status, 0, r.stderr)
  assert.match(r.stdout, /no status command/)
  assert.match(r.stdout, /claude plugin update session-index/)
})

test('the same finding in several repositories is one attention item', t => {
  const repo = (id, n) => ({ id, kind: 'code', path: `/r/${id}`, state: 'fail', stages: [stage('files', 'Source files', 1, 1), stage('embedded', 'Embedded', n, 0, n)], counts: {}, attention: [{ severity: 'high', text: `Embeddings are off: none of ${n} chunks has one.`, command: 'code-index config upgrade --write' }] })
  const { dir, args } = setup(t, [['code-index', envelope('code-index', [repo('a', 5), repo('b', 7)])]])
  for (const r of ['a', 'b']) fs.mkdirSync(path.join(dir, r, '.index'), { recursive: true })
  const out = run([...args, '--only', 'code-index', '--root', path.join(dir, 'a'), '--root', path.join(dir, 'b')], dir)
  assert.equal(out.status, 1)
  assert.equal((out.stdout.match(/code-index config upgrade/g) || []).length, 1)
  assert.match(out.stdout, /Same in 2 indexes/)
})

test('html output is self-contained and carries the data', t => {
  const { dir, args } = setup(t, [['session-index', sessions]])
  const out = path.join(dir, 'page.html')
  const r = run([...args, '--only', 'session-index', '--html', '--out', out], dir)
  assert.equal(r.status, 0, r.stderr)
  const html = fs.readFileSync(out, 'utf8')
  assert.ok(html.includes('"kind":"sessions"'))
  assert.ok(!html.includes('/*DATA*/') && !html.includes('/*D3*/'))
  assert.ok(!/(src|href)="https?:/.test(html), 'no external resource')
})

test('--json prints the bundle', t => {
  const { dir, args } = setup(t, [['session-index', sessions]])
  const j = JSON.parse(run([...args, '--only', 'session-index', '--json'], dir).stdout)
  assert.equal(j.schema, 'index-status-bundle/1')
  assert.equal(j.indexes.length, 1)
})

test('unknown option is refused', () => {
  assert.equal(run(['--nope'], os.tmpdir()).status, 2)
})
