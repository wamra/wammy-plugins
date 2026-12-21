// Whether a newer version of this plugin has been installed since the server started. Only reads files.
import fs from 'node:fs'
import path from 'node:path'
import { claudeDir, realOr } from './discover.mjs'

export function cmpVersion(a, b) {
  const pa = a.split(/[.+-]/).map(s => (/^\d+$/.test(s) ? Number(s) : -1))
  const pb = b.split(/[.+-]/).map(s => (/^\d+$/.test(s) ? Number(s) : -1))
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const d = (pa[i] ?? -1) - (pb[i] ?? -1)
    if (d) return d
  }
  return 0
}

const readJson = p => { try { return JSON.parse(fs.readFileSync(p, 'utf8')) } catch { return null } }

// Where the copy in scriptsDir was installed: <plugins>/cache/<marketplace>/index-status/<version>. Null for any
// other place (a development checkout), which is never replaced.
export function installOf(scriptsDir) {
  const root = realOr(path.join(scriptsDir, '..'))
  for (const dir of [process.env.CLAUDE_CODE_PLUGIN_CACHE_DIR, path.join(claudeDir(), 'plugins')].filter(Boolean)) {
    const rel = path.relative(realOr(path.join(dir, 'cache')), root).split(path.sep)
    if (rel.length === 3 && rel[0] !== '..' && rel[1] === 'index-status') return { dir, market: rel[0] }
  }
  return null
}

// The highest version Claude Code has installed from the same marketplace, when it is higher than `current`:
// { version, root, script }, else null. Never a lower one.
export function newerInstalled(install, current) {
  const j = readJson(path.join(install.dir, 'installed_plugins.json'))
  const list = j?.version === 2 ? j.plugins?.[`index-status@${install.market}`] : null
  let best = null
  for (const e of Array.isArray(list) ? list : []) {
    if (typeof e?.installPath !== 'string') continue
    const version = readJson(path.join(e.installPath, '.claude-plugin', 'plugin.json'))?.version
    const script = path.join(e.installPath, 'scripts', 'index-status.mjs')
    if (typeof version !== 'string' || !fs.existsSync(script)) continue
    if (cmpVersion(version, best?.version || current) > 0) best = { version, root: e.installPath, script }
  }
  return best
}
