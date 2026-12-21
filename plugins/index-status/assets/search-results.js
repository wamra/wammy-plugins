// Search lab, Results view: the final ranking as a dense table with the rank each leg gave, a score bar on this
// route's own scale, and the cosine to the query when the indexer sent it. Row selection and hover are shared
// with every other view through IXLab. Up and Down move the selection, Enter opens the hit in the inspector.
{
const L = window.IXLab
if (!L) throw new Error('search-results.js needs search.js')
const { h, $ } = window.IXShell
const { clip } = L.util
const css = `
.rs{border-top:2px solid var(--ink);outline:none}
.rs:focus-visible{outline:2px solid var(--teal);outline-offset:2px}
.rr{display:grid;grid-template-columns:28px minmax(0,1fr) auto 88px;gap:3px 12px;padding:7px 0 7px 8px;border-bottom:1px solid var(--rule);border-left:2px solid transparent;cursor:pointer;align-items:start}
.rr.hd{cursor:default;padding-top:6px;padding-bottom:5px;font-size:12px;color:var(--mut)}
.rr.sel{border-left-color:var(--teal);background:var(--teal2)}
.rr.hov:not(.sel){background:var(--panel)}
.rr.dim{opacity:.45}
.rr .rk{font:600 13px "JetBrains Mono",ui-monospace,monospace;color:var(--mut);padding-top:1px}
.rr .tt{font-weight:600;font-size:14px;line-height:1.3;overflow-wrap:anywhere}
.rr .sb{font:11.5px "JetBrains Mono",ui-monospace,monospace;color:var(--mut);overflow-wrap:anywhere}
.rr .gb{background:none;border:0;border-bottom:1px solid var(--rule2);color:var(--teal);font:11.5px "JetBrains Mono",ui-monospace,monospace;padding:0;margin-left:10px;min-height:20px;cursor:pointer}
.rr .gb:focus-visible{outline:2px solid var(--teal);outline-offset:2px}
.rr .dup{font:11px "JetBrains Mono",ui-monospace,monospace;color:var(--mut);margin-left:8px;border-bottom:1px dotted var(--mut);white-space:nowrap}
.rr .sn{font-size:12.5px;color:var(--mut);line-height:1.4;margin-top:2px;overflow-wrap:anywhere;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}
.rr .lg2{display:flex;flex-wrap:wrap;gap:3px 6px;justify-content:flex-end;max-width:210px}
.chip{font:11.5px "JetBrains Mono",ui-monospace,monospace;border:1px solid var(--rule2);padding:0 5px;line-height:19px;white-space:nowrap}
.chip.top{border-color:var(--teal);color:var(--teal)}
.chip.no{color:var(--mut);border-style:dashed}
.chip.rs-mk{background:var(--teal);color:var(--bg);border-color:var(--teal)}
.rr .sc{font:11.5px "JetBrains Mono",ui-monospace,monospace;text-align:right}
.rr .sc .bar2{height:5px;background:var(--rule);margin:3px 0 2px}
.rr .sc .bar2 i{display:block;height:100%;background:var(--teal)}
.rr .sc .rs-cs{color:var(--mut)}
.rs-w{container-type:inline-size}
@container (max-width:600px){.rr .sn{-webkit-line-clamp:1}.rr{grid-template-columns:22px minmax(0,1fr) 76px;gap:4px 10px}.rr .lg2{grid-column:2/4;justify-content:flex-start;max-width:none;order:3}.rr.hd .lgh{display:none}}
`
let cssDone = false

L.register({
  id: 'results', label: 'Results', order: 2,
  mount(el) {
    if (!cssDone) { document.head.append(h('style', {}, css)); cssDone = true }
    const f = L.shell(el, { title: 'Results', what: 'The final ranking: chips are leg ranks, bars the score.', detail: 'The final ranking: chips are each leg’s rank, the bar is the score on this route’s own scale.' })
    const list = h('div', { class: 'rs', role: 'listbox', tabindex: '0', 'aria-label': 'Ranked hits', 'aria-activedescendant': '' })
    f.body.classList.add('rs-w'); f.body.append(list)
    let rows = [], ranFor = undefined, phase = ''
    const idOf = k => 'rs-' + String(k).replace(/[^A-Za-z0-9_-]/g, '_')
    function build() {
      const st = L.state, m = L.model()
      list.replaceChildren(); rows = []; ranFor = st.result; phase = L.phase()
      f.read.textContent = ''
      if (!st.result) { list.className = ''; list.replaceChildren(h('p', { class: 'lab-empty' }, L.idle('No query yet. Type one above and press Enter.'))); return }
      list.className = 'rs'
      if (!m.hits.length) { list.replaceChildren(h('p', { class: 'lab-empty' }, 'No hit. Try other words or another mode.')); f.read.textContent = ''; return }
      const cos = m.explain?.cosine, cmap = new Map(cos ? cos.keys.map((k, i) => [String(k), cos.query?.[i]]).filter(([, v]) => v != null) : [])
      const legIds = m.legs.map(l => l.id)
      const sc = L.logic.scoreScale(m.explain, m.hits)
      const dups = L.logic.duplicates(m.explain, m.hits).of
      const sg = v => (Number(v) < 0 ? '−' + Math.abs(Number(v)).toFixed(sc.digits) : Number(v).toFixed(sc.digits))
      list.append(h('div', { class: 'rr hd', role: 'presentation' }, h('span', {}, '#'), h('span', {}, 'Hit'), h('span', { class: 'lgh' }, 'Rank in each leg'), h('span', { style: 'text-align:right', title: sc.hint }, sc.label + (cmap.size ? ' · cosine' : ''))))
      const graphable = !!(st.index?.plugin === 'code-index' && typeof L.openGraph === 'function' && L.caps()?.indexes?.find(c => c.key === st.index.key)?.graph)
      for (const x of m.hits) {
        const lab = L.label(x.top, st.index?.plugin, x.key)
        const canGraph = graphable && !!x.top && !!(x.top.path || x.top.qualified_name || x.top.name)
        const ranks = legIds.map(id => ({ id, v: x.legs?.[id] }))
        const best = Math.min(...ranks.filter(r => r.v).map(r => r.v.rank), Infinity)
        const chips = ranks.map(r => r.v ? h('span', { class: 'chip' + (r.v.rank === best && ranks.filter(q => q.v).length > 1 ? ' top' : ''), 'data-leg': r.id, title: `${r.id}: rank ${r.v.rank}, raw ${r.v.raw}${r.v.cosine != null ? ', cosine ' + r.v.cosine : ''}` }, `${r.id} ${r.v.rank}`) : h('span', { class: 'chip no', 'data-leg': r.id, title: `${r.id}: not found by this leg` }, `${r.id} –`))
        const row = h('div', { class: 'rr', role: 'option', id: idOf(x.key), 'data-key': x.key, 'aria-selected': 'false', 'aria-label': `${x.rank}. ${lab.full}${lab.subFull ? ', ' + lab.subFull : ''}`, onclick: () => L.select(L.state.selected === x.key ? null : x.key), onmouseenter: () => L.hover(x.key), onmouseleave: () => L.hover(null) },
          h('span', { class: 'rk' }, String(x.rank)),
          h('div', {}, h('div', { class: 'tt', title: lab.full }, lab.title), lab.sub || dups.has(x.key) || canGraph ? h('div', { class: 'sb' }, h('span', { title: lab.subFull }, lab.sub), canGraph ? h('button', { type: 'button', class: 'gb', title: 'Open the call graph of this hit', 'aria-label': `Open the call graph of ${lab.full}`, onclick: e => { e.stopPropagation(); L.openGraph(x.top) } }, 'Graph') : '', dups.has(x.key) ? h('span', { class: 'dup', title: `cosine ${dups.get(x.key).cos.toFixed(3)} to hit ${dups.get(x.key).rank}` }, `same text as #${dups.get(x.key).rank}`) : '') : '', lab.body ? h('div', { class: 'sn' }, clip(lab.body, 220)) : ''),
          h('div', { class: 'lg2' }, ...chips),
          h('div', { class: 'sc' }, h('div', { title: `${sc.label} ${x.score}` }, sg(x.score)), h('div', { class: 'bar2', 'aria-hidden': 'true' }, h('i', { style: `width:${sc.bar(x.score).toFixed(1)}%` })), cmap.has(x.key) ? h('div', { class: 'rs-cs' }, `cos ${Number(cmap.get(x.key)).toFixed(3)}`) : ''))
        list.append(row); rows.push({ x, row })
      }
      // the one reading: how many hits only one leg found
      const multi = legIds.length > 1
      if (multi) {
        const only = m.hits.filter(x => Object.keys(x.legs || {}).length === 1)
        const by = {}; for (const x of only) { const id = Object.keys(x.legs)[0]; by[id] = (by[id] || 0) + 1 }
        const split = Object.entries(by).map(([k, v]) => `${k} ${v}`).join(', ')
        f.read.textContent = only.length === m.hits.length ? `No hit was found by more than one leg (${split}): the legs disagree completely on these ${m.hits.length}.` : only.length ? `${only.length} of ${m.hits.length} hits came from one leg only (${split}); the rest from more than one.` : `All ${m.hits.length} hits were found by every leg: the legs agree.`
      } else f.read.textContent = `${m.hits.length} hits from one leg (${legIds[0] || m.route}); there is no second opinion to compare it with.`
      mark()
    }
    function mark() {
      const st = L.state
      const fs = st.focusStage && /^leg:/.test(st.focusStage) ? st.focusStage.slice(4) : null
      for (const { x, row } of rows) {
        const sel = st.selected === x.key
        row.classList.toggle('sel', sel); row.setAttribute('aria-selected', String(sel))
        row.classList.toggle('hov', st.hover === x.key)
        const from = fs ? !!x.legs?.[fs] : null
        row.classList.toggle('dim', fs != null && !from)
        for (const c of row.querySelectorAll('.chip')) c.classList.toggle('rs-mk', fs != null && c.dataset.leg === fs && from)
      }
      list.setAttribute('aria-activedescendant', st.selected ? idOf(st.selected) : '')
      if (st.selected) { const r = rows.find(r => r.x.key === st.selected); if (r && !list.matches(':hover')) r.row.scrollIntoView({ block: 'nearest' }) }
    }
    list.addEventListener('keydown', e => {
      if (!rows.length) return
      const i = rows.findIndex(r => r.x.key === L.state.selected)
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); const n = Math.max(0, Math.min(rows.length - 1, i < 0 ? 0 : i + (e.key === 'ArrowDown' ? 1 : -1))); L.select(rows[n].x.key) }
      else if (e.key === 'Home') { e.preventDefault(); L.select(rows[0].x.key) }
      else if (e.key === 'End') { e.preventDefault(); L.select(rows[rows.length - 1].x.key) }
      else if (e.key === 'Enter') { e.preventDefault(); if (i < 0) L.select(rows[0].x.key); $('.lab-insp')?.setAttribute('tabindex', '-1'); $('.lab-insp')?.focus({ preventScroll: false }) }
    })
    return { update(st) { if (ranFor !== st.result || phase !== L.phase()) build(); else mark() }, destroy() { list.replaceChildren() } }
  },
})
}
