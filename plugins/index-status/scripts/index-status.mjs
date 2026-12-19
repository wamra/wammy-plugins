#!/usr/bin/env node
// index-status: one summary of every installed index plugin (session-index, code-index, specs-index).
//
// It only runs each plugin's read-only `status --json` command and reads what comes back (schema
// index-status/1). It never opens a database, never indexes, and never calls a model.
//
//   index-status.mjs                      console summary (exit 1 when an index is in the "fail" state)
//   index-status.mjs --json               the collected data as JSON
//   index-status.mjs --html [--open]      write the dashboard page (self-contained, no network) and print its path
//
// Dependency-free: Node 18 or newer.
import { execFile } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const PLUGINS = ['session-index', 'code-index', 'specs-index']
const SCHEMA = 'index-status/1'
const SEV = { high: 0, medium: 1, low: 2 }

const HELP = `index-status: status of every installed index plugin on one page

Usage: index-status.mjs [options]
  (no option)       console summary; exit 1 when an index is failing
  --json            print the collected data as JSON
  --html            write the dashboard page and print its path (the bare words html and json work too)
  --open            with --html: open the page in the default browser
  --out FILE        with --html: where to write it (default: a file in the temp folder)
  --root DIR        a repository whose code-index and specs-index to include (repeatable; default: the current folder)
  --scan DIR        include every folder directly under DIR that has an index (repeatable; also INDEX_STATUS_SCAN, ':'-separated)
  --only NAMES      comma list of plugins to query, from: ${PLUGINS.join(', ')}
  --bin NAME=PATH   run this executable instead of the plugin's own (repeatable; for testing a build)
  --timeout SEC     per command (default 60)
  --all             console: list every attention item, not the first ten
`

function parseArgs(argv) {
  const a = { roots: [], scans: [], bins: {}, only: null, timeout: 60, mode: 'text', open: false, out: '', all: false }
  const need = (i, f) => { if (i + 1 >= argv.length) fail(`${f} needs a value`); return argv[i + 1] }
  for (let i = 0; i < argv.length; i++) {
    const f = argv[i]
    if (f === '--help' || f === '-h') { process.stdout.write(HELP); process.exit(0) }
    else if (f === '--json' || f === 'json') a.mode = 'json'
    else if (f === '--html' || f === 'html') a.mode = 'html'
    else if (f === '--open') a.open = true
    else if (f === '--all') a.all = true
    else if (f === '--out') a.out = need(i++, f)
    else if (f === '--root') a.roots.push(need(i++, f))
    else if (f === '--scan') a.scans.push(need(i++, f))
    else if (f === '--timeout') a.timeout = Number(need(i++, f)) || 60
    else if (f === '--only') {
      a.only = need(i++, f).split(',').map(s => s.trim()).filter(Boolean)
      for (const n of a.only) if (!PLUGINS.includes(n)) fail(`--only: unknown plugin ${n}`)
    } else if (f === '--bin') {
      const [n, ...p] = need(i++, f).split('=')
      if (!PLUGINS.includes(n) || !p.length) fail(`--bin wants NAME=PATH with NAME one of ${PLUGINS.join(', ')}`)
      a.bins[n] = p.join('=')
    } else fail(`unknown option ${f}\n\n${HELP}`)
  }
  if (process.env.INDEX_STATUS_SCAN) a.scans.push(...process.env.INDEX_STATUS_SCAN.split(path.delimiter).filter(Boolean))
  if (a.open && a.mode !== 'html') fail('--open goes with --html')
  return a
}

function fail(msg) { process.stderr.write(`index-status: ${msg}\n`); process.exit(2) }

// ---- finding and running the plugins' binaries ------------------------------------------------------------------

const exists = p => { try { return fs.statSync(p).isFile() } catch { return false } }
const isDir = p => { try { return fs.statSync(p).isDirectory() } catch { return false } }

function cmpVersion(a, b) {
  const pa = a.split(/[.+-]/).map(s => (/^\d+$/.test(s) ? Number(s) : -1))
  const pb = b.split(/[.+-]/).map(s => (/^\d+$/.test(s) ? Number(s) : -1))
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const d = (pa[i] ?? -1) - (pb[i] ?? -1)
    if (d) return d
  }
  return 0
}

// The newest cached copy of a plugin: <plugins>/cache/<marketplace>/<name>/<version>/bin/<name>.
function pluginLauncher(name) {
  const caches = new Set()
  const root = process.env.CLAUDE_PLUGIN_ROOT
  if (root) caches.add(path.resolve(root, '..', '..', '..')) // <cache>/<marketplace>/<this plugin>/<version> -> <cache>
  caches.add(path.join(process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude'), 'plugins', 'cache'))
  let best = null
  for (const cache of caches) {
    let markets = []
    try { markets = fs.readdirSync(cache) } catch { continue }
    for (const m of markets) {
      const dir = path.join(cache, m, name)
      let versions = []
      try { versions = fs.readdirSync(dir) } catch { continue }
      for (const v of versions) {
        const launcher = path.join(dir, v, 'bin', name)
        if (!exists(launcher)) continue
        if (!best || cmpVersion(v, best.dirVersion) > 0) best = { launcher, dirVersion: v }
      }
    }
  }
  return best
}

function run(argv, cwd, timeoutSec) {
  return new Promise(resolve => {
    execFile(argv[0], argv.slice(1), { cwd, timeout: timeoutSec * 1000, maxBuffer: 64 << 20, windowsHide: true }, (err, stdout, stderr) => {
      resolve({ code: err ? (typeof err.code === 'number' ? err.code : -1) : 0, stdout: String(stdout || ''), stderr: String(stderr || ''), spawnError: err && typeof err.code === 'string' ? err.code : '' })
    })
  })
}

// Candidates in order: the --bin override, then the plugin's own launcher, then the binary on PATH.
function candidates(name, args) {
  if (args.bins[name]) return [{ label: 'override', argv: [args.bins[name]] }]
  const out = []
  const l = pluginLauncher(name)
  if (l) out.push({ label: 'plugin', argv: ['sh', l.launcher], dirVersion: l.dirVersion })
  out.push({ label: 'PATH', argv: [name] })
  return out
}

const versionOf = async (c, cwd, t) => {
  const r = await run([...c.argv, 'version'], cwd, Math.min(t, 15))
  if (r.code !== 0 && !r.stdout.trim()) return ''
  const m = r.stdout.trim().split(/\s+/)
  return m[m.length - 1] || ''
}

function parseEnvelope(stdout) {
  try {
    const j = JSON.parse(stdout)
    if (j && typeof j.schema === 'string' && j.schema.startsWith('index-status/') && Array.isArray(j.indexes)) return j
  } catch { /* not JSON */ }
  return null
}

// Runs `status --json` with the first candidate that answers in the envelope form. Returns the plugin record.
async function queryPlugin(name, cwds, args, detail) {
  const cands = candidates(name, args)
  const rec = { name, state: 'missing', version: '', path_version: '', launcher: '', message: '', envelopes: [] }
  let answered = null
  let sawBinary = false
  for (const c of cands) {
    const cwd = cwds[0]
    const v = await versionOf(c, cwd, args.timeout)
    if (!v) continue // cannot run at all
    sawBinary = true
    // specs-index has no --detail form: its status is already complete.
    const argv = [...c.argv, 'status', '--json', ...(detail && name !== 'specs-index' ? ['--detail'] : [])]
    const all = []
    let anyEnvelope = false
    let lastErr = ''
    for (const dir of cwds) {
      const r = await run(argv, dir, args.timeout)
      const env = r.code === 0 ? parseEnvelope(r.stdout) : null
      if (env) { anyEnvelope = true; all.push(env); continue }
      lastErr = (r.stderr || r.stdout).trim().split('\n')[0] || `exit ${r.code}`
      if (!/no index/i.test(lastErr) && !/^Usage|unknown command|flag provided but not defined/i.test(lastErr) && r.code !== 0) rec.message = lastErr
    }
    if (anyEnvelope) { answered = { c, v, all }; break }
    rec.version = v
    rec.launcher = c.label
    rec.state = 'old'
    rec.message = rec.message || `this build has no status command (${lastErr || 'no answer'})`
  }
  if (answered) {
    rec.state = 'ok'
    rec.version = answered.v
    rec.launcher = answered.c.label
    rec.envelopes = answered.all
    rec.message = ''
    if (answered.c.label === 'plugin') {
      const p = await versionOf({ argv: [name] }, cwds[0], args.timeout)
      rec.path_version = p
    }
  } else if (!sawBinary) {
    rec.state = 'missing'
    rec.message = 'not installed'
  } else if (rec.state === 'old' && rec.message.startsWith('this build')) {
    // keep
  } else if (rec.state !== 'old') {
    rec.state = 'error'
  }
  return rec
}

function findRoots(args) {
  const roots = new Set()
  const add = d => { const r = path.resolve(d); if (isDir(path.join(r, '.index'))) roots.add(r) }
  if (args.roots.length) args.roots.forEach(add)
  else add(process.cwd())
  for (const s of args.scans) {
    const base = path.resolve(s)
    add(base)
    let kids = []
    try { kids = fs.readdirSync(base, { withFileTypes: true }) } catch { /* skip */ }
    for (const k of kids) if (k.isDirectory() && !k.name.startsWith('.')) add(path.join(base, k.name))
  }
  return [...roots].sort()
}

export async function collect(args) {
  const want = n => !args.only || args.only.includes(n)
  const roots = findRoots(args)
  const plugins = []
  const jobs = []
  if (want('session-index')) jobs.push(queryPlugin('session-index', [process.cwd()], args, args.mode === 'html'))
  if (want('code-index')) jobs.push(roots.length ? queryPlugin('code-index', roots, args, args.mode === 'html') : Promise.resolve(emptyPlugin('code-index', args)))
  if (want('specs-index')) jobs.push(roots.length ? queryPlugin('specs-index', roots, args, args.mode === 'html') : Promise.resolve(emptyPlugin('specs-index', args)))
  for (const r of await Promise.all(jobs)) plugins.push(r)

  // Code-index maps for the dashboard's subsystem tab.
  if (args.mode === 'html') {
    const code = plugins.find(p => p.name === 'code-index' && p.state === 'ok')
    if (code) {
      const cand = candidates('code-index', args).find(c => c.label === code.launcher) || candidates('code-index', args)[0]
      await Promise.all(code.envelopes.flatMap(e => e.indexes).map(async ix => {
        const r = await run([...cand.argv, 'map', '--json', '--limit', '24'], ix.path, args.timeout)
        try { ix.map = JSON.parse(r.stdout) } catch { /* no map for this repository */ }
      }))
    }
  }

  const indexes = []
  const seen = new Set()
  for (const p of plugins) for (const e of p.envelopes) for (const ix of e.indexes) {
    const key = `${p.name}|${ix.path || ix.id}`
    if (seen.has(key)) continue // overlapping roots must not count an index twice
    seen.add(key)
    indexes.push({ plugin: p.name, ...ix })
  }
  return { schema: 'index-status-bundle/1', taken: new Date().toISOString(), host: os.hostname().replace(/\.local$/, ''), plugins, indexes, attention: attention(plugins, indexes) }
}

// With no index in the current folder the code and specs plugins have nothing to report, which is not an error:
// say so only when a binary exists, by marking them "idle".
function emptyPlugin(name, args) {
  const have = args.bins[name] || pluginLauncher(name)
  return { name, state: have ? 'idle' : 'missing', version: '', path_version: '', launcher: '', message: have ? 'no index in the current folder' : 'not installed', envelopes: [] }
}

function attention(plugins, indexes) {
  const items = []
  for (const ix of indexes) for (const a of ix.attention || []) items.push({ severity: a.severity, text: a.text, command: a.command || '', plugin: ix.plugin, index: ix.id })
  // The same finding in several indexes (for example embeddings off in every repository) is one item that names them.
  const groups = new Map()
  for (const it of items) {
    const key = `${it.severity}|${it.plugin}|${it.command}|${it.text.replace(/\d[\d,.]*/g, '#')}`
    const g = groups.get(key)
    if (g) g.also.push(it.index)
    else groups.set(key, { ...it, also: [] })
  }
  const out = []
  for (const g of groups.values()) {
    const { also, ...it } = g
    if (also.length) { const all = [it.index, ...also]; it.also = also; it.text = `${it.text} Same in ${all.length} indexes: ${all.slice(0, 4).join(', ')}${all.length > 4 ? ` and ${all.length - 4} more` : ''}.` }
    out.push(it)
  }
  for (const p of plugins) {
    if (p.state === 'old') out.push({ severity: 'medium', text: `${p.name} ${p.version || ''} has no status command; update the plugin to see it here.`.replace('  ', ' '), command: `claude plugin update ${p.name}@wammy-plugins`, plugin: p.name, index: '' })
    if (p.state === 'error') out.push({ severity: 'medium', text: `${p.name} status failed: ${p.message}`, command: '', plugin: p.name, index: '' })
    if (p.state === 'ok' && p.path_version && p.version && p.path_version !== p.version) out.push({ severity: 'medium', text: `${p.name} on your PATH is ${p.path_version}; the plugin runs ${p.version}. Typed commands use the PATH one.`, command: '', plugin: p.name, index: '' })
  }
  return out.sort((a, b) => (SEV[a.severity] ?? 3) - (SEV[b.severity] ?? 3))
}

// ---- console summary --------------------------------------------------------------------------------------------

const fmt = n => (n == null ? '–' : Number(n).toLocaleString('en-US'))
const pct = (a, b) => (b ? (a / b) * 100 : 0)
const p1 = x => (x >= 99.95 || x === 0 ? x.toFixed(0) : x.toFixed(1))
const bar = (f, w = 20) => { const d = Math.max(0, Math.min(w, Math.round(f * w))); return '█'.repeat(d) + '░'.repeat(w - d) }
const MARK = { ok: '●', warn: '▲', fail: '✕', empty: '○' }
const ago = iso => {
  const t = Date.parse(iso)
  if (!t) return ''
  const h = (Date.now() - t) / 36e5
  return h < 1 ? `${Math.max(1, Math.round(h * 60))} min ago` : h < 48 ? `${Math.round(h)} h ago` : `${Math.round(h / 24)} days ago`
}
const gib = b => (b >= 1024 ** 3 ? `${(b / 1024 ** 3).toFixed(2)} GiB` : `${(b / 1024 ** 2).toFixed(0)} MiB`)
const stage = (ix, id) => (ix.stages || []).find(s => s.id === id)
const pad = (s, n) => String(s).padEnd(n)
const lp = (s, n) => String(s).padStart(n)
const stageLine = (s, w) => `${pad(s.label, w)} ${bar(s.total ? s.done / s.total : 0)} ${lp(p1(pct(s.done, s.total)), 5)}%  ${fmt(s.done)} of ${fmt(s.total)}${s.pending ? `, ${fmt(s.pending)} waiting` : ''}${s.failed ? `, ${fmt(s.failed)} failed` : ''}`

export function renderText(b, opts = {}) {
  const L = []
  const when = new Date(b.taken)
  L.push(`INDEX STATUS  ${b.host} · ${when.toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}`, '')
  const group = k => b.indexes.filter(i => i.kind === k)
  for (const ix of group('sessions')) {
    L.push(`${MARK[ix.state] || '?'} sessions  ${ix.id}${ix.size_bytes ? ` · ${gib(ix.size_bytes)}` : ''}${ix.last_run?.finished ? ` · last ingest ${ago(ix.last_run.finished)}` : ''}`)
    const w = Math.max(...(ix.stages || []).map(s => s.label.length), 8)
    for (const s of ix.stages || []) L.push(`    ${stageLine(s, w)}`)
    L.push('')
  }
  const code = group('code')
  if (code.length) {
    const wn = Math.max(...code.map(i => i.id.length), 10)
    L.push(`${code.some(i => i.state === 'fail') ? '✕' : code.some(i => i.state === 'warn') ? '▲' : '●'} code  ${code.length} ${code.length === 1 ? 'repository' : 'repositories'}`)
    for (const ix of code) {
      const emb = stage(ix, 'embedded'), files = stage(ix, 'files'), sym = stage(ix, 'symbols')
      const changed = (ix.counts?.files_modified || 0) + (ix.counts?.files_deleted || 0)
      L.push(`    ${MARK[ix.state] || '?'} ${pad(ix.id, wn)} ${lp(fmt(files?.total), 6)} ${files?.total === 1 ? 'file ' : 'files'} ${lp(fmt(sym?.total), 7)} ${sym?.total === 1 ? 'symbol ' : 'symbols'}  embedded ${bar(emb?.total ? emb.done / emb.total : 0, 10)} ${lp(p1(pct(emb?.done || 0, emb?.total || 0)), 4)}%${changed ? `  ${changed} changed on disk` : ''}`)
    }
    L.push('')
  }
  const specs = group('specs')
  for (const ix of specs) {
    const d = stage(ix, 'documents'), e = stage(ix, 'entities')
    L.push(`${MARK[ix.state] || '?'} specs  ${ix.id}  ${fmt(d?.total || 0)} documents · ${fmt(e?.total || 0)} requirements and designs${ix.state === 'empty' ? ' · no sources registered' : ''}`)
  }
  if (specs.length) L.push('')
  for (const p of b.plugins) {
    if (p.state === 'missing') L.push(`○ ${p.name}  not installed`)
    else if (p.state === 'idle') L.push(`○ ${p.name}  no index in this folder (use --root or --scan)`)
    else if (p.state === 'old') L.push(`▲ ${p.name}  ${p.version}: no status command, update the plugin`)
    else if (p.state === 'error') L.push(`✕ ${p.name}  ${p.message}`)
  }
  if (b.plugins.some(p => ['missing', 'idle', 'old', 'error'].includes(p.state))) L.push('')
  if (b.attention.length) {
    const max = opts.all ? b.attention.length : 10
    L.push('NEEDS ATTENTION')
    b.attention.slice(0, max).forEach((a, i) => {
      L.push(`${lp(i + 1, 2)}  [${a.severity}] ${a.index && !a.also ? a.index + ': ' : ''}${a.text}`)
      if (a.command) L.push(`      → ${a.command}`)
    })
    if (b.attention.length > max) L.push(`    … ${b.attention.length - max} more (--all)`)
    L.push('')
  } else if (b.indexes.length) L.push('Nothing needs attention.', '')
  L.push('index-status --html opens the dashboard · exit 1 when an index is failing')
  return L.join('\n')
}

// ---- dashboard --------------------------------------------------------------------------------------------------

const shortProject = proj => {
  const m = proj.match(/(?:Development|dev|Documents)-(.+)$/)
  return (m ? m[1] : proj.replace(/^-Users-[^-]+-?/, '') || 'home').slice(0, 60) || 'home'
}

// Reshapes the collected envelopes into what the page draws.
export function toPage(b) {
  const D = { taken: b.taken, host: b.host, have: { sessions: false, code: false, specs: false }, plugins: b.plugins.map(p => ({ name: p.name, state: p.state, version: p.version, path_version: p.path_version, message: p.message })), indexes: b.indexes.map(ix => ({ ...ix, map: undefined, detail: undefined })), attention: b.attention }
  const sess = b.indexes.find(i => i.kind === 'sessions')
  if (sess) {
    D.have.sessions = true
    const c = sess.counts || {}, d = sess.detail || {}
    const days = {}
    for (const [key, i] of [['records_by_day', 0], ['embedded_by_day', 1], ['summaries_by_day', 2]]) for (const [dd, n] of d[key] || []) (days[dd] ||= [0, 0, 0])[i] = n
    const top = (d.projects || []).slice(0, 14)
    const names = Object.fromEntries(top.map(p => [p[0], shortProject(p[0])]))
    const pdays = {}
    for (const [proj, dd, n] of d.project_days || []) if (names[proj]) (pdays[names[proj]] ||= []).push([dd, n])
    D.s = {
      version: sess.version || b.plugins.find(p => p.name === 'session-index')?.version || '',
      counts: c, embedded: c.chunks_embedded || 0, db_bytes: sess.size_bytes || 0, free_bytes: c.free_bytes || 0,
      sums: { done: c.summaries_done || 0, failed: c.summaries_failed || 0, pending: c.summaries_pending || 0 },
      checks: sess.checks || [], last_ingest: sess.last_run?.finished || '', last_run: sess.last_run || null,
      by_kind: d.sessions_by_kind || [], by_profile: d.sessions_by_profile || [], chunk_kinds: d.chunks_by_kind || [],
      projects: top.map(p => [names[p[0]], p[1], p[2], p[3], p[4]]),
      days: Object.entries(days).sort().map(([k, v]) => [k, ...v]), hours: d.records_by_hour || [], pdays,
      has_detail: !!(d.records_by_day && d.records_by_day.length),
    }
  }
  const codes = b.indexes.filter(i => i.kind === 'code')
  if (codes.length) {
    D.have.code = true
    D.c = {
      repos: codes.map(ix => {
        const st = id => stage(ix, id) || { total: 0, done: 0, pending: 0, failed: 0 }
        const dt = ix.detail || {}
        return {
          repo: ix.id, path: ix.path, state: ix.state, files: st('files').total, symbols: st('symbols').total, edges: st('edges').total,
          chunks: st('embedded').total, embedded: st('embedded').done, sum_done: st('summarized').done, sum_pending: st('summarized').pending,
          last_index: ix.last_index || ix.last_run?.finished || '', db_kib: (ix.size_bytes || 0) / 1024,
          changed: (ix.counts?.files_modified || 0) + (ix.counts?.files_deleted || 0), changed_files: dt.changed || [],
          edge_conf: dt.edge_conf || {}, langs: dt.langs || {}, kinds: dt.symbol_kinds || {},
          run: ix.last_run?.summary || '', run_ms: ix.last_run?.millis || 0,
        }
      }),
      maps: Object.fromEntries(codes.filter(ix => ix.map && (ix.map.communities || []).length).map(ix => [ix.id, mapOf(ix.map)])),
    }
  }
  const specs = b.indexes.filter(i => i.kind === 'specs')
  if (specs.length) D.have.specs = true
  D.versions = b.plugins.filter(p => p.state === 'ok').map(p => `${p.name} ${p.version}`)
  D.console = renderText(b, { all: true })
  return D
}

function mapOf(m) {
  const ids = new Set((m.communities || []).map(c => c.id))
  return {
    symbols: m.symbols, edges: m.edges, total: m.communities_total, modularity: m.modularity,
    nodes: (m.communities || []).map(cm => ({
      id: cm.id, dir: cm.directory || '', central: cm.central || '', size: cm.size, files_n: cm.file_count || 0,
      top: (cm.top_symbols || []).map(t => [t.qualified_name, t.kind, t.path, t.line, t.in, t.out]),
      files: (cm.files || []).map(f => [f.path, f.symbols]),
      links: (cm.links || []).filter(l => ids.has(l.to)).map(l => [l.to, l.calls, l.called_by]),
    })),
  }
}

export function renderHtml(b) {
  const page = fs.readFileSync(path.join(HERE, '..', 'assets', 'page.html'), 'utf8')
  const d3 = fs.readFileSync(path.join(HERE, '..', 'assets', 'd3.min.js'), 'utf8')
  const data = JSON.stringify(toPage(b)).replace(/</g, '\\u003c')
  // A function replacer, so "$" sequences in the data are never read as replacement patterns.
  return page.replace('/*D3*/', () => d3.replace(/<\/script/gi, '<\\/script')).replace('/*DATA*/null', () => data)
}

function openFile(p) {
  const [cmd, ...a] = process.platform === 'darwin' ? ['open', p] : process.platform === 'win32' ? ['cmd', '/c', 'start', '', p] : ['xdg-open', p]
  execFile(cmd, a, () => {})
}

async function main() {
  const args = parseArgs(process.argv.slice(2))
  const b = await collect(args)
  if (args.mode === 'json') process.stdout.write(JSON.stringify(b, null, 2) + '\n')
  else if (args.mode === 'html') {
    const out = path.resolve(args.out || path.join(os.tmpdir(), 'index-status.html'))
    fs.writeFileSync(out, renderHtml(b))
    process.stdout.write(out + '\n')
    if (args.open) openFile(out)
  } else process.stdout.write(renderText(b, { all: args.all }) + '\n')
  process.exit(b.indexes.some(i => i.state === 'fail') ? 1 : 0)
}

// Run main() only when started directly, not when imported. Node reports import.meta.url with
// symlinks resolved while argv[1] is the path as typed, so compare real paths: a symlinked
// ~/.claude (synced or relocated) otherwise makes the script exit 0 with no output.
function startedDirectly() {
  if (!process.argv[1]) return false
  try { return fs.realpathSync(process.argv[1]) === fs.realpathSync(fileURLToPath(import.meta.url)) }
  catch { return path.resolve(process.argv[1]) === fileURLToPath(import.meta.url) }
}

if (startedDirectly()) await main()
