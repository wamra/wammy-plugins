// Live mode, added only to the page that `index-status serve` hands out (LIVE is set just above this script).
// While the page is visible it asks its server every LIVE.interval seconds whether the indexes changed; when
// they did, it reloads, keeping the tab, the scroll position and the selected repository. It never reloads
// while the Control or Search area is open (control.js owns the page then): it remembers that the data moved
// and reloads when the reader goes back to Observe. A failing re-read or a server that stopped answering is
// shown in the header, never hidden behind the last good snapshot.
{
  const hm = d => d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', second: '2-digit' })
  const taken = new Date(LIVE.taken)
  const pill = document.createElement('span')
  pill.id = 'live'
  pill.setAttribute('role', 'status')
  pill.style.cssText = 'font-size:13px;font-weight:500;white-space:nowrap'
  const snap = document.getElementById('snap')
  snap.parentNode.insertBefore(pill, snap.nextSibling)
  const show = (kind, text) => { pill.textContent = text; pill.style.color = kind === 'bad' ? 'var(--red)' : kind === 'warn' ? 'var(--mut)' : 'var(--teal)' }

  // Put back what the reader had before the last automatic reload.
  let st = null
  try { st = JSON.parse(sessionStorage.getItem('ixs-live') || 'null'); sessionStorage.removeItem('ixs-live') } catch (e) { /* storage off */ }
  if (st && Date.now() - st.at < 15000) {
    if (st.repo) {
      const tr = document.querySelector(`#repos tr[data-r="${CSS.escape(st.repo)}"]`)
      if (tr && tr.getAttribute('aria-selected') !== 'true') tr.click()
    }
    requestAnimationFrame(() => scrollTo(0, st.y || 0))
  }

  let lastInput = 0, pressed = false, pending = false, failSince = 0, stale = false
  const inObserve = () => !window.ixsArea || window.ixsArea() === 'observe'
  for (const e of ['keydown', 'wheel', 'touchstart', 'pointerdown']) addEventListener(e, () => { lastInput = Date.now() }, { passive: true, capture: true })
  addEventListener('pointerdown', () => { pressed = true }, { capture: true })
  addEventListener('pointerup', () => { pressed = false }, { capture: true })

  // Reload only when the reader has left the page alone for a few seconds, so a drag or a click is not cut off.
  function reloadWhenIdle(why = 'New data') {
    if (pressed || Date.now() - lastInput < 6000) { show('warn', `● ${why}: refreshing when you pause`); setTimeout(() => reloadWhenIdle(why), 2000); return }
    try { sessionStorage.setItem('ixs-live', JSON.stringify({ at: Date.now(), y: scrollY, repo: document.querySelector('#repos tr[aria-selected="true"]')?.dataset.r || '' })) } catch (e) { /* storage off */ }
    location.reload()
  }

  async function poll() {
    if (document.hidden || pending) return
    try {
      const r = await fetch('state', { cache: 'no-store' })
      if (!r.ok) throw new Error(`HTTP ${r.status}`)
      const s = await r.json()
      failSince = 0
      if (s.sig && s.sig !== LIVE.sig) {
        if (!inObserve()) { stale = true; show('ok', `● Live · new data waits for Observe · checked ${hm(new Date())}`); return }
        pending = true; reloadWhenIdle(); return
      }
      stale = false
      if (s.error) show('bad', `✕ Re-reading the indexes failed at ${hm(new Date(s.error_at))}: ${s.error}`)
      else show('ok', `● Live · checked ${hm(new Date())}`)
    } catch (e) {
      if (!failSince) failSince = Date.now()
      show('bad', `✕ Server not answering since ${hm(new Date(failSince))}; this is the snapshot from ${hm(taken)}`)
    }
  }

  // The server replaces itself after a plugin update. Say so while it waits for a run, and reload once when another
  // server answers: its page has the new token. The URL hash stays. /health reads no index.
  const banner = document.createElement('div')
  banner.id = 'upd'
  banner.setAttribute('role', 'status')
  banner.hidden = true
  banner.style.cssText = 'padding:8px 16px;text-align:center;font-size:13px;font-weight:600;background:var(--bg);color:var(--ink);border-bottom:2px solid var(--teal)'
  document.querySelector('header').prepend(banner) // inside the sticky header, so it stays in view
  let replaced = false
  async function watch() {
    if (document.hidden || replaced) return
    try {
      const h = await (await fetch('health', { cache: 'no-store' })).json()
      if (h.app !== 'index-status') return
      if (h.server !== LIVE.server) { replaced = true; banner.hidden = true; pending = true; reloadWhenIdle('New server'); return }
      const u = h.update
      banner.hidden = !u
      if (u) banner.textContent = u.state === 'waiting' ? `${u.version} ready, restarting when the run ends` : u.state === 'failed' ? `${u.version} could not start; still running ${h.version}` : `${u.version} ready, restarting now`
    } catch (e) { /* the live pill reports a server that stopped answering */ }
  }
  setInterval(watch, 3000)
  watch()

  show(LIVE.error ? 'bad' : 'ok', LIVE.error ? `✕ Re-reading the indexes failed: ${LIVE.error}` : `● Live · every ${LIVE.interval} s`)
  setInterval(poll, LIVE.interval * 1000)
  document.addEventListener('visibilitychange', () => { if (!document.hidden) poll() })
  // Back in Observe: if the data moved while the reader was elsewhere, show it now.
  document.addEventListener('ixs-area', () => { if (inObserve() && stale) { pending = true; lastInput = 0; reloadWhenIdle() } else if (inObserve()) poll() })
}
