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

let shellN = 0
const IXLab = window.IXLab = {
  state, colors, model, fetchVectors,
  register(def) {
    if (!def || !def.id || regs.has(def.id)) return
    const el = h('div', { class: 'lab-view', id: 'vwpanel-' + def.id, 'data-view': def.id, role: 'tabpanel', 'aria-labelledby': 'vwtab-' + def.id })
    regs.set(def.id, { def, el, inst: null, mounted: false, order: def.order ?? 100 })
    if (built) { buildSwitch(); layout() }
  },
  views: () => orderedRegs().map(r => r.def),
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
  // the frame every host view uses: title, a short sentence on one line (only when the pane is wide enough to show it whole),
  // the long explanation behind "What is this?", the computed reading, a body. `detail` is the long text when `what` is the short one.
  shell(el, { title, what, detail, inline }) {
    const read = h('p', { class: 'read', role: 'status' }), body = h('div', { class: 'vb' }), tools = h('div', { class: 'tools' })
    const full = detail || what || '', short = detail ? what : (what && what.length <= 80 ? what : '')
    const id = 'dt-' + String(title).toLowerCase().replace(/[^a-z0-9]+/g, '-') + '-' + (++shellN)
    const dt = h('p', { class: 'detail', id, hidden: true }, full)
    const more = h('button', { type: 'button', class: 'more', 'aria-expanded': 'false', 'aria-controls': id, onclick: () => { dt.hidden = !dt.hidden; more.setAttribute('aria-expanded', String(!dt.hidden)) } }, 'What is this?')
    const whatEl = h('span', { class: 'what' }, inline ? '' : short)
    el.replaceChildren(h('div', { class: 'vh' }, h('h3', {}, title), inline ? read : whatEl, tools, more), dt, inline ? '' : read, body)
    return { read, body, tools, what: whatEl, detail: dt }
  },
  phase: () => `${state.busy ? 1 : 0}|${state.error}`,   // views redraw their empty text when this changes
  idle: base => (state.busy ? 'Searching…' : state.error && state.error !== 'cancelled' ? 'The search did not run. The message above says why.' : base),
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
  // the capabilities arrive after the views registered: offer the ones that need a capability only now
  const sig = orderedRegs().map(r => r.def.id).join()
  if (built && sig !== offeredSig) { offeredSig = sig; if (!offered(regs.get(activeView))) activeView = 'results'; buildSwitch(); layout() }
}
let offeredSig = ''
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
  if (!offered(regs.get(activeView))) { activeView = 'results'; state.view = 'results' }   // the view picked belongs to another plugin
  if (built) { buildSwitch(); layout() }
  if (!quiet) { buildPicker(); buildFilters(); buildModes(); updateStatus() }
}

// ---- running a query --------------------------------------------------------------------------------------------------
let seq = 0, ctl = null
async function search(body, signal) {
  const ix = state.index
  return api('/api/search', 'POST', { plugin: ix.plugin, index: ix.index, path: ix.path || '', ...body }, signal)
}
async function run() {
  const ix = state.index
  if (!ix) { updateStatus(); return }
  if (state.busy) return
  const query = String(qin?.value ?? state.query).trim()
  if (!query) { say('Type a query first, then press Enter or Run.', true); qin?.focus(); return }
  const my = ++seq
  ctl = new AbortController()
  set({ busy: true, error: '', query })
  errTail = ''
  updateStatus()
  const filters = {}
  for (const [k, v] of Object.entries(state.filters)) if (v) filters[k] = v
  const r = await search({ query, mode: state.mode, k: state.k, terms: state.terms, filters }, ctl.signal)
  if (my !== seq) return
  ctl = null
  if (!r.ok || r.body.ok === false) {
    // a failed run leaves no stale hits on screen: every view says the search did not run
    set({ busy: false, error: r.body.error || `HTTP ${r.status}`, result: null, selected: null, hover: null, focusStage: null, ran_at: Date.now() })
    errTail = r.body.stderr_tail || ''
  } else {
    errTail = ''
    set({ busy: false, error: '', result: r.body.result, ms_wall: r.body.ms_wall, argv: r.body.argv_display, ran_at: Date.now(), selected: null, hover: null, focusStage: null })
    IXLab.compare?.invalidate?.()
  }
  updateStatus(); renderInspector()
}
// Esc while a search runs: stop waiting (the page ignores any late answer) and keep whatever was on screen before.
function cancel() {
  if (!state.busy) return false
  seq++
  if (ctl) { ctl.abort(); ctl = null }
  errTail = ''
  set({ busy: false, error: 'cancelled' })
  updateStatus(); renderInspector()
  return true
}
let errTail = ''
const say = (text, err) => { const el = $('#lab-stat'); if (el) { el.replaceChildren(h('p', { class: 'vt' }, text)); el.className = 'lab-band' + (err ? ' err' : '') } }

function updateStatus() {
  const el = $('#lab-stat'); if (!el) return
  let text = '', err = false, tone = '', parts = [], detail = ''
  const m = model()
  const capsMsg = LG().capsText ? LG().capsText(CAPS) : ''
  if (capsMsg) { text = capsMsg; err = !!(CAPS && (CAPS.error || (CAPS.indexes || []).some(c => c.available && !c.explain))) }
  else if (state.busy) text = 'Searching. Press Esc to cancel.'
  else if (state.error) { const f = LG().failure(state.error, errTail, state.index?.plugin); text = f.text; detail = f.detail; err = f.kind !== 'cancelled' }
  else if (m) {
    const v = IXLab.verdict({ ex: m.explain, hits: m.hits, ms_wall: state.ms_wall, route: m.route })
    if (v) { text = v.text; parts = v.parts; tone = v.tone; err = v.tone === 'fail' } else text = `${m.hits.length} hits on route ${m.route}.`
  } else text = 'Type a query and press Enter. Each stage is timed and every leg shows its own rank.'
  el.className = 'lab-band' + (err ? ' err' : '') + (tone === 'warn' ? ' warn' : '') + (m && !state.busy && !state.error ? ' has' : '')
  el.replaceChildren(h('p', { class: 'vt' }, text), parts.length ? h('p', { class: 'vn' }, parts.join(' · ')) : '',
    detail ? h('details', { class: 'vd' }, h('summary', {}, 'What the indexer printed'), h('pre', { tabindex: 0, 'aria-label': 'The last lines the indexer printed' }, detail)) : '')
  if (runBtn) { runBtn.setAttribute('aria-disabled', String(state.busy || !usable().length)); runBtn.textContent = state.busy ? 'Searching' : 'Run' }
  root.classList.toggle('blocked', !!CAPS && !usable().length)
  if (qin) { qin.disabled = !!CAPS && !usable().length; for (const x of [modeSel, kin, termsBox, filtBtn]) if (x) x.disabled = qin.disabled }
  if (loader) loader.hidden = !state.busy
  if (qrow) qrow.setAttribute('aria-busy', String(state.busy))
}

// ---- style (added the first time the Search area or the help list opens, never at page load) ------------------------------------
let cssDone = false
function ensureCss() {
  if (cssDone) return
  cssDone = true
  document.head.append(h('style', {}, `
.lab{padding-top:8px;font-variant-numeric:tabular-nums}
.lab-bar{position:relative;display:grid;grid-template-columns:auto minmax(0,1fr) auto;gap:2px 24px;align-items:baseline;border-bottom:2px solid var(--ink);padding-bottom:6px}
.lab-bar h2{font-size:20px;line-height:1.2}
.lab-ixs{display:flex;gap:0 16px;flex-wrap:wrap;align-items:baseline;min-width:0}
.lab-ixs button{background:none;border:0;border-bottom:2px solid transparent;cursor:pointer;color:var(--mut);padding:3px 0;min-height:30px;font-size:13.5px;font-weight:500}
.lab-ixs button[aria-checked=true]{color:var(--ink);border-bottom-color:var(--teal)}
.lab-ixs button[aria-disabled=true]{color:var(--faint);cursor:not-allowed}
.lab.blocked .lab-sw,.lab.blocked .lab-grid{display:none}
.lab-q input:disabled,.lab-q select:disabled{opacity:.5;cursor:not-allowed}
.lab-ixs .none{color:var(--mut);font-size:13.5px}
.lab-keys{margin:0!important;white-space:nowrap}
.lab-q{grid-column:1/-1;display:flex;gap:2px 16px;align-items:center;flex-wrap:wrap}
.lab-q .qw{flex:1 1 320px;min-width:0;position:relative}
.lab-q input[type=text]{width:100%;background:transparent;color:var(--ink);border:0;border-bottom:1px solid var(--rule2);font:16px Inter,system-ui,sans-serif;padding:6px 2px 5px;min-height:40px;border-radius:0}
.lab-q input[type=text]:focus-visible{outline:2px solid var(--teal);outline-offset:2px}
.lab-q label{display:flex;flex-direction:row;align-items:baseline;gap:6px;font-size:12.5px;color:var(--mut);white-space:nowrap}
.lab-q select,.lab-q input[type=number],.lab-f input{background:transparent;color:var(--ink);border:0;border-bottom:1px solid var(--rule2);font:13px "JetBrains Mono",ui-monospace,monospace;padding:4px 2px;min-height:32px;border-radius:0}
.lab-q input[type=number]{width:52px}
.lab-q label.chk{align-items:center;gap:8px;color:var(--ink);font-size:13.5px;min-height:32px}
.lab-q input[type=checkbox]{accent-color:var(--teal);width:16px;height:16px}
.lab-q .qopts{display:contents}
.lab-q .optb{display:none}
.lab-q .tb,.lab-bar .tb{margin:0}
.lab-q #lab-run{min-height:36px;padding:6px 18px}
.lab kbd,.lab-help kbd{font:11px "JetBrains Mono",ui-monospace,monospace;color:var(--mut)}
.lab-f{grid-column:1/-1;display:flex;gap:6px 16px;flex-wrap:wrap;align-items:flex-end;padding-top:4px}
.lab-f label{display:flex;flex-direction:column;gap:0;font-size:12px;color:var(--mut)}
.lab-f input{width:152px}
.lab-load{position:absolute;left:0;right:0;bottom:-2px;height:2px;overflow:hidden;pointer-events:none}
.lab-load i{position:absolute;top:0;bottom:0;left:-30%;width:30%;background:var(--teal);animation:labslide 1.1s ease-in-out infinite}
@keyframes labslide{from{left:-30%}to{left:100%}}
.lab-band{margin:8px 0 4px;padding:0 0 0 12px;border-left:3px solid var(--teal);display:flex;flex-wrap:wrap;align-items:baseline;gap:0 20px}
.lab-band .vt{font:500 17px/1.3 Inter,system-ui,sans-serif;margin:0;letter-spacing:-.005em;flex:0 1 auto;max-width:96ch}
.lab-band .vn{font:12px/1.4 "JetBrains Mono",ui-monospace,monospace;color:var(--mut);margin:0 0 0 auto;flex:0 1 auto;text-align:right}
.lab-band .vd{flex:1 0 100%;margin:2px 0 0;font-size:12.5px;color:var(--mut)}
.lab-band .vd summary{cursor:pointer;width:max-content;color:var(--teal);text-decoration:underline;text-decoration-color:var(--rule2);text-underline-offset:3px}
.lab-band .vd pre{font:12px/1.45 "JetBrains Mono",ui-monospace,monospace;white-space:pre-wrap;overflow-wrap:anywhere;margin:4px 0 0;max-height:9em;overflow:auto;border-top:1px solid var(--rule2);padding-top:4px;color:var(--ink)}
.lab-band:not(.has){border-left-color:var(--rule2)}
.lab-band:not(.has) .vt{font-size:14.5px;font-weight:400;color:var(--mut)}
.lab-band.warn{border-left-color:var(--ink)}
.lab-band.err{border-left-color:var(--red)}
.lab-band.err .vt{color:var(--red);font-weight:500}
.lab-sw .lab-row{display:flex;flex-wrap:nowrap;gap:0 4px;border-bottom:1px solid var(--rule);overflow-x:auto;scrollbar-width:none}
.lab-sw button{background:none;border:0;border-bottom:2px solid transparent;cursor:pointer;color:var(--mut);padding:5px 12px 4px;min-height:34px;font-size:13.5px;font-weight:500;white-space:nowrap;flex:none}
.lab-sw button[aria-selected=true]{color:var(--ink);border-bottom-color:var(--teal)}
.lab-sw kbd{margin-right:6px;font-weight:400}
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
.lab-panes.lab-two{grid-template-columns:minmax(330px,32%) minmax(0,1fr)}
.lab-panes.lab-two .lm-stage,.lab-panes.lab-two .lmap.lm-stack .lm-stage{height:clamp(560px,70vh,760px)}
.lab-view{min-width:0;padding:8px 0 4px;container:lv/inline-size}
.lab-view .vh{display:flex;align-items:baseline;gap:0 14px;flex-wrap:wrap;margin:0 0 2px;min-width:0}
.lab-view .vh h3{font-size:18px;font-weight:700;flex:none}
.lab-view .vh .what{flex:1 1 0;min-width:0;font-size:13px;color:var(--mut);margin:0;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.lab-view .vh .tools{margin-left:auto;display:flex;gap:2px 14px;flex-wrap:wrap;align-items:baseline}
.lab-view .vh .read{flex:1 1 280px;margin:0}
.lab-view .vh .tools+.more{margin-left:0}
@container lv (max-width:599px){.lab-view .vh .what{display:none}.lab-view .vh .what+.tools{margin-left:auto}}
.lab-view .detail{font-size:13px;color:var(--mut);margin:0 0 6px;max-width:90ch}
.lab-view .more{background:none;border:0;color:var(--teal);font:12.5px Inter,system-ui,sans-serif;padding:0;min-height:24px;cursor:pointer;white-space:nowrap;flex:none;text-decoration:underline;text-decoration-color:var(--rule2);text-underline-offset:3px}
.lab-view .read{font-size:14px;font-weight:500;margin:0 0 6px;max-width:78ch;line-height:1.4}
.lab-view .read:empty{display:none}
.lab-view .lab-empty{color:var(--mut);font-size:14px;padding:12px 0;max-width:70ch}
.lab-view svg{display:block;width:100%;overflow:visible}
.lab-view svg text{font:11.5px Inter,system-ui,sans-serif;fill:var(--mut)}
.lab-view svg text.mono{font-family:"JetBrains Mono",ui-monospace,monospace}
.lab-view svg text.ink{fill:var(--ink)}
.lab-view svg text.halo{paint-order:stroke;stroke:var(--bg);stroke-width:3px;stroke-linejoin:round}
.lab-view svg g[role=button]:focus-visible rect:first-of-type{stroke:var(--teal);stroke-width:3}
.lab-view svg g[role=button]:focus-visible{outline:2px solid var(--teal);outline-offset:2px}
.lab-view .tb[aria-pressed=true]{border-bottom-color:var(--teal);border-bottom-width:2px}
[data-slot=plan] .lab-view{padding-bottom:0}
[data-slot=plan]:not(.lab-big) .lab-view svg{max-height:104px}
.lab-raw{font:12px/1.45 "JetBrains Mono",ui-monospace,monospace;white-space:pre-wrap;overflow-wrap:anywhere;max-height:360px;overflow:auto;border-top:1px solid var(--rule2);border-bottom:1px solid var(--rule2);padding:8px 2px;margin:8px 0}
.lab-help-wrap{position:fixed;inset:0;z-index:30;background:color-mix(in srgb,var(--bg) 72%,transparent);display:flex;align-items:flex-start;justify-content:center;padding:12vh 16px 16px}
.lab-help{background:var(--bg);border:1px solid var(--ink);padding:18px 22px 14px;width:min(560px,100%);max-height:76vh;overflow:auto}
.lab-help h3{font-size:19px;margin:0 0 10px}
.lab-help .hr{display:grid;grid-template-columns:150px minmax(0,1fr);gap:0 14px;border-top:1px solid var(--rule);padding:6px 0;font-size:13.5px}
.lab-help .hr kbd{font-size:12px;color:var(--ink);overflow-wrap:anywhere}
.lab-help .tb{margin:12px 0 0}
@media(min-width:1400px){.lab-grid{grid-template-columns:minmax(0,1fr) 280px;gap:0 28px}.lab-insp{padding-left:20px}}
@media(max-width:900px){.lab-q .qw{flex-basis:100%}.lab-q #lab-run{margin-left:auto}.lab-bar{grid-template-columns:minmax(0,1fr) auto}.lab-bar h2{grid-column:1/-1}.lab-grid{grid-template-columns:minmax(0,1fr)}.lab-insp{position:static;max-height:none;overflow:visible;border-left:0;border-top:2px solid var(--ink);padding:14px 0 0;margin-top:20px}.lab-band .vn{margin-left:0;text-align:left;flex-basis:100%}}
@media(max-width:640px){
.lab{padding-top:4px}
.lab-bar{padding-bottom:6px;gap:0 12px}
.lab-bar h2,.lab-keys{display:none}
.lab-q{display:grid;grid-template-columns:minmax(0,1fr) auto auto;gap:4px 12px;align-items:center}
.lab-q .qw{grid-column:1/-1;flex:none}
.lab-q .lq-m{order:1}.lab-q .lq-k{order:2}.lab-q #lab-run{order:3}
.lab-q .optb{display:inline-block;order:4;grid-column:1/-1;justify-self:start;text-align:left;font-size:13px;color:var(--mut);margin:0 0 2px}
.lab-q .qopts{display:none;order:5;grid-column:1/-1;gap:6px 20px;align-items:center;flex-wrap:wrap}
.lab-q.open .qopts{display:flex}
.lab-q select{max-width:140px}
.lab-f input{width:100%}.lab-f label{flex:1 1 40%}
.lab-band{margin:6px 0 4px}
.lab-band .vt{font-size:16px}
.lab-view .vh .read{flex-basis:100%}
}
@media(prefers-reduced-motion:reduce){.lab *{transition:none!important;animation:none!important}.lab-load i{left:0;width:100%;opacity:.5}}
`))
}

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
let modeSel, kin, termsBox, runBtn, filtBtn, optBtn, loader, helpBtn

function syncOpts() { if (optBtn) optBtn.textContent = 'Options: ' + (LG().optionsSummary ? LG().optionsSummary(state) : '') }
function buildBar() {
  modeSel = h('select', { id: 'lab-mode', 'data-fid': 'lab-mode', onchange: e => set({ mode: e.target.value }) })
  kin = h('input', { id: 'lab-k', type: 'number', min: 1, max: 50, step: 1, value: state.k, 'data-fid': 'lab-k', onchange: e => { const n = Math.max(1, Math.min(50, Math.round(Number(e.target.value) || 10))); e.target.value = n; set({ k: n }) } })
  termsBox = h('input', { type: 'checkbox', id: 'lab-terms', 'data-fid': 'lab-terms', checked: state.terms ? true : null, onchange: e => { set({ terms: e.target.checked }); syncOpts() } })
  qin = h('input', { type: 'text', id: 'lab-q', 'data-fid': 'lab-q', maxlength: 500, autocomplete: 'off', spellcheck: 'false', 'aria-label': 'Query', placeholder: 'Ask the index, in words or as an identifier', value: state.query, oninput: e => { state.query = e.target.value } })
  qin.addEventListener('keydown', e => { if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); run() } })
  runBtn = h('button', { type: 'button', class: 'pb', id: 'lab-run', 'data-fid': 'lab-run', onclick: () => run() }, 'Run')
  filtBtn = h('button', { type: 'button', class: 'tb ink', 'data-fid': 'lab-filt', 'aria-expanded': 'false', onclick: () => { frow.hidden = !frow.hidden; filtBtn.setAttribute('aria-expanded', String(!frow.hidden)) } }, 'Filters')
  optBtn = h('button', { type: 'button', class: 'tb optb', 'data-fid': 'lab-opts', 'aria-expanded': 'false', onclick: () => { const o = qrow.classList.toggle('open'); optBtn.setAttribute('aria-expanded', String(o)) } })
  helpBtn = h('button', { type: 'button', class: 'tb ink lab-keys', 'data-fid': 'lab-help', 'aria-haspopup': 'dialog', title: 'Keyboard shortcuts', onclick: () => openHelp() }, 'Keys ', h('kbd', {}, '?'))
  loader = h('div', { class: 'lab-load', role: 'progressbar', 'aria-label': 'Searching', hidden: true }, h('i'))
  qrow.replaceChildren(
    h('div', { class: 'qw' }, qin),
    h('label', { class: 'lq-m', for: 'lab-mode' }, 'Mode', modeSel),
    h('label', { class: 'lq-k', for: 'lab-k' }, 'Hits', kin),
    optBtn,
    h('div', { class: 'qopts' },
      h('label', { class: 'chk', for: 'lab-terms', title: 'Embed each query word on its own and show how hard it pulls on each hit' }, termsBox, 'Explain terms'),
      filtBtn),
    runBtn)
  bar.replaceChildren(h('h2', {}, 'Search lab'), picker, helpBtn, qrow, frow, loader)
  syncOpts()
}
function buildModes() {
  const c = (CAPS?.indexes || []).find(x => x.key === state.index?.key)
  const modes = c?.modes || ['auto']
  modeSel.replaceChildren(...modes.map(m => h('option', { value: m, selected: m === state.mode ? true : null }, m)))
  if (!modes.includes(state.mode)) set({ mode: 'auto' })
}
function buildPicker() {
  const list = usable()
  const all = (CAPS?.indexes || []).filter(c => c.available)
  if (!all.length) { picker.replaceChildren(h('span', { class: 'none' }, CAPS ? 'No index to search.' : 'Reading the indexes…')); updateStatus(); return }
  const name = c => (c.plugin === 'session-index' ? `sessions · ${c.index}` : `${c.plugin.replace('-index', '')} · ${c.index}`)
  picker.replaceChildren(...all.map(c => {
    const ok = !!c.explain
    return h('button', { type: 'button', role: 'radio', 'aria-checked': String(state.index?.key === c.key), 'aria-disabled': ok ? null : 'true', 'data-fid': 'ix-' + c.key, title: ok ? c.path || '' : `${c.plugin} has no --explain option: update the plugin to search it here`, tabindex: state.index?.key === c.key ? 0 : -1, onclick: () => { if (ok && state.index?.key !== c.key) { setIndex(c); updateStatus(); renderInspector() } }, onkeydown: e => {
      if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return
      e.preventDefault()
      if (!list.length) return
      const i = list.findIndex(x => x.key === state.index?.key), n = list[(i + (e.key === 'ArrowRight' ? 1 : list.length - 1) + list.length) % list.length]
      setIndex(n); $(`[data-fid="ix-${CSS.escape(n.key)}"]`, picker)?.focus()
    } }, name(c))
  }))
  buildModes(); updateStatus()
}
function buildFilters() {
  const c = (CAPS?.indexes || []).find(x => x.key === state.index?.key)
  const list = c?.filters || []
  filtBtn.hidden = !list.length
  syncOpts()
  if (!list.length) frow.hidden = true
  frow.replaceChildren(...list.map(f => h('label', {}, f.name, h('input', { type: 'text', 'data-fid': 'lab-f-' + f.name, 'aria-label': `Filter ${f.name}`, placeholder: f.hint, maxlength: 200, autocomplete: 'off', spellcheck: 'false', value: state.filters[f.name] || '', oninput: e => { state.filters[f.name] = e.target.value; syncOpts() } }))))
}

// ---- views: switcher and placement --------------------------------------------------------------------------------------
// a view may be offered for some plugins only: def.only = ['code-index']; def.solo = true hides the Plan strip above it.
// def.needs = 'usages' offers it only while the index's binary reports that capability (see /api/search/capabilities).
const offered = r => !!r && (!r.def.only || r.def.only.includes(state.index?.plugin)) && (!r.def.needs || !!(CAPS?.indexes || []).find(c => c.key === state.index?.key)?.[r.def.needs])
const orderedRegs = () => [...regs.values()].filter(offered).sort((a, b) => a.order - b.order)
function buildSwitch() {
  const list = orderedRegs()
  offeredSig = list.map(r => r.def.id).join()
  sw.replaceChildren(h('div', { class: 'lab-row', role: 'tablist', 'aria-label': 'Search views' }, ...list.map((r, i) => h('button', { type: 'button', role: 'tab', id: 'vwtab-' + r.def.id, 'data-fid': 'vw-' + r.def.id, 'aria-selected': String(activeView === r.def.id), 'aria-controls': activeView === r.def.id ? 'vwpanel-' + r.def.id : null, tabindex: activeView === r.def.id ? 0 : -1, onclick: () => showView(r.def.id), onkeydown: e => {
    if (!['ArrowRight', 'ArrowLeft', 'Home', 'End'].includes(e.key)) return
    e.preventDefault(); const n = e.key === 'Home' ? list[0] : e.key === 'End' ? list[list.length - 1] : list[(i + (e.key === 'ArrowRight' ? 1 : list.length - 1)) % list.length]; showView(n.def.id); $(`[data-fid="vw-${n.def.id}"]`, sw)?.focus()
  } }, h('kbd', {}, String(i + 1)), r.def.label || r.def.id))))
  const centre = () => { const row = $('.lab-row', sw), cur = row && $('[aria-selected=true]', row); if (cur && row.scrollWidth > row.clientWidth) row.scrollLeft = Math.max(0, cur.offsetLeft - (row.clientWidth - cur.offsetWidth) / 2) }
  centre(); requestAnimationFrame(centre)
}
function showView(id) {
  if (!offered(regs.get(id))) return
  activeView = id
  set({ view: id })
  store.set('ixs-lab-view', id)
  buildSwitch(); layout()
}
const wide = () => innerWidth >= 1400
const narrow = () => innerWidth < 900
function shown() {
  // which views are on screen, and in which slot
  const plan = { plan: !regs.get(activeView)?.def.solo, a: null, b: null }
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
  panes.classList.toggle('lab-two', !!rb)
  slotPlan.classList.toggle('lab-big', activeView === 'plan')
  const vis = [rp, ra, rb].filter(Boolean)
  for (const r of vis) {
    if (!r.mounted) { r.mounted = true; try { r.inst = r.def.mount(r.el, ctx) || {} } catch (e) { r.inst = {}; r.el.replaceChildren(h('p', { class: 'lab-empty red' }, `The ${r.def.label || r.def.id} view failed to start: ${e.message}`)); console.error(e) } }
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
      if (ci >= 0 && Array.isArray(cs.query) && cs.query[ci] != null) rows.push(['cosine to query', cs.query[ci]])
      const dup = LG().duplicates ? LG().duplicates(m.explain, m.hits).of.get(key) : null
      if (dup) rows.push(['same text as', `hit ${dup.rank} (cosine ${dup.cos.toFixed(3)})`])
      out.push(h('dl', {}, ...rows.flatMap(([a, b]) => [h('dt', {}, a), h('dd', {}, String(b))])))
    } else out.push(h('p', { class: 'mut sm' }, 'This point is not among the candidates of the last query.'))
    if (lab.body) out.push(h('h4', {}, 'Text'), h('div', { class: 'snip' }, lab.body))
  } else out.push(h('h4', {}, 'Selected hit'), h('p', { class: 'mut sm' }, m ? 'The query matched nothing.' : state.error && state.error !== 'cancelled' ? 'The search did not run, so there is no hit to show.' : 'Nothing to show until a query has run. The top hit appears here, and any hit you click.'))
  if (m && m.explain) {
    const ex = m.explain
    out.push(h('h4', {}, 'This run'),
      h('dl', {}, h('dt', {}, 'route'), h('dd', {}, ex.route || ''), h('dt', {}, 'why'), h('dd', {}, ex.reason || ''), h('dt', {}, 'total'), h('dd', {}, ms1(ex.total_ms)),
        ...(ex.embed ? [h('dt', {}, 'embedder'), h('dd', {}, ex.embed.ok === false ? `${ex.embed.model ? ex.embed.model + ' · ' : ''}did not answer` : `${ex.embed.model || 'embedder'} · ${ms1(ex.embed.ms)}`)] : []),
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
// ---- the keyboard help list ----------------------------------------------------------------------------------------------
let helpEl = null, helpBack = null
function openHelp() {
  if (helpEl) return
  ensureCss()
  helpBack = document.activeElement
  const close = h('button', { type: 'button', class: 'tb', onclick: () => closeHelp() }, 'Close')
  helpEl = h('div', { class: 'lab-help-wrap', onclick: e => { if (e.target === helpEl) closeHelp() } },
    h('div', { class: 'lab-help', role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': 'lab-help-h', onkeydown: e => { if (e.key === 'Tab') { e.preventDefault(); close.focus() } } },
      h('h3', { id: 'lab-help-h' }, 'Keyboard'),
      ...(LG().SHORTCUTS || []).map(([k, t]) => h('div', { class: 'hr' }, h('kbd', {}, k), h('span', {}, t))),
      close))
  document.body.append(helpEl)
  close.focus()
}
function closeHelp() { if (!helpEl) return; helpEl.remove(); helpEl = null; if (helpBack && helpBack.isConnected) helpBack.focus(); helpBack = null }
addEventListener('keydown', e => {
  const typing = e.target.closest?.('input,textarea,select,[contenteditable]')
  if (e.key === 'Escape') {
    if (e.defaultPrevented) return                                    // the command bar closed itself
    if (S.area() !== 'search' && !helpEl) return
    const act = LG().escAction ? LG().escAction({ help: !!helpEl, palette: !!$('.pal'), busy: state.busy, selected: state.selected }) : 'none'
    if (act === 'help') { e.preventDefault(); closeHelp() }
    else if (act === 'cancel') { e.preventDefault(); cancel() }
    else if (act === 'deselect' && !typing) IXLab.select(null)
    else if (typing && e.target === qin) qin.blur()
    return
  }
  if (!typing && !e.metaKey && !e.ctrlKey && !e.altKey && e.key === '?' && !$('.pal') && !helpEl) { e.preventDefault(); openHelp(); return }
  if (S.area() !== 'search') return
  if ((e.metaKey || e.ctrlKey) && e.key === 'Enter' && !e.altKey) { e.preventDefault(); run(); return }
  if (e.metaKey || e.ctrlKey || e.altKey) return
  if (!typing && e.key === '/' && !$('.pal') && !helpEl) { e.preventDefault(); qin?.focus(); qin?.select() }
})

// ---- start -----------------------------------------------------------------------------------------------------------
function build() {
  if (built) return
  built = true
  ensureCss()
  buildBar(); buildPicker(); buildFilters(); buildSwitch()
  S.srchWrap.replaceChildren(root)
  const saved = store.get('ixs-lab-view'); if (saved && offered(regs.get(saved))) { activeView = saved; state.view = saved }
  state.theme = resolveTheme()
  new MutationObserver(() => { const t = resolveTheme(); if (t !== state.theme) set({ theme: t }) }).observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] })
  matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => { const t = resolveTheme(); if (t !== state.theme) set({ theme: t }) })
  buildSwitch(); layout(); updateStatus(); renderInspector()
  new ResizeObserver(() => { const k = (narrow() ? 'n' : '') + (wide() ? 'w' : ''); if (k !== sizeKey) { sizeKey = k; layout() } }).observe(root)
}
let sizeKey = ''
S.onArea = a => { if (a !== 'search') return; build(); loadCaps(); layout() }
S.onData = () => { if (built) loadCaps() }
}
