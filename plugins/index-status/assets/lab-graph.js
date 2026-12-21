// Search lab, Graph view (code-index only): the call graph around one symbol, file or package, exactly as the indexer
// prints it (`code-index graph --json`, schema code-graph/1). Nothing is computed here beyond the picture: callers sit to the left
// of the target, callees to the right (dagre, left to right). A click on a box centres the graph on it; Back and the trail
// walk the way back. Everything the indexer sends goes on the page through textContent or SVG attributes, never as markup.
{
const L = window.IXLab
if (!L) throw new Error('lab-graph.js needs search.js')
const { h, api, store } = window.IXShell
const { clip } = L.util
const NS = 'http://www.w3.org/2000/svg'
const sv = (tag, attrs = {}, ...kids) => { const e = document.createElementNS(NS, tag); for (const [k, v] of Object.entries(attrs)) if (v != null) e.setAttribute(k, v); for (const c of kids.flat()) if (c != null) e.append(c.nodeType ? c : document.createTextNode(String(c))); return e }

const NH = 40
const OPT_KEY = 'ixs-graph-opts'
const DEFAULTS = { dir: 'both', depth: 1, level: 'symbol', cap: 25, tests: false, exact: false }
const ENUMS = { dir: ['both', 'in', 'out'], level: ['symbol', 'file', 'package'], depth: [1, 2, 3, 4, 5], cap: [10, 25, 50] }
const DIR_LABEL = { both: 'Callers and callees', in: 'Callers only', out: 'Callees only' }
const loadOpts = () => {
  let s = {}
  try { s = JSON.parse(store.get(OPT_KEY) || '{}') } catch { /* defaults */ }
  const o = { ...DEFAULTS }
  for (const k of ['dir', 'level', 'depth', 'cap']) if (ENUMS[k].includes(s[k])) o[k] = s[k]
  o.tests = s.tests === true; o.exact = s.exact === true
  return o
}

const css = `
.gr .gr-head{display:flex;align-items:center;gap:8px;position:relative;margin:0 0 4px}
.gr .gr-head h3{font-size:18px;font-weight:700;margin:0}
.gr .gr-i{width:20px;height:20px;border-radius:50%;border:1px solid var(--mut);background:none;color:var(--mut);font:600 12px Inter,system-ui,sans-serif;line-height:1;padding:0;cursor:pointer;display:inline-flex;align-items:center;justify-content:center}
.gr .gr-i:hover,.gr .gr-i[aria-expanded=true]{color:var(--ink);border-color:var(--ink)}
.gr .gr-i:focus-visible{outline:2px solid var(--teal);outline-offset:2px}
.gr .gr-tip{position:absolute;left:0;top:28px;z-index:6;background:var(--ink);color:var(--bg);font-size:12.5px;line-height:1.45;padding:9px 12px;border-radius:3px;max-width:min(380px,92vw)}
.gr .gr-tip p{margin:0 0 6px}.gr .gr-tip p:last-child{margin:0}
.gr .gr-form{display:flex;flex-wrap:wrap;gap:6px 14px;align-items:flex-end;margin:4px 0 6px}
.gr .gr-form label{display:flex;flex-direction:column;gap:1px;font-size:12px;color:var(--mut)}
.gr .gr-form label.gr-t{flex:1 1 200px;min-width:160px}
.gr .gr-form label.gr-c{flex-direction:row;align-items:center;gap:7px;font-size:13.5px;color:var(--ink);min-height:32px}
.gr .gr-form input[type=text],.gr .gr-form select{background:transparent;color:var(--ink);border:0;border-bottom:1px solid var(--rule2);font:13px "JetBrains Mono",ui-monospace,monospace;padding:4px 2px;min-height:32px;border-radius:0}
.gr .gr-form select option{background:var(--bg);color:var(--ink)}
.gr .gr-form input[type=checkbox]{accent-color:var(--teal);width:16px;height:16px}
.gr .gr-form input:focus-visible,.gr .gr-form select:focus-visible{outline:2px solid var(--teal);outline-offset:2px}
.gr .gr-form button{margin:0}
.gr .gr-form button[aria-disabled=true]{opacity:.45;cursor:not-allowed}
.gr .gr-trail{display:flex;flex-wrap:wrap;align-items:baseline;gap:0 6px;font:12px "JetBrains Mono",ui-monospace,monospace;color:var(--mut);margin:0 0 4px}
.gr .gr-trail button{background:none;border:0;border-bottom:1px solid var(--rule2);color:var(--teal);font:inherit;padding:1px 0;min-height:24px;cursor:pointer;max-width:240px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.gr .gr-trail .cur{color:var(--ink);font-weight:600}
.gr .gr-stale{margin:4px 0;padding:0 0 0 10px;border-left:3px solid var(--ink);font-size:13.5px}
.gr .gr-notes{margin:4px 0;font-size:12.5px;color:var(--mut)}
.gr .gr-notes summary{cursor:pointer;color:var(--teal);width:max-content;text-decoration:underline;text-decoration-color:var(--rule2);text-underline-offset:3px}
.gr .gr-notes ul{margin:4px 0 0;padding-left:18px;font:12px/1.45 "JetBrains Mono",ui-monospace,monospace;overflow-wrap:anywhere}
.gr .gr-wrap{overflow:auto;border-top:1px solid var(--rule);border-bottom:1px solid var(--rule);margin-top:6px;max-height:min(72vh,820px);outline:none}
.gr .gr-wrap:focus-visible{outline:2px solid var(--teal);outline-offset:2px}
.lab-view .gr svg.gr-svg{display:block;width:auto;max-width:none;overflow:visible}
.gr svg .gr-e{fill:none;stroke:var(--mut);stroke-opacity:.6;transition:stroke-opacity .12s}
.gr svg.gr-hv .gr-e{stroke-opacity:.12}
.gr svg.gr-hv .gr-e.gr-on{stroke-opacity:.95;stroke:var(--teal)}
.gr svg g.gr-n{cursor:pointer}
.gr svg g.gr-n rect.bx{fill:var(--panel);stroke:var(--rule2);stroke-width:1}
.gr svg g.gr-n.gr-tg rect.bx{stroke:var(--teal);stroke-width:2.5;cursor:default}
.gr svg g.gr-n.gr-tg{cursor:default}
.gr svg.gr-hv g.gr-n{opacity:.4}
.gr svg.gr-hv g.gr-n.gr-on{opacity:1}
.gr svg g.gr-n.gr-on rect.bx{stroke:var(--teal)}
.gr svg text.gr-mo{fill:var(--teal);font-weight:700}
@media (prefers-reduced-motion:reduce){.gr svg .gr-e{transition:none}}
`
let cssDone = false

// one pending request from the Results rows ("Graph" on a hit), taken by the view the next time it updates
let pending = null
const tail = (p, n) => String(p).split('/').filter(Boolean).slice(-n).join('/')
// what a hit stands for: a symbol by path:line, a file or a comment by its path
function targetOf(top) {
  if (!top || typeof top !== 'object') return null
  if (top.kind === 'file' && top.path) return { target: String(top.path), level: 'file' }
  if (top.kind === 'text' && top.path) return { target: String(top.path), level: 'file' }
  if (top.path && top.line) return { target: `${top.path}:${top.line}`, level: 'symbol' }
  const q = top.qualified_name || top.name
  return q ? { target: String(q), level: 'symbol' } : null
}
// what a drawn node stands for when it is clicked: the same forms the indexer accepts as a target
const nodeTarget = (n, level) => (level === 'symbol' ? (n.path && n.line > 0 ? `${n.path}:${n.line}` : n.qualified_name) : (n.path || n.qualified_name))
const nodeLabel = (n, level) => (level === 'file' ? tail(n.qualified_name, 1) : level === 'package' ? tail(n.qualified_name, 2) : String(n.qualified_name))

L.openGraph = top => {
  const t = targetOf(top)
  if (!t) return false
  pending = t
  L.show('graph')
  return true
}

L.register({
  id: 'graph', label: 'Graph', order: 8, only: ['code-index'], solo: true,
  mount(el, ctx) {
    if (!cssDone) { document.head.append(h('style', {}, css)); cssDone = true }
    const o = loadOpts()
    let target = '', cur = null, result = null, busy = false, error = '', trail = [], seq = 0, ctl = null, lastSel = undefined, ixKey = ''
    const root = h('div', { class: 'gr' })
    el.replaceChildren(root)

    // header with the (i) legend
    const legend = h('div', { class: 'gr-tip', id: 'gr-legend', role: 'tooltip', hidden: true },
      h('p', {}, 'The framed box is the target. Callers sit to its left, callees to its right.'),
      h('p', {}, 'Line width follows the number of call sites. A dashed line is a link the indexer inferred, not resolved exactly.'),
      h('p', {}, '"+N more" is the number of neighbours left out by the per-node limit or the depth.'),
      h('p', {}, 'Click a box to centre the graph on it. Hover or focus a box to follow its links.'))
    let pinned = false
    const info = h('button', { type: 'button', class: 'gr-i', 'aria-label': 'What the drawing shows', 'aria-expanded': 'false', 'aria-describedby': 'gr-legend' }, 'i')
    const showTip = on => { legend.hidden = !on; info.setAttribute('aria-expanded', String(on)) }
    info.addEventListener('mouseenter', () => showTip(true))
    info.addEventListener('mouseleave', () => { if (!pinned) showTip(false) })
    info.addEventListener('focus', () => showTip(true))
    info.addEventListener('blur', () => { if (!pinned) showTip(false) })
    info.addEventListener('click', () => { pinned = !pinned; showTip(pinned) })
    info.addEventListener('keydown', e => { if (e.key === 'Escape') { pinned = false; showTip(false) } })
    const head = h('div', { class: 'gr-head' }, h('h3', {}, 'Graph'), info, legend)

    // controls
    const tin = h('input', { type: 'text', id: 'gr-target', 'data-fid': 'gr-target', maxlength: 300, autocomplete: 'off', spellcheck: 'false', placeholder: 'symbol name, path:line or file path' })
    tin.addEventListener('keydown', e => { if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); go() } })
    const sel = (key, vals, text) => {
      const s = h('select', { 'data-fid': 'gr-' + key, id: 'gr-' + key }, ...vals.map(v => h('option', { value: String(v), selected: String(o[key]) === String(v) ? true : null }, text ? text(v) : String(v))))
      s.addEventListener('change', () => { o[key] = typeof vals[0] === 'number' ? Number(s.value) : s.value; saveOpts(); rerun() })
      return s
    }
    const chk = (key, label) => {
      const c = h('input', { type: 'checkbox', id: 'gr-' + key, 'data-fid': 'gr-' + key, checked: o[key] ? true : null })
      c.addEventListener('change', () => { o[key] = c.checked; saveOpts(); rerun() })
      return h('label', { class: 'gr-c', for: 'gr-' + key }, c, label)
    }
    const dirSel = sel('dir', ENUMS.dir, v => DIR_LABEL[v]), depthSel = sel('depth', ENUMS.depth), levelSel = sel('level', ENUMS.level), capSel = sel('cap', ENUMS.cap)
    const testsBox = chk('tests', 'Tests'), exactBox = chk('exact', 'Exact only')
    const showBtn = h('button', { type: 'button', class: 'pb', 'data-fid': 'gr-show', onclick: () => go() }, 'Show')
    const backBtn = h('button', { type: 'button', class: 'tb ink', 'data-fid': 'gr-back', 'aria-disabled': 'true', onclick: () => back() }, 'Back')
    const form = h('div', { class: 'gr-form' },
      h('label', { class: 'gr-t', for: 'gr-target' }, 'Target', tin),
      h('label', { for: 'gr-dir' }, 'Direction', dirSel), h('label', { for: 'gr-depth' }, 'Depth', depthSel), h('label', { for: 'gr-level' }, 'Level', levelSel), h('label', { for: 'gr-cap' }, 'Per node', capSel),
      testsBox, exactBox, showBtn, backBtn)
    const trailEl = h('div', { class: 'gr-trail', 'aria-label': 'Where you came from' })
    const read = h('p', { class: 'read', role: 'status' })
    const staleEl = h('p', { class: 'gr-stale', hidden: true })
    const notesEl = h('div', { class: 'gr-notes', hidden: true })
    const body = h('div', { class: 'gr-body' })
    root.append(head, form, trailEl, read, staleEl, notesEl, body)

    const saveOpts = () => store.set(OPT_KEY, JSON.stringify(o))
    const caps = () => (L.caps()?.indexes || []).find(c => c.key === L.state.index?.key)
    const syncForm = () => {
      dirSel.value = o.dir; depthSel.value = String(o.depth); levelSel.value = o.level; capSel.value = String(o.cap)
      testsBox.querySelector('input').checked = o.tests; exactBox.querySelector('input').checked = o.exact
      // the indexer refuses a tests-only graph at file or package level and for callees only: say so by disabling, not by failing
      const noTests = o.level !== 'symbol' || o.dir === 'out'
      const tb = testsBox.querySelector('input'); tb.disabled = noTests; if (noTests && o.tests) { o.tests = false; tb.checked = false }
      backBtn.setAttribute('aria-disabled', String(!trail.length))
    }

    function go() { const t = tin.value.trim(); if (t) load(t, cur ? true : false); else { tin.focus() } }
    function rerun() { syncForm(); if (target) load(target, false) }
    function back() { const prev = trail.pop(); if (prev) { tin.value = prev.target; load(prev.target, false, true) } else syncForm() }

    // push: the graph being left goes on the trail. keepTrail: a Back or a trail click, the trail was already cut.
    async function load(t, push, keepTrail) {
      const ix = L.state.index
      if (!ix || ix.plugin !== 'code-index') return
      const my = ++seq
      if (ctl) ctl.abort()
      ctl = new AbortController()
      syncForm()
      busy = true; error = ''; draw()
      const q = new URLSearchParams({ plugin: 'code-index', index: ix.index, path: ix.path || '', target: t, dir: o.dir, depth: String(o.depth), cap: String(o.cap), level: o.level, tests: o.tests ? '1' : '0', exact: o.exact ? '1' : '0' })
      const r = await api('/api/graph?' + q.toString(), 'GET', undefined, ctl.signal)
      if (my !== seq) return
      ctl = null; busy = false
      if (!r.ok || r.body.ok === false || r.body.schema !== 'code-graph/1') {
        result = null
        error = r.body.error || (r.ok ? 'the indexer sent something that is not a code graph' : `HTTP ${r.status}`)
      } else {
        if (push && cur && !keepTrail) { trail.push(cur); if (trail.length > 30) trail.shift() }
        result = r.body; target = t
        cur = { target: t, label: nodeLabel(r.body.target, r.body.level) }
        tin.value = t
      }
      syncForm(); draw()
    }

    function draw() {
      const c = caps()
      body.replaceChildren(); notesEl.hidden = true; staleEl.hidden = true
      renderTrail()
      if (c && !c.graph) { read.textContent = ''; body.append(h('p', { class: 'lab-empty' }, 'The installed code-index has no graph command. Update the code-index plugin, then reload this page.')); return }
      if (busy) { read.textContent = 'Reading the graph.'; return }
      if (error) { read.textContent = ''; body.append(h('p', { class: 'lab-empty red', role: 'alert' }, error)); return }
      if (!result) { read.textContent = ''; body.append(h('p', { class: 'lab-empty' }, 'No target yet. Type a symbol above, or select a hit in Results and open it here.')); return }
      drawGraph(result)
    }
    function renderTrail() {
      if (!cur) { trailEl.replaceChildren(); return }
      trailEl.replaceChildren(...trail.flatMap((t, i) => [h('button', { type: 'button', title: t.target, onclick: () => { const to = trail[i]; trail = trail.slice(0, i); tin.value = to.target; load(to.target, false, true) } }, clip(t.label, 34)), '›']), h('span', { class: 'cur', 'aria-current': 'true', title: cur.target }, clip(cur.label, 40)))
    }

    function drawGraph(g) {
      const level = g.level, nodes = Array.isArray(g.nodes) ? g.nodes : [], edges = Array.isArray(g.edges) ? g.edges : []
      const tg = g.target
      const cut = Number(g.truncation && g.truncation.neighbours_cut) || 0
      read.textContent = `${nodes.length} ${level === 'symbol' ? 'symbols' : level === 'file' ? 'files' : 'packages'} and ${edges.length} links around ${nodeLabel(tg, level)}${g.tests_only ? ', tests that reach it' : ''}${cut ? `; ${cut} more neighbours were left out by the limit of ${g.cap} per node` : ''}.`
      if (Number(g.stale_files) > 0) { staleEl.textContent = `${g.stale_files} file${g.stale_files === 1 ? '' : 's'} changed since indexing: the graph may be out of date.`; staleEl.hidden = false }
      const notes = Array.isArray(g.notes) ? g.notes.filter(n => typeof n === 'string' && n) : []
      if (notes.length) { notesEl.replaceChildren(h('details', {}, h('summary', {}, `${notes.length} note${notes.length === 1 ? '' : 's'} from the indexer`), h('ul', {}, ...notes.map(n => h('li', {}, n))))); notesEl.hidden = false }
      if (!window.dagre || !window.dagre.graphlib) { body.append(h('p', { class: 'lab-empty red' }, 'The layout library did not load, so the graph cannot be drawn.')); return }
      // size of a box from its text
      const dims = new Map(nodes.map(n => { const name = clip(nodeLabel(n, level), 30); return [n.id, { name, w: Math.max(116, Math.min(236, Math.round(name.length * 7 + 20))) }] }))
      const dg = new dagre.graphlib.Graph().setGraph({ rankdir: 'LR', nodesep: 10, ranksep: 58, marginx: 10, marginy: 10 }).setDefaultEdgeLabel(() => ({}))
      for (const n of nodes) dg.setNode(n.id, { width: dims.get(n.id).w, height: NH })
      const sites = new Map()
      for (const e of edges) {
        if (e.from === e.to || !dims.has(e.from) || !dims.has(e.to)) continue
        const k = e.from + '\0' + e.to
        const prev = sites.get(k)
        sites.set(k, prev ? { ...prev, sites: prev.sites + (Number(e.sites) || 1), exact: prev.exact && e.provenance === 'exact' } : { a: e.from, b: e.to, sites: Number(e.sites) || 1, exact: e.provenance === 'exact', path: e.path, line: e.line })
        dg.setEdge(e.from, e.to)
      }
      dagre.layout(dg)
      const gr = dg.graph(), W = Math.ceil(gr.width), H = Math.ceil(gr.height)
      const svg = sv('svg', { class: 'gr-svg', width: W, height: H, viewBox: `0 0 ${W} ${H}`, role: 'group', 'aria-label': `Call graph around ${nodeLabel(tg, level)}: ${nodes.length} nodes, ${edges.length} links` })
      svg.append(sv('defs', {}, sv('marker', { id: 'gr-arr', viewBox: '0 0 8 8', refX: 7, refY: 4, markerWidth: 7, markerHeight: 7, markerUnits: 'userSpaceOnUse', orient: 'auto' }, sv('path', { d: 'M0,0 L8,4 L0,8 z', style: 'fill:var(--mut);fill-opacity:.8' }))))
      const line = window.d3 && window.d3.line ? window.d3.line().x(p => p.x).y(p => p.y).curve(window.d3.curveBasis) : pts => 'M' + pts.map(p => `${p.x},${p.y}`).join('L')
      const edgeEls = [], nodeEls = new Map(), nb = new Map(nodes.map(n => [n.id, new Set()]))
      for (const s of sites.values()) {
        const pts = dg.edge(s.a, s.b).points
        const w = Math.max(1, Math.min(6, 1 + Math.sqrt(s.sites - 1) * 0.9))
        const p = sv('path', { class: 'gr-e', d: line(pts), 'stroke-width': w.toFixed(2), 'stroke-dasharray': s.exact ? null : '5 3', 'marker-end': 'url(#gr-arr)' }, sv('title', {}, `${nodeLabel(nodes.find(n => n.id === s.a), level)} → ${nodeLabel(nodes.find(n => n.id === s.b), level)}\n${s.sites} call site${s.sites === 1 ? '' : 's'}${s.exact ? '' : ' · inferred'}${s.path ? `\n${s.path}${s.line ? ':' + s.line : ''}` : ''}`))
        edgeEls.push({ s, p }); svg.append(p)
        nb.get(s.a)?.add(s.b); nb.get(s.b)?.add(s.a)
      }
      const mark = id => {
        svg.classList.toggle('gr-hv', !!id)
        for (const { s, p } of edgeEls) p.classList.toggle('gr-on', !!id && (s.a === id || s.b === id))
        for (const [nid, gEl] of nodeEls) gEl.classList.toggle('gr-on', !!id && (nid === id || nb.get(id)?.has(nid)))
      }
      for (const n of nodes) {
        const p = dg.node(n.id), d = dims.get(n.id), isT = n.id === tg.id, more = (Number(n.more_in) || 0) + (Number(n.more_out) || 0)
        const tip = [n.qualified_name, `${n.kind}${n.path ? ` · ${n.path}${n.line ? ':' + n.line : ''}` : ''}`, n.more_in ? `${n.more_in} more caller${n.more_in === 1 ? '' : 's'} not shown` : '', n.more_out ? `${n.more_out} more callee${n.more_out === 1 ? '' : 's'} not shown` : '', n.unresolved ? `${n.unresolved} unresolved call${n.unresolved === 1 ? '' : 's'}` : ''].filter(Boolean).join('\n')
        const grp = sv('g', { class: 'gr-n' + (isT ? ' gr-tg' : ''), transform: `translate(${(p.x - d.w / 2).toFixed(1)},${(p.y - NH / 2).toFixed(1)})`, tabindex: 0, role: isT ? 'img' : 'button', 'aria-label': `${n.qualified_name}, ${n.kind}${isT ? ', the target' : ', press Enter to centre the graph on it'}${more ? `, ${more} more not shown` : ''}`, 'data-id': n.id })
        grp.append(sv('rect', { class: 'bx', width: d.w, height: NH }))
        grp.append(sv('text', { x: 8, y: 16, class: 'ink', style: 'font-weight:600;font-size:12px' }, d.name))
        grp.append(sv('text', { x: 8, y: 31, class: 'mono', style: 'font-size:10.5px' }, n.kind))
        if (more) grp.append(sv('text', { x: d.w - 8, y: 31, class: 'mono gr-mo', 'text-anchor': 'end', style: 'font-size:10.5px' }, `+${more} more`))
        grp.append(sv('title', {}, tip))
        grp.addEventListener('mouseenter', () => mark(n.id)); grp.addEventListener('mouseleave', () => mark(null))
        grp.addEventListener('focus', () => mark(n.id)); grp.addEventListener('blur', () => mark(null))
        if (!isT) {
          const act = () => { if (busy) return; const t = nodeTarget(n, level); if (t) load(t, true) }
          grp.addEventListener('click', act)
          grp.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); act() } })
        }
        nodeEls.set(n.id, grp); svg.append(grp)
      }
      const wrap = h('div', { class: 'gr-wrap', tabindex: 0, role: 'region', 'aria-label': 'Call graph, scrollable' }, svg)
      body.append(wrap)
      const tp = dg.node(tg.id)
      requestAnimationFrame(() => { if (tp && wrap.isConnected) { wrap.scrollLeft = Math.max(0, tp.x - wrap.clientWidth / 2); wrap.scrollTop = Math.max(0, tp.y - wrap.clientHeight / 2) } })
    }

    // a hit chosen in Results: the box fills with it and the graph opens
    function adopt(t) {
      o.level = t.level; saveOpts(); syncForm()
      tin.value = t.target; trail = []; cur = null
      load(t.target, false)
    }
    syncForm(); draw()
    return {
      update(st) {
        if (!st.index || st.index.plugin !== 'code-index') return
        if (ixKey !== st.index.key) { ixKey = st.index.key; result = null; error = ''; trail = []; cur = null; target = ''; tin.value = ''; lastSel = undefined; draw() }
        if (pending) { const t = pending; pending = null; lastSel = st.selected; adopt(t); return }
        if (st.selected !== lastSel) {
          lastSel = st.selected
          const m = ctx.model(), hit = st.selected && m ? m.hits.find(x => x.key === st.selected) : null
          const t = hit ? targetOf(hit.top) : null
          if (t && t.target !== target) adopt(t)
        }
        const c = caps()
        if (c && !c.graph && !body.querySelector('.lab-empty')) draw()
      },
      destroy() { if (ctl) ctl.abort(); root.replaceChildren() },
    }
  },
})
}
