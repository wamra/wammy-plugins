// Which repositories have a code-index or specs-index database. The answer must not depend on the folder the
// dashboard was started from, so it is the union of: each tool's own registry (`<tool> repos --json`), a bounded
// walk of the home folder, the project folders Claude Code knows, and what the caller names (--root, --scan, the
// current folder). Only stat and readdir are used here: a database is never opened (some are cloud-evicted files).
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawn } from 'node:child_process'
import { fileURLToPath } from 'node:url'

export const DEFAULT_DB = { 'code-index': '{root}/.index/code.db', 'specs-index': '{root}/.index/specs.db' }
export const WALK_DEPTH = 5
export const WALK_DEADLINE_MS = 30_000
export const WALK_STALL_MS = 5_000
const WALK_PARALLEL = 32
const SKIP = new Set(['node_modules', 'Library', 'vendor', 'target'])
// macOS guards these home folders with a privacy prompt: opening one from a background process can block for good.
const MAC_PROTECTED = new Set(['Desktop', 'Documents', 'Downloads', 'Movies', 'Music', 'Pictures'])
export const SOURCES = [['registry', 'tool registry'], ['walk', 'home walk'], ['claude', 'Claude Code projects'], ['root', '--root'], ['scan', '--scan'], ['cwd', 'start folder']]

export const claudeDir = () => process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude')
// Claude Code keeps .claude.json inside CLAUDE_CONFIG_DIR when that is set, else in the home folder.
export const claudeJsonPath = () => path.join(process.env.CLAUDE_CONFIG_DIR || os.homedir(), '.claude.json')

const isFile = p => { try { return fs.statSync(p).isFile() } catch { return false } }
const realDir = p => { try { const r = fs.realpathSync.native(p); return fs.statSync(r).isDirectory() ? r : '' } catch { return '' } }
export const realOr = p => { try { return fs.realpathSync.native(p) } catch { return path.resolve(p) } }

// The database of the repository at root, from a tool's paths.db setting: a bare file name lives in <root>/.index,
// anything else is a path with {root} and ~ expanded, relative to root.
export function dbPathFor(template, root) {
  if (!/[\\/~]|\{root\}/.test(template)) return path.join(root, '.index', template)
  let t = template.split('{root}').join(root)
  if (t === '~' || t.startsWith('~/')) t = path.join(os.homedir(), t.slice(1))
  return path.resolve(root, t)
}

// The part of a template below the repository ('.index/code.db'), or '' when the database is not inside it (then a
// walk cannot find repositories by it).
function inRepo(template) {
  if (!/[\\/~]|\{root\}/.test(template)) return `.index/${template}`
  if (template.startsWith('{root}/') || template.startsWith('{root}\\')) return template.slice(7)
  return /^([~\\/]|[A-Za-z]:|\{root\})/.test(template) ? '' : template
}

// One walk for all tools. Hidden folders, dependency folders and symlinks are not entered; the database itself may
// sit in a hidden folder, which is found by name among the entries of its repository.
export async function walkHome(templates, { home = os.homedir(), depth = WALK_DEPTH, deadlineMs = WALK_DEADLINE_MS, platform = process.platform, onFound, onProgress } = {}) {
  const wanted = Object.entries(templates).map(([tool, t]) => [tool, inRepo(t)]).filter(([, rel]) => rel)
  const found = Object.fromEntries(Object.keys(templates).map(t => [t, []]))
  const queue = [[home, 0]]
  let stopped = false
  async function visit([dir, at]) {
    let entries
    try { entries = await fs.promises.readdir(dir, { withFileTypes: true }) } catch { return }
    const names = new Set(entries.map(e => e.name))
    for (const [tool, rel] of wanted) {
      if (!names.has(rel.split(/[\\/]/)[0])) continue
      try { if ((await fs.promises.stat(path.join(dir, rel))).isFile()) { found[tool].push(dir); onFound?.(tool, dir) } } catch { /* no database */ }
    }
    if (at >= depth) return
    const guarded = at === 0 && platform === 'darwin'
    for (const e of entries) {
      if (!e.isDirectory() || e.name.startsWith('.') || SKIP.has(e.name) || (guarded && MAC_PROTECTED.has(e.name))) continue
      queue.push([path.join(dir, e.name), at + 1])
    }
  }
  let timer
  const all = new Promise(resolve => {
    let active = 0
    const pump = () => {
      while (!stopped && queue.length && active < WALK_PARALLEL) {
        active++
        visit(queue.pop()).finally(() => { active--; onProgress?.(); pump() })
      }
      if (!active && !queue.length) resolve(true)
    }
    pump()
  })
  const late = new Promise(resolve => { timer = setTimeout(() => resolve(false), deadlineMs) })
  const complete = await Promise.race([all, late])
  stopped = true
  clearTimeout(timer)
  return { found, complete }
}

// walkHome in a child process. A readdir blocked in the kernel holds one of Node's few file threads for good, and no
// timer in the same process can free it; a child can be killed. It reports each repository as it finds it, so a
// stuck or slow walk still returns what it saw. It is killed when it goes quiet for stallMs or runs past the deadline.
export function walkIsolated(templates, { home = os.homedir(), depth = WALK_DEPTH, deadlineMs = WALK_DEADLINE_MS, stallMs = WALK_STALL_MS, script = fileURLToPath(import.meta.url) } = {}) {
  const found = Object.fromEntries(Object.keys(templates).map(t => [t, []]))
  return new Promise(resolve => {
    let child, stall, hard, buffer = '', settled = false
    const finish = complete => {
      if (settled) return
      settled = true
      clearTimeout(stall)
      clearTimeout(hard)
      // Not waited for: a process blocked in the kernel may take a while to die.
      child?.kill('SIGKILL')
      child?.stdout?.destroy()
      child?.unref()
      resolve({ found, complete })
    }
    const alive = () => { clearTimeout(stall); stall = setTimeout(finish, stallMs, false) }
    const read = line => {
      let m
      try { m = JSON.parse(line) } catch { return }
      if (m.tool && found[m.tool]) found[m.tool].push(m.dir)
      else if (typeof m.done === 'boolean') finish(m.done)
    }
    try {
      child = spawn(process.execPath, [script, 'walk', JSON.stringify({ templates, home, depth, deadlineMs })], { stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true })
    } catch { return finish(false) }
    child.on('error', () => finish(false))
    child.on('close', () => finish(false))
    child.stdout.setEncoding('utf8')
    child.stdout.on('data', chunk => {
      alive()
      const lines = (buffer + chunk).split('\n')
      buffer = lines.pop()
      lines.forEach(read)
    })
    hard = setTimeout(finish, deadlineMs + stallMs, false)
    alive()
  })
}

async function walkChild({ templates, home, depth, deadlineMs }) {
  const say = m => process.stdout.write(JSON.stringify(m) + '\n')
  // Ends itself when the parent is gone and so cannot kill it.
  setTimeout(() => process.kill(process.pid, 'SIGKILL'), deadlineMs * 2).unref()
  let ticked = 0
  const { complete } = await walkHome(templates, {
    home, depth, deadlineMs,
    onFound: (tool, dir) => say({ tool, dir }),
    onProgress: () => { if (Date.now() - ticked >= 200) { ticked = Date.now(); say({}) } }
  })
  // exit() would wait for a blocked file thread.
  process.stdout.write(JSON.stringify({ done: complete }) + '\n', () => process.kill(process.pid, 'SIGKILL'))
}

// The last walk is kept on disk, so a walk cut short (a cold disk) does not lose repositories found before.
export function cacheFile(env = process.env, platform = process.platform, home = os.homedir()) {
  const xdg = env.XDG_CACHE_HOME
  const base = xdg && path.isAbsolute(xdg) ? xdg
    : platform === 'win32' ? env.LOCALAPPDATA || path.join(home, 'AppData', 'Local')
      : platform === 'darwin' ? path.join(home, 'Library', 'Caches') : path.join(home, '.cache')
  return path.join(base, 'index-status', 'discovery.json')
}

const CACHE_SCHEMA = 'discovery-cache/1'

// Temporary file and rename, so a reader never sees half a file. A cache that cannot be written is not an error.
function writeAtomic(file, text) {
  const tmp = `${file}.${process.pid}.${Math.random().toString(36).slice(2)}.tmp`
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 })
    fs.writeFileSync(tmp, text, { mode: 0o600, flag: 'wx' })
    fs.renameSync(tmp, file)
  } catch { try { fs.rmSync(tmp, { force: true }) } catch { /* nothing to remove */ } }
}

// Saves what walkHome found and, when it was cut short, adds the saved repositories whose database still exists.
// The result counts as complete when the walk finished, or when every tool was filled from a walk that had.
export function rememberWalk(templates, walked, { home = os.homedir(), file = cacheFile() } = {}) {
  let saved = {}
  try {
    const j = JSON.parse(fs.readFileSync(file, 'utf8'))
    if (j?.schema === CACHE_SCHEMA && j.home === home && j.tools) saved = j.tools
  } catch { /* no cache yet, or an unreadable one */ }
  const found = {}
  const tools = { ...saved } // a run with --only keeps what is saved about the other tools
  let complete = true
  for (const [name, template] of Object.entries(templates)) {
    const old = saved[name]?.template === template && Array.isArray(saved[name].roots) ? saved[name] : null
    const kept = walked.complete || !old ? [] : old.roots.filter(r => typeof r === 'string' && isFile(dbPathFor(template, r)))
    found[name] = [...new Set([...walked.found[name], ...kept])]
    const whole = walked.complete || old?.complete === true
    tools[name] = { template, roots: found[name], complete: whole }
    complete &&= whole
  }
  writeAtomic(file, JSON.stringify({ schema: CACHE_SCHEMA, home, tools }))
  return { found, complete }
}

export function claudeProjects() {
  try { return Object.keys(JSON.parse(fs.readFileSync(claudeJsonPath(), 'utf8')).projects || {}) } catch { return [] }
}

function scanDirs(scans) {
  const out = []
  for (const base of scans) {
    out.push(base)
    let kids = []
    try { kids = fs.readdirSync(base, { withFileTypes: true }) } catch { /* skip */ }
    for (const k of kids) if (k.isDirectory() && !k.name.startsWith('.')) out.push(path.join(base, k.name))
  }
  return out
}

// tools: {name: {template, registry: [{root, db}] | null}}. walked: the result of walkHome, or null.
// Returns {name: {repos: [real paths, sorted], sources: {source: count}, registry: supported}}.
export function mergeRepos(tools, { walked, roots = [], scans = [], cwd = '' }) {
  const named = { claude: claudeProjects(), root: roots, scan: scanDirs(scans), cwd: cwd ? [cwd] : [] }
  const out = {}
  for (const [name, tool] of Object.entries(tools)) {
    const repos = new Set()
    const sources = {}
    const take = (source, dirs, db) => {
      const mine = new Set()
      for (const d of dirs) {
        const r = realDir(d)
        if (r && isFile(db ? db(d) : dbPathFor(tool.template, r))) { mine.add(r); repos.add(r) }
      }
      sources[source] = mine.size
    }
    const reg = new Map((tool.registry || []).map(e => [e.root, e.db]))
    take('registry', [...reg.keys()], d => reg.get(d))
    take('walk', walked?.found[name] || [])
    for (const [source, dirs] of Object.entries(named)) take(source, dirs)
    out[name] = { repos: [...repos].sort(), sources, registry: !!tool.registry }
  }
  return out
}

if (process.argv[2] === 'walk' && process.argv[1] && realOr(process.argv[1]) === realOr(fileURLToPath(import.meta.url))) walkChild(JSON.parse(process.argv[3]))
