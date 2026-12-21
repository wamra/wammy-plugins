// Which indexed folders are copies of one project: the worktrees of one git repository (same common directory)
// and the clones of one origin (a clone of a local path follows that path's origin). Each folder gets
// {id, name, copy}. Only read-only git commands run, with a time limit, and the answers are cached, so a slow
// folder (a cloud-evicted one, say) is its own project until git answers and never holds up the page.
import { execFile } from 'node:child_process'
import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const GIT_TIMEOUT_MS = 5000
const DEADLINE_MS = 3000
const TTL_MS = 5 * 60_000
const PARALLEL = 8
const MAX_HOPS = 4

const waiting = []
let active = 0
async function git(dir, ...args) {
  if (active >= PARALLEL) await new Promise(resolve => waiting.push(resolve))
  else active++
  try {
    const env = { ...process.env, GIT_OPTIONAL_LOCKS: '0', GIT_TERMINAL_PROMPT: '0' }
    for (const k of ['GIT_DIR', 'GIT_WORK_TREE', 'GIT_COMMON_DIR', 'GIT_INDEX_FILE']) delete env[k]
    return await new Promise(resolve => execFile('git', ['-C', dir, ...args], { env, timeout: GIT_TIMEOUT_MS, killSignal: 'SIGKILL', windowsHide: true },
      (err, stdout) => resolve(err ? null : String(stdout))))
  } finally { const next = waiting.shift(); if (next) next(); else active-- }
}

const real = async p => { try { return await fs.promises.realpath(p) } catch { return path.resolve(p) } }

// An origin URL as host/path, so the ssh and https forms of one repository are equal; {local} for a path on disk.
export function parseOrigin(url) {
  const u = String(url || '').trim()
  if (!u) return null
  if (/^file:/i.test(u)) { try { return { local: fileURLToPath(u) } } catch { return { local: u.replace(/^file:\/*/i, '/') } } }
  const clean = p => p.replace(/\/+$/, '').replace(/\.git$/i, '').replace(/^\/+/, '')
  let m = /^[a-z][a-z0-9+.-]*:\/\/(?:[^@/]*@)?(\[[^\]]*\]|[^/:]*)(?::\d*)?(\/.*)?$/i.exec(u)
  if (!m) m = /^(?:[^@/\\]+@)?([^/\\:]{2,}):(?!\/\/)(.*)$/.exec(u) // scp form; one letter before the colon is a Windows drive
  if (!m) return { local: u }
  const rest = clean(m[2] || '')
  return { remote: `${m[1]}/${rest}`.toLowerCase(), name: rest.split('/').pop() || m[1], owner: rest.split('/').slice(-2, -1)[0] || '' }
}

// {key, name, owner, worktree} of the repository a folder is in, or null when it is in none.
async function identify(dir, hops = 0, seen = new Set()) {
  const out = await git(dir, 'rev-parse', '--git-dir', '--git-common-dir', '--show-prefix')
  if (out === null) return null
  const [gitDir, commonDir, prefix = ''] = out.split('\n').map(s => s.replace(/\r$/, ''))
  const own = await real(path.resolve(dir, gitDir)), common = await real(path.resolve(dir, commonDir))
  seen.add(common)
  const base = path.basename(common) === '.git' ? path.basename(path.dirname(common)) : path.basename(common).replace(/\.git$/i, '')
  let id = { key: `git:${common}`, name: base, owner: '' }
  const origin = parseOrigin(await git(dir, 'remote', 'get-url', 'origin'))
  if (origin?.remote) id = { key: `url:${origin.remote}`, name: origin.name, owner: origin.owner }
  else if (origin?.local && hops < MAX_HOPS) {
    const top = await git(dir, 'rev-parse', '--show-toplevel')
    const target = await real(path.resolve(top?.trim() || dir, origin.local.replace(/^~(?=$|\/)/, os.homedir())))
    const there = await identify(target, hops + 1, seen)
    if (there && !(there.key.startsWith('git:') && seen.has(there.key.slice(4)) && there.key.slice(4) === common)) id = there
    else if (!there) id = { key: `path:${target}`, name: path.basename(target).replace(/\.git$/i, ''), owner: '' }
  }
  // an indexed folder below the top of a repository is not a copy of the whole repository
  const sub = prefix.replace(/\/$/, '')
  if (hops === 0 && sub) id = { key: `${id.key}#${sub}`, name: `${id.name}/${sub}`, owner: id.owner }
  return { ...id, worktree: own !== common }
}

const cache = new Map() // folder -> {at, value, pending}
function lookup(dir) {
  let c = cache.get(dir)
  if (!c) cache.set(dir, c = { at: 0, value: undefined, pending: null })
  if (!c.pending && Date.now() - c.at >= TTL_MS) {
    c.pending = identify(dir).catch(() => null).then(v => { c.value = v; c.at = Date.now(); c.pending = null; return v })
  }
  // an old answer is used while it is renewed
  return c.value !== undefined ? Promise.resolve(c.value) : c.pending
}

const within = (p, root) => p === root || p.startsWith(root.endsWith(path.sep) ? root : root + path.sep)
export const TEMP_DIRS = [...new Set([os.tmpdir(), ...(process.platform === 'win32' ? [] : ['/tmp', '/private/tmp', '/var/folders', '/private/var/folders'])])]
const short = s => crypto.createHash('sha256').update(s).digest('hex').slice(0, 10)

// Sets `project` on every index of a folder (the session archive is not one).
export async function assignProjects(indexes, { deadlineMs = DEADLINE_MS, temp = TEMP_DIRS } = {}) {
  const list = indexes.filter(ix => ix.kind !== 'sessions' && ix.path)
  let timer
  const late = new Promise(resolve => { timer = setTimeout(resolve, deadlineMs, null) })
  const found = new Map(await Promise.all([...new Set(list.map(ix => ix.path))].map(async p => [p, await Promise.race([lookup(p), late])])))
  clearTimeout(timer)
  const temps = (await Promise.all(temp.map(async t => [t, await real(t)]))).flat()

  const projects = new Map() // key -> {name, owner, folders: path -> {last, worktree, temp}}
  for (const ix of list) {
    const id = found.get(ix.path) || { key: `dir:${ix.path}`, name: path.basename(ix.path), owner: '', worktree: false }
    let p = projects.get(id.key)
    if (!p) projects.set(id.key, p = { key: id.key, name: id.name, owner: id.owner, folders: new Map() })
    const f = p.folders.get(ix.path) || { last: 0, worktree: id.worktree, temp: temps.some(t => within(ix.path, t)) }
    f.last = Math.max(f.last, Date.parse(ix.last_index) || 0, Date.parse(ix.last_run?.finished) || 0)
    p.folders.set(ix.path, f)
  }
  const names = new Map()
  for (const p of projects.values()) names.set(p.name, (names.get(p.name) || 0) + 1)
  for (const p of projects.values()) {
    // main: not a worktree or temporary folder; the least nested first (copies usually sit under a helper folder), then one named like the repository, then the most recently indexed
    const repo = p.name.split('/')[0].toLowerCase()
    const named = ([dir]) => Number(path.basename(dir).toLowerCase() === repo)
    p.main = [...p.folders].filter(([, f]) => !f.worktree && !f.temp).sort((a, b) => a[0].split(path.sep).length - b[0].split(path.sep).length || named(b) - named(a) || b[1].last - a[1].last || a[0].localeCompare(b[0]))[0]?.[0]
    if (names.get(p.name) > 1) p.name = p.owner ? `${p.owner}/${p.name}` : `${p.name} (${path.basename(path.dirname([...p.folders.keys()].sort()[0]))})`
  }
  for (const ix of list) {
    const key = (found.get(ix.path) || { key: `dir:${ix.path}` }).key
    const p = projects.get(key), f = p.folders.get(ix.path)
    ix.project = { id: short(key), name: p.name, copy: f.temp ? 'temp' : f.worktree ? 'worktree' : p.main === ix.path ? 'main' : 'clone' }
  }
  return indexes
}
