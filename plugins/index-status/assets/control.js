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
.areas button,.sub button{background:none;border:0;border-bottom:2px solid transparent;cursor:pointer;color:var(--mut);white-space:nowrap}
.areas button{padding:8px 2px 7px;min-height:42px;font:600 15px/1.2 Inter,system-ui,sans-serif;letter-spacing:.01em}
.sub{display:flex;gap:2px;margin:0 0 4px;overflow-x:auto;scrollbar-width:none;border-bottom:1px solid var(--rule)}
.sub button{padding:10px 12px 9px;min-height:44px;font-weight:500}
.areas button[aria-selected=true],.sub button[aria-selected=true]{color:var(--ink);border-bottom-color:var(--teal)}
.areas kbd,.sub kbd,.pal kbd{font:11px "JetBrains Mono",ui-monospace,monospace;color:var(--mut);margin-left:7px;font-weight:400}
.cmdhint{margin-left:auto;font-size:12.5px;color:var(--mut);align-self:center}
.cmdhint button{background:none;border:0;color:var(--mut);cursor:pointer;font:inherit;padding:6px 0;min-height:32px}
#ctl,#srch{padding-block:8px 70px}
.fade{animation:ixfade .15s ease-out}
@keyframes ixfade{from{opacity:0;transform:translateY(3px)}to{opacity:1;transform:none}}
.stat{min-height:26px;padding:6px 0 2px;font-size:13.5px;color:var(--mut)}
.stat.err{color:var(--red)}
.cgrid{display:grid;grid-template-columns:minmax(0,1fr) 360px;gap:0 44px;align-items:start}
.insp{border-left:1px solid var(--rule);padding:4px 0 24px 28px;position:sticky;top:var(--hh,120px);max-height:calc(100vh - var(--hh,120px) - 12px);overflow:auto}
.insp h3{font-size:20px;margin-bottom:2px}
.insp h4,.lab4{font:600 11.5px/1.2 Inter,system-ui,sans-serif;letter-spacing:.07em;text-transform:uppercase;color:var(--mut);margin:22px 0 8px}
.insp ul{list-style:none;margin:0;padding:0}
.insp li{padding:8px 0;border-bottom:1px solid var(--rule);font-size:13.5px;line-height:1.4}
.cp{display:flex;gap:10px;align-items:flex-start;justify-content:space-between;margin-top:4px}
.cp code{overflow-wrap:anywhere;font-size:12px}
.grp{display:flex;align-items:baseline;gap:12px;flex-wrap:wrap;border-top:2px solid var(--ink);padding-top:10px;margin-top:26px}
.grp:first-child{margin-top:12px}
.grp h2{font-size:21px}
.lr{border-bottom:1px solid var(--rule);padding:13px 0 9px 12px;border-left:2px solid transparent;cursor:default}
.lr.sel{border-left-color:var(--teal)}
.lm{display:grid;grid-template-columns:14px minmax(140px,.9fr) minmax(260px,2fr) 118px minmax(160px,1.1fr);gap:0 16px;align-items:start}
.stm{display:block;width:13px;height:13px;border-radius:50%;margin-top:5px;border:2px solid var(--mut);box-sizing:border-box}
.stm.ok{background:var(--teal);border-color:var(--teal)}.stm.fail{background:var(--red);border-color:var(--red)}.stm.warn{border-color:var(--ink)}
.pick{background:none;border:0;padding:2px 0;font:600 15px/1.3 Inter,system-ui,sans-serif;color:var(--ink);cursor:pointer;text-align:left;min-height:28px}
.sw{font:11.5px "JetBrains Mono",ui-monospace,monospace;color:var(--mut);margin-left:8px}
.sw.fail{color:var(--red)}
.path{display:block;font:12px/1.4 "JetBrains Mono",ui-monospace,monospace;color:var(--mut);overflow-wrap:anywhere}
.sgs{display:grid;grid-template-columns:repeat(auto-fill,minmax(82px,1fr));gap:8px 14px}
.sg .sl{font-size:11.5px;color:var(--mut);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.cb{height:4px;background:var(--rule);display:flex;margin:4px 0 3px}
.cb i{display:block;height:100%}.cb .d{background:var(--teal)}.cb .f{background:var(--red)}.cb .p{background:var(--rule2)}
.sg .sn{font:11.5px "JetBrains Mono",ui-monospace,monospace;color:var(--ink);white-space:nowrap}
.last{font-size:13px;line-height:1.4}
.last .o{font-weight:600}.last .o.fail{color:var(--red)}.last .o.ok{color:var(--teal)}
.lv{font-size:13px;line-height:1.4;min-width:0}
.lv b{font-weight:600}
.ll{display:block;font:11.5px/1.4 "JetBrains Mono",ui-monospace,monospace;color:var(--mut);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;margin-top:2px}
.acts{margin:7px 0 0 30px;display:flex;flex-wrap:wrap;gap:0}
.tb{background:none;border:0;border-bottom:1px solid var(--rule2);color:var(--teal);padding:2px 1px;margin:0 18px 4px 0;font-size:13.5px;line-height:1.4;min-height:28px;cursor:pointer}
.tb:hover{border-bottom-color:var(--teal)}
.tb[aria-disabled=true]{color:var(--mut);cursor:not-allowed;border-bottom-color:transparent}
.tb.ink{color:var(--ink)}
.tb[aria-expanded=true]{border-bottom-color:var(--teal);border-bottom-width:2px}
.opts{margin:6px 0 4px 30px;padding:10px 0 6px;border-top:1px solid var(--rule);display:flex;flex-wrap:wrap;gap:12px 22px;align-items:flex-end}
.opts label{display:flex;flex-direction:column;gap:3px;font-size:12.5px;color:var(--mut)}
.opts label.chk{flex-direction:row;align-items:center;gap:8px;color:var(--ink);font-size:13.5px;min-height:32px}
.in,.opts input[type=text],.opts input[type=number],.opts select,.cd input,.cd select,.csel select{background:transparent;color:var(--ink);border:0;border-bottom:1px solid var(--rule2);font:13px "JetBrains Mono",ui-monospace,monospace;padding:5px 2px;min-height:32px;border-radius:0}
.opts input[type=checkbox]{accent-color:var(--teal);width:16px;height:16px}
.pb{background:var(--teal);color:var(--bg);border:0;padding:8px 16px;min-height:38px;cursor:pointer;font-weight:600;font-size:13.5px}
.pb[aria-disabled=true]{opacity:.5;cursor:not-allowed}
.log{font:12px/1.5 "JetBrains Mono",ui-monospace,monospace;color:var(--ink);border-top:1px solid var(--rule2);border-bottom:1px solid var(--rule2);height:250px;overflow:auto;white-space:pre-wrap;overflow-wrap:anywhere;padding:8px 2px;margin:6px 0}
.log:empty::before{content:attr(data-empty);color:var(--mut)}
.lhead{display:flex;justify-content:space-between;align-items:baseline;gap:10px;flex-wrap:wrap;font-size:12.5px;color:var(--mut)}
.lhead select{max-width:100%;background:transparent;color:var(--ink);border:0;border-bottom:1px solid var(--rule2);font:12px "JetBrains Mono",ui-monospace,monospace;min-height:30px}
.sev{font:600 11px "JetBrains Mono",ui-monospace,monospace;color:var(--mut);margin-right:6px}.sev.high{color:var(--red)}
.csel{display:flex;gap:12px;align-items:baseline;flex-wrap:wrap;margin:14px 0 4px;font-size:13.5px}
.csel .path{display:inline}
.cs h3{font-size:19px;margin:26px 0 4px;border-top:2px solid var(--ink);padding-top:10px}
.cr{display:grid;grid-template-columns:minmax(140px,230px) minmax(0,1fr) minmax(0,250px);gap:0 18px;padding:6px 0 6px 10px;border-bottom:1px solid var(--rule);align-items:center;border-left:2px solid transparent}
.cr.chd{border-left-color:var(--teal)}
.cr dt{font:13px "JetBrains Mono",ui-monospace,monospace;color:var(--ink);margin:0;overflow-wrap:anywhere}
.cr dd{margin:0;font:13px "JetBrains Mono",ui-monospace,monospace;overflow-wrap:anywhere;min-width:0}
.cr.ro dt,.cr.ro dd{color:var(--mut)}
.cr .hint{font-size:12px;color:var(--mut);line-height:1.35}
.cd input,.cd select{width:100%}
.chg{position:sticky;bottom:0;background:var(--bg);border-top:2px solid var(--ink);padding:12px 0 14px;margin-top:22px;display:grid;grid-template-columns:minmax(0,1fr) auto;gap:8px 18px;align-items:center}
.chg code{font-size:12.5px;overflow-wrap:anywhere}
.chg .res{grid-column:1/-1;font:12.5px/1.5 "JetBrains Mono",ui-monospace,monospace;white-space:pre-wrap;color:var(--mut)}
.chg .res.err{color:var(--red)}
.tl svg{display:block;width:100%;overflow:visible}
.tl .bar{cursor:pointer}.tl .bar:focus-visible{outline:2px solid var(--teal);outline-offset:2px}
.tl .legend{margin:8px 0 0}
.lg i{display:inline-block;width:14px;height:8px;margin-right:6px;vertical-align:0}
.jt tbody tr{cursor:pointer}
.jt td.l,.jt th.l{text-align:left}
.jt tr[aria-selected=true] td{background:var(--teal2)}
.pal-b{position:fixed;inset:0;background:color-mix(in oklab,var(--bg) 72%,transparent);z-index:30}
.pal{position:fixed;left:50%;top:12vh;transform:translateX(-50%);width:min(640px,94vw);background:var(--bg);border:1px solid var(--rule2);border-top:2px solid var(--ink);z-index:31}
.pal input{width:100%;border:0;border-bottom:1px solid var(--rule);background:transparent;color:var(--ink);font:16px Inter,system-ui,sans-serif;padding:14px 16px;outline:none}
.pal input:focus-visible{outline:2px solid var(--teal);outline-offset:-2px}
.pal ul{list-style:none;margin:0;padding:0;max-height:50vh;overflow:auto}
.pal li{display:flex;justify-content:space-between;gap:14px;padding:10px 16px;cursor:pointer;font-size:14px}
.pal li span:last-child{color:var(--mut);font-size:12.5px;white-space:nowrap}
.pal li[aria-selected=true]{background:var(--teal2)}
.pal .none{padding:12px 16px;color:var(--mut);font-size:14px}
.pal .foot{padding:8px 16px;border-top:1px solid var(--rule);font-size:12px;color:var(--mut)}
@media(max-width:1000px){.cgrid{grid-template-columns:minmax(0,1fr)}.insp{position:static;max-height:none;border-left:0;border-top:2px solid var(--ink);padding:10px 0 0;margin-top:26px}.tb{min-height:40px}.cmdhint{display:none}}
@media(min-width:641px) and (max-width:1000px){.lm{grid-template-columns:14px minmax(0,1fr) 120px minmax(0,1fr)}.lm>:nth-child(2){grid-area:1/2}.lm>:nth-child(4){grid-area:1/3}.lm>:nth-child(5){grid-area:1/4}.lm>:nth-child(3){grid-area:2/2/3/-1;margin-top:8px}}
@media(max-width:640px){.lm{grid-template-columns:14px minmax(0,1fr);gap:8px 12px}.lm>.sgs,.lm>.last,.lm>.lv{grid-column:2}.acts,.opts{margin-left:26px}.cr{grid-template-columns:minmax(0,1fr);gap:3px 0}.lr{padding-left:8px}.areas{gap:20px}.areas kbd,.sub kbd{display:none}.chg{grid-template-columns:minmax(0,1fr)}}
`))

// ---- state ----------------------------------------------------------------------------------------------------------
let area = 'observe', sub = 'switch'
let DATA = null, CAT = null, JOBS = []
let sel = store.get('ixs-sel') || ''
let openOpt = ''            // "<key>|<action>" whose options are open
const OPT = {}              // option values typed so far, by "<key>|<action>"
let msg = { text: '', err: false, at: 0 }
let lastDataAt = 0, dataAgain = 0, loadedOnce = false
const CFG = {}              // config responses by index key
const PEND = {}             // pending config edits by index key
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
  if (JOBS.some(j => before.has(j.id) && j.state !== 'running')) { dataAgain = Date.now() + 4000; lastDataAt = 0 } // a job ended: read the indexes now and once more shortly after
}
const anyRunning = () => JOBS.some(j => j.state === 'running') || (DATA?.busy || []).length > 0

// ---- areas ----------------------------------------------------------------------------------------------------------
const header = $('header .wrap'), tabs = $('#tabs'), obsMain = $('main'), foot = $('footer')
const AREAS = [['observe', 'Observe', 'g o'], ['control', 'Control', 'g c'], ['search', 'Search', 'g s']]
const areaBtns = AREAS.map(([id, label, k]) => h('button', { role: 'tab', id: 'a-' + id, 'data-a': id, onclick: () => setArea(id) }, label, h('kbd', {}, k)))
const areasBar = h('div', { class: 'areas', role: 'tablist', 'aria-label': 'Areas' }, ...areaBtns, h('span', { class: 'cmdhint' }, h('button', { onclick: () => openPalette(), 'aria-label': 'Open the command bar' }, 'Command bar ', h('kbd', {}, /Mac|iP/.test(navigator.platform) ? '⌘K' : 'Ctrl K'))))
header.insertBefore(areasBar, tabs)

const SUBS = [['switch', 'Switchboard'], ['config', 'Config'], ['jobs', 'Jobs']]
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

// ---- switchboard ----------------------------------------------------------------------------------------------------
function stageCell(s) {
  const t = s.total || 0
  const w = v => (t ? Math.min(100, (v / t) * 100) : 0) + '%'
  return h('div', { class: 'sg', title: `${s.label}: ${fmt(s.done)} of ${fmt(s.total)} ${s.unit || ''}${s.pending ? `, ${fmt(s.pending)} waiting` : ''}${s.failed ? `, ${fmt(s.failed)} failed` : ''}` },
    h('div', { class: 'sl' }, s.label),
    h('div', { class: 'cb', role: 'img', 'aria-label': `${s.label}: ${fmt(s.done)} of ${fmt(s.total)}` }, h('i', { class: 'd', style: 'width:' + w(s.done) }), h('i', { class: 'f', style: 'width:' + w(s.failed) }), h('i', { class: 'p', style: 'width:' + w(s.pending) })),
    h('div', { class: 'sn' }, `${short(s.done)} / ${short(t)}`, s.failed ? h('span', { class: 'red' }, ` · ${short(s.failed)} failed`) : ''))
}
function lastRun(ix) {
  const lr = ix.last_run
  const when = lr?.finished || ix.last_index || ''
  if (!when) return h('div', { class: 'last mut' }, 'no run recorded')
  const oc = lr?.outcome || ''
  return h('div', { class: 'last' }, h('div', {}, rel(when)), h('div', {}, oc ? h('span', { class: 'o ' + (oc === 'ok' ? 'ok' : /fail|error/i.test(oc) ? 'fail' : '') }, oc) : '', lr?.millis ? h('span', { class: 'mut' }, `${oc ? ' · ' : ''}${dur(lr.millis)}`) : ''))
}
function liveCell(ix) {
  const j = runningOurs(ix)
  if (j) return h('div', { class: 'lv' }, h('div', {}, h('b', {}, j.action), ' ', h('span', { class: 'num mono', 'data-elapsed': j.started }, clock(Date.now() - Date.parse(j.started))), ' ', h('button', { class: 'tb ink', 'data-fid': 'stop-' + j.id, onclick: () => stopJob(j.id), style: 'margin:0 0 0 8px' }, 'Stop')), h('span', { class: 'll', 'data-lastof': j.id }, j.last || 'no output yet'))
  const ext = busyElsewhere(ix)
  if (ext.length) return h('div', { class: 'lv' }, h('div', {}, h('b', {}, ext.map(e => e.job || 'run').join(', ')), h('span', { class: 'mut' }, ` running${ext[0].since ? ' for ' + rel(ext[0].since).replace(' ago', '') : ''}`)), h('span', { class: 'll' }, 'started elsewhere'))
  const last = jobsFor(ix).find(x => x.state !== 'running')
  if (last) return h('div', { class: 'lv' }, h('div', { class: 'mut' }, `${last.action} ${last.state}`, last.finished ? ` · ${dur(Date.parse(last.finished) - Date.parse(last.started))} · ${rel(last.finished)}` : ''), h('span', { class: 'll', title: last.last }, last.last))
  return h('div', { class: 'lv mut' }, '–')
}
function optionsFor(ix, c, a) {
  const k = keyOf(ix) + '|' + a.id
  const v = OPT[k] || (OPT[k] = {})
  const fields = a.args.map(g => {
    const fid = `opt-${k}-${g.name}`
    if (g.type === 'bool') return h('label', { class: 'chk' }, h('input', { type: 'checkbox', 'data-fid': fid, checked: v[g.name] ? true : null, onchange: e => { v[g.name] = e.target.checked } }), g.label)
    if (g.type === 'enum') return h('label', {}, g.label, h('select', { 'data-fid': fid, onchange: e => { v[g.name] = e.target.value } }, ...g.values.map(x => h('option', { value: x, selected: (v[g.name] || g.values[0]) === x ? true : null }, x))))
    if (g.type === 'int') return h('label', {}, g.label, h('input', { type: 'number', min: g.min, max: g.max, step: 1, inputmode: 'numeric', placeholder: 'all', value: v[g.name] ?? '', 'data-fid': fid, oninput: e => { v[g.name] = e.target.value } }))
    return h('label', {}, g.label, h('input', { type: 'text', placeholder: g.name === 'path' ? 'docs/' : '', value: v[g.name] ?? '', 'data-fid': fid, autocomplete: 'off', spellcheck: 'false', oninput: e => { v[g.name] = e.target.value } }))
  })
  const backlog = ix.plugin === 'session-index' && a.id === 'summarize' ? ((ix.stages || []).find(s => s.id === 'embedded')?.pending || 0) : 0
  const blocked = () => backlog > 0 && !v.ignore_backlog
  const run = () => {
    if (blocked()) { say(`Summarize is blocked while ${fmt(backlog)} chunks wait to be embedded. Run embed first, or tick the override.`, true); return }
    const args = {}
    for (const g of a.args) {
      const x = v[g.name]
      if (x === undefined || x === '' || x === false) continue
      if (g.type === 'int') { const n = Number(x); if (!Number.isInteger(n)) { say(`${g.label}: enter a whole number`, true); return } args[g.name] = n }
      else if (g.type === 'enum') { if (x !== g.values[0]) args[g.name] = x }
      else args[g.name] = x
    }
    runAction(ix, a.id, args)
  }
  const gate = h('button', { class: 'pb', 'data-fid': 'optrun-' + k, 'aria-disabled': blocked() ? 'true' : null, onclick: run }, `Run ${a.label.toLowerCase()}`)
  const ovr = fields.find(f => f.querySelector?.('[data-fid$="-ignore_backlog"]'))
  if (ovr) ovr.querySelector('input').addEventListener('change', () => gate.setAttribute('aria-disabled', blocked() ? 'true' : 'false'))
  return h('div', { class: 'opts fade', role: 'group', 'aria-label': `${a.label} options` }, backlog > 0 ? h('p', { class: 'sm', style: 'flex-basis:100%;margin:0' }, `${fmt(backlog)} chunks still wait to be embedded. Embedding comes first: run Embed, or tick the override to summarize anyway.`) : '', ...fields, gate, h('button', { class: 'tb ink', 'data-fid': 'optx-' + k, onclick: () => { openOpt = ''; renderAll(true) } }, 'Cancel'))
}
function row(ix) {
  const k = keyOf(ix), c = catFor(ix), busy = !!runningOurs(ix)
  const mark = ix.state || 'empty'
  const actions = (c?.actions || []).map(a => {
    const needs = a.args.length > 0
    const dis = busy
    return h('button', { class: 'tb', 'data-fid': `act-${k}-${a.id}`, 'aria-disabled': dis ? 'true' : null, 'aria-expanded': needs ? String(openOpt === k + '|' + a.id) : null, title: dis ? 'A job is running on this index' : a.help, onclick: () => {
      if (dis) return
      sel = k; store.set('ixs-sel', k)
      if (needs) { openOpt = openOpt === k + '|' + a.id ? '' : k + '|' + a.id; renderAll(true); if (openOpt) $(`[data-fid="opt-${k}-${a.args[0].name}"]`)?.focus() } else { openOpt = ''; runAction(ix, a.id, {}) }
    } }, a.label + (needs ? '…' : ''))
  })
  const open = openOpt.startsWith(k + '|') ? c?.actions.find(a => k + '|' + a.id === openOpt) : null
  return h('div', { class: 'lr' + (sel === k ? ' sel' : ''), 'data-key': k, onclick: e => { if (e.target.closest('button,input,select,label')) return; select(k) } },
    h('div', { class: 'lm' },
      h('span', { class: 'stm ' + mark, title: mark }),
      h('div', {}, h('button', { class: 'pick', 'data-fid': 'pick-' + k, 'aria-current': sel === k ? 'true' : null, onclick: () => select(k), onkeydown: e => rowKeys(e, k) }, ix.id), mark !== 'ok' ? h('span', { class: 'sw ' + (mark === 'fail' ? 'fail' : '') }, mark) : '', h('span', { class: 'path' }, ix.path || '')),
      h('div', { class: 'sgs' }, ...(ix.stages || []).map(stageCell)),
      lastRun(ix), liveCell(ix)),
    c && c.available ? h('div', { class: 'acts' }, ...actions) : h('div', { class: 'acts mut sm' }, 'Not available: the plugin did not answer.'),
    open ? optionsFor(ix, c, open) : '')
}
function rowKeys(e, k) {
  if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return
  const ks = IXS().map(keyOf), i = ks.indexOf(k), n = ks[i + (e.key === 'ArrowDown' ? 1 : -1)]
  if (!n) return
  e.preventDefault(); select(n); $(`[data-fid="pick-${n}"]`)?.focus()
}
function select(k) { if (sel === k) return; sel = k; store.set('ixs-sel', k); renderAll(true); LOGV.auto() }

const logView = pfx => {
  const pre = h('pre', { class: 'log', tabindex: '0', 'aria-label': 'Job log', 'data-empty': 'No output yet.', 'data-fid': pfx + 'pre' })
  const state = { id: '', off: 0, follow: true, size: 0, done: false, busy: false, len: 0, prog: false }
  const btn = h('button', { class: 'tb ink', 'data-fid': pfx + 'follow', 'aria-pressed': 'true', style: 'margin:0', onclick: () => setFollow(!state.follow, true) }, 'Following')
  const pick = h('select', { 'data-fid': pfx + 'pick', 'aria-label': 'Job', onchange: e => v.set(e.target.value) })
  const title = h('span', { class: 'mono' })
  const el = h('div', {}, h('div', { class: 'lhead' }, pick, btn), pre)
  function setFollow(on, jump) { state.follow = on; btn.textContent = on ? 'Following' : 'Paused'; btn.setAttribute('aria-pressed', String(on)); if (on && jump) bottom() }
  function bottom() { state.prog = true; pre.scrollTop = pre.scrollHeight; requestAnimationFrame(() => { state.prog = false }) }
  pre.addEventListener('scroll', () => { if (state.prog) return; const atEnd = pre.scrollHeight - pre.scrollTop - pre.clientHeight < 6; if (!atEnd && state.follow) setFollow(false) })
  const clean = t => t.replace(/\x1b\[[0-9;?]*[A-Za-z]/g, '').replace(/\r\n/g, '\n').replace(/\r/g, '\n')
  const v = {
    el, pre, title, state,
    options(list, cur) { pick.replaceChildren(...list.map(j => h('option', { value: j.id, selected: j.id === cur ? true : null }, `${j.id} · ${j.action} · ${j.state} · ${hms(j.started)}`))); pick.hidden = !list.length; if (!list.length) pre.dataset.empty = 'Nothing has run on this index in this server session.' },
    set(id) { if (state.id === id) return; Object.assign(state, { id, off: 0, size: 0, done: false, len: 0 }); pre.textContent = ''; setFollow(true); if (id) { pre.dataset.empty = 'No output yet.'; v.pull() } },
    async pull() {
      if (!state.id || state.busy) return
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
      } finally { state.busy = false }
    },
    auto() { v.autoFor?.() },
  }
  return v
}
const LOGV = logView('l1-')
LOGV.autoFor = () => { const ix = IXS().find(i => keyOf(i) === sel); const js = ix ? jobsFor(ix) : []; const cur = js.some(j => j.id === LOGV.state.id) ? LOGV.state.id : (js[0]?.id || ''); LOGV.options(js, cur); LOGV.set(cur) }

async function copy(text, btn) {
  try { await navigator.clipboard.writeText(text) } catch (e) { const t = h('textarea', { style: 'position:fixed;opacity:0' }); t.value = text; document.body.append(t); t.select(); try { document.execCommand('copy') } catch (e2) { /* blocked */ } t.remove() }
  const old = btn.textContent; btn.textContent = 'Copied'; setTimeout(() => { btn.textContent = old }, 1600)
}
// What the status says about embedding: chunks waiting, and the last embed complaint (status field embed.last when the
// indexer sends one, otherwise the attention line it writes). Nothing is derived; missing fields show nothing.
function embedBits(ix) {
  const st = (ix.stages || []).find(s => s.id === 'embedded')
  const el = ix.embed && ix.embed.last
  const att = (ix.attention || []).find(a => /last embed run/i.test(a.text))
  const last = el ? (typeof el === 'string' ? el : [el.when || el.at || '', el.what || el.message || el.text || ''].filter(Boolean).join(': ')) : att ? att.text : ''
  if (!st && !last) return []
  return [h('h4', {}, 'Embedding'), h('div', { class: 'sm', style: 'line-height:1.5' },
    st ? h('div', {}, h('span', { class: 'mono' }, `${fmt(st.done)} / ${fmt(st.total)}`), ` chunks embedded`, st.pending ? h('b', {}, `, ${fmt(st.pending)} waiting`) : '', st.failed ? h('span', { class: 'red' }, `, ${fmt(st.failed)} failed`) : '') : '',
    last ? h('div', { class: 'mut', style: 'margin-top:4px' }, 'Last embed run: ', last.replace(/^The last embed run \(?/i, '').replace(/^\(/, '')) : '')]
}
function inspector() {
  const ix = IXS().find(i => keyOf(i) === sel)
  if (!ix) return h('aside', { class: 'insp', 'aria-label': 'Selected index' }, h('p', { class: 'mut' }, 'No index selected.'))
  const c = catFor(ix)
  LOGV.autoFor()
  return h('aside', { class: 'insp', 'aria-label': `Details of ${ix.id}` },
    h('h3', {}, ix.id), h('span', { class: 'path' }, ix.path || ''),
    ...embedBits(ix),
    h('h4', {}, 'Needs attention'),
    (ix.attention || []).length ? h('ul', {}, ...ix.attention.map((a, i) => h('li', {}, h('span', { class: 'sev ' + a.severity }, a.severity), a.text, a.command ? h('div', { class: 'cp' }, h('code', {}, a.command), h('button', { class: 'tb', style: 'margin:0', onclick: e => copy(a.command, e.target) }, 'Copy')) : ''))) : h('p', { class: 'mut sm' }, 'Nothing.'),
    h('h4', {}, 'Log'), LOGV.el,
    h('h4', {}, 'Run in a terminal'),
    h('p', { class: 'mut sm', style: 'margin-bottom:4px' }, 'The dashboard never runs these. Copy one and run it yourself.'),
    c && c.refused.length ? h('ul', {}, ...c.refused.map(r => h('li', {}, h('div', { class: 'cp' }, h('code', {}, r.command), h('button', { class: 'tb', style: 'margin:0', onclick: e => copy(r.command, e.target) }, 'Copy')), h('div', { class: 'mut sm' }, r.why)))) : h('p', { class: 'mut sm' }, 'None.'))
}

let swSig = ''
function renderSwitch(force) {
  const root = $('#p-switch')
  if (!DATA) { root.replaceChildren(h('p', { class: 'mut' }, 'Reading the indexes…')); swSig = ''; return }
  const sig = JSON.stringify([IXS().map(i => [keyOf(i), i.state, i.stages, i.last_run, i.attention, i.running]), JOBS.map(j => [j.id, j.state]), sel, openOpt, CAT?.keys, DATA.busy, Math.floor(Date.now() / 60000)])
  if (!force && sig === swSig) return
  swSig = sig
  const focus = document.activeElement?.dataset?.fid, selStart = document.activeElement?.selectionStart
  const sy = scrollY
  const groups = ['session-index', 'code-index', 'specs-index'].map(pn => {
    const plug = DATA.plugins.find(p => p.name === pn)
    const rows = IXS().filter(i => i.plugin === pn)
    const state = !plug ? 'missing' : plug.state
    return h('section', { 'aria-label': pn }, h('div', { class: 'grp' }, h('h2', {}, pn), h('span', { class: 'mono mut' }, plug?.version || ''), state !== 'ok' ? h('span', { class: 'mut sm' }, plug?.message || state) : ''),
      rows.length ? rows.map(row) : (state === 'ok' ? h('p', { class: 'mut sm', style: 'padding:10px 0 0 12px' }, 'No index reported.') : ''))
  })
  root.replaceChildren(h('div', { class: 'cgrid' }, h('div', {}, ...groups), inspector()))
  if (focus) { const el = $(`[data-fid="${CSS.escape(focus)}"]`, root); if (el) { el.focus({ preventScroll: true }); try { if (selStart != null) el.setSelectionRange(selStart, selStart) } catch (e) { /* not a text field */ } } }
  scrollTo({ top: sy })
}

async function runAction(ix, action, args) {
  const r = await api('/api/run', 'POST', { plugin: ix.plugin, index: ix.id, path: ix.path || '', action, args })
  if (!r.ok) { say(r.body.error || `Could not start ${action} (HTTP ${r.status})`, true); await loadJobs(); renderAll(true); return null }
  openOpt = ''
  sel = keyOf(ix)
  say(`Started ${action} on ${ix.id} (${r.body.job.id}).`)
  await loadJobs(); lastDataAt = 0
  renderAll(true); LOGV.auto()
  return r.body.job
}
async function stopJob(id) {
  const r = await api('/api/stop', 'POST', { job: id })
  say(r.ok ? `Stopping ${id}…` : r.body.error || `Could not stop ${id}`, !r.ok)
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
  const cmd = ix ? `${ix.plugin} config${ix.plugin === 'specs-index' ? ' --root ' + shq(ix.path) : ''} set ${keys.map(p => shq(`${p}=${pend[p]}`)).join(' ')}` : ''
  const apply = async () => {
    const r = await api('/api/config', 'POST', { plugin: ix.plugin, index: ix.id, path: ix.path || '', set: { ...pend } })
    if (r.ok && r.body.ok) { PEND[k] = {}; CFGRES[k] = { text: `Saved. ${(r.body.stdout || '').trim()}`, err: false }; await cfgLoad(k, true) }
    else CFGRES[k] = { text: r.body.stderr || r.body.error || `HTTP ${r.status}`, err: true }
    renderConfig(true)
  }
  host.replaceChildren(
    keys.length ? h('div', {}, h('div', { class: 'lab4', style: 'margin:0 0 4px' }, `${keys.length} pending ${keys.length === 1 ? 'change' : 'changes'}`), h('code', {}, cmd)) : h('div', {}),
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
  if (!JOBS.length) { root.replaceChildren(h('p', { class: 'mut', style: 'padding-top:16px' }, 'No job has run in this server session yet. Start one from the Switchboard or the command bar.')); return }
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
  svg.append('g').attr('transform', `translate(0,${lanes.length * lh + 2})`).call(d3.axisBottom(x).ticks(W < 560 ? 4 : 7).tickFormat(d3.timeFormat('%H:%M:%S')).tickSizeOuter(0)).call(g => { g.select('.domain').attr('stroke', 'var(--rule2)'); g.selectAll('line').attr('stroke', 'var(--rule2)') })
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
      for (const el of $$('[data-lastof]')) { const j = JOBS.find(x => x.id === el.dataset.lastof); if (j) { el.textContent = j.last || 'no output yet'; el.title = j.last } }
      if (!DATA || now === true && !loadedOnce || Date.now() - lastDataAt > wait || (dataAgain && Date.now() > dataAgain)) { if (dataAgain && Date.now() > dataAgain) dataAgain = 0; await loadData(); loadedOnce = true; if (msg.err && Date.now() - msg.at > 8000) say('') }
      renderAll(false)
      if (sub === 'switch') LOGV.pull(); else if (sub === 'jobs') LOGV2.pull()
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
  for (const c of CAT?.indexes || []) { const ix = IXS().find(i => keyOf(i) === c.key); if (!ix) continue; for (const a of c.actions) go(`Run ${a.label.toLowerCase()} · ${c.index}`, c.plugin, async () => {
    setArea('control', 'switch'); sel = c.key; store.set('ixs-sel', c.key)
    if (a.args.some(g => g.required)) { openOpt = c.key + '|' + a.id; renderAll(true); $(`[data-fid="opt-${c.key}-${a.args[0].name}"]`)?.focus() } else await runAction(ix, a.id, {})
  }) }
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
