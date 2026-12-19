// Search lab, Fusion view: a bump chart. One column per leg shows the rank that leg gave each final hit (hits a
// leg did not find end at an "absent" row); the last column is the final rank. A dot is filled where a leg gave
// the hit its best rank, which is the leg that earned the fused position.
{
const L = window.IXLab
if (!L) throw new Error('search-fusion.js needs search.js')
const { h } = window.IXShell
const { clip } = L.util
const NS = 'http://www.w3.org/2000/svg'
const sv = (tag, attrs = {}, ...kids) => { const e = document.createElementNS(NS, tag); for (const [k, v] of Object.entries(attrs)) if (v != null) e.setAttribute(k, v); for (const c of kids.flat()) if (c != null) e.append(c.nodeType ? c : document.createTextNode(String(c))); return e }

L.register({
  id: 'fusion', label: 'Fusion', order: 3,
  mount(el, ctx) {
    const f = L.shell(el, { title: 'Fusion', what: 'One line per hit: leg ranks on the left, final rank on the right.', detail: 'Each line is one final hit. Left to right: the rank each leg gave it, then its final rank. A filled dot marks the leg that gave it its best rank.' })
    let width = 0, drawn = null
    new ResizeObserver(() => { const w = Math.round(el.clientWidth); if (w && Math.abs(w - width) > 8) { width = w; draw() } }).observe(el)
    function draw() {
      const st = L.state, m = L.model()
      drawn = { ph: L.phase(), r: st.result, sel: st.selected, hov: st.hover, th: st.theme, w: width }
      f.body.replaceChildren(); f.read.textContent = ''
      if (!st.result) { f.body.append(h('p', { class: 'lab-empty' }, L.idle('Run a query to see how the legs were fused.'))); return }
      if (!m.explain || m.legs.length < 2) { f.body.append(h('p', { class: 'lab-empty' }, m.explain ? `This route used one leg (${m.legs[0]?.id || m.route}), so there is nothing to fuse. Run it in hybrid or auto mode to see two legs side by side.` : 'This indexer did not send an explain block.')); return }
      const C = ctx.colors()
      const legs = m.legs.map(l => l.id)
      const hits = m.hits
      const cols = [...legs, 'final']
      const W = Math.max(320, width || 600), narrowW = W < 520
      const left = 54, right = narrowW ? 120 : Math.min(260, W * 0.3), top = 34, absentGap = 22
      const ranks = hits.flatMap(x => legs.map(l => x.legs?.[l]?.rank).filter(Boolean))
      const maxRank = Math.max(hits.length, ...ranks)
      // a long tail of ranks is compressed: past 40 the scale is cut and the line ends are marked
      const cap = Math.min(maxRank, 40)
      const rowH = Math.max(11, Math.min(20, 380 / cap))
      const yRank = r => top + (Math.min(r, cap) - 1) * rowH
      const yAbs = top + (cap - 1) * rowH + absentGap + rowH
      const H = yAbs + 26
      const xs = cols.map((_, i) => left + (i * (W - left - right)) / (cols.length - 1))
      const svg = sv('svg', { viewBox: `0 0 ${W} ${H}`, role: 'group', 'aria-label': `Fusion of ${legs.join(' and ')} into the final rank for ${hits.length} hits` })
      cols.forEach((c, i) => {
        svg.append(sv('line', { x1: xs[i], x2: xs[i], y1: top - 8, y2: yAbs + 6, stroke: C.rule2 }))
        svg.append(sv('text', { x: xs[i], y: 14, 'text-anchor': 'middle', class: 'ink', style: 'font-weight:600;font-size:12px' }, c === 'final' ? 'final rank' : `${c} rank`))
      })
      svg.append(sv('text', { x: xs[0] - 8, y: yAbs + 4, 'text-anchor': 'end' }, 'absent'))
      for (const r of [1, 5, 10, 20, 30, 40]) if (r <= cap) svg.append(sv('text', { x: xs[0] - 8, y: yRank(r) + 4, 'text-anchor': 'end', class: 'mono' }, r))
      const yOf = (x, i) => { if (i === legs.length) return yRank(x.rank); const v = x.legs?.[legs[i]]; return v ? yRank(v.rank) : yAbs }
      const order = [...hits].sort((a, b) => (a.key === st.selected) - (b.key === st.selected) || (a.key === st.hover) - (b.key === st.hover))
      const ln = d3.line().x(p => p[0]).y(p => p[1]).curve(d3.curveMonotoneX)
      for (const x of order) {
        const sel = x.key === st.selected, hov = x.key === st.hover, any = st.selected || st.hover
        const pts = cols.map((_, i) => [xs[i], yOf(x, i)])
        const col = sel ? C.teal : hov ? C.ink : C.mut
        const g = sv('g', { tabindex: 0, role: 'button', 'aria-pressed': String(sel), 'aria-label': `Hit ${x.rank}, ${L.label(x.top, st.index?.plugin, x.key).title}: ${legs.map(l => `${l} ${x.legs?.[l] ? x.legs[l].rank : 'absent'}`).join(', ')}`, style: 'cursor:pointer;outline:none', opacity: any && !sel && !hov ? 0.35 : 1 })
        g.append(sv('path', { d: ln(pts), fill: 'none', stroke: 'transparent', 'stroke-width': 10 }))
        g.append(sv('path', { d: ln(pts), fill: 'none', stroke: col, 'stroke-width': sel ? 2.6 : hov ? 2 : 1.3 }))
        const own = legs.filter(l => x.legs?.[l]), best = own.length ? Math.min(...own.map(l => x.legs[l].rank)) : null
        legs.forEach((l, i) => { const v = x.legs?.[l]; const earned = v && v.rank === best && own.length > 1; g.append(sv('circle', { cx: xs[i], cy: yOf(x, i), r: sel ? 4.5 : 3.4, fill: earned ? col : C.bg, stroke: col, 'stroke-width': 1.5 }, sv('title', {}, `${l}: ${v ? 'rank ' + v.rank + ', raw ' + v.raw : 'not found'}`))) })
        g.append(sv('circle', { cx: xs[legs.length], cy: yRank(x.rank), r: sel ? 4.5 : 3.4, fill: col }))
        const lab = L.label(x.top, st.index?.plugin, x.key)
        const fx = xs[legs.length] + 9, chars = Math.floor((right - 14) / 6.4)
        g.append(sv('text', { x: fx, y: yRank(x.rank) + 4, class: sel || hov ? 'ink' : '', style: sel ? 'font-weight:600' : '' }, clip(`${x.rank} ${lab.title}`, Math.max(10, chars))))
        const act = () => L.select(sel ? null : x.key)
        g.addEventListener('click', act); g.addEventListener('mouseenter', () => L.hover(x.key)); g.addEventListener('mouseleave', () => L.hover(null))
        g.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); act() } })
        svg.append(g)
      }
      f.body.append(svg)
      // the one reading: who earned rank 1, and how the legs differ on it
      const first = hits[0]
      if (first) {
        const own = legs.filter(l => first.legs?.[l]).map(l => `${l} ${first.legs[l].rank}`)
        const missing = legs.filter(l => !first.legs?.[l])
        const best = legs.filter(l => first.legs?.[l]).sort((a, b) => first.legs[a].rank - first.legs[b].rank)[0]
        const tied = legs.filter(l => first.legs?.[l] && first.legs[l].rank === first.legs[best]?.rank)
        f.read.textContent = missing.length ? `Rank 1 came from ${best} alone (${own.join(', ')}); ${missing.join(' and ')} did not find it.` : tied.length === legs.length ? `Rank 1 was agreed by all legs (${own.join(', ')}).` : `Rank 1 was earned by ${best} (${own.join(', ')}).`
      }
    }
    return { update(st) { if (!drawn || drawn.ph !== L.phase() || drawn.r !== st.result || drawn.sel !== st.selected || drawn.hov !== st.hover || drawn.th !== st.theme) draw() }, destroy() { f.body.replaceChildren() } }
  },
})
}
