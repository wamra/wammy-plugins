// What `upgrade` and `serve` need to replace a dashboard server left running by an older version: where servers
// may be listening, and the options and launch folder of one. It never signals anything.
import { execFile } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'

// Win32_Process has the command line; its GetOwnerSid method tells this user's processes from the others (an
// elevated shell sees them all). One "pid command line" per line, in UTF-8.
const WINDOWS_LIST = `$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
$me = [System.Security.Principal.WindowsIdentity]::GetCurrent().User.Value
Get-CimInstance -ClassName Win32_Process -Filter "Name = '$($env:INDEX_STATUS_PS_NAME)'" |
  Where-Object { $_.CommandLine -like '*index-status.mjs*' } |
  ForEach-Object { if ((Invoke-CimMethod -InputObject $_ -MethodName GetOwnerSid).Sid -eq $me) { "$($_.ProcessId) $($_.CommandLine)" } }`

function windowsProcesses() {
  const shell = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe')
  const env = { ...process.env, INDEX_STATUS_PS_NAME: path.basename(process.execPath) }
  return new Promise(resolve => {
    execFile(shell, ['-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(WINDOWS_LIST, 'utf16le').toString('base64')], { env, timeout: 20_000, maxBuffer: 16 << 20, windowsHide: true }, (err, stdout) => {
      if (err) return resolve(null)
      resolve(String(stdout).split(/\r?\n/).flatMap(line => {
        const m = line.match(/^(\d+) (.*index-status\.mjs.*)$/)
        return m ? [{ pid: Number(m[1]), cmd: m[2].trim() }] : []
      }))
    })
  })
}

// This user's processes that run index-status.mjs, as [{ pid, cmd }]; null where they cannot be listed (no
// PowerShell, or no /proc and no ps), which is not the same as none.
export async function processes() {
  const uid = process.getuid?.()
  if (process.platform === 'linux') {
    let ids
    try { ids = fs.readdirSync('/proc').filter(n => /^\d+$/.test(n)) } catch { return null }
    return ids.flatMap(n => {
      try {
        if (fs.statSync(`/proc/${n}`).uid !== uid) return []
        const cmd = fs.readFileSync(`/proc/${n}/cmdline`, 'utf8').split('\0').join(' ').trim()
        return cmd.includes('index-status.mjs') ? [{ pid: Number(n), cmd }] : []
      } catch { return [] } // gone meanwhile
    })
  }
  if (process.platform === 'win32') return windowsProcesses()
  if (process.platform !== 'darwin') return null
  return new Promise(resolve => {
    execFile('/bin/ps', ['-axww', '-o', 'pid=,uid=,command='], { timeout: 5000, maxBuffer: 16 << 20 }, (err, stdout) => {
      if (err) return resolve(null)
      resolve(String(stdout).split('\n').flatMap(line => {
        const m = line.match(/^\s*(\d+)\s+(\d+)\s+(.*index-status\.mjs.*)$/)
        return m && Number(m[2]) === uid ? [{ pid: Number(m[1]), cmd: m[3] }] : []
      }))
    })
  })
}

const optionIn = (cmd, name) => cmd.match(new RegExp(`\\s${name}\\s+(\\d+)(?=\\s|$)`))?.[1]

// The ports to ask: those on the command lines of background servers, the default one and INDEX_STATUS_PORT.
// INDEX_STATUS_UPGRADE_PORTS (comma list) only ever narrows this: the tests use it to stay off real servers.
export function candidatePorts(list, defaultPort) {
  const ports = [defaultPort, Number(process.env.INDEX_STATUS_PORT)]
  for (const p of list || []) if (/\s--serve(\s|$)/.test(p.cmd)) ports.push(Number(optionIn(p.cmd, '--port') || 0))
  const only = process.env.INDEX_STATUS_UPGRADE_PORTS
  const allowed = only === undefined ? null : new Set(only.split(',').map(Number))
  return [...new Set(ports)].filter(p => Number.isInteger(p) && p > 0 && p <= 65535 && (!allowed || allowed.has(p)))
}

// The launch folder of a server that does not report it (1.2.0 and later): the start folder it wrote to its log.
function loggedStart(logFile, pid) {
  let text
  try { text = fs.readFileSync(logFile, 'utf8') } catch { return '' }
  const at = text.lastIndexOf(`(pid ${pid};`)
  return at < 0 ? '' : text.slice(at).match(/ listening on .*, start folder (.+)/)?.[1].trim() || ''
}

// The arguments and launch folder for the successor of the server that reported `info` on /health. Options in
// `args.given` (typed on this command line) win over the old server's; scope is the old server's parsed `scope`.
export function successor(info, scope, cmd, logFile, args) {
  const pick = (flag, mine, theirs) => (args.given.has(flag) ? mine : theirs)
  const argv = []
  for (const r of pick('--root', args.roots, scope.roots) || []) argv.push('--root', r)
  for (const s of pick('--scan', args.scans, scope.scans) || []) argv.push('--scan', s)
  const only = pick('--only', args.only, scope.only)
  if (only) argv.push('--only', only.join(','))
  const interval = pick('--interval', args.interval, info.interval ?? scope.interval)
  if (interval >= 5) argv.push('--interval', String(interval))
  if (args.given.has('--no-walk') || scope.noWalk || /\s--no-walk(\s|$)/.test(cmd)) argv.push('--no-walk')
  const timeout = pick('--timeout', args.timeout, optionIn(cmd, '--timeout'))
  if (timeout) argv.push('--timeout', String(timeout))
  if (args.given.has('--bin')) for (const [n, b] of Object.entries(args.bins)) argv.push('--bin', `${n}=${b}`)
  const env = { ...process.env }
  delete env.INDEX_STATUS_SCAN // the folders are on the command line now
  if (scope.noWalk === false) delete env.INDEX_STATUS_NO_WALK
  return { argv, env, cwd: scope.cwd || loggedStart(logFile, info.pid) }
}
