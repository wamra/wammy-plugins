// Run with: node --test plugins/index-status/scripts/index-status.test.mjs
import test from 'node:test'
import assert from 'node:assert/strict'
import { processes, candidatePorts } from './replace.mjs'
import { execFile, execFileSync, spawn, spawnSync } from 'node:child_process'
import http from 'node:http'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { savingsOf, savingsLines, plural, foundNothing, PARAMS, CALLER_ENV, HUNT_BYTES, HUNT_CALLS } from './savings.mjs'
import { savingsFixture, plainFixture, historyFixture } from './savings.fixture.mjs'

import { assignProjects, parseOrigin } from './projects.mjs'
import { cacheFile, rememberWalk, walkHome, walkIsolated } from './discover.mjs'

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

// An empty home and no walk: no test may look at this machine's repositories, registry or plugins.
const HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'ixs-home-'))
process.on('exit', () => fs.rmSync(HOME, { recursive: true, force: true }))
const ISOLATED = { ...process.env, HOME, USERPROFILE: HOME, XDG_CONFIG_HOME: path.join(HOME, '.config'), XDG_CACHE_HOME: path.join(HOME, '.cache'), LOCALAPPDATA: path.join(HOME, 'AppData', 'Local'), CLAUDE_CONFIG_DIR: '/nonexistent', CLAUDE_CODE_PLUGIN_CACHE_DIR: '', CLAUDE_PLUGIN_ROOT: '', INDEX_STATUS_SCAN: '', INDEX_STATUS_NO_WALK: '1' }

// A repository folder that has the database of each named tool (an empty file: it is never opened).
function repoDirs(dir, names, ...dbs) {
  for (const r of names) { fs.mkdirSync(path.join(dir, r, '.index'), { recursive: true }); for (const d of dbs) fs.writeFileSync(path.join(dir, r, '.index', d), '') }
}

const run = (args, cwd) => spawnSync('node', [SCRIPT, ...args], { cwd, encoding: 'utf8', env: ISOLATED })

test('console summary lists the index and its attention item, exit 0 without failures', t => {
  const { dir, args } = setup(t, [['session-index', sessions]])
  const r = run([...args, '--only', 'session-index'], dir)
  assert.equal(r.status, 0, r.stderr)
  assert.match(r.stdout, /sessions {2}archive/)
  assert.match(r.stdout, /NEEDS ATTENTION/)
  assert.match(r.stdout, /session-index embed/)
})

test('summarized line shows skipped items only when there are some', t => {
  const withSkipped = structuredClone(sessions)
  withSkipped.indexes[0].stages.push({ ...stage('summarized', 'Summarized', 39534, 39294, 167, 73), skipped: 76 })
  withSkipped.indexes[0].counts.summaries_skipped = 76
  const a = setup(t, [['session-index', withSkipped]])
  const r = run([...a.args, '--only', 'session-index'], a.dir)
  assert.equal(r.status, 0, r.stderr)
  assert.match(r.stdout, /Summarized .*39,294 of 39,534, 167 waiting, 73 failed, 76 skipped/)
  const without = structuredClone(sessions)
  without.indexes[0].stages.push(stage('summarized', 'Summarized', 39534, 39294, 167, 73))
  const b = setup(t, [['session-index', without]])
  const r2 = run([...b.args, '--only', 'session-index'], b.dir)
  assert.match(r2.stdout, /39,294 of 39,534, 167 waiting, 73 failed\n/)
  assert.ok(!/skipped/.test(r2.stdout))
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
  repoDirs(dir, ['a', 'b'], 'code.db')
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

test('large output through a pipe arrives whole, with the same exit code', t => {
  const big = structuredClone(sessions)
  big.indexes[0].state = 'fail'
  big.indexes[0].attention = [{ severity: 'high', text: 'x'.repeat(600_000), command: '' }]
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ixs-big-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  const data = path.join(dir, 'env.json')
  fs.writeFileSync(data, JSON.stringify(big))
  const bin = path.join(dir, 'session-index')
  fs.writeFileSync(bin, `#!/bin/sh\nif [ "$1" = version ]; then echo "session-index v9.9.9"; exit 0; fi\ncat "${data}"\n`, { mode: 0o755 })
  for (const mode of [['--json'], []]) {
    const out = path.join(dir, 'out')
    const status = path.join(dir, 'status')
    // a real shell pipe whose reader starts late, so the writer meets a full pipe
    const r = spawnSync('sh', ['-c', '{ "$@"; echo $? > "$STATUS"; } | { sleep 2; cat > "$OUT"; }', 'sh', process.execPath, SCRIPT, '--only', 'session-index', '--bin', `session-index=${bin}`, ...mode], { cwd: dir, encoding: 'utf8', env: { ...ISOLATED, OUT: out, STATUS: status } })
    assert.equal(r.status, 0, r.stderr)
    assert.equal(fs.readFileSync(status, 'utf8').trim(), '1')
    const text = fs.readFileSync(out, 'utf8')
    assert.ok(text.length > 600_000, `only ${text.length} characters arrived`)
    if (mode.length) assert.equal(JSON.parse(text).indexes.length, 1)
    else assert.ok(text.endsWith('exit 1 when an index is failing\n'))
  }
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

const env = { ...ISOLATED, INDEX_STATUS_PORT: '' }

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

test('serve: refuses a foreign Host header; POST to a page route is still 405', async t => {
  const { dir, args } = fakeLive(t)
  const url = await startServer(t, args, dir)
  assert.equal((await get(url + 'health', { host: 'example.com' })).status, 403)
  assert.equal((await fetch(url + 'state', { method: 'POST' })).status, 405)
  assert.equal((await fetch(url + 'page-data', { method: 'POST' })).status, 405)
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
  repoDirs(dir, ['a', 'b'], 'code.db')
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
  repoDirs(dir, ['a'], 'code.db')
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

// ---- control plane ----------------------------------------------------------------------------------------------

const request = (method, url, { headers = {}, body } = {}) => new Promise((resolve, reject) => {
  const req = http.request(url, { method, headers }, res => { let b = ''; res.setEncoding('utf8'); res.on('data', c => { b += c }); res.on('end', () => { let j = null; try { j = JSON.parse(b) } catch { /* not JSON */ } resolve({ status: res.statusCode, body: b, json: j }) }) })
  req.on('error', reject)
  req.end(body)
})

// A fake session-index and specs-index that record their argv; `embed` runs until it is stopped.
function fakeControl(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ixs-ctl-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  const root = path.join(dir, 'proj')
  repoDirs(dir, ['proj'], 'code.db', 'specs.db')
  fs.mkdirSync(path.join(root, 'docs'))
  const argvLog = path.join(dir, 'argv.log')
  const mk = (name, env, extra) => {
    const f = path.join(dir, name)
    const envFile = path.join(dir, name + '.json')
    fs.writeFileSync(envFile, JSON.stringify(env))
    fs.writeFileSync(f, [
      '#!/bin/sh',
      `if [ "$1" = version ]; then echo "${name} v9.9.9"; exit 0; fi`,
      `if [ "$1" = status ]; then cat "${envFile}"; exit 0; fi`,
      `echo "${name} $*" >> "${argvLog}"`,
      extra,
      'exit 0',
      '',
    ].join('\n'), { mode: 0o755 })
    return f
  }
  const specs = envelope('specs-index', [{ id: 'proj', kind: 'specs', path: root, state: 'ok', stages: [stage('documents', 'Documents', 1, 1)], counts: {}, attention: [], checks: [], running: [{ job: 'work', since: '2026-12-19T20:00:00Z' }] }])
  const sessionBin = mk('session-index', sessions, [
    'if [ "$1" = config ] && [ "$2" = --json ]; then exit 2; fi',
    'if [ "$1" = config ] && [ "$2" = set ]; then exit 0; fi',
    `if [ "$1" = config ]; then echo '{"_source":"/x/config.json","embed":{"model":"m","api_key_env":"MYKEY"},"publish":{"idle_minutes":30},"paths":{"db":"/x/a.db"},"summarize":{"max_tokens":120},"_preset":"auto -> lite","_preset_values":{"summarize.enabled":"false (preset lite)","summarize budget (manual)":"10m0s (preset lite)"}}'; exit 0; fi`,
    `if [ "$1" = embed ]; then trap 'echo stopping; exit 130' TERM; echo started; while :; do echo tick; sleep 0.1; done; fi`,
    'if [ "$1" = doctor ]; then echo "doctor ok"; fi',
  ].join('\n'))
  const specsBin = mk('specs-index', specs, 'if [ "$1" = config ]; then echo "plain text config"; exit 0; fi')
  const calls = () => (fs.existsSync(argvLog) ? fs.readFileSync(argvLog, 'utf8').split('\n').filter(l => l && !/^\S+ (config|repos) --json$/.test(l)) : [])
  return { dir, root, argvLog, calls, args: ['--only', 'session-index,specs-index', '--root', root, '--bin', `session-index=${sessionBin}`, '--bin', `specs-index=${specsBin}`] }
}

async function controlSetup(t) {
  const f = fakeControl(t)
  const url = await startServer(t, f.args, f.dir)
  const page = (await get(url)).body
  const token = page.match(/"token":"([0-9a-f]{64})"/)[1]
  const H = { 'x-index-status-token': token }
  const J = { ...H, 'content-type': 'application/json' }
  const post = (p, o, headers = J) => request('POST', url + p, { headers, body: JSON.stringify(o) })
  return { ...f, url, page, token, H, J, post, api: (p, headers = H) => request('GET', url + p, { headers }) }
}
const waitFor = async (fn, ms = 8000) => { const t0 = Date.now(); for (;;) { const v = await fn(); if (v) return v; if (Date.now() - t0 > ms) throw new Error('timed out'); await new Promise(r => setTimeout(r, 80)) } }
// In a container with no reaping init an exited orphan stays a zombie, which signal 0 still reaches.
const alive = pid => {
  try { process.kill(pid, 0) } catch { return false }
  try { return fs.readFileSync(`/proc/${pid}/stat`, 'utf8').split(') ').pop()[0] !== 'Z' } catch { return process.platform !== 'linux' }
}
const jobDone = (c, id) => waitFor(async () => { const j = (await c.api('api/jobs')).json.jobs.find(x => x.id === id); return j.state !== 'running' ? j : null })

test('control: every /api route needs the token, a local Origin and the Host check', async t => {
  const c = await controlSetup(t)
  assert.equal((await c.api('api/actions', {})).status, 403, 'no token')
  assert.equal((await c.api('api/actions', { 'x-index-status-token': 'nope' })).status, 403, 'wrong token')
  assert.equal((await c.api('api/jobs', {})).status, 403, 'GET needs it too')
  assert.equal((await c.api('api/actions', { ...c.H, origin: 'http://evil.example' })).status, 403, 'foreign Origin')
  assert.equal((await c.api('api/actions', { ...c.H, origin: 'null' })).status, 403)
  assert.equal((await c.api('api/actions', { ...c.H, host: 'example.com' })).status, 403, 'foreign Host')
  const port = new URL(c.url).port
  assert.equal((await c.api('api/actions', { ...c.H, origin: `http://127.0.0.1:${port}` })).status, 200)
  assert.equal((await c.api('api/actions', { ...c.H, origin: `http://localhost:${port}` })).status, 200)
  assert.equal((await c.api('api/actions')).status, 200)
})

test('control: content-type, size and JSON are checked on POST', async t => {
  const c = await controlSetup(t)
  const body = JSON.stringify({ plugin: 'session-index', index: 'archive', action: 'doctor' })
  assert.equal((await request('POST', c.url + 'api/run', { headers: { ...c.H, 'content-type': 'text/plain' }, body })).status, 415)
  assert.equal((await request('POST', c.url + 'api/run', { headers: c.H, body })).status, 415)
  assert.equal((await request('POST', c.url + 'api/run', { headers: c.J, body: 'x'.repeat(70 * 1024) })).status, 413)
  assert.equal((await request('POST', c.url + 'api/run', { headers: c.J, body: '{nope' })).status, 400)
  assert.equal((await request('POST', c.url + 'api/run', { headers: c.J, body: '[]' })).status, 400)
  assert.equal((await request('PUT', c.url + 'api/run', { headers: c.J, body })).status, 405)
})

test('control: the catalogue groups the actions and names what stays copy-only', async t => {
  const c = await controlSetup(t)
  const cat = (await c.api('api/actions')).json
  const s = cat.indexes.find(i => i.plugin === 'session-index')
  assert.deepEqual(s.actions.filter(a => a.group === 'primary').map(a => a.label), ['Update', 'Summarize', 'Check'])
  assert.ok(s.actions.filter(a => a.group === 'danger').some(a => a.id === 'encrypt'))
  const p = cat.indexes.find(i => i.plugin === 'specs-index')
  assert.ok(p.terminal.some(r => r.command.includes('--allow-cloud') && r.command.includes(c.root)))
  assert.ok(!JSON.stringify(cat).includes(c.token))
})

test('control: unknown action, unknown index and bad args are 400 and run nothing; destructive ones need the index name', async t => {
  const c = await controlSetup(t)
  const bad = async o => assert.equal((await c.post('api/run', o)).status, 400, JSON.stringify(o))
  await bad({ plugin: 'session-index', index: 'archive', action: 'nope' })
  await bad({ plugin: 'session-index', index: 'nope', action: 'doctor' })
  await bad({ plugin: 'other-index', index: 'archive', action: 'doctor' })
  await bad({ plugin: 'session-index', index: 'archive', action: 'embed', args: { max: 'ten' } })
  await bad({ plugin: 'session-index', index: 'archive', action: 'embed', args: { max: 0 } })
  await bad({ plugin: 'session-index', index: 'archive', action: 'embed', args: { max: 1.5 } })
  await bad({ plugin: 'session-index', index: 'archive', action: 'embed', args: { flag: '--x' } })
  await bad({ plugin: 'session-index', index: 'archive', action: 'doctor', args: { max: 1 } })
  await bad({ plugin: 'session-index', index: 'archive', action: 'summarize', args: { retry_failed: 'yes' } })
  for (const action of ['config', 'embed --max 1', '../embed', '', 'index --force', 'index-force', '__proto__', 'toString'])
    await bad({ plugin: 'session-index', index: 'archive', action })
  for (const action of ['decrypt', 'lock', 'restore', 'repair', 'rebuild-derived', 'rebuild-extras', 'vacuum', 'publish']) {
    const args = action === 'restore' ? { session: 'abc', dir: '/tmp/out' } : undefined
    assert.equal((await c.post('api/run', { plugin: 'session-index', index: 'archive', action, args })).status, 428, action)
  }
  await bad({ plugin: 'specs-index', index: 'proj', action: 'index', args: { reembed: true } })
  await bad({ plugin: 'specs-index', index: 'proj', action: 'index', args: { allow_cloud: true } })
  await bad({ plugin: 'specs-index', index: 'proj', action: 'ledger' })
  await new Promise(r => setTimeout(r, 300))
  assert.deepEqual(c.calls(), [], 'no command was started')
  assert.deepEqual((await c.api('api/jobs')).json.jobs, [])
})

test('control: run, log, stop lifecycle, and one job per index', async t => {
  const c = await controlSetup(t)
  const r = await c.post('api/run', { plugin: 'session-index', index: 'archive', action: 'embed', args: { max: 5 } })
  assert.equal(r.status, 200, r.body)
  const job = r.json.job
  assert.equal(job.state, 'running')
  assert.equal(job.argv, 'session-index embed --max 5')
  assert.ok(job.pid > 0)
  assert.equal((await c.post('api/run', { plugin: 'session-index', index: 'archive', action: 'doctor' })).status, 409)
  const log = await waitFor(async () => { const l = (await c.api(`api/jobs/${job.id}/log?from=0`)).json; return l.text.includes('tick') ? l : null })
  assert.ok(log.text.startsWith('started'))
  const more = (await c.api(`api/jobs/${job.id}/log?from=${log.next}`)).json
  assert.ok(more.next >= log.next)
  assert.equal((await c.api(`api/jobs/${job.id}/log?from=-1`)).status, 400)
  assert.equal((await c.api('api/jobs/j999/log')).status, 404)
  assert.equal((await c.post('api/stop', { job: 'j999' })).status, 404)
  assert.equal((await c.post('api/stop', { job: job.id })).status, 200)
  const done = await jobDone(c, job.id)
  assert.equal(done.state, 'stopped')
  assert.equal(done.exit, 130)
  assert.ok(done.finished)
  assert.equal((await c.post('api/stop', { job: job.id })).status, 409)
  assert.ok((await c.api(`api/jobs/${job.id}/log`)).json.text.includes('stopping'))
  const d = (await c.post('api/run', { plugin: 'session-index', index: 'archive', action: 'doctor' })).json.job
  assert.equal((await jobDone(c, d.id)).state, 'ok')
  assert.match((await c.api(`api/jobs/${d.id}/log`)).json.text, /doctor ok/)
})

test('control: page data merges running arrays from status with the dashboard jobs; no token needed', async t => {
  const c = await controlSetup(t)
  const noToken = await get(c.url + 'page-data')
  assert.equal(noToken.status, 200)
  assert.ok(!noToken.body.includes(c.token))
  const d = JSON.parse(noToken.body)
  assert.ok(d.busy.some(b => b.plugin === 'specs-index' && b.job === 'work' && b.source === 'status'))
  const j = (await c.post('api/run', { plugin: 'session-index', index: 'archive', action: 'embed' })).json.job
  const d2 = JSON.parse((await get(c.url + 'page-data')).body)
  assert.ok(d2.busy.some(b => b.source === 'dashboard' && b.id === j.id))
  await c.post('api/stop', { job: j.id })
  await jobDone(c, j.id)
})

test('control: specs add and remove only inside the project root', async t => {
  const c = await controlSetup(t)
  const run = (action, p) => c.post('api/run', { plugin: 'specs-index', index: 'proj', action, args: { path: p } })
  for (const p of ['../outside', 'docs/../../x', '/etc/passwd', path.dirname(c.root), '..', 'a\0b']) assert.equal((await run('add', p)).status, 400, String(p))
  assert.equal((await c.post('api/run', { plugin: 'specs-index', index: 'proj', action: 'add', args: {} })).status, 400, 'path is required')
  fs.symlinkSync(os.tmpdir(), path.join(c.root, 'link'))
  assert.equal((await run('add', 'link')).status, 400, 'a symlink out of the root')
  const ok = await run('add', 'docs')
  assert.equal(ok.status, 200, ok.body)
  await jobDone(c, ok.json.job.id)
  const line = fs.readFileSync(c.argvLog, 'utf8').split('\n').find(l => l.startsWith('specs-index add'))
  assert.equal(line, `specs-index add --root ${c.root} ./docs`)
  assert.equal((await run('remove', 'docs')).status, 428, 'remove needs the confirmation')
  const rm = await c.post('api/run', { plugin: 'specs-index', index: 'proj', action: 'remove', args: { path: path.join(c.root, 'docs') }, confirm: 'proj' })
  assert.equal(rm.status, 200, 'an absolute path inside the root')
  await jobDone(c, rm.json.job.id)
})

test('control: config get falls back to plain config, masks secrets, and set passes through', async t => {
  const c = await controlSetup(t)
  const g = await c.api('api/config?plugin=session-index&index=archive')
  assert.equal(g.status, 200, g.body)
  assert.equal(g.json.supported, true)
  assert.equal(g.json.effective.embed.api_key_env, 'set', 'a key name that ends in key is not shown')
  assert.equal(g.json.effective.summarize.max_tokens, 120, 'max_tokens is a number, not a secret')
  assert.ok(!g.body.includes('MYKEY'))
  assert.ok(g.json.settable.some(s => s.key === 'embed.model'))
  assert.ok(!g.json.settable.some(s => s.key === 'paths.db'))
  assert.ok(g.json.refused_keys.some(s => s.key === 'paths.db'))
  assert.equal(g.json.file, '/x/config.json')
  const s = await c.post('api/config', { plugin: 'session-index', index: 'archive', set: { 'embed.model': 'other', 'publish.enabled': true, 'publish.idle_minutes': 15 } })
  assert.equal(s.status, 200, s.body)
  assert.equal(s.json.ok, true)
  const line = fs.readFileSync(c.argvLog, 'utf8').split('\n').find(l => l.startsWith('session-index config set'))
  assert.equal(line, 'session-index config set embed.model=other publish.enabled=true publish.idle_minutes=15')
  for (const set of [{ 'paths.db': '/tmp/x.db' }, { 'embed.api_key_env': 'X' }, { 'nope.key': '1' }, { 'publish.idle_minutes': '-1' }, { 'publish.enabled': 'maybe' }, { 'embed.model': 'a\nb' }, {}])
    assert.equal((await c.post('api/config', { plugin: 'session-index', index: 'archive', set })).status, 400, JSON.stringify(set))
  assert.equal((await c.post('api/config', { plugin: 'session-index', index: 'archive', set: 'x' })).status, 400)
})

test('control: an index that reports no settable keys is read-only', async t => {
  const c = await controlSetup(t)
  const g = await c.api('api/config?plugin=specs-index&index=proj')
  assert.equal(g.status, 200, g.body)
  assert.equal(g.json.supported, false)
  assert.match(g.json.text, /plain text config/)
  const s = await c.post('api/config', { plugin: 'specs-index', index: 'proj', set: { 'embed.model': 'x' } })
  assert.equal(s.json.supported, false)
  assert.ok(!fs.readFileSync(c.argvLog, 'utf8').includes('config set'))
})

test('the live page carries the token and the control script; the static html carries neither', async t => {
  const c = await controlSetup(t)
  assert.match(c.page, /"token":"[0-9a-f]{64}"/)
  assert.ok(c.page.includes("connect-src 'self'"))
  assert.ok(c.page.includes('x-index-status-token'))
  const { dir, args } = setup(t, [['session-index', sessions]])
  const out = path.join(dir, 'page.html')
  assert.equal(run([...args, '--only', 'session-index', '--html', '--out', out], dir).status, 0)
  const html = fs.readFileSync(out, 'utf8')
  for (const needle of ['x-index-status-token', '/api/', 'page-data', 'connect-src', 'LIVE.token']) assert.ok(!html.includes(needle), `static page mentions ${needle}`)
})

test('control: summarize is blocked while embed chunks wait, unless overridden; budget is optional', async t => {
  const c = await controlSetup(t)
  const sum = args => c.post('api/run', { plugin: 'session-index', index: 'archive', action: 'summarize', args })
  const blocked = await sum({})
  assert.equal(blocked.status, 409)
  assert.match(blocked.json.error, /10 chunks wait to be embedded/)
  assert.equal((await sum({ budget_minutes: 5 })).status, 409, 'a budget is no override')
  const ok = await sum({ ignore_backlog: true, budget_minutes: 0, max: 3 })
  assert.equal(ok.status, 200, ok.body)
  assert.equal(ok.json.job.argv, 'session-index summarize --max 3 --budget 0 --ignore-backlog')
  await jobDone(c, ok.json.job.id)
  const ok2 = await sum({ ignore_backlog: true, budget_minutes: 20 })
  assert.equal(ok2.json.job.argv, 'session-index summarize --budget 20m --ignore-backlog')
  await jobDone(c, ok2.json.job.id)
  assert.equal((await sum({ ignore_backlog: true, budget_minutes: -1 })).status, 400)
})

test('control: config reports the active preset and the source of preset values, when the indexer says so', async t => {
  const c = await controlSetup(t)
  const g = (await c.api('api/config?plugin=session-index&index=archive')).json
  assert.equal(g.preset, 'auto -> lite')
  assert.equal(g.sources['summarize.enabled'], 'preset lite')
  assert.equal(g.preset_values['summarize budget (manual)'], '10m0s (preset lite)')
})
// ---- search lab: /api/search, /api/vectors, /api/search/capabilities -----------------------------------------------------

// Fake indexers that record argv and the metrics variables of every search and vectors call. `new` ones know
// --explain and vectors; the `old` one prints no such option in its help and refuses the flag.
function fakeLab(t, { codeGraph = false, codeNav = false } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ixs-lab-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  const root = path.join(dir, 'proj')
  repoDirs(dir, ['proj'], 'code.db', 'specs.db')
  fs.writeFileSync(path.join(root, '.index', 'x.db'), 'db')
  const log = path.join(dir, 'calls.log')
  const mk = (name, env, { legacy = false, graph = false, nav = false } = {}) => {
    const f = path.join(dir, name)
    const envFile = path.join(dir, name + '.json')
    fs.writeFileSync(envFile, JSON.stringify(env))
    fs.writeFileSync(f, [
      '#!/bin/sh',
      `if [ "$1" = version ]; then echo "${name} v9.9.9"; exit 0; fi`,
      `if [ "$1" = status ]; then cat "${envFile}"; exit 0; fi`,
      legacy
        ? `if [ "$1" = search ] && [ "$2" = --help ]; then echo "Usage of search:" >&2; echo "  -json" >&2; exit 0; fi\nif [ "$1" = vectors ]; then echo "unknown command vectors" >&2; exit 2; fi\nif [ "$1" = search ]; then echo "flag provided but not defined: -explain" >&2; exit 2; fi`
        : `if [ "$1" = search ] && [ "$2" = --help ]; then echo "Usage of search:" >&2; echo "  -explain" >&2; echo "  -json" >&2; exit 0; fi\nif [ "$1" = vectors ] && [ "$2" = --help ]; then echo "Usage of vectors:" >&2; echo "  -limit int" >&2; exit 0; fi`,
      graph ? [
        `if [ "$1" = graph ] && [ "$2" = --help ]; then echo "Usage of graph:" >&2; echo "  -level string" >&2;${nav ? ' echo "  -kinds string" >&2;' : ''} exit 0; fi`,
        `if [ "$1" = graph ]; then`,
        `  { echo "CALL ${name} graph"; for a in "$@"; do printf 'ARG[%s]\\n' "$a"; done; echo "ENV c=$CODE_INDEX_METRICS"; } >> "${log}"`,
        `  case "$*" in *NOSYM*) echo 'graph: no symbol matches "x"' >&2; exit 1;; *NOJSON*) echo "plain text"; exit 0;; *SLOWGRAPH*) exec sleep 30;; esac`,
        `  echo '{"schema":"code-graph/1","target":{"id":"n1","kind":"function","qualified_name":"f","path":"a.go","line":3,"depth":0,"more_in":0,"more_out":0,"unresolved":0},"dir":"both","depth":1,"cap":25,"level":"symbol","exact":false,"tests_only":false,"stale_files":0,"nodes":[{"id":"n1","kind":"function","qualified_name":"f","path":"a.go","line":3,"depth":0,"more_in":0,"more_out":0,"unresolved":0}],"edges":[],"notes":[]}'; exit 0`,
        `fi`,
      ].join('\n') : '',
      nav ? [
        `if [ "$2" = --help ]; then case "$1" in usages) echo "Usage of usages:" >&2; echo "  -kind string" >&2; exit 0;; deps) echo "Usage of deps:" >&2; echo "  -cycles" >&2; exit 0;; impact) echo "Usage of impact:" >&2; echo "  -kinds string" >&2; exit 0;; esac; fi`,
        `case "$1" in usages|deps|impact) { echo "CALL ${name} $1"; for a in "$@"; do printf 'ARG[%s]\\n' "$a"; done; } >> "${log}";; esac`,
        `if [ "$1" = usages ] || [ "$1" = deps ] || [ "$1" = impact ]; then case "$*" in *NOSYM*) echo 'no symbol matches "x"' >&2; exit 1;; *NOJSON*) echo "plain text"; exit 0;; esac; fi`,
        `if [ "$1" = usages ]; then case "$*" in *--json*) echo '{"schema":"code-usages/1","symbol":{"qualified_name":"f","kind":"function","path":"a.go","line":3},"kinds":["call","read","write","type","other"],"counts":{"call":1,"other":0,"read":1,"type":0,"write":0},"total":2,"sites":[{"kind":"read","path":"b.go","line":9,"col":2,"in":"g","in_kind":"function"},{"kind":"call","path":"a.go","line":5,"col":1,"in":"h","in_kind":"function"}],"completeness":{"complete":true,"reasons":[]},"notes":[]}';; *) echo 'usages f (function a.go:3) | 2 sites'; echo 'complete: yes (the test says so)';; esac; exit 0; fi`,
        `if [ "$1" = deps ]; then case "$*" in *--cycles*) echo '{"schema":"code-deps/1","scope":".","level":"package","kinds":["imports"],"units":3,"cycles":[{"members":["p/a","p/b"],"path":["p/a","p/b","p/a"],"edges":[{"from":"p/a","to":"p/b","kinds":{"imports":1}},{"from":"p/b","to":"p/a","kinds":{"imports":2}}]}],"notes":[],"stale_files":0}';; *) echo '{"schema":"code-deps/1","target":{"id":"n1","kind":"package","qualified_name":"p/a","path":"p/a","depth":0},"dir":"both","level":"package","kinds":["imports"],"nodes":[{"id":"n1","kind":"package","qualified_name":"p/a","path":"p/a","depth":0},{"id":"n2","kind":"package","qualified_name":"p/b","path":"p/b","depth":1},{"id":"n3","kind":"package","qualified_name":"p/c","path":"p/c","depth":1}],"edges":[{"from":"n1","to":"n2","kinds":{"imports":2,"calls":1},"sites":3},{"from":"n3","to":"n1","kinds":{"imports":1},"sites":1}],"external":[{"node":"n1","name":"os","count":2,"path":"p/a/x.go","line":4}],"notes":[],"truncated":false}';; esac; exit 0; fi`,
        `if [ "$1" = impact ]; then echo '{"symbol":{"qualified_name":"f","kind":"function","path":"a.go","line":3},"depth":3,"edges":[{"kind":"calls","path":"a.go","line":5,"from":"h","from_kind":"function","to":"f","to_kind":"function","provenance":"exact","depth":1,"risk":{"exact":true,"fan_in":4,"tested":false}}]}'; exit 0; fi`,
      ].join('\n') : '',
      legacy ? '' : [
        `if [ "$1" = search ]; then`,
        `  { echo "CALL ${name} search"; for a in "$@"; do printf 'ARG[%s]\\n' "$a"; done; echo "ENV s=$SESSION_INDEX_METRICS c=$CODE_INDEX_METRICS p=$SPECS_INDEX_METRICS"; } >> "${log}"`,
        `  case "$*" in *FAIL*) echo "boom: database is locked" >&2; exit 1;; *NOJSON*) echo "plain text"; exit 0;; *SLOWRUN*) exec sleep 30;; esac`,
        `  echo '{"route":"hybrid","hits":[{"key":"k1","title":"One"}],"explain":{"schema":"search-explain/1","route":"hybrid","total_ms":4,"stages":[],"edges":[],"legs":[],"hits":[{"key":"k1","rank":1,"score":0.03,"legs":{}}]}}'; exit 0`,
        `fi`,
        `if [ "$1" = vectors ]; then echo "CALL ${name} vectors $*" >> "${log}"; echo '{"schema":"vectors/1","count":1,"total":1,"points":[{"key":"k1","v":[0,0],"g":0,"k":0,"t":"x","ts":""}],"groups":["g"],"kinds":["k"]}'; exit 0; fi`,
      ].join('\n'),
      'exit 0', '',
    ].join('\n'), { mode: 0o755 })
    return f
  }
  const specs = envelope('specs-index', [{ id: 'proj', kind: 'specs', path: root, state: 'ok', stages: [stage('documents', 'Documents', 1, 1)], counts: {}, attention: [], checks: [] }])
  const oldDoc = envelope('code-index', [{ id: 'old', kind: 'code', path: root, state: 'ok', stages: [stage('files', 'Files', 1, 1)], counts: {}, attention: [], checks: [] }])
  const sessionBin = mk('session-index', sessions)
  const specsBin = mk('specs-index', specs)
  const codeBin = mk('code-index', oldDoc, codeNav ? { graph: true, nav: true } : codeGraph ? { graph: true } : { legacy: true })
  return { dir, root, log, args: ['--only', 'session-index,specs-index,code-index', '--root', root, '--bin', `session-index=${sessionBin}`, '--bin', `specs-index=${specsBin}`, '--bin', `code-index=${codeBin}`] }
}

async function labSetup(t, opts) {
  const f = fakeLab(t, opts)
  const child = spawn('node', [SCRIPT, 'serve', '--foreground', '--port', '0', '--interval', '5', ...f.args], { cwd: f.dir, env })
  t.after(() => child.kill())
  let stderr = ''
  child.stderr.on('data', c => { stderr += c })
  const url = await new Promise((resolve, reject) => {
    let out = ''
    child.stdout.on('data', c => { out += c; const m = out.match(/serving (http:\/\/127\.0\.0\.1:\d+\/)/); if (m) resolve(m[1]) })
    child.on('exit', code => reject(new Error(`server exited ${code}`)))
  })
  const page = (await get(url)).body
  const token = page.match(/"token":"([0-9a-f]{64})"/)[1]
  const H = { 'x-index-status-token': token }
  const J = { ...H, 'content-type': 'application/json' }
  const post = (p, o, headers = J) => request('POST', url + p, { headers, body: JSON.stringify(o) })
  const calls = () => (fs.existsSync(f.log) ? fs.readFileSync(f.log, 'utf8') : '')
  return { ...f, url, page, H, J, post, stderr: () => stderr, calls, api: (p, headers = H) => request('GET', url + p, { headers }) }
}
const sq = (c, o) => c.post('api/search', { plugin: 'session-index', index: 'archive', ...o })

test('search lab: capabilities per index, and a binary without --explain is reported, not run', async t => {
  const c = await labSetup(t)
  assert.equal((await c.api('api/search/capabilities', {})).status, 403, 'token required')
  const caps = (await c.api('api/search/capabilities')).json.indexes
  const by = Object.fromEntries(caps.map(x => [x.plugin, x]))
  assert.equal(by['session-index'].explain, true)
  assert.equal(by['session-index'].vectors, true)
  assert.deepEqual(by['session-index'].filters.map(f => f.name), ['project', 'since', 'role', 'kind'])
  assert.deepEqual(by['specs-index'].filters, [])
  assert.equal(by['code-index'].explain, false)
  assert.equal(by['code-index'].vectors, false)
  const r = await c.post('api/search', { plugin: 'code-index', index: 'old', query: 'x' })
  assert.equal(r.json.ok, false)
  assert.equal(r.json.error, 'binary has no --explain')
  assert.ok(!/search/.test(c.calls()), 'the old binary was never asked to search')
  const v = await c.api('api/vectors?plugin=code-index&index=old')
  assert.equal(v.json.ok, false)
})

test('search lab: argv hygiene, the query goes after --, the metrics log is off, filters are whitelisted', async t => {
  const c = await labSetup(t)
  const r = await sq(c, { query: '--evil -x "$(rm -rf)"', mode: 'hybrid', k: 7, terms: true, filters: { project: 'dev', since: '7d', role: 'user' } })
  assert.equal(r.status, 200)
  assert.equal(r.json.ok, true)
  assert.equal(r.json.result.explain.schema, 'search-explain/1', 'the indexer JSON comes back verbatim')
  assert.ok(r.json.ms_wall >= 0)
  const args = [...c.calls().matchAll(/^ARG\[(.*)\]$/gm)].map(m => m[1])
  assert.deepEqual(args, ['search', '--json', '--explain', '--explain-terms', '--mode', 'hybrid', '--k', '7', '--project=dev', '--since=7d', '--role=user', '--', '--evil -x "$(rm -rf)"'])
  assert.match(c.calls(), /ENV s=off c=off p=off/)
  assert.ok(r.json.argv_display.endsWith(`-- '--evil -x "$(rm -rf)"'`))
  // the query text is not in the server's log
  await new Promise(r => setTimeout(r, 200))
  assert.ok(!c.stderr().includes('evil'), 'query text is never logged')
  assert.match(c.stderr(), /search on session-index archive: hybrid k=7 -> exit 0/)
  // a NUL is stripped, not passed on
  await sq(c, { query: 'a\u0000b' })
  assert.ok(/ARG\[ab\]/.test(c.calls()))
  // specs-index gets --root before the flags
  await c.post('api/search', { plugin: 'specs-index', index: 'proj', query: 'q' })
  assert.match(c.calls(), new RegExp(`ARG\\[search\\]\\nARG\\[--root\\]\\nARG\\[${c.root.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\]\\nARG\\[--json\\]`))
})

test('search lab: caps and bad input are 400 and run nothing', async t => {
  const c = await labSetup(t)
  const bad = async (o, re) => { const r = await sq(c, o); assert.equal(r.status, 400, JSON.stringify(o)); assert.match(r.json.error, re) }
  await bad({}, /query is required/)
  await bad({ query: '   ' }, /empty/)
  await bad({ query: 'x'.repeat(501) }, /500/)
  await bad({ query: 'x', k: 0 }, /k must be/)
  await bad({ query: 'x', k: 51 }, /k must be/)
  await bad({ query: 'x', k: 2.5 }, /k must be/)
  await bad({ query: 'x', mode: 'exact' }, /mode must be one of auto, fts, vector, hybrid/)
  await bad({ query: 'x', mode: '--db=/x' }, /mode must be/)
  await bad({ query: 'x', terms: 'yes' }, /terms/)
  await bad({ query: 'x', filters: { db: '/etc/passwd' } }, /not available/)
  await bad({ query: 'x', filters: { since: '--help' } }, /since/)
  await bad({ query: 'x', filters: { project: 'a\nb' } }, /one line/)
  await bad({ query: 'x', filters: { project: 'p'.repeat(201) } }, /200/)
  await bad({ query: 'x', filters: [] }, /object/)
  assert.equal((await c.post('api/search', { plugin: 'specs-index', index: 'proj', query: 'x', filters: { project: 'a' } })).status, 400, 'specs-index has no filters')
  assert.equal((await c.post('api/search', { plugin: 'session-index', index: 'nope', query: 'x' })).status, 400)
  assert.equal((await c.post('api/search', { plugin: 'x', index: 'archive', query: 'x' })).status, 400)
  assert.equal((await c.post('api/search', { plugin: 'session-index', index: 'archive', query: 'x' }, { 'content-type': 'application/json' })).status, 403, 'token')
  assert.equal((await request('GET', c.url + 'api/search', { headers: c.H })).status, 405)
  assert.ok(!/CALL/.test(c.calls()), 'nothing was run')
})

// ---- graph view: /api/graph and the capability probe --------------------------------------------------------------------
const gq = (c, o = {}) => c.api('api/graph?' + new URLSearchParams({ plugin: 'code-index', index: 'old', target: 'f', ...o }).toString())
const graphArgs = c => [...c.calls().matchAll(/^ARG\[(.*)\]$/gm)].map(m => m[1])

test('graph: the capability probe reports graph per binary, and an old binary is told so instead of being run', async t => {
  const c = await labSetup(t)
  const caps = (await c.api('api/search/capabilities')).json.indexes
  assert.equal(caps.find(x => x.plugin === 'code-index').graph, false, 'a binary without graph')
  assert.equal(caps.find(x => x.plugin === 'session-index').graph, false)
  const r = await gq(c)
  assert.equal(r.status, 200)
  assert.equal(r.json.ok, false)
  assert.equal(r.json.error, 'binary has no graph command')
  assert.ok(!/CALL code-index graph/.test(c.calls()), 'the old binary was never asked for a graph')
  const g = await labSetup(t, { codeGraph: true })
  assert.equal((await g.api('api/search/capabilities')).json.indexes.find(x => x.plugin === 'code-index').graph, true)
})

test('graph: auth, method and the plugin are checked; argv hygiene, the target goes after --, the metrics log is off', async t => {
  const c = await labSetup(t, { codeGraph: true })
  assert.equal((await c.api('api/graph?plugin=code-index&index=old&target=f', {})).status, 403, 'token required')
  assert.equal((await request('POST', c.url + 'api/graph', { headers: c.J, body: '{}' })).status, 405)
  assert.equal((await c.api('api/graph?plugin=code-index&index=old&target=f', { ...c.H, origin: 'http://evil.example' })).status, 403, 'foreign origin')
  assert.equal((await c.api('api/graph?plugin=specs-index&index=proj&target=f')).status, 400, 'only code-index has a graph')
  const r = await gq(c, { target: '--evil -x "$(rm -rf)"', dir: 'in', depth: '3', cap: '10', level: 'file', exact: '1' })
  assert.equal(r.status, 200)
  assert.equal(r.json.schema, 'code-graph/1', 'the indexer JSON comes back verbatim')
  assert.deepEqual(graphArgs(c), ['graph', '--json', '--dir', 'in', '--depth', '3', '--cap', '10', '--level', 'file', '--exact', '--', '--evil -x "$(rm -rf)"'])
  assert.match(c.calls(), /ENV c=off/)
  await new Promise(r => setTimeout(r, 200))
  assert.ok(!c.stderr().includes('evil'), 'the target is never logged')
  assert.match(c.stderr(), /graph on code-index old: file in depth 3 -> exit 0/)
  // defaults and the tests flag
  await gq(c, {})
  assert.deepEqual(graphArgs(c).slice(-12), ['graph', '--json', '--dir', 'both', '--depth', '2', '--cap', '25', '--level', 'symbol', '--', 'f'], 'the defaults of the server')
  await gq(c, { tests: '1' })
  assert.ok(graphArgs(c).includes('--tests'))
})

test('graph: bad enums, clamps and a missing target are 400 and run nothing', async t => {
  const c = await labSetup(t, { codeGraph: true })
  const bad = async (o, re) => { const r = await gq(c, o); assert.equal(r.status, 400, JSON.stringify(o)); assert.match(r.json.error, re) }
  await bad({ dir: 'sideways' }, /dir must be one of in, out, both/)
  await bad({ dir: '--db=/x' }, /dir must be/)
  await bad({ level: 'module' }, /level must be one of symbol, file, package/)
  await bad({ depth: '0' }, /depth must be a whole number from 1 to 5/)
  await bad({ depth: '6' }, /depth/)
  await bad({ depth: '2.5' }, /depth/)
  await bad({ depth: '-1' }, /depth/)
  await bad({ cap: '0' }, /cap must be a whole number from 1 to 50/)
  await bad({ cap: '51' }, /cap/)
  await bad({ cap: 'abc' }, /cap/)
  await bad({ tests: 'yes' }, /tests must be 0 or 1/)
  await bad({ exact: '2' }, /exact must be 0 or 1/)
  await bad({ tests: '1', level: 'file' }, /tests needs level symbol/)
  await bad({ tests: '1', dir: 'out' }, /tests needs level symbol/)
  await bad({ target: '' }, /target is required/)
  await bad({ target: 'x'.repeat(301) }, /300/)
  await bad({ target: 'a\nb' }, /one line/)
  assert.equal((await c.api('api/graph?plugin=code-index&index=nope&target=f')).status, 400, 'unknown index')
  assert.ok(!/CALL code-index graph/.test(c.calls()), 'nothing was run')
  // a leading dash is a target, not a flag
  const ok = await gq(c, { target: '-rf' })
  assert.equal(ok.status, 200)
  const a = graphArgs(c)
  assert.deepEqual(a.slice(-2), ['--', '-rf'])
})

test('graph: a failing or silent indexer is reported with its stderr tail, and a dropped connection stops it', async t => {
  const c = await labSetup(t, { codeGraph: true })
  const a = await gq(c, { target: 'NOSYM' })
  assert.equal(a.status, 200)
  assert.equal(a.json.ok, false)
  assert.match(a.json.error, /no symbol matches/)
  const b = await gq(c, { target: 'NOJSON' })
  assert.equal(b.json.ok, false)
  assert.match(b.json.error, /did not print JSON/)
  const u = new URL(c.url + 'api/graph?' + new URLSearchParams({ plugin: 'code-index', index: 'old', target: 'SLOWGRAPH' }))
  const req = http.request({ host: u.hostname, port: u.port, path: u.pathname + u.search, method: 'GET', headers: c.H })
  req.on('error', () => {})
  req.end()
  const t0 = Date.now()
  while (!/SLOWGRAPH/.test(c.calls()) && Date.now() - t0 < 5000) await new Promise(r => setTimeout(r, 50))
  assert.match(c.calls(), /SLOWGRAPH/, 'the indexer started')
  req.destroy()
  const t1 = Date.now()
  while (!/graph on code-index old: symbol both depth 2 -> exit -1/.test(c.stderr()) && Date.now() - t1 < 5000) await new Promise(r => setTimeout(r, 50))
  assert.match(c.stderr(), /graph on code-index old: symbol both depth 2 -> exit -1 in \d+ ms/, 'the child was killed long before its 30 s sleep')
})

test('search lab: a page that drops the connection stops the indexer it started', async t => {
  const c = await labSetup(t)
  const u = new URL(c.url + 'api/search')
  const req = http.request({ host: u.hostname, port: u.port, path: u.pathname, method: 'POST', headers: c.J })
  req.on('error', () => {})
  req.end(JSON.stringify({ plugin: 'session-index', index: 'archive', query: 'SLOWRUN' }))
  const t0 = Date.now()
  while (!/CALL session-index search/.test(c.calls()) && Date.now() - t0 < 5000) await new Promise(r => setTimeout(r, 50))
  assert.match(c.calls(), /SLOWRUN/, 'the indexer started')
  req.destroy()
  const t1 = Date.now()
  while (!/search on session-index archive: auto k=10 -> exit -1/.test(c.stderr()) && Date.now() - t1 < 5000) await new Promise(r => setTimeout(r, 50))
  assert.match(c.stderr(), /search on session-index archive: auto k=10 -> exit -1 in \d+ ms/, 'the child was killed long before its 30 s sleep')
  assert.ok(Date.now() - t1 < 4000)
})

test('search lab: a failing or silent indexer is reported with its stderr tail', async t => {
  const c = await labSetup(t)
  const a = await sq(c, { query: 'FAIL please' })
  assert.equal(a.status, 200)
  assert.equal(a.json.ok, false)
  assert.match(a.json.error, /database is locked/)
  assert.match(a.json.stderr_tail, /boom/)
  const b = await sq(c, { query: 'NOJSON' })
  assert.equal(b.json.ok, false)
  assert.match(b.json.error, /did not print JSON/)
})

test('search lab: vectors are cached per index, size, dims and database time', async t => {
  const c = await labSetup(t)
  const url = 'api/vectors?plugin=specs-index&index=proj&limit=100&dims=2'
  const n = () => (c.calls().match(/CALL specs-index vectors/g) || []).length
  assert.equal((await c.api('api/vectors?plugin=specs-index&index=proj', {})).status, 403)
  const a = await c.api(url)
  assert.equal(a.json.schema, 'vectors/1')
  assert.equal(n(), 1)
  assert.match(c.calls(), /CALL specs-index vectors vectors --root \S+ --json --limit 100 --dims 2/)
  await c.api(url)
  assert.equal(n(), 1, 'served from memory')
  await c.api('api/vectors?plugin=specs-index&index=proj&limit=200&dims=2')
  assert.equal(n(), 2, 'another limit is another entry')
  const db = path.join(c.root, '.index', 'x.db')
  const later = new Date(Date.now() + 5000)
  fs.utimesSync(db, later, later)
  await c.api(url)
  assert.equal(n(), 3, 'a newer database recomputes')
  for (const q of ['limit=0', 'limit=200001', 'dims=0', 'dims=33', 'limit=abc', 'dims=2.5']) assert.equal((await c.api(`api/vectors?plugin=specs-index&index=proj&${q}`)).status, 400, q)
})

test('search lab: the live page carries none of the lab, GET /api/lab.js hands its scripts out in order to a page with the token', async t => {
  const c = await labSetup(t)
  const assets = path.join(path.dirname(SCRIPT), '..', 'assets')
  assert.match(c.page, /worker-src blob:/)
  assert.ok(!c.page.includes('IXLab.register') && !c.page.includes('dagre') && !c.page.includes('UMAPLib'), 'Observe and Control load no lab code')
  assert.ok(c.page.includes('/api/lab.js'), 'control.js knows where to fetch it')
  assert.equal((await c.api('api/lab.js', {})).status, 403, 'token required')
  const r = await c.api('api/lab.js')
  assert.equal(r.status, 200)
  const names = r.json.files.map(f => f.name)
  assert.deepEqual(names.filter(n => n.startsWith('vendor/')), fs.readdirSync(path.join(assets, 'vendor')).filter(n => n.endsWith('.js')).sort().map(n => 'vendor/' + n))
  assert.ok(names.indexOf('search.js') > names.findLastIndex(n => n.startsWith('vendor/')), 'vendored libraries first, then the host')
  for (const id of ['search-plan.js', 'search-results.js', 'search-fusion.js', 'search-dist.js', 'search-compare.js', 'search-logic.js', 'lab-map.js', 'lab-cosine.js', 'lab-graph.js']) assert.ok(names.indexOf(id) > names.indexOf('search.js'), `${id} after the host`)
  assert.ok(names.indexOf('lab-map.js') > names.indexOf('search-results.js'), 'lab-*.js views last')
  const vm = await import('node:vm')
  for (const f of r.json.files) {
    assert.equal(f.text, fs.readFileSync(path.join(assets, f.name), 'utf8'), `${f.name} is served as it is on disk`)
    assert.doesNotThrow(() => new vm.Script(f.text, { filename: f.name }), f.name)
  }
  const { dir, args } = setup(t, [['session-index', sessions]])
  const out = path.join(dir, 'page.html')
  assert.equal(run([...args, '--only', 'session-index', '--html', '--out', out], dir).status, 0)
  const html = fs.readFileSync(out, 'utf8')
  assert.ok(!html.includes('IXLab') && !html.includes('/api/search') && !html.includes('/api/lab.js'), 'the static page has no search lab')
})

test('search lab: every inline script of the live page parses', async t => {
  const c = await labSetup(t)
  const vm = await import('node:vm')
  const blocks = [...c.page.matchAll(/<script>([\s\S]*?)<\/script>/g)].map(m => m[1])
  assert.ok(blocks.length >= 3, `scripts found: ${blocks.length}`)
  blocks.forEach((b, i) => assert.doesNotThrow(() => new vm.Script(b, { filename: `inline-${i}.js` }), `inline script ${i}`))
})

// ---- search lab rules (assets/search-logic.js is a plain script for the page and a CommonJS module for these tests) ----
import { createRequire } from 'node:module'
const logic = createRequire(import.meta.url)('../assets/search-logic.js')

const mkHits = (scores, legsOf = () => ({})) => scores.map((s, i) => ({ key: 'k' + i, rank: i + 1, score: s, legs: legsOf(i) }))
const base = (over = {}) => ({
  route: 'vector', total_ms: 1130, embed: { ok: true, ms: 250 },
  stages: [{ id: 'route', label: 'Route', ms: 0 }, { id: 'embed', label: 'Embed query', ms: 250 }, { id: 'leg:vector', label: 'Vector scan', ms: 866, rows_in: 76258, rows_out: 100 }, { id: 'hydrate', label: 'Load rows', ms: 16 }],
  legs: [{ id: 'vector', metric: 'l2' }], ...over,
})

test('verdict: a failed embedder wins over everything else and names the fallback', () => {
  const ex = base({ route: 'hybrid', embed: { ok: false, error: 'connection refused' }, legs: [{ id: 'fts' }], cosine: { keys: ['k0', 'k1'], matrix: [[1, 1], [1, 1]] } })
  const v = logic.verdict({ ex, hits: mkHits([0.03, 0.02]), ms_wall: 500 })
  assert.equal(v.kind, 'fallback'); assert.equal(v.tone, 'fail')
  assert.match(v.text, /^Embedder down: this run fell back to full text \(connection refused\)/)
  assert.deepEqual(v.parts, ['2 hits', 'route hybrid', '1.13 s in the indexer', '500 ms wall'])
  assert.match(logic.verdict({ ex: base({ embed: { ok: false } }), hits: mkHits([0.1]) }).text, /no vector search ran/)
  assert.equal(logic.verdict({ ex: null, hits: [] }).kind, 'noexplain')
  assert.equal(logic.verdict({ ex: base(), hits: [] }).kind, 'empty')
})

test('verdict: near-duplicates come before agreement, and the counts come from the cosine matrix', () => {
  const m = [[1, 0.2, 1, 0.3], [0.2, 1, 0.2, 0.1], [1, 0.2, 1, 0.3], [0.3, 0.1, 0.3, 1]]
  const ex = base({ cosine: { keys: ['k0', 'k1', 'k2', 'k3'], matrix: m }, legs: [{ id: 'fts' }, { id: 'vector' }] })
  const v = logic.verdict({ ex, hits: mkHits([4, 3, 2, 1], () => ({ fts: {}, vector: {} })) })
  assert.equal(v.kind, 'duplicates')
  assert.equal(v.text, '2 of 4 hits are near-duplicates (cosine 1.00): the index holds the same text twice.')
  const d = logic.duplicates(ex, mkHits([4, 3, 2, 1]))
  assert.equal(d.of.get('k2').rank, 1); assert.ok(!d.of.has('k0'))
  const low = base({ cosine: { keys: ['k0', 'k1'], matrix: [[1, 0.985], [0.985, 1]] } })
  assert.notEqual(logic.verdict({ ex: low, hits: mkHits([2, 1]) }).kind, 'duplicates', '0.985 is below the limit')
})

test('verdict: agreement and disagreement of two legs', () => {
  const ex = base({ route: 'hybrid', legs: [{ id: 'fts' }, { id: 'vector' }] })
  const both = { fts: { rank: 1 }, vector: { rank: 1 } }
  const hits = mkHits(Array(10).fill(0.02), i => (i < 4 ? both : i < 7 ? { fts: { rank: 2 } } : { vector: { rank: 2 } }))
  assert.equal(logic.verdict({ ex, hits }).text, 'Full text and vector agree on 4 of 10 hits.')
  assert.equal(logic.verdict({ ex, hits: mkHits([0.2, 0.1], () => both) }).text, 'Full text and vector agree on all 2 hits.')
  const none = logic.verdict({ ex, hits: mkHits([0.2, 0.1], i => (i ? { vector: {} } : { fts: {} })) })
  assert.equal(none.kind, 'disagree'); assert.match(none.text, /none of the 2 hits was found by both/)
})

test('verdict: separation of the top hit, then the slowest stage', () => {
  const ex = base({ candidates: [0.1, 0.088, 0.086, 0.084, 0.082, 0.08].map(score => ({ score })) })
  const v = logic.verdict({ ex, hits: mkHits([0.1, 0.088, 0.086]) })
  assert.equal(v.kind, 'separation'); assert.equal(v.text, 'Top hit is clearly separated (gap 0.012 vs median gap 0.002).')
  const flat = logic.verdict({ ex: base(), hits: mkHits([0.0054, 0.0054, 0.0019, -0.01, -0.0288]), ms_wall: 1200 })
  assert.equal(flat.kind, 'slowest')
  assert.equal(flat.text, 'Vector search found its 5 hits in 1.13 s; 77% of it was the scan of 76,258 vectors.')
  assert.equal(logic.verdict({ ex: base({ stages: [] }), hits: mkHits([1]) }).kind, 'plain')
})

test('states: every failure is one plain sentence with what to do, and the stderr tail stays apart', () => {
  const f = logic.failure('binary has no --explain', '', 'specs-index')
  assert.equal(f.kind, 'noexplain')
  assert.match(f.text, /^specs-index cannot explain a search.*Update the plugin/)
  assert.equal(logic.failure('the search did not finish within 60 s', '', 'session-index').kind, 'timeout')
  assert.equal(logic.failure('cancelled', '', 'x').kind, 'cancelled')
  assert.equal(logic.failure('the server does not answer', '', 'x').kind, 'server')
  const g = logic.failure('database is locked', 'Error: database is locked\nretry later', 'code-index')
  assert.equal(g.kind, 'failed')
  assert.match(g.text, /^The search failed: database is locked\./)
  assert.equal(g.detail, 'Error: database is locked\nretry later')
  for (const x of [f, g, logic.failure('boom', '', 'x')]) assert.ok(!/[{}]/.test(x.text), 'no raw JSON in the sentence')
})

test('states: capabilities text names what cannot explain; empty when something can', () => {
  assert.match(logic.capsText(null), /Checking/)
  assert.match(logic.capsText({ error: 'HTTP 500' }), /could not read which indexes/)
  assert.match(logic.capsText({ indexes: [] }), /No index was found/)
  assert.match(logic.capsText({ indexes: [{ plugin: 'specs-index', available: true, explain: false }] }), /^specs-index has no --explain option/)
  assert.equal(logic.capsText({ indexes: [{ plugin: 'a', available: true, explain: true }, { plugin: 'b', available: true, explain: false }] }), '')
})

test('states: embedder down with no hit says so, an empty result suggests another mode', () => {
  const ex = { route: 'fts', legs: [{ id: 'fts' }], embed: { ok: false, error: 'connection refused' }, stages: [] }
  const v = logic.verdict({ ex, hits: [] })
  assert.equal(v.kind, 'fallback')
  assert.match(v.text, /nothing was found \(connection refused\)\. Start the embedder, then run it again\./)
  assert.match(logic.verdict({ ex: { route: 'hybrid', embed: { ok: true }, legs: [], stages: [] }, hits: [] }).text, /Try other words or another mode\.$/)
})

test('options summary and the Esc order', () => {
  assert.equal(logic.optionsSummary({ terms: false, filters: {} }), 'explain terms off, no filters')
  assert.equal(logic.optionsSummary({ terms: true, filters: { project: 'x', since: '', role: 'user' } }), 'explain terms on, 2 filters (project, role)')
  assert.equal(logic.optionsSummary({ terms: false, filters: { path: 'a' } }), 'explain terms off, 1 filter (path)')
  const e = logic.escAction
  assert.equal(e({ help: true, palette: true, busy: true, selected: 'k' }), 'help')
  assert.equal(e({ palette: true, busy: true, selected: 'k' }), 'palette')
  assert.equal(e({ busy: true, selected: 'k' }), 'cancel')
  assert.equal(e({ selected: 'k' }), 'deselect')
  assert.equal(e({}), 'none')
  const keys = logic.SHORTCUTS.map(r => r[0]).join(' ')
  for (const k of ['g o', '1 to 7', '/', 'Enter', 'K', 'Up and Down', 'Esc', '?']) assert.ok(keys.includes(k), k)
})

test('css: no class of the search lab is styled by the dashboard stylesheet, and no lab rule restyles a dashboard element', async () => {
  const { collisions } = await import('./css-collisions.mjs')
  assert.deepEqual(collisions(), [])
})

test('names: path-like names keep their last two segments, other text is untouched', () => {
  const long = 'Library-CloudStorage-OneDrive-Personal-OneDrive-Documents-Development-OpenClaw'
  assert.equal(logic.shortName(long), '…Development-OpenClaw')
  assert.equal(logic.shortName('/Users/me/dev/project/src'), '…/project/src')
  assert.equal(logic.shortName('dev'), 'dev')
  assert.equal(logic.shortName('Status Line fixes for the usage bar'), 'Status Line fixes for the usage bar')
  assert.equal(logic.shortName('rate-limit-fix'), 'rate-limit-fix')
  assert.equal(logic.shortName('src/app'), 'src/app')
})

test('score scale: RRF routes and the 1 - L2 route get their own label and bar', () => {
  const hy = logic.scoreScale({ legs: [{ id: 'fts', metric: 'bm25' }, { id: 'vector', metric: 'l2' }] }, mkHits([0.03, 0.015]))
  assert.equal(hy.label, 'RRF'); assert.equal(Math.round(hy.bar(0.015)), 50)
  const vec = logic.scoreScale({ legs: [{ id: 'vector', metric: 'l2' }] }, mkHits([0.0054, -0.0288, -0.0888]))
  assert.equal(vec.label, '1 − L2'); assert.equal(Math.round(vec.bar(0.0054)), 100); assert.equal(Math.round(vec.bar(-0.0888)), 8)
})

test('page colours: every text and background pair of both themes reaches 4.5:1', async () => {
  const { check } = await import('./contrast.mjs')
  const page = fs.readFileSync(path.join(path.dirname(SCRIPT), '..', 'assets', 'page.html'), 'utf8')
  assert.deepEqual(check(page), [])
})

// ---- control: every command ------------------------------------------------------------------------------------------

// Fake indexers of all three plugins. Each call appends "name argv" to argv.log and, for the commands that read a
// passphrase, the line it got on stdin to stdin.txt. A file slow-<command> makes that command wait until it is gone.
function fakeAll(t) {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'ixs-all-')))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  const root = path.join(dir, 'proj')
  repoDirs(dir, ['proj'], 'code.db', 'specs.db')
  fs.mkdirSync(path.join(root, 'docs'))
  fs.writeFileSync(path.join(dir, 't.jsonl'), '{}\n')
  fs.writeFileSync(path.join(dir, 'ledger.json'), '{}\n')
  const argvLog = path.join(dir, 'argv.log')
  const mk = (name, env) => {
    const f = path.join(dir, name)
    const envFile = path.join(dir, name + '.json')
    fs.writeFileSync(envFile, JSON.stringify(env))
    fs.writeFileSync(f, [
      '#!/bin/sh',
      `if [ "$1" = version ]; then echo "${name} v9.9.9"; exit 0; fi`,
      `if [ "$1" = status ] && [ "$2" = --json ]; then cat "${envFile}"; exit 0; fi`,
      `if [ "$1" = map ] && [ "$2" = --json ]; then echo "{}"; exit 0; fi`,
      `echo "${name} $*" >> "${argvLog}"`,
      `case "$1" in encrypt|decrypt|unlock|publish) head -n 1 >> "${dir}/stdin.txt";; esac`,
      `while [ -e "${dir}/slow-${name}-$1" ]; do sleep 0.1; done`,
      `if [ -e "${dir}/fail-${name}-$1" ]; then exit 1; fi`,
      'exit 0',
      '',
    ].join('\n'), { mode: 0o755 })
    return f
  }
  const sess = structuredClone(sessions)
  sess.indexes[0].stages = [stage('files', 'Transcript files', 10, 10)]
  const code = envelope('code-index', [{ id: 'proj', kind: 'code', path: root, state: 'ok', stages: [stage('files', 'Source files', 1, 1)], counts: {}, attention: [] }])
  const spec = envelope('specs-index', [{ id: 'proj', kind: 'specs', path: root, state: 'ok', stages: [stage('documents', 'Documents', 1, 1)], counts: {}, attention: [], checks: [] }])
  const args = ['--root', root, '--bin', `session-index=${mk('session-index', sess)}`, '--bin', `code-index=${mk('code-index', code)}`, '--bin', `specs-index=${mk('specs-index', spec)}`]
  // the discovery probes are not commands anyone asked for
  const calls = () => (fs.existsSync(argvLog) ? fs.readFileSync(argvLog, 'utf8').split('\n').filter(l => l && !/^\S+ (config|repos) --json$/.test(l)) : [])
  return { dir, root, args, calls, argvLog }
}
async function allSetup(t) {
  const f = fakeAll(t)
  let stderr = ''
  const child = spawn('node', [SCRIPT, 'serve', '--foreground', '--port', '0', '--interval', '5', ...f.args], { cwd: f.dir, env })
  t.after(() => child.kill())
  child.stderr.on('data', c => { stderr += c })
  const url = await new Promise((resolve, reject) => {
    let out = ''
    child.stdout.on('data', c => { out += c; const m = out.match(/serving (http:\/\/127\.0\.0\.1:\d+\/)/); if (m) resolve(m[1]) })
    child.on('exit', code => reject(new Error(`server exited ${code}: ${stderr}`)))
  })
  const token = (await get(url)).body.match(/"token":"([0-9a-f]{64})"/)[1]
  const H = { 'x-index-status-token': token }
  const post = (p, o) => request('POST', url + p, { headers: { ...H, 'content-type': 'application/json' }, body: JSON.stringify(o) })
  const api = p => request('GET', url + p, { headers: H })
  const of = plugin => ({ plugin, index: plugin === 'session-index' ? 'archive' : 'proj' })
  const run = (plugin, action, more = {}) => post('api/run', { ...of(plugin), action, ...more })
  const done = id => waitFor(async () => { const j = (await api('api/jobs')).json.jobs.find(x => x.id === id); return j.state !== 'running' ? j : null })
  return { ...f, child, url, post, api, of, run, done, stderr: () => stderr }
}

const PASS = 'correct horse 42'
// [action, args, argv after the binary, extras]. ROOT and DIR stand for the fake project and its parent.
const CASES = {
  'session-index': [
    ['update', {}, 'sweep --embed'],
    ['summarize', { max: 3, budget_minutes: 5, kind: 'tool', model: 'gemma4:e4b', parallel: 2, retry_failed: true }, 'summarize --max 3 --budget 5m --kind tool --model gemma4:e4b --parallel 2 --retry-failed'],
    ['doctor', { full: true }, 'doctor --full'],
    ['sweep', { all_profiles: true, embed: true }, 'sweep --all-profiles --embed'],
    ['embed', { max: 5, batch: 16 }, 'embed --max 5 --batch 16'],
    ['catch-up', { budget_minutes: 0, max_load: '1.0', force: true }, 'catch-up --budget 0 --max-load 1.0 --force'],
    ['backfill', { embed: true, deadline_minutes: 3 }, 'backfill --embed --embed-deadline 3m'],
    ['ingest', { transcript: 'DIR/t.jsonl', embed: true }, 'ingest --transcript DIR/t.jsonl --embed'],
    ['usage-backfill', { full: true }, 'usage backfill --full'],
    ['usage-dashboard', { own: true }, 'usage dashboard --own'],
    ['config-init', {}, 'config init'],
    ['config-init', { force: true }, 'config init --force'],
    ['install-schedule', { every: '1h' }, 'install-schedule --every 1h'],
    ['remove-schedule', {}, 'remove-schedule'],
    ['status', { detail: true }, 'status --detail'],
    ['stats', {}, 'stats'],
    ['usage', { by: 'day', since: '7d' }, 'usage --by day --since 7d'],
    ['prices', {}, 'usage prices'],
    ['publish-status', {}, 'publish status'],
    ['config-show', {}, 'config'],
    ['version', {}, null],
    ['unlock', {}, 'unlock', { secret: PASS }],
    ['lock', {}, 'lock'],
    ['encrypt', {}, 'encrypt', { secret: PASS, secret_repeat: PASS }],
    ['decrypt', {}, 'decrypt', { secret: PASS }],
    ['recover', {}, 'encrypt --recover'],
    ['restore', { session: 'abc123', dir: 'DIR/out', file_history: true, profile_dirs: true }, 'restore --to DIR/out --with-file-history --with-profile-dirs -- abc123'],
    ['restore', { session: 'plans:default/p.md', to: 'their original places' }, 'restore --in-place -- plans:default/p.md'],
    ['publish-init', { dir: 'DIR/rep' }, 'publish init --dir DIR/rep', { secret: PASS, secret_repeat: PASS }],
    ['publish-init', { import: 'DIR/ledger.json' }, 'publish init --import DIR/ledger.json', { secret: PASS }],
    ['publish', { dir: 'DIR/rep' }, 'publish --dir DIR/rep'],
    ['repair', {}, 'repair'],
    ['rebuild-derived', {}, 'rebuild-derived'],
    ['rebuild-extras', {}, 'rebuild-extras'],
    ['vacuum', {}, 'vacuum'],
  ],
  'code-index': [
    ['update', {}, 'sweep'],
    ['summarize', { limit: 2, kind: 'chunk', budget_minutes: 4, ignore_backlog: true, force: true }, 'summarize --kind chunk --limit 2 --budget 4m --ignore-backlog --force'],
    ['doctor', {}, 'doctor'],
    ['index', { embed: 'embed', summarize: true, no_edges: true }, 'index --embed --summarize --no-edges'],
    ['sweep', { embed: 'no-embed' }, 'sweep --no-embed'],
    ['map-report', {}, 'map --report'],
    ['config-init', { force: true }, 'config init --force'],
    ['config-upgrade', {}, 'config upgrade --write'],
    ['status', { detail: true }, 'status --detail'],
    ['stats', {}, 'stats'],
    ['config-show', {}, 'config'],
    ['version', {}, null],
    ['rebuild', { embed: 'embed' }, 'index --force --embed'],
    ['vacuum', {}, 'vacuum'],
  ],
  'specs-index': [
    ['update', {}, 'index --root ROOT'],
    ['work', {}, 'work --root ROOT'],
    ['doctor', {}, 'doctor --root ROOT'],
    ['index', { no_embed: true }, 'index --root ROOT --no-embed'],
    ['add', { path: 'docs' }, 'add --root ROOT ./docs'],
    ['ledger-export', { out: 'docs/ledger.json' }, 'ledger export --root ROOT --out ./docs/ledger.json'],
    ['config-init', {}, 'config --root ROOT init'],
    ['coverage', { no_candidates: true }, 'coverage --root ROOT --no-candidates'],
    ['status', {}, 'status --root ROOT'],
    ['sources', {}, 'sources --root ROOT'],
    ['config-show', {}, 'config --root ROOT'],
    ['version', {}, null],
    ['remove', { path: 'docs' }, 'remove --root ROOT ./docs'],
    ['reembed', {}, 'index --root ROOT --reembed'],
    ['ledger-import', { file: 'DIR/ledger.json' }, 'ledger import --root ROOT DIR/ledger.json'],
  ],
}

test('control: there is a button for every command of the three indexers', async t => {
  const c = await allSetup(t)
  const cat = (await c.api('api/actions')).json
  // the commands of `help`, minus the ones that belong to hooks (mcp) or to the Search area (search and the code look-ups)
  const commands = {
    'session-index': ['backfill', 'catch-up', 'config', 'decrypt', 'doctor', 'embed', 'encrypt', 'ingest', 'install-schedule', 'lock', 'publish', 'rebuild-derived', 'rebuild-extras', 'remove-schedule', 'repair', 'restore', 'stats', 'status', 'summarize', 'sweep', 'unlock', 'usage', 'vacuum', 'version'],
    'code-index': ['config', 'doctor', 'index', 'map', 'stats', 'status', 'summarize', 'sweep', 'vacuum', 'version'],
    'specs-index': ['add', 'config', 'coverage', 'doctor', 'index', 'ledger', 'remove', 'sources', 'status', 'version', 'work'],
  }
  for (const [plugin, list] of Object.entries(commands)) {
    const ix = cat.indexes.find(i => i.plugin === plugin)
    assert.deepEqual([...new Set(ix.actions.map(a => a.id))].sort(), [...new Set(CASES[plugin].map(x => x[0]))].sort(), `${plugin}: every button has an argv case`)
    const seen = new Set()
    for (const [action, raw, argv] of CASES[plugin]) seen.add(argv ? argv.split(' ')[0] : action)
    for (const cmd of list) assert.ok(seen.has(cmd), `${plugin} ${cmd} has no button`)
  }
})

for (const [plugin, cases] of Object.entries(CASES)) {
  test(`control: ${plugin} actions run exactly their argv, and destructive ones only after confirmation`, async t => {
    const c = await allSetup(t)
    const fill = s => (typeof s === 'string' ? s.replaceAll('ROOT', c.root).replaceAll('DIR', c.dir) : s)
    for (const [action, raw, argv, secret = {}] of cases) {
      const args = Object.fromEntries(Object.entries(raw).map(([k, v]) => [k, fill(v)]))
      const label = `${plugin} ${action} ${JSON.stringify(args)}`
      const pre = await c.post('api/preview', { ...c.of(plugin), action, args })
      assert.equal(pre.status, 200, `${label}: ${pre.body}`)
      const want = `${plugin} ${argv === null ? 'version' : fill(argv)}`
      assert.equal(pre.json.argv, want, label)
      assert.equal(pre.json.secret !== null, Object.keys(secret).length > 0, `${label}: passphrase`)
      const before = c.calls().length
      if (pre.json.dry_first) {
        assert.equal((await c.run(plugin, action, { args, confirm: c.of(plugin).index })).status, 428, `${label}: no dry run yet`)
        const dry = await c.run(plugin, action, { args, dry: true })
        assert.equal(dry.status, 200, dry.body)
        await c.done(dry.json.job.id)
      }
      if (pre.json.confirm) {
        const n = c.calls().length
        for (const confirm of [undefined, '', 'yes', 'Proj', true]) assert.equal((await c.run(plugin, action, { args, ...secret, confirm })).status, 428, `${label}: confirm ${confirm}`)
        assert.equal(c.calls().length, n, `${label}: nothing ran without the confirmation`)
      }
      const r = await c.run(plugin, action, { args, ...secret, ...(pre.json.confirm ? { confirm: pre.json.confirm } : {}) })
      assert.equal(r.status, 200, `${label}: ${r.body}`)
      assert.equal((await c.done(r.json.job.id)).state, 'ok', label)
      if (argv !== null) assert.equal(c.calls().at(-1), want, label)
      assert.ok(c.calls().length > before || argv === null, label)
    }
    assert.ok(!c.calls().join('\n').includes(PASS), 'no passphrase in any argv')
  })
}

test('control: the dry run of a command is the dry argv, and needs no confirmation', async t => {
  const c = await allSetup(t)
  const dry = async (plugin, action, args, want) => {
    const r = await c.run(plugin, action, { args, dry: true })
    assert.equal(r.status, 200, r.body)
    await c.done(r.json.job.id)
    assert.equal(c.calls().at(-1), want)
  }
  await dry('session-index', 'catch-up', {}, 'session-index catch-up --dry-run')
  await dry('session-index', 'install-schedule', {}, 'session-index install-schedule --every 30m --dry-run')
  await dry('session-index', 'remove-schedule', {}, 'session-index remove-schedule --dry-run')
  await dry('code-index', 'summarize', { force: true }, 'code-index summarize --force --dry-run')
  await dry('code-index', 'config-upgrade', {}, 'code-index config upgrade')
  assert.equal((await c.run('session-index', 'vacuum', { dry: true })).status, 400, 'no dry run to hide behind')
  // a dry run of other arguments does not count
  assert.equal((await c.run('session-index', 'install-schedule', { args: { every: '1h' }, confirm: 'archive' })).status, 428)
})

test('control: the passphrase reaches stdin only, and is checked before anything starts', async t => {
  const c = await allSetup(t)
  const enc = more => c.run('session-index', 'encrypt', { confirm: 'archive', ...more })
  for (const more of [{}, { secret: PASS }, { secret: PASS, secret_repeat: PASS + 'x' }, { secret: 'short', secret_repeat: 'short' }, { secret: 'two\nlines of text', secret_repeat: 'two\nlines of text' }, { secret: 12345678, secret_repeat: 12345678 }])
    assert.equal((await enc(more)).status, 400, JSON.stringify(more))
  assert.equal((await c.run('session-index', 'doctor', { secret: PASS })).status, 400, 'an action that takes none')
  assert.equal(c.calls().length, 0, 'nothing ran')
  const r = await enc({ secret: PASS, secret_repeat: PASS })
  assert.equal(r.status, 200, r.body)
  await c.done(r.json.job.id)
  assert.equal(fs.readFileSync(path.join(c.dir, 'stdin.txt'), 'utf8'), PASS + '\n')
  const seen = [r.body, (await c.api('api/jobs')).body, (await c.api(`api/jobs/${r.json.job.id}/log`)).body, c.stderr(), fs.readFileSync(c.argvLog, 'utf8')].join('\n')
  assert.ok(!seen.includes(PASS), 'the passphrase shows nowhere')
})

test('control: a command that must not be interrupted has no Stop and outlives the server', async t => {
  const c = await allSetup(t)
  const slow = path.join(c.dir, 'slow-session-index-vacuum')
  fs.writeFileSync(slow, '')
  const r = await c.run('session-index', 'vacuum', { confirm: 'archive' })
  assert.equal(r.status, 200, r.body)
  assert.equal(r.json.job.stoppable, false)
  const s = await c.post('api/stop', { job: r.json.job.id })
  assert.equal(s.status, 409)
  assert.match(s.json.error, /must not be interrupted/)
  c.child.kill('SIGTERM')
  await new Promise(resolve => c.child.on('exit', resolve))
  assert.ok(alive(r.json.job.pid), 'still running')
  fs.rmSync(slow)
  await waitFor(() => !alive(r.json.job.pid))
})

test('control: run all updates every index in turn, goes on after a failure, and can be stopped', async t => {
  const c = await allSetup(t)
  const state = async () => (await c.api('api/jobs')).json.run_all
  const finished = () => waitFor(async () => { const a = await state(); return a.state !== 'running' ? a : null })
  assert.equal((await state()), null)
  fs.writeFileSync(path.join(c.dir, 'fail-code-index-sweep'), '')
  const r = await c.post('api/run-all', {})
  assert.equal(r.status, 200, r.body)
  const a = await finished()
  assert.deepEqual(c.calls(), ['session-index sweep --embed', 'code-index sweep', `specs-index index --root ${c.root}`])
  assert.deepEqual(a.steps.map(s => s.state), ['ok', 'failed', 'ok'])
  assert.equal(a.state, 'failed')
  fs.rmSync(path.join(c.dir, 'fail-code-index-sweep'))
  const slow = path.join(c.dir, 'slow-session-index-sweep')
  fs.writeFileSync(slow, '')
  assert.equal((await c.post('api/run-all', {})).status, 200)
  assert.equal((await c.post('api/run-all', {})).status, 409, 'one at a time')
  await waitFor(() => c.calls().length === 4)
  assert.equal((await c.post('api/run-all/stop', {})).status, 200)
  const b = await finished()
  fs.rmSync(slow)
  assert.equal(b.state, 'stopped')
  assert.deepEqual(b.steps.map(s => s.state), ['stopped', 'skipped', 'skipped'])
  assert.equal(c.calls().length, 4, 'nothing after the stop')
  assert.equal((await c.post('api/run-all/stop', {})).status, 409)
})

test('control: run all can run one stage on a listed set of indexes and nothing else', async t => {
  const c = await allSetup(t)
  assert.equal((await c.post('api/run-all', { action: 'rebuild' })).status, 400, 'only update or summarize')
  assert.equal((await c.post('api/run-all', { action: 'summarize', indexes: 'all' })).status, 400)
  assert.equal((await c.post('api/run-all', { action: 'summarize', indexes: [{ plugin: 'code-index', index: 'nope', path: '/nope' }] })).status, 400)
  assert.equal(c.calls().length, 0, 'a refused request starts nothing')
  const r = await c.post('api/run-all', { action: 'summarize', indexes: [c.of('code-index')] })
  assert.equal(r.status, 200, r.body)
  const a = await waitFor(async () => { const s = (await c.api('api/jobs')).json.run_all; return s && s.state !== 'running' ? s : null })
  assert.equal(a.action, 'summarize')
  assert.equal(a.steps.length, 1)
  assert.deepEqual(c.calls(), ['code-index summarize'])
})

test('control: values that could be read as flags or paths outside their slot are refused', async t => {
  const c = await allSetup(t)
  const bad = async (plugin, action, args) => assert.equal((await c.post('api/preview', { ...c.of(plugin), action, args })).status, 400, `${action} ${JSON.stringify(args)}`)
  await bad('session-index', 'restore', { session: '--in-place', dir: '/tmp/x' })
  await bad('session-index', 'restore', { session: 'abc', dir: 'relative' })
  await bad('session-index', 'restore', { session: 'abc', dir: '/tmp/a/../b' })
  await bad('session-index', 'restore', { session: 'abc' })
  await bad('session-index', 'restore', { session: 'abc', to: 'their original places', dir: '/tmp/x' })
  await bad('session-index', 'summarize', { model: '--db=/x' })
  await bad('session-index', 'ingest', { transcript: path.join(c.dir, 'ledger.json') })
  await bad('session-index', 'ingest', { transcript: path.join(c.dir, 'nope.jsonl') })
  await bad('session-index', 'catch-up', { max_load: '9' })
  await bad('session-index', 'install-schedule', { every: '1m' })
  await bad('specs-index', 'ledger-export', { out: '../x.json' })
  await bad('specs-index', 'ledger-export', { out: 'docs' })
  fs.writeFileSync(path.join(c.root, 'docs', 'there.json'), '')
  await bad('specs-index', 'ledger-export', { out: 'docs/there.json' })
  await bad('session-index', 'constructor', {})
  assert.equal(c.calls().length, 0)
})

test('control: code-index config set can write every repository; other plugins cannot', async t => {
  const c = await allSetup(t)
  assert.equal((await c.post('api/config', { ...c.of('session-index'), set: { 'embed.model': 'm' }, global: true })).status, 400)
})

// ---- the pipeline board's data ----------------------------------------------------------------------------------

test('board: the catalogue says which commands one click may run, and what each would run', async t => {
  const c = await controlSetup(t)
  const cat = (await c.api('api/actions')).json
  const s = cat.indexes.find(i => i.plugin === 'session-index'), p = cat.indexes.find(i => i.plugin === 'specs-index')
  const a = (ix, id) => ix.actions.find(x => x.id === id)
  for (const id of ['update', 'embed', 'summarize', 'doctor', 'sweep']) assert.equal(a(s, id).direct, true, `${id} needs no input`)
  assert.equal(a(s, 'encrypt').direct, false, 'a passphrase needs the form')
  assert.equal(a(s, 'ingest').direct, false, 'a required file needs the form')
  assert.equal(a(s, 'vacuum').direct, false, 'a confirmation needs the form')
  assert.equal(a(s, 'install-schedule').direct, false, 'a mandatory dry run needs the form')
  assert.equal(a(p, 'reembed').direct, false)
  assert.equal(a(s, 'update').cmd, 'session-index sweep --embed')
  assert.equal(a(s, 'embed').cmd, 'session-index embed')
  assert.equal(a(p, 'update').cmd, `specs-index index --root ${c.root}`)
  assert.equal(a(s, 'ingest').cmd, '', 'no command line without the required file')
  assert.equal(a(p, 'add').cmd, '')
  assert.equal(a(s, 'restore').cmd, '')
  assert.ok(!JSON.stringify(cat).includes('cd /'), 'the list shows the command, not the folder')
})

test('board: page data carries the measured rate of a stage and the last 14 days of activity', t => {
  const rows = Array.from({ length: 20 }, (_, i) => [`2026-12-${String(i + 1).padStart(2, '0')}`, i * 10])
  const doc = capDoc({ sp: speed('embed', 'ollama|m|768|x|v1', 100, 50000, 0, 0) })
  doc.indexes[0].detail = { records_by_day: rows }
  const { dir, args } = setup(t, [['session-index', doc]])
  const out = path.join(dir, 'page.html')
  assert.equal(run([...args, '--only', 'session-index', '--html', '--out', out], dir).status, 0)
  const ix = pageData(out).indexes[0]
  assert.deepEqual(ix.rates, { embedded: 2 })
  assert.equal(ix.activity.length, 14)
  assert.deepEqual(ix.activity[13], ['2026-12-20', 190])
  assert.equal(ix.activity[0][0], '2026-12-07')
  const bare = setup(t, [['session-index', capDoc()]])
  const o2 = path.join(bare.dir, 'page.html')
  assert.equal(run([...bare.args, '--only', 'session-index', '--html', '--out', o2], bare.dir).status, 0)
  const b = pageData(o2).indexes[0]
  assert.deepEqual(b.rates, {}, 'no measured speed: no rate, so no ETA')
  assert.deepEqual(b.activity, [], 'no daily series: nothing to draw')
})

// ---- discovery --------------------------------------------------------------------------------------------------

// A fake indexer that reports the folder it was asked about, as the real ones do: code-index takes the folder it runs
// in, specs-index takes --root. `repos` and `config` print what the test gives; an older build rejects both.
function fakeTool(dir, name, { repos = null, fail = '', slow = '' } = {}) {
  const f = path.join(dir, name)
  const log = path.join(dir, name + '.log')
  fs.writeFileSync(f, [
    '#!/bin/sh',
    `if [ "$1" = version ]; then echo "${name} v9.9.9"; exit 0; fi`,
    repos === null ? '' : `if [ "$1" = repos ]; then cat "${dir}/${name}.repos"; exit 0; fi`,
    `if [ "$1" != status ]; then echo "unknown command \\"$1\\"" >&2; exit 2; fi`,
    'root=$(pwd -P)',
    'while [ $# -gt 0 ]; do [ "$1" = --root ] && root="$2"; shift; done',
    `echo "$root" >> "${log}"`,
    fail ? `case "$root" in */${fail}) echo "boom: database is locked" >&2; exit 1;; esac` : '',
    slow ? `case "$root" in */${slow}) exec sleep 30;; esac` : '',
    `id=$(basename "$root")`,
    `printf '{"schema":"index-status/1","plugin":"${name}","indexes":[{"id":"%s","kind":"${name.split('-')[0]}","path":"%s","state":"ok","stages":[],"counts":{},"attention":[]}]}' "$id" "$root"`,
    '',
  ].join('\n'), { mode: 0o755 })
  if (repos !== null) fs.writeFileSync(path.join(dir, name + '.repos'), JSON.stringify(repos))
  return { bin: f, asked: () => (fs.existsSync(log) ? fs.readFileSync(log, 'utf8').split('\n').filter(Boolean) : []) }
}

function world(t) {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'ixs-disc-')))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  const home = path.join(dir, 'home')
  const make = (rel, ...dbs) => { const r = path.join(dir, rel); repoDirs(path.dirname(r), [path.basename(r)], ...dbs); return r }
  fs.mkdirSync(home)
  return { dir, home, make, env: { ...ISOLATED, HOME: home, USERPROFILE: home, XDG_CACHE_HOME: path.join(dir, 'cache'), INDEX_STATUS_NO_WALK: '' } }
}
const collectJson = (w, args, cwd, env = w.env) => {
  const r = spawnSync('node', [SCRIPT, '--json', ...args], { cwd, encoding: 'utf8', env })
  assert.ok(r.stdout, r.stderr)
  return JSON.parse(r.stdout)
}
const paths = (j, plugin) => j.indexes.filter(i => i.plugin === plugin).map(i => i.path).sort()

test('discovery: the same repositories from any start folder, each tool asked only where it has a database', t => {
  const w = world(t)
  const both = w.make('home/dev/both', 'code.db', 'specs.db')
  const codeOnly = w.make('home/a/b/c/d/deep', 'code.db')
  const hidden = w.make('home/.cache/hidden', 'code.db')
  const dep = w.make('home/dev/x/node_modules/dep', 'code.db')
  const tooDeep = w.make('home/1/2/3/4/5/six', 'code.db')
  const outside = w.make('elsewhere/known', 'specs.db')
  const registered = w.make('elsewhere/registered', 'code.db')
  fs.symlinkSync(path.join(w.dir, 'elsewhere'), path.join(w.home, 'link'))
  const config = path.join(w.dir, 'claude')
  fs.mkdirSync(config)
  fs.writeFileSync(path.join(config, '.claude.json'), JSON.stringify({ projects: { [outside]: {}, [path.join(w.dir, 'gone')]: {} } }))
  const code = fakeTool(w.dir, 'code-index', { repos: { schema: 'repos/1', repos: [{ root: registered, db: path.join(registered, '.index', 'code.db'), indexed_at: '' }, { root: both, db: path.join(both, '.index', 'code.db') }] } })
  const specs = fakeTool(w.dir, 'specs-index')
  const args = ['--only', 'code-index,specs-index', '--bin', `code-index=${code.bin}`, '--bin', `specs-index=${specs.bin}`]
  const env = { ...w.env, CLAUDE_CONFIG_DIR: config }
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'ixs-cwd-'))
  t.after(() => fs.rmSync(temp, { recursive: true, force: true }))
  for (const cwd of ['/', w.home, both, temp]) {
    const j = collectJson(w, args, cwd, env)
    assert.deepEqual(paths(j, 'code-index'), [codeOnly, registered, both].sort(), `code from ${cwd}`)
    assert.deepEqual(paths(j, 'specs-index'), [both, outside].sort(), `specs from ${cwd}`)
    assert.equal(j.discovery.total, 4)
  }
  assert.ok(![hidden, dep, tooDeep, codeOnly].some(r => specs.asked().includes(r)), 'specs-index is not asked about a code-only repository')
  const j = collectJson(w, args, temp, env)
  assert.equal(j.discovery.tools['code-index'].sources.registry, 2)
  assert.equal(j.discovery.tools['code-index'].sources.walk, 2)
  assert.equal(j.discovery.tools['specs-index'].registry, false)
  assert.equal(j.discovery.tools['specs-index'].sources.claude, 1)
  assert.deepEqual(j.attention, [])
  const text = spawnSync('node', [SCRIPT, ...args], { cwd: temp, encoding: 'utf8', env }).stdout
  assert.match(text, /CHECKED {2}4 repositories with an index/)
  assert.match(text, /specs-index\s+2 {2}found by: tool registry not supported by this build · home walk 1 · Claude Code projects 1/)
  const off = collectJson(w, [...args, '--no-walk'], temp, env)
  assert.deepEqual(paths(off, 'code-index'), [registered, both].sort())
})

test('discovery: with nothing found, the empty state names what was checked', t => {
  const w = world(t)
  const code = fakeTool(w.dir, 'code-index')
  const r = spawnSync('node', [SCRIPT, '--only', 'code-index', '--bin', `code-index=${code.bin}`], { cwd: w.dir, encoding: 'utf8', env: w.env })
  assert.match(r.stdout, /no index found; checked: tool registry, home walk \(.*depth 5\), Claude Code projects \(.*\), --root and --scan, start folder/)
})

test('discovery: the page of an empty Code lane names what was checked, without the home walk when it is off', t => {
  const w = world(t)
  const code = fakeTool(w.dir, 'code-index')
  const out = path.join(w.dir, 'page.html')
  const data = extra => {
    const r = spawnSync('node', [SCRIPT, '--only', 'code-index', '--bin', `code-index=${code.bin}`, '--html', '--out', out, ...extra], { cwd: w.dir, encoding: 'utf8', env: w.env })
    assert.equal(r.status, 0, r.stderr)
    return JSON.parse(fs.readFileSync(out, 'utf8').match(/const D=(\{.*\});\n/)[1]).discovery.names
  }
  assert.equal(data([]), 'tool registry, home walk, Claude Code projects, --root and --scan, start folder')
  assert.equal(data(['--no-walk']), 'tool registry, Claude Code projects, --root and --scan, start folder')
})

test('discovery: a repository that fails or times out is named and does not blank the others', t => {
  const w = world(t)
  for (const n of ['good', 'bad', 'stuck']) w.make(`home/${n}`, 'code.db')
  const code = fakeTool(w.dir, 'code-index', { fail: 'bad', slow: 'stuck' })
  const j = collectJson(w, ['--only', 'code-index', '--timeout', '2', '--bin', `code-index=${code.bin}`], w.home)
  assert.deepEqual(j.indexes.map(i => i.id), ['good'])
  const text = j.attention.map(a => a.text).join('\n')
  assert.match(text, /failed for .*bad: boom: database is locked/)
  assert.match(text, /failed for .*stuck: timed out after 2 s/)
})

test('discovery: a tool that answers for another folder is listed, not silently merged', t => {
  const w = world(t)
  const inner = w.make('home/top/inner', 'code.db')
  w.make('home/top', 'code.db')
  const f = path.join(w.dir, 'code-index')
  fs.writeFileSync(f, `#!/bin/sh\nif [ "$1" = version ]; then echo "code-index v1"; exit 0; fi\n[ "$1" = status ] || exit 2\necho '${JSON.stringify(envelope('code-index', [{ id: 'top', kind: 'code', path: path.join(w.home, 'top'), state: 'ok', stages: [], counts: {}, attention: [] }]))}'\n`, { mode: 0o755 })
  const j = collectJson(w, ['--only', 'code-index', '--bin', `code-index=${f}`], w.home)
  assert.equal(j.indexes.length, 1)
  assert.ok(j.attention.some(a => a.text.includes(`asked about ${inner} and answered for ${path.join(w.home, 'top')}`)))
})

test('discovery: repositories with the same folder name get distinct index names', t => {
  const w = world(t)
  w.make('home/one/plugins', 'code.db')
  w.make('home/two/plugins', 'code.db')
  const code = fakeTool(w.dir, 'code-index')
  const j = collectJson(w, ['--only', 'code-index', '--bin', `code-index=${code.bin}`], w.home)
  assert.deepEqual(j.indexes.map(i => i.id).sort(), ['one/plugins', 'two/plugins'])
})

test('serve: started in a temporary folder that is then deleted, it still reads every repository', async t => {
  const w = world(t)
  const repo = w.make('home/dev/proj', 'code.db')
  const code = fakeTool(w.dir, 'code-index')
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'ixs-cwd-'))
  t.after(() => fs.rmSync(temp, { recursive: true, force: true }))
  const child = spawn('node', [SCRIPT, 'serve', '--foreground', '--port', '0', '--interval', '5', '--only', 'code-index', '--bin', `code-index=${code.bin}`], { cwd: temp, env: { ...w.env, INDEX_STATUS_PORT: '' } })
  t.after(() => child.kill())
  const url = await new Promise((resolve, reject) => {
    let out = ''
    child.stdout.on('data', c => { out += c; const m = out.match(/serving (http:\/\/127\.0\.0\.1:\d+\/)/); if (m) resolve(m[1]) })
    child.on('exit', c => reject(new Error(`server exited ${c}`)))
  })
  assert.equal((await get(url)).status, 200)
  fs.rmSync(temp, { recursive: true, force: true })
  await new Promise(r => setTimeout(r, 3300)) // past the cache time for --interval 5
  const state = JSON.parse((await get(url + 'state')).body)
  assert.equal(state.error, '')
  const j = JSON.parse((await get(url + 'json')).body)
  assert.deepEqual(paths(j, 'code-index'), [repo])
})

test('the installed version of a plugin is preferred over a newer cached one', t => {
  const w = world(t)
  const config = path.join(w.dir, 'claude')
  const copy = v => {
    const root = path.join(config, 'plugins', 'cache', 'any-market', 'session-index', v)
    fs.mkdirSync(path.join(root, 'bin'), { recursive: true })
    fs.writeFileSync(path.join(root, 'bin', 'session-index'), `#!/bin/sh\nif [ "$1" = version ]; then echo "session-index ${v}"; exit 0; fi\necho '${JSON.stringify(sessions)}'\n`, { mode: 0o755 })
    return root
  }
  const old = copy('1.0.0')
  copy('2.0.0')
  const env = { ...w.env, CLAUDE_CONFIG_DIR: config }
  const version = () => collectJson(w, ['--only', 'session-index'], w.dir, env).plugins[0].version
  assert.equal(version(), '2.0.0')
  fs.writeFileSync(path.join(config, 'plugins', 'installed_plugins.json'), JSON.stringify({ version: 2, plugins: { 'session-index@any-market': [{ scope: 'user', installPath: old, version: '1.0.0' }] } }))
  assert.equal(version(), '1.0.0')
})

test('discovery cache: a walk cut short is filled from the last one, without vanished repositories', t => {
  const w = world(t)
  const templates = { 'code-index': '{root}/.index/code.db' }
  const file = path.join(w.dir, 'cache', 'index-status', 'discovery.json')
  const [a, b, gone, fresh] = ['a', 'b', 'gone', 'fresh'].map(n => w.make(`home/${n}`, 'code.db'))
  const walk = (complete, ...roots) => rememberWalk(templates, { found: { 'code-index': roots }, complete }, { home: w.home, file })
  const sorted = r => ({ roots: [...r.found['code-index']].sort(), complete: r.complete })
  assert.deepEqual(sorted(walk(false, a)), { roots: [a], complete: false }, 'no complete walk yet: something may be missing')
  assert.deepEqual(sorted(walk(false)), { roots: [a], complete: false })
  walk(true, a, b, gone)
  if (process.platform !== 'win32') assert.equal(fs.statSync(file).mode & 0o777, 0o600)
  fs.rmSync(gone, { recursive: true })
  assert.deepEqual(sorted(walk(false, fresh)), { roots: [a, b, fresh].sort(), complete: true })
  assert.ok(!fs.readFileSync(file, 'utf8').includes(JSON.stringify(gone)), 'the vanished one is forgotten')
  assert.deepEqual(sorted(walk(true, a)), { roots: [a], complete: true }, 'a finished walk replaces what was saved')
  const other = rememberWalk({ 'code-index': 'other.db' }, { found: { 'code-index': [] }, complete: false }, { home: w.home, file })
  assert.deepEqual(sorted(other), { roots: [], complete: false }, 'another database name does not use the saved list')
  fs.writeFileSync(file, '{ not json')
  assert.deepEqual(sorted(walk(false, b)), { roots: [b], complete: false })
  assert.deepEqual(fs.readdirSync(path.dirname(file)), ['discovery.json'], 'no temporary file is left')
})

test('discovery cache: written under XDG_CACHE_HOME by a run that walks, not with --no-walk', t => {
  const w = world(t)
  const repo = w.make('home/proj', 'code.db')
  const code = fakeTool(w.dir, 'code-index')
  const file = path.join(w.dir, 'cache', 'index-status', 'discovery.json')
  const args = ['--only', 'code-index', '--bin', `code-index=${code.bin}`]
  collectJson(w, [...args, '--no-walk'], w.dir)
  assert.ok(!fs.existsSync(file))
  collectJson(w, args, w.dir)
  assert.deepEqual(JSON.parse(fs.readFileSync(file, 'utf8')).tools['code-index'].roots, [repo])
})

test('discovery cache: the per-user location of each platform', () => {
  const at = (base) => path.join(base, 'index-status', 'discovery.json')
  const abs = path.resolve('/c')
  assert.equal(cacheFile({ XDG_CACHE_HOME: abs, LOCALAPPDATA: '/l' }, 'win32', '/h'), at(abs))
  assert.equal(cacheFile({ LOCALAPPDATA: '/l' }, 'win32', '/h'), at('/l'))
  assert.equal(cacheFile({}, 'win32', '/h'), at(path.join('/h', 'AppData', 'Local')))
  assert.equal(cacheFile({ XDG_CACHE_HOME: 'relative' }, 'linux', '/h'), at(path.join('/h', '.cache')))
  assert.equal(cacheFile({}, 'darwin', '/h'), at(path.join('/h', 'Library', 'Caches')))
})

// ---- projects: which folders are copies of one -------------------------------------------------------------------

test('projects: the ssh and https forms of an origin are one, a path on disk stays a path', () => {
  const forms = ['git@Example.com:Own/repo.git', 'ssh://git@example.com:22/own/repo', 'https://user@example.com/own/repo.git/']
  assert.deepEqual(forms.map(u => parseOrigin(u).remote), Array(3).fill('example.com/own/repo'))
  for (const p of ['/srv/repo', '../repo', 'C:\\src\\repo', 'C:/src/repo']) assert.equal(parseOrigin(p).local, p)
  assert.equal(parseOrigin('  '), null)
})

test('projects: worktrees and clones group, main is picked by rule, other folders stand alone', { skip: spawnSync('git', ['--version']).status !== 0 }, async t => {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'ixs-proj-')))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  const at = n => path.join(dir, n)
  const git = (...a) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'init.defaultBranch=main', ...a], { stdio: 'ignore', env: { ...ISOLATED, GIT_CONFIG_NOSYSTEM: '1' } })
  git('init', at('tool'))
  git('-C', at('tool'), 'commit', '--allow-empty', '-m', 'x')
  git('-C', at('tool'), 'remote', 'add', 'origin', 'git@example.com:own/tool.git')
  git('-C', at('tool'), 'worktree', 'add', at('wt'), '-b', 'side')
  git('clone', at('tool'), at('local-clone'))                        // origin is a path: follows that path's origin
  git('init', at('other-name'))
  git('-C', at('other-name'), 'remote', 'add', 'origin', 'https://example.com/own/tool')
  git('init', at('alone'))
  git('-C', at('alone'), 'commit', '--allow-empty', '-m', 'x')
  git('-C', at('alone'), 'worktree', 'add', at('alone-wt'), '-b', 'side')   // no origin: the common directory groups them
  fs.mkdirSync(at('tool/sub'))
  fs.mkdirSync(at('plain'))
  const names = ['tool', 'wt', 'local-clone', 'other-name', 'alone', 'alone-wt', 'tool/sub', 'plain']
  const list = names.map(n => ({ kind: 'code', path: at(n), last_index: n === 'other-name' ? '2026-02-02T00:00:00Z' : '2026-01-01T00:00:00Z' }))
  list.push({ kind: 'sessions', path: dir })
  await assignProjects(list, { temp: [], deadlineMs: 30_000 })
  const p = Object.fromEntries(names.map((n, i) => [n, list[i].project]))
  for (const n of ['wt', 'local-clone', 'other-name']) assert.equal(p[n].id, p.tool.id, n)
  assert.equal(p.tool.name, 'tool')
  assert.deepEqual(['tool', 'wt', 'local-clone', 'other-name'].map(n => p[n].copy), ['main', 'worktree', 'clone', 'clone'], 'the folder named like the repository wins over the newer one')
  assert.equal(p['alone-wt'].id, p.alone.id)
  assert.equal(new Set([p.tool.id, p.alone.id, p['tool/sub'].id, p.plain.id]).size, 4)
  assert.equal(list.at(-1).project, undefined)
  await assignProjects(list, { temp: [dir], deadlineMs: 30_000 })
  assert.equal(list[0].project.copy, 'temp')
})

// ---- savings ----------------------------------------------------------------------------------------------------

const ixsOf = f => Object.values(f).flatMap(e => e.indexes.map(ix => ({ plugin: e.plugin, ...ix })))
const periodOf = (sv, id) => sv.periods.find(p => p.id === id)
const ruleOf = (sv, id, rule) => periodOf(sv, id).rules.find(r => r.rule === rule)

test('savings: indexes without a savings block give no view', () => {
  assert.equal(savingsOf(ixsOf(plainFixture())), null)
  assert.equal(savingsOf([]), null)
})

test('savings: only agent rows count; people, the dashboard and others are counted apart', () => {
  const sv = savingsOf(ixsOf(savingsFixture()))
  const r = ruleOf(sv, 'all', 2)
  assert.deepEqual([r.total.calls, r.total.zero, r.total.out_b, r.total.base_b, r.total.base_c], [192, 13, 605000, 3886436, 1211])
  assert.equal(r.total.saved_bytes, 3281436)
  assert.equal(r.total.saved_tokens, 3281436 / PARAMS.bytes_per_token)
  assert.equal(r.total.saved_calls, 1211 - 192)
  assert.deepEqual(r.other, { human: 4, lab: 12, other: 2 })
  assert.deepEqual(r.by_index.map(x => x.label), ['session-index', 'code-index', 'specs-index'].sort((a, b) => r.by_index.findIndex(x => x.label === a) - r.by_index.findIndex(x => x.label === b)))
  assert.equal(r.by_index.reduce((a, x) => a + x.calls, 0), r.total.calls)
})

test('savings: rows of different rules are never summed', () => {
  const sv = savingsOf(ixsOf(savingsFixture()))
  assert.deepEqual(sv.rules, [2, 1])
  const all = periodOf(sv, 'all')
  assert.deepEqual(all.rules.map(r => r.rule), [2, 1])
  assert.deepEqual([ruleOf(sv, 'all', 1).total.calls, ruleOf(sv, 'all', 1).total.saved_bytes, ruleOf(sv, 'all', 1).other.human], [189, 2286400, 5])
  assert.equal(ruleOf(sv, 'all', 2).total.calls, 192)
  assert.ok(!('total' in all), 'no figure spans two rules')
  // every day belongs to exactly one rule
  const d1 = new Set(ruleOf(sv, 'all', 1).days.map(d => d.day)), d2 = new Set(ruleOf(sv, 'all', 2).days.map(d => d.day))
  assert.deepEqual([...d1].filter(d => d2.has(d)), [])
})

test('savings: a day that costs more than it saves is negative and is not clamped', () => {
  const sv = savingsOf(ixsOf(savingsFixture()))
  const r1 = ruleOf(sv, '7d', 1)
  assert.equal(r1.total.saved_bytes, 63108 - 509000)
  assert.equal(r1.total.saved_tokens, (63108 - 509000) / 4)
  assert.ok(r1.total.saved_tokens < 0)
  assert.deepEqual(r1.days.map(d => [d.day, d.saved_tokens]), [['2026-12-15', -111473]])
  assert.ok(ruleOf(sv, 'all', 1).days.some(d => d.saved_bytes < 0))
})

test('savings: periods count back from the newest day in the data, not from the clock', () => {
  const sv = savingsOf(ixsOf(savingsFixture()))
  assert.deepEqual([periodOf(sv, '7d').from, periodOf(sv, '7d').to, periodOf(sv, '30d').from, periodOf(sv, 'all').from], ['2026-12-15', '2026-12-21', '2026-11-22', '2026-11-25'])
  const mk = days => [{ kind: 'code', id: 'x', plugin: 'code-index', savings: { rule: 1, params: {}, rows: days.map(d => ({ day: d, rule: 1, by: 'agent', kind: 'search', op: 'search', calls: 1, zero: 0, out_b: 10, base_b: 110, base_c: 2 })) } }]
  const b = savingsOf(mk(['2026-12-14', '2026-12-15', '2026-12-21']))
  assert.deepEqual(ruleOf(b, '7d', 1).days.map(d => d.day), ['2026-12-15', '2026-12-21'], 'the seventh day back is in, the eighth is out')
  assert.equal(ruleOf(b, 'all', 1).total.calls, 3)
  // the same rows a year later give the same shape
  const c = savingsOf(mk(['2027-12-14', '2027-12-15', '2027-12-21']))
  assert.deepEqual(ruleOf(c, '7d', 1).days.map(d => d.day), ['2027-12-15', '2027-12-21'])
})

test('savings: the result is a pure function of the input', () => {
  const input = ixsOf(savingsFixture())
  const before = structuredClone(input)
  const a = savingsOf(input), b = savingsOf(structuredClone(input))
  assert.deepEqual(a, b)
  assert.deepEqual(input, before, 'the input is not changed')
  assert.equal(JSON.stringify(a), JSON.stringify(savingsOf(input)))
})

test('savings: dollars and follow-up reads need archive prices, and there is no context-carry figure', () => {
  const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-9, `${a} vs ${b}`)
  const priced = savingsOf(ixsOf(savingsFixture({ archive: 'priced' })))
  const t = ruleOf(priced, 'all', 2).total
  near(t.usd, 820359 * 5 / 1e6)
  assert.ok(!/carry/.test(JSON.stringify(priced)), 'the context carry is not computed')
  near(t.followup_bytes, 2353 * 186)
  near(t.followup_usd, (2353 * 186 / 4) * 5 / 1e6)
  near(t.usd_after_followup, t.usd - t.followup_usd)
  assert.equal(t.saved_tokens, 820359, 'the ledger figure is not touched by the archive')
  assert.equal(priced.archive.state, 'priced')
  const unpriced = savingsOf(ixsOf(savingsFixture({ archive: 'unpriced' })))
  assert.equal(unpriced.archive.state, 'unpriced')
  assert.ok(!/usd/.test(JSON.stringify(unpriced)), 'no dollar figure without prices')
  near(ruleOf(unpriced, 'all', 2).total.followup_bytes, 2353 * 186)
  const none = savingsOf(ixsOf(savingsFixture({ archive: 'none' })))
  assert.equal(none.archive.state, 'none')
  assert.ok(!/usd|followup/.test(JSON.stringify(none)))
  assert.equal(ruleOf(none, 'all', 2).total.saved_tokens, 820359)
})

test('savings: the indexers\' parameters are calibrated when within 5 % of the archive\'s means', () => {
  assert.equal(PARAMS.calibration_tolerance, 0.05)
  const withCal = (params, cal) => ixsOf(savingsFixture()).map(ix => ({ ...ix, savings: { ...ix.savings, params }, ...(ix.tool_use ? { tool_use: { ...ix.tool_use, calibration: cal } } : {}) }))
  const P = { grep_bytes: 2298, read_cap: 3513, read_files: 1, tool_output_cap: 30000 }
  const real = { grep_b_mean: 2308.78, read_b_mean: 3511.73, reads_after_grep_mean: 0.93 }
  const ok = savingsOf(withCal(P, real))
  assert.equal(ok.calibration.state, 'calibrated')
  assert.deepEqual(ok.calibration.items.map(i => [i.indexer, i.archive]), [[2298, 2308.78], [3513, 3511.73], [1, 0.93]], 'both values are always given')
  // 5 % exactly is still calibrated, a hair more is not
  assert.equal(savingsOf(withCal(P, { ...real, grep_b_mean: 2298 * 1.05 })).calibration.state, 'calibrated')
  const off = savingsOf(withCal(P, { ...real, grep_b_mean: 2298 * 1.06 }))
  assert.equal(off.calibration.state, 'differs')
  assert.deepEqual(off.calibration.items.map(i => i.ok), [false, true, true])
  // the reads per grep are compared as a whole number
  assert.equal(savingsOf(withCal(P, { ...real, reads_after_grep_mean: 0.4 })).calibration.state, 'differs')
  assert.equal(savingsOf(ixsOf(savingsFixture({ archive: 'none' }))).calibration.state, 'none')
})

test('savings: a lookup that found something counts at least one grep hunt; opens and larger baselines stay', () => {
  assert.deepEqual([HUNT_BYTES, HUNT_CALLS, PARAMS.version], [21036, 7, 2])
  const total = (calls, zero, base_b, base_c) => {
    const r = ruleOf(savingsOf([{ plugin: 'code-index', kind: 'code', id: 'x', savings: { rule: 1, params: {}, rows: [{ day: '2026-12-21', rule: 1, by: 'agent', kind: 'search', op: 'search', calls, zero, out_b: 100, base_b, base_c }] } }]), 'all', 1)
    return [r.total.base_b, r.total.base_c]
  }
  assert.deepEqual(total(10, 3, 40000, 14), [7 * 21036, 49])
  assert.deepEqual(total(1, 0, 90000, 12), [90000, 12])
  assert.deepEqual(total(2, 2, 5000, 4), [5000, 4])
  assert.deepEqual(total(5, 0, 0, 0), [0, 0])
})

test('savings: the build cost of the models stands beside the figure, never inside it', () => {
  const sv = savingsOf(ixsOf(savingsFixture()))
  assert.deepEqual([sv.build.wall_ms, sv.build.tokens, sv.build.models], [140000, 110000, 2])
  assert.equal(ruleOf(sv, 'all', 2).total.saved_bytes, 3281436)
})

// ---- savings: the lead figure is the net before follow-up reads ---------------------------------------------------

const sumTo = (r, key, rows) => rows.reduce((n, x) => n + x[key], 0)
const near = (a, b, m = '') => assert.ok(Math.abs(a - b) < 1e-6, `${m} ${a} vs ${b}`)

test('savings net: the lead figure is baseline - output, with or without the archive, and by index and by day sum to it', () => {
  for (const sv of [savingsOf(ixsOf(savingsFixture())), savingsOf(withHist()), savingsOf(ixsOf(savingsFixture({ archive: 'none' })))]) for (const pid of ['7d', '30d', 'all']) for (const r of periodOf(sv, pid).rules) {
    const t = r.total
    near(t.net_tokens, (t.base_b - t.out_b) / 4, pid)
    near(sumTo(r, 'net_tokens', r.by_index), t.net_tokens, 'by index')
    near(sumTo(r, 'net_tokens', r.days), t.net_tokens, 'by day')
    if (t.usd != null) near(t.net_usd, t.usd)
  }
  const t = ruleOf(savingsOf(ixsOf(savingsFixture())), 'all', 2).total
  near(t.net_tokens, 820359)
  near(t.tokens_after_followup, 820359 - (2353 * 186) / 4)
  // opens, show and chunks add no follow-up reads
  const only = [{ plugin: 'code-index', kind: 'code', id: 'x', savings: { rule: 1, params: {}, rows: [{ day: '2026-12-21', rule: 1, by: 'agent', kind: 'open', op: 'open', calls: 5, zero: 0, out_b: 100, base_b: 0, base_c: 0 }] }, tool_use: { index_calls: { calls: 1, read_b_after_mean: 400 } } }]
  near(ruleOf(savingsOf(only), 'all', 1).total.tokens_after_followup, -25)
})

test('savings net: the console lines carry the net dollar figure and the figure after follow-up reads', () => {
  const lines = savingsLines(savingsOf(ixsOf(savingsFixture())))
  const t = ruleOf(savingsOf(ixsOf(savingsFixture())), '30d', 2).total
  assert.equal(lines.find(x => /of input/.test(x)), 'about $' + t.usd.toFixed(2) + ' of input at the archive price (estimate, from the session archive)')
  assert.match(lines[1], /follow-up reads \S+ · after them \S+ \(estimated\)$/)
})

test('savings net: follow-up reads do not turn the net negative; the figure after them is', () => {
  const rows = [{ day: '2026-12-21', rule: 1, by: 'agent', kind: 'search', op: 'search', calls: 10, zero: 10, out_b: 50000, base_b: 60000, base_c: 20 }]
  const ixs = [{ plugin: 'code-index', kind: 'code', id: 'x', savings: { rule: 1, params: {}, rows }, tool_use: { index_calls: { calls: 10, read_b_after_mean: 4000 } } }]
  const r = ruleOf(savingsOf(ixs), '30d', 1)
  near(r.total.net_tokens, 2500)
  near(r.total.tokens_after_followup, -7500)
  assert.match(savingsLines(savingsOf(ixs))[0], /^saved 2\.5k tokens net in the last 30 days/)
})

test('savings: % saved is (baseline - output) / baseline, negative on a loss, none without a baseline', () => {
  const mk = (out_b, base_b) => savingsOf([{ plugin: 'code-index', kind: 'code', id: 'x', savings: { rule: 1, params: {}, rows: [{ day: '2026-12-21', rule: 1, by: 'agent', kind: 'search', op: 'search', calls: 1, zero: 1, out_b, base_b, base_c: 2 }] }, tool_use: { index_calls: { calls: 1, read_b_after_mean: 400 } } }])
  for (const [out_b, base_b, want] of [[300, 1000, 70], [1500, 1000, -50], [100, 0, null]]) {
    const r = ruleOf(mk(out_b, base_b), '7d', 1)
    assert.equal(r.total.saved_pct, want)
    assert.equal(r.by_index[0].saved_pct, want)
  }
  assert.ok(!/time saved|minutes|hours/i.test(JSON.stringify(savingsOf(ixsOf(savingsFixture())))), 'no time-saved figure')
})

const savingsRun = (t, f, extra = []) => {
  const { dir, args } = setup(t, [['session-index', f.session], ['code-index', f.code], ['specs-index', f.specs]])
  repoDirs(dir, ['api', 'web'], 'code.db', 'specs.db')
  const roots = ['--root', path.join(dir, 'api'), '--root', path.join(dir, 'web')]
  return { dir, args: [...args, ...roots, ...extra] }
}

test('savings: the tab and the headline exist only when an index reports a savings block', t => {
  let c = savingsRun(t, plainFixture())
  let out = path.join(c.dir, 'page.html')
  assert.equal(run([...c.args, '--html', '--out', out], c.dir).status, 0)
  let D = pageData(out)
  assert.equal(D.have.savings, false)
  assert.equal(D.sv, null)
  assert.ok(!run(c.args, c.dir).stdout.includes('SAVINGS'))
  c = savingsRun(t, savingsFixture())
  out = path.join(c.dir, 'page2.html')
  const r = run([...c.args, '--html', '--out', out], c.dir)
  assert.equal(r.status, 0, r.stderr)
  D = pageData(out)
  assert.equal(D.have.savings, true)
  assert.deepEqual(D.sv.rules, [2, 1])
  assert.ok(D.indexes.every(ix => !('savings' in ix) && !('tool_use' in ix)), 'the raw rows do not ship in the page')
  const text = run(c.args, c.dir).stdout
  assert.match(text, /SAVINGS\n {4}saved 820k tokens net in the last 30 days \(estimated, rule 2\) · 192 agent calls · 13 found nothing/)
  assert.match(text, /18 calls by people or the dashboard are not counted/)
  const html = fs.readFileSync(out, 'utf8')
  assert.match(html, /id="t-savings"[^>]*>Savings/)
  assert.match(html, /<h1 id="sv-head">Savings<\/h1>\s*<div class="svbar"><div id="sv-when">.*<div id="sv-ctl">/)
  assert.match(html, /#sv-head\{position:absolute;[^}]*clip-path/, 'the heading is hidden visually only')
  assert.ok(html.indexOf("fig('% saved'") > 0 && html.indexOf("fig('% saved'") < html.indexOf("fig('Net saved'"), '% saved is the first tile')
  assert.ok(html.indexOf('id="t-models"') < html.indexOf('id="t-savings"') && html.indexOf('id="t-savings"') < html.indexOf('id="t-console"'))
})

// ---- savings: history from the session archive ------------------------------------------------------------------

const withHist = (opts = {}, h = historyFixture()) => ixsOf(savingsFixture({ ...opts, history: h }))
const rowOf = (r, p) => r.by_index.find(x => x.plugin === p)
const archived = r => r.by_index.filter(x => x.archive_calls)

test('savings history: rows before a plugin\'s cutoff hour are added, later ones are not (no double counting)', () => {
  const base = savingsOf(ixsOf(savingsFixture())), sv = savingsOf(withHist())
  const a = ruleOf(sv, 'all', 2), b = ruleOf(base, 'all', 2)
  // one row per plugin: its live rows and repositories plus the archive's calls
  assert.deepEqual(a.by_index.map(x => x.label).sort(), ['code-index', 'session-index', 'specs-index'])
  for (const [p, calls, out_b, base_b, base_c] of [['session-index', 14, 38000, 294504, 98], ['code-index', 16, 35000, 273468, 91]]) { // the 2026-12-02 row is not counted
    const x = rowOf(a, p), y = rowOf(b, p)
    assert.deepEqual([x.archive_calls, x.calls - y.calls, x.out_b - y.out_b, x.base_b - y.base_b, x.base_c - y.base_c], [calls, calls, out_b, base_b, base_c], p)
    assert.deepEqual([x.live_calls, x.zero], [y.calls, y.zero], 'found nothing counts live calls only')
    assert.ok(!('tag' in x))
  }
  assert.deepEqual(rowOf(a, 'code-index').repos, [['api', 66], ['web', 25]])
  assert.deepEqual(rowOf(a, 'session-index').repos, [], 'the session archive index has no repositories')
  assert.equal(rowOf(a, 'specs-index').archive_calls, undefined)
  assert.equal(a.total.calls, b.total.calls + 30)
  assert.deepEqual([a.total.zero, a.total.live_calls], [b.total.zero, b.total.calls], 'found nothing counts live rows only')
  assert.equal(a.total.out_b, b.total.out_b + 73000)
  assert.equal(a.total.base_b, b.total.base_b + 567972)
  assert.equal(a.total.base_c, b.total.base_c + 189)
  assert.equal(a.total.saved_bytes, b.total.saved_bytes + 494972)
  assert.equal(a.days.find(d => d.day === '2026-11-22').calls, 10)
  assert.equal(a.days.find(d => d.day === '2026-11-24').calls, 20)
  assert.equal(sv.first, '2026-11-22')
  assert.equal(a.days.find(d => d.day === '2026-12-02'), undefined, 'the row after the cutoff is not in the day series')
  // the 30 day window starts on 2026-11-22, so it holds all of it; 7 days hold none of it
  assert.equal(archived(ruleOf(sv, '30d', 2)).length, 2)
  assert.equal(archived(ruleOf(sv, '7d', 2)).length, 0)
})

test('savings history: a plugin with no ledger gets all of its history rows', () => {
  const ixs = withHist().map(ix => (ix.plugin === 'session-index' ? { ...ix, savings: undefined } : ix))
  // the session index has no ledger: the cutoff does not exist, the 2026-12-02 row counts too
  const sv = savingsOf(ixs)
  const h = rowOf(ruleOf(sv, 'all', 2), 'session-index')
  assert.deepEqual([h.calls, h.archive_calls, h.live_calls, h.zero, h.out_b, h.base_b], [21, 21, 0, null, 59000, 441756])
  // a ledger that only has `since` and no rows is still a ledger: the cutoff is its start
  const empty = withHist().map(ix => (ix.plugin === 'session-index' ? { ...ix, savings: { ...ix.savings, rows: [] } } : ix))
  assert.equal(rowOf(ruleOf(savingsOf(empty), 'all', 2), 'session-index').archive_calls, 14)
})

test('savings history: the cutoff is the hour of the earliest `since` over the plugin\'s indexes', () => {
  const ixs = withHist()
  const code = ixs.filter(ix => ix.plugin === 'code-index')
  code[0].savings = { ...code[0].savings, since: '2026-11-24T16:30:00Z' }
  code[1].savings = { ...code[1].savings, since: '2026-11-24T18:00:00Z' }
  // earliest is 16:30, so the cutoff is hour 16: hour 15 is in, hours 16 and 22 are out
  const h = () => rowOf(ruleOf(savingsOf(ixs), 'all', 2), 'code-index')
  const live = h().live_calls
  assert.equal(h().archive_calls, 8)
  assert.equal(h().calls, live + 8)
  code[0].savings = { ...code[0].savings, since: '2026-11-24T17:00:00Z' }
  assert.equal(h().archive_calls, 11, 'now hour 16 is before the cutoff')
})

test('savings history: history of another rule is never summed into the rule shown', () => {
  const base = savingsOf(ixsOf(savingsFixture()))
  const sv = savingsOf(withHist({}, historyFixture(1)))
  assert.equal(JSON.stringify(ruleOf(sv, 'all', 2).total), JSON.stringify(ruleOf(base, 'all', 2).total))
  assert.equal(archived(ruleOf(sv, 'all', 2)).length, 0)
  const r1 = ruleOf(sv, 'all', 1), b1 = ruleOf(base, 'all', 1)
  assert.equal(r1.total.calls, b1.total.calls + 30)
  assert.equal(archived(r1).length, 2)
  assert.ok(sv.indexer_params['1'] && sv.indexer_params['2'])
})

test('savings history: a plugin installed but never called has a zero row; history counts as a call', () => {
  const ixs = withHist().map(ix => (ix.plugin === 'specs-index' ? { ...ix, savings: { ...ix.savings, rows: [] } } : ix))
  const r = ruleOf(savingsOf(ixs), 'all', 2)
  const z = r.by_index.filter(x => x.label === 'specs-index')
  assert.equal(z.length, 1)
  assert.deepEqual([z[0].calls, z[0].zero, z[0].out_b, z[0].base_b, z[0].saved_bytes, z[0].saved_tokens, z[0].saved_calls], [0, null, 0, 0, 0, 0, 0])
  // a plugin whose only calls are history has one row, not an extra zero row
  const noLedger = withHist().map(ix => (ix.plugin === 'code-index' ? { ...ix, savings: { ...ix.savings, rows: [] } } : ix))
  const r2 = ruleOf(savingsOf(noLedger), 'all', 2).by_index.filter(x => x.plugin === 'code-index')
  assert.equal(r2.length, 1)
  assert.deepEqual([r2[0].calls > 0, r2[0].calls === r2[0].archive_calls, r2[0].zero, r2[0].repos], [true, true, null, []])
  // two indexes of one plugin without a row: one zero row
  const web = ixsOf(savingsFixture()).map(ix => (ix.plugin === 'code-index' ? { ...ix, savings: { ...ix.savings, rows: [] } } : ix)).map(ix => (ix.plugin === 'code-index' ? { ...ix, id: ix.id + '2' } : ix))
  const rows = ruleOf(savingsOf(web), 'all', 2).by_index.filter(x => x.plugin === 'code-index')
  assert.equal(rows.length, 1)
  assert.deepEqual([rows[0].label, rows[0].calls, rows[0].zero], ['code-index', 0, null])
})

test('savings history: history alone is enough for the view', () => {
  const ixs = withHist().map(ix => { const { savings, ...rest } = ix; return rest })
  const sv = savingsOf(ixs)
  assert.ok(sv)
  const r = ruleOf(sv, 'all', 2)
  assert.deepEqual(r.by_index.map(x => x.label).sort(), ['code-index', 'session-index', 'specs-index'])
  assert.equal(r.total.calls, 37) // no ledger anywhere: every history row counts
  assert.equal(sv.newest, '2026-12-02')
  assert.equal(savingsOf(ixs.map(({ tool_use, ...rest }) => rest)), null)
})

test('savings history: the follow-up deduction counts history lookups too', () => {
  const base = ruleOf(savingsOf(ixsOf(savingsFixture())), 'all', 2).total
  const t = ruleOf(savingsOf(withHist()), 'all', 2).total
  // search and call rows count (10 + 4 + 8 + 5 calls), show does not
  assert.equal(t.followup_bytes, base.followup_bytes + 2353 * 27)
})

test('savings history: the summary names the history baseline and the test builds left out', () => {
  const sv = savingsOf(withHist())
  assert.deepEqual(sv.history, { rule: 2, params: { grep_bytes: 2400, read_cap: 3600, read_files: 1 }, skipped_test_builds: 40, calls: 30 })
  assert.equal(savingsOf(ixsOf(savingsFixture())).history, null)
})

test('savings history: "found nothing" says it counts live calls when history is in the total', () => {
  const t = ruleOf(savingsOf(withHist()), 'all', 2).total
  assert.equal(foundNothing(t), `${t.zero} of ${t.live_calls} live calls found nothing`)
  assert.equal(foundNothing({ calls: 137, live_calls: 1, zero: 0 }), '0 of 1 live call found nothing')
  assert.equal(foundNothing({ calls: 5, live_calls: 0, zero: 0 }), '')
  assert.equal(foundNothing({ calls: 5, live_calls: 5, zero: 2 }), '2 found nothing')
  assert.match(savingsLines(savingsOf(withHist()))[0], /agent calls · 13 of 192 live calls found nothing$/)
  const onlyHist = savingsLines(savingsOf(withHist().map(ix => { const { savings, ...r } = ix; return r })))[0]
  assert.match(onlyHist, /37 agent calls$/)
})

test('savings: singular and plural for calls', () => {
  const one = [{ kind: 'code', id: 'x', plugin: 'code-index', savings: { rule: 1, params: {}, rows: [{ day: '2026-12-21', rule: 1, by: 'agent', kind: 'search', op: 'search', calls: 1, zero: 0, out_b: 10, base_b: 110, base_c: 1 }, { day: '2026-12-21', rule: 1, by: 'human', kind: 'search', op: 'search', calls: 1, zero: 0, out_b: 10, base_b: 110, base_c: 1 }] } }]
  const lines = savingsLines(savingsOf(one))
  assert.match(lines[0], /· 1 agent call · 0 found nothing$/)
  assert.ok(lines.includes('1 call by people or the dashboard is not counted'), lines.join('|'))
  const many = savingsLines(savingsOf(ixsOf(savingsFixture())))
  assert.match(many[0], /192 agent calls/)
  assert.ok(many.includes('18 calls by people or the dashboard are not counted'))
  assert.equal(plural(1, 'tool call'), '1 tool call')
  assert.equal(plural(0, 'tool call'), '0 tool calls')
  assert.equal(plural(1234, 'agent call'), '1,234 agent calls')
})

test('savings history: the page data and the console carry the history rows', t => {
  const c = savingsRun(t, savingsFixture({ history: historyFixture() }))
  const out = path.join(c.dir, 'h.html')
  const r = run([...c.args, '--html', '--out', out], c.dir)
  assert.equal(r.status, 0, r.stderr)
  const D = pageData(out)
  assert.ok(D.indexes.every(ix => !('tool_use' in ix)))
  assert.ok(ruleOf(D.sv, 'all', 2).by_index.some(x => x.label === 'session-index' && x.archive_calls > 0))
  assert.equal(D.sv.history.skipped_test_builds, 40)
  const html = fs.readFileSync(out, 'utf8')
  assert.match(html, /from the session archive, \$\{fmt\(x\.live_calls\)\} logged live/)
  assert.ok(!html.includes('from archive</') && !html.includes('· history'))
  assert.ok(!run(c.args, c.dir).stdout.includes('· history'))
})

test('savings history: the tab and the console lines show with history and no ledger', t => {
  const f = savingsFixture({ history: historyFixture() })
  for (const env of Object.values(f)) for (const ix of env.indexes) delete ix.savings
  const c = savingsRun(t, f)
  const out = path.join(c.dir, 'ho.html')
  assert.equal(run([...c.args, '--html', '--out', out], c.dir).status, 0)
  const D = pageData(out)
  assert.equal(D.have.savings, true)
  assert.match(run(c.args, c.dir).stdout, /SAVINGS\n {4}saved .* tokens net in the last 30 days \(estimated, rule 2\) · 37 agent calls/)
})

test('savings: every indexer command the dashboard runs carries the caller tag', async t => {
  assert.deepEqual(CALLER_ENV, { SESSION_INDEX_CALLER: 'lab', CODE_INDEX_CALLER: 'lab', SPECS_INDEX_CALLER: 'lab' })
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ixs-caller-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  const log = path.join(dir, 'env.log')
  const envFile = path.join(dir, 'env.json')
  fs.writeFileSync(envFile, JSON.stringify(sessions))
  const bin = path.join(dir, 'session-index')
  fs.writeFileSync(bin, [
    '#!/bin/sh',
    `echo "CMD $1 $2 s=$SESSION_INDEX_CALLER c=$CODE_INDEX_CALLER p=$SPECS_INDEX_CALLER" >> "${log}"`,
    'if [ "$1" = version ]; then echo "session-index v9.9.9"; exit 0; fi',
    `if [ "$1" = status ]; then cat "${envFile}"; exit 0; fi`,
    'if [ "$1" = search ] && [ "$2" = --help ]; then echo "  -explain"; exit 0; fi',
    `if [ "$1" = search ]; then echo '{"route":"fts","hits":[],"explain":{"schema":"search-explain/1","route":"fts","total_ms":1,"stages":[],"edges":[],"legs":[],"hits":[]}}'; exit 0; fi`,
    'exit 0', '',
  ].join('\n'), { mode: 0o755 })
  // the console and html readers
  assert.equal(run(['--only', 'session-index', '--bin', `session-index=${bin}`], dir).status, 0)
  // the server: status read, a control job, the capability probe and a lab search
  const url = await startServer(t, ['--only', 'session-index', '--bin', `session-index=${bin}`], dir)
  const page = (await get(url)).body
  const token = page.match(/"token":"([0-9a-f]{64})"/)[1]
  const J = { 'x-index-status-token': token, 'content-type': 'application/json' }
  const job = (await request('POST', url + 'api/run', { headers: J, body: JSON.stringify({ plugin: 'session-index', index: 'archive', action: 'doctor' }) })).json.job
  await waitFor(async () => (await request('GET', url + 'api/jobs', { headers: J })).json.jobs.find(x => x.id === job.id).state !== 'running')
  await request('GET', url + 'api/search/capabilities', { headers: J })
  await request('POST', url + 'api/search', { headers: J, body: JSON.stringify({ plugin: 'session-index', index: 'archive', query: 'q' }) })
  const lines = fs.readFileSync(log, 'utf8').trim().split('\n')
  for (const l of lines) assert.match(l, / s=lab c=lab p=lab$/, l)
  for (const w of ['CMD status', 'CMD doctor', 'CMD search --help', 'CMD search']) assert.ok(lines.some(l => l.startsWith(w)), `${w} was run`)
})

// ---- self-update: a server installed by Claude Code replaces itself with a newer installed one --------------------

const PLUGIN = path.join(path.dirname(SCRIPT), '..')
const until = async (what, fn, ms = 40_000) => {
  for (const end = Date.now() + ms; Date.now() < end; await new Promise(r => setTimeout(r, 200))) {
    try { const v = await fn(); if (v) return v } catch { /* not there yet */ }
  }
  assert.fail(`timed out waiting for ${what}`)
}

// A throwaway Claude Code plugin cache with a fake session-index and a copy of this plugin as version 1.0.0.
async function installedServer(t) {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'ixs-upd-')))
  const config = path.join(dir, 'claude')
  const cache = path.join(config, 'plugins', 'cache', 'm')
  const release = path.join(dir, 'release')
  const sweeping = path.join(cache, 'session-index', '1.0.0')
  fs.mkdirSync(path.join(sweeping, 'bin'), { recursive: true })
  fs.writeFileSync(path.join(sweeping, 'bin', 'session-index'), `#!/bin/sh\nif [ "$1" = version ]; then echo "session-index 1.0.0"; exit 0; fi\nif [ "$1" = sweep ]; then while [ ! -e "${release}" ]; do sleep 0.2; done; echo swept; exit 0; fi\necho '${JSON.stringify(sessions)}'\n`, { mode: 0o755 })
  const add = (version, script) => {
    const root = path.join(cache, 'index-status', version)
    for (const d of ['scripts', 'assets', '.claude-plugin']) fs.cpSync(path.join(PLUGIN, d), path.join(root, d), { recursive: true })
    fs.writeFileSync(path.join(root, '.claude-plugin', 'plugin.json'), JSON.stringify({ name: 'index-status', version }))
    if (script) fs.writeFileSync(path.join(root, 'scripts', 'index-status.mjs'), script)
    return root
  }
  const install = root => fs.writeFileSync(path.join(config, 'plugins', 'installed_plugins.json'), JSON.stringify({ version: 2, plugins: {
    'session-index@m': [{ scope: 'user', installPath: sweeping, version: '1.0.0' }],
    'index-status@m': [{ scope: 'user', installPath: root, version: path.basename(root) }],
  } }))
  const old = add('1.0.0')
  install(old)
  const child = spawn('node', [path.join(old, 'scripts', 'index-status.mjs'), 'serve', '--foreground', '--port', '0', '--interval', '5', '--only', 'session-index'], { cwd: dir, env: { ...env, CLAUDE_CONFIG_DIR: config } })
  let out = '', log = ''
  child.stderr.on('data', c => { log += c })
  const url = await new Promise((resolve, reject) => {
    child.stdout.on('data', c => { out += c; const m = out.match(/serving (http:\/\/127\.0\.0\.1:\d+\/)/); if (m) resolve(m[1]) })
    child.on('exit', code => reject(new Error(`server exited ${code}`)))
  })
  const health = async () => JSON.parse((await get(url + 'health')).body)
  t.after(async () => {
    fs.writeFileSync(release, '')
    // whichever server holds the spare port now was started by this test
    try { const h = await health(); if (h.pid !== child.pid) process.kill(h.pid, 'SIGTERM') } catch { /* none */ }
    child.kill()
    fs.rmSync(dir, { recursive: true, force: true })
  })
  const token = async () => (await get(url)).body.match(/const LIVE=\{[^\n]*"token":"([0-9a-f]+)"/)[1]
  const post = async (route, key, body) => {
    const r = await fetch(url + route, { method: 'POST', headers: { 'content-type': 'application/json', 'x-index-status-token': key }, body: JSON.stringify(body) })
    return { status: r.status, body: await r.json() }
  }
  return { url, child, add, install, release, health, token, post, log: () => log }
}

test('self-update: an idle server hands over to a newer installed version on the same port', async t => {
  const s = await installedServer(t)
  const before = await s.health()
  assert.equal(before.version, '1.0.0')
  assert.equal(before.selfUpdate, true)
  const oldToken = await s.token()
  s.install(s.add('2.0.0'))
  const after = await until('the new server', async () => { const h = await s.health(); return h.version === '2.0.0' && h })
  assert.notEqual(after.pid, before.pid)
  assert.notEqual(after.server, before.server, 'an open page sees another server')
  assert.equal(after.scope, before.scope, 'same arguments')
  await until('the old server to leave', () => s.child.exitCode === 0)
  assert.notEqual(await s.token(), oldToken)
  assert.equal((await s.post('api/preview', oldToken, {})).status, 403)
})

test('self-update: deferred while a job runs, which is not interrupted', async t => {
  const s = await installedServer(t)
  const key = await s.token()
  const started = await s.post('api/run', key, { plugin: 'session-index', index: 'archive', action: 'sweep' })
  assert.equal(started.status, 200, JSON.stringify(started.body))
  s.install(s.add('2.0.0'))
  const waiting = await until('the update to be noticed', async () => { const h = await s.health(); return h.update && h })
  assert.deepEqual(waiting.update, { version: '2.0.0', state: 'waiting' })
  assert.equal(waiting.version, '1.0.0')
  process.kill(started.body.job.pid, 0) // throws when the job is gone
  fs.writeFileSync(s.release, '')
  await until('the new server', async () => (await s.health()).version === '2.0.0')
  assert.match(s.log(), /sweep: ok \(exit 0\)/)
})

test('self-update: a new version that does not start leaves the old server running, and is tried once', async t => {
  const s = await installedServer(t)
  const before = await s.health()
  s.install(s.add('2.0.0', 'process.exit(1)\n'))
  await until('the failure', async () => (await s.health()).update?.state === 'failed')
  await new Promise(r => setTimeout(r, 11_000)) // two more checks
  const h = await s.health()
  assert.equal(h.pid, before.pid)
  assert.equal(h.version, '1.0.0')
  assert.equal((s.log().match(/handing over to/g) || []).length, 1)
  assert.equal((await get(s.url)).status, 200)
  const key = await s.token()
  fs.writeFileSync(s.release, '')
  assert.equal((await s.post('api/run', key, { plugin: 'session-index', index: 'archive', action: 'sweep' })).status, 200, 'jobs are accepted again')
})

test('self-update: an older installed version is ignored', async t => {
  const s = await installedServer(t)
  const before = await s.health()
  s.install(s.add('0.9.0'))
  await new Promise(r => setTimeout(r, 7_000)) // past a check
  const h = await s.health()
  assert.equal(h.pid, before.pid)
  assert.equal(h.update, null)
  assert.doesNotMatch(s.log(), /handing over/)
})

test('self-update: off for a development checkout', async t => {
  const { dir, args } = fakeLive(t)
  const url = await startServer(t, args, dir)
  assert.equal(JSON.parse((await get(url + 'health')).body).selfUpdate, false)
})

// ---- replacing a server of an older version ----------------------------------------------------------------------
// INDEX_STATUS_UPGRADE_PORTS keeps every run to the test's own ports: no real server is ever asked or signalled.

const CURRENT = JSON.parse(fs.readFileSync(path.join(PLUGIN, '.claude-plugin', 'plugin.json'), 'utf8')).version

const freePort = async () => {
  const s = http.createServer()
  await new Promise(r => s.listen(0, '127.0.0.1', r))
  const port = s.address().port
  await new Promise(r => s.close(r))
  return port
}

// A config folder with an installed fake session-index (its sweep runs until `release` exists), and helpers to
// run copies of this plugin as other versions against it.
function upgradeWorld(t) {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'ixs-rep-')))
  const config = path.join(dir, 'claude')
  const sessionRoot = path.join(config, 'plugins', 'cache', 'm', 'session-index', '1.0.0')
  const release = path.join(dir, 'release')
  fs.mkdirSync(path.join(sessionRoot, 'bin'), { recursive: true })
  fs.writeFileSync(path.join(sessionRoot, 'bin', 'session-index'), `#!/bin/sh\nif [ "$1" = version ]; then echo "session-index 1.0.0"; exit 0; fi\nif [ "$1" = sweep ]; then while [ ! -e "${release}" ]; do sleep 0.2; done; exit 0; fi\necho '${JSON.stringify(sessions)}'\n`, { mode: 0o755 })
  fs.writeFileSync(path.join(config, 'plugins', 'installed_plugins.json'), JSON.stringify({ version: 2, plugins: { 'session-index@m': [{ scope: 'user', installPath: sessionRoot, version: '1.0.0' }] } }))
  const base = { ...env, CLAUDE_CONFIG_DIR: config }
  const ports = []
  const cli = (script, args, extra = {}) => new Promise(resolve => execFile('node', [script, ...args], { cwd: dir, env: { ...base, ...extra } }, (err, stdout, stderr) => resolve({ code: err ? err.code : 0, stdout, stderr })))
  t.after(async () => {
    fs.writeFileSync(release, '')
    for (const port of ports) await cli(SCRIPT, ['stop', '--port', String(port)]) // only ports this test took
    fs.rmSync(dir, { recursive: true, force: true })
  })
  const copy = (version, at = path.join(dir, `v${version}`)) => {
    for (const d of ['scripts', 'assets', '.claude-plugin']) fs.cpSync(path.join(PLUGIN, d), path.join(at, d), { recursive: true })
    fs.writeFileSync(path.join(at, '.claude-plugin', 'plugin.json'), JSON.stringify({ name: 'index-status', version }))
    return path.join(at, 'scripts', 'index-status.mjs')
  }
  const port = async () => { const p = await freePort(); ports.push(p); return p }
  const health = async p => JSON.parse((await get(`http://127.0.0.1:${p}/health`)).body)
  const serve = async (script, p, args = [], extra = {}) => {
    const r = await cli(script, ['serve', '--port', String(p), '--only', 'session-index', ...args], extra)
    assert.equal(r.code, 0, r.stderr)
    return health(p)
  }
  const upgrade = async (only, extra = {}) => {
    const r = await cli(SCRIPT, ['upgrade'], { INDEX_STATUS_UPGRADE_PORTS: only.join(','), ...extra })
    assert.equal(r.code, 0, r.stderr)
    return r.stdout
  }
  return { dir, config, release, cli, copy, port, health, serve, upgrade }
}

// The list is what finds a server on a port of its own, on every system this plugin runs on.
test('processes: a server is listed with its pid and port from the operating system', async t => {
  const child = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)', '--', 'none/index-status.mjs', '--port', '47391', '--serve'], { stdio: 'ignore' })
  t.after(() => child.kill())
  await new Promise(r => child.once('spawn', r))
  const list = await processes()
  assert.ok(list, 'the process list is available')
  assert.ok(list.some(p => p.pid === child.pid && p.cmd.includes('index-status.mjs')), 'the child is listed')
  const only = process.env.INDEX_STATUS_UPGRADE_PORTS
  delete process.env.INDEX_STATUS_UPGRADE_PORTS
  t.after(() => { if (only !== undefined) process.env.INDEX_STATUS_UPGRADE_PORTS = only })
  assert.ok(candidatePorts(list, 1).includes(47391), 'its port is asked')
})

test('upgrade: an older server is replaced on its port, with its options and launch folder', async t => {
  const w = upgradeWorld(t)
  const root = path.join(w.dir, 'proj')
  repoDirs(w.dir, ['proj'], 'code.db')
  const p = await w.port()
  const before = await w.serve(w.copy('1.0.0'), p, ['--interval', '7', '--root', root, '--timeout', '33'])
  assert.equal(before.version, '1.0.0')
  assert.equal(before.selfUpdate, false)
  const said = await w.upgrade([p])
  assert.match(said, new RegExp(`replaced the 1\\.0\\.0 server on port ${p} with ${CURRENT}`))
  const after = await w.health(p)
  assert.equal(after.version, CURRENT)
  assert.notEqual(after.pid, before.pid)
  assert.equal(after.scope, before.scope, 'same options')
  assert.ok(!alive(before.pid), 'the old server is gone')
  assert.ok(fs.readFileSync(path.join(os.tmpdir(), `index-status-${p}.log`), 'utf8').includes(`start folder ${w.dir}\n`), 'same launch folder')
  assert.equal(await w.upgrade([p]), '', 'nothing left to do')
  assert.equal((await w.health(p)).pid, after.pid)
})

test('upgrade: a server found only by its port (INDEX_STATUS_PORT) is replaced', async t => {
  const w = upgradeWorld(t)
  const p = await w.port()
  const old = w.copy('1.0.0')
  // started in the foreground without --serve, so the process list does not name it
  const child = spawn('node', [old, 'serve', '--foreground', '--only', 'session-index'], { cwd: w.dir, env: { ...env, CLAUDE_CONFIG_DIR: w.config, INDEX_STATUS_PORT: String(p) }, stdio: 'ignore' })
  t.after(() => child.kill())
  await until('the old server', async () => (await w.health(p)).version === '1.0.0')
  assert.match(await w.upgrade([p], { INDEX_STATUS_PORT: String(p) }), /replaced the 1\.0\.0 server/)
  assert.equal((await w.health(p)).version, CURRENT)
})

// The real 1.1.0, from this repository's history; skipped where there is none (an installed copy).
const OLD_COMMIT = 'e158f05'
const oldFiles = spawnSync('git', ['-C', PLUGIN, 'ls-tree', '-r', '--name-only', OLD_COMMIT, '--', '.'], { encoding: 'utf8' })
test('upgrade: the released 1.1.0 server is left while its job runs, then replaced', { skip: oldFiles.status !== 0 || !oldFiles.stdout }, async t => {
  const w = upgradeWorld(t)
  const at = path.join(w.dir, 'released')
  for (const f of oldFiles.stdout.split('\n').filter(Boolean)) {
    fs.mkdirSync(path.join(at, path.dirname(f)), { recursive: true })
    fs.writeFileSync(path.join(at, f), execFileSync('git', ['-C', PLUGIN, 'show', `${OLD_COMMIT}:./${f}`], { maxBuffer: 64 << 20 }))
  }
  const p = await w.port()
  const before = await w.serve(path.join(at, 'scripts', 'index-status.mjs'), p, ['--interval', '8'])
  assert.equal(before.version, '1.1.0')
  const url = `http://127.0.0.1:${p}/`
  const key = (await get(url)).body.match(/"token":"([0-9a-f]{64})"/)[1]
  const run = await request('POST', url + 'api/run', { headers: { 'x-index-status-token': key, 'content-type': 'application/json' }, body: JSON.stringify({ plugin: 'session-index', index: 'archive', action: 'sweep' }) })
  assert.equal(run.status, 200, run.body)
  assert.match(await w.upgrade([p]), /1\.1\.0 server on port \d+ is running a job \(sweep\), so it was not replaced/)
  assert.equal((await w.health(p)).pid, before.pid)
  fs.writeFileSync(w.release, '')
  await until('the job to end', async () => (await request('GET', url + 'api/jobs', { headers: { 'x-index-status-token': key } })).json.jobs.every(j => j.state !== 'running'))
  assert.match(await w.upgrade([p]), /replaced the 1\.1\.0 server/)
  const after = await w.health(p)
  assert.equal(after.version, CURRENT)
  assert.equal(after.interval, 8)
  assert.ok(fs.readFileSync(path.join(os.tmpdir(), `index-status-${p}.log`), 'utf8').includes(`start folder ${w.dir}\n`), 'the folder from its scope')
})

test('upgrade: a busy older server is left and said so', async t => {
  const w = upgradeWorld(t)
  const p = await w.port()
  const before = await w.serve(w.copy('1.0.0'), p)
  const url = `http://127.0.0.1:${p}/`
  const key = (await get(url)).body.match(/"token":"([0-9a-f]{64})"/)[1]
  const run = await request('POST', url + 'api/run', { headers: { 'x-index-status-token': key, 'content-type': 'application/json' }, body: JSON.stringify({ plugin: 'session-index', index: 'archive', action: 'sweep' }) })
  assert.equal(run.status, 200, run.body)
  assert.match(await w.upgrade([p]), /is running a job \(sweep\), so it was not replaced/)
  assert.equal((await w.health(p)).pid, before.pid)
})

test('upgrade: newer, same, self-updating and --bin servers are left alone', async t => {
  const w = upgradeWorld(t)
  const [newer, same, self, bin] = [await w.port(), await w.port(), await w.port(), await w.port()]
  const cached = w.copy('1.0.0', path.join(w.config, 'plugins', 'cache', 'm', 'index-status', '1.0.0'))
  const fakeBin = fakeLive(t).args.slice(2)
  const before = [
    await w.serve(w.copy('99.0.0'), newer),
    await w.serve(SCRIPT, same),
    await w.serve(cached, self),
    await w.serve(w.copy('1.0.0'), bin, fakeBin),
  ]
  assert.equal(before[2].selfUpdate, true)
  assert.equal(await w.upgrade([newer, same, self, bin]), '')
  for (const [i, p] of [newer, same, self, bin].entries()) assert.equal((await w.health(p)).pid, before[i].pid)
})

test('upgrade: with no server running it starts none and says nothing', async t => {
  const w = upgradeWorld(t)
  const p = await w.port()
  assert.equal(await w.upgrade([p], { INDEX_STATUS_PORT: String(p) }), '')
  await assert.rejects(get(`http://127.0.0.1:${p}/health`), /ECONNREFUSED/)
})

test('serve: an older server is replaced; options given now win, the others are kept', async t => {
  const w = upgradeWorld(t)
  const root = path.join(w.dir, 'proj')
  repoDirs(w.dir, ['proj'], 'code.db')
  const p = await w.port()
  const before = await w.serve(w.copy('1.0.0'), p, ['--interval', '7', '--root', root])
  const r = await w.cli(SCRIPT, ['serve', '--port', String(p), '--interval', '9'])
  assert.equal(r.code, 0, r.stderr)
  assert.equal(r.stdout.trim(), `http://127.0.0.1:${p}/`)
  assert.match(r.stderr, /replaced the 1\.0\.0 server/)
  const after = await w.health(p)
  assert.equal(after.version, CURRENT)
  assert.notEqual(after.pid, before.pid)
  const [was, now] = [JSON.parse(before.scope), JSON.parse(after.scope)]
  assert.equal(now.interval, 9)
  assert.deepEqual([now.roots, now.only], [was.roots, was.only])
})

test('upgrade: a server of the installed version is not touched (a reload)', async t => {
  const w = upgradeWorld(t)
  const p = await w.port()
  const before = await w.serve(SCRIPT, p)
  assert.equal(before.version, CURRENT)
  assert.equal(await w.upgrade([p]), '')
  assert.equal(await w.upgrade([p]), '')
  assert.equal((await w.health(p)).pid, before.pid)
})

test('retire: running servers are stopped, a busy one and a --bin one are left', async t => {
  const w = upgradeWorld(t)
  const [idle, busy, bin] = [await w.port(), await w.port(), await w.port()]
  await w.serve(SCRIPT, idle)
  const working = await w.serve(SCRIPT, busy)
  const testBuild = await w.serve(SCRIPT, bin, fakeLive(t).args.slice(2))
  const url = `http://127.0.0.1:${busy}/`
  const key = (await get(url)).body.match(/"token":"([0-9a-f]{64})"/)[1]
  const run = await request('POST', url + 'api/run', { headers: { 'x-index-status-token': key, 'content-type': 'application/json' }, body: JSON.stringify({ plugin: 'session-index', index: 'archive', action: 'sweep' }) })
  assert.equal(run.status, 200, run.body)
  const r = await w.cli(SCRIPT, ['retire'], { INDEX_STATUS_UPGRADE_PORTS: [idle, busy, bin].join(',') })
  assert.equal(r.code, 0, r.stderr)
  await until('the idle server to stop', () => get(`http://127.0.0.1:${idle}/health`).then(() => false, () => true))
  await new Promise(res => setTimeout(res, 1500))
  assert.equal((await w.health(busy)).pid, working.pid)
  assert.equal((await w.health(bin)).pid, testBuild.pid)
})

test('hooks: one module, whose version is the plugin version', () => {
  const hooks = JSON.parse(fs.readFileSync(path.join(PLUGIN, 'hooks', 'hooks.json'), 'utf8'))
  assert.deepEqual(hooks.modules, ['./register.ts'])
  assert.equal(hooks.hooks, undefined)
  assert.ok(fs.readFileSync(path.join(PLUGIN, 'hooks', 'register.ts'), 'utf8').includes(`export const VERSION = '${CURRENT}'`))
})

// ---- navigation views: graph --kinds, usages, deps, impact; gated on the binary's own help ------------------------------
const nq = (c, p, o = {}) => c.api(`api/${p}?` + new URLSearchParams({ plugin: 'code-index', index: 'old', target: 'f', ...o }).toString())
// the argv of every call of one command, in order, from the fake binary's log
const callArgs = (c, cmd) => { const out = []; let cur = null; for (const l of c.calls().split('\n')) { const m = l.match(/^CALL \S+ (\w+)/); if (m) { cur = m[1] === cmd ? [cmd] : null; if (cur) out.push(cur) } else if (cur) { const a = l.match(/^ARG\[(.*)\]$/); if (a && a[1] !== cmd) cur.push(a[1]) } } return out }

test('nav: capabilities follow the binary help; an old binary offers none of the new controls and is never asked', async t => {
  const old = await labSetup(t, { codeGraph: true })
  const oc = (await old.api('api/search/capabilities')).json.indexes.find(x => x.plugin === 'code-index')
  assert.deepEqual([oc.graph, oc.kinds, oc.usages, oc.deps, oc.impact], [true, false, false, false, false])
  for (const p of ['usages', 'deps', 'impact']) { const r = await nq(old, p); assert.equal(r.json.ok, false); assert.equal(r.json.error, `binary has no ${p} command`) }
  assert.equal((await gq(old, { kinds: 'calls,uses' })).json.error, 'binary has no --kinds option for graph')
  assert.ok(!/CALL code-index (usages|deps|impact)/.test(old.calls()) && !/--kinds/.test(old.calls()), 'the old binary was never asked')
  const n = await labSetup(t, { codeNav: true })
  const caps = (await n.api('api/search/capabilities')).json.indexes
  const nc = caps.find(x => x.plugin === 'code-index')
  assert.deepEqual([nc.graph, nc.kinds, nc.usages, nc.deps, nc.impact], [true, true, true, true, true])
  const sc = caps.find(x => x.plugin === 'specs-index')
  assert.ok(!sc.kinds && !sc.usages && !sc.deps && !sc.impact)
})

test('nav: graph --kinds is validated per level and passed through; not together with tests', async t => {
  const c = await labSetup(t, { codeNav: true })
  assert.equal((await gq(c, { kinds: 'calls,uses' })).json.schema, 'code-graph/1')
  assert.deepEqual(graphArgs(c).slice(-14), ['graph', '--json', '--dir', 'both', '--depth', '2', '--cap', '25', '--level', 'symbol', '--kinds', 'calls,uses', '--', 'f'])
  await gq(c, { kinds: 'imports,calls', level: 'file' })
  assert.deepEqual(graphArgs(c).slice(-5, -1), ['file', '--kinds', 'imports,calls', '--'].slice(0, 4))
  for (const o of [{ kinds: 'imports' }, { kinds: 'uses', level: 'package' }, { kinds: 'calls;x' }, { kinds: 'calls', tests: '1' }]) assert.equal((await gq(c, o)).status, 400, JSON.stringify(o))
  const before = graphArgs(c).length
  await gq(c, {})
  assert.ok(!graphArgs(c).slice(before).includes('--kinds'), 'no kinds: the indexer default')
})

test('nav: usages, deps and impact: argv, verbatim JSON, the completeness line, errors', async t => {
  const c = await labSetup(t, { codeNav: true })
  const u = await nq(c, 'usages', { target: '--x', kind: 'call,read', via: '1' })
  assert.equal(u.json.schema, 'code-usages/1')
  assert.equal(u.json.completeness_line, 'complete: yes (the test says so)', 'the indexer line, verbatim')
  assert.deepEqual(callArgs(c, 'usages')[0], ['usages', '--json', '--kind', 'call,read', '--via-implementations', '--', '--x'])
  assert.deepEqual(callArgs(c, 'usages')[1], ['usages', '--kind', 'call,read', '--via-implementations', '--', '--x'], 'the text run that carries the line')
  assert.equal((await nq(c, 'usages', { kind: 'bogus' })).status, 400)
  const bad = await nq(c, 'usages', { target: 'NOSYM' })
  assert.equal(bad.json.ok, false); assert.match(bad.json.stderr_tail, /no symbol matches/)
  assert.equal((await nq(c, 'usages', { target: 'NOJSON' })).json.error, 'the indexer did not print JSON')
  const d = await nq(c, 'deps', { target: 'p/a', level: 'package', dir: 'out', depth: '3', kinds: 'imports,calls', external: '1' })
  assert.equal(d.json.schema, 'code-deps/1'); assert.equal(d.json.external[0].name, 'os')
  assert.deepEqual(callArgs(c, 'deps')[0], ['deps', '--json', '--dir', 'out', '--depth', '3', '--cap', '25', '--level', 'package', '--kinds', 'imports,calls', '--external', '--', 'p/a'])
  assert.equal((await nq(c, 'deps', { target: '.', cycles: '1', kinds: 'imports' })).json.cycles.length, 1)
  assert.deepEqual(callArgs(c, 'deps')[1], ['deps', '--json', '--cycles', '--level', 'package', '--kinds', 'imports', '--', '.'])
  assert.equal((await c.api('api/deps?plugin=code-index&index=old')).status, 200)
  assert.equal(callArgs(c, 'deps')[2].at(-1), '.', 'the target of deps defaults to .')
  assert.equal((await nq(c, 'deps', { level: 'symbol' })).status, 400)
  const i = await nq(c, 'impact', { depth: '2', kinds: 'calls,imports' })
  assert.equal(i.json.edges[0].risk.fan_in, 4)
  assert.deepEqual(callArgs(c, 'impact')[0], ['impact', '--json', '--depth', '2', '--kinds', 'calls,imports', '--', 'f'])
  assert.equal((await nq(c, 'impact', { kinds: 'uses' })).status, 400)
  assert.equal((await c.api('api/usages?plugin=code-index&index=old&target=f', {})).status, 403, 'token required')
  assert.equal((await request('POST', c.url + 'api/impact', { headers: c.J, body: '{}' })).status, 405)
  assert.equal((await c.api('api/usages?plugin=specs-index&index=proj&target=f')).status, 400)
  await new Promise(r => setTimeout(r, 200))
  assert.ok(!c.stderr().includes('--x') && /usages on code-index old -> exit 0/.test(c.stderr()), 'targets are never logged')
})

test('nav: the lab bundle carries the nav scripts in order; the host offers a view only with its capability', async t => {
  const c = await labSetup(t, { codeNav: true })
  const r = await c.api('api/lab.js')
  const names = r.json.files.map(f => f.name)
  assert.ok(names.indexOf('search-nav.js') > names.indexOf('search.js') && names.indexOf('lab-nav.js') > names.indexOf('search-nav.js'))
  assert.match(r.json.files.find(f => f.name === 'search.js').text, /r\.def\.needs/)
  const lab = r.json.files.find(f => f.name === 'lab-nav.js').text
  for (const id of ['usages', 'deps', 'impact']) assert.match(lab, new RegExp(`id: '${id}'[^\\n]*needs: '${id}'`))
})

// ---- the pure rules (assets/search-nav.js is a plain script for the page and a CommonJS module for these tests) ----------
const nav = createRequire(import.meta.url)('../assets/search-nav.js')

test('nav rules: kinds per level, edge kinds from a list or a count object, the drawn kind, pickKinds', () => {
  assert.deepEqual(nav.kindsFor('symbol'), ['calls', 'implements', 'extends', 'uses'])
  assert.deepEqual(nav.kindsFor('package'), ['calls', 'imports', 'implements', 'extends'])
  assert.deepEqual(nav.edgeKinds({ kinds: ['calls', 'uses'] }), ['calls', 'uses'])
  assert.deepEqual(nav.edgeKinds({ kinds: { calls: 57, implements: 4 } }), ['calls', 'implements'])
  assert.deepEqual(nav.edgeKinds({}), [])
  assert.equal(nav.drawKind(['calls', 'implements']), 'implements'); assert.equal(nav.drawKind(['calls', 'uses']), 'uses'); assert.equal(nav.drawKind(['imports', 'calls']), 'imports'); assert.equal(nav.drawKind(['calls']), 'calls'); assert.equal(nav.drawKind([]), 'calls')
  assert.equal(nav.kindsText({ calls: 57, implements: 4 }), 'calls 57, implements 4')
  assert.deepEqual(nav.pickKinds(['uses', 'calls'], 'symbol', ['calls', 'implements', 'extends']), ['calls', 'uses'], 'in the order of the level')
  assert.equal(nav.pickKinds(['extends', 'calls', 'implements'], 'symbol', ['calls', 'implements', 'extends']), null, 'the default needs no flag')
  assert.equal(nav.pickKinds([], 'symbol', null), null)
})

test('nav rules: usages grouped by file with the verbatim line; deps rows; cycles; impact risk tags', () => {
  const u = nav.usagesView({ symbol: { qualified_name: 'f' }, total: 3, counts: { call: 1, type: 2 }, sites: [{ kind: 'type', path: 'b.go', line: 9, col: 1, in: 'g', in_kind: 'function' }, { kind: 'call', path: 'a.go', line: 7, col: 2 }, { kind: 'type', path: 'b.go', line: 2, col: 5 }], completeness: { complete: false, reasons: ['1 file changed'] }, completeness_line: 'complete: no (x)', notes: ['n'] })
  assert.deepEqual(u.files.map(f => f.path), ['a.go', 'b.go']); assert.deepEqual(u.files[1].sites.map(s => s.line), [2, 9])
  assert.equal(u.line, 'complete: no (x)'); assert.equal(u.complete, false); assert.equal(u.counts.find(k => k.kind === 'type').n, 2); assert.deepEqual(u.notes, ['n'])
  assert.equal(nav.usagesView({ total: 0, sites: [], completeness: { complete: false, reasons: ['r1', 'r2'] } }).line, 'r1; r2', 'no line from the binary: only the reasons it sent')
  assert.equal(nav.usagesView(null), null)
  const d = nav.depsView({ target: { id: 'n1', qualified_name: 'a' }, level: 'package', nodes: [{ id: 'n1', qualified_name: 'a', depth: 0 }, { id: 'n2', qualified_name: 'b', depth: 1 }, { id: 'n3', qualified_name: 'c', depth: 1 }, { id: 'n4', qualified_name: 'd', depth: 2 }], edges: [{ from: 'n1', to: 'n2', kinds: { imports: 2, calls: 1 }, sites: 3 }, { from: 'n3', to: 'n1', kinds: { imports: 1 }, sites: 1 }, { from: 'n2', to: 'n4', kinds: { calls: 1 }, sites: 1 }], external: [{ name: 'os', count: 2, path: 'x.go', line: 4 }] })
  assert.deepEqual(d.out.map(r => [r.name, r.kinds, r.direct]), [['b', 'imports 2, calls 1', true], ['d', 'calls 1', false]])
  assert.deepEqual(d.in.map(r => r.name), ['c']); assert.equal(d.hasExternal, true); assert.equal(d.external[0].name, 'os')
  assert.equal(nav.depsView({ target: { id: 'n1' }, nodes: [], edges: [] }).hasExternal, false, 'no external array: no external section')
  const cy = nav.cyclesView({ scope: '.', units: 5, cycles: [{ members: ['a', 'b'], path: ['a', 'b', 'a'], edges: [{ from: 'a', to: 'b', kinds: { imports: 1 } }] }] })
  assert.deepEqual(cy.cycles[0].path, ['a', 'b', 'a']); assert.equal(cy.cycles[0].edges[0].kinds, 'imports 1'); assert.equal(nav.cyclesView({ cycles: [] }).cycles.length, 0)
  assert.equal(nav.riskTag({ risk: { exact: true, fan_in: 58, tested: true } }), 'risk: exact, fan-in 58, tested')
  assert.equal(nav.riskTag({ risk: { exact: false, fan_in: 0, tested: false } }), 'risk: not exact, fan-in 0, untested')
  assert.equal(nav.riskTag({}), '', 'a binary without risk: no tag')
  const im = nav.impactView({ symbol: { qualified_name: 'f' }, depth: 3, edges: [{ from: 'h', to: 'f', kind: 'calls', depth: 1, risk: { exact: true, fan_in: 4, tested: false } }, { from: 'k', to: 'h', depth: 2 }] })
  assert.equal(im.hasRisk, true); assert.equal(im.rows[0].tested, false); assert.equal(im.rows[1].risk, ''); assert.equal(nav.impactView({ edges: [{ from: 'a', to: 'b' }] }).hasRisk, false)
})

test('discovery: on macOS the walk stays out of the privacy-guarded home folders', async t => {
  const w = world(t)
  const kept = w.make('home/dev/Music', 'code.db')
  const guarded = ['Desktop', 'Documents', 'Downloads', 'Movies', 'Music', 'Pictures'].map(d => w.make(`home/${d}/repo`, 'code.db'))
  const templates = { 'code-index': '{root}/.index/code.db' }
  assert.deepEqual((await walkHome(templates, { home: w.home, platform: 'darwin' })).found['code-index'], [kept])
  assert.deepEqual((await walkHome(templates, { home: w.home, platform: 'linux' })).found['code-index'].sort(), [kept, ...guarded].sort())
})

test('discovery: the walk in a child process returns what walkHome finds', async t => {
  const w = world(t)
  const repo = w.make('home/dev/one', 'code.db')
  const walked = await walkIsolated({ 'code-index': '{root}/.index/code.db' }, { home: w.home })
  assert.deepEqual(walked, { found: { 'code-index': [repo] }, complete: true })
})

test('discovery: a walk that goes quiet is killed and keeps what it had found', async t => {
  const w = world(t)
  const script = path.join(w.dir, 'stuck.mjs')
  // Stands in for a stuck walk: one repository, then silence, and it never exits.
  fs.writeFileSync(script, `import fs from 'node:fs'
process.stdout.write(JSON.stringify({ tool: 'code-index', dir: '/found' }) + '\\n')
setInterval(() => {}, 1000)
`)
  const t0 = Date.now()
  const walked = await walkIsolated({ 'code-index': '{root}/.index/code.db' }, { home: w.home, script, stallMs: 1000 })
  assert.deepEqual(walked, { found: { 'code-index': ['/found'] }, complete: false })
  assert.ok(Date.now() - t0 < 10_000)
})
