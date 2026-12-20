// Control and Search areas of the live dashboard (added only to the page that `index-status serve` hands out;
// LIVE, with the per-start token, is set just above this script). Observe is the page as it is in the static file.
// Control starts a fixed set of safe commands through the server's /api routes; everything the server sends is
// put on the page with textContent, never as markup.
{
if (!LIVE.token) throw new Error('no token: the control area is not available')
const TOKEN = LIVE.token
const $ = (s, r = document) => r.querySelector(s)
const $$ = (s, r = document) => [...r.querySelectorAll(s)]
const h = (tag, attrs, ...kids) => {
  const e = document.createElement(tag)
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null || v === false) continue
    if (k === 'class') e.className = v
    else if (k.startsWith('on')) e.addEventListener(k.slice(2), v)
    else e.setAttribute(k, v === true ? '' : v)
  }
  for (const c of kids.flat()) if (c != null && c !== false) e.append(c.nodeType ? c : document.createTextNode(String(c)))
  return e
}
const isObj = v => v !== null && typeof v === 'object' && !Array.isArray(v)
const fmt = n => (n == null ? '–' : Number(n).toLocaleString('en-US'))
const short = n => (n >= 1e6 ? (n / 1e6).toFixed(1) + 'M' : n >= 1e4 ? Math.round(n / 1e3) + 'k' : n >= 1e3 ? (n / 1e3).toFixed(1) + 'k' : String(n))
const keyOf = ix => `${ix.plugin}|${ix.path || ix.id}`
const shq = s => (/^[A-Za-z0-9_@%+=:,./-]+$/.test(s) ? s : `'${String(s).replace(/'/g, `'\\''`)}'`)
const clock = ms => { const s = Math.max(0, Math.round(ms / 1000)); const hh = Math.floor(s / 3600), mm = Math.floor(s / 60) % 60, ss = s % 60; return (hh ? hh + ':' + String(mm).padStart(2, '0') : String(mm)) + ':' + String(ss).padStart(2, '0') }
const dur = ms => (ms < 1000 ? '<1 s' : ms < 90e3 ? Math.round(ms / 1000) + ' s' : ms < 5400e3 ? Math.round(ms / 60e3) + ' min' : (ms / 3600e3).toFixed(1) + ' h')
const rel = iso => { const t = Date.parse(iso); if (!t) return ''; const m = (Date.now() - t) / 60e3; return m < 1 ? 'just now' : m < 90 ? Math.round(m) + ' min ago' : m < 2880 ? Math.round(m / 60) + ' h ago' : Math.round(m / 1440) + ' days ago' }
const hms = iso => new Date(iso).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', second: '2-digit' })
const store = { get: k => { try { return localStorage.getItem(k) } catch (e) { return null } }, set: (k, v) => { try { localStorage.setItem(k, v) } catch (e) { /* storage off */ } } }

// ---- style ----------------------------------------------------------------------------------------------------------
document.head.append(h('style', {}, `
[hidden]{display:none!important}
.areas{display:flex;gap:26px;margin-top:6px}
.areas button,.sub button{background:none;border:0;border-bottom:3px solid transparent;cursor:pointer;color:var(--mut);white-space:nowrap}
.areas button{padding:8px 2px 7px;min-height:44px;font:600 16px/1.2 Inter,system-ui,sans-serif;letter-spacing:.01em}
.sub{display:flex;gap:6px;margin:0 0 4px;overflow-x:auto;scrollbar-width:none;border-bottom:1px solid var(--rule)}
.sub button{padding:10px 14px 9px;min-height:48px;font-weight:600;font-size:16px}
.areas button[aria-selected=true],.sub button[aria-selected=true]{color:var(--ink);border-bottom-color:var(--teal)}
.areas kbd,.sub kbd,.pal kbd{font:14px "JetBrains Mono",ui-monospace,monospace;color:var(--mut);margin-left:7px;font-weight:400}
.cmdhint{margin-left:auto;font-size:14px;color:var(--mut);align-self:center}
.cmdhint button{background:none;border:0;color:var(--mut);cursor:pointer;font:inherit;padding:6px 0;min-height:32px}
#ctl,#srch{padding-block:8px 70px}
#ctl{font-size:16px;line-height:1.5}
#ctl .sm{font-size:14px}
#ctl code,#ctl .mono{font-size:1em}
#ctl h4{margin:0 0 6px;font-size:16px}
.fade{animation:ixfade .15s ease-out}
@keyframes ixfade{from{opacity:0;transform:translateY(3px)}to{opacity:1;transform:none}}
.stat{min-height:28px;padding:8px 0 2px;font-size:16px;color:var(--mut)}
.stat.err{color:var(--red)}
.ix-all{display:flex;flex-wrap:wrap;gap:12px 20px;align-items:center;margin:6px 0 18px}
.ix-all p{margin:0;flex:1 1 280px;color:var(--mut)}
.ix-steps{list-style:none;margin:0;padding:0;flex-basis:100%;display:flex;flex-wrap:wrap;gap:4px 22px}
.ix-cards{display:grid;grid-template-columns:repeat(auto-fill,minmax(min(100%,560px),1fr));gap:22px;align-items:start}
.ix-card{border:1px solid var(--rule2);border-top:4px solid var(--teal);border-radius:8px;padding:20px 22px;min-width:0}
.ix-card.ix-s-warn{border-top-color:var(--ink)}.ix-card.ix-s-fail{border-top-color:var(--red)}.ix-card.ix-s-empty{border-top-color:var(--mut)}
.ix-head{display:flex;flex-wrap:wrap;gap:4px 14px;align-items:baseline}
#ctl .ix-head h2{font-size:24px;line-height:1.25;margin:0;overflow-wrap:anywhere}
.ix-word{font-size:14px;font-weight:700;border:1px solid var(--rule2);border-radius:99px;padding:1px 10px}
.ix-word.ix-s-fail{color:var(--red);border-color:var(--red)}.ix-word.ix-s-ok{color:var(--teal);border-color:var(--teal)}
.ix-sub{color:var(--mut);font-size:14px;overflow-wrap:anywhere}
.ix-state{margin:10px 0 16px;font-size:18px;line-height:1.4}
.ix-row{display:flex;flex-wrap:wrap;gap:10px}
.ix-b{font:600 16px/1.3 Inter,system-ui,sans-serif;min-height:46px;padding:10px 18px;border:2px solid var(--rule2);border-radius:6px;background:transparent;color:var(--ink);cursor:pointer;text-align:center}
.ix-b:hover{border-color:var(--teal)}
.ix-b[aria-expanded=true]{border-color:var(--teal);background:var(--teal2)}
.ix-b.ix-go{background:var(--teal);border-color:var(--teal);color:var(--bg)}
.ix-b.ix-big{min-height:56px;font-size:18px;flex:1 1 140px}
.ix-b.ix-go[aria-expanded=true]{box-shadow:0 0 0 3px var(--teal2)}
.ix-b.ix-red{border-color:var(--red);color:var(--red)}
.ix-b.ix-red.ix-go{background:var(--red);color:var(--bg)}
.ix-b.ix-red[aria-expanded=true]{background:var(--red2);border-color:var(--red)}
.ix-b[aria-disabled=true]{opacity:.5;cursor:not-allowed}
.ix-b.ix-small{min-height:40px;font-size:14px;padding:6px 14px}
.ix-sec{border-top:1px solid var(--rule);margin-top:16px}
.ix-sec>summary{cursor:pointer;min-height:46px;padding:11px 0;font-weight:600}
.ix-sec>div{padding:4px 0 6px}
.ix-sec.ix-danger>summary{color:var(--red)}
.ix-sec.ix-danger[open]{border:2px solid var(--red);border-radius:6px;padding:0 14px 10px}
.ix-panel{margin-top:16px;padding:16px;border:2px solid var(--teal);border-radius:8px;display:flex;flex-direction:column;gap:14px}
.ix-panel.ix-hot{border-color:var(--red)}
.ix-panel h3{font-size:20px;margin:0}
.ix-panel p{margin:0}
.ix-panel label{display:flex;flex-direction:column;gap:4px;font-size:16px}
.ix-panel label.chk{flex-direction:row;align-items:center;gap:10px;min-height:40px}
.ix-panel input[type=checkbox]{width:20px;height:20px;accent-color:var(--teal);flex:none}
.ix-panel input[type=text],.ix-panel input[type=number],.ix-panel input[type=password],.ix-panel select,.csel select,.lhead select,.cd input,.cd select{font:16px "JetBrains Mono",ui-monospace,monospace;background:var(--bg);color:var(--ink);border:1px solid var(--mut);border-radius:5px;padding:8px 10px;min-height:44px;max-width:100%}
.ix-cmd{display:flex;flex-wrap:wrap;gap:8px 12px;align-items:center;background:var(--panel);border-radius:6px;padding:10px 12px}
.ix-cmd code{flex:1 1 220px;overflow-wrap:anywhere}
.ix-warn{background:var(--red2);border-radius:6px;padding:10px 12px}
.ix-live{margin-top:16px;border-top:1px solid var(--rule);padding-top:12px}
.ix-run{display:flex;flex-wrap:wrap;gap:8px 14px;align-items:center;margin-bottom:4px}
.ix-list{list-style:none;margin:0;padding:0}
.ix-list li{padding:10px 0;border-bottom:1px solid var(--rule)}
.ix-counts{display:grid;grid-template-columns:minmax(0,1fr) auto;gap:4px 16px;margin:0}
.ix-counts dt{color:var(--mut)}
.ix-counts dd{margin:0;text-align:right}
.log{font:14px/1.55 "JetBrains Mono",ui-monospace,monospace;color:var(--ink);background:var(--panel);border:1px solid var(--rule);border-radius:6px;height:240px;overflow:auto;white-space:pre-wrap;overflow-wrap:anywhere;padding:10px 12px;margin:6px 0 0}
.log:empty::before{content:attr(data-empty);color:var(--mut)}
.lhead{display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap;font-size:14px;color:var(--mut)}
.csel{display:flex;gap:12px;align-items:center;flex-wrap:wrap;margin:14px 0 4px}
.csel .path{display:inline}
.path{display:block;font:14px/1.45 "JetBrains Mono",ui-monospace,monospace;color:var(--mut);overflow-wrap:anywhere}
.cs h3{font-size:22px;margin:30px 0 6px;border-top:2px solid var(--ink);padding-top:12px}
.cr{display:grid;grid-template-columns:minmax(160px,260px) minmax(0,1fr) minmax(0,280px);gap:4px 20px;padding:10px 0 10px 10px;border-bottom:1px solid var(--rule);align-items:center;border-left:3px solid transparent}
.cr.chd{border-left-color:var(--teal)}
.cr dt{font:16px "JetBrains Mono",ui-monospace,monospace;color:var(--ink);margin:0;overflow-wrap:anywhere}
.cr dd{margin:0;font:16px "JetBrains Mono",ui-monospace,monospace;overflow-wrap:anywhere;min-width:0}
.cr.ro dt,.cr.ro dd{color:var(--mut)}
.cr .hint{font-size:14px;color:var(--mut);line-height:1.4}
.cd input,.cd select{width:100%}
.chg{position:sticky;bottom:0;background:var(--bg);border-top:2px solid var(--ink);padding:12px 0 14px;margin-top:22px;display:grid;grid-template-columns:minmax(0,1fr) auto;gap:8px 18px;align-items:center}
.chg code{overflow-wrap:anywhere}
.chg .res{grid-column:1/-1;font:14px/1.5 "JetBrains Mono",ui-monospace,monospace;white-space:pre-wrap;color:var(--mut)}
.chg .res.err{color:var(--red)}
.pb{background:var(--teal);color:var(--bg);border:0;cursor:pointer;font-weight:600}
.tb{background:none;border:0;border-bottom:1px solid var(--rule2);color:var(--teal);padding:2px 1px;cursor:pointer}
#ctl .pb{min-height:46px;font-size:16px;padding:10px 20px;border-radius:6px}
#ctl .tb{font-size:16px;min-height:40px}
#ctl .lab4{font-size:14px;margin:22px 0 8px;font-weight:600;text-transform:uppercase;letter-spacing:.06em;color:var(--mut)}
.tl svg{display:block;width:100%;overflow:visible}
#ctl .tl svg text{font-size:14px}
.tl .bar{cursor:pointer}.tl .bar:focus-visible{outline:2px solid var(--teal);outline-offset:2px}
.tl .legend{margin:8px 0 0}
#ctl .legend{font-size:14px}
.lg i{display:inline-block;width:14px;height:8px;margin-right:6px;vertical-align:0}
#ctl table{font-size:16px}
#ctl th{font-size:14px}
.jt tbody tr{cursor:pointer}
.jt td.l,.jt th.l{text-align:left}
.jt tr[aria-selected=true] td{background:var(--teal2)}
.pal-b{position:fixed;inset:0;background:color-mix(in oklab,var(--bg) 72%,transparent);z-index:30}
.pal{position:fixed;left:50%;top:12vh;transform:translateX(-50%);width:min(640px,94vw);background:var(--bg);border:1px solid var(--rule2);border-top:2px solid var(--ink);z-index:31}
.pal input{width:100%;border:0;border-bottom:1px solid var(--rule);background:transparent;color:var(--ink);font:16px Inter,system-ui,sans-serif;padding:14px 16px;outline:none}
.pal input:focus-visible{outline:2px solid var(--teal);outline-offset:-2px}
.pal ul{list-style:none;margin:0;padding:0;max-height:50vh;overflow:auto}
.pal li{display:flex;justify-content:space-between;gap:14px;padding:10px 16px;cursor:pointer;font-size:16px}
.pal li span:last-child{color:var(--mut);font-size:14px;white-space:nowrap}
.pal li[aria-selected=true]{background:var(--teal2)}
.pal .none{padding:12px 16px;color:var(--mut);font-size:14px}
.pal .foot{padding:8px 16px;border-top:1px solid var(--rule);font-size:14px;color:var(--mut)}
@media(max-width:1000px){.cmdhint{display:none}}
@media(max-width:640px){.cr{grid-template-columns:minmax(0,1fr);gap:4px 0}.areas{gap:20px}.areas kbd,.sub kbd{display:none}.chg{grid-template-columns:minmax(0,1fr)}.ix-card{padding:16px 14px}.ix-b.ix-big{flex:1 1 100%}}
`))

// ---- state ----------------------------------------------------------------------------------------------------------
let area = 'observe', sub = 'switch'
let DATA = null, CAT = null, JOBS = []
let sel = store.get('ixs-sel') || ''
let msg = { text: '', err: false, at: 0 }
let lastDataAt = 0, dataAgain = 0, loadedOnce = false
const CFG = {}              // config responses by index key
const PEND = {}             // pending config edits by index key
const GLOBAL = {}           // code-index: write the pending edits for every repository
const CFGRES = {}           // result text of the last apply, by index key
let cfgSel = ''

const api = async (p, method = 'GET', body, signal) => {
  try {
    const r = await fetch(p, { method, signal, cache: 'no-store', headers: { 'x-index-status-token': TOKEN, ...(body ? { 'content-type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined })
    let j = null
    try { j = await r.json() } catch (e) { /* not JSON */ }
    return { ok: r.ok, status: r.status, body: j || {} }
  } catch (e) { return { ok: false, status: 0, body: { error: e && e.name === 'AbortError' ? 'cancelled' : 'the server does not answer' } } }
}
const say = (text, err = false) => { msg = { text, err, at: Date.now() }; const el = $('#ctl-stat'); if (el) { el.textContent = text; el.className = 'stat' + (err ? ' err' : '') } }

const IXS = () => (DATA ? DATA.indexes.filter(i => ['session-index', 'code-index', 'specs-index'].includes(i.plugin)) : [])
const jobsFor = ix => JOBS.filter(j => j.plugin === ix.plugin && (j.path || j.index) === (ix.path || ix.id)).sort((a, b) => b.id.localeCompare(a.id, 'en', { numeric: true }))
const runningOurs = ix => JOBS.find(j => j.state === 'running' && j.plugin === ix.plugin && (j.path || j.index) === (ix.path || ix.id))
const catFor = ix => (CAT ? CAT.indexes.find(c => c.key === keyOf(ix)) : null)
const busyElsewhere = ix => (DATA?.busy || []).filter(b => b.source === 'status' && b.plugin === ix.plugin && (b.path || b.index) === (ix.path || ix.id))

async function loadData() {
  const r = await api('/page-data')
  if (r.ok) { DATA = r.body; lastDataAt = Date.now() }
  else if (!DATA) say(`Could not read the indexes: ${r.body.error || 'HTTP ' + r.status}`, true)
  const keys = IXS().map(keyOf).sort().join('\n')
  if (DATA && (!CAT || CAT.keys !== keys)) {
    const c = await api('/api/actions')
    if (c.ok) { CAT = c.body; CAT.keys = keys } else say(`Could not read the action list: ${c.body.error || 'HTTP ' + c.status}`, true)
  }
  if (DATA && !IXS().some(i => keyOf(i) === sel)) sel = IXS().length ? keyOf(IXS()[0]) : ''
}
async function loadJobs() {
  const before = new Set(JOBS.filter(j => j.state === 'running').map(j => j.id))
  const r = await api('/api/jobs')
  if (!r.ok) { if (r.status === 0) say('The server does not answer.', true); return }
  JOBS = r.body.jobs
  ALL = r.body.run_all || null
  if (JOBS.some(j => before.has(j.id) && j.state !== 'running')) { dataAgain = Date.now() + 4000; lastDataAt = 0 } // a job ended: read the indexes now and once more shortly after
}
const anyRunning = () => ALL?.state === 'running' || JOBS.some(j => j.state === 'running') || (DATA?.busy || []).length > 0

// ---- areas ----------------------------------------------------------------------------------------------------------
const header = $('header .wrap'), tabs = $('#tabs'), obsMain = $('main'), foot = $('footer')
const AREAS = [['observe', 'Observe', 'g o'], ['control', 'Control', 'g c'], ['search', 'Search', 'g s']]
const areaBtns = AREAS.map(([id, label, k]) => h('button', { role: 'tab', id: 'a-' + id, 'data-a': id, onclick: () => setArea(id) }, label, h('kbd', {}, k)))
const areasBar = h('div', { class: 'areas', role: 'tablist', 'aria-label': 'Areas' }, ...areaBtns, h('span', { class: 'cmdhint' }, h('button', { onclick: () => openPalette(), 'aria-label': 'Open the command bar' }, 'Command bar ', h('kbd', {}, /Mac|iP/.test(navigator.platform) ? '⌘K' : 'Ctrl K'))))
header.insertBefore(areasBar, tabs)

const SUBS = [['switch', 'Indexes'], ['config', 'Config'], ['jobs', 'Jobs']]
const subBtns = SUBS.map(([id, label], i) => h('button', { role: 'tab', id: 's-' + id, 'data-s': id, onclick: () => setSub(id) }, label, h('kbd', {}, String(i + 1))))
const ctl = h('main', { class: 'band', id: 'ctl', hidden: true },
  h('div', { class: 'wrap' },
    h('div', { class: 'sub', role: 'tablist', 'aria-label': 'Control views' }, ...subBtns),
    h('div', { class: 'stat', id: 'ctl-stat', role: 'status', 'aria-live': 'polite' }),
    h('div', { id: 'p-switch', role: 'tabpanel', 'aria-labelledby': 's-switch' }),
    h('div', { id: 'p-config', role: 'tabpanel', 'aria-labelledby': 's-config', hidden: true }),
    h('div', { id: 'p-jobs', role: 'tabpanel', 'aria-labelledby': 's-jobs', hidden: true })))
const srchWrap = h('div', { class: 'wrap', id: 'srch-wrap' })
const srch = h('main', { class: 'band', id: 'srch', hidden: true }, srchWrap)
obsMain.after(ctl, srch)

function fitHeader() { document.documentElement.style.setProperty('--hh', Math.ceil(header.getBoundingClientRect().height) + 'px') }

function parseHash() {
  const x = location.hash.slice(1)
  if (x === 'control' || x.startsWith('control/')) { const s = x.split('/')[1]; return ['control', SUBS.some(v => v[0] === s) ? s : 'switch'] }
  if (x === 'search') return ['search', 'switch']
  return ['observe', 'switch']
}
function setArea(a, s, quiet) {
  if (a === 'control' && s) sub = s
  const was = area
  area = a
  obsMain.hidden = a !== 'observe'; tabs.hidden = a !== 'observe'; foot.hidden = a !== 'observe'
  ctl.hidden = a !== 'control'; srch.hidden = a !== 'search'
  areaBtns.forEach(b => { b.setAttribute('aria-selected', b.dataset.a === a); b.tabIndex = b.dataset.a === a ? 0 : -1 })
  const obsView = $('#tabs [aria-selected=true]')?.dataset.v || 'overview'
  const hash = a === 'observe' ? '#' + obsView : a === 'search' ? '#search' : '#control' + (sub === 'switch' ? '' : '/' + sub)
  if (!quiet && location.hash !== hash) history.replaceState(null, '', hash)
  store.set('ixs-area', a)
  if (a !== 'observe') { (a === 'control' ? ctl : srch).classList.remove('fade'); void (a === 'control' ? ctl : srch).offsetWidth; (a === 'control' ? ctl : srch).classList.add('fade') }
  fitHeader()
  if (was !== a) { scrollTo({ top: 0 }); document.dispatchEvent(new Event('ixs-area')) }
  if (a === 'control') { showSub(); tick(true) }
  if (a === 'search') { if (!DATA || !CAT) loadData().then(() => SHELL.onData?.()); ensureLab().then(() => SHELL.onArea?.(a, was), e => labFailed(e)) }
}
function setSub(s) { sub = s; setArea('control', s); $('#s-' + s)?.focus() }
function showSub() {
  SUBS.forEach(([id]) => { $('#p-' + id).hidden = id !== sub; const b = $('#s-' + id); b.setAttribute('aria-selected', id === sub); b.tabIndex = id === sub ? 0 : -1 })
  if (sub === 'config') cfgEnsure()
  renderAll(true)
}
window.ixsArea = () => area
areasBar.addEventListener('keydown', e => { if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') { const i = AREAS.findIndex(a => a[0] === area), n = AREAS[(i + (e.key === 'ArrowRight' ? 1 : AREAS.length - 1)) % AREAS.length][0]; setArea(n); $('#a-' + n).focus() } })
$('.sub', ctl).addEventListener('keydown', e => { if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') { const i = SUBS.findIndex(a => a[0] === sub), n = SUBS[(i + (e.key === 'ArrowRight' ? 1 : SUBS.length - 1)) % SUBS.length][0]; setSub(n) } })

// ---- indexes: one card per index ------------------------------------------------------------------------------------
const GROUPS = [['maintain', 'Maintenance'], ['report', 'Reports'], ['danger', 'Danger zone']]
const OPEN = new Set()        // "<key>|<section>" of the sections the reader opened
const CARDS = new Map()       // index key -> { el, sig }
const LOGS = new Map()        // index key -> log view
let PANEL = null              // the one open action panel: { k, id, el }
let ALL = null                // the server's "update every index" run

async function copy(text, btn) {
  try { await navigator.clipboard.writeText(text) } catch (e) { const t = h('textarea', { style: 'position:fixed;opacity:0' }); t.value = text; document.body.append(t); t.select(); try { document.execCommand('copy') } catch (e2) { /* blocked */ } t.remove() }
  const old = btn.textContent; btn.textContent = 'Copied'; setTimeout(() => { btn.textContent = old }, 1600)
}
const logView = pfx => {
  const pre = h('pre', { class: 'log', tabindex: '0', 'aria-label': 'Job log', 'data-empty': 'No output yet.', 'data-fid': pfx + 'pre' })
  const state = { id: '', off: 0, follow: true, done: false, busy: false, len: 0, prog: false }
  const btn = h('button', { class: 'ix-b ix-small', type: 'button', 'data-fid': pfx + 'follow', 'aria-pressed': 'true', onclick: () => setFollow(!state.follow, true) }, 'Following')
  const pick = h('select', { 'data-fid': pfx + 'pick', 'aria-label': 'Job', onchange: e => v.set(e.target.value) })
  const el = h('div', {}, h('div', { class: 'lhead' }, pick, btn), pre)
  function setFollow(on, jump) { state.follow = on; btn.textContent = on ? 'Following' : 'Paused'; btn.setAttribute('aria-pressed', String(on)); if (on && jump) bottom() }
  function bottom() { state.prog = true; pre.scrollTop = pre.scrollHeight; requestAnimationFrame(() => { state.prog = false }) }
  pre.addEventListener('scroll', () => { if (state.prog) return; const atEnd = pre.scrollHeight - pre.scrollTop - pre.clientHeight < 6; if (!atEnd && state.follow) setFollow(false) })
  const clean = t => t.replace(/\x1b\[[0-9;?]*[A-Za-z]/g, '').replace(/\r\n/g, '\n').replace(/\r/g, '\n')
  const v = {
    el, pre, state, newest: '',
    options(list, cur) { pick.replaceChildren(...list.map(j => h('option', { value: j.id, selected: j.id === cur ? true : null }, `${j.action}${j.dry ? ' (dry run)' : ''} · ${j.state} · ${hms(j.started)}`))); pick.hidden = list.length < 2 },
    set(id) { if (state.id === id) return; Object.assign(state, { id, off: 0, done: false, len: 0 }); pre.textContent = ''; setFollow(true); if (id) v.pull() },
    follow() { if (state.follow) bottom() },
    async pull() {
      if (!state.id || state.busy || state.done) return
      const id = state.id
      state.busy = true
      try {
        for (let i = 0; i < 8; i++) {
          const r = await api(`/api/jobs/${id}/log?from=${state.off}`)
          if (!r.ok || state.id !== id) return
          const text = clean(r.body.text || '')
          if (text) { pre.append(text); state.len += text.length; if (state.len > 400000) { const all = pre.textContent.slice(-300000); pre.textContent = all; state.len = all.length } if (state.follow) bottom() }
          state.off = r.body.next; state.done = r.body.state !== 'running' && r.body.next >= r.body.size
          if (!text || r.body.next >= r.body.size) break
        }
      } finally { state.busy = false; if (state.id !== id) v.pull() }
    },
  }
  return v
}

// One plain sentence about the index: what is happening, else what is wrong, else that all is well.
function stateLine(ix) {
  const j = runningOurs(ix)
  if (j) return `Running ${actionLabel(ix, j.action).toLowerCase()} now.`
  const ext = busyElsewhere(ix)
  if (ext.length) return `A run started elsewhere is going (${ext.map(e => e.job || 'run').join(', ')}).`
  const emb = (ix.stages || []).find(s => s.id === 'embedded')
  const top = (ix.attention || []).find(a => a.severity === 'high') || (ix.attention || []).find(a => a.severity === 'medium')
  if (top) return top.text
  if (emb?.pending) return `${fmt(emb.pending)} ${emb.unit || 'chunks'} are waiting to be embedded.`
  const when = ix.last_run?.finished || ix.last_index
  if (ix.state === 'empty') return 'Nothing is indexed yet.'
  return when ? `Up to date. Last run ${rel(when)}.` : 'No problem reported.'
}
const actionLabel = (ix, id) => catFor(ix)?.actions.find(x => x.id === id)?.label || id

function closePanel() { const p = PANEL; PANEL = null; if (p) { renderAll(true); $(`[data-fid="${CSS.escape(`act-${p.k}-${p.id}`)}"]`)?.focus() } }

function openPanel(ix, a) {
  const k = keyOf(ix)
  if (PANEL?.k === k && PANEL.id === a.id) { closePanel(); return }
  PANEL = { k, id: a.id, el: panelFor(ix, a) }
  if (a.group !== 'primary') OPEN.add(`${k}|${a.group}`)
  renderAll(true)
  PANEL.el.scrollIntoView({ block: 'nearest' })
  PANEL.el.querySelector('input,select,button')?.focus({ preventScroll: true })
}

// The options, the exact command, what it does, and (when asked for) the dry run, confirmation and passphrase.
function panelFor(ix, a) {
  const fid = n => `p-${keyOf(ix)}-${a.id}-${n}`
  const values = {}
  let pre = null, seq = 0, dryJob = '', dryState = '', shown = null, wait = 0
  const danger = a.group === 'danger'
  const cmd = h('code', {}, '…')
  const copyBtn = h('button', { class: 'ix-b ix-small', type: 'button', 'data-fid': fid('copy'), onclick: e => copy(pre?.command || '', e.target) }, 'Copy command')
  const note = h('p', { class: 'ix-warn', hidden: true })
  const err = h('p', { class: 'red', role: 'alert', hidden: true })
  const confirm = h('input', { type: 'text', 'data-fid': fid('confirm'), autocomplete: 'off', spellcheck: 'false', oninput: () => gate() })
  const confirmText = h('span', {})
  const confirmRow = h('label', { hidden: true }, confirmText, confirm)
  const secretAttrs = n => ({ type: 'password', 'data-fid': fid(n), autocomplete: 'new-password', spellcheck: 'false', oninput: () => gate() })
  const s1 = h('input', secretAttrs('secret')), s2 = h('input', secretAttrs('secret2'))
  const s1Text = h('span', {})
  const s1Row = h('label', { hidden: true }, s1Text, s1)
  const s2Row = h('label', { hidden: true }, 'Repeat the passphrase', s2)
  const sNote = h('p', { class: 'sm mut', hidden: true }, 'The passphrase goes to the dashboard server on this computer and from there to the command’s standard input. It is not put on the command line, stored or logged. To keep it out of the browser, copy the command and run it in a terminal.')
  const dryBtn = h('button', { class: 'ix-b', type: 'button', 'data-fid': fid('dry'), hidden: true, onclick: () => dryRun() }, 'Dry run')
  const dryText = h('p', { class: 'sm', role: 'status', hidden: true })
  const runBtn = h('button', { class: 'ix-b ix-go' + (danger ? ' ix-red' : ''), type: 'submit', 'data-fid': fid('run') }, `Run ${a.label.toLowerCase()}`)
  const reason = h('p', { class: 'sm mut', 'aria-live': 'polite' })
  const argsNow = () => {
    const out = {}
    for (const g of a.args) {
      const x = values[g.name]
      if (x === undefined || x === '' || x === false) continue
      if (g.type === 'int') out[g.name] = Number(x)
      else if (g.type === 'enum') { if (x !== g.values[0]) out[g.name] = x }
      else out[g.name] = x
    }
    return out
  }
  const body = () => ({ plugin: ix.plugin, index: ix.id, path: ix.path || '', action: a.id, args: argsNow() })
  const why = () => {
    if (!pre) return 'not ready'
    if (pre.blocked) return pre.blocked
    if (runningOurs(ix)) return 'A job is running on this index.'
    if (pre.dry_first && dryState !== 'ok') return 'Do the dry run first.'
    if (pre.confirm && confirm.value !== pre.confirm) return `Type ${pre.confirm} to confirm.`
    if (pre.secret && !(pre.secret.optional && !s1.value)) {
      if (s1.value.length < 8) return 'The passphrase needs at least 8 characters.'
      if (pre.secret.repeat && s1.value !== s2.value) return 'The two passphrases differ.'
    }
    return ''
  }
  function gate() { const w = why(); runBtn.setAttribute('aria-disabled', w ? 'true' : 'false'); reason.textContent = w && w !== 'not ready' ? w : '' }
  async function preview() {
    const n = ++seq, sent = body()
    dryJob = ''; dryState = ''; dryText.hidden = true
    const r = await api('/api/preview', 'POST', sent)
    if (n !== seq) return
    shown = JSON.stringify(sent.args)
    pre = r.ok ? r.body : null
    err.hidden = r.ok; err.textContent = r.ok ? '' : r.body.error || `HTTP ${r.status}`
    cmd.textContent = pre ? pre.command : '—'
    copyBtn.hidden = !pre
    const warn = [pre?.effect || '', pre?.effect && !pre.stoppable ? 'Once started it cannot be stopped from here.' : ''].filter(Boolean).join(' ')
    note.hidden = !warn; note.textContent = warn
    confirmRow.hidden = !pre?.confirm; confirmText.textContent = pre?.confirm ? `Type the index name (${pre.confirm}) to confirm` : ''
    s1Row.hidden = !pre?.secret; sNote.hidden = !pre?.secret; s2Row.hidden = !pre?.secret?.repeat
    s1Text.textContent = pre?.secret?.optional ? 'Passphrase (only if this machine is locked)' : pre?.secret?.repeat ? 'Passphrase (at least 8 characters; there is no recovery)' : 'Passphrase'
    dryBtn.hidden = !pre?.dry
    dryBtn.textContent = pre?.dry_first ? 'Dry run first' : 'Dry run'
    gate()
  }
  async function dryRun() {
    if (!pre) return
    const job = await runAction(ix, a.id, { args: argsNow(), dry: true })
    if (!job) return
    dryJob = job.id; dryState = 'running'; dryText.hidden = false; dryText.textContent = `Dry run running: ${job.argv}. Its output is in the log below.`
    gate()
  }
  const changed = () => { seq++; pre = null; gate(); clearTimeout(wait); wait = setTimeout(preview, 250) }
  const fields = a.args.map(g => {
    if (g.type === 'bool') return h('label', { class: 'chk' }, h('input', { type: 'checkbox', 'data-fid': fid(g.name), onchange: e => { values[g.name] = e.target.checked; changed() } }), g.label)
    if (g.type === 'enum') return h('label', {}, g.label, h('select', { 'data-fid': fid(g.name), onchange: e => { values[g.name] = e.target.value; changed() } }, ...g.values.map(x => h('option', { value: x }, x))))
    return h('label', {}, g.label + (g.required ? ' (required)' : ''), h('input', { type: g.type === 'int' ? 'number' : 'text', min: g.min, max: g.max, inputmode: g.type === 'int' ? 'numeric' : null, 'data-fid': fid(g.name), autocomplete: 'off', spellcheck: 'false', oninput: e => { values[g.name] = e.target.value; changed() } }))
  })
  const submit = async e => {
    e.preventDefault()
    if (JSON.stringify(argsNow()) !== shown) { clearTimeout(wait); await preview() }
    const w = why()
    if (w) { if (w !== 'not ready') say(w, true); return }
    const send = { args: argsNow(), ...(pre.confirm ? { confirm: confirm.value } : {}), ...(pre.secret && s1.value ? { secret: s1.value, ...(pre.secret.repeat ? { secret_repeat: s2.value } : {}) } : {}) }
    s1.value = ''; s2.value = ''
    const job = await runAction(ix, a.id, send)
    if (job) closePanel()
    else gate()
  }
  const el = h('form', { class: 'ix-panel fade' + (danger ? ' ix-hot' : ''), 'aria-label': `${a.label} on ${ix.id}`, novalidate: true, onsubmit: submit, onkeydown: e => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); closePanel() } } },
    h('div', {}, h('h3', {}, `${a.label} · ${ix.id}`), h('p', { class: 'mut' }, a.help)),
    ...fields,
    h('div', {}, h('div', { class: 'sm mut' }, 'Exact command'), h('div', { class: 'ix-cmd' }, cmd, copyBtn)),
    note, err, confirmRow, s1Row, s2Row, sNote, dryText,
    h('div', { class: 'ix-row' }, dryBtn, runBtn, h('button', { class: 'ix-b', type: 'button', 'data-fid': fid('cancel'), onclick: closePanel }, 'Cancel')),
    reason)
  el.update = () => {
    const j = dryJob && JOBS.find(x => x.id === dryJob)
    if (j && j.state !== dryState) { dryState = j.state; dryText.textContent = `Dry run ${j.state === 'ok' ? 'finished' : j.state}: ${j.argv}. ${j.state === 'ok' ? 'Read its output in the log below, then run.' : 'See the log below.'}` }
    gate()
  }
  gate(); preview()
  return el
}

function actionButton(ix, a, big) {
  const k = keyOf(ix), busy = !!runningOurs(ix)
  const open = PANEL?.k === k && PANEL.id === a.id
  return h('button', { class: 'ix-b' + (big ? ' ix-big' : '') + (big && a.id === 'update' ? ' ix-go' : '') + (a.group === 'danger' ? ' ix-red' : ''), type: 'button', 'data-fid': `act-${k}-${a.id}`, 'aria-disabled': busy && !a.panel ? 'true' : null, 'aria-expanded': a.panel ? String(open) : null, title: a.help,
    onclick: () => { if (a.panel) openPanel(ix, a); else if (!busy) runAction(ix, a.id, { args: {} }) } }, a.label + (a.panel ? '…' : ''))
}

function liveBox(ix) {
  const k = keyOf(ix), js = jobsFor(ix), j = runningOurs(ix)
  if (!js.length) return ''
  const last = js[0]
  let log = LOGS.get(k)
  if (!log) { log = logView(`l-${k}-`); LOGS.set(k, log) }
  // a new job takes the log over; otherwise it keeps showing the job the reader picked
  const want = log.newest === last.id && js.some(x => x.id === log.state.id) ? log.state.id : last.id
  log.newest = last.id
  log.options(js, want); log.set(want)
  const title = x => `${actionLabel(ix, x.action)}${x.dry ? ' (dry run)' : ''}`
  return h('div', { class: 'ix-live' },
    j ? h('div', { class: 'ix-run' }, h('b', {}, title(j)), h('span', { class: 'mono', 'data-elapsed': j.started }, clock(Date.now() - Date.parse(j.started))),
      j.stoppable ? h('button', { class: 'ix-b ix-small ix-red', type: 'button', 'data-fid': 'stop-' + j.id, onclick: () => stopJob(j.id) }, 'Stop') : h('span', { class: 'sm mut' }, 'Cannot be stopped: interrupting it is unsafe.'))
      : h('div', { class: 'ix-run' }, h('b', {}, title(last)), h('span', { class: last.state === 'ok' ? 'teal' : last.state === 'failed' ? 'red' : 'mut' }, last.state === 'ok' ? 'finished' : last.state), h('span', { class: 'sm mut' }, last.finished ? `${dur(Date.parse(last.finished) - Date.parse(last.started))} · ${rel(last.finished)}` : '')),
    log.el)
}

function section(k, id, title, ...kids) {
  const key = `${k}|${id}`
  return h('details', { class: 'ix-sec' + (id === 'danger' ? ' ix-danger' : ''), open: OPEN.has(key) ? true : null, ontoggle: e => { if (e.target.open) OPEN.add(key); else OPEN.delete(key) } },
    h('summary', { 'data-fid': `sec-${key}` }, title), h('div', {}, ...kids))
}

function card(ix) {
  const k = keyOf(ix), c = catFor(ix), plug = DATA.plugins.find(p => p.name === ix.plugin)
  const mark = ix.state || 'empty'
  const acts = c?.available ? c.actions : []
  const panel = PANEL?.k === k ? PANEL : null
  const group = g => acts.filter(a => a.group === g)
  const inGroup = g => panel && group(g).some(a => a.id === panel.id) ? panel.el : ''
  const att = ix.attention || []
  const nameId = 'ix-name-' + k.replace(/[^A-Za-z0-9]+/g, '-')
  const copyRow = text => h('div', { class: 'ix-cmd' }, h('code', {}, text), h('button', { class: 'ix-b ix-small', type: 'button', onclick: e => copy(text, e.target) }, 'Copy'))
  return h('section', { class: 'ix-card ix-s-' + mark, 'data-key': k, 'aria-labelledby': nameId },
    h('div', { class: 'ix-head' }, h('h2', { id: nameId }, ix.id), h('span', { class: 'ix-word ix-s-' + mark }, { ok: 'Healthy', warn: 'Needs a look', fail: 'Failing', empty: 'Empty' }[mark] || mark)),
    h('div', { class: 'ix-sub' }, `${ix.plugin} ${plug?.version || ''}`, ix.path ? ` · ${ix.path}` : ''),
    h('p', { class: 'ix-state' }, stateLine(ix)),
    c && !c.available ? h('p', { class: 'mut' }, 'Not available: the plugin did not answer.') : h('div', { class: 'ix-row', role: 'group', 'aria-label': 'Main actions' }, ...group('primary').map(a => actionButton(ix, a, true))),
    inGroup('primary'),
    liveBox(ix),
    att.length ? section(k, 'attention', `Needs attention (${att.length})`, h('ul', { class: 'ix-list' }, ...att.map(a => h('li', {}, h('b', { class: a.severity === 'high' ? 'red' : '' }, a.severity + ': '), a.text, a.command ? copyRow(a.command) : '')))) : '',
    (ix.stages || []).length ? section(k, 'counts', 'What is in it', h('dl', { class: 'ix-counts' }, ...ix.stages.flatMap(s => [h('dt', {}, s.label), h('dd', {}, `${fmt(s.done)} of ${fmt(s.total)}`, s.pending ? `, ${fmt(s.pending)} waiting` : '', s.failed ? h('span', { class: 'red' }, `, ${fmt(s.failed)} failed`) : '')]))) : '',
    ...GROUPS.map(([g, title]) => {
      if (!group(g).length) return ''
      const extra = g === 'danger' && c.terminal.length ? [h('h4', { style: 'margin-top:14px' }, 'Run in a terminal'), ...c.terminal.map(r => h('div', {}, copyRow(r.command), h('p', { class: 'sm mut' }, `No button: it ${r.why}.`)))] : []
      return section(k, g, title, h('div', { class: 'ix-row' }, ...group(g).map(a => actionButton(ix, a))), inGroup(g), ...extra)
    }))
}

function allBar() {
  const going = ALL?.state === 'running'
  const word = { waiting: 'waiting', running: 'running', ok: 'done', failed: 'failed', skipped: 'skipped', stopped: 'stopped' }
  return h('div', { class: 'ix-all' },
    h('button', { class: 'ix-b ix-go ix-big', type: 'button', style: 'flex:0 1 220px', 'data-fid': 'run-all', 'aria-disabled': going ? 'true' : null, onclick: () => { if (!going) runAll() } }, 'Run all'),
    going ? h('button', { class: 'ix-b ix-red', type: 'button', 'data-fid': 'run-all-stop', onclick: stopAll }, 'Stop run all') : '',
    h('p', {}, going ? 'Updating every index, one after the other.' : ALL ? `Last run of every index: ${{ ok: 'all finished', failed: 'some did not finish', stopped: 'stopped' }[ALL.state]}, ${rel(ALL.finished)}.` : 'Updates every index, one after the other. Nothing is deleted or rebuilt.'),
    ALL ? h('ol', { class: 'ix-steps', 'aria-label': 'Run all progress' }, ...ALL.steps.map(s => h('li', {}, `${s.plugin.replace('-index', '')} · ${s.index}: `, h('b', { class: s.state === 'failed' ? 'red' : s.state === 'ok' ? 'teal' : '' }, word[s.state] || s.state), s.note ? h('span', { class: 'mut sm' }, ` (${s.note})`) : ''))) : '')
}

let barSig = ''
function renderSwitch() {
  const root = $('#p-switch')
  if (!DATA) { if (!root.firstChild) root.append(h('p', { class: 'mut' }, 'Reading the indexes…')); return }
  if (!root.querySelector('.ix-cards')) { root.replaceChildren(h('div', { 'data-slot': 'all' }), h('div', { class: 'ix-cards' }), h('div', { 'data-slot': 'rest' })); barSig = ''; CARDS.clear() }
  const focusEl = document.activeElement, focus = focusEl?.dataset?.fid
  const bs = JSON.stringify([ALL, Math.floor(Date.now() / 60000)])
  if (bs !== barSig) { barSig = bs; $('[data-slot=all]', root).replaceChildren(allBar()) }
  const grid = $('.ix-cards', root)
  const list = ['session-index', 'code-index', 'specs-index'].flatMap(pn => IXS().filter(i => i.plugin === pn))
  const seen = new Set()
  list.forEach((ix, at) => {
    const k = keyOf(ix)
    seen.add(k)
    // a card is rebuilt only when something on it changed, so what is typed in an open panel stays
    const sig = JSON.stringify([ix.state, ix.stages, ix.last_run, ix.last_index, ix.attention, jobsFor(ix).map(j => [j.id, j.state]), busyElsewhere(ix), catFor(ix)?.available, PANEL?.k === k ? PANEL.id : '', Math.floor(Date.now() / 60000)])
    let c = CARDS.get(k)
    if (!c || c.sig !== sig) {
      const el = card(ix)
      if (c) c.el.replaceWith(el)
      c = { el, sig }; CARDS.set(k, c)
      LOGS.get(k)?.follow()
    }
    if (grid.children[at] !== c.el) grid.insertBefore(c.el, grid.children[at] || null)
  })
  for (const [k, c] of CARDS) if (!seen.has(k)) { c.el.remove(); CARDS.delete(k); LOGS.delete(k) }
  PANEL?.el.update()
  const rest = DATA.plugins.filter(p => p.state !== 'ok').map(p => h('p', { class: 'mut' }, `${p.name}: ${p.message || p.state}`))
  $('[data-slot=rest]', root).replaceChildren(...rest, ...(list.length ? [] : [h('p', { class: 'mut' }, 'No index reported.')]))
  if (focus && (!focusEl.isConnected || document.activeElement !== focusEl)) { const el = focusEl.isConnected ? focusEl : $(`[data-fid="${CSS.escape(focus)}"]`, root); el?.focus({ preventScroll: true }) }
}

async function runAction(ix, action, request) {
  const r = await api('/api/run', 'POST', { plugin: ix.plugin, index: ix.id, path: ix.path || '', ...request, action })
  if (!r.ok) { say(r.body.error || `Could not start ${action} (HTTP ${r.status})`, true); await loadJobs(); renderAll(true); return null }
  sel = keyOf(ix)
  say(`Started ${actionLabel(ix, action).toLowerCase()}${r.body.job.dry ? ' (dry run)' : ''} on ${ix.id}.`)
  await loadJobs(); lastDataAt = 0
  renderAll(true)
  return r.body.job
}
async function stopJob(id) {
  const r = await api('/api/stop', 'POST', { job: id })
  say(r.ok ? `Stopping ${id}…` : r.body.error || `Could not stop ${id}`, !r.ok)
  await loadJobs(); renderAll(true)
}
async function runAll() {
  const r = await api('/api/run-all', 'POST', {})
  say(r.ok ? 'Updating every index.' : r.body.error || `HTTP ${r.status}`, !r.ok)
  await loadJobs(); renderAll(true)
}
async function stopAll() {
  const r = await api('/api/run-all/stop', 'POST', {})
  say(r.ok ? 'Stopping after the current step.' : r.body.error || `HTTP ${r.status}`, !r.ok)
  await loadJobs(); renderAll(true)
}

// ---- config ---------------------------------------------------------------------------------------------------------
const cfgIx = () => IXS().find(i => keyOf(i) === cfgSel)
async function cfgLoad(k, force) {
  const ix = IXS().find(i => keyOf(i) === k)
  if (!ix || (!force && CFG[k] && !CFG[k].error)) return
  CFG[k] = { loading: true }
  renderConfig(true)
  const r = await api(`/api/config?plugin=${encodeURIComponent(ix.plugin)}&index=${encodeURIComponent(ix.id)}&path=${encodeURIComponent(ix.path || '')}`)
  CFG[k] = r.ok ? r.body : { error: r.body.error || `HTTP ${r.status}` }
  renderConfig(true)
}
function cfgEnsure() { if (!cfgSel || !IXS().some(i => keyOf(i) === cfgSel)) cfgSel = sel || (IXS()[0] ? keyOf(IXS()[0]) : ''); if (cfgSel) cfgLoad(cfgSel) ; renderConfig(true) }
const cur = v => (Array.isArray(v) ? v.join(';') : v == null ? '' : typeof v === 'object' ? JSON.stringify(v) : String(v))
function flatten(o, pre, out) { for (const [k, v] of Object.entries(o)) { if (k.startsWith('_')) continue; const p = pre ? pre + '.' + k : k; if (isObj(v)) flatten(v, p, out); else out.push([p, v]) } return out }
const fileHint = f => (f ? 'edit in ' + (f.length > 38 ? '…/' + f.split('/').slice(-2).join('/') : f) : 'edit the config file')
function renderConfig(force) {
  const root = $('#p-config')
  if (sub !== 'config' || area !== 'control' || !force) return
  if (!DATA) { root.replaceChildren(h('p', { class: 'mut' }, 'Reading the indexes…')); return }
  const focus = document.activeElement?.dataset?.fid, ss = document.activeElement?.selectionStart
  const k = cfgSel, c = CFG[k]
  const pend = PEND[k] || (PEND[k] = {})
  const chooser = h('div', { class: 'csel' }, h('label', { for: 'cfg-ix', class: 'mut' }, 'Index'),
    h('select', { id: 'cfg-ix', 'data-fid': 'cfg-ix', onchange: e => { cfgSel = e.target.value; cfgLoad(cfgSel); renderConfig(true) } },
      ...['session-index', 'code-index', 'specs-index'].flatMap(pn => { const l = IXS().filter(i => i.plugin === pn); return l.length ? [h('optgroup', { label: pn }, ...l.map(i => h('option', { value: keyOf(i), selected: keyOf(i) === k ? true : null }, i.id + (i.plugin === 'session-index' ? '' : ' · ' + (i.path || '')))))] : [] })))
  const body = []
  if (!k) body.push(h('p', { class: 'mut' }, 'No index to show a configuration for.'))
  else if (!c || c.loading) body.push(h('p', { class: 'mut' }, 'Reading the configuration…'))
  else if (c.error) body.push(h('p', { class: 'red' }, c.error))
  else {
    const set = Object.fromEntries((c.settable || []).map(s => [s.key, s]))
    const refused = Object.fromEntries((c.refused_keys || []).map(s => [s.key, s]))
    const leaves = c.effective ? flatten(c.effective, '', []) : []
    const have = new Set(leaves.map(l => l[0]))
    for (const s of c.settable || []) if (!have.has(s.key)) leaves.push([s.key, s.value])
    for (const s of c.refused_keys || []) if (!have.has(s.key)) leaves.push([s.key, null])
    const secs = new Map()
    for (const [p, v] of leaves) { const i = p.indexOf('.'), sec = i < 0 ? 'general' : p.slice(0, i), rl = i < 0 ? p : p.slice(i + 1); if (!secs.has(sec)) secs.set(sec, []); secs.get(sec).push([p, rl, v]) }
    if (c.preset) body.push(h('p', { class: 'sm', style: 'margin:8px 0 0' }, h('span', { class: 'mut' }, 'Active preset '), h('b', { class: 'mono' }, c.preset)))
    body.push(h('p', { class: 'mut sm', style: 'margin:2px 0 0' }, c.supported ? `Effective configuration. Keys with a field can be changed here; the rest are edited in the file${c.file ? ': ' + c.file : ''}.` : `Read-only here: this build does not report settable keys.${c.file ? ' Edit ' + c.file + '.' : ''}`))
    if (c.text) body.push(h('pre', { class: 'log', style: 'height:auto;max-height:420px' }, c.text))
    for (const [sec, rows] of secs) {
      body.push(h('section', { class: 'cs' }, h('h3', {}, sec), h('dl', { style: 'margin:0' }, ...rows.map(([p, rl, v]) => {
        const s = set[p]
        const src = (c.sources || {})[p]
        if (!s) return h('div', { class: 'cr ro' }, h('dt', {}, rl), h('dd', {}, v == null ? '–' : cur(v)), h('div', { class: 'hint' }, refused[p] ? refused[p].why : src ? `from ${src}` : fileHint(c.file)))
        const val = pend[p] !== undefined ? pend[p] : cur(s.value !== undefined && s.value !== null && !have.has(p) ? s.value : v)
        const base = cur(have.has(p) ? v : s.value)
        const onChange = e => { const x = e.target.type === 'checkbox' ? String(e.target.checked) : e.target.value; if (x === base) delete pend[p]; else pend[p] = x; e.target.closest('.cr').classList.toggle('chd', pend[p] !== undefined); renderStrip() }
        let ctrl
        if (s.type === 'bool') ctrl = h('select', { 'data-fid': 'cf-' + p, 'aria-label': p, onchange: onChange }, ...['true', 'false'].map(x => h('option', { value: x, selected: String(val) === x ? true : null }, x)), String(val) === '' ? h('option', { value: '', selected: true }, '(default)') : '')
        else if (s.type === 'enum') ctrl = h('select', { 'data-fid': 'cf-' + p, 'aria-label': p, onchange: onChange }, ...(s.enum || []).map(x => h('option', { value: x, selected: String(val) === x ? true : null }, x)))
        else ctrl = h('input', { type: s.type === 'int' ? 'number' : 'text', min: s.type === 'int' ? 0 : null, 'data-fid': 'cf-' + p, 'aria-label': p, value: val, placeholder: s.type === 'list' ? 'path;path' : '', autocomplete: 'off', spellcheck: 'false', oninput: onChange })
        return h('div', { class: 'cr cd' + (pend[p] !== undefined ? ' chd' : '') }, h('dt', {}, rl), h('dd', {}, ctrl), h('div', { class: 'hint' }, [s.help || '', src ? `from ${src}` : ''].filter(Boolean).join(' · ')))
      }))))
    }
    const extra = Object.entries(c.preset_values || {}).filter(([k]) => !have.has(k))
    if (extra.length) body.push(h('section', { class: 'cs' }, h('h3', {}, 'Supplied by the preset'), h('dl', { style: 'margin:0' }, ...extra.map(([k, v]) => h('div', { class: 'cr ro' }, h('dt', {}, k), h('dd', {}, v), h('div', { class: 'hint' }, 'a default, not a key in the file'))))))
    body.push(h('div', { id: 'strip' }))
  }
  root.replaceChildren(chooser, ...body)
  renderStrip()
  if (focus) { const el = $(`[data-fid="${CSS.escape(focus)}"]`, root); if (el) { el.focus({ preventScroll: true }); try { if (ss != null) el.setSelectionRange(ss, ss) } catch (e) { /* not text */ } } }
}
function renderStrip() {
  const host = $('#strip'); if (!host) return
  const k = cfgSel, c = CFG[k], pend = PEND[k] || {}, ix = cfgIx()
  const keys = Object.keys(pend)
  const res = CFGRES[k]
  if (!keys.length && !res) { host.replaceChildren(); host.className = ''; return }
  host.className = 'chg'
  const cmd = ix ? `${ix.plugin} config${ix.plugin === 'specs-index' ? ' --root ' + shq(ix.path) : ''} set ${GLOBAL[k] ? '--global ' : ''}${keys.map(p => shq(`${p}=${pend[p]}`)).join(' ')}` : ''
  const apply = async () => {
    const r = await api('/api/config', 'POST', { plugin: ix.plugin, index: ix.id, path: ix.path || '', set: { ...pend }, ...(GLOBAL[k] ? { global: true } : {}) })
    if (r.ok && r.body.ok) { PEND[k] = {}; CFGRES[k] = { text: `Saved. ${(r.body.stdout || '').trim()}`, err: false }; await cfgLoad(k, true) }
    else CFGRES[k] = { text: r.body.stderr || r.body.error || `HTTP ${r.status}`, err: true }
    renderConfig(true)
  }
  host.replaceChildren(
    keys.length ? h('div', {}, h('div', { class: 'lab4', style: 'margin:0 0 4px' }, `${keys.length} pending ${keys.length === 1 ? 'change' : 'changes'}`), h('code', {}, cmd), ix?.plugin === 'code-index' ? h('label', { style: 'display:flex;gap:8px;align-items:center;margin-top:8px' }, h('input', { type: 'checkbox', 'data-fid': 'cfg-global', checked: GLOBAL[k] ? true : null, onchange: e => { GLOBAL[k] = e.target.checked; renderStrip() } }), 'For every repository (--global)') : '') : h('div', {}),
    keys.length ? h('div', {}, h('button', { class: 'pb', 'data-fid': 'cfg-apply', onclick: apply }, 'Apply'), ' ', h('button', { class: 'tb ink', 'data-fid': 'cfg-discard', style: 'margin-left:12px', onclick: () => { PEND[k] = {}; CFGRES[k] = null; renderConfig(true) } }, 'Discard')) : h('div', {}),
    res ? h('div', { class: 'res' + (res.err ? ' err' : ''), role: 'status' }, res.text) : '')
}

// ---- jobs -----------------------------------------------------------------------------------------------------------
let viewJob = '', jobsSig = ''
const LOGV2 = logView('l2-')
const STATE_FILL = { ok: 'var(--teal)', failed: 'var(--red)', stopped: 'var(--mut)', running: 'var(--teal2)' }
function renderJobs(force) {
  if (sub !== 'jobs' || area !== 'control') return
  const root = $('#p-jobs')
  const sig = JSON.stringify([JOBS.map(j => [j.id, j.state, j.finished]), viewJob, innerWidth, JOBS.some(j => j.state === 'running') ? Math.floor(Date.now() / 1000) : 0])
  if (!force && sig === jobsSig) return
  jobsSig = sig
  const focus = document.activeElement?.dataset?.fid
  if (!JOBS.length) { root.replaceChildren(h('p', { class: 'mut', style: 'padding-top:16px' }, 'No job has run in this server session yet. Start one from the Indexes view or the command bar.')); return }
  if (!viewJob || !JOBS.some(j => j.id === viewJob)) viewJob = JOBS[JOBS.length - 1].id
  const lanes = [...new Set(JOBS.map(j => `${j.plugin}|${j.path || j.index}`))].sort()
  const laneName = l => { const j = JOBS.find(x => `${x.plugin}|${x.path || x.index}` === l); return j.index }
  const host = h('div', { class: 'tl' })
  const W = Math.max(300, Math.min(1320, (ctl.clientWidth || innerWidth) - 40)), ml = W < 560 ? 90 : 150, mr = 12, lh = 30, H = lanes.length * lh + 30
  const now = Date.now(), t0 = Math.min(...JOBS.map(j => Date.parse(j.started))), span = Math.max(now - t0, 30e3)
  const x = d3.scaleTime().domain([new Date(t0 - span * 0.02), new Date(t0 + span * 1.02)]).range([ml, W - mr])
  const svg = d3.create('svg').attr('viewBox', `0 0 ${W} ${H}`).attr('role', 'group').attr('aria-label', 'Jobs of this server session on a shared time axis, one lane per index')
  lanes.forEach((l, i) => {
    svg.append('line').attr('x1', ml).attr('x2', W - mr).attr('y1', i * lh + lh - 2).attr('y2', i * lh + lh - 2).attr('stroke', 'var(--rule)')
    svg.append('text').attr('x', 0).attr('y', i * lh + 16).text((laneName(l).length > (ml / 7) ? laneName(l).slice(0, Math.floor(ml / 7) - 1) + '…' : laneName(l))).append('title').text(l)
  })
  svg.append('g').attr('transform', `translate(0,${lanes.length * lh + 2})`).call(d3.axisBottom(x).ticks(Math.max(2, Math.floor((W - ml - mr) / 130))).tickFormat(d3.timeFormat('%H:%M:%S')).tickSizeOuter(0)).call(g => { g.select('.domain').attr('stroke', 'var(--rule2)'); g.selectAll('line').attr('stroke', 'var(--rule2)') })
  JOBS.forEach(j => {
    const i = lanes.indexOf(`${j.plugin}|${j.path || j.index}`), a = x(Date.parse(j.started)), b = x(j.finished ? Date.parse(j.finished) : now)
    const g = svg.append('rect').attr('class', 'bar').attr('x', a).attr('y', i * lh + 6).attr('width', Math.max(4, b - a)).attr('height', 14).attr('fill', STATE_FILL[j.state] || 'var(--mut)').attr('stroke', j.state === 'running' ? 'var(--teal)' : 'none')
      .attr('tabindex', 0).attr('role', 'button').attr('data-fid', 'bar-' + j.id).attr('aria-label', `${j.id} ${j.action} on ${j.index}, ${j.state}${j.id === viewJob ? ', open' : ''}`)
      .on('click', () => { viewJob = j.id; renderJobs(true) }).on('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); viewJob = j.id; renderJobs(true) } })
    g.append('title').text(`${j.id} · ${j.argv} · ${j.state} · ${dur((j.finished ? Date.parse(j.finished) : now) - Date.parse(j.started))}`)
    if (j.id === viewJob) svg.append('rect').attr('x', a - 2).attr('y', i * lh + 4).attr('width', Math.max(4, b - a) + 4).attr('height', 18).attr('fill', 'none').attr('stroke', 'var(--ink)').attr('pointer-events', 'none')
  })
  host.append(svg.node())
  host.append(h('div', { class: 'legend lg' }, ...[['ok', 'ok'], ['failed', 'failed'], ['stopped', 'stopped'], ['running', 'running']].map(([s, l]) => h('span', { style: 'margin-right:16px' }, h('i', { style: `background:${STATE_FILL[s]};${s === 'running' ? 'border:1px solid var(--teal);box-sizing:border-box' : ''}` }), l))))
  const rows = JOBS.slice().reverse()
  const table = h('div', { class: 'scroll' }, h('table', { class: 'jt' },
    h('thead', {}, h('tr', {}, ...['Job', 'Index', 'Action', 'Started', 'Took', 'State', 'Exit'].map((t, i) => h('th', { class: i < 4 ? 'l' : '' }, t)))),
    h('tbody', {}, ...rows.map(j => h('tr', { tabindex: 0, 'data-fid': 'jr-' + j.id, 'aria-selected': String(j.id === viewJob), onclick: () => { viewJob = j.id; renderJobs(true) }, onkeydown: e => { if (e.key === 'Enter') { viewJob = j.id; renderJobs(true) } } },
      h('td', { class: 'l mono' }, j.id), h('td', { class: 'l' }, `${j.plugin.replace('-index', '')} · ${j.index}`), h('td', { class: 'l' }, j.action), h('td', { class: 'l num' }, hms(j.started)),
      h('td', { class: 'num' }, dur((j.finished ? Date.parse(j.finished) : now) - Date.parse(j.started))), h('td', { class: j.state === 'failed' ? 'red' : j.state === 'ok' ? 'teal' : '' }, j.state), h('td', { class: 'num mut' }, j.exit == null ? '–' : j.signal ? j.signal : String(j.exit)))))))
  const vj = JOBS.find(j => j.id === viewJob)
  LOGV2.options(rows, viewJob); LOGV2.set(viewJob)
  root.replaceChildren(h('div', { style: 'padding-top:14px' }, h('div', { class: 'lab4', style: 'margin-top:8px' }, 'Timeline'), host, h('div', { class: 'lab4' }, 'Jobs'), table, h('div', { class: 'lab4' }, vj ? `Log of ${vj.id}` : 'Log'), vj ? h('div', { class: 'mono sm mut', style: 'overflow-wrap:anywhere;margin-bottom:4px' }, vj.argv) : '', LOGV2.el))
  if (focus) $(`[data-fid="${CSS.escape(focus)}"]`, root)?.focus({ preventScroll: true })
}

// ---- rendering and polling --------------------------------------------------------------------------------------------
function renderAll(force) {
  if (area !== 'control') return
  if (sub === 'switch') renderSwitch(force)
  else if (sub === 'config') renderConfig(force)
  else renderJobs(force)
}
let timer = 0, ticking = false
async function tick(now) {
  clearTimeout(timer)
  if (ticking) return
  ticking = true
  try {
    if (area === 'control' && !document.hidden) {
      const wait = anyRunning() ? 5000 : LIVE.interval * 1000
      await loadJobs()
      if (!DATA || now === true && !loadedOnce || Date.now() - lastDataAt > wait || (dataAgain && Date.now() > dataAgain)) { if (dataAgain && Date.now() > dataAgain) dataAgain = 0; await loadData(); loadedOnce = true; if (msg.err && Date.now() - msg.at > 8000) say('') }
      renderAll(false)
      if (sub === 'switch') { for (const l of LOGS.values()) l.pull() } else if (sub === 'jobs') LOGV2.pull()
    }
  } finally { ticking = false; timer = setTimeout(tick, area === 'control' && anyRunning() ? 1000 : area === 'control' ? Math.min(LIVE.interval * 1000, 5000) : LIVE.interval * 1000) }
}
setInterval(() => { if (area !== 'control') return; for (const el of $$('[data-elapsed]')) el.textContent = clock(Date.now() - Date.parse(el.dataset.elapsed)) }, 1000)
document.addEventListener('visibilitychange', () => { if (!document.hidden) tick(true) })
addEventListener('resize', () => { fitHeader(); if (area === 'control' && sub === 'jobs') renderJobs(true) })

// ---- theme, keys, command bar -----------------------------------------------------------------------------------------
const savedTheme = store.get('ixs-theme'); if (savedTheme === 'light' || savedTheme === 'dark') document.documentElement.dataset.theme = savedTheme
function toggleTheme() { const dark = (document.documentElement.dataset.theme || (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light')) === 'dark'; const n = dark ? 'light' : 'dark'; document.documentElement.dataset.theme = n; store.set('ixs-theme', n); say(`Theme: ${n}.`) }

let pal = null
async function openPalette() {
  if (pal) return
  if (!CAT || !DATA) { await loadData() }
  const back = document.activeElement
  const items = []
  const go = (label, group, fn) => items.push({ label, group, fn })
  go('Go to Observe', 'go', () => setArea('observe')); go('Go to Control', 'go', () => setArea('control')); go('Go to Search', 'go', () => setArea('search'))
  for (const b of $$('#tabs button')) if (!b.hidden) { const l = [...b.childNodes].filter(n => n.nodeType === 3).map(n => n.textContent).join('').trim(); go(`Observe · ${l}`, 'go', () => { setArea('observe'); location.hash = '#' + b.dataset.v }) }
  for (const [id, l] of SUBS) go(`Control · ${l}`, 'go', () => setSub(id))
  for (const c of CAT?.indexes || []) { const ix = IXS().find(i => keyOf(i) === c.key); if (!ix) continue; for (const a of c.actions) go(`${a.panel ? 'Open' : 'Run'} ${a.label.toLowerCase()} · ${c.index}`, c.plugin, async () => {
    setArea('control', 'switch'); sel = c.key; store.set('ixs-sel', c.key)
    if (!a.panel) await runAction(ix, a.id, { args: {} })
    else if (!(PANEL?.k === c.key && PANEL.id === a.id)) openPanel(ix, a)
  }) }
  go('Run all: update every index', 'run', () => { setArea('control', 'switch'); runAll() })
  for (const f of SHELL.palette) { try { for (const it of f() || []) items.push(it) } catch (e) { /* a view must not break the bar */ } }
  for (const j of JOBS.filter(x => x.state === 'running')) go(`Stop ${j.action} · ${j.index} (${j.id})`, 'stop', () => stopJob(j.id))
  go('Toggle theme', 'view', toggleTheme)
  const input = h('input', { type: 'text', role: 'combobox', 'aria-expanded': 'true', 'aria-controls': 'pal-l', 'aria-label': 'Command bar', placeholder: 'Go to, run, stop…', autocomplete: 'off', spellcheck: 'false' })
  const list = h('ul', { id: 'pal-l', role: 'listbox' })
  const box = h('div', { class: 'pal fade', role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Command bar' }, input, list, h('div', { class: 'foot' }, 'Enter runs, Esc closes, Up and Down choose'))
  const back2 = h('div', { class: 'pal-b', onclick: close })
  let shown = [], at = 0
  const score = (q, s) => { q = q.toLowerCase(); s = s.toLowerCase(); let i = 0, sc = 0, last = -2; for (let j = 0; j < s.length && i < q.length; j++) if (s[j] === q[i]) { sc += (j === last + 1 ? 3 : 1) + (j === 0 || /[\s·]/.test(s[j - 1]) ? 4 : 0); last = j; i++ } return i === q.length ? sc - s.length * 0.01 : -1 }
  const draw = () => {
    const q = input.value.trim()
    const extra = q ? SHELL.paletteQuery.flatMap(f => { try { return f(q) || [] } catch (e) { return [] } }) : []
    shown = [...(q[0] === '?' ? extra : []), ...(q ? items.map(it => ({ it, s: score(q, it.label + ' ' + it.group) })).filter(x => x.s >= 0).sort((a, b) => b.s - a.s).map(x => x.it) : items), ...(q[0] === '?' ? [] : extra)].slice(0, 60)
    at = Math.min(at, Math.max(0, shown.length - 1))
    list.replaceChildren(...(shown.length ? shown.map((it, i) => h('li', { id: 'pal-' + i, role: 'option', 'aria-selected': String(i === at), onclick: () => choose(i), onmousemove: () => { if (at !== i) { at = i; mark() } } }, h('span', {}, it.label), h('span', {}, it.group))) : [h('li', { class: 'none', role: 'presentation' }, 'Nothing matches.')]))
    input.setAttribute('aria-activedescendant', shown.length ? 'pal-' + at : '')
  }
  const mark = () => { $$('li', list).forEach((li, i) => li.setAttribute('aria-selected', String(i === at))); input.setAttribute('aria-activedescendant', 'pal-' + at); $('#pal-' + at)?.scrollIntoView({ block: 'nearest' }) }
  function choose(i) { const it = shown[i]; if (!it) return; close(true); Promise.resolve(it.fn()) }
  function close(keepFocus) { box.remove(); back2.remove(); pal = null; if (keepFocus !== true) back?.focus?.() }
  input.addEventListener('input', () => { at = 0; draw() })
  input.addEventListener('keydown', e => {
    if (e.key === 'Escape') { e.preventDefault(); close() }
    else if (e.key === 'ArrowDown') { e.preventDefault(); at = Math.min(shown.length - 1, at + 1); mark() }
    else if (e.key === 'ArrowUp') { e.preventDefault(); at = Math.max(0, at - 1); mark() }
    else if (e.key === 'Enter') { e.preventDefault(); choose(at) }
    else if (e.key === 'Tab') e.preventDefault()
  })
  document.body.append(back2, box)
  pal = { close }
  draw(); input.focus()
}

// The Search area (assets/search.js and its views) is not part of this page: the first time the area opens, its scripts are fetched from
// /api/lab.js and run in order (each as its own script, so a vendored library cannot trip over the names of the host). Nothing of it
// runs, is parsed or is styled before that, so Observe and Control cost what they cost without the lab.
let labP = null
function ensureLab() {
  if (window.IXLab) return Promise.resolve()
  return (labP ||= (async () => {
    const r = await api('/api/lab.js')
    if (!r.ok || !Array.isArray(r.body.files)) throw new Error(r.body.error || `HTTP ${r.status}`)
    for (const f of r.body.files) { const s = document.createElement('script'); s.textContent = f.text; document.head.append(s); s.remove() }
  })().catch(e => { labP = null; throw e }))
}
const labFailed = e => srchWrap.replaceChildren(h('p', { class: 'stat err', role: 'alert' }, `The search lab could not be loaded (${e.message || e}). Reload the page; if it stays like this, the dashboard server log has the reason.`))
// The Search area mounts into srch-wrap and talks to this script through SHELL.
const SHELL = window.IXShell = {
  token: TOKEN, h, $, $$, fmt, short, store, api, say, keyOf, srchWrap, interval: LIVE.interval,
  area: () => area, setArea, toggleTheme, openPalette: () => openPalette(),
  data: () => DATA, cat: () => CAT, indexes: () => IXS(), loadData,
  palette: [],       // functions returning [{label, group, fn}] for the command bar
  paletteQuery: [],  // functions (typed text) returning command bar items that depend on what was typed
  onArea: null, onData: null, onDigit: null,
}
let gAt = 0
addEventListener('keydown', e => {
  if ((e.metaKey || e.ctrlKey) && !e.altKey && e.key.toLowerCase() === 'k') { e.preventDefault(); e.stopImmediatePropagation(); if (pal) pal.close(); else openPalette(); return }
  const typing = e.target.closest?.('input,textarea,select,[contenteditable]')
  if (pal || typing || e.metaKey || e.ctrlKey || e.altKey) return
  if (gAt && Date.now() - gAt < 1200) {
    const t = { o: 'observe', c: 'control', s: 'search' }[e.key.toLowerCase()]
    gAt = 0
    if (t) { e.preventDefault(); e.stopImmediatePropagation(); setArea(t); return }
  }
  if (e.key === 'g') { gAt = Date.now(); return }
  if (area !== 'observe' && /^[1-9]$/.test(e.key)) {
    e.stopImmediatePropagation()
    if (area === 'control' && SUBS[+e.key - 1]) setSub(SUBS[+e.key - 1][0])
    else if (area === 'search') SHELL.onDigit?.(+e.key)
  }
}, true)
addEventListener('hashchange', () => { const [a, s] = parseHash(); if (a !== area || (a === 'control' && s !== sub)) setArea(a, s, true) })

// ---- start ----------------------------------------------------------------------------------------------------------
{
  let [a, s] = parseHash()
  if (a === 'observe' && !location.hash) { const saved = store.get('ixs-area'); if (saved === 'control' || saved === 'search') a = saved }
  const start = () => {
    fitHeader()
    setArea(a, s, a === 'observe')
    timer = setTimeout(tick, LIVE.interval * 1000)
  }
  // the search scripts are separate <script> elements after this one: start when the whole page is parsed
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start); else start()
}
}
