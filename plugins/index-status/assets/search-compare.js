// Search lab, Compare view: the same query run in two modes. The left list is the last run; the right list is
// a second run in the mode picked here. Lines join the same hit in both; hits found by only one side stand alone.
{
const L = window.IXLab
if (!L) throw new Error('search-compare.js needs search.js')
const { h, api } = window.IXShell
const { clip } = L.util
const NS = 'http://www.w3.org/2000/svg'
const sv = (tag, attrs = {}, ...kids) => { const e = document.createElementNS(NS, tag); for (const [k, v] of Object.entries(attrs)) if (v != null) e.setAttribute(k, v); for (const c of kids.flat()) if (c != null) e.append(c.nodeType ? c : document.createTextNode(String(c))); return e }

L.register({
  id: 'compare', label: 'Compare', order: 5,
  mount(el, ctx) {
    const f = L.shell(el, { title: 'Compare', what: 'The same query in two modes; lines join shared hits.', detail: 'The same query in two modes. Lines join a hit that both found; a hit with no line was found by one side only.' })
    let other = '', B = null, bKey = '', busy = false, err = '', width = 0, drawn = null, seq = 0
    const sel = h('select', { 'aria-label': 'Mode to compare against', 'data-fid': 'cmp-mode', style: 'background:transparent;color:var(--ink);border:0;border-bottom:1px solid var(--rule2);font:13px "JetBrains Mono",ui-monospace,monospace;min-height:32px', onchange: e => { other = e.target.value; B = null; bKey = ''; maybeRun() } })
    f.tools.append(h('label', { class: 'sm mut', style: 'display:flex;gap:8px;align-items:center' }, 'against', sel))
    new ResizeObserver(() => { const w = Math.round(el.clientWidth); if (w && Math.abs(w - width) > 8) { width = w; draw() } }).observe(el)
    L.compare = { invalidate() { B = null; bKey = ''; } }

    const modes = () => ((L.caps()?.indexes || []).find(c => c.key === L.state.index?.key)?.modes || []).filter(x => x !== 'auto' || true)
    function syncOptions() {
      const st = L.state, ms = modes()
      const route = L.model()?.route
      // default: the pure legs when the main run was hybrid or auto, otherwise hybrid
      const pick = () => { const prefer = /hybrid|\+/.test(route || '') || st.mode === 'auto' || st.mode === 'hybrid' ? ['fts', 'vector'] : ['hybrid', 'fts']; return prefer.find(x => ms.includes(x) && x !== st.mode) || ms.find(x => x !== st.mode) || '' }
      if (!other || other === st.mode && ms.length > 1) other = pick()
      const sig = ms.join() + other
      if (sel.dataset.sig !== sig) { sel.dataset.sig = sig; sel.replaceChildren(...ms.filter(x => x !== st.mode).map(x => h('option', { value: x, selected: x === other ? true : null }, x))); if (ms.filter(x => x !== st.mode).length && !ms.includes(other)) other = '' }
    }
    async function maybeRun() {
      const st = L.state
      if (!st.result || !st.index || !other || other === st.mode) return
      const key = `${st.ran_at}|${other}`
      if (bKey === key || busy) return
      busy = true; err = ''; const my = ++seq; const want = key
      draw()
      const filters = {}; for (const [k, v] of Object.entries(st.filters)) if (v) filters[k] = v
      const r = await api('/api/search', 'POST', { plugin: st.index.plugin, index: st.index.index, path: st.index.path || '', query: st.query, mode: other, k: st.k, terms: false, filters })
      busy = false
      if (my !== seq) return
      if (!r.ok || r.body.ok === false) { err = r.body.error || `HTTP ${r.status}`; B = null; bKey = want } else { B = r.body.result; bKey = want }
      draw()
      if (`${L.state.ran_at}|${other}` !== bKey) maybeRun()
    }
    function listOf(result) {
      const ex = result?.explain
      const top = Array.isArray(result?.hits) ? result.hits : []
      const eh = ex && Array.isArray(ex.hits) && ex.hits.length ? ex.hits : top.map((t, i) => ({ key: String(t.key ?? i), rank: i + 1 }))
      return eh.map((x, i) => ({ key: String(x.key), rank: x.rank || i + 1, top: top.find(t => String(t.key) === String(x.key)) || top[i] }))
    }
    function draw() {
      const st = L.state
      syncOptions()
      drawn = { ph: L.phase(), r: st.result, sel: st.selected, hov: st.hover, th: st.theme, w: width, b: bKey, busy, err, o: other }
      f.body.replaceChildren(); f.read.textContent = ''
      if (!st.result) { f.body.append(h('p', { class: 'lab-empty' }, L.idle('Run a query first; the comparison then runs the same query in the second mode.'))); return }
      if (!other) { f.body.append(h('p', { class: 'lab-empty' }, 'This index offers only one mode, so there is nothing to compare.')); return }
      if (busy) { f.body.append(h('p', { class: 'lab-empty' }, `Running the same query in ${other}…`)); return }
      if (err) { f.body.append(h('p', { class: 'lab-empty red' }, `The ${other} run failed: ${err}`)); return }
      if (!B) { f.body.append(h('p', { class: 'lab-empty' }, `Waiting to run ${other}.`)); return }
      const C = ctx.colors()
      const A = listOf(st.result), Bl = listOf(B)
      const nameA = L.model()?.route || st.mode, nameB = B.explain?.route || other
      const inB = new Map(Bl.map(x => [x.key, x])), inA = new Map(A.map(x => [x.key, x]))
      const both = A.filter(x => inB.has(x.key))
      const W = Math.max(320, width || 600), rowH = 26, top = 36, mid0 = W * 0.38, mid1 = W * 0.62
      const n = Math.max(A.length, Bl.length), H = top + n * rowH + 8
      const chars = Math.max(10, Math.floor((mid0 - 40) / 6.6))
      const svg = sv('svg', { viewBox: `0 0 ${W} ${H}`, role: 'group', 'aria-label': `${nameA} against ${nameB}: ${both.length} hits in common` })
      svg.append(sv('text', { x: 0, y: 14, class: 'ink', style: 'font-weight:600;font-size:12px' }, `${nameA}${st.mode !== nameA ? ' (' + st.mode + ')' : ''}`))
      svg.append(sv('text', { x: W, y: 14, 'text-anchor': 'end', class: 'ink', style: 'font-weight:600;font-size:12px' }, nameB))
      const y = r => top + (r - 0.5) * rowH
      for (const x of both) {
        const o = inB.get(x.key), on = st.selected === x.key, hv = st.hover === x.key, any = st.selected || st.hover
        const g = sv('g', { tabindex: 0, role: 'button', 'aria-pressed': String(on), 'aria-label': `${L.label(x.top, st.index.plugin, x.key).title}: rank ${x.rank} in ${nameA}, rank ${o.rank} in ${nameB}`, style: 'cursor:pointer;outline:none', opacity: any && !on && !hv ? 0.3 : 1 })
        const col = on ? C.teal : hv ? C.ink : C.mut
        g.append(sv('path', { d: `M${mid0},${y(x.rank)} C${(mid0 + mid1) / 2},${y(x.rank)} ${(mid0 + mid1) / 2},${y(o.rank)} ${mid1},${y(o.rank)}`, fill: 'none', stroke: col, 'stroke-width': on ? 2.6 : hv ? 2 : 1.3 }))
        const act = () => L.select(on ? null : x.key)
        g.addEventListener('click', act); g.addEventListener('mouseenter', () => L.hover(x.key)); g.addEventListener('mouseleave', () => L.hover(null)); g.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); act() } })
        svg.append(g)
      }
      const label = (x, side, listMap) => {
        const on = st.selected === x.key, shared = listMap.has(x.key)
        const t = clip(`${side === 'l' ? '' : x.rank + '  '}${L.label(x.top, st.index.plugin, x.key).title}${side === 'l' ? '  ' + x.rank : ''}`, chars)
        const tx = sv('text', { x: side === 'l' ? mid0 - 8 : mid1 + 8, y: y(x.rank) + 4, 'text-anchor': side === 'l' ? 'end' : 'start', class: on || st.hover === x.key ? 'ink' : '', style: `${on ? 'font-weight:600;' : ''}${shared ? '' : 'font-style:italic'};cursor:pointer` }, t)
        tx.append(sv('title', {}, `${L.label(x.top, st.index.plugin, x.key).title}${shared ? '' : ' (only in ' + (side === 'l' ? nameA : nameB) + ')'}`))
        tx.addEventListener('click', () => L.select(on ? null : x.key)); tx.addEventListener('mouseenter', () => L.hover(x.key)); tx.addEventListener('mouseleave', () => L.hover(null))
        svg.append(tx)
        svg.append(sv('circle', { cx: side === 'l' ? mid0 : mid1, cy: y(x.rank), r: 3, fill: shared ? (on ? C.teal : C.mut) : C.bg, stroke: shared ? 'none' : C.mut, 'stroke-width': 1.3 }))
      }
      A.forEach(x => label(x, 'l', inB)); Bl.forEach(x => label(x, 'r', inA))
      f.body.append(svg)
      const onlyA = A.length - both.length, onlyB = Bl.length - both.length
      const moved = both.filter(x => x.rank !== inB.get(x.key).rank).length
      f.read.textContent = both.length === 0 ? `${nameA} and ${nameB} share no hit: they answer this query with entirely different results.` : `${nameA} and ${nameB} share ${both.length} of ${Math.max(A.length, Bl.length)} hits; ${onlyA} only in ${nameA}, ${onlyB} only in ${nameB}${both.length ? `, and ${moved} shared ${moved === 1 ? 'hit changes' : 'hits change'} rank` : ''}.`
    }
    return {
      update(st) {
        syncOptions()
        if (st.result && other && bKey !== `${st.ran_at}|${other}` && !busy) { maybeRun(); return }
        if (!drawn || drawn.ph !== L.phase() || drawn.r !== st.result || drawn.sel !== st.selected || drawn.hov !== st.hover || drawn.th !== st.theme || drawn.b !== bKey || drawn.busy !== busy || drawn.o !== other) draw()
      },
      destroy() { f.body.replaceChildren() },
    }
  },
})
}
