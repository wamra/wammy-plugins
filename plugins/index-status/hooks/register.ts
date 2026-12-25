import type { EngineInterface, Register } from 'claude-code'

// The version this module shipped with. It also makes the module differ from one release to the next.
export const VERSION = '1.10.0'
// Both commands work in a detached process of their own, so giving up on one never leaves a server half replaced.
const UPGRADE_TIMEOUT_MS = 90_000
const RETIRE_TIMEOUT_MS = 1_000 // session.end has about 1.5 s for everything

const script = ($: EngineInterface, command: string, timeoutMs: number) =>
  $.process.run(['node', `${$.plugin.root}/scripts/index-status.mjs`, command], { timeoutMs })

// `upgrade` replaces only servers older than this plugin, so a start with nothing older prints nothing.
async function replaceOldServers($: EngineInterface) {
  try {
    const said = (await script($, 'upgrade', UPGRADE_TIMEOUT_MS)).stdout.split('\n').filter(l => l.startsWith('index-status: '))
    if (said.length) $.ui.toast(said.join(' · '), { timeoutMs: 10_000 })
  } catch {
    // no node, or too slow: a session never fails over the dashboard
  }
}

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    const started = await next(e)
    void replaceOldServers($) // not awaited: the first prompt does not wait for it
    return started
  })

  // `unload` is raised only when the plugin is disabled or uninstalled, never by a reload or an update.
  on('session.end', async ($, e, next) => {
    if (e.reason === 'unload') await script($, 'retire', RETIRE_TIMEOUT_MS).catch(() => undefined)
    return next(e)
  })
}
