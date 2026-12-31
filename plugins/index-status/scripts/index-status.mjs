#!/usr/bin/env node
// index-status: one summary of every installed index plugin (session-index, code-index, specs-index).
//
// The console summary and the static html only run each plugin's read-only `status --json` command and read
// what comes back (schema index-status/1): they never open a database, index or call a model. Only the live
// server (`serve`) has a Control area that starts index commands from fixed argv templates (see control.mjs).
//
//   index-status.mjs                      console summary (exit 1 when an index is in the "fail" state)
//   index-status.mjs --json               the collected data as JSON
//   index-status.mjs --html [--open]      write the dashboard page (self-contained, no network) and print its path
//   index-status.mjs serve [--open]       start the live dashboard server in the background and print its URL
//   index-status.mjs stop                 stop that server
//   index-status.mjs upgrade              replace servers left running by an older version (the plugin's hooks module)
//   index-status.mjs retire               stop the running servers (the hooks module, when the plugin is turned off)
//
// Dependency-free: Node 18 or newer.
import { execFile, spawn } from 'node:child_process'
import crypto from 'node:crypto'
import fs from 'node:fs'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { createControl } from './control.mjs'
import { assignProjects } from './projects.mjs'
import { cmpVersion, installOf, newerInstalled } from './update.mjs'
import { candidatePorts, processes, successor } from './replace.mjs'
import { CALLER_ENV, savingsOf, savingsLines } from './savings.mjs'
import { DEFAULT_DB, SOURCES, WALK_DEPTH, claudeDir, claudeJsonPath, mergeRepos, realOr, rememberWalk, walkIsolated } from './discover.mjs'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const PLUGINS = ['session-index', 'code-index', 'specs-index']
const SCHEMA = 'index-status/1'
const SEV = { high: 0, medium: 1, low: 2 }
const DEFAULT_PORT = 7391
const INDEXERS = ['code-index', 'specs-index'] // one index per repository
const UPDATE_CHECK_S = 15 // how often a server looks for a newer installed version of itself
const HANDOVER_LISTEN_MS = 15_000
const HANDOVER_PAGE_MS = 90_000
const BUSY_TIMEOUT_MS = 30_000 // an old server may read the indexes before it answers
const DISCOVERY_TTL_MS = 5 * 60_000
const PARALLEL = Math.max(2, Math.min(8, os.availableParallelism?.() || os.cpus().length))
// The folder this process was started in; it may be a temporary one that is deleted later.
const START = (() => { try { return process.cwd() } catch { return '' } })()
const VERSION = (() => { try { return JSON.parse(fs.readFileSync(path.join(HERE, '..', '.claude-plugin', 'plugin.json'), 'utf8')).version } catch { return '' } })()

const HELP = `index-status: status of every installed index plugin on one page

Usage: index-status.mjs [options]
  (no option)       console summary; exit 1 when an index is failing
  --json            print the collected data as JSON
  --html            write the dashboard page and print its path (the bare words html and json work too)
  --open            with --html or serve: open the page in the default browser
  --out FILE        with --html: where to write it (default: a file in the temp folder)
  serve             start the live dashboard on http://127.0.0.1:PORT in the background and print the URL;
                    reuses a server already running there. The page re-reads the indexes while it is open
                    and reloads itself when they change (also --serve). Its Control area runs the index
                    commands (destructive ones only after confirmation) and changes settable config
                    keys; it needs the token that only the served page carries
  stop              stop the server on PORT (also --stop)
  --port N          with serve or stop (default ${DEFAULT_PORT}; also INDEX_STATUS_PORT)
  --interval SEC    with serve: how often an open page re-reads the indexes (default 30, minimum 5)
  --foreground      with serve: run the server in this process, logging to the terminal, until Ctrl-C
  --root DIR        also include this repository (repeatable)
  --scan DIR        also include every folder directly under DIR that has an index (repeatable; also INDEX_STATUS_SCAN,
                    ':'-separated)
  --no-walk         do not walk the home folder for repositories (also INDEX_STATUS_NO_WALK=1)

code-index and specs-index repositories are discovered the same way from any folder: the tools' own registry
(\`repos --json\`), a walk of the home folder (depth ${WALK_DEPTH}), the project folders Claude Code knows, --root,
--scan and the current folder.
  --only NAMES      comma list of plugins to query, from: ${PLUGINS.join(', ')}
  --bin NAME=PATH   run this executable instead of the plugin's own (repeatable; for testing a build)
  --timeout SEC     per command (default 60)
  --all             console: list every attention item, not the first ten

Savings: INDEX_STATUS_HUNT_BYTES=N counts N bytes for one lookup without an index, in place of the measured or
built-in figure.
`

function parseArgs(argv) {
  const a = { given: new Set(argv.filter(f => f.startsWith('--'))), roots: [], scans: [], bins: {}, only: null, timeout: 60, mode: 'text', open: false, out: '', all: false, port: Number(process.env.INDEX_STATUS_PORT) || DEFAULT_PORT, interval: 30, foreground: false, noWalk: !['', '0', undefined].includes(process.env.INDEX_STATUS_NO_WALK) }
  const need = (i, f) => { if (i + 1 >= argv.length) fail(`${f} needs a value`); return argv[i + 1] }
  for (let i = 0; i < argv.length; i++) {
    const f = argv[i]
    if (f === '--help' || f === '-h') { process.stdout.write(HELP); process.exit(0) }
    else if (f === '--json' || f === 'json') a.mode = 'json'
    else if (f === '--html' || f === 'html') a.mode = 'html'
    else if (f === '--serve' || f === 'serve') a.mode = 'serve'
    else if (f === '--stop' || f === 'stop') a.mode = 'stop'
    else if (f === 'upgrade' || f === 'retire') a.mode = f // internal: run by the plugin's hooks module
    else if (f === '--foreground') a.foreground = true
    else if (f === '--port') { a.port = Number(need(i++, f)); if (!Number.isInteger(a.port) || a.port < 0 || a.port > 65535) fail('--port wants a number from 0 to 65535') }
    else if (f === '--interval') { a.interval = Number(need(i++, f)); if (!(a.interval >= 5)) fail('--interval wants at least 5 seconds') }
    else if (f === '--open') a.open = true
    else if (f === '--no-walk') a.noWalk = true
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
      const bin = p.join('=')
      a.bins[n] = /[\\/]/.test(bin) ? path.resolve(bin) : bin // the plugins run from another folder
    } else fail(`unknown option ${f}\n\n${HELP}`)
  }
  if (process.env.INDEX_STATUS_SCAN) a.scans.push(...process.env.INDEX_STATUS_SCAN.split(path.delimiter).filter(Boolean))
  a.roots = a.roots.map(r => path.resolve(r))
  a.scans = a.scans.map(s => path.resolve(s))
  if (a.open && a.mode !== 'html' && a.mode !== 'serve') fail('--open goes with --html or serve')
  if (a.foreground && !['serve', 'upgrade', 'retire'].includes(a.mode)) fail('--foreground goes with serve')
  return a
}

// Writes to stdout and waits until it is taken: a pipe takes large output in pieces, and process.exit() drops the rest.
const print = text => new Promise(resolve => {
  process.stdout.once('error', () => resolve()) // the reader went away
  process.stdout.write(text, () => resolve())
})

// The user's own cost of a lookup without an index; anything but a positive number is ignored.
const savingsOptions = () => ({ huntBytes: Number(process.env.INDEX_STATUS_HUNT_BYTES) })

function fail(msg) { process.stderr.write(`index-status: ${msg}\n`); process.exit(2) }

// ---- finding and running the plugins' binaries ------------------------------------------------------------------

const exists = p => { try { return fs.statSync(p).isFile() } catch { return false } }
const isDir = p => { try { return fs.statSync(p).isDirectory() } catch { return false } }

// The version Claude Code has installed (<plugins>/installed_plugins.json, format 2), from any marketplace.
function installedLauncher(name) {
  for (const dir of [process.env.CLAUDE_CODE_PLUGIN_CACHE_DIR, path.join(claudeDir(), 'plugins')].filter(Boolean)) {
    let j
    try { j = JSON.parse(fs.readFileSync(path.join(dir, 'installed_plugins.json'), 'utf8')) } catch { continue }
    if (j?.version !== 2) continue
    const found = Object.entries(j.plugins || {}).filter(([k]) => k.split('@')[0] === name)
      .flatMap(([, list]) => (Array.isArray(list) ? list : []))
      .filter(e => e?.installPath && exists(path.join(e.installPath, 'bin', name)))
      .sort((a, b) => Number(b.scope === 'user') - Number(a.scope === 'user') || cmpVersion(String(b.version), String(a.version)))
    if (found.length) return { launcher: path.join(found[0].installPath, 'bin', name), dirVersion: String(found[0].version) }
  }
  return null
}

// The installed copy of a plugin, else the newest cached one: <plugins>/cache/<marketplace>/<name>/<version>/bin/<name>.
function pluginLauncher(name) {
  const installed = installedLauncher(name)
  if (installed) return installed
  const caches = new Set()
  const root = process.env.CLAUDE_PLUGIN_ROOT
  if (root) caches.add(path.resolve(root, '..', '..', '..')) // <cache>/<marketplace>/<this plugin>/<version> -> <cache>
  if (process.env.CLAUDE_CODE_PLUGIN_CACHE_DIR) caches.add(path.join(process.env.CLAUDE_CODE_PLUGIN_CACHE_DIR, 'cache'))
  caches.add(path.join(claudeDir(), 'plugins', 'cache'))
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
    execFile(argv[0], argv.slice(1), { cwd, timeout: timeoutSec * 1000, maxBuffer: 64 << 20, windowsHide: true, env: { ...process.env, ...CALLER_ENV } }, (err, stdout, stderr) => {
      resolve({ code: err ? (typeof err.code === 'number' ? err.code : -1) : 0, killed: !!err?.killed, stdout: String(stdout || ''), stderr: String(stderr || ''), spawnError: err && typeof err.code === 'string' ? err.code : '' })
    })
  })
}

// At most PARALLEL index commands at a time, however many repositories there are.
const waiting = []
let active = 0
async function pooled(fn) {
  if (active >= PARALLEL) await new Promise(resolve => waiting.push(resolve))
  else active++
  try { return await fn() } finally { const next = waiting.shift(); if (next) next(); else active-- }
}

// The plugin launcher is a POSIX shell script; on Windows, where there may be no sh, run the binary beside it.
function launcherArgv(launcher) {
  if (process.platform === 'win32') {
    const exe = `${launcher}-windows-${process.arch === 'x64' ? 'amd64' : process.arch}.exe`
    if (exists(exe)) return [exe]
  }
  return ['sh', launcher]
}

// Candidates in order: the --bin override, then the plugin's own launcher, then the binary on PATH.
function candidates(name, args) {
  if (args.bins[name]) return [{ label: 'override', argv: [args.bins[name]] }]
  const out = []
  const l = pluginLauncher(name)
  if (l) out.push({ label: 'plugin', argv: launcherArgv(l.launcher), dirVersion: l.dirVersion })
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

const NO_STATUS = /^Usage|unknown command|flag provided but not defined/i
const firstLine = r => (r.stderr || r.stdout).trim().split('\n')[0]

// Runs `status --json` with the first candidate that answers in the envelope form. Returns the plugin record.
// repos: the repositories to ask about, or null for a plugin with one index for the machine (session-index).
// Every command runs from a stable folder, never the one this process was started in.
async function queryPlugin(name, repos, args, detail) {
  const cands = candidates(name, args)
  const rec = { name, state: 'missing', version: '', path_version: '', launcher: '', message: '', envelopes: [], failed: [], mismatched: [] }
  const home = os.homedir()
  let answered = null
  let sawBinary = false
  for (const c of cands) {
    const v = await versionOf(c, home, args.timeout)
    if (!v) continue // cannot run at all
    sawBinary = true
    // specs-index has no --detail form: its status is already complete.
    const argv = [...c.argv, 'status', '--json', ...(detail && name !== 'specs-index' ? ['--detail'] : [])]
    // code-index finds the repository from the folder it runs in; specs-index is told with --root.
    const ask = async root => {
      const r = await pooled(() => run(root && name === 'specs-index' ? [...argv, '--root', root] : argv, root || home, args.timeout))
      const env = r.code === 0 ? parseEnvelope(r.stdout) : null
      return { root, env, error: env ? '' : r.killed ? `timed out after ${args.timeout} s` : firstLine(r) || `exit ${r.code}` }
    }
    const targets = repos || [null]
    const first = await ask(targets[0])
    const all = NO_STATUS.test(first.error) ? [first] : [first, ...await Promise.all(targets.slice(1).map(ask))]
    if (all.some(a => a.env)) { answered = { c, v, all }; break }
    rec.version = v
    rec.launcher = c.label
    if (all.every(a => NO_STATUS.test(a.error))) {
      rec.state = 'old'
      rec.message = `this build has no status command (${first.error || 'no answer'})`
    } else {
      rec.state = 'error'
      rec.message = all[0].error
      rec.failed = repos ? all.map(a => ({ root: a.root, error: a.error })) : []
      break
    }
  }
  if (answered) {
    rec.state = 'ok'
    rec.version = answered.v
    rec.launcher = answered.c.label
    rec.envelopes = answered.all.filter(a => a.env).map(a => a.env)
    rec.message = ''
    for (const a of repos ? answered.all : []) {
      if (!a.env) rec.failed.push({ root: a.root, error: a.error })
      else if (!a.env.indexes.some(ix => ix.path && realOr(ix.path) === a.root)) rec.mismatched.push({ root: a.root, got: a.env.indexes.map(ix => ix.path || ix.id) })
    }
    if (answered.c.label === 'plugin') rec.path_version = await versionOf({ argv: [name] }, home, args.timeout)
  } else if (!sawBinary) {
    rec.state = 'missing'
    rec.message = 'not installed'
  }
  return rec
}

// ---- finding the repositories -----------------------------------------------------------------------------------

// What a tool says about itself: where it puts a repository's database, and the repositories it has registered.
// Older builds have neither `config --json` nor `repos`; anything that is not the expected schema is ignored.
async function askTool(name, args) {
  const out = { template: DEFAULT_DB[name], registry: null }
  const json = async (c, words) => { try { return JSON.parse((await run([...c.argv, ...words, '--json'], os.homedir(), Math.min(args.timeout, 15))).stdout) } catch { return null } }
  for (const c of candidates(name, args)) {
    if (!await versionOf(c, os.homedir(), args.timeout)) continue
    const [config, repos] = await Promise.all([json(c, ['config']), json(c, ['repos'])])
    const db = config?.effective?.paths?.db
    if (String(config?.schema).startsWith('config/') && typeof db === 'string' && db) out.template = db
    if (repos?.schema === 'repos/1' && Array.isArray(repos.repos)) out.registry = repos.repos.filter(e => typeof e?.root === 'string' && typeof e?.db === 'string')
    break
  }
  return out
}

let walkCache = null // one walk of the home folder, kept for this process and renewed on a read once it is old
async function cachedWalk(templates) {
  const key = JSON.stringify([os.homedir(), templates])
  if (!walkCache || walkCache.key !== key || Date.now() - walkCache.at >= DISCOVERY_TTL_MS) walkCache = { key, at: Date.now(), result: rememberWalk(templates, await walkIsolated(templates)) }
  return walkCache.result
}

async function discover(names, args) {
  const tools = Object.fromEntries(await Promise.all(names.map(async n => [n, await askTool(n, args)])))
  const walked = args.noWalk || !names.length ? null : await cachedWalk(Object.fromEntries(names.map(n => [n, tools[n].template])))
  const found = mergeRepos(tools, { walked, roots: args.roots, scans: args.scans, cwd: START })
  return {
    total: new Set(Object.values(found).flatMap(t => t.repos)).size,
    walk: { enabled: !args.noWalk, home: os.homedir(), depth: WALK_DEPTH, complete: walked ? walked.complete : true },
    claude: claudeJsonPath(),
    start: START,
    tools: found,
  }
}

// The places looked in, in words.
const checkedNames = d => [
  'tool registry', d.walk.enabled ? `home walk (${d.walk.home}, depth ${d.walk.depth})` : 'home walk off',
  `Claude Code projects (${d.claude})`, '--root and --scan', `start folder (${d.start || 'gone'})`,
].join(', ')

// The same without the paths, for text that is always on screen (the paths are behind the (i) button).
const shortNames = d => ['tool registry', ...(d.walk.enabled ? ['home walk'] : []), 'Claude Code projects', '--root and --scan', 'start folder'].join(', ')

// Repositories of one kind with the same folder name get their parent folder too, so each name means one index.
function uniqueIds(indexes) {
  const count = new Map()
  for (const ix of indexes) count.set(`${ix.plugin}|${ix.id}`, (count.get(`${ix.plugin}|${ix.id}`) || 0) + 1)
  const taken = new Set(indexes.filter(ix => count.get(`${ix.plugin}|${ix.id}`) === 1).map(ix => `${ix.plugin}|${ix.id}`))
  for (const ix of indexes) {
    if (count.get(`${ix.plugin}|${ix.id}`) === 1 || !ix.path) continue
    const parts = ix.path.split(/[\\/]/).filter(Boolean)
    let n = 2
    while (n < parts.length && taken.has(`${ix.plugin}|${parts.slice(-n).join('/')}`)) n++
    ix.id = parts.slice(-n).join('/')
    taken.add(`${ix.plugin}|${ix.id}`)
  }
}

async function collect(args) {
  const want = n => !args.only || args.only.includes(n)
  const detail = args.mode === 'html' || args.mode === 'serve'
  const discovery = await discover(INDEXERS.filter(want), args)
  const jobs = []
  if (want('session-index')) jobs.push(queryPlugin('session-index', null, args, detail))
  for (const name of INDEXERS.filter(want)) {
    const repos = discovery.tools[name].repos
    jobs.push(repos.length ? queryPlugin(name, repos, args, detail) : Promise.resolve(emptyPlugin(name, args, discovery)))
  }
  const plugins = await Promise.all(jobs)

  // Code-index maps for the dashboard's subsystem tab.
  if (detail) {
    const code = plugins.find(p => p.name === 'code-index' && p.state === 'ok')
    if (code) {
      const cand = candidates('code-index', args).find(c => c.label === code.launcher) || candidates('code-index', args)[0]
      await Promise.all(code.envelopes.flatMap(e => e.indexes).map(async ix => {
        const r = await pooled(() => run([...cand.argv, 'map', '--json', '--limit', '24'], ix.path, args.timeout))
        try { ix.map = JSON.parse(r.stdout) } catch { /* no map for this repository */ }
      }))
    }
  }

  const indexes = []
  const seen = new Set()
  for (const p of plugins) for (const e of p.envelopes) for (const ix of e.indexes) {
    const key = `${p.name}|${ix.path ? realOr(ix.path) : ix.id}`
    if (seen.has(key)) continue // the same index must not count twice; a repository answered by another one is listed as a mismatch
    seen.add(key)
    indexes.push({ plugin: p.name, ...ix })
  }
  uniqueIds(indexes)
  if (detail) await assignProjects(indexes) // the Control board folds the copies of a project under one row
  return { schema: 'index-status-bundle/1', taken: new Date().toISOString(), host: os.hostname().replace(/\.local$/, ''), discovery, plugins, indexes, attention: attention(plugins, indexes) }
}

// With no repository found the code and specs plugins have nothing to report, which is not an error:
// say so only when a binary exists, by marking them "idle".
function emptyPlugin(name, args, discovery) {
  const have = args.bins[name] || pluginLauncher(name)
  return { name, state: have ? 'idle' : 'missing', version: '', path_version: '', launcher: '', message: have ? `no index found; checked: ${checkedNames(discovery)}` : 'not installed', envelopes: [], failed: [], mismatched: [] }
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
    if (p.state === 'error' && !p.failed.length) out.push({ severity: 'medium', text: `${p.name} status failed: ${p.message}`, command: '', plugin: p.name, index: '' })
    const byError = new Map()
    for (const f of p.failed) { const k = f.error.split(f.root).join('<repo>'); (byError.get(k) || byError.set(k, []).get(k)).push(f.root) }
    for (const [error, roots] of byError) out.push({ severity: 'medium', text: `${p.name} status failed for ${roots.slice(0, 4).join(', ')}${roots.length > 4 ? ` and ${roots.length - 4} more` : ''}: ${error}`, command: '', plugin: p.name, index: '' })
    for (const m of p.mismatched) out.push({ severity: 'medium', text: `${p.name} was asked about ${m.root} and answered for ${m.got.join(', ') || 'no index'}, so that repository is not shown.`, command: '', plugin: p.name, index: '' })
    if (p.state === 'ok' && p.path_version && p.version && p.path_version !== p.version) out.push({ severity: 'medium', text: `${p.name} on your PATH is ${p.path_version}; the plugin runs ${p.version}. Typed commands use the PATH one.`, command: '', plugin: p.name, index: '' })
  }
  return out.sort((a, b) => (SEV[a.severity] ?? 3) - (SEV[b.severity] ?? 3))
}

// ---- models and search -------------------------------------------------------------------------------------------

// Each index may report `models` (what each model made and, once measured, how fast it ran) and `search` (which
// route answered and whether results were opened). An index kind with several indexes (one per repository) is
// added up here by stage and model.
const PROVIDERS = ['ollama', 'openai', 'anthropic', 'bedrock', 'lmstudio']
function modelName(fp) {
  if (!fp) return { provider: '', name: 'unknown model' }
  if (fp.includes('|')) { const p = fp.split('|'); return { provider: p[0], name: p[1] || fp } }
  const i = fp.indexOf(':')
  if (i > 0 && PROVIDERS.includes(fp.slice(0, i))) return { provider: fp.slice(0, i), name: fp.slice(i + 1) }
  return { provider: '', name: fp }
}
const addDays = (into, rows, width) => { for (const r of rows || []) { const d = (into[r[0]] ||= Array(width).fill(0)); for (let i = 0; i < width; i++) d[i] += Number(r[i + 1]) || 0 } }
const daysOut = into => Object.keys(into).sort().slice(-90).map(k => [k, ...into[k]])
const minStr = (a, b) => (!a ? b : !b ? a : a < b ? a : b)
const maxStr = (a, b) => (!a ? b : !b ? a : a > b ? a : b)

function modelsOf(b) {
  const out = []
  for (const kind of ['sessions', 'code', 'specs']) {
    const ixs = b.indexes.filter(i => i.kind === kind)
    if (!ixs.length) continue
    const rows = new Map()
    let search = null
    const routes = new Map(), legs = new Map(), sdays = {}
    for (const ix of ixs) {
      for (const m of ix.models || []) {
        const key = `${m.stage}|${m.model}`
        let r = rows.get(key)
        if (!r) rows.set(key, r = { stage: m.stage, label: m.label || m.stage, model: m.model, ...modelName(m.model), current: false, unit: m.unit || 'items', indexes: 0, items: { total: 0, done: 0, pending: 0, failed: 0 }, reasons: new Map(), days: {}, speed: null, sdays: {} })
        r.indexes++
        r.current ||= !!m.current
        for (const k of ['total', 'done', 'pending', 'failed']) r.items[k] += m.items?.[k] || 0
        for (const [why, n] of m.failure_reasons || []) r.reasons.set(why, (r.reasons.get(why) || 0) + n)
        addDays(r.days, m.by_day, 1)
        if (m.speed) {
          const sp = (r.speed ||= { since: '', last: '', calls: 0, items: 0, failed: 0, chars_in: 0, chars_out: 0, tokens_in: 0, tokens_out: 0, ms: 0, wall_ms: 0 })
          for (const k of ['calls', 'items', 'failed', 'chars_in', 'chars_out', 'tokens_in', 'tokens_out', 'ms', 'wall_ms']) sp[k] += m.speed[k] || 0
          sp.since = minStr(sp.since, m.speed.since); sp.last = maxStr(sp.last, m.speed.last)
          addDays(r.sdays, m.speed.by_day, 3)
        }
      }
      const s = ix.search
      if (s) {
        search ||= { since: '', last: '', searches: 0, zero: 0, opened: 0, opens: 0, query_embeds: 0, embed_p50: 0, embed_p95: 0, indexes: 0 }
        search.indexes++
        for (const k of ['searches', 'zero', 'opened', 'opens']) search[k] += s[k] || 0
        search.since = minStr(search.since, s.since); search.last = maxStr(search.last, s.last)
        // Percentiles of several indexes cannot be merged exactly: the median is weighted by count, the 95th is the worst.
        const n = s.query_embeds || 0
        if (n) { search.embed_p50 = (search.embed_p50 * search.query_embeds + s.query_embed_ms_p50 * n) / (search.query_embeds + n); search.embed_p95 = Math.max(search.embed_p95, s.query_embed_ms_p95 || 0); search.query_embeds += n }
        for (const r of s.routes || []) {
          const t = routes.get(r.route) || routes.set(r.route, { route: r.route, searches: 0, zero: 0, opened: 0, ms_p50: 0, ms_p95: 0 }).get(r.route)
          if (r.searches) t.ms_p50 = (t.ms_p50 * t.searches + r.ms_p50 * r.searches) / (t.searches + r.searches)
          t.ms_p95 = Math.max(t.ms_p95, r.ms_p95 || 0)
          t.searches += r.searches || 0; t.zero += r.zero || 0; t.opened += r.opened || 0
        }
        for (const l of s.legs || []) { const t = legs.get(l.leg) || legs.set(l.leg, { leg: l.leg, results: 0, opened: 0 }).get(l.leg); t.results += l.results || 0; t.opened += l.opened || 0 }
        addDays(sdays, s.by_day, 2)
      }
    }
    if (search) Object.assign(search, { routes: [...routes.values()].sort((a, c) => c.searches - a.searches), legs: [...legs.values()].sort((a, c) => c.results - a.results), by_day: daysOut(sdays), embed_p50: Math.round(search.embed_p50) })
    const order = { embed: 0, summarize: 1 }
    const models = [...rows.values()].map(r => ({ ...r, reasons: [...r.reasons].sort((a, c) => c[1] - a[1]).slice(0, 6), days: daysOut(r.days), sdays: daysOut(r.sdays) }))
      .sort((a, c) => (order[a.stage] ?? 2) - (order[c.stage] ?? 2) || Number(c.current) - Number(a.current) || c.items.done - a.items.done)
    out.push({ kind, indexes: ixs.length, reported: ixs.some(i => Array.isArray(i.models)), models, search })
  }
  return out
}

// items a second of clock time, and the model's own seconds per item
const rateOf = sp => (sp && sp.wall_ms > 0 && sp.items ? sp.items / (sp.wall_ms / 1000) : 0)
const num3 = x => (x >= 100 ? Math.round(x).toLocaleString('en-US') : x >= 10 ? x.toFixed(1) : x.toFixed(2))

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
const stageLine = (s, w) => `${pad(s.label, w)} ${bar(s.total ? s.done / s.total : 0)} ${lp(p1(pct(s.done, s.total)), 5)}%  ${fmt(s.done)} of ${fmt(s.total)}${s.pending ? `, ${fmt(s.pending)} waiting` : ''}${s.failed ? `, ${fmt(s.failed)} failed` : ''}${s.skipped ? `, ${fmt(s.skipped)} skipped` : ''}`

// ---- capacity: the preset, the embed backlog with its rate and ETA, the summarize backlog -------------------------

const dur = s => (s < 90 ? `${Math.round(s)} s` : s < 5400 ? `${Math.round(s / 60)} min` : s < 172800 ? `${(s / 3600).toFixed(1)} h` : `${Math.round(s / 86400)} days`)
// Absent in documents from tools that predate the capacity presets: then nothing is shown.
const presetOf = ix => (ix.checks || []).find(c => c.name === 'preset' && c.detail)?.detail || ''

// The backlog lines of one index (the automatic run appends its summarize note last, so it runs to the end of the summary). The rate is the measured speed of the current embedding model (the same figure
// the Models tab shows); without one there is no ETA, only "rate unknown".
function backlogLines(ix) {
  const L = []
  const e = stage(ix, 'embedded'), s = stage(ix, 'summarized')
  const em = (ix.models || []).find(m => m.stage === 'embed' && m.current)
  const r0 = rateOf(em?.speed), r = Number.isFinite(r0) && r0 > 0 ? r0 : 0
  const sing = (n, u) => `${fmt(n)} ${n === 1 ? u.replace(/s$/, '') : u}`
  if (e && (e.pending || e.failed)) {
    const unit = e.unit || 'chunks'
    const parts = []
    if (e.pending) parts.push(`${sing(e.pending, unit)} waiting`, r ? `${num3(r)} ${unit}/s, ${e.pending / r >= 60 ? `about ${dur(e.pending / r)}` : 'under a minute'} to clear` : 'rate unknown')
    if (e.failed) parts.push(`${fmt(e.failed)} failed`)
    L.push(`embed backlog: ${parts.join(' · ')}`)
  }
  for (const a of ix.attention || []) {
    const m = /^The last embed run \((.*?)\) said: ([\s\S]*)$/.exec(a.text || '')
    if (m) { L.push(`last embed run failed (${m[1]}): ${m[2]}`); break }
  }
  const sumOff = (ix.checks || []).find(c => c.name === 'summaries' && /^off/.test(c.detail || ''))
  if (sumOff) L.push(`summaries: ${sumOff.detail}`)
  else if (s && s.pending) L.push(`summarize backlog: ${sing(s.pending, s.unit || 'items')} waiting · lower priority, waits for embedding`)
  const note = /summarize (?:skipped|paused)[\s\S]*/.exec(ix.last_run?.summary || '')
  if (note) L.push(`last run: ${note[0]}`)
  return L
}

function renderText(b, opts = {}) {
  const L = []
  const when = new Date(b.taken)
  L.push(`INDEX STATUS  ${b.host} · ${when.toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}`, '')
  const group = k => b.indexes.filter(i => i.kind === k)
  for (const ix of group('sessions')) {
    L.push(`${MARK[ix.state] || '?'} sessions  ${ix.id}${ix.size_bytes ? ` · ${gib(ix.size_bytes)}` : ''}${ix.last_run?.finished ? ` · last ingest ${ago(ix.last_run.finished)}` : ''}${presetOf(ix) ? ` · preset ${presetOf(ix)}` : ''}`)
    const w = Math.max(...(ix.stages || []).map(s => s.label.length), 8)
    for (const s of ix.stages || []) L.push(`    ${stageLine(s, w)}`)
    for (const t of backlogLines(ix)) L.push(`    ${t}`)
    L.push('')
  }
  const code = group('code')
  if (code.length) {
    const wn = Math.max(...code.map(i => i.id.length), 10)
    const presets = [...new Set(code.map(presetOf).filter(Boolean))]
    L.push(`${code.some(i => i.state === 'fail') ? '✕' : code.some(i => i.state === 'warn') ? '▲' : '●'} code  ${code.length} ${code.length === 1 ? 'repository' : 'repositories'}${presets.length === 1 ? ` · preset ${presets[0]}` : ''}`)
    for (const ix of code) {
      const emb = stage(ix, 'embedded'), files = stage(ix, 'files'), sym = stage(ix, 'symbols')
      const changed = (ix.counts?.files_modified || 0) + (ix.counts?.files_deleted || 0)
      L.push(`    ${MARK[ix.state] || '?'} ${pad(ix.id, wn)} ${lp(fmt(files?.total), 6)} ${files?.total === 1 ? 'file ' : 'files'} ${lp(fmt(sym?.total), 7)} ${sym?.total === 1 ? 'symbol ' : 'symbols'}  embedded ${bar(emb?.total ? emb.done / emb.total : 0, 10)} ${lp(p1(pct(emb?.done || 0, emb?.total || 0)), 4)}%${changed ? `  ${changed} changed on disk` : ''}`)
      if (presets.length > 1 && presetOf(ix)) L.push(`      preset ${presetOf(ix)}`)
      for (const t of backlogLines(ix)) L.push(`      ${t}`)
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
    else if (p.state === 'idle') L.push(`○ ${p.name}  ${p.message}`)
    else if (p.state === 'old') L.push(`▲ ${p.name}  ${p.version}: no status command, update the plugin`)
    else if (p.state === 'error') L.push(`✕ ${p.name}  ${p.message}`)
  }
  if (b.plugins.some(p => ['missing', 'idle', 'old', 'error'].includes(p.state))) L.push('')
  const d = b.discovery
  if (Object.keys(d.tools).length) {
    L.push(`CHECKED  ${d.total} ${d.total === 1 ? 'repository' : 'repositories'} with an index`)
    for (const [name, t] of Object.entries(d.tools)) {
      const by = SOURCES.map(([id, label]) => `${label} ${id === 'registry' && !t.registry ? 'not supported by this build' : id === 'walk' && !d.walk.enabled ? 'off' : t.sources[id]}`)
      L.push(`    ${pad(name, 12)}${lp(t.repos.length, 3)}  found by: ${by.join(' · ')}`)
    }
    if (!d.walk.complete) L.push('    the home walk ran out of time: some repositories may be missing')
    L.push('')
  }
  const groups = modelsOf(b).filter(g => g.models.length || g.search)
  if (groups.length) {
    L.push('MODELS')
    for (const g of groups) {
      for (const m of g.models.filter(m => m.current || m.speed)) {
        const sp = m.speed, tok = sp ? sp.tokens_in + sp.tokens_out : 0
        L.push(`    ${pad(g.kind, 9)}${pad(m.label, 18)} ${pad(m.name, 22)} ${fmt(m.items.done)} of ${fmt(m.items.total)} ${m.unit}${m.items.failed ? `, ${fmt(m.items.failed)} failed` : ''}` +
          (sp && sp.items ? ` · ${num3(rateOf(sp))} ${m.unit}/s · ${num3(sp.ms / sp.items / 1000)} s each${tok ? ` · ${fmt(Math.round(tok / (sp.ms / 1000)))} tokens/s` : ''}` : ' · speed not measured yet'))
      }
      const s = g.search
      if (s && s.searches) L.push(`    ${pad(g.kind, 9)}${pad('Search', 18)} ${fmt(s.searches)} searches: ${s.routes.map(r => `${r.route} ${p1(pct(r.searches, s.searches))}%`).join(', ')} · ${p1(pct(s.zero, s.searches))}% found nothing · ${p1(pct(s.opened, s.searches))}% had a result opened`)
    }
    L.push('')
  }
  const sv = savingsLines(savingsOf(b.indexes, savingsOptions()))
  if (sv.length) {
    L.push('SAVINGS')
    for (const l of sv) L.push(`    ${l}`)
    L.push('')
  }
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

// Items per second of the current model of each stage the board can ETA ({embedded, summarized}); a stage with no measured speed is left out.
function ratesOf(ix) {
  const out = {}
  for (const [stg, id] of [['embed', 'embedded'], ['summarize', 'summarized']]) {
    const ms = (ix.models || []).filter(m => m.stage === stg)
    const m = ms.find(x => x.current) || ms[0]
    const r = m ? rateOf(m.speed) : 0
    if (Number.isFinite(r) && r > 0) out[id] = Number(r.toPrecision(3))
  }
  return out
}
// The last 14 days of archived lines ([[YYYY-MM-DD, n], ...]) where the index reports a daily series (the session archive); [] for the others.
function activityOf(ix) {
  const rows = ix.detail?.records_by_day
  return Array.isArray(rows) ? rows.slice(-14).map(r => [String(r[0]), Number(r[1]) || 0]) : []
}

// Reshapes the collected envelopes into what the page draws.
function toPage(b) {
  const D = { taken: b.taken, host: b.host, have: { sessions: false, code: false, specs: false }, plugins: b.plugins.map(p => ({ name: p.name, state: p.state, version: p.version, path_version: p.path_version, message: p.message })), indexes: b.indexes.map(ix => ({ ...ix, map: undefined, detail: undefined, models: undefined, search: undefined, savings: undefined, tool_use: undefined, rates: ratesOf(ix), activity: activityOf(ix) })), attention: b.attention }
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
      sums: { done: c.summaries_done || 0, failed: c.summaries_failed || 0, skipped: c.summaries_skipped || 0, pending: c.summaries_pending || 0 },
      checks: sess.checks || [], preset: presetOf(sess), backlog: backlogLines(sess), last_ingest: sess.last_run?.finished || '', last_run: sess.last_run || null,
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
          preset: presetOf(ix), backlog: backlogLines(ix),
          run: ix.last_run?.summary || '', run_ms: ix.last_run?.millis || 0,
        }
      }),
      maps: Object.fromEntries(codes.filter(ix => ix.map && (ix.map.communities || []).length).map(ix => [ix.id, mapOf(ix.map)])),
    }
  }
  const specs = b.indexes.filter(i => i.kind === 'specs')
  if (specs.length) D.have.specs = true
  D.discovery = { ...b.discovery, sources: SOURCES, checked: checkedNames(b.discovery), names: shortNames(b.discovery) }
  D.m = modelsOf(b)
  D.have.models = D.m.some(g => g.models.length || g.search)
  D.sv = savingsOf(b.indexes, savingsOptions())
  D.have.savings = !!D.sv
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

// With `live` (the served page): allow calls back to its own server, and add the script that keeps it current.
function renderHtml(b, live = null) {
  let page = fs.readFileSync(path.join(HERE, '..', 'assets', 'page.html'), 'utf8')
  const d3 = fs.readFileSync(path.join(HERE, '..', 'assets', 'd3.min.js'), 'utf8')
  const data = JSON.stringify(toPage(b)).replace(/</g, '\\u003c')
  if (live) {
    const csp = "default-src 'none';"
    if (!page.includes(csp) || !page.includes('</body>')) throw new Error('assets/page.html has no Content-Security-Policy or </body>: cannot build the live page')
    const assets = path.join(HERE, '..', 'assets')
    const read = f => fs.readFileSync(path.join(assets, f), 'utf8').replace(/<\/script/gi, '<\\/script')
    const js = ['live.js', 'control.js'].map(read).join('\n')
    // The search lab's scripts are not in the page: control.js fetches them from /api/lab.js when the Search area first opens.
    const cfg = JSON.stringify(live).replace(/</g, '\\u003c')
    page = page.replace(csp, () => `${csp} connect-src 'self'; worker-src blob:;`)
      .replace('</head>', () => '<link rel="icon" href="data:,">\n</head>') // or the browser asks for /favicon.ico, which the policy refuses
      .replace('</body>', () => `<script>const LIVE=${cfg};\n${js}</script>\n</body>`)
  }
  // A function replacer, so "$" sequences in the data are never read as replacement patterns.
  return page.replace('/*D3*/', () => d3.replace(/<\/script/gi, '<\\/script')).replace('/*DATA*/null', () => data)
}

function openFile(p) {
  const [cmd, ...a] = process.platform === 'darwin' ? ['open', p] : process.platform === 'win32' ? ['cmd', '/c', 'start', '', p] : ['xdg-open', p]
  execFile(cmd, a, () => {})
}

// ---- live dashboard server --------------------------------------------------------------------------------------

const logPath = port => path.join(os.tmpdir(), `index-status-${port}.log`)
const log = msg => process.stderr.write(`${new Date().toISOString()} ${msg}\n`)
// What decides which indexes a server reports on: a running server is reused only if this matches.
// Not the start folder: what is found no longer depends on it.
const scopeOf = args => JSON.stringify({ roots: args.roots, scans: args.scans, only: args.only, bins: args.bins, noWalk: args.noWalk, interval: args.interval })

// What the page shows, without the read time and the console text (which carries relative times): when this
// is unchanged, an open page has nothing new to draw and is left alone. Fractions are rounded, because some
// (the code map's modularity) differ in the last digits from one run to the next.
function signature(b) {
  const { taken, console: _c, ...rest } = toPage(b)
  rest.indexes = rest.indexes.map(({ running: _r, ...ix }) => ix) // the Observe views do not draw it, and it flips with every run
  const round = (_k, v) => (typeof v === 'number' && !Number.isInteger(v) ? Number(v.toPrecision(6)) : v)
  return crypto.createHash('sha256').update(JSON.stringify(rest, round)).digest('hex').slice(0, 16)
}

// GET http://127.0.0.1:port/health. Resolves { state: 'ours', info } | { state: 'free' } | { state: 'other', why }.
function probe(port) {
  return new Promise(resolve => {
    const req = http.get({ host: '127.0.0.1', port, path: '/health', timeout: 3000 }, res => {
      let body = ''
      res.setEncoding('utf8')
      res.on('data', c => { body += c })
      res.on('end', () => {
        try { const j = JSON.parse(body); if (j && j.app === 'index-status') return resolve({ state: 'ours', info: j }) } catch { /* not ours */ }
        resolve({ state: 'other', why: `it answered HTTP ${res.statusCode}, not as index-status` })
      })
    })
    req.on('timeout', () => { req.destroy(); resolve({ state: 'other', why: 'it accepts connections but does not answer' }) })
    req.on('error', e => resolve(e.code === 'ECONNREFUSED' ? { state: 'free' } : { state: 'other', why: e.message }))
  })
}

const pageAnswers = (port, ms) => new Promise(resolve => {
  const req = http.get({ host: '127.0.0.1', port, path: '/', timeout: ms }, res => { res.resume(); res.on('end', () => resolve(res.statusCode === 200)); res.on('error', () => resolve(false)) })
  req.on('timeout', () => { req.destroy(); resolve(false) })
  req.on('error', () => resolve(false))
})

function serveForeground(args) {
  // The start folder may be deleted while the server runs; it stays one of the places checked (START).
  try { process.chdir(os.homedir()) } catch { /* stay */ }
  const started = new Date().toISOString()
  const ttl = Math.max(2000, args.interval * 1000 - 2000) // a page polling every interval always gets a fresh read
  const snap = { b: null, sig: '', at: 0, error: '', error_at: '' }
  let inflight = null
  let port = args.port
  const binFor = name => {
    const rec = snap.b?.plugins.find(p => p.name === name && p.state === 'ok')
    const c = rec && candidates(name, args).find(x => x.label === rec.launcher)
    return c ? c.argv : null
  }
  const instance = `${process.pid} ${started}` // tells an open page that another server answers now
  // Replacing this server with a newer installed one. Off for a development checkout and with --bin (a test build).
  const install = Object.keys(args.bins).length ? null : installOf(HERE)
  let update = null // { version, state: 'waiting' | 'restarting' | 'failed' }
  let next = null // the new server's process while it is being started
  const failed = new Set() // versions that did not start: never tried again by this process
  const control = createControl({ getBundle: () => snap.b, binFor, refresh: () => refresh(true), getPort: () => port, log, holding: () => (update?.state === 'restarting' ? `index-status is restarting into ${update.version}; try again in a moment` : '') })

  // One read at a time, shared by every page and request that asks for it.
  let again = false
  const refresh = (force = false) => { if (inflight) { if (force) again = true; return inflight } return start() }
  const start = () => (inflight = (async () => {
    const t0 = Date.now()
    try {
      const b = await collect(args)
      const sig = signature(b)
      if (sig !== snap.sig) log(`read ${b.indexes.length} indexes in ${Date.now() - t0} ms: ${snap.sig ? 'changed' : 'first read'} (${sig})`)
      Object.assign(snap, { b, sig, at: Date.now(), error: '', error_at: '' })
    } catch (e) {
      Object.assign(snap, { at: Date.now(), error: String(e && e.message || e).split('\n')[0], error_at: new Date().toISOString() })
      log(`ERROR reading the indexes: ${e && e.stack || e}`)
    } finally { inflight = null; if (again) { again = false; refresh() } }
  })())
  const fresh = () => (Date.now() - snap.at >= ttl ? refresh() : inflight || Promise.resolve())

  const send = (res, code, type, body) => {
    res.writeHead(code, { 'content-type': type, 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', 'referrer-policy': 'no-referrer' })
    res.end(body)
  }
  const server = http.createServer(async (req, res) => {
    try {
      // Only this machine's own browser, by name: refuses pages elsewhere that point a hostname at 127.0.0.1.
      const host = String(req.headers.host || '')
      if (host !== `127.0.0.1:${port}` && host !== `localhost:${port}`) return send(res, 403, 'text/plain', 'index-status: wrong Host header\n')
      const url = new URL(req.url, `http://${host}`)
      if (url.pathname === '/api' || url.pathname.startsWith('/api/')) return control.handle(req, res, url)
      if (req.method !== 'GET' && req.method !== 'HEAD') return send(res, 405, 'text/plain', 'index-status: GET only\n')
      if (url.pathname === '/health') return send(res, 200, 'application/json', JSON.stringify({ app: 'index-status', version: VERSION, pid: process.pid, port, started, scope: scopeOf(args), interval: args.interval, server: instance, selfUpdate: !!install, update }))
      if (url.pathname === '/state') {
        await fresh()
        return send(res, snap.b || snap.error ? 200 : 503, 'application/json', JSON.stringify({ sig: snap.sig, taken: snap.b?.taken || '', error: snap.error, error_at: snap.error_at, interval: args.interval }))
      }
      if (url.pathname === '/' || url.pathname === '/index.html') {
        await fresh()
        if (!snap.b) return send(res, 503, 'text/plain; charset=utf-8', `index-status: could not read the indexes: ${snap.error || 'no data yet'}\nLog: ${logPath(port)}\n`)
        return send(res, 200, 'text/html; charset=utf-8', renderHtml(snap.b, { sig: snap.sig, taken: snap.b.taken, interval: args.interval, error: snap.error, token: control.token, server: instance }))
      }
      if (url.pathname === '/page-data') {
        await fresh()
        if (!snap.b) return send(res, 503, 'application/json', JSON.stringify({ error: snap.error || 'no data yet' }))
        return send(res, 200, 'application/json', JSON.stringify({ ...toPage(snap.b), sig: snap.sig, busy: control.busy(), error: snap.error, error_at: snap.error_at }))
      }
      if (url.pathname === '/json') { await fresh(); return send(res, snap.b ? 200 : 503, 'application/json', JSON.stringify(snap.b)) }
      return send(res, 404, 'text/plain', 'index-status: not found\n')
    } catch (e) {
      log(`ERROR serving ${req.url}: ${e && e.stack || e}`)
      if (!res.headersSent) send(res, 500, 'text/plain; charset=utf-8', `index-status: ${e && e.message || e}\n`)
      else res.destroy()
    }
  })
  server.on('error', e => {
    if (update?.state === 'restarting') return // listenAgain handles it
    fail(e.code === 'EADDRINUSE' ? `port ${args.port} is already in use (index-status stop, or pass --port)` : `cannot listen on 127.0.0.1:${args.port}: ${e.message}`)
  })
  server.listen(args.port, '127.0.0.1', () => {
    port = server.address().port
    const url = `http://127.0.0.1:${port}/`
    process.stdout.write(`index-status: serving ${url} (pid ${process.pid}; Ctrl-C or index-status stop --port ${port} to stop)\n`)
    log(`listening on ${url}, version ${VERSION}, interval ${args.interval} s, start folder ${START}`)
    refresh() // the first page should not wait for a full read
    if (args.open) openFile(url)
    if (install) setInterval(checkUpdate, Math.min(args.interval, UPDATE_CHECK_S) * 1000)
  })

  async function checkUpdate() {
    if (update?.state === 'restarting') return
    const found = newerInstalled(install, VERSION)
    if (!found) { update = null; return }
    if (failed.has(found.version)) { update = { version: found.version, state: 'failed' }; return }
    // Running jobs are waited for, never stopped.
    if (!control.idle()) { if (control.running()) update = { version: found.version, state: 'waiting' }; return }
    update = { version: found.version, state: 'restarting' } // from here new jobs are refused
    try { await handover(found) } catch (e) { log(`ERROR handing over to ${found.version}: ${e && e.stack || e}`); await restore(found.version) }
  }

  const listenAgain = () => new Promise(resolve => {
    const no = e => { server.off('listening', yes); resolve(e) }
    const yes = () => { server.off('error', no); resolve(null) }
    server.once('error', no).once('listening', yes)
    server.listen(port, '127.0.0.1')
  })

  // The new server did not come up: serve again with this one. Gives way only to another index-status.
  async function restore(version) {
    failed.add(version)
    if (next && next.exitCode === null && next.signalCode === null) {
      const gone = new Promise(r => next.once('exit', r))
      if (next.kill('SIGKILL')) await gone
    }
    next = null
    while (!server.listening && await listenAgain()) {
      if ((await probe(port)).state === 'ours') { log(`another index-status serves port ${port}: leaving`); control.shutdown(); process.exit(0) }
      await sleep(1000)
    }
    update = { version, state: 'failed' }
    log(`${version} did not start; still serving ${VERSION}`)
  }

  // Same arguments, port and launch folder, run by the new version's script. The token is new and stays in memory.
  async function handover(found) {
    log(`handing over to ${found.version}`)
    const argv = []
    for (let i = 2; i < process.argv.length; i++) {
      if (process.argv[i] === '--port') i++
      else if (!['serve', '--serve', '--foreground', '--open'].includes(process.argv[i])) argv.push(process.argv[i])
    }
    server.close()
    server.closeAllConnections?.()
    const fd = fs.openSync(logPath(port), 'a', 0o600)
    const env = process.env.CLAUDE_PLUGIN_ROOT ? { ...process.env, CLAUDE_PLUGIN_ROOT: found.root } : process.env
    try {
      next = spawn(process.execPath, [found.script, ...argv, '--port', String(port), '--serve', '--foreground'], { cwd: isDir(START) ? START : os.homedir(), env, detached: true, stdio: ['ignore', fd, fd], windowsHide: true })
    } finally { fs.closeSync(fd) }
    const child = next
    let gone = false
    child.on('error', () => { gone = true })
    child.on('exit', () => { gone = true })
    for (const end = Date.now() + HANDOVER_LISTEN_MS; !gone && Date.now() < end; await sleep(200)) {
      const p = await probe(port)
      if (p.state !== 'ours' || p.info.pid !== child.pid) continue
      // Listening is not enough: it must be able to hand out the page.
      if (await pageAnswers(port, HANDOVER_PAGE_MS) && !gone) {
        log(`${found.version} serves port ${port} (pid ${child.pid}): leaving`)
        child.unref()
        control.shutdown()
        process.exit(0)
      }
      break
    }
    await restore(found.version)
  }

  const quit = sig => { log(`stopping on ${sig}`); next?.kill('SIGTERM'); control.shutdown(); server.close(); process.exit(0) }
  process.on('SIGTERM', () => quit('SIGTERM'))
  process.on('SIGINT', () => quit('SIGINT'))
}

const sleep = ms => new Promise(r => setTimeout(r, ms))
const tail = (file, n = 15) => { try { return fs.readFileSync(file, 'utf8').trimEnd().split('\n').slice(-n).join('\n') } catch { return '(no log)' } }

// Starts a server as a detached process that outlives this command and waits until it answers: { pid } or { error }.
async function startDetached(argv, port, cwd, env = process.env) {
  const lp = logPath(port)
  fs.writeFileSync(lp, '')
  const fd = fs.openSync(lp, 'a')
  const child = spawn(process.execPath, [fileURLToPath(import.meta.url), ...argv, '--serve', '--foreground'], { cwd: cwd && isDir(cwd) ? cwd : os.homedir(), env, detached: true, stdio: ['ignore', fd, fd], windowsHide: true })
  fs.closeSync(fd)
  let exited = null
  child.on('exit', code => { exited = code ?? -1 })
  child.on('error', () => { exited = -1 })
  child.unref()
  for (let i = 0; i < 60; i++) {
    await sleep(250)
    if (exited !== null) return { error: `the server exited at once (code ${exited}). Log ${lp}:\n${tail(lp)}` }
    const q = await probe(port)
    if (q.state === 'ours' && q.info.pid === child.pid) return { pid: child.pid }
  }
  try { process.kill(child.pid) } catch { /* already gone */ }
  return { error: `the server did not answer on http://127.0.0.1:${port}/ within 15 s. Log ${lp}:\n${tail(lp)}` }
}

// ---- replacing a server of an older version ---------------------------------------------------------------------

// A server this version should take over: older, unable to replace itself (1.6.0 and later can), and not a test
// build (--bin). Returns its parsed scope, else null.
function replaceable(info) {
  if (!VERSION || !info.version || cmpVersion(VERSION, info.version) <= 0 || info.selfUpdate === true) return null
  return scopeOfRunning(info)
}

// The parsed scope of a server these commands may stop: it reports a usable pid and is not a test build (--bin).
function scopeOfRunning(info) {
  if (!Number.isInteger(info.pid) || info.pid <= 1) return null
  try {
    const scope = JSON.parse(info.scope)
    return scope && !Object.keys(scope.bins || {}).length ? scope : null
  } catch { return null }
}

// The jobs a server's dashboard is running, by name ('' when none); null when it does not say. Jobs an indexer
// runs by itself (source "status") do not depend on the server.
function dashboardJobs(port) {
  return new Promise(resolve => {
    const req = http.get({ host: '127.0.0.1', port, path: '/page-data', timeout: BUSY_TIMEOUT_MS }, res => {
      let body = ''
      res.setEncoding('utf8')
      res.on('data', c => { body += c })
      res.on('error', () => resolve(null))
      res.on('end', () => {
        // Before 0.4.0 there is no such route and there are no jobs; 503 means nothing was ever read, so none was started.
        if (res.statusCode === 404 || res.statusCode === 503) return resolve('')
        try {
          const { busy } = JSON.parse(body)
          if (Array.isArray(busy)) return resolve(busy.filter(j => j.source === 'dashboard').map(j => j.job).join(', '))
        } catch { /* not the page data */ }
        resolve(null)
      })
    })
    req.on('timeout', () => { req.destroy(); resolve(null) })
    req.on('error', () => resolve(null))
  })
}

// Stops the server that reported `info` on `port` and starts this version there with its options. Resolves
// { done: 'replaced' | 'left' | 'failed', text }, or null when there is nothing to do.
async function replaceServer(port, info, list, args) {
  const scope = replaceable(info)
  if (!scope) return null
  try { process.kill(info.pid, 0) } catch { return null } // another user's, or not on this system
  const mine = list?.find(p => p.pid === info.pid)
  if (list && !mine) return null // the pid it reports does not run index-status
  const was = `the ${info.version} server on port ${port}`
  const jobs = await dashboardJobs(port)
  if (jobs !== '') return { done: 'left', text: `${was} ${jobs === null ? 'did not say whether a job is running' : `is running a job (${jobs})`}, so it was not replaced by ${VERSION}; the next session start tries again.` }
  const next = successor(info, scope, mine?.cmd || '', logPath(port), args)
  const again = await probe(port)
  if (again.state !== 'ours' || again.info.pid !== info.pid) return null // someone else replaced or stopped it
  try { process.kill(info.pid, 'SIGTERM') } catch (e) { return e.code === 'ESRCH' ? null : { done: 'left', text: `cannot stop ${was} (pid ${info.pid}): ${e.message}` } }
  let state = 'ours'
  for (let i = 0; i < 40 && state !== 'free'; i++) { await sleep(125); state = (await probe(port)).state }
  const started = state === 'free' ? await startDetached([...next.argv, '--port', String(port)], port, next.cwd, next.env) : { error: `pid ${info.pid} still holds the port after 5 s` }
  if (started.pid) return { done: 'replaced', text: `replaced ${was} with ${VERSION}: http://127.0.0.1:${port}/ (pid ${started.pid}). Reload an open page.` }
  const now = await probe(port)
  if (now.state === 'ours' && now.info.pid !== info.pid && cmpVersion(VERSION, now.info.version) <= 0) return null // started by another run
  return { done: 'failed', text: `could not replace ${was} with ${VERSION}: ${started.error}\nStart it with: /index-status:index-status serve --port ${port}` }
}

// The hook's command at a start: every running server of an older version is replaced. A detached copy of this
// command does the work, so a hook that is cancelled never leaves a server stopped and not started again.
async function upgradeServers(args) {
  if (!args.foreground) {
    const worker = spawn(process.execPath, [fileURLToPath(import.meta.url), 'upgrade', '--foreground'], { detached: true, stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true })
    let out = ''
    worker.stdout.on('data', c => { out += c })
    await new Promise(resolve => { worker.on('close', resolve); worker.on('error', resolve) })
    await print(out)
    return
  }
  const list = await processes()
  for (const port of candidatePorts(list, DEFAULT_PORT)) {
    const p = await probe(port)
    if (p.state !== 'ours') continue
    const r = await replaceServer(port, p.info, list, { ...args, given: new Set() })
    if (r) await print(`index-status: ${r.text}\n`)
  }
}

// The hook's command when the plugin is disabled or uninstalled: its servers are stopped, a busy one is left.
// The session gives this about a second, so a detached copy does the work and nothing waits for it.
async function retireServers(args) {
  if (!args.foreground) {
    spawn(process.execPath, [fileURLToPath(import.meta.url), 'retire', '--foreground'], { detached: true, stdio: 'ignore', windowsHide: true }).unref()
    return
  }
  const list = await processes()
  for (const port of candidatePorts(list, DEFAULT_PORT)) {
    const p = await probe(port)
    if (p.state !== 'ours' || !scopeOfRunning(p.info) || (list && !list.some(x => x.pid === p.info.pid))) continue
    if (await dashboardJobs(port) !== '') continue
    const again = await probe(port)
    if (again.state !== 'ours' || again.info.pid !== p.info.pid) continue
    try { process.kill(p.info.pid, 'SIGTERM') } catch { /* gone, or another user's */ }
  }
}

async function serveBackground(args) {
  if (args.port === 0) fail('--port 0 needs --foreground (the URL would not be known)')
  const url = `http://127.0.0.1:${args.port}/`
  const p = await probe(args.port)
  if (p.state === 'other') fail(`port ${args.port} is used by another program (${p.why}); pass --port`)
  if (p.state === 'ours') {
    const r = replaceable(p.info) ? await replaceServer(args.port, p.info, await processes(), args) : null
    if (r?.done === 'failed') fail(r.text)
    process.stdout.write(`${url}\n`)
    if (r) process.stderr.write(`index-status: ${r.text}\n`)
    else {
      process.stderr.write(`index-status: already running (pid ${p.info.pid}, version ${p.info.version || '?'}, since ${p.info.started})\n`)
      if (p.info.scope !== scopeOf(args)) process.stderr.write(`index-status: that server was started with other options; it keeps them. To change: index-status stop --port ${args.port}, then serve again.\n`)
      const older = p.info.version && VERSION && cmpVersion(VERSION, p.info.version) > 0
      if (p.info.update?.state === 'failed') process.stderr.write(`index-status: it could not start ${p.info.update.version} and keeps running ${p.info.version}; see ${logPath(args.port)}, or stop and serve again.\n`)
      else if (p.info.update) process.stderr.write(`index-status: ${p.info.update.version} is installed; it restarts itself when no job is running.\n`)
      else if (older && p.info.selfUpdate) process.stderr.write(`index-status: that server runs version ${p.info.version}; it restarts itself into an installed newer version when no job is running.\n`)
      else if (p.info.version && VERSION && p.info.version !== VERSION) process.stderr.write(`index-status: that server runs version ${p.info.version}, this is ${VERSION}; stop and serve again to ${older ? 'upgrade' : 'change'} it.\n`)
    }
    if (args.open) openFile(url)
    return 0
  }
  const argv = process.argv.slice(2).filter(a => !['serve', '--serve', '--open'].includes(a))
  const started = await startDetached(argv, args.port, START)
  if (started.error) fail(started.error)
  process.stdout.write(`${url}\n`)
  process.stderr.write(`index-status: started (pid ${started.pid}); log ${logPath(args.port)}; stop with: index-status stop${args.port === DEFAULT_PORT ? '' : ` --port ${args.port}`}\n`)
  if (args.open) openFile(url)
  return 0
}

async function stopServer(args) {
  const p = await probe(args.port)
  if (p.state === 'free') { process.stdout.write(`index-status: no server on port ${args.port}\n`); return 0 }
  if (p.state === 'other') fail(`port ${args.port} is held by another program (${p.why}); not stopping it`)
  try { process.kill(p.info.pid, 'SIGTERM') } catch (e) { fail(`cannot stop pid ${p.info.pid}: ${e.message}`) }
  for (let i = 0; i < 40; i++) {
    await sleep(125)
    if ((await probe(args.port)).state === 'free') { process.stdout.write(`index-status: stopped the server on port ${args.port} (pid ${p.info.pid})\n`); return 0 }
  }
  fail(`pid ${p.info.pid} still answers on port ${args.port} after 5 s`)
}

async function main() {
  const args = parseArgs(process.argv.slice(2))
  if (args.mode === 'serve' && args.foreground) return serveForeground(args) // runs until stopped
  if (args.mode === 'serve') process.exit(await serveBackground(args))
  if (args.mode === 'stop') process.exit(await stopServer(args))
  if (args.mode === 'upgrade' || args.mode === 'retire') {
    process.stdout.on('error', () => {}) // whoever ran it stopped waiting
    try { await (args.mode === 'upgrade' ? upgradeServers : retireServers)(args) } catch (e) { await print(`index-status: ${args.mode}: ${e && e.message || e}\n`) }
    process.exit(0) // never a failed session
  }
  const b = await collect(args)
  if (args.mode === 'json') await print(JSON.stringify(b, null, 2) + '\n')
  else if (args.mode === 'html') {
    const out = path.resolve(args.out || path.join(os.tmpdir(), 'index-status.html'))
    fs.writeFileSync(out, renderHtml(b))
    await print(out + '\n')
    if (args.open) openFile(out)
  } else await print(renderText(b, { all: args.all }) + '\n')
  process.exit(b.indexes.some(i => i.state === 'fail') ? 1 : 0)
}

await main()
