#!/usr/bin/env node
// End-to-end upgrade test of index-status with real `claude plugin` commands and `claude -p` sessions.
// scripts/e2e-upgrade.sh builds the kit and runs this inside macOS, Docker or the Windows VM.
//   node e2e-upgrade.mjs --kit DIR --out DIR [--claude PATH] [--ports A,B] [--guard] [--old V,V] [--kinds sessions,reload]
// The kit holds one plugin tree per folder: <version>/ for each old version, and new/.
// The model API is whatever ANTHROPIC_BASE_URL points at (Ollama's Anthropic-compatible API by default).
// Everything runs in a throwaway HOME and CLAUDE_CONFIG_DIR; only servers answering on the two test ports, which
// must be free at the start, are ever stopped. --guard also keeps the plugin's own upgrade/retire on those ports.
import { execFile, execFileSync, spawn } from 'node:child_process'
import fs from 'node:fs'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'

const opt = (name, fallback) => { const i = process.argv.indexOf(name); return i < 0 ? fallback : process.argv[i + 1] }
const KIT = path.resolve(opt('--kit'))
const OUT = path.resolve(opt('--out'))
const CLAUDE = opt('--claude', 'claude')
const [PORT_A, PORT_B] = opt('--ports', '7391,7392').split(',').map(Number)
const GUARD = process.argv.includes('--guard')
const OLD = opt('--old', '1.1.0,1.7.0').split(',')
const KINDS = opt('--kinds', 'sessions,reload').split(',')
const MODEL = process.env.E2E_MODEL || 'qwen3-4b-ct32k'
const WIN = process.platform === 'win32'
const ID = 'index-status@e2e'

const sleep = ms => new Promise(r => setTimeout(r, ms))
const versionOf = dir => JSON.parse(fs.readFileSync(path.join(dir, '.claude-plugin', 'plugin.json'), 'utf8')).version
const NEW = versionOf(path.join(KIT, 'new'))

const health = port => new Promise(resolve => {
  const req = http.get({ host: '127.0.0.1', port, path: '/health', timeout: 5000 }, res => {
    let body = ''
    res.on('data', c => { body += c })
    res.on('end', () => { try { resolve(JSON.parse(body)) } catch { resolve({ other: res.statusCode }) } })
  })
  req.on('timeout', () => { req.destroy(); resolve({ other: 'timeout' }) })
  req.on('error', e => resolve(e.code === 'ECONNREFUSED' ? null : { other: e.code }))
})

// The index-status processes on the test ports, from the operating system (not from the servers themselves).
function processList() {
  try {
    const text = WIN
      ? execFileSync('powershell', ['-NoProfile', '-NonInteractive', '-Command', `Get-CimInstance Win32_Process -Filter "Name='node.exe'" | ForEach-Object { "$($_.ProcessId) $($_.CommandLine)" }`], { encoding: 'utf8' })
      : execFileSync('ps', ['-axww', '-o', 'pid=,command='], { encoding: 'utf8' })
    return text.split(/\r?\n/).map(l => l.trim()).filter(l => l.includes('index-status.mjs') && new RegExp(`--port ${PORT_B}\\b|[\\\\/]e2e-ixs-`).test(l))
  } catch (e) { return [`process list failed: ${e.message.split('\n')[0]}`] }
}

// The marketplace is a git repository served over HTTP, so that claude clones it and installs from its cache as it
// does from GitHub (a marketplace added as a folder is used in place, and the plugin never moves).
function gitServer(dir, env) {
  const server = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://x')
    const child = spawn('git', ['http-backend'], { env: { ...env, GIT_PROJECT_ROOT: dir, GIT_HTTP_EXPORT_ALL: '1', PATH_INFO: url.pathname, QUERY_STRING: url.search.slice(1), REQUEST_METHOD: req.method,
      CONTENT_TYPE: req.headers['content-type'] || '', CONTENT_LENGTH: req.headers['content-length'] || '', HTTP_CONTENT_ENCODING: req.headers['content-encoding'] || '', GIT_PROTOCOL: req.headers['git-protocol'] || '' } })
    req.pipe(child.stdin)
    let head = Buffer.alloc(0), sent = false
    child.stdout.on('data', c => {
      if (sent) return res.write(c)
      head = Buffer.concat([head, c])
      const m = head.toString('latin1').match(/\r?\n\r?\n/)
      if (!m) return
      let status = 200
      for (const line of head.subarray(0, m.index).toString('latin1').split(/\r?\n/)) {
        const [, k, v] = line.match(/^([^:]+):\s*(.*)$/) || []
        if (k?.toLowerCase() === 'status') status = parseInt(v, 10)
        else if (k) res.setHeader(k, v)
      }
      res.writeHead(status)
      res.write(head.subarray(m.index + m[0].length))
      sent = true
    })
    child.on('close', () => res.end())
  })
  return new Promise(resolve => server.listen(0, '127.0.0.1', () => resolve(server)))
}

async function world(old, name) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'e2e-ixs-')))
  const out = path.join(OUT, name)
  const [home, market, tmp, work] = ['home', 'market', 'tmp', 'work'].map(n => path.join(root, n))
  for (const d of [out, home, market, tmp, work]) fs.mkdirSync(d, { recursive: true })

  // Nothing of the calling session (or of a real dashboard setup) is inherited.
  const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(CLAUDE|ANTHROPIC|INDEX_STATUS|XDG_)/i.test(k)))
  Object.assign(env, {
    HOME: home, USERPROFILE: home, LOCALAPPDATA: path.join(home, 'local'), CLAUDE_CONFIG_DIR: path.join(home, '.claude'),
    XDG_CONFIG_HOME: path.join(home, '.config'), XDG_CACHE_HOME: path.join(home, '.cache'), TMPDIR: tmp, TEMP: tmp, TMP: tmp,
    ANTHROPIC_BASE_URL: process.env.ANTHROPIC_BASE_URL || 'http://127.0.0.1:11434', ANTHROPIC_AUTH_TOKEN: 'ollama', ANTHROPIC_API_KEY: '',
    CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1', DISABLE_AUTOUPDATER: '1', DISABLE_TELEMETRY: '1',
    INDEX_STATUS_PORT: String(PORT_A),
  })
  if (GUARD) env.INDEX_STATUS_UPGRADE_PORTS = `${PORT_A},${PORT_B}`
  if (process.env.CLAUDE_CODE_GIT_BASH_PATH) env.CLAUDE_CODE_GIT_BASH_PATH = process.env.CLAUDE_CODE_GIT_BASH_PATH

  const log = []
  const run = (name, cmd, args, timeout = 600_000) => new Promise(resolve => {
    const t0 = Date.now()
    const child = execFile(cmd, args, { cwd: work, env, timeout, maxBuffer: 64 << 20, windowsHide: true }, (err, stdout, stderr) => {
      const r = { name, args, code: err ? err.code ?? String(err.signal) : 0, seconds: Math.round((Date.now() - t0) / 1000) }
      fs.writeFileSync(path.join(out, `${name}.out`), `${stdout}\n--- stderr ---\n${stderr}`)
      log.push(r)
      process.stdout.write(`  ${old} ${name}: exit ${r.code} in ${r.seconds} s\n`)
      resolve(r)
    })
    child.stdin.end()
  })
  const claude = async (name, args, timeout) => {
    const r = await run(name, CLAUDE, args, timeout)
    if (r.code !== 0) throw new Error(`claude ${args.join(' ')} failed (${r.code}), see ${path.join(out, name + '.out')}`)
    return r
  }
  const session = (name, prompt) => claude(name, ['-p', prompt, '--model', MODEL, '--max-turns', '2', '--tools', 'Read,Bash',
    '--allowedTools', 'Bash(node:*)', '--output-format', 'stream-json', '--verbose', '--include-hook-events', '--debug-file', path.join(out, `${name}.debug`)])
    .catch(e => {
      // A small model may use up its turns after the command has run; the servers are what is checked.
      if (!fs.readFileSync(path.join(out, `${name}.out`), 'utf8').includes('error_max_turns')) throw e
    })

  // One session that stays open, so /reload-plugins reaches the process the plugin was first loaded in.
  const live = () => {
    const file = path.join(out, 'live.out')
    const child = spawn(CLAUDE, ['-p', '--input-format', 'stream-json', '--output-format', 'stream-json', '--verbose', '--include-hook-events', '--model', MODEL, '--max-turns', '2',
      '--tools', 'Read,Bash', '--allowedTools', 'Bash(node:*)', '--debug-file', path.join(out, 'live.debug')], { cwd: work, env, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] })
    let text = '', results = 0, exited = null
    child.stdout.on('data', c => {
      text += c
      fs.appendFileSync(file, c)
      results = text.split('\n').slice(0, -1).filter(l => l.includes('"type":"result"')).length
    })
    child.stderr.on('data', c => fs.appendFileSync(file, c))
    child.on('exit', code => { exited = code ?? -1 })
    child.on('error', () => { exited = -1 })
    child.stdin.on('error', () => {})
    let sent = 0
    const send = async prompt => {
      const before = results, from = text.length
      child.stdin.write(JSON.stringify({ type: 'user', message: { role: 'user', content: prompt } }) + '\n')
      sent++
      process.stdout.write(`  ${old} live session <- ${prompt}\n`)
      for (const end = Date.now() + 600_000; results === before; await sleep(200)) {
        if (exited !== null || Date.now() > end) throw new Error(`the live session gave no result for ${prompt} (exit ${exited}), see ${file}`)
      }
      const last = text.slice(from).split('\n').filter(l => l.includes('"type":"result"')).at(-1)
      try { return String(JSON.parse(last).result ?? '') } catch { return '' }
    }
    const close = async () => {
      child.stdin.end()
      for (const end = Date.now() + 30_000; exited === null && Date.now() < end;) await sleep(200)
      if (exited === null) child.kill()
    }
    return { send, close }
  }

  const publish = (folder, message) => {
    const dest = path.join(market, 'plugins', 'index-status')
    fs.rmSync(dest, { recursive: true, force: true })
    fs.cpSync(path.join(KIT, folder), dest, { recursive: true })
    fs.mkdirSync(path.join(market, '.claude-plugin'), { recursive: true })
    fs.writeFileSync(path.join(market, '.claude-plugin', 'marketplace.json'), JSON.stringify({ name: 'e2e', owner: { name: 'e2e' }, plugins: [{ name: 'index-status', version: versionOf(dest), source: './plugins/index-status', description: 'e2e' }] }, null, 2))
    const git = (...a) => execFileSync('git', ['-C', market, '-c', 'user.name=e2e', '-c', 'user.email=e2e@example.invalid', '-c', 'core.autocrlf=false', ...a], { env, stdio: 'pipe' })
    if (!fs.existsSync(path.join(market, '.git'))) git('init', '-q')
    git('add', '-A')
    git('commit', '-qm', message)
  }
  const server = await gitServer(root, env)
  const marketUrl = `http://127.0.0.1:${server.address().port}/market/.git`
  return { root, out, env, log, run, claude, session, live, publish, server, marketUrl }
}

// kind 'sessions': every step is a new claude -p session. kind 'reload': one session stays open and reloads.
async function scenario(old, kind) {
  const ev = { old, new: NEW, kind, platform: `${process.platform}-${process.arch}`, ports: [PORT_A, PORT_B], snapshots: [], checks: [] }
  for (const port of [PORT_A, PORT_B]) if (await health(port)) throw new Error(`port ${port} is in use; this test needs both free and never stops what it did not start`)
  const w = await world(old, `${old}-${kind}`)
  let session = null
  const ours = new Set()
  const snapshot = async label => {
    const s = { label, at: new Date().toISOString(), [PORT_A]: await health(PORT_A), [PORT_B]: await health(PORT_B), processes: processList() }
    for (const p of [PORT_A, PORT_B]) if (s[p]?.pid) ours.add(s[p].pid)
    ev.snapshots.push(s)
    // A real dashboard install on this machine looks at every server it can list, test ones too.
    const foreign = s.processes.filter(l => !l.includes('e2e-ixs-') && !l.startsWith('process list failed'))
    if (foreign.length && !ev.checks.some(c => !c.ok && c.name.startsWith('no other'))) check('no other installation touched the test servers (rerun if this fails)', false, foreign.join(' | '))
    process.stdout.write(`  ${old} [${label}] ${[PORT_A, PORT_B].map(p => `${p}=${s[p] ? `${s[p].version || s[p].other} pid ${s[p].pid}` : 'free'}`).join('  ')}\n`)
    return s
  }
  const check = (name, ok, detail = '', knownGap = false) => {
    const gap = !ok && knownGap
    ev.checks.push({ name, ok: ok || gap, gap, detail })
    process.stdout.write(`  ${old} ${gap ? 'GAP ' : ok ? 'PASS' : 'FAIL'} ${name}${detail ? `: ${detail}` : ''}\n`)
  }
  const waitFor = async (ms, test) => { for (const end = Date.now() + ms; ; await sleep(500)) { if (await test()) return true; if (Date.now() > end) return false } }
  const options = info => { const s = JSON.parse(info?.scope || '{}'); return JSON.stringify([info?.interval, s.roots, s.scans, s.only]) }
  try {
    ev.claude = execFileSync(CLAUDE, ['--version'], { encoding: 'utf8', env: w.env }).trim()
    w.publish(old, `index-status ${old}`)
    await w.claude('marketplace-add', ['plugin', 'marketplace', 'add', w.marketUrl])
    await w.claude('install', ['plugin', 'install', ID])
    check(`${old} is installed into the plugin cache`, fs.existsSync(path.join(w.env.CLAUDE_CONFIG_DIR, 'plugins', 'cache', 'e2e', 'index-status', old)))
    const serveA = '/index-status:index-status serve --interval 8'
    const serveB = `/index-status:index-status serve --port ${PORT_B} --interval 7 --only session-index`
    if (kind === 'reload') {
      session = w.live()
      await session.send(serveA)
      await session.send(serveB)
    } else {
      await w.session('serve-default', serveA)
      await w.session('serve-second', serveB)
      await sleep(3000) // the sessions are over: what answers now survived them
    }
    const before = await snapshot('old servers')
    for (const p of [PORT_A, PORT_B]) check(`${old} serves port ${p} before the update`, before[p]?.version === old, JSON.stringify(before[p]?.version ?? before[p]))
    if (!before[PORT_A]?.pid || !before[PORT_B]?.pid) return ev

    w.publish('new', `index-status ${NEW}`)
    await w.claude('marketplace-update', ['plugin', 'marketplace', 'update', 'e2e'])
    await w.claude('update', ['plugin', 'update', ID])
    const updated = await snapshot('right after plugin update, no new session')
    // 1.6.0 and later restart themselves on a timer, so only for an older one is "unchanged" a promise.
    const selfUpdating = before[PORT_A].selfUpdate === true
    if (!selfUpdating) for (const p of [PORT_A, PORT_B]) check(`port ${p} unchanged by plugin update alone`, updated[p]?.pid === before[p].pid && updated[p]?.version === old, `pid ${before[p].pid} -> ${updated[p]?.pid}`)
    await sleep(30_000)
    const idle = await snapshot('30 s after plugin update, no new session')
    ev.selfUpdatedWithoutSession = [PORT_A, PORT_B].map(p => idle[p]?.version === NEW)
    if (!selfUpdating) for (const p of [PORT_A, PORT_B]) check(`port ${p} still unchanged 30 s later`, idle[p]?.pid === before[p].pid, `pid ${before[p].pid} -> ${idle[p]?.pid}`)

    if (kind === 'reload') ev.reload = await session.send('/reload-plugins')
    else await w.session('upgrade', 'Reply with the single word OK.')
    await waitFor(90_000, async () => (await health(PORT_A))?.version === NEW && (await health(PORT_B))?.version === NEW)
    await sleep(3000)
    const trigger = kind === 'reload' ? '/reload-plugins in the same session' : 'a new session'
    const after = await snapshot(`after ${trigger}`)
    for (const p of [PORT_A, PORT_B]) {
      check(`port ${p} answers ${NEW} after ${trigger}`, after[p]?.version === NEW, JSON.stringify(after[p]?.version ?? after[p]))
      check(`port ${p} has a new pid`, !!after[p]?.pid && after[p].pid !== before[p].pid, `${before[p].pid} -> ${after[p]?.pid}`)
      check(`port ${p} keeps its options`, !!after[p] && options(after[p]) === options(before[p]), `${options(before[p])} -> ${options(after[p])}`)
    }

    if (kind === 'reload') await session.send('/reload-plugins')
    else await w.session('again', 'Reply with the single word OK.')
    await sleep(15_000)
    const again = await snapshot('after a further ' + (kind === 'reload' ? 'reload' : 'session'))
    for (const p of [PORT_A, PORT_B]) check(`port ${p} pid unchanged by a further ${kind === 'reload' ? 'reload' : 'session'}`, !!after[p]?.pid && again[p]?.pid === after[p].pid, `${after[p]?.pid} -> ${again[p]?.pid}`)

    await w.claude('disable', ['plugin', 'disable', ID])
    if (kind === 'reload') await session.send('/reload-plugins')
    else await w.session('disabled', 'Reply with the single word OK.')
    await waitFor(20_000, async () => !(await health(PORT_A)) && !(await health(PORT_B)))
    const off = await snapshot(`after plugin disable and ${trigger}`)
    for (const p of [PORT_A, PORT_B]) check(`port ${p} stopped by disable and ${trigger}`, off[p] === null, off[p] ? `pid ${off[p].pid} still answers` : '', kind === 'sessions')
  } catch (e) {
    check('scenario ran to the end', false, e.message.split('\n')[0])
  } finally {
    await session?.close()
    for (const p of [PORT_A, PORT_B]) {
      const h = await health(p)
      if (h?.app === 'index-status' && Number.isInteger(h.pid)) ours.add(h.pid)
    }
    for (const pid of ours) try { process.kill(pid) } catch { /* gone */ }
    await waitFor(10_000, async () => !(await health(PORT_A)) && !(await health(PORT_B)))
    ev.commands = w.log
    w.server.close()
    w.server.closeAllConnections()
    for (const p of [PORT_A, PORT_B]) {
      try { fs.copyFileSync(path.join(w.env.TMPDIR, `index-status-${p}.log`), path.join(w.out, `server-${p}.log`)) } catch { /* none */ }
    }
    fs.writeFileSync(path.join(w.out, 'evidence.json'), JSON.stringify(ev, null, 2) + '\n')
    try { fs.rmSync(w.root, { recursive: true, force: true, maxRetries: 10, retryDelay: 500 }) } catch { /* still held on Windows */ }
  }
  return ev
}

const results = []
for (const old of OLD) for (const kind of KINDS) results.push(await scenario(old, kind))
fs.writeFileSync(path.join(OUT, 'evidence.json'), JSON.stringify(results, null, 2) + '\n')
const failed = results.flatMap(r => r.checks.filter(c => !c.ok).map(c => `${r.old} ${r.kind}: ${c.name} (${c.detail})`))
process.stdout.write(`E2E-EVIDENCE ${JSON.stringify(results.map(({ commands: _c, ...r }) => r))}\n`)
const gaps = results.flatMap(r => r.checks.filter(c => c.gap).map(c => `KNOWN GAP ${r.old} ${r.kind}: ${c.name} (${c.detail})`))
process.stdout.write(`${failed.length ? 'FAIL' : 'PASS'} e2e-upgrade ${process.platform}: ${results.flatMap(r => r.checks).length - failed.length - gaps.length} passed, ${failed.length} failed, ${gaps.length} known gaps\n${[...failed, ...gaps].join('\n')}\n`)
process.exit(failed.length ? 1 : 0)
