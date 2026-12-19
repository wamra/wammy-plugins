// index-status control plane: the /api/* routes of `serve` mode.
//
// A fixed table of command templates is the only thing that can run. Every command is started with an
// argv array (never a shell string); user input only ever fills a typed value slot (an integer, a boolean,
// a choice from a list, or a path that has to resolve inside the index root), never a flag name.
// Every /api request needs the per-start token, the Host check of the server and an Origin that is absent
// or the server's own.
import { execFile, spawn } from 'node:child_process'
import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const MAX_BODY = 64 * 1024
const MAX_LOG_CHUNK = 256 * 1024
const KEEP_JOBS = 50
const KILL_AFTER_MS = 10_000
// A key is secret when one of its words (split at _ . - and so on) ends in key, token, secret or password:
// api_key_env and key_dir are, max_tokens is not.
const isSecretName = name => String(name).split(/[^A-Za-z0-9]+/).some(w => /(key|token|secret|password)$/i.test(w))

// ---- the catalogue -----------------------------------------------------------------------------------------------
// args: { name, type: int|bool|enum|path, label, min, max, values, required }
// build(args, ix) -> { argv, cwd }  (argv comes after the binary)

const INT = (name, label, max = 10_000_000, min = 1) => ({ name, type: 'int', label, min, max })
const BOOL = (name, label) => ({ name, type: 'bool', label })

const sessionCwd = () => process.cwd()
// chunks the status says still wait for an embedding (session-index only; 0 when the field is missing)
const embedBacklog = ix => Number((ix.stages || []).find(s => s.id === 'embedded')?.pending) || 0
const rootCwd = ix => ix.path

const ACTIONS = {
  'session-index': {
    sweep: { label: 'Sweep', help: 'Archive new and changed transcripts.', args: [], build: () => ({ argv: ['sweep'], cwd: sessionCwd() }) },
    embed: { label: 'Embed', help: 'Embed chunks that have no vector yet.', args: [INT('max', 'Stop after this many chunks')], build: a => ({ argv: ['embed', ...(a.max ? ['--max', String(a.max)] : [])], cwd: sessionCwd() }) },
    summarize: {
      label: 'Summarize', help: 'Write summaries for items that have none (calls the configured model).',
      args: [INT('max', 'Stop after this many summaries'), INT('budget_minutes', 'Stop after this many minutes (0 = no limit; empty = the default of 10)', 1440, 0), BOOL('retry_failed', 'First retry parked failures'), BOOL('ignore_backlog', 'Override: summarize although chunks wait for embedding')],
      // the server refuses a summarize run while the status reports chunks waiting for embedding, unless ignore_backlog is set
      guard: (a, ix) => { const n = embedBacklog(ix); return n > 0 && !a.ignore_backlog ? `summarize is blocked while ${n} chunks wait to be embedded: run embed first, or set ignore_backlog to override` : '' },
      build: a => ({ argv: ['summarize', ...(a.max ? ['--max', String(a.max)] : []), ...(a.budget_minutes !== undefined ? ['--budget', a.budget_minutes === 0 ? '0' : `${a.budget_minutes}m`] : []), ...(a.retry_failed ? ['--retry-failed'] : []), ...(a.ignore_backlog ? ['--ignore-backlog'] : [])], cwd: sessionCwd() }),
    },
    doctor: { label: 'Doctor', help: 'Check the archive and the models.', args: [], build: () => ({ argv: ['doctor'], cwd: sessionCwd() }) },
    status: { label: 'Status', help: 'Print the status as text.', args: [], build: () => ({ argv: ['status'], cwd: sessionCwd() }) },
  },
  'code-index': {
    index: {
      label: 'Index', help: 'Index changed files of this repository.',
      args: [{ name: 'embed', type: 'enum', label: 'Embedding after the run', values: ['default', 'embed', 'no-embed'] }, BOOL('summarize', 'Summarize afterwards (calls the configured model)')],
      build: a => ({ argv: ['index', ...(a.embed === 'embed' ? ['--embed'] : a.embed === 'no-embed' ? ['--no-embed'] : []), ...(a.summarize ? ['--summarize'] : [])], cwd: null }),
    },
    sweep: { label: 'Sweep', help: 'Bring the index up to date with the files on disk.', args: [], build: () => ({ argv: ['sweep'], cwd: null }) },
    summarize: { label: 'Summarize', help: 'Summarize pending functions and chunks (calls the configured model).', args: [INT('limit', 'Send at most this many items')], build: a => ({ argv: ['summarize', ...(a.limit ? ['--limit', String(a.limit)] : [])], cwd: null }) },
    doctor: { label: 'Doctor', help: 'Check the configuration, language servers and index.', args: [], build: () => ({ argv: ['doctor'], cwd: null }) },
  },
  'specs-index': {
    index: { label: 'Index', help: 'Index the registered sources.', args: [BOOL('no_embed', 'Text only, do not embed')], build: (a, ix) => ({ argv: ['index', '--root', ix.path, ...(a.no_embed ? ['--no-embed'] : [])], cwd: null }) },
    work: { label: 'Work', help: 'Run the follow-up steps of the automatic runs.', args: [], build: (_a, ix) => ({ argv: ['work', '--root', ix.path], cwd: null }) },
    doctor: { label: 'Doctor', help: 'Check the index and the embedder.', args: [], build: (_a, ix) => ({ argv: ['doctor', '--root', ix.path], cwd: null }) },
    add: { label: 'Add source', help: 'Register a file or folder inside the project root.', args: [{ name: 'path', type: 'path', label: 'Path inside the project', required: true }], build: (a, ix) => ({ argv: ['add', '--root', ix.path, a.path], cwd: null }) },
    remove: { label: 'Remove source', help: 'Unregister a source.', args: [{ name: 'path', type: 'path', label: 'Path inside the project', required: true }], build: (a, ix) => ({ argv: ['remove', '--root', ix.path, a.path], cwd: null }) },
  },
}

// Shown for copy only; no payload can run any of these.
const REFUSED = {
  'session-index': [
    ...['encrypt', 'decrypt', 'lock', 'unlock', 'restore SESSION_ID --to DIR', 'repair', 'rebuild-derived', 'rebuild-extras', 'vacuum', 'publish', 'backfill'].map(c => ({ id: c.split(' ')[0], command: `session-index ${c}`, why: c.startsWith('restore') ? 'writes files elsewhere' : /^(encrypt|decrypt|lock|unlock)$/.test(c) ? 'changes the archive encryption' : 'rewrites or exports the archive' })),
    { id: 'config-paths-db', command: 'session-index config set paths.db=PATH', why: 'a database path change' },
  ],
  'code-index': [
    { id: 'index-force', command: 'code-index index --force', why: 'rebuilds every file' },
    { id: 'vacuum', command: 'code-index vacuum', why: 'rewrites the database' },
  ],
  'specs-index': [
    { id: 'index-reembed', command: 'specs-index index --reembed', why: 'discards every vector' },
    { id: 'index-allow-cloud', command: 'specs-index index --allow-cloud', why: 'sends text to a cloud provider' },
    { id: 'ledger-import', command: 'specs-index ledger import FILE', why: 'merges an identity ledger' },
  ],
}

// session-index prints its effective config as JSON but has no `config --json` yet: what it can set is built in.
const SETTABLE_BUILTIN = {
  'session-index': [
    { key: 'paths.profile', type: 'string', help: 'Name of this machine in the archive.' },
    { key: 'paths.publish', type: 'string', help: 'Folder the publish step writes to.' },
    { key: 'paths.peers', type: 'list', help: 'Other archives searched read-only; separate paths with ;' },
    { key: 'publish.enabled', type: 'bool', help: 'Publish the archive when idle.' },
    { key: 'publish.idle_minutes', type: 'int', help: 'Minutes of quiet before publishing.' },
    { key: 'publish.max_hours', type: 'int', help: 'Longest time between publishes.' },
    { key: 'publish.keep_daily', type: 'int', help: 'Daily copies kept.' },
    { key: 'publish.keep_weekly', type: 'int', help: 'Weekly copies kept.' },
    { key: 'embed.model', type: 'string', help: 'Embedding model.' },
    { key: 'summarize.model', type: 'string', help: 'Summary model.' },
    { key: 'summarize.enabled', type: 'bool', help: 'Write summaries.' },
  ],
}
const DB_KEY = /(^|\.)db$/

// ---- the search lab: what a test query may carry ---------------------------------------------------------------------
const LAB_MODES = { 'session-index': ['auto', 'fts', 'vector', 'hybrid'], 'code-index': ['auto', 'fts', 'vector', 'hybrid'], 'specs-index': ['auto', 'exact', 'fts', 'vector', 'hybrid'] }
// filters: only these names, each passed as --name=VALUE so a value can never be read as a flag
const LAB_FILTERS = {
  'session-index': {
    project: { hint: 'part of a project name' },
    since: { re: /^(\d{1,4}[dh]|\d{4}-\d{2}-\d{2})$/, hint: 'use 7d, 24h or YYYY-MM-DD' },
    role: { re: /^(user|assistant|recap)$/, hint: 'user, assistant or recap' },
    kind: { re: /^(main|subagent|workflow|plan)$/, hint: 'main, subagent, workflow or plan' },
  },
  'code-index': {
    kind: { re: /^[A-Za-z0-9_ -]{1,40}$/, hint: 'a symbol kind such as function, class, file or text' },
    lang: { re: /^[A-Za-z0-9_+#.-]{1,40}$/, hint: 'a language name' },
    path: { hint: 'a path fragment, glob or re:REGEX' },
  },
  'specs-index': {},
}

// ---- small helpers -----------------------------------------------------------------------------------------------

// The search lab's scripts, in load order: vendored libraries, the host (search.js), its views (search-*.js), then the lab-*.js views.
// They are not part of the page: the page asks for them the first time the Search area opens (GET /api/lab.js), so Observe and
// Control load exactly what they loaded before the lab existed.
const ASSETS = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'assets')
export function labFiles() {
  const part = dir => { try { return fs.readdirSync(dir).filter(f => f.endsWith('.js')).sort() } catch { return [] } }
  return [...part(path.join(ASSETS, 'vendor')).map(f => `vendor/${f}`), 'search.js', ...part(ASSETS).filter(f => /^search-.*\.js$/.test(f)), ...part(ASSETS).filter(f => /^lab-.*\.js$/.test(f))]
}
const labBundle = () => ({ schema: 'index-status-lab/1', files: labFiles().map(name => ({ name, text: fs.readFileSync(path.join(ASSETS, name), 'utf8') })) })

class HttpError extends Error { constructor(status, message) { super(message); this.status = status } }
const bad = m => new HttpError(400, m)
const isObj = v => v !== null && typeof v === 'object' && !Array.isArray(v)
const isDir = p => { try { return fs.statSync(p).isDirectory() } catch { return false } }
const q = s => (/^[A-Za-z0-9_@%+=:,./-]+$/.test(s) ? s : `'${String(s).replace(/'/g, `'\\''`)}'`)
const stripAnsi = s => s.replace(/\x1b\[[0-9;?]*[A-Za-z]/g, '')

function runCmd(argv, cwd, timeoutMs) {
  return new Promise(resolve => {
    execFile(argv[0], argv.slice(1), { cwd, timeout: timeoutMs, maxBuffer: 16 << 20, windowsHide: true, env: { ...process.env, NO_COLOR: '1' } }, (err, stdout, stderr) => {
      resolve({ code: err ? (typeof err.code === 'number' ? err.code : -1) : 0, stdout: String(stdout || ''), stderr: String(stderr || ''), spawnError: err && typeof err.code === 'string' ? err.code : '' })
    })
  })
}

// True when PATH (relative to root, or absolute) resolves inside root, also through symlinks of what exists.
function insideRoot(root, p) {
  if (typeof p !== 'string' || !p || p.length > 1024 || p.includes('\0')) return null
  if (p.split(/[\\/]/).includes('..')) return null
  const realRoot = fs.realpathSync(root)
  const abs = path.resolve(root, p)
  const within = (base, target) => { const r = path.relative(base, target); return r !== '' && !r.startsWith('..') && !path.isAbsolute(r) }
  if (!within(root, abs) && !within(realRoot, abs)) return null
  let probe = abs
  while (!fs.existsSync(probe)) { const up = path.dirname(probe); if (up === probe) return null; probe = up }
  const realProbe = fs.realpathSync(probe)
  if (realProbe !== realRoot && !within(realRoot, realProbe)) return null
  const lex = within(root, abs) ? path.relative(root, abs) : path.relative(realRoot, abs)
  return `.${path.sep}${lex}`
}

function checkArgs(spec, input, ix) {
  if (input === undefined || input === null) input = {}
  if (!isObj(input)) throw bad('args must be an object')
  for (const k of Object.keys(input)) if (!spec.some(a => a.name === k)) throw bad(`unknown argument ${JSON.stringify(k)}`)
  const out = {}
  for (const a of spec) {
    const v = input[a.name]
    if (v === undefined || v === null || v === '') { if (a.required) throw bad(`${a.name} is required`); continue }
    if (a.type === 'int') {
      if (typeof v !== 'number' || !Number.isInteger(v) || v < a.min || v > a.max) throw bad(`${a.name} must be a whole number from ${a.min} to ${a.max}`)
    } else if (a.type === 'bool') {
      if (typeof v !== 'boolean') throw bad(`${a.name} must be true or false`)
    } else if (a.type === 'enum') {
      if (typeof v !== 'string' || !a.values.includes(v)) throw bad(`${a.name} must be one of ${a.values.join(', ')}`)
    } else if (a.type === 'path') {
      const rel = insideRoot(ix.path, v)
      if (!rel) throw bad(`${a.name} must be a path inside ${ix.path}`)
      out[a.name] = rel
      continue
    }
    out[a.name] = v
  }
  return out
}

const maskKey = (k, v) => (isSecretName(k) ? (v === '' || v == null || v === 'none' || v === false ? 'not set' : 'set') : undefined)
function mask(node, key = '') {
  if (Array.isArray(node)) return node.map(x => mask(x, key))
  if (isObj(node)) { const out = {}; for (const [k, v] of Object.entries(node)) out[k] = mask(v, k); return out }
  const m = maskKey(key, node)
  return m === undefined ? node : m
}
const getPath = (obj, dotted) => dotted.split('.').reduce((o, k) => (isObj(o) ? o[k] : undefined), obj)

// ---- the control plane -------------------------------------------------------------------------------------------

export function createControl({ getBundle, binFor, refresh, getPort, log = () => {} }) {
  const token = crypto.randomBytes(32).toString('hex')
  const tokenHash = crypto.createHash('sha256').update(token).digest()
  const jobs = [] // oldest first
  const children = new Map()
  let seq = 0
  const runId = crypto.randomBytes(2).toString('hex')

  const indexesNow = () => (getBundle()?.indexes || [])
  const keyOf = ix => `${ix.plugin}|${ix.path || ix.id}`

  function findIndex(plugin, id, p) {
    if (typeof plugin !== 'string' || typeof id !== 'string') throw bad('plugin and index are required')
    if (!ACTIONS[plugin]) throw bad(`unknown plugin ${JSON.stringify(plugin)}`)
    let hits = indexesNow().filter(i => i.plugin === plugin && i.id === id)
    if (typeof p === 'string' && p) hits = hits.filter(i => i.path === p)
    if (!hits.length) throw bad(`no index ${JSON.stringify(id)} of ${plugin} in the current read`)
    if (hits.length > 1) throw bad(`index ${JSON.stringify(id)} is ambiguous: send its path too`)
    const ix = hits[0]
    if (ix.kind !== 'sessions' && !(ix.path && isDir(ix.path))) throw bad(`the folder of ${id} does not exist: ${ix.path || ''}`)
    return ix
  }

  const logFile = id => path.join(os.tmpdir(), `index-status-job-${getPort()}-${runId}-${id}.log`)

  function lastLine(j) {
    try {
      const fd = fs.openSync(j.log, 'r')
      try {
        const size = fs.fstatSync(fd).size
        const len = Math.min(size, 4096)
        const buf = Buffer.alloc(len)
        fs.readSync(fd, buf, 0, len, size - len)
        const lines = stripAnsi(buf.toString('utf8')).split(/[\r\n]+/).map(s => s.trim()).filter(Boolean)
        return (lines[lines.length - 1] || '').slice(0, 200)
      } finally { fs.closeSync(fd) }
    } catch { return '' }
  }
  const pub = j => ({ id: j.id, plugin: j.plugin, index: j.index, path: j.path, action: j.action, argv: j.argv, pid: j.pid, started: j.started, finished: j.finished, exit: j.exit, signal: j.signal, state: j.state, log_size: (() => { try { return fs.statSync(j.log).size } catch { return 0 } })(), last: lastLine(j) })

  function trim() {
    while (jobs.length > KEEP_JOBS) {
      const i = jobs.findIndex(j => j.state !== 'running')
      if (i < 0) break
      const [old] = jobs.splice(i, 1)
      try { fs.unlinkSync(old.log) } catch { /* gone */ }
    }
  }

  function start(plugin, ix, actionId, rawArgs) {
    const def = ACTIONS[plugin]?.[actionId]
    if (!def) throw bad(`unknown action ${JSON.stringify(actionId)} for ${plugin}`)
    const k = keyOf(ix)
    if (jobs.some(j => j.state === 'running' && `${j.plugin}|${j.path || j.index}` === k)) throw new HttpError(409, `a job is already running on ${ix.id}`)
    const args = checkArgs(def.args, rawArgs, ix)
    const blocked = def.guard ? def.guard(args, ix) : ''
    if (blocked) throw new HttpError(409, blocked)
    const bin = binFor(plugin)
    if (!bin) throw new HttpError(409, `${plugin} is not available`)
    const built = def.build(args, ix)
    const cwd = built.cwd ?? ix.path
    const id = `j${++seq}`
    const file = logFile(id)
    const argvDisplay = [plugin, ...built.argv.map(q)].join(' ')
    const job = { id, plugin, index: ix.id, path: ix.path || '', action: actionId, argv: argvDisplay, pid: 0, started: new Date().toISOString(), finished: '', exit: null, signal: '', state: 'running', log: file, stopRequested: false }
    const fd = fs.openSync(file, 'w')
    let child
    try {
      child = spawn(bin[0], [...bin.slice(1), ...built.argv], { cwd: isDir(cwd) ? cwd : undefined, stdio: ['ignore', fd, fd], env: { ...process.env, NO_COLOR: '1' }, windowsHide: true })
    } finally { fs.closeSync(fd) }
    job.pid = child.pid || 0
    jobs.push(job)
    children.set(id, child)
    trim()
    let done = false
    const finish = (code, signal, note) => {
      if (done) return
      done = true
      children.delete(id)
      if (job.killTimer) clearTimeout(job.killTimer)
      job.finished = new Date().toISOString()
      job.exit = code
      job.signal = signal || ''
      job.state = job.stopRequested && (signal || code !== 0) ? 'stopped' : code === 0 ? 'ok' : 'failed'
      if (note) { try { fs.appendFileSync(file, note) } catch { /* ignore */ } }
      log(`job ${id} ${job.argv}: ${job.state} (exit ${code}${signal ? ', ' + signal : ''})`)
      refresh().catch(() => {})
    }
    child.on('error', e => finish(-1, '', `index-status: could not start: ${e.message}\n`))
    child.on('exit', (code, signal) => finish(code, signal))
    log(`job ${id} started: ${argvDisplay} (pid ${job.pid}, cwd ${cwd})`)
    refresh().catch(() => {})
    return job
  }

  function stop(id) {
    const job = jobs.find(j => j.id === id)
    if (!job) throw new HttpError(404, 'no such job')
    const child = children.get(id)
    if (job.state !== 'running' || !child) throw new HttpError(409, 'the job is not running')
    job.stopRequested = true
    child.kill('SIGTERM')
    if (job.plugin !== 'session-index' && !job.killTimer) {
      job.killTimer = setTimeout(() => { if (children.get(id) === child) { log(`job ${id} ignored SIGTERM for 10 s: SIGKILL`); child.kill('SIGKILL') } }, KILL_AFTER_MS)
      job.killTimer.unref?.()
    }
    return job
  }

  function readLog(job, from) {
    let fd
    try { fd = fs.openSync(job.log, 'r') } catch { return { text: '', from, next: from, size: 0 } }
    try {
      const size = fs.fstatSync(fd).size
      if (from > size) from = 0
      const len = Math.min(size - from, MAX_LOG_CHUNK)
      const buf = Buffer.alloc(len)
      fs.readSync(fd, buf, 0, len, from)
      let end = len
      // do not cut a multi-byte character in two: the rest comes with the next request
      if (from + len < size || job.state === 'running') {
        let i = len - 1, back = 0
        while (i >= 0 && back < 3 && (buf[i] & 0xc0) === 0x80) { i--; back++ }
        if (i >= 0 && buf[i] >= 0xc0) { const need = buf[i] >= 0xf0 ? 4 : buf[i] >= 0xe0 ? 3 : 2; if (len - i < need) end = i }
      }
      return { text: buf.subarray(0, end).toString('utf8'), from, next: from + end, size }
    } finally { fs.closeSync(fd) }
  }

  // ---- config ----------------------------------------------------------------------------------------------------
  const configArgv = (plugin, ix, rest) => (plugin === 'specs-index' ? ['config', '--root', ix.path, ...rest] : ['config', ...rest])
  const configCwd = (plugin, ix) => (plugin === 'code-index' && ix.path && isDir(ix.path) ? ix.path : plugin === 'session-index' ? sessionCwd() : undefined)

  async function readConfig(plugin, ix) {
    const bin = binFor(plugin)
    if (!bin) throw new HttpError(409, `${plugin} is not available`)
    const cwd = configCwd(plugin, ix)
    let obj = null, source = '', text = ''
    const a = await runCmd([...bin, ...configArgv(plugin, ix, ['--json'])], cwd, 30_000)
    if (a.code === 0) { try { const j = JSON.parse(a.stdout); if (isObj(j)) { obj = j; source = 'config --json' } } catch { /* fall back */ } }
    if (!obj) {
      const b = await runCmd([...bin, ...configArgv(plugin, ix, [])], cwd, 30_000)
      if (b.code !== 0) throw new HttpError(502, `${plugin} config failed: ${(b.stderr || b.stdout).trim().split('\n')[0] || `exit ${b.code}`}`)
      try { const j = JSON.parse(b.stdout); if (isObj(j)) { obj = j; source = 'config' } } catch { text = b.stdout.slice(0, 20000); source = 'config (text)' }
    }
    let effective = null, file = '', settable = []
    // Where each value comes from, as far as the indexer says so: `sources` (config/1), `_preset_values` (session-index),
    // `_from_preset` (code-index). Nothing is derived here: no field, no source.
    const sources = {}
    const label = v => { const m = /\(([^)]*)\)\s*$/.exec(String(v)); return m ? m[1] : 'preset' }
    const presetValues = {}
    if (obj && isObj(obj.sources)) for (const [k, v] of Object.entries(obj.sources)) if (typeof v === 'string') sources[k] = v
    for (const pv of [obj?._preset_values, obj?._from_preset]) {
      if (Array.isArray(pv)) for (const k of pv) { if (typeof k === 'string') { sources[k] ||= 'preset'; presetValues[k] = 'preset' } }
      else if (isObj(pv)) for (const [k, v] of Object.entries(pv)) { sources[k] ||= label(v); presetValues[k] = String(v) }
    }
    const preset = obj ? String(obj._preset ?? obj.preset ?? '') : ''
    if (obj && typeof obj.schema === 'string' && obj.schema.startsWith('config/') && isObj(obj.effective)) {
      effective = obj.effective; file = String(obj.file || '')
      settable = (Array.isArray(obj.settable) ? obj.settable : []).filter(s => isObj(s) && typeof s.key === 'string')
        .map(s => ({ key: s.key, type: ['string', 'bool', 'int', 'enum', 'list'].includes(s.type) ? s.type : 'string', enum: Array.isArray(s.enum) ? s.enum.map(String) : undefined, value: s.value ?? null, default: s.default ?? null, help: String(s.help || '') }))
    } else if (obj) {
      effective = obj
      file = String(obj._source || (isObj(obj._sources) ? Object.values(obj._sources)[0] || '' : ''))
      settable = (SETTABLE_BUILTIN[plugin] || []).map(s => ({ ...s, value: getPath(obj, s.key) ?? null, default: null }))
    }
    const refusedKeys = []
    settable = settable.filter(s => {
      if (DB_KEY.test(s.key)) { refusedKeys.push({ key: s.key, why: 'a database path is changed in a terminal' }); return false }
      if (isSecretName(s.key)) return false
      return true
    })
    if (plugin === 'session-index' && !refusedKeys.some(r => r.key === 'paths.db')) refusedKeys.push({ key: 'paths.db', why: 'a database path is changed in a terminal' })
        return { schema: 'index-status-config/1', plugin, index: ix.id, path: ix.path || '', file, source, supported: settable.length > 0, effective: effective ? mask(effective) : null, text, preset, sources, preset_values: presetValues, settable, refused_keys: refusedKeys }
  }

  function configValue(def, v) {
    const bool = x => { if (typeof x === 'boolean') return String(x); if (x === 'true' || x === 'false') return x; throw bad(`${def.key} must be true or false`) }
    const noCtl = s => { if (typeof s !== 'string' || s.length > 1024 || /[\0\r\n]/.test(s)) throw bad(`${def.key}: the value must be one line of text`); return s }
    if (v === null || v === '') return ''
    switch (def.type) {
      case 'bool': return bool(v)
      case 'int': { const s = String(v); if (!/^\d{1,9}$/.test(s)) throw bad(`${def.key} must be a whole number of 0 or more`); return s }
      case 'enum': { const s = String(v); if (!(def.enum || []).includes(s)) throw bad(`${def.key} must be one of ${(def.enum || []).join(', ')}`); return s }
      case 'list': { const list = Array.isArray(v) ? v : String(v).split(';'); return list.map(x => noCtl(String(x)).trim()).filter(Boolean).join(';') }
      default: return noCtl(typeof v === 'string' ? v : typeof v === 'number' ? String(v) : (() => { throw bad(`${def.key} must be text`) })())
    }
  }

  // ---- search lab: /api/search, /api/vectors, /api/search/capabilities ----------------------------------------------
  const labCaps = new Map() // binary argv joined -> { explain, vectors, at }
  async function capsOf(plugin) {
    const bin = binFor(plugin)
    if (!bin) return { explain: false, vectors: false, available: false }
    const k = bin.join('\0')
    const hit = labCaps.get(k)
    if (hit) return hit
    const [s, v] = await Promise.all([runCmd([...bin, 'search', '--help'], undefined, 15_000), runCmd([...bin, 'vectors', '--help'], undefined, 15_000)])
    const sText = s.stdout + s.stderr, vText = v.stdout + v.stderr
    const caps = { available: true, explain: /(^|\s)-{1,2}explain\b/m.test(sText), vectors: /Usage of vectors/i.test(vText) && /-limit\b/.test(vText) }
    // a binary that could not even start is not cached: the next call tries again
    if (!s.spawnError) labCaps.set(k, caps)
    return caps
  }
  const dbStamp = ix => {
    let best = 0
    const look = p => { try { const st = fs.statSync(p); if (st.isFile()) best = Math.max(best, st.mtimeMs) } catch { /* none */ } }
    const root = ix.path || ''
    try {
      if (root && fs.statSync(root).isFile()) { look(root); look(root + '-wal') } else if (root) {
        for (const d of [root, path.join(root, '.index')]) { let names = []; try { names = fs.readdirSync(d) } catch { /* none */ } for (const n of names) if (/\.(db|sqlite3?)(-wal)?$/.test(n)) look(path.join(d, n)) }
      }
    } catch { /* none */ }
    return best
  }
  const labCwd = (plugin, ix) => (plugin === 'session-index' ? sessionCwd() : ix.path && isDir(ix.path) ? ix.path : undefined)
  const labRoot = (plugin, ix) => (plugin === 'specs-index' ? ['--root', ix.path] : [])
  const labEnv = { SESSION_INDEX_METRICS: 'off', CODE_INDEX_METRICS: 'off', SPECS_INDEX_METRICS: 'off' }
  const runLab = (argv, cwd, timeoutMs, signal) => new Promise(resolve => {
    execFile(argv[0], argv.slice(1), { cwd, timeout: timeoutMs, signal, maxBuffer: 256 << 20, windowsHide: true, env: { ...process.env, NO_COLOR: '1', ...labEnv } }, (err, stdout, stderr) => {
      resolve({ code: err ? (typeof err.code === 'number' ? err.code : -1) : 0, killed: !!(err && err.killed), aborted: !!(err && err.name === 'AbortError'), stdout: String(stdout || ''), stderr: String(stderr || ''), spawnError: err && typeof err.code === 'string' ? err.code : '' })
    })
  })
  const stderrTail = s => stripAnsi(s).trim().split('\n').slice(-6).join('\n').slice(-1200)

  function labFilters(plugin, raw) {
    if (raw === undefined || raw === null) return []
    if (!isObj(raw)) throw bad('filters must be an object')
    const allowed = LAB_FILTERS[plugin] || {}
    const out = []
    for (const [k, v] of Object.entries(raw)) {
      const rule = allowed[k]
      if (!rule) throw bad(`filter ${JSON.stringify(k)} is not available for ${plugin}`)
      if (v === '' || v === null || v === undefined) continue
      if (typeof v !== 'string' || v.length > 200 || /[\0\r\n]/.test(v)) throw bad(`filter ${k} must be one line of text of at most 200 characters`)
      if (rule.re && !rule.re.test(v)) throw bad(`filter ${k}: ${rule.hint}`)
      out.push(`--${k}=${v}`)
    }
    return out
  }
  async function doSearch(b, signal) {
    const ix = findIndex(b.plugin, b.index, b.path)
    const plugin = ix.plugin
    if (typeof b.query !== 'string') throw bad('query is required')
    const query = b.query.replace(/\0/g, '').trim()
    if (!query) throw bad('query is empty')
    if (query.length > 500) throw bad('query is longer than 500 characters')
    const mode = b.mode === undefined || b.mode === '' ? 'auto' : b.mode
    if (typeof mode !== 'string' || !LAB_MODES[plugin].includes(mode)) throw bad(`mode must be one of ${LAB_MODES[plugin].join(', ')}`)
    const k = b.k === undefined ? 10 : b.k
    if (typeof k !== 'number' || !Number.isInteger(k) || k < 1 || k > 50) throw bad('k must be a whole number from 1 to 50')
    if (b.terms !== undefined && typeof b.terms !== 'boolean') throw bad('terms must be true or false')
    const filters = labFilters(plugin, b.filters)
    const bin = binFor(plugin)
    if (!bin) throw new HttpError(409, `${plugin} is not available`)
    const caps = await capsOf(plugin)
    if (!caps.explain) return { ok: false, error: 'binary has no --explain', stderr_tail: '' }
    const flags = ['--json', '--explain', ...(b.terms ? ['--explain-terms'] : []), '--mode', mode, '--k', String(k), ...filters]
    const rest = [...labRoot(plugin, ix), ...flags, '--', query]
    const t0 = process.hrtime.bigint()
    const r = await runLab([...bin, 'search', ...rest], labCwd(plugin, ix), 60_000, signal)
    const ms = Number(process.hrtime.bigint() - t0) / 1e6
    const display = `${plugin} search ${[...labRoot(plugin, ix), ...flags].map(q).join(' ')} -- ${q(query)}`
    // The query text is not logged: only the plugin, the index and the outcome.
    log(`search on ${plugin} ${ix.id}: ${mode} k=${k} -> exit ${r.code} in ${Math.round(ms)} ms`)
    if (r.aborted) return { ok: false, error: 'cancelled', stderr_tail: '' }   // the page went away or pressed Esc: the indexer was stopped
    if (r.code !== 0) {
      const err = stderrTail(r.stderr)
      if (/flag provided but not defined: -{1,2}explain/.test(r.stderr)) { labCaps.delete(bin.join('\0')); return { ok: false, error: 'binary has no --explain', stderr_tail: err } }
      return { ok: false, error: r.killed ? 'the search did not finish within 60 s' : (err.split('\n').pop() || `exit ${r.code}`), stderr_tail: err }
    }
    let result
    try { result = JSON.parse(r.stdout) } catch { return { ok: false, error: 'the indexer did not print JSON', stderr_tail: stderrTail(r.stderr) } }
    if (!isObj(result)) return { ok: false, error: 'the indexer printed something other than an object', stderr_tail: '' }
    return { ok: true, ms_wall: Math.round(ms * 10) / 10, result, argv_display: display }
  }

  const vecCache = new Map() // key -> JSON text
  const vecFlight = new Map() // index key -> promise
  async function doVectors(url) {
    const ix = findIndex(url.searchParams.get('plugin'), url.searchParams.get('index'), url.searchParams.get('path') || '')
    const plugin = ix.plugin
    const intParam = (name, def, lo, hi) => { const s = url.searchParams.get(name); if (s === null || s === '') return def; if (!/^\d{1,7}$/.test(s) || +s < lo || +s > hi) throw bad(`${name} must be a whole number from ${lo} to ${hi}`); return +s }
    const limit = intParam('limit', 20000, 1, 200000)
    const dims = intParam('dims', 2, 1, 32)
    const bin = binFor(plugin)
    if (!bin) throw new HttpError(409, `${plugin} is not available`)
    const caps = await capsOf(plugin)
    if (!caps.vectors) return { status: 200, text: JSON.stringify({ ok: false, error: 'binary has no vectors command' }) }
    const ck = [bin.join('\0'), keyOf(ix), limit, dims, dbStamp(ix)].join('|')
    if (vecCache.has(ck)) { const v = vecCache.get(ck); vecCache.delete(ck); vecCache.set(ck, v); return { status: 200, text: v } }
    const fk = keyOf(ix)
    if (vecFlight.has(fk)) throw new HttpError(409, `vectors of ${ix.id} are already being computed`)
    const p = (async () => {
      const t0 = Date.now()
      const r = await runLab([...bin, 'vectors', ...labRoot(plugin, ix), '--json', '--limit', String(limit), '--dims', String(dims)], labCwd(plugin, ix), 120_000)
      log(`vectors on ${plugin} ${ix.id}: limit=${limit} dims=${dims} -> exit ${r.code} in ${Date.now() - t0} ms`)
      if (r.code !== 0) return JSON.stringify({ ok: false, error: r.killed ? 'the projection did not finish within 120 s' : (stderrTail(r.stderr).split('\n').pop() || `exit ${r.code}`), stderr_tail: stderrTail(r.stderr) })
      try { JSON.parse(r.stdout) } catch { return JSON.stringify({ ok: false, error: 'the indexer did not print JSON' }) }
      vecCache.set(ck, r.stdout)
      while (vecCache.size > 4) vecCache.delete(vecCache.keys().next().value)
      return r.stdout
    })()
    vecFlight.set(fk, p)
    try { return { status: 200, text: await p } } finally { vecFlight.delete(fk) }
  }

  async function doCapabilities() {
    const list = []
    for (const ix of indexesNow().filter(i => ACTIONS[i.plugin])) {
      const caps = await capsOf(ix.plugin)
      list.push({ plugin: ix.plugin, index: ix.id, path: ix.path || '', kind: ix.kind, key: keyOf(ix), available: caps.available !== false, explain: !!caps.explain, vectors: !!caps.vectors, modes: LAB_MODES[ix.plugin], filters: Object.entries(LAB_FILTERS[ix.plugin] || {}).map(([name, r]) => ({ name, hint: r.hint })) })
    }
    return { schema: 'index-status-search-capabilities/1', indexes: list }
  }

  // ---- HTTP ------------------------------------------------------------------------------------------------------
  const json = (res, code, body) => {
    res.writeHead(code, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', 'referrer-policy': 'no-referrer' })
    res.end(JSON.stringify(body))
  }
  const tokenOk = given => {
    if (typeof given !== 'string') return false
    return crypto.timingSafeEqual(crypto.createHash('sha256').update(given).digest(), tokenHash)
  }
  const readBody = req => new Promise((resolve, reject) => {
    let n = 0, over = false
    const chunks = []
    req.on('data', c => { n += c.length; if (n > MAX_BODY) over = true; else chunks.push(c) })
    req.on('end', () => (over ? reject(new HttpError(413, 'body larger than 64 KiB')) : resolve(Buffer.concat(chunks).toString('utf8'))))
    req.on('error', reject)
  })
  async function jsonBody(req) {
    const ct = String(req.headers['content-type'] || '').split(';')[0].trim().toLowerCase()
    if (ct !== 'application/json') { req.resume(); throw new HttpError(415, 'content-type must be application/json') }
    const raw = await readBody(req)
    let v
    try { v = JSON.parse(raw) } catch { throw bad('the body is not valid JSON') }
    if (!isObj(v)) throw bad('the body must be a JSON object')
    return v
  }

  function catalogue() {
    const idx = indexesNow().filter(i => ACTIONS[i.plugin]).map(ix => {
      const root = ix.path || ''
      const quote = s => q(s)
      const refused = (REFUSED[ix.plugin] || []).map(r => ({
        id: r.id, why: r.why,
        command: ix.plugin === 'code-index' ? `cd ${quote(root)} && ${r.command}` : ix.plugin === 'specs-index' ? r.command.replace(/^specs-index (\S+)/, (_m, c) => `specs-index ${c} --root ${quote(root)}`) : r.command,
      }))
      return {
        plugin: ix.plugin, index: ix.id, path: root, kind: ix.kind, key: keyOf(ix), available: !!binFor(ix.plugin),
        actions: Object.entries(ACTIONS[ix.plugin]).map(([id, d]) => ({ id, label: d.label, help: d.help, args: d.args.map(a => ({ ...a })) })),
        refused,
      }
    })
    return { schema: 'index-status-control/1', indexes: idx }
  }

  async function handle(req, res, url) {
    try {
      const port = getPort()
      const origin = req.headers.origin
      if (origin !== undefined && origin !== `http://127.0.0.1:${port}` && origin !== `http://localhost:${port}`) throw new HttpError(403, 'foreign Origin')
      if (!tokenOk(req.headers['x-index-status-token'])) throw new HttpError(403, 'missing or wrong token')
      const p = url.pathname
      const method = req.method
      const only = m => { if (method !== m) throw new HttpError(405, `${m} only`) }
      if (p === '/api/actions') { only('GET'); return json(res, 200, catalogue()) }
      if (p === '/api/lab.js') { only('GET'); return json(res, 200, labBundle()) }
      if (p === '/api/search/capabilities') { only('GET'); return json(res, 200, await doCapabilities()) }
      if (p === '/api/search') {
        only('POST')
        // a page that cancels (Esc) or closes drops the connection: stop the indexer instead of letting it run to its timeout
        const ac = new AbortController()
        res.on('close', () => { if (!res.writableEnded) ac.abort() })
        return json(res, 200, await doSearch(await jsonBody(req), ac.signal))
      }
      if (p === '/api/vectors') {
        only('GET')
        const v = await doVectors(url)
        res.writeHead(v.status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', 'referrer-policy': 'no-referrer' })
        return res.end(v.text)
      }
      if (p === '/api/jobs') { only('GET'); return json(res, 200, { jobs: jobs.map(pub), now: new Date().toISOString() }) }
      const lm = p.match(/^\/api\/jobs\/([A-Za-z0-9]+)\/log$/)
      if (lm) {
        only('GET')
        const job = jobs.find(j => j.id === lm[1])
        if (!job) throw new HttpError(404, 'no such job')
        const from = Number(url.searchParams.get('from') || 0)
        if (!Number.isInteger(from) || from < 0) throw bad('from must be a byte offset')
        return json(res, 200, { id: job.id, state: job.state, ...readLog(job, from) })
      }
      if (p === '/api/run') {
        only('POST')
        const b = await jsonBody(req)
        const ix = findIndex(b.plugin, b.index, b.path)
        if (typeof b.action !== 'string') throw bad('action is required')
        const job = start(b.plugin, ix, b.action, b.args)
        return json(res, 200, { job: pub(job) })
      }
      if (p === '/api/stop') {
        only('POST')
        const b = await jsonBody(req)
        if (typeof b.job !== 'string') throw bad('job is required')
        return json(res, 200, { job: pub(stop(b.job)) })
      }
      if (p === '/api/config') {
        if (method === 'GET') {
          const ix = findIndex(url.searchParams.get('plugin'), url.searchParams.get('index'), url.searchParams.get('path') || '')
          return json(res, 200, await readConfig(ix.plugin, ix))
        }
        only('POST')
        const b = await jsonBody(req)
        const ix = findIndex(b.plugin, b.index, b.path)
        if (!isObj(b.set) || !Object.keys(b.set).length) throw bad('set must be an object with at least one key')
        if (Object.keys(b.set).length > 20) throw bad('at most 20 keys at once')
        const cfg = await readConfig(ix.plugin, ix)
        if (!cfg.supported) return json(res, 200, { supported: false, ok: false, error: `${ix.plugin} does not report settable keys: edit ${cfg.file || 'its config file'}` })
        const pairs = []
        for (const [k, v] of Object.entries(b.set)) {
          if (DB_KEY.test(k)) throw bad(`${k} cannot be changed from the dashboard`)
          const def = cfg.settable.find(s => s.key === k)
          if (!def) throw bad(`${k} is not a settable key`)
          pairs.push(`${k}=${configValue(def, v)}`)
        }
        const bin = binFor(ix.plugin)
        const argv = [...bin, ...configArgv(ix.plugin, ix, ['set', ...pairs])]
        const r = await runCmd(argv, configCwd(ix.plugin, ix), 30_000)
        log(`config set on ${ix.plugin} ${ix.id}: ${pairs.map(s => s.split('=')[0]).join(', ')} -> exit ${r.code}`)
        refresh().catch(() => {})
        return json(res, r.code === 0 ? 200 : 422, { supported: true, ok: r.code === 0, exit: r.code, argv: `${ix.plugin} ${configArgv(ix.plugin, ix, ['set', ...pairs]).map(q).join(' ')}`, stdout: r.stdout.slice(0, 8000), stderr: r.stderr.slice(0, 8000) })
      }
      throw new HttpError(404, 'no such route')
    } catch (e) {
      if (e instanceof HttpError) return json(res, e.status, { error: e.message })
      log(`ERROR ${req.method} ${req.url}: ${e && e.stack || e}`)
      return json(res, 500, { error: String(e && e.message || e) })
    }
  }

  // The jobs of this server and the `running` arrays of status --json, as one list.
  function busy() {
    const out = []
    for (const ix of indexesNow()) for (const r of ix.running || []) out.push({ plugin: ix.plugin, index: ix.id, path: ix.path || '', job: r.job || '', since: r.since || '', source: 'status' })
    for (const j of jobs) if (j.state === 'running') out.push({ plugin: j.plugin, index: j.index, path: j.path, job: j.action, since: j.started, source: 'dashboard', id: j.id })
    return out
  }

  function shutdown() {
    for (const [, c] of children) { try { c.kill('SIGTERM') } catch { /* gone */ } }
    for (const j of jobs) { try { fs.unlinkSync(j.log) } catch { /* gone */ } }
  }

  return { token, handle, busy, shutdown, jobs: () => jobs.map(pub) }
}
