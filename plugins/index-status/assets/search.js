// Search lab, host (added only to the page that `index-status serve` hands out; runs after control.js, which
// owns the areas, the keyboard chords and the command bar and offers itself to this script as window.IXShell).
// This file owns the query bar, the layout, the shared state and the bus the views talk through (window.IXLab).
// Views are other scripts: search-*.js (plan, results, fusion, distribution, compare) and lab-*.js (map, cosine).
// A view registers itself with IXLab.register({id, label, order, mount(el, ctx) -> {update(state), destroy()}}).
// Everything the server sends is put on the page with textContent, never as markup.
{
const S = window.IXShell
if (!S) throw new Error('the search area needs control.js')
const { h, $, $$, fmt, store, api, keyOf } = S

// ---- helpers ---------------------------------------------------------------------------------------------------------
const isObj = v => v !== null && typeof v === 'object' && !Array.isArray(v)
const ms1 = v => (v == null || !isFinite(v) ? '–' : v < 10 ? v.toFixed(1) + ' ms' : v < 1000 ? Math.round(v) + ' ms' : (v / 1000).toFixed(v < 10000 ? 2 : 1) + ' s')
const projName = p => String(p || '').replace(/^-Users-[^-]+-?/, '') || 'home'
const day = ts => String(ts || '').slice(0, 10)
const clip = (s, n) => { s = String(s ?? '').replace(/\s+/g, ' ').trim(); return s.length > n ? s.slice(0, n - 1) + '…' : s }
const LG = () => window.IXLogic || {}
const shortName = v => (LG().shortName ? LG().shortName(v) : String(v ?? ''))
const shortKey = k => (String(k).length > 34 ? '…' + String(k).slice(-33) : String(k))

// ---- the bus -----------------------------------------------------------------------------------------------------------
const listeners = { state: [] }
const state = {
  index: null,                 // {plugin, index, kind, path} of the target, or null
  query: '', mode: 'auto', k: 10, terms: false, filters: {},
  result: null,                // the last /api/search `result`: the indexer's JSON, verbatim (hits, route, explain)
  selected: null, hover: null, focusStage: null,
  view: 'results',             // the view the reader picked (the others may be on screen too)
  theme: 'light',
  busy: false, error: '', ms_wall: 0, argv: '', ran_at: 0,
}
const regs = new Map()         // id -> { def, el, inst, mounted }
let emitQueued = false
function emit() {
  if (emitQueued) return
  emitQueued = true
  queueMicrotask(() => { emitQueued = false; for (const fn of listeners.state) { try { fn(state) } catch (e) { console.error('IXLab listener', e) } } })
}
const set = patch => { Object.assign(state, patch); emit() }

// What every view needs from the result: the explain block joined to the plugin's own hit rows, by key.
let modelFor = null, modelCache = null
function model() {
  const r = state.result
  if (modelFor === r) return modelCache
  modelFor = r
  if (!r) return (modelCache = null)
  const ex = isObj(r.explain) ? r.explain : null
  const top = Array.isArray(r.hits) ? r.hits : []
  const topByKey = new Map(top.map((t, i) => [String(t.key ?? t.chunk_id ?? t.id ?? i), t]))
  const exHits = ex && Array.isArray(ex.hits) ? ex.hits : []
  const hits = (exHits.length ? exHits : top.map((t, i) => ({ key: String(t.key ?? t.chunk_id ?? i), rank: i + 1, score: t.score, legs: {} }))).map((e, i) => ({ ...e, key: String(e.key), top: topByKey.get(String(e.key)) || top[i] || null }))
  const cands = ex && Array.isArray(ex.candidates) ? ex.candidates.map(c => ({ ...c, key: String(c.key) })) : []
  const legs = ex && Array.isArray(ex.legs) ? ex.legs : []
  const byKey = new Map()
  for (const c of cands) byKey.set(c.key, c)
  for (const x of hits) byKey.set(x.key, { ...byKey.get(x.key), ...x })
  return (modelCache = { explain: ex, hits, cands, legs, byKey, route: (ex && ex.route) || r.route || '', plugin: state.index?.plugin || '' })
}

// Resolved colours (the page's variables are light-dark() values; a canvas needs real colours): read on every draw.
let probe = null
function colors() {
  if (!probe) { probe = h('i', { 'aria-hidden': 'true', style: 'position:absolute;width:0;height:0;visibility:hidden' }); document.body.append(probe) }
  const out = {}
  for (const n of ['ink', 'mut', 'faint', 'rule', 'rule2', 'teal', 'teal2', 'red', 'red2', 'bg', 'panel']) { probe.style.color = `var(--${n})`; out[n] = getComputedStyle(probe).color }
  return out
}
const resolveTheme = () => { const t = document.documentElement.dataset.theme; return t === 'light' || t === 'dark' ? t : matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light' }
state.theme = resolveTheme()

const vecCache = new Map()
function fetchVectors(opts = {}) {
  const ix = state.index
  if (!ix) return Promise.reject(new Error('no index selected'))
  const limit = opts.limit || 20000, dims = opts.dims || 2
  const url = `/api/vectors?plugin=${encodeURIComponent(ix.plugin)}&index=${encodeURIComponent(ix.index)}&path=${encodeURIComponent(ix.path || '')}&limit=${limit}&dims=${dims}`
  if (!opts.force && vecCache.has(url)) return vecCache.get(url)
  const p = api(url).then(r => {
    if (!r.ok) throw new Error(r.body.error || `HTTP ${r.status}`)
    if (r.body.ok === false) throw new Error(r.body.error || 'the indexer could not make the map')
    return r.body
  })
  vecCache.set(url, p)
  p.catch(() => vecCache.delete(url))
  return p
}

const IXLab = window.IXLab = {
  state, colors, model, fetchVectors,
  register(def) {
    if (!def || !def.id || regs.has(def.id)) return
    const el = h('div', { class: 'lab-view', 'data-view': def.id, role: 'tabpanel', 'aria-label': def.label || def.id })
    regs.set(def.id, { def, el, inst: null, mounted: false, order: def.order ?? 100 })
    if (built) { buildSwitch(); layout() }
  },
  views: () => [...regs.values()].sort((a, b) => a.order - b.order).map(r => r.def),
  select(key) { if (state.selected !== (key ?? null)) set({ selected: key ?? null }) },
  hover(key) { if (state.hover !== (key ?? null)) set({ hover: key ?? null }) },
  focusStage(id) { set({ focusStage: state.focusStage === id ? null : (id ?? null) }) },
  setQuery(text, opts = {}) { set({ query: String(text ?? '') }); if (qin) qin.value = state.query; if (opts.run) run() },
  run: opts => run(opts),
  show(id) { showView(id) },
  on(ev, fn) { (listeners[ev] ||= []).push(fn); return () => { listeners[ev] = listeners[ev].filter(f => f !== fn) } },
  caps: () => CAPS,
  label: labelOf,
  util: { ms1, clip, shortKey, projName, day, isObj, shortName },
  verdict: inp => (LG().verdict ? LG().verdict(inp) : null),
  // the frame every host view uses: title, one plain sentence about what it shows, the computed reading, a body
  shell(el, { title, what, inline }) {
    const read = h('p', { class: 'read', role: 'status' }), body = h('div', { class: 'vb' }), tools = h('div', { class: 'tools' })
    const more = h('button', { type: 'button', class: 'more', 'aria-expanded': 'false', onclick: () => { const o = wr.classList.toggle('open'); more.setAttribute('aria-expanded', String(o)) } }, 'What is this?')
    const wr = h('div', { class: 'whatrow' + (inline ? ' collapsed' : '') }, h('p', { class: 'what' }, what), inline ? '' : more)
    if (inline) tools.append(more)
    el.replaceChildren(h('div', { class: 'vh' }, h('h3', {}, title), inline ? read : '', tools), wr, inline ? '' : read, body)
    return { read, body, tools }
  },
  onSelect(fn) { return IXLab.on('state', () => fn(state)) },
}

Object.defineProperty(IXLab, 'logic', { get: () => window.IXLogic })

// ---- how a hit is shown (what each plugin's hits provide) -------------------------------------------------------------
// `title` and `sub` are the short forms (long folder-like names shortened); `full` and `subFull` keep the whole text for title and aria-label.
function labelOf(top, plugin, key) {
  const l = labelRaw(top, plugin, key)
  const sub = (plugin || state.index?.plugin) === 'session-index' ? l.sub.split(' · ').map(shortName).join(' · ') : l.sub
  return { ...l, full: l.title, subFull: l.sub, title: clip(shortName(l.title), 90), sub }
}
function labelRaw(top, plugin, key) {
  const t = top || {}
  plugin = plugin || state.index?.plugin
  if (plugin === 'session-index') return { title: clip(t.title || projName(t.project) || key, 200), sub: [projName(t.project), t.kind || t.role, day(t.ts)].filter(Boolean).join(' · '), body: String(t.chunk || '') }
  if (plugin === 'code-index') return { title: clip(t.qualified_name || t.name || t.path || key, 90), sub: [t.path ? `${t.path}${t.line ? ':' + t.line : ''}` : '', t.kind].filter(Boolean).join(' · '), body: String(t.signature || '') }
  if (plugin === 'specs-index') return { title: clip(t.title || key, 90), sub: [t.type, t.path ? `${t.path}${t.start_line ? ':' + t.start_line : ''}` : '', t.status].filter(Boolean).join(' · '), body: String(t.snippet || '') }
  return { title: clip(t.title || t.name || key, 90), sub: '', body: String(t.snippet || t.chunk || '') }
}

// ---- state: capabilities and the index list ---------------------------------------------------------------------------
let CAPS = null, capsKeys = '', capsBusy = false
async function loadCaps(force) {
  const keys = S.indexes().map(keyOf).sort().join('\n')
  if (capsBusy || (!force && CAPS && capsKeys === keys)) return
  capsBusy = true
  try {
    const r = await api('/api/search/capabilities')
    if (r.ok) { CAPS = r.body; capsKeys = keys } else CAPS = { error: r.body.error || `HTTP ${r.status}`, indexes: [] }
  } finally { capsBusy = false }
  pickDefaultIndex()
  buildPicker(); buildFilters(); updateStatus(); renderInspector()
}
const usable = () => (CAPS?.indexes || []).filter(c => c.explain && c.available)
function pickDefaultIndex() {
  const list = usable()
  const cur = state.index && list.find(c => c.key === keyOf(state.index) || (c.plugin === state.index.plugin && c.index === state.index.index))
  if (cur) return
  const saved = store.get('ixs-lab-ix')
  const c = list.find(x => x.key === saved) || list[0]
  if (c) setIndex(c, true)
  else if (state.index) set({ index: null, result: null, selected: null })
}
function setIndex(c, quiet) {
  store.set('ixs-lab-ix', c.key)
  const modes = c.modes || ['auto']
  set({ index: { plugin: c.plugin, index: c.index, kind: c.kind, path: c.path, key: c.key }, result: null, selected: null, hover: null, focusStage: null, error: '', filters: {}, mode: modes.includes(state.mode) ? state.mode : 'auto' })
  if (!quiet) { buildPicker(); buildFilters(); buildModes(); updateStatus() }
}

// ---- running a query --------------------------------------------------------------------------------------------------
let seq = 0
async function search(body) {
  const ix = state.index
  return api('/api/search', 'POST', { plugin: ix.plugin, index: ix.index, path: ix.path || '', ...body })
}
async function run() {
  const ix = state.index
  if (!ix) { updateStatus(); return }
  const query = String(qin?.value ?? state.query).trim()
  if (!query) { say('Type a query first.', true); qin?.focus(); return }
  const my = ++seq
  set({ busy: true, error: '', query })
  updateStatus()
  const filters = {}
  for (const [k, v] of Object.entries(state.filters)) if (v) filters[k] = v
  const r = await search({ query, mode: state.mode, k: state.k, terms: state.terms, filters })
  if (my !== seq) return
  if (!r.ok || r.body.ok === false) {
    set({ busy: false, error: r.body.error || `HTTP ${r.status}`, ran_at: Date.now() })
    errTail = r.body.stderr_tail || ''
  } else {
    errTail = ''
    set({ busy: false, error: '', result: r.body.result, ms_wall: r.body.ms_wall, argv: r.body.argv_display, ran_at: Date.now(), selected: null, hover: null, focusStage: null })
    IXLab.compare?.invalidate?.()
  }
  updateStatus(); renderInspector()
}
let errTail = ''
const say = (text, err) => { const el = $('#lab-stat'); if (el) { el.replaceChildren(h('p', { class: 'vt' }, text)); el.className = 'lab-band' + (err ? ' err' : '') } }

function updateStatus() {
  const el = $('#lab-stat'); if (!el) return
  let text = '', err = false, tone = '', parts = []
  const m = model()
  if (!CAPS) text = 'Checking which indexes can explain a search…'
  else if (CAPS.error) { text = `Could not read the search capabilities: ${CAPS.error}`; err = true }
  else if (!usable().length) { text = 'No installed index can explain a search yet: the indexer binaries need the --explain option.'; err = true }
  else if (state.busy) text = 'Searching…'
  else if (state.error) { text = state.error + (errTail ? ` (${clip(errTail, 140)})` : ''); err = true }
  else if (m) {
    const v = IXLab.verdict({ ex: m.explain, hits: m.hits, ms_wall: state.ms_wall, route: m.route })
    if (v) { text = v.text; parts = v.parts; tone = v.tone; err = v.tone === 'fail' } else text = `${m.hits.length} hits on route ${m.route}.`
  } else text = `Type a query and press Enter (${/Mac|iP/.test(navigator.platform) ? '⌘' : 'Ctrl '}↵ runs from anywhere, / jumps to the box, 1 to 7 switch views). Each stage is timed and every leg shows its own rank.`
  el.className = 'lab-band' + (err ? ' err' : '') + (tone === 'warn' ? ' warn' : '') + (m && !state.busy && !state.error ? ' has' : '')
  el.replaceChildren(h('p', { class: 'vt' }, text), parts.length ? h('p', { class: 'vn' }, parts.join(' · ')) : '')
}

// ---- style ----------------------------------------------------------------------------------------------------------
document.head.append(h('style', {}, `
.lab{padding-top:16px;font-variant-numeric:tabular-nums}
.lab-bar{display:grid;grid-template-columns:auto minmax(0,1fr);gap:8px 24px;align-items:baseline;border-bottom:2px solid var(--ink);padding-bottom:16px}
.lab-bar h2{font-size:21px}
.lab-ixs{display:flex;gap:0 16px;flex-wrap:wrap;align-items:baseline}
.lab-ixs button{background:none;border:0;border-bottom:2px solid transparent;cursor:pointer;color:var(--mut);padding:4px 0;min-height:32px;font-size:13.5px;font-weight:500}
.lab-ixs button[aria-checked=true]{color:var(--ink);border-bottom-color:var(--teal)}
.lab-ixs .none{color:var(--mut);font-size:13.5px}
.lab-q{grid-column:1/-1;display:flex;gap:8px 16px;align-items:flex-end;flex-wrap:wrap}
.lab-q .qw{flex:1 1 360px;min-width:0;position:relative}
.lab-q input[type=text]{width:100%;background:transparent;color:var(--ink);border:0;border-bottom:1px solid var(--rule2);font:17px Inter,system-ui,sans-serif;padding:8px 2px 6px;min-height:44px;border-radius:0}
.lab-q input[type=text]:focus-visible{outline:2px solid var(--teal);outline-offset:2px}
.lab-q label{display:flex;flex-direction:column;gap:0;font-size:12px;color:var(--mut)}
.lab-q select,.lab-q input[type=number],.lab-f input{background:transparent;color:var(--ink);border:0;border-bottom:1px solid var(--rule2);font:13px "JetBrains Mono",ui-monospace,monospace;padding:4px 2px;min-height:32px;border-radius:0}
.lab-q input[type=number]{width:56px}
.lab-q label.chk{flex-direction:row;align-items:center;gap:8px;color:var(--ink);font-size:13.5px;min-height:32px}
.lab-q input[type=checkbox]{accent-color:var(--teal);width:16px;height:16px}
.lab-q .qopts{display:contents}
.lab-q .optb{display:none}
.lab-q kbd,.lab-hint kbd{font:11px "JetBrains Mono",ui-monospace,monospace;color:var(--mut)}
.lab-q .tb{margin:0 0 4px}
.lab-f{grid-column:1/-1;display:flex;gap:8px 16px;flex-wrap:wrap;align-items:flex-end}
.lab-f label{display:flex;flex-direction:column;gap:0;font-size:12px;color:var(--mut)}
.lab-f input{width:152px}
.lab-hint{grid-column:1/-1;font-size:12.5px;color:var(--mut)}
.lab-band{margin:16px 0 8px;padding:0 0 0 16px;border-left:3px solid var(--teal);min-height:48px}
.lab-band .vt{font:500 19px/1.35 Inter,system-ui,sans-serif;margin:0;max-width:96ch;letter-spacing:-.005em}
.lab-band .vn{font:12px/1.5 "JetBrains Mono",ui-monospace,monospace;color:var(--mut);margin:4px 0 0}
.lab-band:not(.has){border-left-color:var(--rule2)}
.lab-band:not(.has) .vt{font-size:15px;font-weight:400;color:var(--mut)}
.lab-band.warn{border-left-color:var(--ink)}
.lab-band.err{border-left-color:var(--red)}
.lab-band.err .vt{color:var(--red)}
.lab-sw{margin:0 0 0}
.lab-sw .row{display:flex;flex-wrap:nowrap;gap:0 4px;border-bottom:1px solid var(--rule);overflow-x:auto;scrollbar-width:none}
.lab-sw button{background:none;border:0;border-bottom:2px solid transparent;cursor:pointer;color:var(--mut);padding:8px 12px 6px;min-height:40px;font-size:13.5px;font-weight:500;white-space:nowrap;flex:none}
.lab-sw button[aria-selected=true]{color:var(--ink);border-bottom-color:var(--teal)}
.lab-sw kbd{font:11px "JetBrains Mono",ui-monospace,monospace;color:var(--mut);margin-right:6px;font-weight:400}
.lab-grid{display:grid;grid-template-columns:minmax(0,1fr) 320px;gap:0 32px;align-items:start}
.lab-main{min-width:0}
.lab-insp{border-left:1px solid var(--rule);padding:8px 0 24px 24px;margin-top:8px;position:sticky;top:var(--hh,120px);max-height:calc(100vh - var(--hh,120px) - 16px);overflow:auto}
.lab-insp h3{font-size:19px;margin:0 0 4px;overflow-wrap:anywhere;line-height:1.25}
.lab-insp h4{font:600 11.5px/1.2 Inter,system-ui,sans-serif;letter-spacing:.07em;text-transform:uppercase;color:var(--mut);margin:24px 0 8px;display:flex;align-items:baseline;gap:8px;justify-content:space-between}
.lab-insp h4:first-child{margin-top:0;justify-content:flex-start}
.lab-insp h4 .tag{font:11px "JetBrains Mono",ui-monospace,monospace;letter-spacing:0;text-transform:none;color:var(--teal);border:1px solid var(--teal);padding:0 6px;line-height:17px}
.lab-insp dl{margin:8px 0 0;display:grid;grid-template-columns:auto minmax(0,1fr);gap:4px 12px;font-size:13px}
.lab-insp dt{color:var(--mut)}
.lab-insp dd{margin:0;font:12.5px "JetBrains Mono",ui-monospace,monospace;overflow-wrap:anywhere}
.lab-insp .snip{font-size:13px;line-height:1.45;white-space:pre-wrap;overflow-wrap:anywhere;max-height:200px;overflow:auto;border-top:1px solid var(--rule);border-bottom:1px solid var(--rule);padding:8px 0;margin:8px 0}
.lab-insp .cmd{font:12px/1.45 "JetBrains Mono",ui-monospace,monospace;overflow-wrap:anywhere;color:var(--mut)}
.lab-insp h4 .tb{text-transform:none;letter-spacing:0;font-weight:400}
.lab-slot{min-width:0}
.lab-panes{display:grid;grid-template-columns:minmax(0,1fr);gap:0 24px}
.lab-panes.two{grid-template-columns:minmax(330px,32%) minmax(0,1fr)}
.lab-panes.two .lm-stage,.lab-panes.two .lm.stack .lm-stage{height:clamp(560px,70vh,760px)}
.lab-view{min-width:0;padding:16px 0 8px}
.lab-view .vh{display:flex;align-items:baseline;gap:4px 16px;flex-wrap:wrap;margin:0 0 4px}
.lab-view .vh h3{font-size:19px;font-weight:700}
.lab-view .vh .tools{margin-left:auto;display:flex;gap:4px 16px;flex-wrap:wrap}
.lab-view .vh .read{flex:1 1 280px;margin:0}
.lab-view .whatrow{display:flex;gap:16px;align-items:baseline;margin:0 0 8px;min-width:0}
.lab-view{container:lv/inline-size}
.lab-view .what{font-size:13px;color:var(--mut);margin:0;max-width:96ch;display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:2;overflow:hidden;flex:0 1 auto;min-width:0}
@container lv (min-width:640px){.lab-view .what{-webkit-line-clamp:1}}
.lab-view .whatrow.collapsed:not(.open){display:none}
.lab-view .whatrow.open{display:block}
.lab-view .whatrow.open .what{display:inline;overflow:visible;margin-right:12px}
.lab-view .more{background:none;border:0;color:var(--teal);font:12.5px Inter,system-ui,sans-serif;padding:0;min-height:24px;cursor:pointer;white-space:nowrap;flex:none;text-decoration:underline;text-decoration-color:var(--rule2);text-underline-offset:3px}
.lab-view .read{font-size:14.5px;font-weight:500;margin:0 0 16px;max-width:78ch;line-height:1.4}
.lab-view .read:empty{display:none}
.lab-view .empty{color:var(--mut);font-size:14px;padding:16px 0}
.lab-view svg{display:block;width:100%;overflow:visible}
.lab-view svg text{font:11.5px Inter,system-ui,sans-serif;fill:var(--mut)}
.lab-view svg text.mono{font-family:"JetBrains Mono",ui-monospace,monospace}
.lab-view svg text.ink{fill:var(--ink)}
.lab-view .tb[aria-pressed=true]{border-bottom-color:var(--teal);border-bottom-width:2px}
.lab-raw{font:12px/1.45 "JetBrains Mono",ui-monospace,monospace;white-space:pre-wrap;overflow-wrap:anywhere;max-height:360px;overflow:auto;border-top:1px solid var(--rule2);border-bottom:1px solid var(--rule2);padding:8px 2px;margin:8px 0}
@media(min-width:1400px){.lab-grid{grid-template-columns:minmax(0,1fr) 280px;gap:0 28px}.lab-insp{padding-left:20px}}
@media(max-width:1000px){.lab-bar{grid-template-columns:1fr}.lab-grid{grid-template-columns:minmax(0,1fr)}.lab-insp{position:static;max-height:none;border-left:0;border-top:2px solid var(--ink);padding:16px 0 0;margin-top:24px}}
@media(max-width:640px){
.lab{padding-top:8px}
.lab-bar{padding-bottom:8px;gap:0 16px}
.lab-bar h2{display:none}
.lab-q{display:grid;grid-template-columns:minmax(0,1fr) 72px auto;gap:8px 12px;align-items:end}
.lab-q .qw{grid-column:1/-1;flex:none}
.lab-q .lm{order:1}.lab-q .lk{order:2}.lab-q #lab-run{order:3}
.lab-q .optb{display:inline-block;order:4;grid-column:1/-1;justify-self:start;margin:0}
.lab-q .qopts{display:none;order:5;grid-column:1/-1;gap:8px 24px;align-items:center;flex-wrap:wrap}
.lab-q.open .qopts{display:flex}
.lab-q select{width:100%}
.lab-q input[type=number]{width:100%}
.lab-f input{width:100%}.lab-f label{flex:1 1 40%}
.lab-band{margin:8px 0}
.lab-band .vt{font-size:17px}
.lab-view .vh .read{flex-basis:100%}
}
@media(prefers-reduced-motion:reduce){.lab *{transition:none!important;animation:none!important}}
`))

// ---- layout -----------------------------------------------------------------------------------------------------------
let built = false, qin = null, activeView = 'results', dense = store.get('ixs-lab-dense') !== 'off'
const bar = h('div', { class: 'lab-bar' })
const picker = h('div', { class: 'lab-ixs', role: 'radiogroup', 'aria-label': 'Index to search' })
const qrow = h('div', { class: 'lab-q' })
const frow = h('div', { class: 'lab-f', hidden: true })
const stat = h('div', { class: 'lab-band', id: 'lab-stat', role: 'status', 'aria-live': 'polite' })
const sw = h('div', { class: 'lab-sw' })
const slotPlan = h('div', { class: 'lab-slot', 'data-slot': 'plan' })
const panes = h('div', { class: 'lab-panes' })
const slotA = h('div', { class: 'lab-slot', 'data-slot': 'a' })
const slotB = h('div', { class: 'lab-slot', 'data-slot': 'b' })
const insp = h('aside', { class: 'lab-insp', 'aria-label': 'Selected hit' })
panes.append(slotA, slotB)
const main = h('div', { class: 'lab-main' }, slotPlan, panes)
const root = h('div', { class: 'lab' }, bar, stat, sw, h('div', { class: 'lab-grid' }, main, insp))
let modeSel, kin, termsBox, runBtn, filtBtn, optBtn

function buildBar() {
  modeSel = h('select', { id: 'lab-mode', 'data-fid': 'lab-mode', onchange: e => set({ mode: e.target.value }) })
  kin = h('input', { id: 'lab-k', type: 'number', min: 1, max: 50, step: 1, value: state.k, 'data-fid': 'lab-k', onchange: e => { const n = Math.max(1, Math.min(50, Math.round(Number(e.target.value) || 10))); e.target.value = n; set({ k: n }) } })
  termsBox = h('input', { type: 'checkbox', id: 'lab-terms', 'data-fid': 'lab-terms', checked: state.terms ? true : null, onchange: e => set({ terms: e.target.checked }) })
  qin = h('input', { type: 'text', id: 'lab-q', 'data-fid': 'lab-q', maxlength: 500, autocomplete: 'off', spellcheck: 'false', 'aria-label': 'Query', placeholder: 'Ask the index, in words or as an identifier', value: state.query, oninput: e => { state.query = e.target.value } })
  qin.addEventListener('keydown', e => { if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); run() } else if (e.key === 'Escape') qin.blur() })
  runBtn = h('button', { class: 'pb', id: 'lab-run', 'data-fid': 'lab-run', onclick: () => run() }, 'Run')
  filtBtn = h('button', { class: 'tb ink', 'data-fid': 'lab-filt', 'aria-expanded': 'false', style: 'margin:0 0 4px', onclick: () => { frow.hidden = !frow.hidden; filtBtn.setAttribute('aria-expanded', String(!frow.hidden)) } }, 'Filters')
  optBtn = h('button', { type: 'button', class: 'tb ink optb', 'data-fid': 'lab-opts', 'aria-expanded': 'false', onclick: () => { const o = qrow.classList.toggle('open'); optBtn.setAttribute('aria-expanded', String(o)) } }, 'Options')
  qrow.replaceChildren(
    h('div', { class: 'qw' }, qin),
    h('label', { class: 'sm1 lm', for: 'lab-mode' }, 'Mode', modeSel),
    h('label', { class: 'sm1 lk', for: 'lab-k' }, 'Hits', kin),
    optBtn,
    h('div', { class: 'qopts' },
      h('label', { class: 'chk', for: 'lab-terms', title: 'Embed each query word on its own and show how hard it pulls on each hit' }, termsBox, 'Explain terms'),
      filtBtn),
    runBtn)
  bar.replaceChildren(h('h2', {}, 'Search lab'), picker, qrow, frow)
}
function buildModes() {
  const c = (CAPS?.indexes || []).find(x => x.key === state.index?.key)
  const modes = c?.modes || ['auto']
  modeSel.replaceChildren(...modes.map(m => h('option', { value: m, selected: m === state.mode ? true : null }, m)))
  if (!modes.includes(state.mode)) set({ mode: 'auto' })
}
function buildPicker() {
  const list = usable()
  if (!list.length) { picker.replaceChildren(h('span', { class: 'none' }, CAPS ? 'No index can explain a search yet.' : 'Reading the indexes…')); runBtn?.setAttribute('aria-disabled', 'true'); return }
  runBtn?.removeAttribute('aria-disabled')
  picker.replaceChildren(...list.map(c => h('button', { role: 'radio', 'aria-checked': String(state.index?.key === c.key), 'data-fid': 'ix-' + c.key, title: c.path || '', tabindex: state.index?.key === c.key ? 0 : -1, onclick: () => { if (state.index?.key !== c.key) { setIndex(c); updateStatus(); renderInspector() } }, onkeydown: e => {
    if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return
    e.preventDefault()
    const i = list.findIndex(x => x.key === state.index?.key), n = list[(i + (e.key === 'ArrowRight' ? 1 : list.length - 1)) % list.length]
    setIndex(n); $(`[data-fid="ix-${CSS.escape(n.key)}"]`, picker)?.focus()
  } }, c.plugin === 'session-index' ? `sessions · ${c.index}` : `${c.plugin.replace('-index', '')} · ${c.index}`)))
  buildModes()
}
function buildFilters() {
  const c = (CAPS?.indexes || []).find(x => x.key === state.index?.key)
  const list = c?.filters || []
  filtBtn.hidden = !list.length
  if (!list.length) frow.hidden = true
  frow.replaceChildren(...list.map(f => h('label', {}, f.name, h('input', { type: 'text', 'data-fid': 'lab-f-' + f.name, 'aria-label': `Filter ${f.name}`, placeholder: f.hint, maxlength: 200, autocomplete: 'off', spellcheck: 'false', value: state.filters[f.name] || '', oninput: e => { state.filters[f.name] = e.target.value } }))))
}

// ---- views: switcher and placement --------------------------------------------------------------------------------------
const orderedRegs = () => [...regs.values()].sort((a, b) => a.order - b.order)
function buildSwitch() {
  const list = orderedRegs()
  sw.replaceChildren(h('div', { class: 'row', role: 'tablist', 'aria-label': 'Views' }, ...list.map((r, i) => h('button', { role: 'tab', 'data-fid': 'vw-' + r.def.id, 'aria-selected': String(activeView === r.def.id), tabindex: activeView === r.def.id ? 0 : -1, onclick: () => showView(r.def.id), onkeydown: e => {
    if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return
    e.preventDefault(); const n = list[(i + (e.key === 'ArrowRight' ? 1 : list.length - 1)) % list.length]; showView(n.def.id); $(`[data-fid="vw-${n.def.id}"]`, sw)?.focus()
  } }, h('kbd', {}, String(i + 1)), r.def.label || r.def.id))))
  const centre = () => { const row = $('.row', sw), cur = row && $('[aria-selected=true]', row); if (cur && row.scrollWidth > row.clientWidth) row.scrollLeft = Math.max(0, cur.offsetLeft - (row.clientWidth - cur.offsetWidth) / 2) }
  centre(); requestAnimationFrame(centre)
}
function showView(id) {
  if (!regs.has(id)) return
  activeView = id
  set({ view: id })
  store.set('ixs-lab-view', id)
  buildSwitch(); layout()
}
const wide = () => innerWidth >= 1400
const narrow = () => innerWidth < 900
function shown() {
  // which views are on screen, and in which slot
  const plan = { plan: true, a: null, b: null }
  const isPR = activeView === 'plan' || activeView === 'results'
  if (narrow()) { plan.plan = activeView === 'plan'; plan.a = activeView === 'plan' ? null : activeView; return plan }
  if (dense && wide()) { plan.a = 'results'; plan.b = isPR ? (regs.has('map') ? 'map' : null) : activeView; return plan }
  plan.a = isPR ? 'results' : activeView
  return plan
}
let lastShown = ''
function layout() {
  if (!built) return
  const p = shown()
  const put = (slot, id) => {
    const r = id && regs.get(id)
    if (!r) { slot.hidden = true; return null }
    slot.hidden = false
    if (r.el.parentNode !== slot) slot.replaceChildren(r.el)
    return r
  }
  const rp = p.plan ? put(slotPlan, 'plan') : (slotPlan.hidden = true, null)
  const ra = put(slotA, p.a), rb = put(slotB, p.b)
  panes.classList.toggle('two', !!rb)
  slotPlan.classList.toggle('big', activeView === 'plan')
  const vis = [rp, ra, rb].filter(Boolean)
  for (const r of vis) {
    if (!r.mounted) { r.mounted = true; try { r.inst = r.def.mount(r.el, ctx) || {} } catch (e) { r.inst = {}; r.el.replaceChildren(h('p', { class: 'empty red' }, `The ${r.def.label || r.def.id} view failed to start: ${e.message}`)); console.error(e) } }
  }
  const sig = vis.map(r => r.def.id).join()
  for (const r of vis) updateView(r)
  lastShown = sig
}
function updateView(r) { try { r.inst?.update?.(state) } catch (e) { console.error(`view ${r.def.id}`, e) } }
const ctx = { bus: null, colors, theme: () => state.theme, labelOf, model, h }
ctx.bus = IXLab

IXLab.on('state', () => {
  const vis = [...regs.values()].filter(r => r.mounted && r.el.isConnected && !r.el.closest('[hidden]'))
  for (const r of vis) updateView(r)
  updateInspectorSoon()
})

// ---- the inspector ------------------------------------------------------------------------------------------------------
let inspQueued = false
const updateInspectorSoon = () => { if (inspQueued) return; inspQueued = true; requestAnimationFrame(() => { inspQueued = false; renderInspector() }) }
const legUnit = (m, id) => { const l = m.legs.find(x => x.id === id); return l ? `${l.metric}${l.higher_is_better ? ', higher is better' : ', lower is better'}` : '' }
let inspSig = ''
const copyText = async text => {
  try { await navigator.clipboard.writeText(text); return true } catch (e) { /* fall through */ }
  const t = h('textarea', { style: 'position:fixed;left:-9999px', 'aria-hidden': 'true' }); t.value = text; document.body.append(t); t.select()
  let ok = false; try { ok = document.execCommand('copy') } catch (e) { /* refused */ }
  t.remove(); return ok
}
function renderInspector() {
  const m = model()
  const top = m && m.hits[0] ? m.hits[0].key : null
  const key = state.selected || top
  const isTop = !state.selected && !!top
  const sig = JSON.stringify([key, isTop, state.result ? state.ran_at : 0, state.index?.key, state.busy, state.error])
  if (sig === inspSig) return
  inspSig = sig
  const out = []
  if (key && m) {
    const c = m.byKey.get(key)
    const hit = m.hits.find(x => x.key === key)
    const lab = labelOf(hit?.top, state.index?.plugin, key)
    const sc = LG().scoreScale ? LG().scoreScale(m.explain, m.hits) : { label: 'score' }
    out.push(h('h4', {}, hit ? `Hit ${hit.rank}` : 'Candidate', isTop ? h('span', { class: 'tag' }, 'top hit') : ''), h('h3', { title: lab.full || '' }, lab.title || shortKey(key)))
    if (lab.sub) out.push(h('div', { class: 'mut sm', style: 'overflow-wrap:anywhere', title: lab.subFull || '' }, lab.sub))
    if (c) {
      const rows = [['key', shortKey(key)], ['fused rank', c.rank], [`fused score (${sc.label})`, c.score]]
      for (const [leg, v] of Object.entries(c.legs || {})) {
        rows.push([`${leg} rank`, v.rank])
        if (v.raw != null) rows.push([`${leg} raw`, `${v.raw}${legUnit(m, leg) ? '  (' + legUnit(m, leg) + ')' : ''}`])
        if (v.cosine != null) rows.push([`${leg} cosine`, v.cosine])
      }
      const missing = m.legs.map(l => l.id).filter(id => !(c.legs || {})[id])
      for (const id of missing) rows.push([`${id}`, 'absent from this leg'])
      if (c.xy) rows.push(['map xy', c.xy.map(n => Number(n).toFixed(3)).join(', ')])
      const cs = m.explain?.cosine
      const ci = cs ? cs.keys.indexOf(key) : -1
      if (ci >= 0) rows.push(['cosine to query', cs.query[ci]])
      const dup = LG().duplicates ? LG().duplicates(m.explain, m.hits).of.get(key) : null
      if (dup) rows.push(['same text as', `hit ${dup.rank} (cosine ${dup.cos.toFixed(3)})`])
      out.push(h('dl', {}, ...rows.flatMap(([a, b]) => [h('dt', {}, a), h('dd', {}, String(b))])))
    } else out.push(h('p', { class: 'mut sm' }, 'This point is not among the candidates of the last query.'))
    if (lab.body) out.push(h('h4', {}, 'Text'), h('div', { class: 'snip' }, lab.body))
  } else out.push(h('h4', {}, 'Selected hit'), h('p', { class: 'mut sm' }, m ? 'The query matched nothing.' : 'Nothing to show until a query has run. The top hit appears here, and any hit you click.'))
  if (m && m.explain) {
    const ex = m.explain
    out.push(h('h4', {}, 'This run'),
      h('dl', {}, h('dt', {}, 'route'), h('dd', {}, ex.route || ''), h('dt', {}, 'why'), h('dd', {}, ex.reason || ''), h('dt', {}, 'total'), h('dd', {}, ms1(ex.total_ms)),
        ...(ex.embed ? [h('dt', {}, 'embedder'), h('dd', {}, `${ex.embed.model || ''}${ex.embed.ok === false ? ' · failed' : ' · ' + ms1(ex.embed.ms)}`)] : []),
        h('dt', {}, 'candidates'), h('dd', {}, `${(ex.candidates || []).length} before the cut to ${m.hits.length}`)))
    if (state.argv) {
      const cp = h('button', { type: 'button', class: 'tb', style: 'margin:0', onclick: async () => { const ok = await copyText(state.argv); cp.textContent = ok ? 'Copied' : 'Copy failed'; setTimeout(() => { cp.textContent = 'Copy' }, 1600) } }, 'Copy')
      out.push(h('h4', {}, 'Command', cp), h('div', { class: 'cmd' }, state.argv))
    }
  }
  insp.replaceChildren(...out)
}

// ---- command bar, keys ---------------------------------------------------------------------------------------------------
S.palette.push(() => {
  const items = []
  const go = (label, group, fn) => items.push({ label, group, fn })
  orderedRegs().forEach((r, i) => go(`Search · ${r.def.label || r.def.id} view`, `key ${i + 1}`, () => { S.setArea('search'); showView(r.def.id) }))
  for (const c of usable()) go(`Search · index ${c.index}`, c.plugin, () => { S.setArea('search'); if (state.index?.key !== c.key) setIndex(c); buildPicker(); buildFilters(); updateStatus(); renderInspector() })
  go(`Search · ${state.terms ? 'stop explaining' : 'explain'} query terms`, 'search', () => { set({ terms: !state.terms }); if (termsBox) termsBox.checked = state.terms })
  go(`Search · ${dense ? 'one view at a time' : 'two views side by side'}`, 'layout', () => { dense = !dense; store.set('ixs-lab-dense', dense ? 'on' : 'off'); layout() })
  return items
})
S.paletteQuery.push(q => {
  const text = q.replace(/^\?\s*/, '').trim()
  if (!text) return []
  return [{ label: `Search for “${clip(text, 60)}”${state.index ? ' in ' + state.index.index : ''}`, group: 'run a query', fn: () => { S.setArea('search'); IXLab.setQuery(text, { run: true }) } }]
})
S.onDigit = n => { const r = orderedRegs()[n - 1]; if (r) showView(r.def.id) }
addEventListener('keydown', e => {
  if (S.area() !== 'search') return
  if ((e.metaKey || e.ctrlKey) && e.key === 'Enter' && !e.altKey) { e.preventDefault(); run(); return }
  if (e.metaKey || e.ctrlKey || e.altKey) return
  const typing = e.target.closest?.('input,textarea,select,[contenteditable]')
  if (!typing && e.key === '/' && !$('.pal')) { e.preventDefault(); qin?.focus(); qin?.select() }
  else if (e.key === 'Escape' && !typing && state.selected && !$('.pal')) IXLab.select(null)
})

// ---- start -----------------------------------------------------------------------------------------------------------
function build() {
  if (built) return
  built = true
  buildBar(); buildPicker(); buildFilters(); buildSwitch()
  S.srchWrap.replaceChildren(root)
  const saved = store.get('ixs-lab-view'); if (saved && regs.has(saved)) { activeView = saved; state.view = saved }
  buildSwitch(); layout(); updateStatus(); renderInspector()
  new ResizeObserver(() => { const k = (narrow() ? 'n' : '') + (wide() ? 'w' : ''); if (k !== sizeKey) { sizeKey = k; layout() } }).observe(root)
}
let sizeKey = ''
S.onArea = a => { if (a !== 'search') return; build(); loadCaps(); layout() }
S.onData = () => { if (built) loadCaps() }
new MutationObserver(() => { const t = resolveTheme(); if (t !== state.theme) set({ theme: t }) }).observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] })
matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => { const t = resolveTheme(); if (t !== state.theme) set({ theme: t }) })
}
