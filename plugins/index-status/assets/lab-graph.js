// Search lab, Graph view (code-index only): the call graph around one symbol, file or package, exactly as the indexer
// prints it (`code-index graph --json`, schema code-graph/1). Nothing is computed here beyond the picture: callers sit to the left
// of the target, callees to the right (dagre, left to right). A click on a box centres the graph on it; Back and the trail
// walk the way back. Everything the indexer sends goes on the page through textContent or SVG attributes, never as markup.
{
const L = window.IXLab
if (!L) throw new Error('lab-graph.js needs search.js')
const { h, api, store } = window.IXShell
const { clip } = L.util
const N = () => window.IXNav || {}
const NS = 'http://www.w3.org/2000/svg'
const sv = (tag, attrs = {}, ...kids) => { const e = document.createElementNS(NS, tag); for (const [k, v] of Object.entries(attrs)) if (v != null) e.setAttribute(k, v); for (const c of kids.flat()) if (c != null) e.append(c.nodeType ? c : document.createTextNode(String(c))); return e }

const NH = 40, MAXROWS = 9, GAPY = 10, GAPX = 58, COLGAP = 14, PAD = 12
const OPT_KEY = 'ixs-graph-opts'
const DEFAULTS = { dir: 'both', depth: 1, level: 'symbol', cap: 25, tests: false, exact: false, kinds: null }
// what the indexer follows when --kinds is not given: only used to pre-tick the boxes before the first answer says it
const KDEF = { symbol: ['calls', 'implements', 'extends'], file: ['calls'], package: ['calls'] }
const ENUMS = { dir: ['both', 'in', 'out'], level: ['symbol', 'file', 'package'], depth: [1, 2, 3, 4, 5], cap: [10, 25, 50] }
const DIR_LABEL = { both: 'Callers and callees', in: 'Callers only', out: 'Callees only' }
const loadOpts = () => {
  let s = {}
  try { s = JSON.parse(store.get(OPT_KEY) || '{}') } catch { /* defaults */ }
  const o = { ...DEFAULTS }
  for (const k of ['dir', 'level', 'depth', 'cap']) if (ENUMS[k].includes(s[k])) o[k] = s[k]
  o.tests = s.tests === true; o.exact = s.exact === true   // the edge kinds are not remembered: each level starts on the indexer's default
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
.gr .gr-tog{margin:0 0 0 12px}
.gr .gr-zoom[hidden]+.gr-tog{margin-left:auto}
.gr .gr-wrap{position:relative;overflow:hidden;border-top:1px solid var(--rule);border-bottom:1px solid var(--rule);margin-top:6px;outline:none;cursor:grab}
.gr .gr-wrap.gr-drag{cursor:grabbing}
.gr .gr-wrap:focus-visible{outline:2px solid var(--teal);outline-offset:2px}
.lab-view .gr svg.gr-svg{display:block;width:100%;max-width:none;overflow:hidden;touch-action:pan-y}
.gr .gr-zoom{display:flex;gap:4px;margin-left:auto}
.gr .gr-zoom[hidden]{display:none}
.gr .gr-zb{background:var(--bg);color:var(--ink);border:1px solid var(--rule2);min-width:30px;min-height:30px;padding:0 8px;font:13px "JetBrains Mono",ui-monospace,monospace;cursor:pointer}
.gr .gr-zb:hover{border-color:var(--ink)}
.gr .gr-zb:focus-visible{outline:2px solid var(--teal);outline-offset:2px}
.gr .gr-ls{border-top:1px solid var(--rule);margin-top:6px;padding-top:8px}
.gr .gr-tl{margin:0 0 6px;font-size:14px;overflow-wrap:anywhere}
.gr .gr-sec h4{font:600 11.5px/1.2 Inter,system-ui,sans-serif;letter-spacing:.07em;text-transform:uppercase;color:var(--mut);margin:14px 0 4px}
.gr .gr-sec ul{list-style:none;margin:0;padding:0}
.gr .gr-sec li{display:grid;grid-template-columns:minmax(0,1fr) auto auto;gap:2px 12px;align-items:center;border-top:1px solid var(--rule);padding:6px 0}
.gr .gr-ln{min-width:0}
.gr .gr-nm{display:block;font-weight:600;font-size:14px;overflow-wrap:anywhere}
.gr .gr-wh{display:block;font:11.5px "JetBrains Mono",ui-monospace,monospace;color:var(--mut);overflow-wrap:anywhere}
.gr .gr-tl .gr-wh{display:inline}
.gr .gr-ct{font:11.5px "JetBrains Mono",ui-monospace,monospace;color:var(--mut);text-align:right}
.gr .gr-mo2{color:var(--teal);font-weight:700}
.gr .gr-go{background:none;border:0;border-bottom:1px solid var(--rule2);color:var(--teal);font:13px Inter,system-ui,sans-serif;min-height:30px;padding:0 2px;cursor:pointer}
.gr .gr-go:focus-visible{outline:2px solid var(--teal);outline-offset:2px}
@media(max-width:640px){.gr .gr-sec li{grid-template-columns:minmax(0,1fr) auto}.gr .gr-ct{grid-column:1;text-align:left}.gr .gr-go{grid-column:2;grid-row:1/3}}
.gr svg .gr-e{fill:none;stroke:var(--mut);stroke-opacity:.6;transition:stroke-opacity .12s}
.gr svg .gr-k-implements{stroke:var(--teal);stroke-opacity:.85}
.gr svg .gr-k-extends{stroke:var(--amber);stroke-opacity:.9}
.gr svg .gr-k-uses{stroke:var(--ink);stroke-opacity:.7;stroke-dasharray:1.5 4;stroke-linecap:round}
.gr svg .gr-k-imports{stroke:var(--ink);stroke-opacity:.6;stroke-dasharray:9 3 2 3}
.gr .gr-kinds{display:flex;flex-wrap:wrap;gap:2px 12px;align-items:center;border:0;margin:0;padding:0;font-size:12px;color:var(--mut)}
.gr .gr-kinds legend{padding:0;margin:0 0 1px;float:left;margin-right:10px;line-height:32px}
.gr .gr-form label.gr-kc{display:inline-flex;flex-direction:row;align-items:center;gap:5px;min-height:32px;font-size:13px;color:var(--ink)}
.gr .gr-kc svg{display:block;width:24px;height:8px;overflow:visible}
.gr .gr-kc input{accent-color:var(--teal);width:16px;height:16px}
.gr .gr-kinds[disabled] .gr-kc{opacity:.45}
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
    let viewMode = null, target = '', cur = null, result = null, busy = false, error = '', trail = [], seq = 0, ctl = null, lastSel = undefined, ixKey = ''
    const root = h('div', { class: 'gr' })
    el.replaceChildren(root)

    // header with the (i) legend
    const legend = h('div', { class: 'gr-tip', id: 'gr-legend', role: 'tooltip', hidden: true },
      h('p', {}, 'The framed box is the target. Callers sit to its left, callees to its right.'),
      h('p', {}, 'Line width follows the number of call sites. A dashed line is a link the indexer inferred, not resolved exactly.'),
      h('p', {}, '"+N more" is the number of neighbours left out by the per-node limit or the depth.'),
      h('p', {}, 'Click a box to centre the graph on it. Hover or focus a box to follow its links.'),
      h('p', { id: 'gr-kinds-tip', hidden: true }, 'Edge kinds: the line next to each kind shows how it is drawn. A link that carries several kinds is drawn in the most specific one (implements, extends, uses, imports, calls) and lists all of them on hover.'))
    let pinned = false
    const info = h('button', { type: 'button', class: 'gr-i', 'aria-label': 'What the drawing shows', 'aria-expanded': 'false', 'aria-describedby': 'gr-legend' }, 'i')
    const showTip = on => { legend.hidden = !on; info.setAttribute('aria-expanded', String(on)) }
    info.addEventListener('mouseenter', () => showTip(true))
    info.addEventListener('mouseleave', () => { if (!pinned) showTip(false) })
    info.addEventListener('focus', () => showTip(true))
    info.addEventListener('blur', () => { if (!pinned) showTip(false) })
    info.addEventListener('click', () => { pinned = !pinned; showTip(pinned) })
    info.addEventListener('keydown', e => { if (e.key === 'Escape') { pinned = false; showTip(false) } })
    const toggleBtn = h('button', { type: 'button', class: 'tb ink gr-tog', hidden: true, 'data-fid': 'gr-view', onclick: () => { viewMode = toggleBtn.textContent === 'Show list' ? 'list' : 'drawing'; draw() } }, 'Show list')
    const zoomBox = h('div', { class: 'gr-zoom', hidden: true })
    const head = h('div', { class: 'gr-head' }, h('h3', {}, 'Graph'), info, zoomBox, toggleBtn, legend)

    // controls
    const tin = h('input', { type: 'text', id: 'gr-target', 'data-fid': 'gr-target', maxlength: 300, autocomplete: 'off', spellcheck: 'false', placeholder: 'symbol name, path:line or file path' })
    tin.addEventListener('keydown', e => { if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); go() } })
    const sel = (key, vals, text) => {
      const s = h('select', { 'data-fid': 'gr-' + key, id: 'gr-' + key }, ...vals.map(v => h('option', { value: String(v), selected: String(o[key]) === String(v) ? true : null }, text ? text(v) : String(v))))
      s.addEventListener('change', () => { o[key] = typeof vals[0] === 'number' ? Number(s.value) : s.value; if (key === 'level') o.kinds = null; saveOpts(); rerun() })   // the kinds of one level are not those of another
      return s
    }
    const chk = (key, label) => {
      const c = h('input', { type: 'checkbox', id: 'gr-' + key, 'data-fid': 'gr-' + key, checked: o[key] ? true : null })
      c.addEventListener('change', () => { o[key] = c.checked; saveOpts(); rerun() })
      return h('label', { class: 'gr-c', for: 'gr-' + key }, c, label)
    }
    const dirSel = sel('dir', ENUMS.dir, v => DIR_LABEL[v]), depthSel = sel('depth', ENUMS.depth), levelSel = sel('level', ENUMS.level), capSel = sel('cap', ENUMS.cap)
    const testsBox = chk('tests', 'Tests'), exactBox = chk('exact', 'Exact only')
    // edge kinds: one box per kind the level offers; each carries a sample of its line, which is also the legend of the drawing
    const kindsBox = h('fieldset', { class: 'gr-kinds', hidden: true, 'data-fid': 'gr-kinds' }, h('legend', {}, 'Edge kinds'))
    const kindsOn = () => o.kinds || (result && result.level === o.level && Array.isArray(result.kinds) && result.kinds.length ? result.kinds : KDEF[o.level] || KDEF.symbol)
    function buildKinds() {
      const c = caps(), all = N().kindsFor ? N().kindsFor(o.level) : []
      kindsBox.hidden = !(c && c.kinds && all.length)
      const kt = legend.querySelector('#gr-kinds-tip'); if (kt) kt.hidden = kindsBox.hidden   // the sentence is only there while the boxes are
      if (kindsBox.hidden) return
      kindsBox.disabled = o.tests
      const on = kindsOn()
      kindsBox.replaceChildren(h('legend', {}, 'Edge kinds'), ...all.map(k => {
        const box = h('input', { type: 'checkbox', id: 'gr-k-' + k, 'data-fid': 'gr-k-' + k, checked: on.includes(k) ? true : null })
        box.addEventListener('change', () => {
          const picked = all.filter(x => (x === k ? box.checked : kindsBox.querySelector('#gr-k-' + x)?.checked))
          if (!picked.length) { box.checked = true; return }
          o.kinds = N().pickKinds(picked, o.level, KDEF[o.level]); rerun()
        })
        const sw = sv('svg', { width: 24, height: 8, 'aria-hidden': 'true' }, sv('line', { x1: 1, y1: 4, x2: 23, y2: 4, 'stroke-width': 2, class: 'gr-e gr-k-' + k }))
        return h('label', { class: 'gr-kc', for: 'gr-k-' + k }, box, sw, k)
      }))
    }
    const showBtn = h('button', { type: 'button', class: 'pb', 'data-fid': 'gr-show', onclick: () => go() }, 'Show')
    const backBtn = h('button', { type: 'button', class: 'tb ink', 'data-fid': 'gr-back', 'aria-disabled': 'true', onclick: () => back() }, 'Back')
    const form = h('div', { class: 'gr-form' },
      h('label', { class: 'gr-t', for: 'gr-target' }, 'Target', tin),
      h('label', { for: 'gr-dir' }, 'Direction', dirSel), h('label', { for: 'gr-depth' }, 'Depth', depthSel), h('label', { for: 'gr-level' }, 'Level', levelSel), h('label', { for: 'gr-cap' }, 'Per node', capSel),
      testsBox, exactBox, showBtn, backBtn, kindsBox)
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
      if (o.tests) o.kinds = null   // the indexer refuses --kinds together with --tests
      buildKinds()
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
      if (o.kinds && caps()?.kinds) q.set('kinds', o.kinds.join(','))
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
      body.replaceChildren(); notesEl.hidden = true; staleEl.hidden = true; toggleBtn.hidden = true; zoomBox.hidden = true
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
      const Wf = Math.max(200, Math.round(body.clientWidth || root.clientWidth || 600))
      const Hmax = Math.max(300, Math.min(Math.round(innerHeight * 0.7), 700))
      // ---- layout: dagre gives the columns (ranks) and the order inside them; a crowded column is folded into several
      const dims = new Map(nodes.map(n => {
        const name = clip(nodeLabel(n, level), 30), more = (Number(n.more_in) || 0) + (Number(n.more_out) || 0)
        const sub = level === 'symbol' ? `${n.kind} · ${tail(n.path || '', 1)}${n.line > 0 ? ':' + n.line : ''}` : n.kind
        const subc = clip(sub, 34)
        return [n.id, { name, sub: subc, more, w: Math.max(120, Math.min(250, Math.round(Math.max(name.length * 7 + 18 + (more ? 62 : 0), subc.length * 6.3 + 16)))) }]
      }))
      const dg = new dagre.graphlib.Graph().setGraph({ rankdir: 'LR', nodesep: 10, ranksep: 58, marginx: 0, marginy: 0 }).setDefaultEdgeLabel(() => ({}))
      for (const n of nodes) dg.setNode(n.id, { width: dims.get(n.id).w, height: NH })
      const sites = new Map()
      for (const e of edges) {
        if (e.from === e.to || !dims.has(e.from) || !dims.has(e.to)) continue
        const k = e.from + '\0' + e.to
        const prev = sites.get(k)
        const ek = N().edgeKinds ? N().edgeKinds(e) : []
        sites.set(k, prev ? { ...prev, sites: prev.sites + (Number(e.sites) || 1), exact: prev.exact && e.provenance === 'exact', kinds: [...new Set([...prev.kinds, ...ek])] } : { a: e.from, b: e.to, sites: Number(e.sites) || 1, exact: e.provenance === 'exact', path: e.path, line: e.line, kinds: ek })
        dg.setEdge(e.from, e.to)
      }
      dagre.layout(dg)
      const cols = new Map()
      for (const n of nodes) { const p = dg.node(n.id), k = Math.round(p.x); (cols.get(k) || cols.set(k, []).get(k)).push({ n, y: p.y }) }
      const groups = [...cols.entries()].sort((a, b) => a[0] - b[0]).map(([, l]) => l.sort((a, b) => a.y - b.y).map(o => o.n))
      const pos = new Map(), gi = new Map()
      const gh = grp => { const rows = Math.ceil(grp.length / Math.ceil(grp.length / MAXROWS)); return rows * NH + (rows - 1) * GAPY }
      const H = Math.max(...groups.map(gh)) + 2 * PAD
      let x0 = PAD, loops = false
      groups.forEach((grp, gix) => {
        const nc = Math.ceil(grp.length / MAXROWS), rows = Math.ceil(grp.length / nc)
        const colW = Array.from({ length: nc }, (_, c) => Math.max(...grp.slice(c * rows, (c + 1) * rows).map(n => dims.get(n.id).w)))
        const y0 = (H - gh(grp)) / 2
        grp.forEach((n, i) => {
          const c = Math.floor(i / rows), r = i % rows
          const off = colW.slice(0, c).reduce((a, b) => a + b + COLGAP, 0)
          pos.set(n.id, { x: x0 + off + colW[c] / 2, y: y0 + r * (NH + GAPY) + NH / 2, w: dims.get(n.id).w })
          gi.set(n.id, gix)
        })
        x0 += colW.reduce((a, b) => a + b, 0) + (nc - 1) * COLGAP + GAPX
      })
      for (const s of sites.values()) if (gi.get(s.a) === gi.get(s.b)) loops = true
      const W = x0 - GAPX + PAD + (loops ? 34 : 0)
      const fitK = Math.min((Wf - 16) / W, (Hmax - 16) / H, 1.25)
      const useList = viewMode ? viewMode === 'list' : (Wf < 640 || fitK < 0.5)
      toggleBtn.textContent = useList ? 'Show drawing' : 'Show list'
      toggleBtn.hidden = false
      if (useList) { drawList(g, level, nodes, sites, tg); return }

      // ---- the drawing, inside a frame that scales it to fit; zoom and pan move a single group
      const Hf = Math.round(Math.max(220, Math.min(Hmax, H * fitK + 16)))
      const vp = { k: fitK, tx: (Wf - W * fitK) / 2, ty: (Hf - H * fitK) / 2 }
      const svg = sv('svg', { class: 'gr-svg', width: Wf, height: Hf, role: 'group', 'aria-label': `Call graph around ${nodeLabel(tg, level)}: ${nodes.length} nodes, ${edges.length} links` })
      const vg = sv('g', { class: 'gr-vp' })
      svg.append(sv('defs', {}, sv('marker', { id: 'gr-arr', viewBox: '0 0 8 8', refX: 7, refY: 4, markerWidth: 7, markerHeight: 7, markerUnits: 'userSpaceOnUse', orient: 'auto' }, sv('path', { d: 'M0,0 L8,4 L0,8 z', style: 'fill:var(--mut);fill-opacity:.8' }))), vg)
      const apply = () => vg.setAttribute('transform', `translate(${vp.tx.toFixed(1)} ${vp.ty.toFixed(1)}) scale(${vp.k.toFixed(4)})`)
      const zoom = f => { const k = Math.max(0.2, Math.min(4, vp.k * f)), r = k / vp.k, cx = Wf / 2, cy = Hf / 2; vp.tx = cx - (cx - vp.tx) * r; vp.ty = cy - (cy - vp.ty) * r; vp.k = k; apply() }
      const fit = () => { vp.k = fitK; vp.tx = (Wf - W * fitK) / 2; vp.ty = (Hf - H * fitK) / 2; apply() }
      const route = (a, b) => {
        const A = pos.get(a), B = pos.get(b), ga = gi.get(a), gb = gi.get(b)
        if (ga < gb) { const x1 = A.x + A.w / 2, x2 = B.x - B.w / 2, dx = Math.max(24, (x2 - x1) / 2); return `M${x1},${A.y}C${x1 + dx},${A.y} ${x2 - dx},${B.y} ${x2},${B.y}` }
        if (ga > gb) { const x1 = A.x - A.w / 2, x2 = B.x + B.w / 2, dx = Math.max(24, (x1 - x2) / 2); return `M${x1},${A.y}C${x1 - dx},${A.y} ${x2 + dx},${B.y} ${x2},${B.y}` }
        const x1 = A.x + A.w / 2, x2 = B.x + B.w / 2, bx = Math.max(x1, x2) + 30
        return `M${x1},${A.y}C${bx},${A.y} ${bx},${B.y} ${x2},${B.y}`
      }
      const byId = new Map(nodes.map(n => [n.id, n]))
      const edgeEls = [], nodeEls = new Map(), nb = new Map(nodes.map(n => [n.id, new Set()]))
      for (const s of sites.values()) {
        const dk = N().drawKind ? N().drawKind(s.kinds) : 'calls', many = s.kinds.length > 1 || (s.kinds.length === 1 && s.kinds[0] !== 'calls')
        const p = sv('path', { class: 'gr-e' + (s.kinds.length ? ' gr-k-' + dk : ''), d: route(s.a, s.b), 'stroke-width': Math.max(1, Math.min(6, 1 + Math.sqrt(s.sites - 1) * 0.9)).toFixed(2), 'stroke-dasharray': s.exact || dk === 'uses' || dk === 'imports' ? null : '5 3', 'marker-end': 'url(#gr-arr)' }, sv('title', {}, `${nodeLabel(byId.get(s.a), level)} → ${nodeLabel(byId.get(s.b), level)}\n${s.sites} ${many ? 'site' : 'call site'}${s.sites === 1 ? '' : 's'}${many ? ' · ' + s.kinds.join(', ') : ''}${s.exact ? '' : ' · inferred'}${s.path ? `\n${s.path}${s.line ? ':' + s.line : ''}` : ''}`))
        edgeEls.push({ s, p }); vg.append(p)
        nb.get(s.a)?.add(s.b); nb.get(s.b)?.add(s.a)
      }
      const mark = id => {
        svg.classList.toggle('gr-hv', !!id)
        for (const { s, p } of edgeEls) p.classList.toggle('gr-on', !!id && (s.a === id || s.b === id))
        for (const [nid, gEl] of nodeEls) gEl.classList.toggle('gr-on', !!id && (nid === id || nb.get(id)?.has(nid)))
      }
      const reveal = id => {
        const p = pos.get(id); if (!p) return
        const sx = p.x * vp.k + vp.tx, sy = p.y * vp.k + vp.ty, hw = p.w / 2 * vp.k + 8, hh = NH / 2 * vp.k + 8
        const dx = sx - hw < 0 ? hw - sx : sx + hw > Wf ? Wf - sx - hw : 0, dy = sy - hh < 0 ? hh - sy : sy + hh > Hf ? Hf - sy - hh : 0
        if (dx || dy) { vp.tx += dx; vp.ty += dy; apply() }
      }
      let drag = null, suppress = false
      for (const n of nodes) {
        const p = pos.get(n.id), d = dims.get(n.id), isT = n.id === tg.id
        const tip = [n.qualified_name, `${n.kind}${n.path ? ` · ${n.path}${n.line ? ':' + n.line : ''}` : ''}`, g.tests_only && !isT ? 'a test that reaches the target' : '', n.more_in ? `${n.more_in} more caller${n.more_in === 1 ? '' : 's'} not shown` : '', n.more_out ? `${n.more_out} more callee${n.more_out === 1 ? '' : 's'} not shown` : '', n.unresolved ? `${n.unresolved} unresolved call${n.unresolved === 1 ? '' : 's'}` : ''].filter(Boolean).join('\n')
        const grp = sv('g', { class: 'gr-n' + (isT ? ' gr-tg' : ''), transform: `translate(${(p.x - d.w / 2).toFixed(1)},${(p.y - NH / 2).toFixed(1)})`, tabindex: 0, role: isT ? 'img' : 'button', 'aria-label': `${n.qualified_name}, ${n.kind}${isT ? ', the target' : ', press Enter to centre the graph on it'}${d.more ? `, ${d.more} more not shown` : ''}`, 'data-id': n.id })
        grp.append(sv('rect', { class: 'bx', width: d.w, height: NH }))
        grp.append(sv('text', { x: 8, y: 16, class: 'ink', style: 'font-weight:600;font-size:12px' }, d.name))
        grp.append(sv('text', { x: 8, y: 31, class: 'mono', style: 'font-size:10.5px' }, d.sub))
        if (d.more) grp.append(sv('text', { x: d.w - 8, y: 16, class: 'mono gr-mo', 'text-anchor': 'end', style: 'font-size:10.5px' }, `+${d.more} more`))
        grp.append(sv('title', {}, tip))
        grp.addEventListener('mouseenter', () => mark(n.id)); grp.addEventListener('mouseleave', () => mark(null))
        grp.addEventListener('focus', () => { mark(n.id); reveal(n.id) }); grp.addEventListener('blur', () => mark(null))
        if (!isT) {
          const act = () => { if (busy || suppress) return; const t = nodeTarget(n, level); if (t) load(t, true) }
          grp.addEventListener('click', act)
          grp.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); act() } })
        }
        nodeEls.set(n.id, grp); vg.append(grp)
      }
      // drag to pan: capture the pointer only once it has moved, so a plain click still reaches the box under it
      svg.addEventListener('pointerdown', e => { if (e.button === 0 || e.pointerType === 'touch') drag = { x: e.clientX, y: e.clientY, tx: vp.tx, ty: vp.ty, id: e.pointerId, on: false } })
      svg.addEventListener('pointermove', e => {
        if (!drag || e.pointerId !== drag.id) return
        const dx = e.clientX - drag.x, dy = e.clientY - drag.y
        if (!drag.on && Math.hypot(dx, dy) > 4) { drag.on = true; try { svg.setPointerCapture(e.pointerId) } catch { /* gone */ } wrap.classList.add('gr-drag') }
        if (drag.on) { vp.tx = drag.tx + dx; vp.ty = drag.ty + dy; apply() }
      })
      const endDrag = e => { if (!drag || e.pointerId !== drag.id) return; if (drag.on) { suppress = true; setTimeout(() => { suppress = false }, 0); wrap.classList.remove('gr-drag') } drag = null }
      svg.addEventListener('pointerup', endDrag); svg.addEventListener('pointercancel', endDrag)
      const zb = (label, text, fn) => h('button', { type: 'button', class: 'gr-zb', 'aria-label': label, title: label, onclick: fn }, text)
      const wrap = h('div', { class: 'gr-wrap', tabindex: 0, role: 'region', 'aria-label': 'Call graph. Plus and minus zoom, 0 fits, arrow keys move.', style: `height:${Hf}px` }, svg)
      wrap.addEventListener('keydown', e => {
        if (e.metaKey || e.ctrlKey || e.altKey) return
        const st = 48
        if (e.key === '+' || e.key === '=') zoom(1.25)
        else if (e.key === '-' || e.key === '_') zoom(0.8)
        else if (e.key === '0') fit()
        else if (e.key === 'ArrowLeft') { vp.tx += st; apply() } else if (e.key === 'ArrowRight') { vp.tx -= st; apply() }
        else if (e.key === 'ArrowUp') { vp.ty += st; apply() } else if (e.key === 'ArrowDown') { vp.ty -= st; apply() }
        else return
        e.preventDefault()
      })
      wrap.addEventListener('scroll', () => { wrap.scrollLeft = 0; wrap.scrollTop = 0 })   // a focused box must not scroll the frame itself
      body.append(wrap)
      zoomBox.replaceChildren(zb('Zoom in', '+', () => zoom(1.25)), zb('Zoom out', '−', () => zoom(0.8)), zb('Fit the whole graph', 'Fit', fit)); zoomBox.hidden = false
      apply()
    }

    // the same graph as two lists: who calls the target, and what it calls. Used on a phone and when the drawing would be too small.
    function drawList(g, level, nodes, sites, tg) {
      const byId = new Map(nodes.map(n => [n.id, n]))
      const walk = (start, next) => { const seen = new Set([start]), q = [start]; while (q.length) { const a = q.shift(); for (const b of next(a)) if (!seen.has(b)) { seen.add(b); q.push(b) } } seen.delete(start); return seen }
      const out = new Map(), inn = new Map()
      for (const s of sites.values()) { (out.get(s.a) || out.set(s.a, []).get(s.a)).push(s.b); (inn.get(s.b) || inn.set(s.b, []).get(s.b)).push(s.a) }
      const callers = walk(tg.id, a => inn.get(a) || []), callees = walk(tg.id, a => out.get(a) || [])
      const kindsOf = (n, fromTarget) => { const s = sites.get(fromTarget ? tg.id + '\0' + n.id : n.id + '\0' + tg.id); return s && s.kinds.length && !(s.kinds.length === 1 && s.kinds[0] === 'calls') ? s.kinds.join(', ') : '' }
      const direct = (id, fromTarget) => { const s = sites.get(fromTarget ? tg.id + '\0' + id : id + '\0' + tg.id); return s ? s.sites : 0 }
      const section = (title, ids, fromTarget) => {
        const rows = [...ids].map(id => byId.get(id)).filter(Boolean).sort((a, b) => (a.depth - b.depth) || (direct(b.id, fromTarget) - direct(a.id, fromTarget)) || String(a.qualified_name).localeCompare(String(b.qualified_name)))
        return h('section', { class: 'gr-sec' }, h('h4', {}, `${title} (${rows.length})`),
          rows.length ? h('ul', {}, ...rows.map(n => {
            const more = (Number(n.more_in) || 0) + (Number(n.more_out) || 0), n_s = direct(n.id, fromTarget)
            const where = level === 'symbol' ? `${n.kind} · ${n.path || ''}${n.line > 0 ? ':' + n.line : ''}` : n.kind
            const t = nodeTarget(n, level)
            return h('li', {}, h('div', { class: 'gr-ln' }, h('span', { class: 'gr-nm', title: n.qualified_name }, nodeLabel(n, level)), h('span', { class: 'gr-wh' }, where, g.tests_only ? ' · test' : '')),
              h('span', { class: 'gr-ct' }, n_s ? `${n_s} ${kindsOf(n, fromTarget) ? 'site' : 'call site'}${n_s === 1 ? '' : 's'}${kindsOf(n, fromTarget) ? ' · ' + kindsOf(n, fromTarget) : ''}` : `depth ${n.depth}`, more ? h('span', { class: 'gr-mo2' }, ` · +${more} more`) : ''),
              h('button', { type: 'button', class: 'gr-go', 'aria-label': `Centre the graph on ${n.qualified_name}`, onclick: () => { if (!busy && t) load(t, true) } }, 'Centre'))
          })) : h('p', { class: 'lab-empty' }, 'None.'))
      }
      const tmore = (Number(tg.more_in) || 0) + (Number(tg.more_out) || 0)
      body.append(h('div', { class: 'gr-ls' },
        h('p', { class: 'gr-tl' }, h('b', {}, nodeLabel(tg, level)), ' ', h('span', { class: 'gr-wh' }, level === 'symbol' ? `${tg.kind} · ${tg.path}${tg.line > 0 ? ':' + tg.line : ''}` : tg.kind), tmore ? h('span', { class: 'gr-mo2' }, ` · +${tmore} more`) : ''),
        o.dir !== 'out' ? section(g.tests_only ? 'Tests that reach it' : 'Called by', callers, false) : '',
        o.dir !== 'in' ? section('Calls', callees, true) : ''))
    }

    // a hit chosen in Results: the box fills with it and the graph opens
    function adopt(t) {
      if (o.level !== t.level) o.kinds = null
      o.level = t.level; saveOpts(); syncForm()
      tin.value = t.target; trail = []; cur = null
      load(t.target, false)
    }
    syncForm(); draw()
    let lastW = 0
    new ResizeObserver(() => { const w = Math.round(root.clientWidth); if (w && lastW && Math.abs(w - lastW) > 8 && result && !busy) { lastW = w; draw() } else if (w && !lastW) lastW = w }).observe(root)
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
