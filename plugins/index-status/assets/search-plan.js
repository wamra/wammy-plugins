// Search lab, Plan view: the stages of one search as a graph (layout by dagre when it is vendored, otherwise by
// a small layered layout of its own). Box = stage; the bar in a box = its share of the total time; line width ~
// sqrt(rows passed on). A click on a stage marks the hits that came from that leg in the Results view.
{
const L = window.IXLab
if (!L) throw new Error('search-plan.js needs search.js')
const { h } = window.IXShell
const { ms1, clip, isObj } = L.util
const NS = 'http://www.w3.org/2000/svg'
const sv = (tag, attrs = {}, ...kids) => { const e = document.createElementNS(NS, tag); for (const [k, v] of Object.entries(attrs)) if (v != null) e.setAttribute(k, v); for (const c of kids.flat()) if (c != null) e.append(c.nodeType ? c : document.createTextNode(String(c))); return e }
const NW = 128, NH = 62

// stages -> positioned nodes and routed edges
function layoutGraph(nodes, edges, dir) {
  const g = { nodes: new Map(nodes.map(n => [n.id, { ...n, w: NW, h: NH }])), edges: [] }
  if (window.dagre?.graphlib) {
    const dg = new dagre.graphlib.Graph().setGraph({ rankdir: dir, nodesep: 18, ranksep: dir === 'LR' ? 34 : 28, marginx: 4, marginy: 14 }).setDefaultEdgeLabel(() => ({}))
    for (const n of g.nodes.values()) dg.setNode(n.id, { width: n.w, height: n.h })
    for (const [a, b] of edges) if (g.nodes.has(a) && g.nodes.has(b)) dg.setEdge(a, b)
    dagre.layout(dg)
    for (const n of g.nodes.values()) { const p = dg.node(n.id); n.x = p.x; n.y = p.y }
    for (const [a, b] of edges) if (g.nodes.has(a) && g.nodes.has(b)) g.edges.push({ a, b, pts: dg.edge(a, b).points })
    const gr = dg.graph()
    g.w = gr.width; g.h = gr.height
    return g
  }
  // fallback: longest-path layers, nodes of a layer stacked
  const rank = new Map(); const inc = new Map(nodes.map(n => [n.id, []]))
  for (const [a, b] of edges) if (inc.has(b) && inc.has(a)) inc.get(b).push(a)
  const depth = id => { if (rank.has(id)) return rank.get(id); rank.set(id, 0); const d = Math.max(-1, ...inc.get(id).map(depth)) + 1; rank.set(id, d); return d }
  for (const n of nodes) depth(n.id)
  const layers = []
  for (const n of nodes) (layers[rank.get(n.id)] ||= []).push(n.id)
  const gapA = 34, gapB = 18, M = 14
  const lw = layers.map(l => l.length)
  const span = Math.max(...lw) * ((dir === 'LR' ? NH : NW) + gapB) - gapB
  layers.forEach((ids, li) => ids.forEach((id, i) => {
    const n = g.nodes.get(id)
    const along = li * ((dir === 'LR' ? NW : NH) + gapA) + (dir === 'LR' ? NW : NH) / 2 + M
    const across = (span - (ids.length * ((dir === 'LR' ? NH : NW) + gapB) - gapB)) / 2 + i * ((dir === 'LR' ? NH : NW) + gapB) + (dir === 'LR' ? NH : NW) / 2 + M
    n.x = dir === 'LR' ? along : across; n.y = dir === 'LR' ? across : along
  }))
  for (const [a, b] of edges) {
    const A = g.nodes.get(a), B = g.nodes.get(b); if (!A || !B) continue
    g.edges.push({ a, b, pts: dir === 'LR' ? [{ x: A.x + NW / 2, y: A.y }, { x: (A.x + B.x) / 2, y: A.y }, { x: (A.x + B.x) / 2, y: B.y }, { x: B.x - NW / 2, y: B.y }] : [{ x: A.x, y: A.y + NH / 2 }, { x: A.x, y: (A.y + B.y) / 2 }, { x: B.x, y: (A.y + B.y) / 2 }, { x: B.x, y: B.y - NH / 2 }] })
  }
  g.w = Math.max(...[...g.nodes.values()].map(n => n.x + n.w / 2)) + M; g.h = Math.max(...[...g.nodes.values()].map(n => n.y + n.h / 2)) + M
  return g
}

L.register({
  id: 'plan', label: 'Plan', order: 1,
  mount(el, ctx) {
    const f = L.shell(el, { title: 'Plan', what: 'The stages one search went through, in order. The bar in each box is its share of the total time; the lines carry as many rows as they are wide.' })
    let showRaw = false, last = null
    const rawBtn = h('button', { class: 'tb ink', 'aria-pressed': 'false', style: 'margin:0', onclick: () => { showRaw = !showRaw; rawBtn.setAttribute('aria-pressed', String(showRaw)); draw() } }, 'Raw JSON')
    f.tools.append(rawBtn)
    const host = f.body
    let width = 0
    new ResizeObserver(() => { const w = Math.round(el.clientWidth); if (w && Math.abs(w - width) > 8) { width = w; draw() } }).observe(el)

    function draw() {
      const st = L.state, m = L.model(), ex = m?.explain
      last = { r: st.result, sel: st.focusStage, th: st.theme, v: st.view }
      host.replaceChildren()
      if (!st.result) { f.read.textContent = ''; host.append(h('p', { class: 'empty' }, st.busy ? 'Searching…' : 'Run a query to see its plan.')); return }
      if (!ex || !Array.isArray(ex.stages) || !ex.stages.length) { f.read.textContent = ''; host.append(h('p', { class: 'empty' }, 'This indexer did not send an explain block, so there is no plan to draw.')); return }
      const C = ctx.colors()
      const stages = ex.stages.map(s => ({ ...s }))
      const total = Number(ex.total_ms) || stages.reduce((a, s) => a + (Number(s.ms) || 0), 0) || 1
      const embedFailed = ex.embed && ex.embed.ok === false
      const nodes = stages.map(s => ({ id: s.id, s, failed: /skip|fail|unavailable/i.test(s.note || '') || (s.id === 'embed' && embedFailed) }))
      const edges = (Array.isArray(ex.edges) ? ex.edges : []).filter(e => Array.isArray(e) && e.length === 2)
      // a leg that did not run: drawn dashed, with the reason the indexer gave
      let ghost = null
      if (embedFailed && !stages.some(s => /vector/.test(s.id))) {
        ghost = { id: 'ghost:vector', s: { id: 'ghost:vector', label: 'Vector scan', ms: 0, rows_in: 0, rows_out: 0, note: 'skipped' }, failed: true, ghost: true }
        nodes.push(ghost)
        if (stages.some(s => s.id === 'embed')) edges.push(['embed', 'ghost:vector'])
        const fuse = stages.find(s => s.id === 'fuse'); if (fuse) edges.push(['ghost:vector', 'fuse'])
      }
      const wide = width >= 640
      const dir = wide ? 'LR' : 'TB'
      const g = layoutGraph(nodes, edges, dir)
      const slow = stages.filter(s => s.id !== 'route').reduce((a, s) => (!a || s.ms > a.ms ? s : a), null)
      const maxRows = Math.max(1, ...stages.map(s => Number(s.rows_out) || 0))
      const svg = sv('svg', { viewBox: `0 0 ${Math.ceil(g.w)} ${Math.ceil(g.h + 16)}`, role: 'group', 'aria-label': `Plan: ${stages.map(s => `${s.label} ${ms1(s.ms)}`).join(', ')}`, style: `max-width:${Math.max(360, Math.ceil(g.w) * (st.view === 'plan' ? 1.7 : wide ? 1.15 : 1.6))}px` })
      const defs = sv('defs', {}, sv('marker', { id: 'pl-arr', viewBox: '0 0 8 8', refX: 7, refY: 4, markerWidth: 7, markerHeight: 7, markerUnits: 'userSpaceOnUse', orient: 'auto-start-reverse' }, sv('path', { d: 'M0,0 L8,4 L0,8 z', fill: C.rule2 })))
      svg.append(defs)
      const line = d3.line().x(p => p.x).y(p => p.y).curve(d3.curveBasis)
      for (const e of g.edges) {
        const src = g.nodes.get(e.a), rows = Number(src.s.rows_out) || 0
        const w = Math.max(1, Math.min(7, 1 + Math.sqrt(rows / maxRows) * 5))
        svg.append(sv('path', { d: line(e.pts), fill: 'none', stroke: C.rule2, 'stroke-width': w.toFixed(2), 'stroke-linecap': 'butt', 'stroke-dasharray': src.failed || g.nodes.get(e.b).ghost ? '4 3' : null, 'marker-end': 'url(#pl-arr)', opacity: 0.9 }, sv('title', {}, `${src.s.label}: ${rows} rows out`)))
      }
      for (const n of g.nodes.values()) {
        const s = n.s, share = (Number(s.ms) || 0) / total, isSlow = slow && s.id === slow.id && !n.ghost
        const sel = st.focusStage === s.id
        const grp = sv('g', { transform: `translate(${n.x - n.w / 2},${n.y - n.h / 2})`, tabindex: n.ghost ? null : 0, role: n.ghost ? null : 'button', 'aria-pressed': n.ghost ? null : String(sel), 'aria-label': `${s.label}, ${ms1(s.ms)}, ${s.rows_in} in, ${s.rows_out} out${n.failed ? ', skipped or failed' : ''}`, style: n.ghost ? '' : 'cursor:pointer;outline:none' })
        grp.append(sv('rect', { width: n.w, height: n.h, fill: C.panel, stroke: sel ? C.teal : n.failed ? C.red : isSlow ? C.teal : C.rule2, 'stroke-width': sel ? 2.5 : isSlow ? 1.6 : 1, 'stroke-dasharray': n.failed ? '5 3' : null }))
        grp.append(sv('text', { x: 8, y: 17, class: 'ink', style: 'font-weight:600;font-size:12.5px' }, clip(s.label, 17)))
        grp.append(sv('text', { x: 8, y: 33, class: 'mono ink', style: 'font-size:12px' }, n.ghost ? 'skipped' : ms1(s.ms)))
        grp.append(sv('text', { x: 8, y: 47, class: 'mono', style: 'font-size:10.5px' }, n.ghost ? '' : `${s.rows_in} → ${s.rows_out}`))
        if (!n.ghost) {
          grp.append(sv('rect', { x: 8, y: n.h - 7, width: n.w - 16, height: 3, fill: C.rule }))
          grp.append(sv('rect', { x: 8, y: n.h - 7, width: Math.max(1, (n.w - 16) * share), height: 3, fill: n.failed ? C.red : C.teal }))
        }
        grp.append(sv('title', {}, `${s.label}${s.note ? ' · ' + s.note : ''}\n${ms1(s.ms)} (${(share * 100).toFixed(share < 0.1 ? 1 : 0)}% of ${ms1(total)})\n${s.rows_in} rows in, ${s.rows_out} out`))
        if (!n.ghost) {
          const act = () => L.focusStage(s.id)
          grp.addEventListener('click', act)
          grp.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); act() } })
          grp.addEventListener('focus', () => grp.querySelector('rect').setAttribute('stroke-width', '2.5'))
          grp.addEventListener('blur', () => grp.querySelector('rect').setAttribute('stroke-width', sel ? '2.5' : isSlow ? '1.6' : '1'))
        }
        svg.append(grp)
        const cap = s.note ? clip(s.note, 24) : ''
        if (isSlow) svg.append(sv('text', { x: n.x - n.w / 2, y: n.y - n.h / 2 - 4, style: `fill:${C.teal};font-weight:600;font-size:11px` }, `slowest · ${Math.round(share * 100)}%`))
        else if (cap && !n.ghost) svg.append(sv('text', { x: n.x - n.w / 2, y: n.y + n.h / 2 + 12, style: 'font-size:10.5px' }, cap))
      }
      host.append(svg)
      host.append(h('p', { class: 'sm mut', style: 'margin:8px 0 0' }, h('b', { class: 'ink', style: 'font-weight:600;color:var(--ink)' }, ex.route || ''), ex.reason ? ' · ' + ex.reason : '', st.focusStage ? ` · marking hits from ${st.focusStage} in Results (click the stage again to clear)` : ''))
      if (showRaw) {
        const copy = { ...ex, candidates: Array.isArray(ex.candidates) ? `[${ex.candidates.length} candidates, see Distribution and Fusion]` : undefined }
        host.append(h('pre', { class: 'lab-raw', tabindex: 0, 'aria-label': 'The explain block as JSON' }, JSON.stringify(copy, null, 2)))
      }
      // the one reading
      const sum = stages.reduce((a, s) => a + (Number(s.ms) || 0), 0) || total
      const share = slow ? Math.round((slow.ms / total) * 100) : 0
      f.read.textContent = embedFailed ? `The embedder did not answer${ex.embed.error ? ' (' + clip(ex.embed.error, 80) + ')' : ''}, so the vector leg was skipped and only text legs ran. ${slow ? slow.label + ' was the slowest stage, ' + share + '% of ' + ms1(total) + '.' : ''}` : slow ? `${slow.label} took ${share}% of the ${ms1(total)}.` : `Total ${ms1(total)}.`
      f.read.style.color = embedFailed ? 'var(--red)' : ''
      void sum
    }
    return { update(st) { if (!last || last.r !== st.result || last.sel !== st.focusStage || last.th !== st.theme || last.v !== st.view) draw() }, destroy() { host.replaceChildren() } }
  },
})
}
