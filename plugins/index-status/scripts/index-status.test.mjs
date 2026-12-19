// Run with: node --test plugins/index-status/scripts/index-status.test.mjs
import test from 'node:test'
import assert from 'node:assert/strict'
import { execFile, execFileSync, spawn, spawnSync } from 'node:child_process'
import http from 'node:http'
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

// ---- live server ------------------------------------------------------------------------------------------------

// A fake session-index that answers with whatever envelope is in its JSON file, so a test can change it.
function fakeLive(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ixs-live-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  const data = path.join(dir, 'env.json')
  fs.writeFileSync(data, JSON.stringify(sessions))
  const bin = path.join(dir, 'session-index')
  fs.writeFileSync(bin, `#!/bin/sh\nif [ "$1" = version ]; then echo "session-index v9.9.9"; exit 0; fi\ncat "${data}"\n`, { mode: 0o755 })
  return { dir, data, args: ['--only', 'session-index', '--bin', `session-index=${bin}`] }
}

const env = { ...process.env, CLAUDE_CONFIG_DIR: '/nonexistent', INDEX_STATUS_SCAN: '', INDEX_STATUS_PORT: '' }

// Starts `serve --foreground --port 0` and resolves with its URL once it prints it.
function startServer(t, args, cwd) {
  const child = spawn('node', [SCRIPT, 'serve', '--foreground', '--port', '0', '--interval', '5', ...args], { cwd, env })
  t.after(() => child.kill())
  return new Promise((resolve, reject) => {
    let out = ''
    child.stdout.on('data', c => { out += c; const m = out.match(/serving (http:\/\/127\.0\.0\.1:\d+\/)/); if (m) resolve(m[1]) })
    child.on('exit', code => reject(new Error(`server exited ${code}`)))
  })
}

// node:http, not fetch: fetch drops a Host header it is given.
const get = (url, headers = {}) => new Promise((resolve, reject) => {
  http.get(url, { headers }, res => { let body = ''; res.setEncoding('utf8'); res.on('data', c => { body += c }); res.on('end', () => resolve({ status: res.statusCode, body })) }).on('error', reject)
})

test('serve: the page is live, and the change signature moves only when the data does', async t => {
  const { dir, data, args } = fakeLive(t)
  const url = await startServer(t, args, dir)
  const page = await get(url)
  assert.equal(page.status, 200)
  assert.ok(page.body.includes('"kind":"sessions"'))
  assert.ok(page.body.includes("connect-src 'self'"), 'the policy lets the page call its server')
  assert.ok(page.body.includes('const LIVE='))
  const s1 = JSON.parse((await get(url + 'state')).body)
  assert.match(s1.sig, /^[0-9a-f]{16}$/)
  await new Promise(r => setTimeout(r, 3300)) // past the cache time for --interval 5
  const s2 = JSON.parse((await get(url + 'state')).body)
  assert.notEqual(s2.taken, s1.taken, 'the indexes were read again')
  assert.equal(s2.sig, s1.sig, 'same data, same signature')
  const changed = structuredClone(sessions)
  changed.indexes[0].stages[1].done = 95
  fs.writeFileSync(data, JSON.stringify(changed))
  await new Promise(r => setTimeout(r, 3300))
  const s3 = JSON.parse((await get(url + 'state')).body)
  assert.notEqual(s3.sig, s1.sig, 'changed data, new signature')
})

test('serve: refuses a foreign Host header and anything but GET', async t => {
  const { dir, args } = fakeLive(t)
  const url = await startServer(t, args, dir)
  assert.equal((await get(url + 'health', { host: 'example.com' })).status, 403)
  assert.equal((await fetch(url + 'state', { method: 'POST' })).status, 405)
  assert.equal(JSON.parse((await get(url + 'health')).body).app, 'index-status')
})

test('serve: a port held by another program is a loud error', async t => {
  const other = http.createServer((_q, s) => { s.writeHead(404); s.end() })
  await new Promise(r => other.listen(0, '127.0.0.1', r))
  t.after(() => other.close())
  const { dir, args } = fakeLive(t)
  const r = await new Promise(resolve => execFile('node', [SCRIPT, 'serve', '--port', String(other.address().port), ...args], { cwd: dir, env }, (err, stdout, stderr) => resolve({ code: err ? err.code : 0, stderr })))
  assert.equal(r.code, 2)
  assert.match(r.stderr, /used by another program/)
})

test('serve in the background, reuse it, stop it', async t => {
  const { dir, args } = fakeLive(t)
  const probe = http.createServer()
  await new Promise(r => probe.listen(0, '127.0.0.1', r))
  const port = String(probe.address().port)
  await new Promise(r => probe.close(r))
  const cli = a => new Promise(resolve => execFile('node', [SCRIPT, ...a, '--port', port], { cwd: dir, env }, (err, stdout, stderr) => resolve({ code: err ? err.code : 0, stdout, stderr })))
  t.after(() => cli(['stop']))
  const a = await cli(['serve', ...args])
  assert.equal(a.code, 0, a.stderr)
  assert.equal(a.stdout.trim(), `http://127.0.0.1:${port}/`)
  assert.equal((await get(a.stdout.trim())).status, 200)
  const b = await cli(['serve', ...args])
  assert.equal(b.code, 0, b.stderr)
  assert.match(b.stderr, /already running/)
  const c = await cli(['stop'])
  assert.equal(c.code, 0, c.stderr)
  assert.match(c.stdout, /stopped/)
  assert.match((await cli(['stop'])).stdout, /no server/)
})

test('the static --html page stays offline', t => {
  const { dir, args } = setup(t, [['session-index', sessions]])
  const out = path.join(dir, 'page.html')
  assert.equal(run([...args, '--only', 'session-index', '--html', '--out', out], dir).status, 0)
  const html = fs.readFileSync(out, 'utf8')
  assert.ok(!html.includes('connect-src') && !html.includes('const LIVE='))
})

// ---- models and search ------------------------------------------------------------------------------------------

const speed = (stage, model, items, ms, tin, tout) => ({ stage, model, since: '2026-12-18T10:00:00Z', last: '2026-12-18T11:00:00Z', calls: items, items, failed: 0, chars_in: items * 400, chars_out: 0, tokens_in: tin, tokens_out: tout, ms, wall_ms: ms, by_day: [['2026-12-18', items, ms, ms]] })
const codeRepo = (id, done, sp) => ({
  id, kind: 'code', path: `/r/${id}`, state: 'ok', stages: [stage('files', 'Source files', 1, 1), stage('embedded', 'Embedded', done, done)], counts: {}, attention: [],
  models: [{ stage: 'embed', label: 'Embedding', model: 'ollama|embeddinggemma|768|x|v1', current: true, unit: 'chunks', items: { total: done, done, pending: 0, failed: 0 }, by_day: [['2026-12-18', done]], speed: sp }],
  search: { since: '2026-12-18T10:00:00Z', last: '2026-12-18T12:00:00Z', searches: 4, zero: 1, opened: 2, opens: 3, query_embeds: 2, query_embed_ms_p50: 100, query_embed_ms_p95: 300,
    routes: [{ route: 'vector', searches: 3, zero: 0, opened: 2, ms_p50: 200, ms_p95: 900 }, { route: 'fts', searches: 1, zero: 1, opened: 0, ms_p50: 20, ms_p95: 20 }], legs: [{ leg: 'fts+vector', results: 5, opened: 1 }], by_day: [['2026-12-18', 4, 2]] },
})

test('models of several indexes are added up by stage and model, in the console and in the page', t => {
  const env = envelope('code-index', [codeRepo('a', 100, speed('embed', 'ollama|embeddinggemma|768|x|v1', 100, 10000, 8000, 0)), codeRepo('b', 300, null)])
  const { dir, args } = setup(t, [['code-index', env]])
  for (const r of ['a', 'b']) fs.mkdirSync(path.join(dir, r, '.index'), { recursive: true })
  const roots = ['--only', 'code-index', '--root', path.join(dir, 'a'), '--root', path.join(dir, 'b')]
  const text = run([...args, ...roots], dir)
  assert.equal(text.status, 0, text.stderr)
  assert.match(text.stdout, /MODELS/)
  assert.match(text.stdout, /Embedding\s+embeddinggemma\s+400 of 400 chunks · 10\.0 chunks\/s · 0\.10 s each · 800 tokens\/s/)
  assert.match(text.stdout, /Search\s+8 searches: vector 75\.0%, fts 25\.0% · 25\.0% found nothing · 50\.0% had a result opened/)
  const out = path.join(dir, 'page.html')
  assert.equal(run([...args, ...roots, '--html', '--out', out], dir).status, 0)
  const D = JSON.parse(fs.readFileSync(out, 'utf8').match(/const D=(\{.*\});\n/)[1])
  assert.equal(D.have.models, true)
  const g = D.m.find(x => x.kind === 'code')
  assert.equal(g.indexes, 2)
  assert.deepEqual(g.models.map(m => [m.name, m.provider, m.indexes, m.items.done, m.speed.items]), [['embeddinggemma', 'ollama', 2, 400, 100]])
  assert.deepEqual([g.search.searches, g.search.opened, g.search.routes[0].route, g.search.routes[0].ms_p95, g.search.legs[0].results], [8, 4, 'vector', 900, 10])
})

test('an index that reports no models leaves the console and the Models tab out', t => {
  const { dir, args } = setup(t, [['session-index', sessions]])
  const text = run([...args, '--only', 'session-index'], dir)
  assert.ok(!text.stdout.includes('MODELS'))
  const out = path.join(dir, 'page.html')
  assert.equal(run([...args, '--only', 'session-index', '--html', '--out', out], dir).status, 0)
  const D = JSON.parse(fs.readFileSync(out, 'utf8').match(/const D=(\{.*\});\n/)[1])
  assert.equal(D.have.models, false)
  assert.equal(D.m[0].reported, false)
})

// ---- capacity: preset, embed backlog with rate and ETA, summarize backlog ---------------------------------------

// A session-index document with an embed backlog of `pending` chunks; `sp` is the measured speed (or null).
const capDoc = ({ preset = true, err = false, sp = null, pending = 100 } = {}) => envelope('session-index', [{
  id: 'archive', kind: 'sessions', path: '/x', state: 'warn', size_bytes: 1 << 20,
  stages: [{ ...stage('embedded', 'Embedded', 1000, 1000 - pending, pending), unit: 'chunks' }, stage('summarized', 'Summarized', 50, 40, 10)],
  counts: {}, last_run: { finished: new Date().toISOString(), outcome: 'ok', summary: 'ok' },
  checks: preset ? [{ name: 'preset', status: 'info', detail: 'auto -> lite (8 GiB RAM, 8 CPUs)' }] : [],
  attention: err ? [{ severity: 'medium', text: `${pending} chunks are not embedded yet, 0 failed.`, command: 'session-index embed' }, { severity: 'medium', text: 'The last embed run (2026-12-18T10:00:00Z) said: ollama: connection refused', command: 'session-index embed' }] : [],
  models: sp ? [{ stage: 'embed', label: 'Embedding', model: 'ollama|m|768|x|v1', current: true, unit: 'chunks', items: { total: 1000, done: 1000 - pending, pending, failed: 0 }, speed: sp }] : [],
}])
const pageData = f => JSON.parse(fs.readFileSync(f, 'utf8').match(/const D=(\{.*\});\n/)[1])

test('capacity: the preset shows in the console and in the page data', t => {
  const { dir, args } = setup(t, [['session-index', capDoc()]])
  const a = [...args, '--only', 'session-index']
  const r = run(a, dir)
  assert.equal(r.status, 0, r.stderr)
  assert.match(r.stdout, /sessions {2}archive.* · preset auto -> lite \(8 GiB RAM, 8 CPUs\)/)
  const out = path.join(dir, 'page.html')
  assert.equal(run([...a, '--html', '--out', out], dir).status, 0)
  assert.equal(pageData(out).s.preset, 'auto -> lite (8 GiB RAM, 8 CPUs)')
})

test('capacity: a document from an older tool without the preset check shows none and does not fail', t => {
  const { dir, args } = setup(t, [['session-index', capDoc({ preset: false })]])
  const a = [...args, '--only', 'session-index']
  const r = run(a, dir)
  assert.equal(r.status, 0, r.stderr)
  assert.ok(!/preset/.test(r.stdout))
  const out = path.join(dir, 'page.html')
  assert.equal(run([...a, '--html', '--out', out], dir).status, 0)
  assert.equal(pageData(out).s.preset, '')
})

test('capacity: a failed embed run is shown next to the embed backlog', t => {
  const { dir, args } = setup(t, [['session-index', capDoc({ err: true })]])
  const r = run([...args, '--only', 'session-index'], dir)
  assert.match(r.stdout, /embed backlog: 100 chunks waiting · rate unknown\n {4}last embed run failed \(2026-12-18T10:00:00Z\): ollama: connection refused/)
})

test('capacity: the ETA is computed from the measured rate', t => {
  // 100 chunks in 100 s of clock time = 1 chunk/s; 100 waiting = 100 s, about 2 min
  const { dir, args } = setup(t, [['session-index', capDoc({ sp: speed('embed', 'ollama|m|768|x|v1', 100, 100000, 0, 0) })]])
  const a = [...args, '--only', 'session-index']
  const r = run(a, dir)
  assert.match(r.stdout, /embed backlog: 100 chunks waiting · 1\.00 chunks\/s, about 2 min to clear/)
  assert.match(r.stdout, /summarize backlog: 10 items waiting · lower priority, waits for embedding/)
  const out = path.join(dir, 'page.html')
  assert.equal(run([...a, '--html', '--out', out], dir).status, 0)
  assert.ok(pageData(out).s.backlog.some(l => /about 2 min to clear/.test(l)))
})

test('capacity: no measured rate gives no ETA, and code-index shows the preset and the skipped summarize', t => {
  const repo = codeRepo('a', 100, null)
  repo.checks = [{ name: 'preset', status: 'info', detail: 'lite' }]
  repo.stages = [{ ...stage('embedded', 'Embedded', 100, 60, 40), unit: 'chunks' }, stage('summarized', 'Summarized', 10, 0, 10)]
  repo.last_run = { finished: new Date().toISOString(), outcome: 'ok', summary: 'indexed 3 files; summarize skipped: 40 chunks are waiting to be embedded; embedding comes first' }
  const { dir, args } = setup(t, [['code-index', envelope('code-index', [repo])]])
  fs.mkdirSync(path.join(dir, 'a', '.index'), { recursive: true })
  const r = run([...args, '--only', 'code-index', '--root', path.join(dir, 'a')], dir)
  assert.equal(r.status, 0, r.stderr)
  assert.match(r.stdout, /code {2}1 repository · preset lite/)
  assert.match(r.stdout, /embed backlog: 40 chunks waiting · rate unknown/)
  assert.ok(!/about .* to clear/.test(r.stdout))
  assert.match(r.stdout, /last run: summarize skipped: 40 chunks are waiting to be embedded; embedding comes first/)
})

test('capacity: tiny or zero rates are unknown, short ETAs say under a minute, 1 is singular', t => {
  const mk = sp => { const d = capDoc({ sp, pending: 1 }); d.indexes[0].stages[1].pending = 1; return d }
  let c = setup(t, [['session-index', mk(speed('embed', 'ollama|m|768|x|v1', 100, 1283, 0, 0))]])
  let r = run([...c.args, '--only', 'session-index'], c.dir)
  assert.match(r.stdout, /embed backlog: 1 chunk waiting · 77\.9 chunks\/s, under a minute to clear/)
  assert.match(r.stdout, /summarize backlog: 1 item waiting/)
  c = setup(t, [['session-index', capDoc({ sp: { ...speed('embed', 'ollama|m|768|x|v1', 0, 0, 0, 0) } })]])
  r = run([...c.args, '--only', 'session-index'], c.dir)
  assert.match(r.stdout, /100 chunks waiting · rate unknown/)
})

test('capacity: summaries switched off replace the summarize backlog; absent check keeps it', t => {
  const off = capDoc(); off.indexes[0].checks.push({ name: 'summaries', status: 'info', detail: 'off (preset lite)' })
  let c = setup(t, [['session-index', off]])
  let r = run([...c.args, '--only', 'session-index'], c.dir)
  assert.match(r.stdout, /summaries: off \(preset lite\)/)
  assert.ok(!/summarize backlog/.test(r.stdout))
  const on = capDoc(); on.indexes[0].checks.push({ name: 'summaries', status: 'info', detail: 'on' })
  c = setup(t, [['session-index', on]])
  r = run([...c.args, '--only', 'session-index'], c.dir)
  assert.match(r.stdout, /summarize backlog: 10 items waiting/)
})
