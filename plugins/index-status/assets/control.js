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
.stat:empty{min-height:0;padding:0}
.subrow{position:relative}
#ctl-stat{position:absolute;right:0;top:0;height:48px;line-height:48px;min-height:0;padding:0;max-width:calc(100% - 330px);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:15px;pointer-events:none}
@media(max-width:640px){#ctl-stat{position:fixed;left:12px;right:12px;bottom:12px;top:auto;max-width:none;height:auto;line-height:1.4;padding:10px 14px;background:var(--panel);border:1px solid var(--rule2);border-radius:6px;white-space:normal;z-index:30;box-shadow:0 2px 10px rgba(0,0,0,.18)}#ctl-stat:empty{display:none}}
.ix-row{display:flex;flex-wrap:wrap;gap:10px}
.ix-b{font:600 16px/1.3 Inter,system-ui,sans-serif;min-height:46px;padding:10px 18px;border:2px solid var(--rule2);border-radius:6px;background:transparent;color:var(--ink);cursor:pointer;text-align:center}
.ix-b:hover{border-color:var(--teal)}
.ix-b.ix-go{background:var(--teal);border-color:var(--teal);color:var(--bg)}
.ix-b.ix-red{border-color:var(--red);color:var(--red)}
.ix-b.ix-red.ix-go{background:var(--red);color:var(--bg)}
.ix-b[aria-disabled=true]{opacity:.5;cursor:not-allowed}
.ix-b.ix-small{min-height:40px;font-size:14px;padding:6px 14px}
.ix-panel{margin-top:6px;padding:4px 0 0;border:0;display:flex;flex-direction:column;gap:14px}
.ix-panel.ix-hot{border-left:3px solid var(--red);padding-left:12px}
.ix-panel h3{font-size:20px;margin:0}
.ix-panel p{margin:0}
.ix-panel label{display:flex;flex-direction:column;gap:4px;font-size:16px}
.ix-panel label.chk{flex-direction:row;align-items:center;gap:10px;min-height:40px}
.ix-panel input[type=checkbox]{width:20px;height:20px;accent-color:var(--teal);flex:none}
.ix-panel input[type=text],.ix-panel input[type=number],.ix-panel input[type=password],.ix-panel select,.csel select,.lhead select,.cd input,.cd select{font:16px "JetBrains Mono",ui-monospace,monospace;background:var(--bg);color:var(--ink);border:1px solid var(--mut);border-radius:5px;padding:8px 10px;min-height:44px;max-width:100%}
.ix-cmd{display:flex;flex-wrap:wrap;gap:8px 12px;align-items:center;background:var(--panel);border-radius:6px;padding:10px 12px}
.ix-cmd code{flex:1 1 220px;overflow-wrap:anywhere}
.ix-warn{background:var(--red2);border-radius:6px;padding:10px 12px}
.log{font:14px/1.55 "JetBrains Mono",ui-monospace,monospace;color:var(--ink);background:var(--panel);border:1px solid var(--rule);border-radius:6px;height:240px;overflow:auto;white-space:pre-wrap;overflow-wrap:anywhere;padding:10px 12px;margin:6px 0 0}
.log:empty::before{content:attr(data-empty);color:var(--mut)}
.lhead{display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap;font-size:14px;color:var(--mut)}
.csel{display:flex;gap:12px;align-items:center;flex-wrap:wrap;margin:14px 0 4px}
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
#ctl .wrap{max-width:1480px}
.bd{display:grid;grid-template-columns:minmax(0,1fr) 400px;gap:0 34px;align-items:start}
.bd-main{min-width:0;padding-top:14px}
.bd-verdict{display:flex;gap:14px 28px;align-items:center;justify-content:space-between;padding-bottom:14px;border-bottom:2px solid var(--ink)}
.bd-v{font:400 22px/1.3 "Libre Caslon Text",Georgia,serif;margin:0;flex:1 1 0;min-width:0;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.bd-v.bd-red{color:var(--red)}.bd-v.bd-ink{color:var(--ink)}.bd-v.bd-mut{color:var(--mut)}
.bd-all{display:flex;gap:10px;flex-wrap:wrap}
.bd-steps{margin:10px 0 0;color:var(--ink)}
.bd-step{white-space:nowrap}.bd-s-failed b{color:var(--red)}.bd-s-ok b{color:var(--teal)}
.bd-q{display:flex;flex-wrap:nowrap;gap:10px;align-items:stretch;padding:12px 0;border-bottom:1px solid var(--rule);overflow-x:auto;scrollbar-width:thin}
.bd-cap{font-size:13px;font-weight:600;text-transform:uppercase;letter-spacing:.08em;color:var(--mut);align-self:center;margin-right:4px;white-space:nowrap;flex:none}
.bd-nx{display:flex;flex-direction:column;justify-content:center;align-items:flex-start;gap:1px;text-align:left;padding:6px 14px;min-height:44px;white-space:nowrap;border:1.5px solid var(--rule2);border-radius:3px;background:none;color:var(--ink);cursor:pointer;flex:0 0 auto}
.bd-nx b{font-size:15px;font-weight:600}
.bd-nx span{font-size:14px;color:var(--mut)}
.bd-nx:hover{border-color:var(--teal)}
.bd-nx.bd-first{background:var(--teal);border-color:var(--teal);color:var(--bg)}
.bd-nx.bd-first span{color:var(--bg);opacity:.9}
.bd-filter{display:flex;gap:4px 18px;align-items:center;flex-wrap:wrap;padding:10px 0 4px;position:relative}
.bd-chip{background:none;border:0;border-bottom:2px solid transparent;padding:6px 0 4px;min-height:36px;cursor:pointer;color:var(--mut);font-weight:600;font-size:15px}
.bd-chip[aria-pressed=true]{color:var(--ink);border-bottom-color:var(--ink)}
.bd-ct{font-weight:400;font-variant-numeric:tabular-nums}
.bd-find{margin-left:auto;font:15px Inter,system-ui,sans-serif;background:transparent;color:var(--ink);border:0;border-bottom:1px solid var(--rule2);padding:6px 2px;min-height:36px;width:150px;border-radius:0;flex:0 1 150px}
.bd-find::placeholder,.bs-f::placeholder{color:var(--mut);opacity:1}
.bd-keys{background:none;border:0;color:var(--mut);cursor:pointer;font-size:14px;min-height:36px;padding:0 2px}
.bd-keys kbd{font:14px "JetBrains Mono",ui-monospace,monospace;border:1px solid var(--rule2);border-radius:3px;padding:0 5px}
.bd-pop{position:absolute;right:0;top:100%;z-index:12;background:var(--bg);border:1px solid var(--rule2);border-top:2px solid var(--ink);padding:12px 16px;box-shadow:0 14px 24px -18px rgba(0,0,0,.5);max-width:94vw}
.bd-pop dl{display:grid;grid-template-columns:auto 1fr;gap:6px 16px;margin:0}
.bd-pop dt{white-space:nowrap}.bd-pop dd{margin:0;font-size:15px;color:var(--mut)}
.bd-pop kbd{font:14px "JetBrains Mono",ui-monospace,monospace;color:var(--ink)}
#bd-board{margin-top:4px}
.bd-head,.bd-row{display:grid;grid-template-columns:var(--namew,164px) repeat(3,minmax(0,1fr)) 58px 176px;gap:0 8px;align-items:center}
.bd-head{font-size:13px;font-weight:600;text-transform:uppercase;letter-spacing:.08em;color:var(--mut);padding:8px 0 6px;border-bottom:1px solid var(--ink)}
.bd-head span{padding-left:8px}.bd-head span:first-child{padding-left:0}
.bd-head .bd-hl{text-align:right;padding-right:2px}
.bd-grp{font-size:13px;font-weight:600;text-transform:uppercase;letter-spacing:.08em;color:var(--mut);padding:14px 0 4px}
.bd-row{min-height:42px;border-bottom:1px solid var(--rule);transition:background .12s}
.bd-row:hover,.bd-row.bd-hot{background:color-mix(in oklab,var(--ink) 4%,transparent)}
.bd-row.bd-sel{background:var(--panel);box-shadow:inset 3px 0 0 var(--teal)}
.bd-row.bd-bad:not(.bd-sel){box-shadow:inset 3px 0 0 var(--red)}
.bd-cell.bd-full .bd-d{background:color-mix(in oklab,var(--teal) 42%,var(--bg))}
.bd-cell.bd-full .bd-n{font-weight:400;color:var(--mut)}
.bd-row.bd-jobhl:not(.bd-sel){box-shadow:inset 3px 0 0 var(--mut)}
.bd-id{display:flex;flex-direction:column;gap:0;padding:0 0 0 10px;min-width:0}
.bd-line{grid-column:1/-1;padding:0 8px 7px 28px;font-size:14px;line-height:1.35;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.bd-why{color:var(--red)}.bd-tailrow{color:var(--mut)}
.bd-settled .bd-nm{font-weight:500;color:var(--mut)}.bd-settled.bd-sel .bd-nm{color:var(--ink)}
.bd-fold{display:block;width:100%;text-align:left;background:none;border:0;border-top:1px solid var(--rule);font:600 14px/1.3 Inter,system-ui,sans-serif;color:var(--mut);padding:12px 0 12px 10px;min-height:44px;cursor:pointer}.bd-fold:hover{color:var(--ink)}.bd-fold:focus-visible{outline:2px solid var(--teal);outline-offset:-2px}
.bd-div{font-size:13px;font-weight:600;text-transform:uppercase;letter-spacing:.08em;color:var(--mut);padding:12px 0 3px 10px}
.bd-name{display:flex;gap:8px;align-items:center;background:none;border:0;padding:0;text-align:left;cursor:pointer;color:var(--ink);font:600 16px/1.3 Inter,system-ui,sans-serif;min-height:28px}
.bd-nm{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;min-width:0}
.bd-sp{margin-left:auto;flex:none;display:inline-flex;color:var(--mut)}
.bd-spark{width:56px;height:18px;fill:currentColor}
.bd-sub{font-size:14px;color:var(--mut);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;padding-left:22px}
.bd-dot{flex:none;display:inline-block;width:10px;height:10px;border-radius:50%;background:var(--teal);font-size:11px;line-height:10px;text-align:center;font-weight:700}
.bd-dot.bd-wait{background:var(--amber)}.bd-dot.bd-run{background:var(--teal);box-shadow:0 0 0 3px var(--teal2)}
.bd-dot.bd-empty,.bd-dot.bd-stop{background:transparent;border:1.5px solid var(--mut)}
.bd-dot.bd-fail{background:none;color:var(--red);width:10px;font-size:15px}
.bd-cell{position:relative;display:flex;flex-direction:column;justify-content:center;gap:2px;min-height:36px;padding:3px 8px;background:none;border:0;border-radius:3px;text-align:left;cursor:pointer;color:var(--ink);font:inherit;min-width:0;width:100%}
.bd-cell:hover{background:color-mix(in oklab,var(--ink) 6%,transparent)}
.bd-cell.bd-cur{box-shadow:inset 0 0 0 1.5px var(--teal)}
.bd-bar{position:relative;display:flex;height:6px;width:100%;background:var(--rule);border-radius:1px;overflow:hidden}
.bd-bar i{display:block;height:100%}
.bd-d{background:var(--teal)}
.bd-w{background:repeating-linear-gradient(135deg,var(--amber) 0 2px,transparent 2px 5px);background-color:var(--amber2)}
.bd-x{background:var(--red)}
.bd-bar.bd-run::after{content:"";position:absolute;inset:0;background:repeating-linear-gradient(135deg,rgba(255,255,255,.4) 0 5px,transparent 5px 10px);background-size:14px 14px;animation:bdrun .9s linear infinite}
@keyframes bdrun{to{background-position:14px 0}}
.bd-nums{display:block;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;font-size:14px;line-height:1.3;font-variant-numeric:tabular-nums;min-width:0}
.bd-nums>*{margin-right:9px}
.bd-n{font-weight:600}
.bd-wt{color:var(--amber);font-weight:600}.bd-fl{color:var(--red);font-weight:600}.bd-ru{color:var(--teal);font-weight:600}
.bd-na,.bd-off{color:var(--mut);font-size:14px;padding-left:2px}
.bd-off{font-variant:small-caps;letter-spacing:.04em}
.bd-last{display:flex;gap:6px;align-items:center;justify-content:flex-end;font-size:14px;color:var(--mut);font-variant-numeric:tabular-nums}
.bd-act{display:flex;gap:6px;align-items:center;justify-content:flex-end;min-width:0}
.bd-ab{font:600 13px/1 Inter,system-ui,sans-serif;min-height:32px;padding:0 11px;border:1.5px solid var(--ink);border-radius:4px;background:none;color:var(--ink);cursor:pointer;white-space:nowrap}
.bd-ab:hover{background:color-mix(in oklab,var(--ink) 7%,transparent)}
.bd-settled .bd-ab{border-color:var(--rule2);color:var(--mut)}
.bd-ab.bd-abstop{border-color:var(--red);color:var(--red)}
.bd-ab.bd-abrun{border-color:transparent;color:var(--teal);cursor:default}.bd-ab.bd-abrun:hover{background:none}
.bd-chev{display:inline-flex;gap:5px;align-items:center;background:none;border:0;color:var(--mut);font:500 13px/1 Inter,system-ui,sans-serif;cursor:pointer;min-height:32px;padding:0 4px;border-radius:3px;white-space:nowrap}
.bd-chev>span:last-child{font-size:22px;line-height:1}
.bd-chev:hover{color:var(--ink);text-decoration:underline}
.bd-verb{align-self:flex-start;font:600 13px/1 Inter,system-ui,sans-serif;padding:4px 8px;border-radius:4px;white-space:nowrap;max-width:100%;overflow:hidden;text-overflow:ellipsis;box-sizing:border-box}
.bd-vrest{margin-top:3px;border:1.5px solid var(--teal);color:var(--teal)}
.bd-vhov{position:absolute;right:4px;top:50%;transform:translateY(-50%);opacity:0;pointer-events:none;background:var(--panel);border:1.5px solid var(--teal);color:var(--teal);transition:opacity .12s}
.bd-cell:hover .bd-vhov,.bd-cell:focus-visible .bd-vhov{opacity:1}
.bd-cell:hover .bd-vrest,.bd-cell:focus-visible .bd-vrest{background:color-mix(in oklab,var(--teal) 14%,transparent)}
.bd-cell:hover,.bd-cell:focus-visible{outline:1.5px solid var(--teal);outline-offset:-1.5px}
.bd-hintline{display:flex;gap:14px;align-items:center;justify-content:space-between;margin:2px 0 8px;padding:8px 12px;border-left:3px solid var(--teal);background:color-mix(in oklab,var(--teal) 8%,transparent);font-size:15px}
.bd-hx{flex:0 0 auto;font:600 13px/1 Inter,system-ui,sans-serif;min-height:32px;padding:0 12px;border:1.5px solid var(--ink);border-radius:4px;background:none;color:var(--ink);cursor:pointer;white-space:nowrap}
.bd-proj .bd-name{font-weight:700}
.bd-tw{flex:none;width:10px;font-size:12px;color:var(--mut);text-align:center}
.bd-proj .bd-sub{padding-left:36px}
.bd-child .bd-id{padding-left:28px}
.bd-child .bd-nm{font-weight:500}
.bd-sum{display:flex;gap:4px 10px;align-items:center;flex-wrap:wrap;position:relative;flex:1 1 100%;font-size:14px;color:var(--mut)}
.bd-i{width:22px;height:22px;border-radius:50%;border:1.5px solid var(--mut);background:none;color:var(--mut);font:italic 600 13px/1 Georgia,serif;cursor:pointer;padding:0;flex:none}
.bd-i:hover,.bd-i[aria-expanded=true]{color:var(--ink);border-color:var(--ink)}
.bd-sum .bd-pop{left:0;right:auto;max-width:min(440px,100%);color:var(--ink);font-size:14px;line-height:1.45}
.bs-copy{display:grid;gap:1px;width:100%;text-align:left;background:none;border:0;border-bottom:1px solid var(--rule);padding:9px 4px;min-height:44px;cursor:pointer;color:var(--ink);font:inherit}
.bs-copy:hover{background:color-mix(in oklab,var(--ink) 5%,transparent)}
.bs-copy .bs-l{justify-content:flex-start;align-items:center}
.bd-none{display:block}.bd-none .bd-sheet{display:none}
.bd-nil{padding:22px 0;max-width:62ch;display:grid;gap:12px;font-size:16px}
.bd-nil code{display:block;background:var(--panel);padding:10px 12px;border-radius:3px;font-size:15px}
.bd-quiet{color:var(--mut);padding:14px 2px;font-size:15px}
#bd-runs{margin-top:30px}
.bd-hd{display:flex;gap:10px 24px;align-items:baseline;flex-wrap:wrap;border-top:2px solid var(--ink);padding-top:10px;margin-bottom:6px}
.bd-leg{display:flex;gap:16px;font-size:14px;color:var(--mut);margin-left:auto}
.bd-leg i{display:inline-block;width:14px;height:8px;margin-right:6px;border-radius:1px}
.bd-stripe-i{background:repeating-linear-gradient(135deg,var(--teal) 0 2px,var(--teal2) 2px 5px)}
.bd-svg{display:block;width:100%;overflow:visible}
.bd-svg text{font:13px Inter,system-ui,sans-serif;fill:var(--mut)}
.bd-svg .bd-lt{font-size:14px;fill:var(--ink)}
.bd-svg .bd-xm{fill:var(--red);font-weight:700;font-size:13px}
.bd-bar-j{cursor:pointer}
.bd-bar-j.bd-pick{stroke:var(--ink);stroke-width:2}
.bd-bar-j:focus-visible{outline:2px solid var(--teal);outline-offset:2px}
.bd-svg.bd-focus .bd-bar-j{opacity:.3}.bd-svg.bd-focus .bd-bar-j.bd-on{opacity:1}
.bd-now{stroke:var(--ink);stroke-width:1;stroke-dasharray:3 3}
.bd-tip{position:fixed;z-index:40;background:var(--ink);color:var(--bg);font-size:14px;padding:7px 10px;border-radius:3px;pointer-events:none;line-height:1.4;max-width:300px}
.bd-tip .mut{color:var(--bg);opacity:.75}
.bd-rl{list-style:none;margin:0;padding:0}
.bd-rb{display:block;width:100%;text-align:left;background:none;border:0;border-bottom:1px solid var(--rule);padding:10px 2px;font-size:15px;cursor:pointer;min-height:44px;color:var(--ink)}
.bd-rb.bd-on{background:var(--teal2)}
.bd-jd{display:inline-block;width:10px;height:10px;border-radius:2px;margin-right:8px}
.bd-log{margin-top:14px;border-top:1px solid var(--rule);padding-top:12px}
.bd-lh{display:flex;gap:6px 16px;align-items:center;flex-wrap:wrap;font-size:15px}
.bd-argv{margin:2px 0 4px;overflow-wrap:anywhere}
.bd-log .log{height:220px}
.bd-log{position:relative}
.bd-log .lhead{position:absolute;right:0;top:12px;width:auto}
.bd-lh{padding-right:130px}
.bd-stopnote{font-weight:400}
.bd-pn{margin-top:14px}
.bd-sheet{position:sticky;top:calc(var(--hh,0px) + 14px);max-height:calc(100vh - var(--hh,0px) - 28px);display:flex;flex-direction:column;border-left:1px solid var(--rule2);padding-left:26px;margin-top:14px;min-width:0}
.bs-head{padding:0 0 12px;border-bottom:2px solid var(--ink);flex:none}
.bs-top{display:flex;justify-content:space-between;gap:12px;align-items:flex-start}
.bs-title{font-size:26px;display:flex;gap:10px;align-items:center;margin:0;overflow-wrap:anywhere}
.bs-x{display:none;background:none;border:0;font-size:20px;min-width:44px;min-height:44px;cursor:pointer;color:var(--mut)}
.bs-meta{display:flex;flex-direction:column;font-size:14px;color:var(--mut);margin-top:4px}
.bs-path{font-family:"JetBrains Mono",ui-monospace,monospace;font-size:13.5px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.bs-run{display:flex;gap:10px 14px;align-items:center;flex-wrap:wrap;margin-top:10px}
.bs-tail{flex:1 1 100%;margin:2px 0 0;height:178px;overflow:auto;font:14px/1.45 "JetBrains Mono",ui-monospace,monospace;background:var(--panel);padding:8px 10px;border-radius:3px;white-space:pre-wrap;overflow-wrap:anywhere}
.bs-state{margin:8px 0 0;font-size:16px;line-height:1.4}
.bs-body{overflow:auto;padding:4px 4px 28px 0;flex:1 1 auto;min-height:0}
.bs-sec{margin-top:16px}
.bs-h{font-size:13px!important;font-weight:600;text-transform:uppercase;letter-spacing:.08em;color:var(--mut);margin:0!important}
.bs-hrow{display:flex;justify-content:space-between;gap:12px;align-items:center;margin-bottom:2px}
.bs-f{font:15px Inter,system-ui,sans-serif;background:transparent;color:var(--ink);border:0;border-bottom:1px solid var(--rule2);padding:6px 2px;min-height:36px;width:150px;border-radius:0}
.bs-att{list-style:none;margin:6px 0 0;padding:0}
.bs-a{padding:9px 0;border-bottom:1px solid var(--rule);display:grid;gap:4px}
.bs-sev{font-size:13px;font-weight:600;text-transform:uppercase;letter-spacing:.06em;color:var(--mut)}
.bs-high .bs-sev{color:var(--red)}
.bs-fix{display:flex;gap:8px;flex-wrap:wrap}
.bs-grp{font-size:13px;font-weight:600;text-transform:uppercase;letter-spacing:.08em;color:var(--mut);padding:16px 0 4px}
.bs-grp.bs-dg{color:var(--red)}
.bs-r{display:grid;grid-template-columns:minmax(0,1fr) auto;align-items:center;border-bottom:1px solid var(--rule)}
.bs-r:hover{background:color-mix(in oklab,var(--ink) 5%,transparent)}
.bs-r.bs-dg{border-left:3px solid var(--red)}
.bs-c{display:grid;gap:1px;min-width:0;text-align:left;background:none;border:0;padding:9px 8px 9px 10px;cursor:pointer;color:var(--ink);border-radius:0}
.bs-b{font:600 14px/1 Inter,system-ui,sans-serif;min-height:36px;padding:0 14px;margin-right:8px;border:1.5px solid var(--ink);border-radius:5px;background:none;color:var(--ink);cursor:pointer;white-space:nowrap}
.bs-b:hover{background:color-mix(in oklab,var(--ink) 7%,transparent)}
.bs-b-run{border-color:var(--teal);color:var(--teal)}.bs-b-confirm{border-color:var(--red);color:var(--red)}
.bs-l{display:flex;justify-content:space-between;gap:10px;font-size:16px}
.bs-hint{font-size:14px;color:var(--amber);font-weight:600;white-space:nowrap}
.bs-e{font-size:14px;color:var(--mut);line-height:1.35}
.bs-m{font-size:13.5px;color:var(--ink);overflow-wrap:anywhere;opacity:.85}
.bs-term{padding:8px 0}
.bs-back{background:none;border:0;color:var(--teal);cursor:pointer;font-size:16px;font-weight:600;padding:10px 0;min-height:44px}
.bs-sheet .ix-panel,.bd-sheet .ix-panel{margin:0}
.bd-scrim{display:none}
@media(max-width:1199px){
  .bd{display:block}
  .bd-sheet{position:fixed;z-index:30;top:0;right:0;bottom:0;max-height:none;width:min(460px,94vw);background:var(--bg);margin:0;padding:16px 20px 0;border-left:1px solid var(--rule2);box-shadow:-14px 0 28px -18px rgba(0,0,0,.55);transform:translateX(105%);visibility:hidden;transition:transform .14s ease-out,visibility 0s .14s}
  .bd-sheet.bs-open{transform:none;visibility:visible;transition:transform .14s ease-out}
  .bs-x{display:block}
  .bd-scrim{position:fixed;inset:0;z-index:29;background:color-mix(in oklab,var(--bg) 55%,transparent)}
  .bd-scrim:not([hidden]){display:block}
}
@media(max-width:900px){
  .bd-head,.bd-row{grid-template-columns:min(var(--namew,156px),210px) repeat(3,minmax(0,1fr)) 54px 112px;gap:0 6px}
  .bd-sp{display:none}
  .bd-cl{display:none}
  .bd-id{padding-left:4px}
  .bd-child .bd-id{padding-left:18px}
  .bd-proj .bd-cl{display:none}
}
@media(max-width:640px){
  .bd-head{display:none}
  .bd-row{grid-template-columns:minmax(0,1fr) auto auto;gap:0;padding:4px 0 8px}
  .bd-row .bd-cell{grid-area:auto}
  .bd-row{display:flex;flex-wrap:wrap;align-items:flex-start}
  .bd-last{align-self:center}.bd-act{align-self:center}
  .bd-id{flex:1 1 40%;order:1}.bd-last{order:2;flex:0 0 auto;margin-right:8px}.bd-act{order:3;flex:0 0 auto}
  .bd-vhov{display:none}
  .bd-cell{order:5;flex:1 1 30%;width:auto;min-height:48px;padding:4px 4px}
  .bd-line{order:4;flex:1 1 100%;padding-left:20px}
  .bd-cell::before{content:attr(data-l);font-size:13px;font-weight:600;color:var(--mut);letter-spacing:.07em;text-transform:uppercase}
  .bd-nums{white-space:normal}.bd-nums>*{margin-right:6px}
  .bd-sheet{top:auto;left:0;right:0;width:auto;height:84vh;border-radius:10px 10px 0 0;border-left:0;border-top:2px solid var(--ink);transform:translateY(105%)}
  .bd-sheet.bs-open{transform:none}
  .bd-find{margin-left:0;flex:1 1 120px;width:auto}
  .bd-cell{justify-content:flex-start}
  .bd-hd{border-top-width:1px}
  .bd-leg{margin-left:0}
  .bd-pop{left:0;right:auto}
  .bd-child{padding-left:16px}.bd-child .bd-id{padding-left:0}
  .bd-proj::after{content:"";order:4;flex:1 1 100%}
}
@media(prefers-reduced-motion:reduce){.bd-bar.bd-run::after{animation:none}.bd-row,.bd-sheet{transition:none}.fade{animation:none}}
@media(max-width:1000px){.cmdhint{display:none}}
@media(max-width:640px){.bd-v{white-space:normal;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;font-size:20px;line-height:1.25}}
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
  if (DATA) { if (!known(sel)) sel = ''; measure(); if (!hashApplied) { hashApplied = true; applyHashState() } }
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

const SUBS = [['switch', 'Pipelines'], ['config', 'Config'], ['jobs', 'Jobs']]
const subBtns = SUBS.map(([id, label], i) => h('button', { role: 'tab', id: 's-' + id, 'data-s': id, onclick: () => setSub(id) }, label, h('kbd', {}, String(i + 1))))
const ctl = h('main', { class: 'band', id: 'ctl', hidden: true },
  h('div', { class: 'wrap' },
    h('div', { class: 'subrow' }, h('div', { class: 'sub', role: 'tablist', 'aria-label': 'Control views' }, ...subBtns),
      h('div', { class: 'stat', id: 'ctl-stat', role: 'status', 'aria-live': 'polite' })),
    h('div', { id: 'p-switch', role: 'tabpanel', 'aria-labelledby': 's-switch' }),
    h('div', { id: 'p-config', role: 'tabpanel', 'aria-labelledby': 's-config', hidden: true }),
    h('div', { id: 'p-jobs', role: 'tabpanel', 'aria-labelledby': 's-jobs', hidden: true })))
const srchWrap = h('div', { class: 'wrap', id: 'srch-wrap' })
const srch = h('main', { class: 'band', id: 'srch', hidden: true }, srchWrap)
obsMain.after(ctl, srch)

function fitHeader() { document.documentElement.style.setProperty('--hh', Math.ceil(header.getBoundingClientRect().height) + 'px') }

// The view state of the board lives in the hash: #control?ix=<index key>&cmd=<command>&f=<row filter>
const hashQuery = () => new URLSearchParams(location.hash.includes('?') ? location.hash.slice(location.hash.indexOf('?') + 1) : '')
let hashApplied = false, lastHash = ''
function writeHash() {
  if (area !== 'control' || sub !== 'switch') return
  const p = new URLSearchParams()
  if (sel) p.set('ix', sel)
  if (PANEL && SH.mode === 'form') p.set('cmd', PANEL.id)
  if (rowFilter !== 'all') p.set('f', rowFilter)
  if (OPEN.size) p.set('open', [...OPEN].join(','))
  if (EXP.size) p.set('x', [...EXP].join(','))
  const hash = '#control' + (p.toString() ? '?' + p : '')
  lastHash = hash
  if (location.hash !== hash) history.replaceState(null, '', hash)
}
function applyHashState() {
  if (area !== 'control' || sub !== 'switch' || !DATA) return
  const q = hashQuery(), ix = q.get('ix'), cmd = q.get('cmd'), f = q.get('f')
  if (FILTERS.some(x => x[0] === f)) rowFilter = f; else if (!f) rowFilter = 'all'
  EXP.clear(); for (const x of (q.get('x') || '').split(',')) if (x) EXP.add(x)
  const target = ix && IXS().find(i => keyOf(i) === ix)
  if (ix && projectAt(ix)) sel = ix
  OPEN.clear(); for (const x of (q.get('open') || '').split(',')) if (x) OPEN.add(x)
  if (target) { sel = ix; revealed = ''; if (unitRank(target) >= 4) OPEN.add(target.plugin) }
  const a = cmd && target && CAT && catFor(target)?.actions.find(x => x.id === cmd)
  if (a) openAction(target, a, {}, a.id)
  else { if (PANEL && !cmd) { PANEL = null; SH.mode = 'list' } renderSwitch(true) }
  lastHash = location.hash
}
function parseHash() {
  const x = location.hash.slice(1).split('?')[0]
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
  if (!quiet && location.hash.split('?')[0] !== hash) history.replaceState(null, '', hash)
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

// ---- pipelines: one row per index, one column per pipeline stage --------------------------------------------------------
const GROUPS = [['primary', 'Routine'], ['maintain', 'Maintenance'], ['report', 'Reports'], ['danger', 'Danger']]
const KIND = { 'session-index': 'Sessions', 'code-index': 'Code', 'specs-index': 'Specs' }
const LANES = [['read', 'Read'], ['embed', 'Embed'], ['sum', 'Summarize']]
const FILTERS = [['all', 'All'], ['needs', 'Needs work'], ['running', 'Running'], ['failed', 'Failed']]
let PANEL = null              // the open run form: { k, id, el, pk }
let ALL = null                // the server's "update every index" run
let SH = { mode: 'list', open: false }  // the sheet: the command list or a run form; open matters where it is a drawer
let curs = { lane: 0 }         // the lane the keyboard is on
let rowFilter = 'all', nameFilter = '', cmdFilter = ''
let hlKey = '', jobSel = ''   // the row the pointer is on; the job picked on the timeline
const MEAS = {}               // measured items per second of a stage, from successive reads: "<key>|<stage>"
const PREV = {}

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

// ---- reading an index as three lanes ---------------------------------------------------------------------------------
const stage = (ix, id) => (ix.stages || []).find(s => s.id === id)
const sum = (l, k) => l.reduce((n, s) => n + (s[k] || 0), 0)
// READ is every stage before `embedded` (all of them when the plugin has none), EMBED is `embedded`, SUMMARIZE is `summarized`.
function lanesOf(ix) {
  const stages = ix.stages || []
  const ei = stages.findIndex(s => s.id === 'embedded')
  const pre = (ei < 0 ? stages.filter(s => s.id !== 'summarized') : stages.slice(0, ei))
  const emb = ei < 0 ? null : stages[ei]
  const sumOff = (ix.checks || []).some(c => c.name === 'summaries' && /^off/.test(c.detail || ''))
  const sm = stage(ix, 'summarized')
  const changed = (ix.counts?.files_modified || 0) + (ix.counts?.files_deleted || 0)
  const L = {}
  if (pre.length) {
    const bar = pre[pre.length - 1], head = pre.find(s => s.id === 'files') || pre.find(s => s.id === 'documents') || pre[0]
    L.read = { id: 'read', stages: pre, total: bar.total, done: bar.done, pending: changed || sum(pre, 'pending'), failed: sum(pre, 'failed'), head, changed }
  }
  if (emb) L.embed = { id: 'embed', stages: [emb], total: emb.total, done: emb.done, pending: emb.pending, failed: emb.failed, head: emb }
  if (sumOff) L.sum = { id: 'sum', off: true, stages: [] }
  else if (sm) L.sum = { id: 'sum', stages: [sm], total: sm.total, done: sm.done, pending: sm.pending, failed: sm.failed, head: sm, none: !sm.total && ix.plugin !== 'session-index' }
  return L
}
const workOf = ix => { const L = lanesOf(ix); return (L.read?.changed || 0) + (L.embed?.pending || 0) + (L.sum?.pending || 0) + (L.sum?.failed || 0) }
const failedOf = ix => ix.state === 'fail' || (ix.attention || []).some(a => a.severity === 'high') || (ix.checks || []).some(c => c.status === 'fail')
const failedItems = ix => { const L = lanesOf(ix); return (L.read?.failed || 0) + (L.embed?.failed || 0) + (L.sum?.failed || 0) }
// 0 running, 1 failing, 2 has failed items, 3 work waiting, 4 up to date, 5 empty
const rankOf = ix => (runningOurs(ix) || busyElsewhere(ix).length ? 0 : failedOf(ix) ? 1 : failedItems(ix) ? 2 : workOf(ix) ? 3 : ix.state === 'empty' ? 5 : 4)
const rateOfStage = (ix, id) => MEAS[`${keyOf(ix)}|${id}`] || ix.rates?.[id] || 0
const etaText = (n, r) => (!r || !n ? '' : n / r < 60 ? '< 1 min' : n / r < 5400 ? `~${Math.round(n / r / 60)} min` : `~${(n / r / 3600).toFixed(1)} h`)
// a stage that grows between two reads gives a speed
function measure() {
  const now = Date.now()
  for (const ix of IXS()) for (const s of ix.stages || []) {
    const id = keyOf(ix) + '|' + s.id, p = PREV[id]
    if (p && s.done > p.done && now - p.t > 1500) { const r = (s.done - p.done) / ((now - p.t) / 1000); MEAS[id] = MEAS[id] ? MEAS[id] * 0.5 + r * 0.5 : r }
    if (!p || s.done !== p.done) PREV[id] = { done: s.done, t: now }
  }
}
// which lane a running job is working
const laneOfJob = j => (['embed', 'work', 'reembed'].includes(j.action) ? 'embed' : j.action === 'summarize' ? 'sum' : ['sweep', 'index'].includes(j.action) && /--embed\b/.test(j.argv || '') ? 'embed' : 'read')

// the action that works a lane, with the arguments that fit it
function laneAction(ix, lane) {
  const c = catFor(ix)
  if (!c?.available) return null
  const L = lanesOf(ix)[lane]
  if (!L || L.off || L.none) return null
  const find = id => c.actions.find(a => a.id === id)
  let a = null, args = {}
  if (lane === 'read') a = find('update')
  else if (lane === 'embed') { if (ix.plugin === 'session-index') a = find('embed'); else if (ix.plugin === 'code-index') { a = find('sweep'); args = { embed: 'embed' } } else a = find('work') }
  else if (lane === 'sum') { a = find('summarize'); if (a && ix.plugin === 'session-index' && L.failed) args = { retry_failed: true } }
  return a ? { a, args, key: a.id + JSON.stringify(args) } : null
}
const unitOf = L => L?.head?.unit || 'items'
const noun = (n, u) => `${fmt(n)} ${n === 1 ? u.replace(/s$/, '') : u}`
// the words on a button that starts work: what it will do and how much
function workLabel(ix, a, args = {}) {
  const L = lanesOf(ix), em = L.embed, sm = L.sum, cap = (n, m) => (m ? Math.min(n, Number(m)) : n)
  const isEmbed = ['embed', 'work', 'reembed'].includes(a.id) || (['sweep', 'index'].includes(a.id) && args.embed === 'embed')
  if (a.id === 'reembed') return `Re-embed all ${noun(em?.total || 0, unitOf(em))}`
  if (isEmbed) return em?.pending ? `Embed ${noun(cap(em.pending, args.max), unitOf(em))}` : null
  if (a.id === 'summarize') {
    if (args.retry_failed) return sm?.failed ? `Retry ${fmt(sm.failed)} failed` : null
    return sm?.pending ? `Summarize ${fmt(cap(sm.pending, args.max || args.limit))}` : null
  }
  if (['update', 'sweep', 'index'].includes(a.id)) return L.read?.changed ? `Update ${noun(L.read.changed, 'changed files')}` : null
  if (a.id === 'rebuild') return `Rebuild all ${noun(L.read?.head?.total || 0, unitOf(L.read))}`
  return null
}
// the quiet count beside a command in the list
function hintFor(ix, a) {
  const L = lanesOf(ix)
  if (a.id === 'embed' || a.id === 'work') return L.embed?.pending ? `${fmt(L.embed.pending)} waiting` : ''
  if (a.id === 'summarize') return L.sum?.pending || L.sum?.failed ? [L.sum.pending && `${fmt(L.sum.pending)} waiting`, L.sum.failed && `${fmt(L.sum.failed)} failed`].filter(Boolean).join(' · ') : ''
  if (a.id === 'update' || a.id === 'sweep' || a.id === 'index') return L.read?.changed ? `${fmt(L.read.changed)} changed` : ''
  if (a.id === 'rebuild') return L.read?.head ? `${fmt(L.read.head.total)} ${L.read.head.unit}` : ''
  return ''
}

// ---- verdict and queue -----------------------------------------------------------------------------------------------
function queue() {
  const out = []
  for (const ix of IXS()) {
    const c = catFor(ix)
    if (!c?.available || runningOurs(ix) || busyElsewhere(ix).length) continue
    const L = lanesOf(ix), push = (rank, a, args, text, weight) => { if (a) out.push({ ix, a, args, text, rank, weight, eta: '' }) }
    const find = id => c.actions.find(a => a.id === id)
    if (failedOf(ix)) push(0, find('doctor'), {}, `Check ${ix.id}`, 0)
    if (L.embed?.pending) { const it = { ix, a: laneAction(ix, 'embed')?.a, args: laneAction(ix, 'embed')?.args || {}, rank: 2, weight: L.embed.pending }; if (it.a) { it.text = workLabel(ix, it.a, it.args); it.eta = etaText(L.embed.pending, rateOfStage(ix, 'embedded')); out.push(it) } }
    if (L.read?.changed) { const la = laneAction(ix, 'read'); if (la) out.push({ ix, a: la.a, args: la.args, rank: 3, weight: L.read.changed, text: workLabel(ix, la.a), eta: '' }) }
    if (!L.embed?.pending) {   // the server refuses a summarize run while chunks wait for embedding
      if (L.sum?.failed && ix.plugin === 'session-index') { const a = find('summarize'); if (a) out.push({ ix, a, args: { retry_failed: true }, rank: 1, weight: L.sum.failed, text: workLabel(ix, a, { retry_failed: true }), eta: etaText(L.sum.failed, rateOfStage(ix, 'summarized')) }) }
      if (L.sum?.pending) { const a = find('summarize'); if (a) out.push({ ix, a, args: {}, rank: 4, weight: L.sum.pending, text: workLabel(ix, a), eta: etaText(L.sum.pending, rateOfStage(ix, 'summarized')) }) }
    }
  }
  // many indexes of one plugin waiting for the same summarize run: one item that runs them in sequence
  const g = sumGroup()
  if (g) {
    const keys = new Set(g.list.map(keyOf))
    for (let i = out.length - 1; i >= 0; i--) if (out[i].a.id === 'summarize' && keys.has(keyOf(out[i].ix)) && !out[i].args?.retry_failed) out.splice(i, 1)
    const a = catFor(g.list[0]).actions.find(x => x.id === 'summarize')
    out.push({ agg: g, ix: g.list[0], a, args: {}, rank: 1.5, weight: g.items, text: `Summarize ${g.list.length} ${KIND[g.plugin].toLowerCase()} indexes · ${fmt(g.items)} items`, eta: '' })
  }
  return out.sort((a, b) => a.rank - b.rank || b.weight - a.weight || a.ix.id.localeCompare(b.ix.id)).slice(0, 4)
}
// three or more indexes of one plugin whose summaries wait and may be run now (no embed backlog in the way)
function sumGroup() {
  let best = null
  for (const pn of ['session-index', 'code-index', 'specs-index']) {
    const list = IXS().filter(ix => ix.plugin === pn && !runningOurs(ix) && !busyElsewhere(ix).length && catFor(ix)?.available && catFor(ix).actions.some(a => a.id === 'summarize') && !lanesOf(ix).embed?.pending && lanesOf(ix).sum?.pending > 0)
    if (list.length >= 3) { const items = list.reduce((n, ix) => n + lanesOf(ix).sum.pending, 0); if (!best || items > best.items) best = { plugin: pn, list, items } }
  }
  return best
}
function verdict(list, q) {
  const bad = list.filter(failedOf)
  const going = JOBS.filter(j => j.state === 'running')
  const last = list.map(i => i.last_run?.finished || i.last_index).filter(Boolean).sort().pop()
  const nNeed = countFilter('needs')
  const todo = nNeed ? `${nNeed} ${nNeed === 1 ? 'index needs' : 'indexes need'} work · ` : ''
  if (!list.length) return { text: 'No index to show yet.', tone: 'mut' }
  if (bad.length) return { text: bad.length === 1 ? `${bad[0].id}: ${((bad[0].attention || []).find(a => a.severity === 'high')?.text || 'failing').replace(/\.$/, '')}` : `${bad.length} indexes are failing: ${bad.slice(0, 3).map(i => i.id).join(', ')}${bad.length > 3 ? '…' : ''}`, tone: 'red' }
  if (going.length) { const j = going[0]; return { text: `Running ${actionLabel(IXS().find(i => keyOf(i) === `${j.plugin}|${j.path || j.index}`) || list[0], j.action).toLowerCase()} on ${j.index}${going.length > 1 ? ` and ${going.length - 1} more` : ''}`, tone: 'ink' } }
  const failed = list.map(ix => [ix, failedItems(ix)]).filter(x => x[1]).sort((a, b) => b[1] - a[1])
  const sg = sumGroup()
  if (sg) { const fl = failed.length ? ` · ${fmt(failed[0][1])} failed in ${failed[0][0].id}${failed.length > 1 ? ` and ${failed.length - 1} more` : ''}` : ''; return { text: `Summaries wait in ${sg.list.length} ${KIND[sg.plugin].toLowerCase()} indexes · ${fmt(sg.items)} items${fl}`, tone: 'ink' } }
  if (failed.length) { const [ix, n] = failed[0]; return { text: `${todo}${fmt(n)} failed in ${ix.id}${failed.length > 1 ? ` and ${failed.length - 1} more` : ''}`, tone: 'ink' } }
  const w = list.map(ix => [ix, lanesOf(ix)]).filter(x => x[1].embed?.pending)
  if (w.length) { const [ix, L] = w.sort((a, b) => b[1].embed.pending - a[1].embed.pending)[0]; return { text: `${todo}${noun(L.embed.pending, unitOf(L.embed))} wait for embedding in ${ix.id}`, tone: 'ink' } }
  const any = q[0]
  if (any) return { text: `${todo}${any.text.charAt(0).toLowerCase() + any.text.slice(1)} in ${any.ix.id}`.replace(/^(\d+ things? to do · )([a-z])/, (m, a, b) => a + b), tone: 'ink' }
  return { text: `Everything is up to date${last ? ' · last run ' + rel(last) : ''}`, tone: 'ink' }
}

// ---- board -----------------------------------------------------------------------------------------------------------
const topIx = () => IXS().slice().sort((a, b) => rankOf(a) - rankOf(b) || workOf(b) - workOf(a) || a.id.localeCompare(b.id))[0] || null
const sheetIx = () => IXS().find(i => keyOf(i) === sel) || topIx()
// more than six settled rows in a group fold into one row; a Find always unfolds what it matches
const OPEN = new Set()
// The copies of a project (worktrees and clones, as the server found them) fold under one row. EXP holds the open ones.
const EXP = new Set()
let revealed = sel            // the selection whose project has been opened for it
const projectKey = (pn, id) => `grp|${pn}|${id}`
const tokenOf = u => `${u.pn.split('-')[0]}.${u.pid}`
const copiesOf = ix => (ix.project ? IXS().filter(i => i.plugin === ix.plugin && i.project?.id === ix.project.id) : [ix])
function projectAt(key) {
  if (!key.startsWith('grp|')) return null
  const [, pn, pid] = key.split('|')
  const all = IXS().filter(i => i.plugin === pn && i.project?.id === pid)
  return all.length > 1 ? unitOfCopies(pn, pid, all, all) : null
}
const known = key => IXS().some(i => keyOf(i) === key) || !!projectAt(key)
const byRank = (a, b) => rankOf(a) - rankOf(b) || workOf(b) - workOf(a) || a.id.localeCompare(b.id)
function unitOfCopies(pn, pid, all, shown) {
  const list = shown.slice().sort(byRank)
  const u = { group: true, pn, pid, key: projectKey(pn, pid), name: all[0].project.name, all, list, rank: Math.min(...list.map(rankOf)), work: list.reduce((n, i) => n + workOf(i), 0) }
  u.open = !!nameFilter || EXP.has(tokenOf(u))
  return u
}
const unitRank = ix => Math.min(...copiesOf(ix).map(rankOf))
function toggleProject(u, open = !u.open) {
  if (open) EXP.add(tokenOf(u)); else EXP.delete(tokenOf(u))
  if (!open && u.all.some(i => keyOf(i) === sel)) { sel = u.key; store.set('ixs-sel', sel); PANEL = null; SH.mode = 'list' }
  revealed = sel
  renderSwitch(true); writeHash()
}
function groups() {
  const out = []
  for (const pn of ['session-index', 'code-index', 'specs-index']) {
    const all = IXS().filter(i => i.plugin === pn), shown = all.filter(passes)
    if (!shown.length) continue
    const units = [], done = new Set()
    for (const ix of shown) {
      const pid = ix.project?.id
      const copies = pid ? all.filter(i => i.project?.id === pid) : [ix]
      if (copies.length < 2) units.push({ group: false, ix, key: keyOf(ix), name: ix.id, list: [ix], rank: rankOf(ix), work: workOf(ix) })
      else if (!done.has(pid)) { done.add(pid); units.push(unitOfCopies(pn, pid, copies, copies.filter(passes))) }
    }
    units.sort((a, b) => a.rank - b.rank || b.work - a.work || a.name.localeCompare(b.name))
    const count = r => units.filter(u => u.rank === r).reduce((n, u) => n + u.list.length, 0)
    const s4 = count(4), s5 = count(5)
    const fold = units.filter(u => u.rank >= 4).length > 6 && !nameFilter
    out.push({ pn, units, s4, s5, fold, collapsed: fold && !OPEN.has(pn) })
  }
  return out
}
// the rows on the board, top to bottom
const ordered = () => groups().flatMap(G => G.units.filter(u => !G.collapsed || u.rank < 4).flatMap(u => (!u.group ? [u] : [u, ...(u.open ? u.list.map(ix => ({ group: false, child: u, ix, key: keyOf(ix) })) : [])])))
const projectCounts = list => ({ projects: new Set(list.filter(i => i.project).map(i => i.project.id)).size, folders: new Set(list.filter(i => i.project).map(i => i.path)).size })
const plural = (n, w, many = w + 's') => `${n} ${n === 1 ? w : many}`
const spread = list => { const n = projectCounts(list); return n.folders ? `${plural(n.projects, 'project')} · ${plural(n.folders, 'folder')}` : '' }
function passes(ix) {
  if (nameFilter && !`${ix.id} ${ix.project?.name || ''}`.toLowerCase().includes(nameFilter.toLowerCase())) return false
  const r = rankOf(ix)
  return rowFilter === 'all' || (rowFilter === 'needs' && r >= 1 && r <= 3) || (rowFilter === 'running' && r === 0) || (rowFilter === 'failed' && (r === 1 || r === 2))
}
const countFilter = id => IXS().filter(ix => { const r = rankOf(ix); return id === 'all' || (id === 'needs' && r >= 1 && r <= 3) || (id === 'running' && r === 0) || (id === 'failed' && (r === 1 || r === 2)) }).length
const pathShort = (p, n = 34) => { if (!p) return ''; if (p.length <= n) return p; const k = Math.floor((n - 1) / 3); return p.slice(0, k) + '…' + p.slice(-(n - 1 - k)) }
const tail2 = p => { const s = String(p || '').split('/').filter(Boolean); return s.slice(-2).join('/') }
const ago = iso => { const t = Date.parse(iso); if (!t) return ''; const sec = Math.max(0, (Date.now() - t) / 1000); return sec < 10 ? 'now' : sec < 60 ? Math.floor(sec) + 's' : sec < 3600 ? Math.floor(sec / 60) + 'm' : sec < 86400 ? Math.floor(sec / 3600) + 'h' : Math.floor(sec / 86400) + 'd' }
const lastOf = ix => {
  const js = jobsFor(ix).filter(j => j.finished && !j.dry)
  const j = js[0]
  const st = ix.last_run?.finished || ix.last_index || ''
  if (j && (!st || Date.parse(j.finished) > Date.parse(st))) return { at: j.finished, ok: j.state === 'ok' ? 'ok' : j.state === 'failed' ? 'fail' : 'stop' }
  return { at: st, ok: ix.last_run?.outcome === 'failed' ? 'fail' : ix.last_run?.outcome === 'stopped' ? 'stop' : st ? 'ok' : '' }
}
const dotFor = (kind, label) => h('span', { class: 'bd-dot bd-' + kind, role: 'img', 'aria-label': label, title: label }, kind === 'fail' ? '✕' : '')
const stateKind = ix => (runningOurs(ix) ? 'run' : failedOf(ix) ? 'fail' : ix.state === 'empty' ? 'empty' : workOf(ix) ? 'wait' : 'ok')
const stateWord = { run: 'Running', fail: 'Failing', empty: 'Empty', wait: 'Work waiting', ok: 'Up to date' }
const stateShort = { run: 'running', fail: 'failing', empty: 'empty', wait: 'waiting', ok: 'up to date' }

function barEl(L, running) {
  const t = L.total || 0
  const pct = n => (t ? (n / t) * 100 : 0)
  const seg = (cls, n, min) => (n > 0 ? h('i', { class: cls, style: `flex:${pct(n)} 0 ${min}px` }) : '')
  return h('span', { class: 'bd-bar' + (running ? ' bd-run' : ''), 'aria-hidden': 'true' }, seg('bd-d', L.done, 0), seg('bd-w', L.pending, 5), seg('bd-x', L.failed, 4))
}
function cellText(ix, L, lane, job, hide) {
  const bits = []
  const head = lane === 'read' ? `${fmt(L.head?.total ?? L.total)} ${L.head?.unit || ''}`.trim() : fmt(L.done)
  bits.push(h('b', { class: 'bd-n' }, head))
  if (job) { bits.push(h('span', { class: 'bd-ru' }, 'running')); return bits }
  // failures first: when the cell is narrow the text is cut at the end, and a failure must never be the part that is cut
  if (L.failed && hide !== 'failed') bits.push(h('span', { class: 'bd-fl', title: `${fmt(L.failed)} failed` }, `${fmt(L.failed)} ✕`))
  if (L.pending && hide !== 'pending') bits.push(h('span', { class: 'bd-wt' }, lane === 'read' ? `+${fmt(L.pending)} changed` : `+${fmt(L.pending)} waiting`))
  return bits
}
function cell(ix, lane, label, L) {
  const k = keyOf(ix), job = runningOurs(ix), running = job && laneOfJob(job) === lane
  const act = laneAction(ix, lane)
  const base = { type: 'button', class: 'bd-cell' + (L && !L.off && !L.none && !L.pending && !L.failed && !(runningOurs(ix) && laneOfJob(runningOurs(ix)) === lane) ? ' bd-full' : '') + (sel === k && curs.lane === LANES.findIndex(l => l[0] === lane) ? ' bd-cur' : ''), 'data-cell': `${k}|${lane}`, 'data-l': label, 'data-fid': `cell-${k}-${lane}`, tabindex: sel === k && curs.lane === LANES.findIndex(l => l[0] === lane) ? '0' : '-1' }
  if (!L || L.none) return h('button', { ...base, 'aria-label': `${label}: not part of this plugin`, onclick: () => pickCell(ix, lane) }, h('span', { class: 'bd-na' }, '–'))
  if (L.off) return h('button', { ...base, 'aria-label': `${label}: summaries are off`, title: 'Summaries are off in the configuration of this index.', onclick: () => pickCell(ix, lane) }, h('span', { class: 'bd-off' }, 'off'))
  if (!L.total && !L.head?.total) return h('button', { ...base, 'aria-label': `${label}: nothing indexed yet`, onclick: e => laneClick(ix, lane, e) }, h('span', { class: 'bd-na' }, ix.state === 'empty' ? 'empty' : '0'))
  const verbs = act ? workLabel(ix, act.a, act.args) : null, sp = verbSpec(ix, lane, act, L, running)
  const desc = [lane === 'read' ? `${fmt(L.head?.total)} ${L.head?.unit}` : `${fmt(L.done)} of ${fmt(L.total)} done`, L.pending ? `${fmt(L.pending)} waiting` : '', L.failed ? `${fmt(L.failed)} failed` : '', running ? 'running now' : ''].filter(Boolean).join(', ')
  const tip = (L.stages.length > 1 ? L.stages.map(s => `${s.label}: ${fmt(s.done)} of ${fmt(s.total)}${s.pending ? `, ${fmt(s.pending)} waiting` : ''}${s.failed ? `, ${fmt(s.failed)} failed` : ''}`).join('\n') : desc) + (act ? `\n\n${verbs || act.a.label}: click to open, click again to run${act.a.direct ? '' : ' (needs input)'}` : '')
  return h('button', { ...base, title: tip, 'aria-label': `${label}: ${desc}`, onclick: e => laneClick(ix, lane, e), onkeydown: e => { if (e.key === 'Enter' && e.shiftKey) { e.preventDefault(); e.stopPropagation(); runCell(ix, lane) } } },
    barEl(L, running), h('span', { class: 'bd-nums' }, ...cellText(ix, L, lane, running, sp?.n ? sp.hide : '')), verbEl(sp))
}
// the small outlined button in a lane cell: at rest where work waits, on hover and focus everywhere else
function verbSpec(ix, lane, act, L, running) {
  if (!act || running) return null
  if (lane === 'sum' && lanesOf(ix).embed?.pending) return null   // summaries wait for embedding
  const dots = act.a.direct ? '' : '…'
  if (lane === 'read') return { verb: 'Update', n: L.changed || 0, hide: 'pending', dots }
  if (lane === 'embed') return { verb: 'Embed', n: L.pending || 0, hide: 'pending', dots }
  if (act.args?.retry_failed) return { verb: 'Retry', n: L.failed || 0, hide: 'failed', dots }
  return { verb: 'Summarize', n: L.pending || 0, hide: 'pending', dots }
}
function verbEl(sp) {
  if (!sp) return ''
  const t = sp.n ? `${sp.verb} ${fmt(sp.n)}${sp.dots}${sp.hide === 'failed' ? ' ✕' : ''}` : `${sp.verb}${sp.dots} ▸`
  return h('span', { class: 'bd-verb ' + (sp.n ? 'bd-vrest' : 'bd-vhov'), 'aria-hidden': 'true' }, t)
}
function spark(ix) {
  const a = ix.activity || []
  if (a.length < 2 || !a.some(x => x[1] > 0)) return ''
  const max = Math.max(...a.map(x => x[1])), W = 56, H = 18, bw = W / a.length
  const NS = 'http://www.w3.org/2000/svg'
  const svg = document.createElementNS(NS, 'svg')
  svg.setAttribute('viewBox', `0 0 ${W} ${H}`); svg.setAttribute('class', 'bd-spark'); svg.setAttribute('role', 'img')
  svg.setAttribute('aria-label', `Lines archived per day, last ${a.length} days: ${a.map(x => x[1]).join(', ')}`)
  a.forEach((x, i) => { const r = document.createElementNS(NS, 'rect'); const hh = x[1] ? Math.max(1.5, (x[1] / max) * H) : 0.8; r.setAttribute('x', i * bw + 0.5); r.setAttribute('y', H - hh); r.setAttribute('width', Math.max(1, bw - 1.5)); r.setAttribute('height', hh); svg.append(r) })
  const t = document.createElementNS(NS, 'title'); t.textContent = `Lines archived per day, last ${a.length} days`; svg.append(t)
  return svg
}
function rowEl(ix, child) {
  const k = keyOf(ix), kind = stateKind(ix), L = lanesOf(ix), last = lastOf(ix), job = runningOurs(ix)
  const other = busyElsewhere(ix), settled = rankOf(ix) >= 4
  const why = kind === 'fail' ? ((ix.attention || []).find(a => a.severity === 'high')?.text || ix.last_run?.summary || 'failing') : ''
  const open = () => { SH.mode = 'list'; closeFormOnly(); selectIx(ix, true) }
  return h('div', { class: 'bd-row' + (child ? ' bd-child' : '') + (kind === 'fail' ? ' bd-bad' : '') + (settled ? ' bd-settled' : '') + (sel === k ? ' bd-sel' : '') + (jobSel && JOBS.find(j => j.id === jobSel && `${j.plugin}|${j.path || j.index}` === k) ? ' bd-jobhl' : ''), role: 'row', 'data-key': k, onpointerenter: () => hover(k), onpointerleave: () => hover('') },
    h('div', { class: 'bd-id' },
      h('button', { type: 'button', class: 'bd-name', 'data-fid': 'name-' + k, title: `${ix.id}${ix.path ? '\n' + ix.path : ''}\n${stateWord[kind]}`, 'aria-label': `${ix.id}, ${stateWord[kind]}: show its commands`, onclick: open },
        dotFor(kind, stateWord[kind]), h('span', { class: 'bd-nm' }, ix.id), spark(ix) ? h('span', { class: 'bd-sp' }, spark(ix)) : ''),
      child ? h('div', { class: 'bd-sub' }, ix.project.copy) : ''),
    ...LANES.map(([id, label]) => cell(ix, id, label, L[id])),
    h('div', { class: 'bd-last' }, job ? h('span', { class: 'bd-ru' }, h('span', { 'data-elapsed': job.started }, clock(Date.now() - Date.parse(job.started)))) : other.length ? h('span', { class: 'bd-ru' }, 'running') : last.at ? [h('span', { class: 'bd-ago', title: last.at }, ago(last.at)), dotFor(last.ok === 'ok' ? 'ok' : last.ok === 'fail' ? 'fail' : 'stop', last.ok === 'ok' ? 'last run finished' : last.ok === 'fail' ? 'last run failed' : 'last run stopped')] : h('span', { class: 'bd-na' }, 'never')),
    h('div', { class: 'bd-act' }, rowBtn(ix, job), h('button', { type: 'button', class: 'bd-chev', 'data-fid': 'chev-' + k, 'aria-label': `Commands of ${ix.id}`, title: 'All commands of this index', onclick: open }, h('span', { class: 'bd-cl' }, 'Commands'), h('span', { 'aria-hidden': 'true' }, '›'))),
    job ? h('div', { class: 'bd-line bd-tailrow mono', 'data-tailrow': job.id, title: 'Last line of output' }, tailLast(job.id)) : why ? h('div', { class: 'bd-line bd-why', title: why }, why) : '')
}
// one row for the copies of a project: the sums of their stages and the worst of their states
function sumLane(list, lane) {
  const all = list.map(ix => lanesOf(ix)[lane]).filter(Boolean)
  const have = all.filter(L => !L.off && !L.none)
  if (!have.length) return all.some(L => L.off) ? { off: true } : null
  const add = k => have.reduce((n, L) => n + (L[k] || 0), 0)
  return { total: add('total'), done: add('done'), pending: add('pending'), failed: add('failed'), head: { total: have.reduce((n, L) => n + (L.head?.total ?? L.total ?? 0), 0), unit: have[0].head?.unit || 'items' } }
}
function projectCell(u, lane, label) {
  const L = sumLane(u.list, lane), running = u.list.some(ix => { const j = runningOurs(ix); return j && laneOfJob(j) === lane })
  const base = { type: 'button', class: 'bd-cell' + (L && !L.off && !L.pending && !L.failed && !running ? ' bd-full' : ''), 'data-l': label, 'data-fid': `cell-${u.key}-${lane}`, tabindex: '-1', onclick: () => pickProject(u) }
  if (!L) return h('button', { ...base, 'aria-label': `${label}: not part of this plugin` }, h('span', { class: 'bd-na' }, '–'))
  if (L.off) return h('button', { ...base, 'aria-label': `${label}: summaries are off` }, h('span', { class: 'bd-off' }, 'off'))
  const text = [lane === 'read' ? `${fmt(L.head.total)} ${L.head.unit}` : `${fmt(L.done)} of ${fmt(L.total)} done`, L.pending ? `${fmt(L.pending)} waiting` : '', L.failed ? `${fmt(L.failed)} failed` : '', running ? 'running now' : ''].filter(Boolean).join(', ')
  return h('button', { ...base, title: text, 'aria-label': `${label}, all copies: ${text}` }, barEl(L, running), h('span', { class: 'bd-nums' }, ...cellText({}, L, lane, running, '')))
}
const projectKind = u => ['run', 'fail', 'wait', 'ok', 'empty'].find(k => u.list.some(ix => stateKind(ix) === k)) || 'ok'
const copyCount = u => (u.list.length === u.all.length ? plural(u.all.length, 'copy', 'copies') : `${u.list.length} of ${u.all.length} copies`)
function pickProject(u) {
  const open = !u.open
  sel = u.key; store.set('ixs-sel', sel); PANEL = null; SH.mode = 'list'
  toggleProject(u, open)
}
function projectRow(u) {
  const kind = projectKind(u), running = u.list.some(ix => runningOurs(ix) || busyElsewhere(ix).length)
  const last = u.list.map(lastOf).filter(x => x.at).sort((a, b) => Date.parse(b.at) - Date.parse(a.at))[0]
  const bad = u.list.filter(failedOf)
  const flip = () => pickProject(u)
  return h('div', { class: 'bd-row bd-proj' + (kind === 'fail' ? ' bd-bad' : '') + (u.rank >= 4 ? ' bd-settled' : '') + (sel === u.key ? ' bd-sel' : ''), role: 'row', 'data-key': u.key },
    h('div', { class: 'bd-id' },
      h('button', { type: 'button', class: 'bd-name', 'data-fid': 'name-' + u.key, 'aria-expanded': String(u.open), title: `${u.name}, ${copyCount(u)}\n${stateWord[kind]}`, 'aria-label': `${u.name}, ${copyCount(u)}, ${stateWord[kind]}`, onclick: flip },
        h('span', { class: 'bd-tw', 'aria-hidden': 'true' }, u.open ? '▾' : '▸'), dotFor(kind, stateWord[kind]), h('span', { class: 'bd-nm' }, u.name)),
      h('div', { class: 'bd-sub' }, copyCount(u))),
    ...LANES.map(([id, label]) => projectCell(u, id, label)),
    h('div', { class: 'bd-last' }, running ? h('span', { class: 'bd-ru' }, 'running') : last ? [h('span', { class: 'bd-ago', title: last.at }, ago(last.at)), dotFor(last.ok === 'ok' ? 'ok' : last.ok === 'fail' ? 'fail' : 'stop', 'newest run of the copies')] : h('span', { class: 'bd-na' }, 'never')),
    h('div', { class: 'bd-act' }, h('button', { type: 'button', class: 'bd-chev', 'data-fid': 'chev-' + u.key, 'aria-label': `${u.open ? 'Hide' : 'Show'} the copies of ${u.name}`, onclick: flip }, h('span', { class: 'bd-cl' }, u.open ? 'Hide' : 'Copies'), h('span', { 'aria-hidden': 'true' }, u.open ? '⌄' : '›'))),
    bad.length && !u.open ? h('div', { class: 'bd-line bd-why' }, `Failing: ${bad.map(i => i.id).join(', ')}`) : '')
}
// the button at the end of a row: Update, or Stop while its job runs and may be stopped
function rowBtn(ix, job) {
  const k = keyOf(ix)
  if (job) {
    if (job.stoppable) return h('button', { type: 'button', class: 'bd-ab bd-abstop', 'data-fid': 'rowstop-' + k, title: `Stop ${actionLabel(ix, job.action).toLowerCase()} on ${ix.id}. Nothing is lost.`, onclick: () => stopJob(job.id) }, 'Stop')
    return h('span', { class: 'bd-ab bd-abrun', title: 'This step cannot be stopped from here.' }, 'Running')
  }
  if (busyElsewhere(ix).length) return h('span', { class: 'bd-ab bd-abrun', title: 'Another process is running on this index.' }, 'Busy')
  const act = laneAction(ix, 'read')
  if (!act) return h('span', {})
  const what = workLabel(ix, act.a)
  return h('button', { type: 'button', class: 'bd-ab', 'data-fid': 'upd-' + k, title: what || `Update ${ix.id}: nothing changed on disk`, 'aria-label': `Update ${ix.id}${what ? ': ' + what : ''}`, onclick: () => { if (act.a.direct) runCell(ix, 'read'); else openAction(ix, act.a, act.args, act.key) } }, act.a.direct ? 'Update' : 'Update…')
}
function hover(k) { hlKey = k; applyHl() }
function applyHl() {
  for (const r of $$('.bd-row')) r.classList.toggle('bd-hot', !!hlKey && r.dataset.key === hlKey)
  const tl = $('#bd-runs svg')
  if (tl) { tl.classList.toggle('bd-focus', !!hlKey); for (const b of $$('.bd-bar-j', tl)) b.classList.toggle('bd-on', b.dataset.ix === hlKey) }
}

// the last lines of each running job's output (the row shows the last one, the sheet shows several)
const TAIL = {}
const cleanLog = t => t.replace(/\x1b\[[0-9;?]*[A-Za-z]/g, '').replace(/\r\n/g, '\n').replace(/\r/g, '\n')
const tailLines = id => (TAIL[id]?.buf || '').split('\n').filter(l => l.trim())
const tailLast = id => tailLines(id).slice(-1)[0] || ''
async function pullTails() {
  for (const j of JOBS.filter(x => x.state === 'running')) {
    const t = TAIL[j.id] ||= { off: 0, buf: '', busy: false }
    if (t.busy) continue
    t.busy = true
    try {
      const r = await api(`/api/jobs/${j.id}/log?from=${t.off}`)
      if (r.ok) { t.buf = (t.buf + cleanLog(r.body.text || '')).slice(-8000); t.off = r.body.next }
    } finally { t.busy = false }
  }
  paintTails()
}
function paintTails() {
  for (const el of $$('[data-tailrow]')) { const v = tailLast(el.dataset.tailrow); if (el.textContent !== v) el.textContent = v }
  for (const el of $$('pre[data-tail]')) { const v = tailLines(el.dataset.tail).slice(-8).join('\n'); if (el.textContent !== v) { el.textContent = v; el.scrollTop = el.scrollHeight } }
}

// ---- selecting, opening, running -------------------------------------------------------------------------------------
function selectIx(ix, open) {
  sel = keyOf(ix); store.set('ixs-sel', sel)
  if (open) SH.open = true
  renderSwitch(true); writeHash()
}
function pickCell(ix, lane) { curs.lane = LANES.findIndex(l => l[0] === lane); closeFormOnly(); SH.mode = 'list'; selectIx(ix, true) }
function closeFormOnly() { PANEL = null }
function laneClick(ix, lane, e) {
  const act = laneAction(ix, lane), k = keyOf(ix)
  curs.lane = LANES.findIndex(l => l[0] === lane)
  if (!act) { pickCell(ix, lane); return }
  if (e?.shiftKey && act.a.direct) { runCell(ix, lane); return }
  if (PANEL?.k === k && PANEL.id === act.a.id && PANEL.pk === act.key && SH.mode === 'form' && act.a.direct && !runningOurs(ix)) { runCell(ix, lane); return }
  openAction(ix, act.a, act.args, act.key)
}
async function runCell(ix, lane) {
  const act = laneAction(ix, lane)
  if (!act || !act.a.direct) return
  if (runningOurs(ix)) { say(`A job is already running on ${ix.id}.`, true); return }
  const guard = act.a.id === 'summarize' && lanesOf(ix).embed?.pending
  if (guard) { say(`Embed the ${fmt(lanesOf(ix).embed.pending)} waiting ${unitOf(lanesOf(ix).embed)} first: summaries wait for embedding.`, true); return }
  const job = await runAction(ix, act.a.id, { args: act.args })
  if (job) { closeFormOnly(); SH.mode = 'list'; jobSel = job.id; renderSwitch(true); writeHash() }
}
async function runDirect(ix, a) {
  if (runningOurs(ix)) { say(`A job is already running on ${ix.id}.`, true); return }
  if (a.id === 'summarize' && lanesOf(ix).embed?.pending) { say(`Embed the ${fmt(lanesOf(ix).embed.pending)} waiting ${unitOf(lanesOf(ix).embed)} first: summaries wait for embedding.`, true); return }
  const job = await runAction(ix, a.id, { args: {} })
  if (job) { closeFormOnly(); SH.mode = 'list'; sel = keyOf(ix); jobSel = job.id; renderSwitch(true); writeHash() }
}
function openAction(ix, a, args, pk) {
  const k = keyOf(ix)
  if (PANEL?.k === k && PANEL.id === a.id && PANEL.pk === (pk || a.id)) { SH.open = true; sel = k; renderSwitch(true); return }
  sel = k; store.set('ixs-sel', k)
  PANEL = { k, id: a.id, pk: pk || a.id, el: panelFor(ix, a, args || {}) }
  SH.mode = 'form'; SH.open = true
  renderSwitch(true); writeHash()
  PANEL.el.querySelector('input,select,button')?.focus({ preventScroll: true })
}
function closePanel() {
  const p = PANEL; PANEL = null; SH.mode = 'list'
  renderSwitch(true); writeHash()
  if (p) $(`[data-fid="${CSS.escape(`cmd-${p.k}-${p.id}`)}"]`)?.focus({ preventScroll: true })
}

// The options, the exact command, what it does, and (when asked for) the dry run, confirmation and passphrase.
function panelFor(ix, a, preset = {}) {
  const fid = n => `p-${keyOf(ix)}-${a.id}-${n}`
  const values = { ...preset }
  let pre = null, seq = 0, dryJob = '', dryState = '', shown = null, wait = 0
  const danger = a.group === 'danger'
  const cmd = h('code', {}, '…')
  const copyBtn = h('button', { class: 'ix-b ix-small', type: 'button', 'data-fid': fid('copy'), onclick: e => copy(pre?.command || '', e.target) }, 'Copy')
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
  const runText = () => (danger ? `Run ${a.label.toLowerCase()}` : workLabel(ix, a, argsNow()) || `Run ${a.label.toLowerCase()}`)
  function gate() { const w = why(); runBtn.setAttribute('aria-disabled', w ? 'true' : 'false'); runBtn.textContent = runText(); reason.textContent = w && w !== 'not ready' ? w : '' }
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
    dryJob = job.id; dryState = 'running'; dryText.hidden = false; dryText.textContent = `Dry run running: ${job.argv}. Its output is in the log below the board.`
    gate()
  }
  const changed = () => { seq++; pre = null; gate(); clearTimeout(wait); wait = setTimeout(preview, 250) }
  const fields = a.args.map(g => {
    if (g.type === 'bool') return h('label', { class: 'chk' }, h('input', { type: 'checkbox', 'data-fid': fid(g.name), checked: values[g.name] ? true : null, onchange: e => { values[g.name] = e.target.checked; changed() } }), g.label)
    if (g.type === 'enum') return h('label', {}, g.label, h('select', { 'data-fid': fid(g.name), onchange: e => { values[g.name] = e.target.value; changed() } }, ...g.values.map(x => h('option', { value: x, selected: values[g.name] === x ? true : null }, x))))
    return h('label', {}, g.label + (g.required ? ' (required)' : ''), h('input', { type: g.type === 'int' ? 'number' : 'text', min: g.min, max: g.max, inputmode: g.type === 'int' ? 'numeric' : null, 'data-fid': fid(g.name), autocomplete: 'off', spellcheck: 'false', value: values[g.name] ?? null, oninput: e => { values[g.name] = e.target.value; changed() } }))
  })
  const submit = async e => {
    e.preventDefault()
    if (JSON.stringify(argsNow()) !== shown) { clearTimeout(wait); await preview() }
    const w = why()
    if (w) { if (w !== 'not ready') say(w, true); return }
    const send = { args: argsNow(), ...(pre.confirm ? { confirm: confirm.value } : {}), ...(pre.secret && s1.value ? { secret: s1.value, ...(pre.secret.repeat ? { secret_repeat: s2.value } : {}) } : {}) }
    s1.value = ''; s2.value = ''
    const job = await runAction(ix, a.id, send)
    if (job) { jobSel = job.id; closePanel() }
    else gate()
  }
  const el = h('form', { class: 'ix-panel fade' + (danger ? ' ix-hot' : ''), 'aria-label': `${a.label} on ${ix.id}`, novalidate: true, onsubmit: submit, onkeydown: e => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); closePanel() } } },
    h('div', {}, h('h3', {}, a.label), h('p', { class: 'mut' }, a.help)),
    ...fields,
    h('div', {}, h('div', { class: 'sm mut' }, 'Exact command'), h('div', { class: 'ix-cmd' }, cmd, copyBtn)),
    note, err, confirmRow, s1Row, s2Row, sNote, dryText,
    h('div', { class: 'ix-row' }, runBtn, dryBtn, h('button', { class: 'ix-b', type: 'button', 'data-fid': fid('cancel'), onclick: closePanel }, 'Cancel')),
    reason)
  el.update = () => {
    const j = dryJob && JOBS.find(x => x.id === dryJob)
    if (j && j.state !== dryState) { dryState = j.state; dryText.textContent = `Dry run ${j.state === 'ok' ? 'finished' : j.state}: ${j.argv}. ${j.state === 'ok' ? 'Read its output in the log, then run.' : 'See the log.'}` }
    gate()
  }
  gate(); preview()
  return el
}

// ---- the sheet -------------------------------------------------------------------------------------------------------
// the action a suggested command line stands for ("session-index summarize --retry-failed" -> summarize)
function fixFor(ix, command) {
  const c = catFor(ix)
  if (!c?.available || !command) return null
  const words = command.trim().split(/\s+/).slice(1).filter(w => !w.startsWith('-')).slice(0, 2)
  const two = words.slice(0, 2).join('-'), one = words[0]
  const a = c.actions.find(x => x.id === two) || c.actions.find(x => x.id === one)
  if (!a) return null
  const args = {}
  if (/--retry-failed\b/.test(command) && a.args.some(g => g.name === 'retry_failed')) args.retry_failed = true
  return { a, args }
}
// summarize waits while chunks wait for embedding (the server refuses it too)
const blocked = (ix, a) => (a.id === 'summarize' && lanesOf(ix).embed?.pending ? `Embed the ${fmt(lanesOf(ix).embed.pending)} waiting ${unitOf(lanesOf(ix).embed)} first: summaries wait for embedding.` : '')
function attentionBlock(ix) {
  const att = ix.attention || []
  if (!att.length) return ''
  return h('section', { class: 'bs-sec' }, h('h4', { class: 'bs-h' }, `Needs attention · ${att.length}`),
    h('ul', { class: 'bs-att' }, ...att.map(a => {
      const f = fixFor(ix, a.command)
      const label = f ? (f.a.group === 'danger' ? `${f.a.label}…` : workLabel(ix, f.a, f.args) || f.a.label + (f.a.panel ? '…' : '')) : ''
      return h('li', { class: 'bs-a bs-' + a.severity },
        h('span', { class: 'bs-sev' }, a.severity === 'high' ? '✕ ' : '', a.severity), h('span', { class: 'bs-t' }, a.text),
        h('span', { class: 'bs-fix' }, f ? h('button', { type: 'button', class: 'ix-b ix-small' + (f.a.group === 'danger' ? ' ix-red' : ''), 'aria-disabled': blocked(ix, f.a) ? 'true' : null, title: blocked(ix, f.a) || f.a.help, onclick: () => { const b = blocked(ix, f.a); if (b) say(b, true); else if (f.a.direct && !f.a.panel) runAction(ix, f.a.id, { args: f.args }); else openAction(ix, f.a, f.args) } }, label) : '',
          a.command ? h('button', { type: 'button', class: 'ix-b ix-small', onclick: e => copy(a.command, e.target), title: a.command }, 'Copy command') : ''))
    })))
}
function commandList(ix) {
  const c = catFor(ix)
  if (!c) return h('p', { class: 'mut' }, 'Reading the commands…')
  if (!c.available) return h('p', { class: 'mut' }, 'Not available: the plugin did not answer.')
  const frag = h('div', { class: 'bs-cmds' }), seenCmd = new Set()   // two entries that build the same command line: the routine one stays
  for (const [g, title] of GROUPS) {
    const list = c.actions.filter(a => a.group === g && !(a.cmd && seenCmd.has(a.cmd)))
    for (const a of list) if (a.cmd) seenCmd.add(a.cmd)
    if (!list.length) continue
    frag.append(h('div', { class: 'bs-grp' + (g === 'danger' ? ' bs-dg' : ''), 'data-g': g }, title),
      ...list.map(a => {
        const cmdline = a.cmd || `${ix.plugin} … (needs input)`
        const hint = hintFor(ix, a)
        const kindB = g === 'danger' ? 'confirm' : a.direct ? 'run' : 'opts', words = { confirm: 'Confirm…', run: 'Run', opts: 'Options…' }[kindB]
        return h('div', { class: 'bs-r' + (g === 'danger' ? ' bs-dg' : ''), 'data-t': `${a.label} ${a.help} ${a.cmd || ''}`.toLowerCase(), 'data-g': g },
          h('button', { type: 'button', class: 'bs-c', 'data-fid': `cmd-${keyOf(ix)}-${a.id}`, onclick: () => openAction(ix, a, {}, a.id) },
            h('span', { class: 'bs-l' }, h('b', {}, a.label + (a.panel ? '…' : '')), hint ? h('span', { class: 'bs-hint' }, hint) : ''), h('span', { class: 'bs-e' }, a.help), h('code', { class: 'bs-m' }, cmdline)),
          h('button', { type: 'button', class: 'bs-b bs-b-' + kindB, 'data-fid': `go-${keyOf(ix)}-${a.id}`, 'aria-label': `${words.replace('…', '')} ${a.label}`, title: kindB === 'run' ? `Runs ${cmdline} now` : kindB === 'confirm' ? 'Opens the form: you confirm by typing the index name' : 'Opens the form with the options', onclick: () => (kindB === 'run' ? runDirect(ix, a) : openAction(ix, a, {}, a.id)) }, words))
      }))
  }
  if (c.terminal.length) frag.append(h('div', { class: 'bs-grp bs-dg' }, 'Run in a terminal'), ...c.terminal.map(r => h('div', { class: 'bs-term' }, h('div', { class: 'ix-cmd' }, h('code', {}, r.command), h('button', { class: 'ix-b ix-small', type: 'button', onclick: e => copy(r.command, e.target) }, 'Copy')), h('p', { class: 'sm mut' }, `No button: it ${r.why}.`))))
  return frag
}
function applyCmdFilter() {
  const q = cmdFilter.trim().toLowerCase(), box = $('.bs-cmds')
  if (!box) return
  const seen = {}
  for (const b of $$('.bs-r', box)) { const on = !q || b.dataset.t.includes(q); b.hidden = !on; if (on) seen[b.dataset.g] = true }
  for (const g of $$('.bs-grp[data-g]', box)) g.hidden = !seen[g.dataset.g]
  const none = $('.bs-none', box.parentElement)
  if (none) none.hidden = !q || Object.keys(seen).length > 0
}
let sheetSig = '', headSig = '', bodySig = ''
// The header and the body are rebuilt apart: while a run form is open, a refresh of the status only touches the header, so what is typed,
// the focus and the scroll position of the form stay.
function renderSheet() {
  const root = $('#bd-sheet'), ix = sheetIx()
  if (!root) return
  root.classList.toggle('bs-open', SH.open)
  $('#bd-back')?.toggleAttribute('hidden', !SH.open)
  const proj = projectAt(sel)
  if (proj) { projectSheet(root, proj); return }
  if (!ix) { sheetSig = 'none'; headSig = bodySig = ''; root.replaceChildren(h('p', { class: 'mut' }, 'No index to show.')); return }
  if (!$('.bs-body', root)) { root.replaceChildren(h('div', { id: 'bs-hh' }), h('div', { class: 'bs-body', id: 'bs-bb' })); headSig = bodySig = '' }
  const k = keyOf(ix), form = SH.mode === 'form' && PANEL?.k === k
  const plug = DATA.plugins.find(p => p.name === ix.plugin)
  const kind = stateKind(ix), job = runningOurs(ix)
  const hs = JSON.stringify([k, kind, stateLine(ix), job?.id || '', job?.stoppable, plug?.version])
  if (hs !== headSig) {
    headSig = hs
    $('#bs-hh', root).replaceChildren(h('header', { class: 'bs-head' },
      h('div', { class: 'bs-top' }, h('h2', { class: 'bs-title' }, dotFor(kind, stateWord[kind]), ix.id), h('button', { type: 'button', class: 'bs-x', 'data-fid': 'sheet-close', 'aria-label': 'Close the commands', onclick: () => { SH.open = false; PANEL = null; SH.mode = 'list'; renderSwitch(true); writeHash() } }, '✕')),
      h('div', { class: 'bs-meta' }, `${ix.plugin} ${plug?.version || ''}`, ix.path ? h('span', { class: 'bs-path', title: ix.path }, pathShort(ix.path, 40)) : ''),
      h('p', { class: 'bs-state' }, h('b', {}, stateWord[kind] + '. '), stateLine(ix)),
      job ? runBlock(job, ix) : ''))
    paintTails()
  }
  const bs = JSON.stringify(form ? [k, 'form', PANEL.id, PANEL.pk] : [k, 'list', ix.attention, ix.stages, ix.counts?.files_modified, catFor(ix)?.available, !!CAT, !!job])
  if (bs !== bodySig) {
    bodySig = bs
    const body = $('.bs-body', root)
    const keep = body.scrollTop, ae = document.activeElement, focus = ae?.closest?.('#bd-sheet') ? ae.dataset?.fid : '', caret = ae?.selectionStart
    let kids
    if (form) kids = [h('button', { type: 'button', class: 'bs-back', 'data-fid': 'sheet-back', onclick: closePanel }, '‹ Commands'), PANEL.el]
    else kids = [attentionBlock(ix), h('section', { class: 'bs-sec' }, h('div', { class: 'bs-hrow' }, h('h4', { class: 'bs-h' }, 'Commands'),
      h('input', { type: 'search', class: 'bs-f', 'data-fid': 'cmd-filter', placeholder: 'Filter  /', 'aria-label': 'Filter the commands', value: cmdFilter, autocomplete: 'off', spellcheck: 'false', oninput: e => { cmdFilter = e.target.value; applyCmdFilter() }, onkeydown: e => { if (e.key === 'Escape') { e.stopPropagation(); if (cmdFilter) { cmdFilter = ''; e.target.value = ''; applyCmdFilter() } else e.target.blur() } } })),
      commandList(ix), h('p', { class: 'mut bs-none', hidden: true }, 'No command matches.'))]
    body.replaceChildren(...kids)
    body.scrollTop = keep
    applyCmdFilter()
    if (focus) { const el = $(`[data-fid="${CSS.escape(focus)}"]`, root); if (el) { el.focus({ preventScroll: true }); try { if (caret != null) el.setSelectionRange(caret, caret) } catch (e) { /* not text */ } } }
  }
  PANEL?.el.update()
}
function projectSheet(root, u) {
  if (!$('.bs-body', root)) { root.replaceChildren(h('div', { id: 'bs-hh' }), h('div', { class: 'bs-body', id: 'bs-bb' })); headSig = bodySig = '' }
  u.list = u.all.slice().sort(byRank)
  const kind = projectKind(u)
  const hs = JSON.stringify([u.key, kind, u.all.length])
  if (hs !== headSig) {
    headSig = hs
    $('#bs-hh', root).replaceChildren(h('header', { class: 'bs-head' },
      h('div', { class: 'bs-top' }, h('h2', { class: 'bs-title' }, dotFor(kind, stateWord[kind]), u.name), h('button', { type: 'button', class: 'bs-x', 'data-fid': 'sheet-close', 'aria-label': 'Close', onclick: () => { SH.open = false; renderSwitch(true); writeHash() } }, '✕')),
      h('div', { class: 'bs-meta' }, `${u.pn} · ${plural(u.all.length, 'copy', 'copies')}`),
      h('p', { class: 'bs-state' }, 'Pick a copy to see its commands.')))
  }
  const bs = JSON.stringify([u.key, u.list.map(ix => [keyOf(ix), stateKind(ix), stateLine(ix), ix.project.copy])])
  if (bs !== bodySig) {
    bodySig = bs
    $('.bs-body', root).replaceChildren(...u.list.map(ix => h('button', { type: 'button', class: 'bs-copy', 'data-fid': 'copy-' + keyOf(ix), onclick: () => { SH.mode = 'list'; closeFormOnly(); selectIx(ix, true) } },
      h('span', { class: 'bs-l' }, dotFor(stateKind(ix), stateWord[stateKind(ix)]), h('b', {}, ix.id), h('span', { class: 'bs-e' }, ix.project.copy)), h('span', { class: 'bs-m mono' }, pathShort(ix.path, 46)), h('span', { class: 'bs-e' }, stateLine(ix)))))
  }
}
// what is running on the index, with the way to stop it (absent where stopping is unsafe)
function runBlock(j, ix) {
  return h('div', { class: 'bs-run' }, h('span', { class: 'bd-ru' }, `${actionLabel(ix, j.action)} `, h('span', { 'data-elapsed': j.started, class: 'mono' }, clock(Date.now() - Date.parse(j.started)))),
    j.stoppable ? h('button', { class: 'ix-b ix-small ix-red', type: 'button', 'data-fid': 'sheet-stop-' + j.id, title: 'Stops this job. Nothing is lost: what it finished stays, and it can run again.', onclick: () => stopJob(j.id) }, 'Stop job · nothing is lost') : h('span', { class: 'sm mut' }, 'Cannot be stopped: interrupting it is unsafe.'),
    h('pre', { class: 'bs-tail', 'data-tail': j.id, 'aria-label': 'Live output of the running job', tabindex: '0' }, tailLines(j.id).slice(-8).join('\n')))
}
// One plain sentence about the index: what is happening, else what is wrong, else that all is well.
function stateLine(ix) {
  const j = runningOurs(ix)
  if (j) return `${actionLabel(ix, j.action)} is running.`
  const ext = busyElsewhere(ix)
  if (ext.length) return `A run started elsewhere is going (${ext.map(e => e.job || 'run').join(', ')}).`
  const L = lanesOf(ix)
  if (ix.state === 'empty') return 'Nothing is indexed yet.'
  const bits = []
  if (L.read?.changed) bits.push(`${noun(L.read.changed, 'files')} changed since the last run`)
  if (L.embed?.pending) bits.push(`${noun(L.embed.pending, unitOf(L.embed))} wait for embedding`)
  if (L.sum?.pending) bits.push(`${fmt(L.sum.pending)} wait for a summary`)
  if (failedItems(ix)) bits.push(`${fmt(failedItems(ix))} failed`)
  if (bits.length) return bits.join('; ') + '.'
  const when = ix.last_run?.finished || ix.last_index
  return when ? `Nothing waits. Last run ${rel(when)}.` : 'No problem reported.'
}
const actionLabel = (ix, id) => catFor(ix)?.actions.find(x => x.id === id)?.label || id

// ---- runs: timeline and log ------------------------------------------------------------------------------------------
const JCOL = { ok: 'var(--teal)', failed: 'var(--red)', stopped: 'var(--mut)', running: 'var(--teal)' }
const BLOG = logView('bl-')
let tipEl = null
function tip(e, j) {
  if (!tipEl) { tipEl = h('div', { class: 'bd-tip', role: 'tooltip' }); document.body.append(tipEl) }
  if (!j) { tipEl.hidden = true; return }
  const took = (j.finished ? Date.parse(j.finished) : Date.now()) - Date.parse(j.started)
  tipEl.replaceChildren(h('b', {}, `${j.id} · ${j.action}${j.dry ? ' (dry run)' : ''}`), h('div', {}, `${j.index} · ${j.state}`), h('div', {}, `${dur(took)} · ${j.exit == null ? 'exit –' : j.signal ? j.signal : 'exit ' + j.exit}`), h('div', { class: 'mut' }, hms(j.started)))
  tipEl.hidden = false
  const r = e.target.getBoundingClientRect()
  tipEl.style.left = Math.min(innerWidth - tipEl.offsetWidth - 8, Math.max(8, r.left + r.width / 2 - tipEl.offsetWidth / 2)) + 'px'
  tipEl.style.top = Math.max(8, r.top - tipEl.offsetHeight - 8) + 'px'
}
function pickJob(id) { jobSel = id; const j = JOBS.find(x => x.id === id); if (j) { const ix = IXS().find(i => keyOf(i) === `${j.plugin}|${j.path || j.index}`); if (ix) { sel = keyOf(ix); curs.lane = LANES.findIndex(l => l[0] === laneOfJob(j)) } } renderSwitch(true) }
let runsSig = ''
function renderRuns(force) {
  const host = $('#bd-runs'), logHost = $('#bd-log')
  if (!host) return
  const running = JOBS.filter(j => j.state === 'running')
  const sig = JSON.stringify([JOBS.map(j => [j.id, j.state, j.finished]), jobSel, innerWidth, sel, running.length ? Math.floor(Date.now() / 2000) : Math.floor(Date.now() / 30000)])
  if (!force && sig === runsSig) return
  runsSig = sig
  tip(null, null)
  if (!JOBS.length) { host.replaceChildren(h('p', { class: 'bd-quiet' }, 'Nothing has run in this session.')); logHost.replaceChildren(); logHost.hidden = true; return }
  if (!jobSel || !JOBS.some(j => j.id === jobSel)) jobSel = (running[running.length - 1] || JOBS[JOBS.length - 1]).id
  const now = Date.now(), lanes = [...new Set(JOBS.map(j => `${j.plugin}|${j.path || j.index}`))]
  const laneName = l => { const j = JOBS.find(x => `${x.plugin}|${x.path || x.index}` === l); return lanes.filter(m => m.endsWith('|') ? false : JOBS.find(x => `${x.plugin}|${x.path || x.index}` === m).index === j.index).length > 1 ? `${j.index} · ${j.plugin.replace('-index', '')}` : j.index }
  const kids = []
  if (innerWidth <= 640) {
    kids.push(h('ul', { class: 'bd-rl' }, ...JOBS.slice().reverse().slice(0, 8).map(j => h('li', {}, h('button', { type: 'button', class: 'bd-rb' + (j.id === jobSel ? ' bd-on' : ''), 'data-fid': 'run-' + j.id, onclick: () => pickJob(j.id) }, h('span', { class: 'bd-jd', style: `background:${JCOL[j.state] || 'var(--mut)'}` }, ''), h('b', {}, `${j.action}${j.dry ? ' (dry)' : ''}`), h('span', {}, ` ${j.index}`), h('span', { class: 'mut' }, ` · ${j.state === 'failed' ? '✕ failed' : j.state} · ${dur((j.finished ? Date.parse(j.finished) : now) - Date.parse(j.started))}`))))))
  } else {
    const W = Math.max(320, Math.min(1320, host.clientWidth || 800)), ml = W < 700 ? 96 : 150, mr = 14, lh = 28, H = lanes.length * lh + 28
    const t0 = Math.min(...JOBS.map(j => Date.parse(j.started)))
    const hi = Math.max(now, ...JOBS.map(j => (j.finished ? Date.parse(j.finished) : now)))
    const span = Math.max(15 * 60e3, hi - t0 + 30e3)
    const dom0 = hi - Math.max(span, 15 * 60e3) + 20e3
    const x = d3.scaleTime().domain([new Date(Math.min(t0 - 20e3, dom0)), new Date(hi + 20e3)]).range([ml, W - mr])
    const svg = d3.create('svg').attr('viewBox', `0 0 ${W} ${H}`).attr('class', 'bd-svg').attr('role', 'group').attr('aria-label', 'Jobs of this server session on one time axis, one lane per index')
    const defs = svg.append('defs'), pat = defs.append('pattern').attr('id', 'bd-stripe').attr('width', 6).attr('height', 6).attr('patternUnits', 'userSpaceOnUse').attr('patternTransform', 'rotate(45)')
    pat.append('rect').attr('width', 6).attr('height', 6).attr('fill', 'var(--teal2)'); pat.append('rect').attr('width', 3).attr('height', 6).attr('fill', 'var(--teal)')
    lanes.forEach((l, i) => {
      svg.append('line').attr('x1', ml).attr('x2', W - mr).attr('y1', i * lh + lh - 1).attr('y2', i * lh + lh - 1).attr('stroke', 'var(--rule)')
      const n = laneName(l)
      svg.append('text').attr('x', 0).attr('y', i * lh + 18).attr('class', 'bd-lt').text(n.length > ml / 8 ? n.slice(0, Math.floor(ml / 8) - 1) + '…' : n).append('title').text(l.split('|')[1])
    })
    svg.append('g').attr('transform', `translate(0,${lanes.length * lh + 2})`).call(d3.axisBottom(x).ticks(Math.max(2, Math.floor((W - ml - mr) / 120))).tickFormat(d3.timeFormat('%H:%M')).tickSizeOuter(0)).call(g => { g.select('.domain').attr('stroke', 'var(--rule2)'); g.selectAll('line').attr('stroke', 'var(--rule2)'); g.selectAll('text').attr('class', 'bd-ax') })
    JOBS.forEach(j => {
      const k = `${j.plugin}|${j.path || j.index}`, i = lanes.indexOf(k), a = x(Date.parse(j.started)), b = x(j.finished ? Date.parse(j.finished) : now), w = Math.max(5, b - a)
      const g = svg.append('rect').attr('class', 'bd-bar-j' + (j.id === jobSel ? ' bd-pick' : '')).attr('data-ix', k).attr('data-fid', 'bar-' + j.id).attr('x', a).attr('y', i * lh + 5).attr('width', w).attr('height', 15).attr('rx', 2)
        .attr('fill', j.state === 'running' ? 'url(#bd-stripe)' : JCOL[j.state] || 'var(--mut)').attr('tabindex', 0).attr('role', 'button').attr('aria-label', `${j.id} ${j.action} on ${j.index}, ${j.state}${j.id === jobSel ? ', open' : ''}`)
        .on('click', () => pickJob(j.id)).on('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); pickJob(j.id) } })
        .on('pointerenter', e => tip(e, j)).on('pointerleave', () => tip(null, null)).on('focus', e => tip(e, j)).on('blur', () => tip(null, null))
      if (j.state === 'failed') svg.append('text').attr('x', a + w + 3).attr('y', i * lh + 17).attr('class', 'bd-xm').text('✕')
    })
    svg.append('line').attr('class', 'bd-now').attr('x1', x(now)).attr('x2', x(now)).attr('y1', 0).attr('y2', lanes.length * lh + 2)
    kids.push(svg.node())
  }
  host.replaceChildren(h('div', { class: 'bd-hd' }, h('span', { class: 'bd-cap' }, 'Runs'), h('span', { class: 'bd-leg' }, ...[['ok', 'ok', 'var(--teal)'], ['failed ✕', 'failed', 'var(--red)'], ['stopped', 'stopped', 'var(--mut)']].map(([t, , c]) => h('span', {}, h('i', { style: `background:${c}` }), t)), h('span', {}, h('i', { class: 'bd-stripe-i' }), 'running'))), ...kids)
  // the log of the picked job
  const j = JOBS.find(x => x.id === jobSel)
  logHost.hidden = !j
  if (!j) return
  const ixj = IXS().find(i => keyOf(i) === `${j.plugin}|${j.path || j.index}`)
  BLOG.options([], j.id); BLOG.set(j.id)
  const head = h('div', { class: 'bd-lh' }, h('b', { class: 'mono' }, j.id), h('span', {}, `${ixj ? actionLabel(ixj, j.action) : j.action}${j.dry ? ' (dry run)' : ''}`), h('span', {}, j.index), h('span', { class: j.state === 'ok' ? 'teal' : j.state === 'failed' ? 'red' : j.state === 'running' ? 'teal' : 'mut' }, j.state === 'failed' ? '✕ failed' : j.state),
    h('span', { class: 'mono' }, j.state === 'running' ? h('span', { 'data-elapsed': j.started }, clock(now - Date.parse(j.started))) : dur(Date.parse(j.finished) - Date.parse(j.started))),
    j.state === 'running' ? (j.stoppable ? h('button', { class: 'ix-b ix-small ix-red bd-stop', type: 'button', 'data-fid': 'stop-' + j.id, title: 'Stops this job. Nothing is lost: what it finished stays, and it can run again.', onclick: () => stopJob(j.id) }, 'Stop job', h('span', { class: 'bd-stopnote' }, ' · nothing is lost')) : h('span', { class: 'sm mut' }, 'Cannot be stopped: interrupting it is unsafe.')) : '')
  logHost.replaceChildren(head, h('div', { class: 'mono sm mut bd-argv' }, j.argv), BLOG.el)
  BLOG.follow()
}

// ---- verdict, queue, filter, board -----------------------------------------------------------------------------------
let boardSig = '', ruleOpen = false
const RULE = 'Worktrees of one repository and clones of one origin are one project. “main” is a folder that is neither a worktree nor in a temporary folder: the least nested one, then one named like the repository, then the most recently indexed. The others are a worktree, a clone, or temp (in a temporary folder).'
function renderSwitch(force) {
  const root = $('#p-switch')
  if (!DATA) { if (!root.firstChild) root.append(h('p', { class: 'mut' }, 'Reading the indexes…')); return }
  if (!$('#bd-main', root)) {
    root.replaceChildren(h('div', { class: 'bd' },
      h('div', { class: 'bd-main', id: 'bd-main' }, h('div', { id: 'bd-top' }), h('div', { id: 'bd-queue' }), h('div', { id: 'bd-bar' }), h('div', { id: 'bd-hint' }), h('div', { id: 'bd-board', role: 'table', 'aria-label': 'Indexes and their pipeline stages' }), h('div', { id: 'bd-runs' }), h('div', { id: 'bd-log', class: 'bd-log', hidden: true })),
      h('aside', { class: 'bd-sheet', id: 'bd-sheet', 'aria-label': 'Commands of the selected index' }),
      h('div', { class: 'bd-scrim', id: 'bd-back', hidden: true, onclick: () => { SH.open = false; renderSwitch(true); writeHash() } })))
    boardSig = ''; sheetSig = headSig = bodySig = ''; runsSig = ''
  }
  const focusEl = document.activeElement, focus = focusEl?.dataset?.fid
  const ixs = IXS()
  if (!known(sel)) sel = ''
  // a copy picked elsewhere (the queue, a run, the command bar) opens its project
  if (sel !== revealed) {
    revealed = sel
    const ix = ixs.find(i => keyOf(i) === sel)
    if (ix && copiesOf(ix).length > 1) EXP.add(tokenOf({ pn: ix.plugin, pid: ix.project.id }))
  }
  const minute = Math.floor(Date.now() / 30000)
  const sig = JSON.stringify([ixs.map(ix => [keyOf(ix), ix.state, ix.stages, ix.counts?.files_modified, ix.last_run, ix.last_index, ix.attention, ix.rates, ix.activity?.length, (ix.checks || []).map(c => c.detail), ix.project]), [...EXP].join(), JOBS.map(j => [j.id, j.state]), ALL, sel, curs.lane, rowFilter, nameFilter, [...OPEN].join(), PANEL?.id || '', !!CAT, jobSel, SH.mode, minute, Object.keys(MEAS).length ? Math.floor(Date.now() / 4000) : 0])
  if (force || sig !== boardSig) {
    boardSig = sig
    const q = queue(), v = verdict(ixs, q), going = ALL?.state === 'running'
    const names = ixs.length ? ixs.map(i => i.id) : []
    $('#bd-top').replaceChildren(h('div', { class: 'bd-verdict' }, h('p', { class: 'bd-v bd-' + v.tone, role: 'status', title: v.text }, v.text),
      h('div', { class: 'bd-all' }, ixs.length ? h('button', { class: 'ix-b ix-go', type: 'button', 'data-fid': 'run-all', 'aria-disabled': going ? 'true' : null, title: `Updates ${names.slice(0, 8).join(', ')}${names.length > 8 ? ` and ${names.length - 8} more` : ''}, one after the other. Nothing is deleted or rebuilt.`, onclick: () => { if (!going) runAll() } }, going ? 'Running all…' : `Run all ${ixs.length}`) : '',
        going ? h('button', { class: 'ix-b ix-red', type: 'button', 'data-fid': 'run-all-stop', title: 'Stops after the current step. Nothing is lost.', onclick: stopAll }, 'Stop run all') : '')),
    ALL ? h('p', { class: 'bd-steps sm', 'aria-label': 'Run all progress' }, h('span', { class: 'mut' }, going ? (ALL.action === 'summarize' ? 'Summarize: ' : 'Run all: ') : `${ALL.action === 'summarize' ? 'Summarize' : 'Run all'} ${{ ok: 'finished', failed: 'did not finish', stopped: 'stopped' }[ALL.state] || ALL.state}, ${rel(ALL.finished)}: `), ...ALL.steps.flatMap(s => [h('span', { class: 'bd-step bd-s-' + s.state }, `${s.index} `, h('b', {}, { waiting: 'waiting', running: 'running', ok: 'done', failed: '✕ failed', skipped: 'skipped', stopped: 'stopped' }[s.state] || s.state), s.note ? ` (${s.note})` : ''), ' '])) : '')
    $('#bd-queue').replaceChildren(!ixs.length ? h('div', { class: 'bd-nil' }, h('p', {}, 'The dashboard found no session archive, code index or specs index to run.'), h('p', {}, 'Index a project with the code-index or specs-index plugin, or start the dashboard on a folder that has some:'), h('code', {}, 'index-status serve --scan ~/dev'), h('p', { class: 'mut' }, 'Commands, progress and the log of every run appear here as soon as an index exists.')) : q.length ? h('div', { class: 'bd-q', role: 'group', 'aria-label': 'What to do next' }, h('span', { class: 'bd-cap' }, 'Next'), ...q.map((it, i) => h('button', { type: 'button', class: 'bd-nx' + (i === 0 ? ' bd-first' : ''), 'data-fid': `next-${i}`, title: it.agg ? `Runs summarize on ${it.agg.list.map(i => i.id).join(', ')}, one after the other.` : `${it.a.help}\n${it.a.cmd || ''}`, onclick: () => nextRun(it) }, h('b', {}, it.agg || it.a.id === 'doctor' ? it.text : `${it.text} in ${it.ix.id}`), it.eta ? h('span', {}, it.eta) : ''))) : '')
    $('#bd-bar').replaceChildren(h('div', { class: 'bd-filter', role: 'group', 'aria-label': 'Filter the rows' }, ...FILTERS.map(([id, label]) => h('button', { type: 'button', class: 'bd-chip', 'data-fid': 'f-' + id, 'aria-pressed': String(rowFilter === id), onclick: () => { rowFilter = id; renderSwitch(true); writeHash() } }, label, h('span', { class: 'bd-ct' }, ' ' + countFilter(id)))),
      h('input', { type: 'search', class: 'bd-find', 'data-fid': 'find', 'aria-label': 'Filter indexes by name', placeholder: 'Find an index', value: nameFilter, autocomplete: 'off', spellcheck: 'false', oninput: e => { nameFilter = e.target.value; renderSwitch(true) } }),
      h('button', { type: 'button', class: 'bd-keys', 'data-fid': 'keys', 'aria-expanded': String(keysOpen), onclick: () => toggleKeys() }, 'Keys ', h('kbd', {}, '?')),
      spread(ixs) ? h('div', { class: 'bd-sum' }, h('span', { id: 'bd-count' }, spread(ixs)), h('button', { type: 'button', class: 'bd-i', 'data-fid': 'rule', 'aria-label': 'How folders are grouped', 'aria-expanded': String(ruleOpen), title: RULE, onclick: () => { ruleOpen = !ruleOpen; renderSwitch(true) } }, 'i'), ruleOpen ? h('div', { class: 'bd-pop', id: 'bd-rule', role: 'note' }, RULE) : '') : ''))
    const hint = $('#bd-hint')
    hint.replaceChildren(...(ixs.length && store.get('ixs-hint') !== '1' ? [h('div', { class: 'bd-hintline' }, h('span', {}, 'Click a bar to run that stage. All commands for an index are in the panel at the right.'), h('button', { type: 'button', class: 'bd-hx', 'data-fid': 'hint-x', onclick: () => { store.set('ixs-hint', '1'); hint.replaceChildren() } }, 'Got it'))] : []))
    const board = $('#bd-board'), rows = ordered(), grps = groups()
    $('.bd', root).classList.toggle('bd-none', !ixs.length)
    $('#bd-bar').hidden = !ixs.length; board.hidden = !ixs.length
    const out = [h('div', { class: 'bd-head', role: 'row' }, h('span', { role: 'columnheader' }, 'Index'), ...LANES.map(([, l]) => h('span', { role: 'columnheader' }, l)), h('span', { role: 'columnheader', class: 'bd-hl' }, 'Last'), h('span', { class: 'bd-hc' }))]
    const multi = pn => ixs.filter(i => i.plugin === pn).length > 1
    const band = x => (x >= 5 ? 5 : x >= 4 ? 4 : 0)
    for (const G of grps) {
      const mine = ixs.filter(i => i.plugin === G.pn)
      if (multi(G.pn)) out.push(h('div', { class: 'bd-grp', role: 'presentation' }, `${KIND[G.pn]} · ${spread(mine) || mine.length}`))
      let lastRank = -1
      const put = u => { if (!u.group) out.push(rowEl(u.ix)); else { out.push(projectRow(u)); if (u.open) out.push(...u.list.map(ix => rowEl(ix, true))) } }
      const live = G.units.filter(u => u.rank < 4)
      for (const u of live) { lastRank = u.rank; put(u) }
      if (G.fold) {
        const label = [G.s4 ? `Up to date · ${G.s4}` : '', G.s5 ? `${G.s4 ? 'empty' : 'Empty'} · ${G.s5}` : ''].filter(Boolean).join(' and ')
        out.push(h('button', { type: 'button', class: 'bd-fold', 'data-fid': 'fold-' + G.pn, 'aria-expanded': String(!G.collapsed), title: G.collapsed ? 'Show the rows that need nothing' : 'Hide the rows that need nothing', onclick: () => { if (OPEN.has(G.pn)) OPEN.delete(G.pn); else OPEN.add(G.pn); renderSwitch(true); writeHash() } }, `${label} — ${G.collapsed ? 'show' : 'hide'}`))
      }
      if (G.collapsed) continue
      for (const u of G.units.filter(u => u.rank >= 4)) {
        const r = u.rank
        if (!G.fold && band(r) !== band(lastRank) && (lastRank >= 0 || live.length)) out.push(h('div', { class: 'bd-div', role: 'presentation' }, `${band(r) === 4 ? 'Up to date' : 'Empty'} · ${G.units.filter(o => band(o.rank) === band(r)).reduce((n, o) => n + o.list.length, 0)}`))
        lastRank = r
        put(u)
      }
    }
    if (!rows.length) out.push(h('p', { class: 'bd-quiet' }, 'No index matches this filter.'))
    board.replaceChildren(...out)
    // the name column takes what the longest name needs (up to 260px); the bars give way, not the names
    const longest = Math.max(0, ...ixs.map(i => i.id.length + (copiesOf(i).length > 1 ? 2 : 0))), spark = ixs.some(i => (i.activity || []).some(x => x[1] > 0))
    board.style.setProperty('--namew', Math.min(260, Math.max(130, longest * 9 + 36 + (spark ? 64 : 0))) + 'px')
    // exactly one lane cell is in the tab order
    if (!$('.bd-cell[tabindex="0"]', board)) $('.bd-cell', board)?.setAttribute('tabindex', '0')
    applyHl()
  }
  renderSheet()
  renderRuns(force)
  paintTails()
  const rest = DATA.plugins.filter(p => p.state !== 'ok')
  let note = $('#bd-note'); if (!note) { note = h('div', { id: 'bd-note' }); $('#bd-main').append(note) }
  note.replaceChildren(...rest.map(p => h('p', { class: 'mut bd-pn' }, `${p.name}: ${p.state === 'idle' ? `no index found; checked: ${DATA.discovery.names}` : p.message || p.state}`)))
  if (focus && (!focusEl.isConnected || document.activeElement !== focusEl)) { const el = focusEl.isConnected ? focusEl : $(`[data-fid="${CSS.escape(focus)}"]`, root); el?.focus({ preventScroll: true }) }
}
async function nextRun(it) {
  if (it.agg) {
    if (!window.confirm(`Summarize ${it.agg.list.length} indexes${spread(it.agg.list) ? ` (${spread(it.agg.list)})` : ''}, one after the other? This calls the configured model.`)) return
    const r = await api('/api/run-all', 'POST', { action: 'summarize', indexes: it.agg.list.map(ix => ({ plugin: ix.plugin, index: ix.id, path: ix.path || '' })) })
    say(r.ok ? `Summarizing ${it.agg.list.length} indexes, one after the other.` : r.body.error || `HTTP ${r.status}`, !r.ok)
    await loadJobs(); renderAll(true); return
  }
  const { ix, a, args } = it
  if (!a.direct || (a.group === 'danger')) { openAction(ix, a, args); return }
  const job = await runAction(ix, a.id, { args })
  if (job) { jobSel = job.id; SH.mode = 'list'; renderSwitch(true) }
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
  const ixs = IXS(), n = p => ixs.filter(i => i.plugin === p).length
  if (!window.confirm(`Update all ${ixs.length} indexes (${n('session-index')} session, ${n('code-index')} code, ${n('specs-index')} specs)${spread(ixs) ? ` in ${spread(ixs).replace(' · ', ' and ')}` : ''}, one after the other? Every discovered repository is included, also clones and worktrees.`)) return
  const r = await api('/api/run-all', 'POST', {})
  say(r.ok ? 'Updating every index.' : r.body.error || `HTTP ${r.status}`, !r.ok)
  await loadJobs(); renderAll(true)
}
async function stopAll() {
  const r = await api('/api/run-all/stop', 'POST', {})
  say(r.ok ? 'Stopping after the current step.' : r.body.error || `HTTP ${r.status}`, !r.ok)
  await loadJobs(); renderAll(true)
}

// ---- keyboard on the board -------------------------------------------------------------------------------------------
let keysOpen = false
const KEYS = [['j k  ↑ ↓', 'move between indexes'], ['h l  ← →', 'move between Read, Embed, Summarize; open or close a project'], ['Enter', 'open the commands of that stage; on a project, show or hide its copies'], ['Shift Enter', 'run it now (when it needs no input)'], ['u', 'update this index'], ['.', 'show the command list'], ['/', 'filter the commands'], ['f', 'cycle the row filter'], ['Esc', 'back: form, then list, then selection'], ['g c · g o · g s', 'go to Control · Observe · Search'], ['⌘K', 'command bar']]
function toggleKeys() {
  keysOpen = !keysOpen
  $('#bd-keys')?.remove()
  const b = $('[data-fid=keys]'); b?.setAttribute('aria-expanded', String(keysOpen))
  if (keysOpen) { const pop = h('div', { id: 'bd-keys', class: 'bd-pop', role: 'dialog', 'aria-label': 'Keyboard shortcuts' }, h('dl', {}, ...KEYS.flatMap(([k, t]) => [h('dt', {}, h('kbd', {}, k)), h('dd', {}, t)]))); $('#bd-bar').append(pop) }
}
function focusCell() { const ix = IXS().find(i => keyOf(i) === sel); if (!ix) return; const el = $(`[data-cell="${CSS.escape(keyOf(ix))}|${LANES[curs.lane][0]}"]`); for (const c of $$('.bd-cell[tabindex="0"]')) c.tabIndex = -1; if (el) { el.tabIndex = 0; el.focus({ preventScroll: false }) } }
function focusRow() {
  if (!projectAt(sel)) return focusCell()
  $(`[data-fid="${CSS.escape('name-' + sel)}"]`)?.focus({ preventScroll: false })
}
function boardKey(e) {
  const rows = ordered()
  if (!rows.length) {   // a filter that matches nothing must still be left by the keyboard
    if (e.key === 'f') { rowFilter = FILTERS[(FILTERS.findIndex(f => f[0] === rowFilter) + 1) % FILTERS.length][0]; renderSwitch(true); writeHash(); return true }
    if (e.key === 'Escape' && rowFilter !== 'all') { rowFilter = 'all'; renderSwitch(true); writeHash(); return true }
    return false
  }
  const found = rows.findIndex(x => x.key === sel)
  // a selected copy whose project is closed stands at the project row
  const at = Math.max(0, found >= 0 ? found : rows.findIndex(x => x.group && x.all.some(i => keyOf(i) === sel)))
  const row = rows[at]
  const pickRow = n => { sel = n.key; revealed = sel; store.set('ixs-sel', sel); if (PANEL && PANEL.k !== sel) PANEL = null, SH.mode = 'list'; renderSwitch(true); writeHash(); focusRow() }
  const move = d => pickRow(rows[Math.min(rows.length - 1, Math.max(0, at + d))])
  const lane = d => {
    const inBoard = known(sel)
    if (row.group) { if (d > 0 && row.open) return move(1); sel = row.key; toggleProject(row, d > 0); return focusRow() }
    if (d < 0 && row.child && curs.lane === 0) return pickRow(row.child)
    curs.lane = Math.min(2, Math.max(0, curs.lane + d)); if (!inBoard) { sel = row.key; revealed = sel } renderSwitch(true); focusRow()
  }
  const k = e.key
  if (k === 'j' || k === 'ArrowDown') { if (k === 'ArrowDown' && !e.target.closest?.('#bd-board')) return false; move(1); return true }
  if (k === 'k' || k === 'ArrowUp') { if (k === 'ArrowUp' && !e.target.closest?.('#bd-board')) return false; move(-1); return true }
  if (k === 'h' || k === 'ArrowLeft') { if (k === 'ArrowLeft' && !e.target.closest?.('#bd-board')) return false; lane(-1); return true }
  if (k === 'l' || k === 'ArrowRight') { if (k === 'ArrowRight' && !e.target.closest?.('#bd-board')) return false; lane(1); return true }
  if (row.group) {
    if (k === 'Enter') { if (e.target.closest?.('button,a,summary,select,input,[role=button]')) return false; sel = row.key; toggleProject(row); focusRow(); return true }
    if (k === '.') { sel = row.key; revealed = sel; SH.open = true; renderSwitch(true); writeHash(); return true }
    if (k === 'u' || k === '/') { say('Open the project and pick a copy first.'); return true }
  }
  const ix = row.ix
  if (k === 'Enter' && e.shiftKey) { if (!e.target.closest?.('.bd-cell')) { runCell(ix, LANES[curs.lane][0]); return true } return false }
  if (k === 'Enter') { if (e.target.closest?.('button,a,summary,select,input,[role=button]')) return false; laneClick(ix, LANES[curs.lane][0], e); return true }
  if (k === 'u') { const c = catFor(ix), a = c?.actions.find(x => x.id === 'update'); if (a) { sel = keyOf(ix); runAction(ix, 'update', { args: {} }).then(j => { if (j) { jobSel = j.id; renderSwitch(true) } }) } return true }
  if (k === '.') { closeFormOnly(); SH.mode = 'list'; SH.open = true; sel = keyOf(ix); renderSwitch(true); writeHash(); return true }
  if (k === '/') { SH.open = true; if (SH.mode === 'form') { closeFormOnly(); SH.mode = 'list' } sel = keyOf(ix); renderSwitch(true); $('[data-fid=cmd-filter]')?.focus(); return true }
  if (k === 'f') { rowFilter = FILTERS[(FILTERS.findIndex(f => f[0] === rowFilter) + 1) % FILTERS.length][0]; renderSwitch(true); writeHash(); say(`Showing: ${FILTERS.find(f => f[0] === rowFilter)[1].toLowerCase()}.`); return true }
  if (k === '?') { toggleKeys(); return true }
  if (k === 'Escape') {
    if (keysOpen) { toggleKeys(); return true }
    if (PANEL) { closePanel(); return true }
    if (SH.open) { SH.open = false; renderSwitch(true); return true }
    if (sel) { sel = ''; store.set('ixs-sel', ''); renderSwitch(true); writeHash(); return true }
  }
  return false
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
function cfgEnsure() { if (!cfgSel || !IXS().some(i => keyOf(i) === cfgSel)) cfgSel = (IXS().some(i => keyOf(i) === sel) && sel) || (IXS()[0] ? keyOf(IXS()[0]) : ''); if (cfgSel) cfgLoad(cfgSel) ; renderConfig(true) }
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
      if (sub === 'switch') { BLOG.pull(); pullTails() } else if (sub === 'jobs') LOGV2.pull()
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
    if (!a.panel) { const j = await runAction(ix, a.id, { args: {} }); if (j) { jobSel = j.id; renderSwitch(true) } }
    else openAction(ix, a, {}, a.id)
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
  if (area === 'control' && sub === 'switch' && DATA && boardKey(e)) { e.preventDefault(); e.stopImmediatePropagation(); return }
  if (area !== 'observe' && /^[1-9]$/.test(e.key)) {
    e.stopImmediatePropagation()
    if (area === 'control' && SUBS[+e.key - 1]) setSub(SUBS[+e.key - 1][0])
    else if (area === 'search') SHELL.onDigit?.(+e.key)
  }
}, true)
addEventListener('hashchange', () => { const [a, s] = parseHash(); if (a !== area || (a === 'control' && s !== sub)) setArea(a, s, true); else if (a === 'control' && s === 'switch' && location.hash !== lastHash) applyHashState() })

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
