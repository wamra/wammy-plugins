// Search lab, Distribution view: (1) the score-gap strip, every candidate's fused score in rank order with the cut
// to k and the gaps after rank 1 and after rank k; (2) the latency strip, this run's stage times against the
// typical (p50) and slow (p95) time recorded for the same route in the page's search statistics.
{
const L = window.IXLab
if (!L) throw new Error('search-dist.js needs search.js')
const { h, data } = { h: window.IXShell.h, data: () => window.IXShell.data() }
const { ms1 } = L.util
const NS = 'http://www.w3.org/2000/svg'
const sv = (tag, attrs = {}, ...kids) => { const e = document.createElementNS(NS, tag); for (const [k, v] of Object.entries(attrs)) if (v != null) e.setAttribute(k, v); for (const c of kids.flat()) if (c != null) e.append(c.nodeType ? c : document.createTextNode(String(c))); return e }
const pct = (a, b) => (b ? (a / b) * 100 : 0)
const fp = v => (v < 0.1 ? v.toFixed(2) : v < 10 ? v.toFixed(1) : Math.round(v)) + '%'

// the recorded p50 and p95 of this route, from the statistics already in the page data
function recorded(st, route) {
  const g = (data()?.m || []).find(x => x.kind === st.index?.kind)
  const r = g?.search?.routes?.find(x => x.route === route)
  return r && r.searches ? r : null
}

L.register({
  id: 'dist', label: 'Distribution', order: 4,
  mount(el, ctx) {
    const f = L.shell(el, { title: 'Distribution', what: 'Score gaps between candidates, and where the time went.', detail: 'How far apart the candidates scored, and where the time of this search went compared with the searches measured before.' })
    let width = 0, drawn = null
    new ResizeObserver(() => { const w = Math.round(el.clientWidth); if (w && Math.abs(w - width) > 8) { width = w; draw() } }).observe(el)
    function draw() {
      const st = L.state, m = L.model()
      drawn = { ph: L.phase(), r: st.result, sel: st.selected, th: st.theme, w: width }
      f.body.replaceChildren(); f.read.textContent = ''
      if (!st.result) { f.body.append(h('p', { class: 'lab-empty' }, L.idle('Run a query to see its score and time distribution.'))); return }
      const ex = m.explain
      if (!ex) { f.body.append(h('p', { class: 'lab-empty' }, 'This indexer did not send an explain block.')); return }
      const C = ctx.colors()
      const W = Math.max(320, width || 600)
      const out = []
      const parts = []

      // ---- score gaps ----
      const cands = (m.cands.length ? m.cands : m.hits).map(c => Number(c.score) || 0)
      const k = m.hits.length
      if (cands.length >= 2) {
        const left = 6, top = 40, bh = 90, H = top + bh + 22
        const n = cands.length, max = Math.max(...cands), min = Math.min(...cands), spread = max - min || 1
        const bw = (W - left - 6) / n
        // bar height = position inside the spread of all candidates (scores can be negative on a vector-only route)
        const y = v => top + bh - (bh * (0.06 + 0.94 * (v - min) / spread))
        const svg = sv('svg', { viewBox: `0 0 ${W} ${H}`, role: 'img', 'aria-label': `Fused scores of ${n} candidates in rank order; the top ${k} are marked` })
        const sel = st.selected ? m.cands.findIndex(c => c.key === st.selected) : -1
        cands.forEach((v, i) => svg.append(sv('rect', { x: left + i * bw + (bw > 3 ? 0.5 : 0), y: y(v), width: Math.max(1, bw - (bw > 3 ? 1 : 0)), height: Math.max(1, top + bh - y(v)), fill: i === sel ? C.ink : i < k ? C.teal : C.rule2 }, sv('title', {}, `rank ${i + 1}: ${v.toFixed(5)}`))))
        svg.append(sv('line', { x1: left, x2: W - 6, y1: top + bh + 0.5, y2: top + bh + 0.5, stroke: C.rule2 }))
        const g1 = (cands[0] - cands[1]) / spread * 100
        const gk = k < n ? (cands[k - 1] - cands[k]) / spread * 100 : null
        const note = (i, txt, dy) => { const x = left + i * bw; const anchor = x > W * 0.7 ? 'end' : 'start'; svg.append(sv('line', { x1: x, x2: x, y1: top - 6 - dy, y2: top + bh, stroke: C.mut, 'stroke-dasharray': '2 3' })); svg.append(sv('text', { x: x + (anchor === 'end' ? -4 : 4), y: top - 8 - dy + 3, 'text-anchor': anchor, class: 'ink' }, txt)) }
        note(1, `gap after rank 1: ${fp(g1)} of the spread`, 14)
        if (gk != null && k > 1) note(k, `gap after rank ${k}, the cut: ${fp(gk)}`, 0)
        svg.append(sv('text', { x: left, y: H - 4 }, `rank 1`)); svg.append(sv('text', { x: W - 6, y: H - 4, 'text-anchor': 'end' }, `rank ${n} · score ${min.toFixed(4)}`))
        out.push(h('div', { class: 'lab4', style: 'margin:6px 0 2px;font:600 11.5px Inter,sans-serif;letter-spacing:.07em;text-transform:uppercase;color:var(--mut)' }, 'Score gaps'), svg)
        parts.push(g1 < 3 ? `Rank 1 leads rank 2 by only ${fp(g1)} of the score spread: the order at the top is nearly a tie.` : `Rank 1 leads rank 2 by ${fp(g1)} of the score spread.`)
        if (gk != null && k > 1) parts.push(gk < 3 ? `The cut after rank ${k} falls inside a plateau (${fp(gk)}), so hit ${k} and the first miss are interchangeable.` : `A real step (${fp(gk)}) separates the last hit from the first miss.`)
      } else out.push(h('p', { class: 'lab-empty' }, 'Fewer than two candidates, so there is no gap to show.'))

      // ---- latency ----
      const stages = (ex.stages || []).filter(s => Number(s.ms) > 0)
      const total = Number(ex.total_ms) || stages.reduce((a, s) => a + s.ms, 0)
      if (stages.length && total) {
        const rec = recorded(st, ex.route)
        const sum = stages.reduce((a, s) => a + s.ms, 0)
        const scaleMax = Math.max(total, sum, rec ? rec.ms_p95 : 0) * 1.04
        const left = 6, bw = W - left - 6, x = v => left + (bw * v) / scaleMax
        const top = 40, bh = 22
        const rowsH = stages.length * 20
        const H = top + bh + 14 + rowsH + 8
        const svg = sv('svg', { viewBox: `0 0 ${W} ${H}`, role: 'img', 'aria-label': `Stage times of this search: ${stages.map(s => `${s.label} ${ms1(s.ms)}`).join(', ')}` })
        const shade = i => `color-mix(in oklab, ${C.teal} ${Math.round(100 - i * (65 / Math.max(1, stages.length - 1)))}%, ${C.bg})`
        let acc = 0
        stages.forEach((s, i) => { svg.append(sv('rect', { x: x(acc), y: top, width: Math.max(1, x(acc + s.ms) - x(acc) - 1), height: bh, fill: shade(i) }, sv('title', {}, `${s.label}: ${ms1(s.ms)}`))); acc += s.ms })
        const mark = (v, label, dy, dash, col) => { const xx = x(v); svg.append(sv('line', { x1: xx, x2: xx, y1: top - 6 - dy, y2: top + bh + 4, stroke: col, 'stroke-width': 1.4, 'stroke-dasharray': dash })); const anchor = xx > W * 0.75 ? 'end' : 'start'; svg.append(sv('text', { x: xx + (anchor === 'end' ? -4 : 4), y: top - 8 - dy + 3, 'text-anchor': anchor, class: 'ink' }, label)) }
        if (rec) { mark(rec.ms_p50, `typical for ${ex.route}: ${ms1(rec.ms_p50)}`, 0, '3 3', C.mut); mark(rec.ms_p95, `slowest 5%: ${ms1(rec.ms_p95)}`, 15, '3 3', C.mut) }
        mark(total, `this run: ${ms1(total)}`, rec ? 30 : 0, null, C.ink)
        stages.forEach((s, i) => {
          const yy = top + bh + 22 + i * 20
          svg.append(sv('rect', { x: left, y: yy - 9, width: 10, height: 10, fill: shade(i) }))
          svg.append(sv('text', { x: left + 16, y: yy, class: 'ink' }, s.label))
          svg.append(sv('text', { x: Math.min(W - 120, 180), y: yy, class: 'mono ink' }, ms1(s.ms)))
          svg.append(sv('text', { x: Math.min(W - 60, 250), y: yy, class: 'mono' }, `${fp(pct(s.ms, total))}`))
          if (s.note) svg.append(sv('text', { x: Math.min(W - 10, 300), y: yy, style: W < 520 ? 'display:none' : '' }, s.note))
        })
        out.push(h('div', { style: 'margin:22px 0 2px;font:600 11.5px Inter,sans-serif;letter-spacing:.07em;text-transform:uppercase;color:var(--mut)' }, 'Time'), svg)
        const slow = stages.reduce((a, s) => (s.ms > a.ms ? s : a), stages[0])
        let t = `${slow.label} is ${fp(pct(slow.ms, total))} of the time.`
        if (rec) { const r = total / rec.ms_p50; t += ` This run took ${r >= 1.15 ? r.toFixed(1) + '× the typical ' : r <= 0.87 ? 'only ' + r.toFixed(1) + '× the typical ' : 'about the typical '}${ex.route} search (${rec.searches} measured).` }
        else t += ` No ${ex.route} search has been measured yet, so there is nothing to compare with.`
        parts.unshift(t)
      }
      f.body.append(...out)
      f.read.textContent = parts.join(' ')
    }
    return { update(st) { if (!drawn || drawn.ph !== L.phase() || drawn.r !== st.result || drawn.sel !== st.selected || drawn.th !== st.theme) draw() }, destroy() { f.body.replaceChildren() } }
  },
})
}
