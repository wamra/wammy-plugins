// Search lab, Map view: every stored chunk as a dot, projected to two dimensions (PCA, exported by `vectors --json`),
// with the query pin, the top hits and the links between them drawn on top. Needs window.IXLab (assets/search.js) and
// the vendored umap-js (window.UMAPLib). The dots are drawn with raw WebGL: regl-scatterplot compiles its shaders with
// eval, which the page's Content-Security-Policy forbids, so it is not used. Without WebGL the same points go on a 2D
// canvas. Everything the indexer sends goes on the page with textContent or canvas text, never as markup.
(() => {
'use strict'
const SVC = 'map'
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
const fmt = n => (n == null ? '-' : Number(n).toLocaleString('en-US'))
const pct = (a, d = 0) => (a * 100).toFixed(d) + '%'
const clamp = (v, a, b) => Math.min(b, Math.max(a, v))
const shortG = s => {
  s = String(s == null ? '' : s).replace(/^-Users-[^-]+/, '~').replace(/Library-CloudStorage-OneDrive-Personal-OneDrive-Documents-/, '').replace(/^~-/, '~/')
  if (window.IXLogic) s = window.IXLogic.shortName(s)
  return s.length > 30 ? '…' + s.slice(-29) : s
}
const mulberry32 = a => () => { a |= 0; a = (a + 0x6D2B79F5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296 }

// ---- theme: the page colours are light-dark() custom properties, so resolve them through a probe element -----------------
const theme = () => {
  const c = window.IXLab.colors()
  const m = c.bg.match(/\d+(\.\d+)?/g) || [255, 255, 255]
  return { ...c, dark: (0.2126 * m[0] + 0.7152 * m[1] + 0.0722 * m[2]) / 255 < 0.5 }
}
// Okabe-Ito categorical colours (colour-blind safe); the 8th entry is the grey for every remaining group
const PAL_LIGHT = ['#0072B2', '#E69F00', '#009E73', '#CC79A7', '#56B4E9', '#D55E00', '#8F7F00', '#8A9097']
const PAL_DARK = ['#4DA3E0', '#F0A92A', '#2FC49A', '#E08FBE', '#7CC6F2', '#F27B3A', '#E8D84A', '#7C8C90']
const cssRgb = c => { const m = c.match(/[\d.]+/g) || [0, 0, 0]; return [m[0] / 255, m[1] / 255, m[2] / 255, m[3] == null ? 1 : +m[3]] }
const hexRgb = s => [1, 3, 5].map(i => parseInt(s.slice(i, i + 2), 16) / 255)

// ---- the scatter renderer: one pan/zoom/lasso implementation, drawn with raw WebGL (no eval, so it runs under the page's
// Content-Security-Policy) or, when WebGL is not available, on a 2D canvas -----------------------------------------------------
const VS = `attribute vec2 p;attribute float c;attribute float q;attribute float v;uniform vec4 aff;uniform vec2 res;uniform float dpr;uniform vec3 pal[8];varying vec3 col;varying float al;
void main(){vec2 s=vec2(aff.x*p.x+aff.y,aff.z*p.y+aff.w);gl_Position=vec4(s.x/res.x*2.-1.,1.-s.y/res.y*2.,0.,1.);if(v<.5)gl_Position=vec4(3.,3.,3.,1.);
vec3 cc=pal[0];for(int i=0;i<8;i++){if(float(i)==c)cc=pal[i];}col=cc;al=.16+.74*q;gl_PointSize=(1.8+2.8*q)*dpr;}`
const FS = `precision mediump float;varying vec3 col;varying float al;void main(){float d=length(gl_PointCoord-.5);if(d>.5)discard;gl_FragColor=vec4(col,al*(1.-smoothstep(.3,.5,d)));}`
const initGL = canvas => {
  const gl = canvas.getContext('webgl', { antialias: false, alpha: false, premultipliedAlpha: false, preserveDrawingBuffer: false })
  if (!gl) return null
  const sh = (t, s) => { const o = gl.createShader(t); gl.shaderSource(o, s); gl.compileShader(o); if (!gl.getShaderParameter(o, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(o)); return o }
  const pr = gl.createProgram()
  gl.attachShader(pr, sh(gl.VERTEX_SHADER, VS)); gl.attachShader(pr, sh(gl.FRAGMENT_SHADER, FS)); gl.linkProgram(pr)
  if (!gl.getProgramParameter(pr, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(pr))
  gl.useProgram(pr)
  const buf = gl.createBuffer(), loc = n => gl.getAttribLocation(pr, n), un = n => gl.getUniformLocation(pr, n)
  gl.bindBuffer(gl.ARRAY_BUFFER, buf)
  for (const [n, size, off] of [['p', 2, 0], ['c', 1, 8], ['q', 1, 12], ['v', 1, 16]]) { const l = loc(n); gl.enableVertexAttribArray(l); gl.vertexAttribPointer(l, size, gl.FLOAT, false, 20, off) }
  gl.enable(gl.BLEND); gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA)
  return { gl, buf, u: { aff: un('aff'), res: un('res'), dpr: un('dpr'), pal: un('pal') } }
}

const makeScatter = (stage, cb) => {
  const canvas = h('canvas', { class: 'lm-gl', 'aria-hidden': 'true' })
  stage.append(canvas)
  let G = null, ctx = null
  try { G = initGL(canvas) } catch (e) { G = null }
  if (!G) { const c2 = h('canvas', { class: 'lm-gl', 'aria-hidden': 'true' }); canvas.replaceWith(c2); ctx = c2.getContext('2d'); var cv = c2 } else cv = canvas
  let W = 100, H = 100, dpr = 1, P = null, order = null, inter = null, pal = ['#888'], palRaw = new Float32Array(24), bg = '#fff', bgRgb = [1, 1, 1], allow = null, raf = 0
  let view = { x0: -1, x1: 1, y0: -1, y1: 1 }
  const aff = () => ({ ax: W / (view.x1 - view.x0), bx: (-view.x0 * W) / (view.x1 - view.x0), ay: -H / (view.y1 - view.y0), by: H + (view.y0 * H) / (view.y1 - view.y0) })
  const fillInter = () => {
    if (!P) return
    const n = P.x.length
    if (!inter || inter.length !== n * 5) inter = new Float32Array(n * 5)
    for (let k = 0; k < n; k++) { const i = order[k]; inter[5 * k] = P.x[i]; inter[5 * k + 1] = P.y[i]; inter[5 * k + 2] = P.cat[i]; inter[5 * k + 3] = P.prox[i]; inter[5 * k + 4] = allow && !allow[i] ? 0 : 1 }
    if (G) { G.gl.bindBuffer(G.gl.ARRAY_BUFFER, G.buf); G.gl.bufferData(G.gl.ARRAY_BUFFER, inter, G.gl.DYNAMIC_DRAW) }
  }
  const drawGL = () => {
    const { gl, u } = G, a = aff()
    gl.viewport(0, 0, cv.width, cv.height)
    gl.clearColor(bgRgb[0], bgRgb[1], bgRgb[2], 1); gl.clear(gl.COLOR_BUFFER_BIT)
    if (!P || !P.x.length) return
    gl.uniform4f(u.aff, a.ax, a.bx, a.ay, a.by); gl.uniform2f(u.res, W, H); gl.uniform1f(u.dpr, dpr); gl.uniform3fv(u.pal, palRaw)
    gl.drawArrays(gl.POINTS, 0, P.x.length)
  }
  const draw2D = () => {
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    ctx.fillStyle = bg; ctx.fillRect(0, 0, W, H)
    if (!P) return
    const { ax, bx, ay, by } = aff(), n = P.x.length
    const tiers = [[0, 0.34, 0.16, 1.8], [0.34, 0.67, 0.5, 2.6], [0.67, 1.01, 0.9, 3.6]]
    for (const [lo, hi, al, sz] of tiers) {
      ctx.globalAlpha = al
      for (let c = 0; c < pal.length; c++) {
        ctx.fillStyle = pal[c]; ctx.beginPath()
        for (let i = 0; i < n; i++) {
          if (P.cat[i] !== c || P.prox[i] < lo || P.prox[i] >= hi || (allow && !allow[i])) continue
          const px = ax * P.x[i] + bx, py = ay * P.y[i] + by
          if (px < -4 || py < -4 || px > W + 4 || py > H + 4) continue
          ctx.rect(px - sz / 2, py - sz / 2, sz, sz)
        }
        ctx.fill()
      }
    }
    ctx.globalAlpha = 1
  }
  const draw = () => { raf = 0; G ? drawGL() : draw2D(); cb.view() }
  const redraw = () => { if (!raf) raf = requestAnimationFrame(draw) }
  let lasso = [], drag = null, lassoOn = false
  const loc = e => { const r = cv.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top] }
  const setView = v => { view = v; redraw() }
  cv.addEventListener('wheel', e => {
    e.preventDefault()
    const [px, py] = loc(e), { ax, bx, ay, by } = aff(), gx = (px - bx) / ax, gy = (py - by) / ay
    const k = Math.exp(clamp(e.deltaY, -120, 120) * 0.0015)
    setView({ x0: gx + (view.x0 - gx) * k, x1: gx + (view.x1 - gx) * k, y0: gy + (view.y0 - gy) * k, y1: gy + (view.y1 - gy) * k })
  }, { passive: false })
  // two-finger pinch
  const ptrs = new Map()
  let pinch = null
  cv.addEventListener('pointerdown', e => {
    cv.setPointerCapture(e.pointerId); ptrs.set(e.pointerId, loc(e))
    if (ptrs.size === 2) { const [a, b] = [...ptrs.values()]; pinch = { d: Math.hypot(a[0] - b[0], a[1] - b[1]), v: { ...view }, c: [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2] }; drag = null; return }
    drag = e.shiftKey || lassoOn ? { lasso: true } : { px: e.clientX, py: e.clientY, v: { ...view } }
    if (drag.lasso) lasso = [loc(e)]
  })
  cv.addEventListener('pointermove', e => {
    if (ptrs.has(e.pointerId)) ptrs.set(e.pointerId, loc(e))
    if (pinch && ptrs.size === 2) {
      const [a, b] = [...ptrs.values()], d = Math.hypot(a[0] - b[0], a[1] - b[1]), k = pinch.d / Math.max(d, 1)
      const v = pinch.v, gx = v.x0 + (pinch.c[0] / W) * (v.x1 - v.x0), gy = v.y1 - (pinch.c[1] / H) * (v.y1 - v.y0)
      setView({ x0: gx + (v.x0 - gx) * k, x1: gx + (v.x1 - gx) * k, y0: gy + (v.y0 - gy) * k, y1: gy + (v.y1 - gy) * k }); return
    }
    if (!drag) return
    if (drag.lasso) { lasso.push(loc(e)); cb.lassoPath(lasso); return }
    const { ax, ay } = aff(), dx = (e.clientX - drag.px) / ax, dy = (e.clientY - drag.py) / ay
    setView({ x0: drag.v.x0 - dx, x1: drag.v.x1 - dx, y0: drag.v.y0 - dy, y1: drag.v.y1 - dy })
  })
  const end = e => {
    ptrs.delete(e.pointerId); if (ptrs.size < 2) pinch = null
    if (!drag) return
    if (drag.lasso && lasso.length > 2 && P) {
      const { ax, bx, ay, by } = aff(), pts = []
      for (let i = 0; i < P.x.length; i++) {
        if (allow && !allow[i]) continue
        const px = ax * P.x[i] + bx, py = ay * P.y[i] + by
        let inside = false
        for (let a = 0, b = lasso.length - 1; a < lasso.length; b = a++) {
          const [xa, ya] = lasso[a], [xb, yb] = lasso[b]
          if (ya > py !== yb > py && px < ((xb - xa) * (py - ya)) / (yb - ya) + xa) inside = !inside
        }
        if (inside) pts.push(i)
      }
      cb.lasso(pts)
    }
    lasso = []; drag = null; cb.lassoPath(null)
  }
  cv.addEventListener('pointerup', end); cv.addEventListener('pointercancel', end)
  cv.addEventListener('dblclick', () => setView({ x0: -1, x1: 1, y0: -1, y1: 1 }))
  return {
    kind: G ? 'webgl' : '2d',
    canvas: cv,
    setPoints(p) {
      P = p; order = Uint32Array.from({ length: p.x.length }, (_, i) => i)
      order.sort((a, b) => p.prox[a] - p.prox[b])
      fillInter(); redraw()
    },
    setPalette(p) {
      pal = p
      palRaw = new Float32Array(24)
      for (let i = 0; i < 8; i++) { const c = hexRgb(p[Math.min(i, p.length - 1)]); palRaw.set(c, 3 * i) }
      redraw()
    },
    setBackground(c) { bg = c; bgRgb = cssRgb(c).slice(0, 3); redraw() },
    setFilter(a) { allow = a; fillInter(); redraw() },
    resize(w, hh) {
      W = w; H = hh; dpr = Math.min(2, window.devicePixelRatio || 1)
      cv.width = Math.round(w * dpr); cv.height = Math.round(hh * dpr); cv.style.width = w + 'px'; cv.style.height = hh + 'px'
      redraw()
    },
    affine: aff,
    zoomTo(r) { setView({ x0: r.x, x1: r.x + r.width, y0: r.y, y1: r.y + r.height }) },
    home() { setView({ x0: -1, x1: 1, y0: -1, y1: 1 }) },
    clearLasso() { cb.lasso(null) },
    setLassoMode(on) { lassoOn = !!on; cv.style.cursor = on ? 'crosshair' : '' },
    destroy() { if (raf) cancelAnimationFrame(raf); cv.remove() }
  }
}

// ---- the local UMAP worker: the same umap-js source, started from a Blob so no second file is fetched -------------------
const WORKER_BODY = `
const mul=a=>()=>{a|=0;a=(a+0x6D2B79F5)|0;let t=Math.imul(a^(a>>>15),1|a);t=(t+Math.imul(t^(t>>>7),61|t))^t;return((t^(t>>>14))>>>0)/4294967296};
self.onmessage=async e=>{const {data,n,d,epochs}=e.data;
 try{const rows=new Array(n);for(let i=0;i<n;i++)rows[i]=Array.from(data.subarray(i*d,(i+1)*d));
  const u=new UMAPLib.UMAP({nComponents:2,nNeighbors:Math.min(15,n-1),minDist:0.1,nEpochs:epochs,random:mul(42)});
  const flat=emb=>{const o=new Float32Array(n*2);for(let i=0;i<n;i++){o[2*i]=emb[i][0];o[2*i+1]=emb[i][1]}return o};
  postMessage({type:'start'});
  const emb=await u.fitAsync(rows,ep=>{if(ep%10===0||ep===epochs)postMessage({type:'p',epoch:ep,emb:flat(u.getEmbedding())})});
  postMessage({type:'done',emb:flat(emb)});
 }catch(err){postMessage({type:'err',message:String(err&&err.message||err)})}};`
const startUmap = (data, n, d, epochs, on) => {
  // returns {cancel(), where}; where = 'worker' or 'main thread'
  let cancelled = false, w = null
  const mainThread = () => {
    const rows = new Array(n)
    for (let i = 0; i < n; i++) rows[i] = Array.from(data.subarray(i * d, (i + 1) * d))
    const u = new window.UMAPLib.UMAP({ nComponents: 2, nNeighbors: Math.min(15, n - 1), minDist: 0.1, nEpochs: epochs, random: mulberry32(42) })
    const flat = emb => { const o = new Float32Array(n * 2); for (let i = 0; i < n; i++) { o[2 * i] = emb[i][0]; o[2 * i + 1] = emb[i][1] } return o }
    u.fitAsync(rows, ep => { if (cancelled) return false; if (ep % 10 === 0 || ep === epochs) on({ type: 'p', epoch: ep, emb: flat(u.getEmbedding()) }) })
      .then(emb => { if (!cancelled) on({ type: 'done', emb: flat(emb) }) }).catch(err => on({ type: 'err', message: String(err.message || err) }))
  }
  let where = 'worker'
  try {
    if (typeof window.__IX_UMAP_INIT !== 'function') throw new Error('no umap source')
    const src = `(${String(window.__IX_UMAP_INIT)})();` + WORKER_BODY
    const url = URL.createObjectURL(new Blob([src], { type: 'text/javascript' }))
    w = new Worker(url)
    URL.revokeObjectURL(url)
    let started = false
    w.onmessage = e => { started = true; if (!cancelled) on(e.data) }
    w.onerror = ev => { if (cancelled) return; ev.preventDefault && ev.preventDefault(); if (!started) { w.terminate(); w = null; where = 'main thread'; on({ type: 'where', where }); mainThread() } else on({ type: 'err', message: ev.message || 'worker failed' }) }
    w.postMessage({ data, n, d, epochs }, [])
  } catch (err) {
    where = 'main thread'; w = null; setTimeout(() => { on({ type: 'where', where }); mainThread() }, 0)
  }
  return { cancel() { cancelled = true; if (w) w.terminate() }, get where() { return where } }
}

// ---- the view ------------------------------------------------------------------------------------------------------------
const CSS = `
.lmap{display:block}
.lmap p{margin:0}
.lm-say{font-size:14px;color:var(--mut);max-width:78ch}
.lm-read{font-size:15px;margin-top:4px;max-width:78ch}
.lm-read b{font-weight:600}
.lm-bar{display:flex;flex-wrap:wrap;gap:0 16px;align-items:center;margin:4px 0 6px;padding:0;border-bottom:1px solid var(--rule)}
.lm-bar button,.lm-leg button{background:none;border:0;border-bottom:2px solid transparent;color:var(--teal);padding:2px 1px;font:inherit;font-size:13.5px;line-height:1.4;min-height:32px;cursor:pointer}
.lm-act{background:none;border:1px solid var(--teal);color:var(--teal);padding:6px 16px;font:inherit;font-size:13.5px;min-height:36px;cursor:pointer}
.lm-bar button:disabled{color:var(--faint);border-bottom-color:var(--rule);cursor:default}
.lm-bar button[aria-pressed=true]{color:var(--ink);border-bottom-color:var(--teal)}
@media(pointer:coarse){.lm-bar button{min-height:44px}.lm-bar{gap:0 12px}}
.lm-bar .sp{flex:1}
.lm-hint{font-size:12.5px;color:var(--mut)}
@container lv (max-width:600px){.lm-hint{display:none}}
.lm-main{display:grid;grid-template-columns:minmax(0,1fr) 210px;gap:0 22px;align-items:start}
.lm-stage{position:relative;height:clamp(300px,58vh,640px);border:1px solid var(--rule);background:var(--bg);overflow:hidden;touch-action:none;cursor:grab}
.lm-stage canvas{position:absolute;left:0;top:0;display:block}
.lm-stage .lm-ov{pointer-events:none}
.lm-stage:focus-visible{outline:2px solid var(--teal);outline-offset:2px}
.lm-msg{position:absolute;inset:0;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:10px;text-align:center;padding:24px;font-size:14px;color:var(--mut);background:var(--bg)}
.lm-msg.err span{color:var(--red)}
.lm-prog{position:absolute;left:0;right:0;top:0;height:2px;background:var(--rule)}
.lm-prog i{display:block;height:100%;width:0;background:var(--teal);transition:width .15s linear}
.lm-tip{position:absolute;pointer-events:none;background:var(--ink);color:var(--bg);font-size:12.5px;line-height:1.4;padding:6px 9px;border-radius:3px;max-width:300px;z-index:3;opacity:0;transition:opacity .1s;overflow-wrap:anywhere}
.lm-tip small{display:block;font:11.5px "JetBrains Mono",ui-monospace,monospace;opacity:.8}
.lm-leg{font-size:13px}
.lm-leg h4,.lm-side h4{font:600 11.5px/1.2 Inter,system-ui,sans-serif;letter-spacing:.07em;text-transform:uppercase;color:var(--mut);margin:2px 0 6px}
.lm-leg button{display:grid;grid-template-columns:12px minmax(0,1fr) auto;gap:0 8px;align-items:center;width:100%;text-align:left;color:var(--ink);border:0;border-bottom:1px solid var(--rule);padding:5px 2px;min-height:30px}
.lm-leg button[aria-pressed=true]{background:var(--panel);font-weight:600}
.lm-leg button[aria-pressed=false]{opacity:.5}
.lm-leg .lm-sw{width:11px;height:11px;border-radius:50%;display:block}
.lm-leg .nm{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.lm-leg .n,.lm-side .n{font:11.5px "JetBrains Mono",ui-monospace,monospace;color:var(--mut)}
.lm-side{margin-top:16px;font-size:13px}
.lm-side div.r{display:flex;justify-content:space-between;gap:8px;border-bottom:1px solid var(--rule);padding:4px 0}
.lm-foot{font-size:12.5px;color:var(--mut);margin-top:8px;min-height:20px}
.lmap.lm-stack .lm-main{grid-template-columns:minmax(0,1fr)}.lmap.lm-stack .lm-leg{margin-top:12px;display:grid;grid-template-columns:repeat(auto-fill,minmax(200px,1fr));gap:0 18px}.lmap.lm-stack .lm-leg h4{grid-column:1/-1}.lmap.lm-stack .lm-stage{height:clamp(300px,56vh,560px)}
@media (prefers-reduced-motion:reduce){.lm-tip,.lm-prog i{transition:none}}
`
let cssDone = false

const makeView = (el, ctx) => {
  if (!cssDone) { document.head.append(h('style', {}, CSS)); cssDone = true }
  const IX = window.IXLab
  const S = {
    st: null, vec: null, vecKey: '', loading: false, err: '', prep: null, full: null, full_key: '', mode: 'global',
    legendSel: new Set(), lasso: null, renderer: null, hits: [], query: null, hover: null, selected: null, umap: null, local: null, pinned: null,
    tipTimer: 0, destroyed: false, raf: 0
  }
  const sh = IX.shell(el, { title: 'Map', what: 'Where the index puts its chunks.', detail: 'Where the index puts its chunks: nearby dots are close in meaning. Waiting for the projection.' })
  const say = sh.what, long = sh.detail, read = sh.read
  const bGlobal = h('button', { type: 'button', 'aria-pressed': 'true', onclick: () => backToGlobal() }, 'Global')
  const bLocal = h('button', { type: 'button', 'aria-pressed': 'false', title: 'Re-project the neighbourhood: project the hits and their nearest neighbours again with UMAP', onclick: () => reproject() }, 'Re-project')
  const bZoom = h('button', { type: 'button', onclick: () => zoomResults(true) }, 'Zoom to results')
  const bReset = h('button', { type: 'button', onclick: () => { S.renderer && S.renderer.home() } }, 'Reset view')
  const bClear = h('button', { type: 'button', onclick: () => { S.renderer && S.renderer.clearLasso(); setLasso(null) } }, 'Clear lasso')
  // shift-drag does not exist on a touch screen: the Lasso button turns every drag into a lasso until it is pressed again
  const bLasso = h('button', { type: 'button', 'aria-pressed': 'false', title: 'Select by drawing around points (the same as shift-drag)', onclick: () => setLassoMode(!S.lassoOn) }, 'Lasso')
  const hint = h('span', { class: 'lm-hint' })
  const bar = h('div', { class: 'lm-bar', role: 'toolbar', 'aria-label': 'Map controls' }, bGlobal, bLocal, bZoom, bReset, bLasso, bClear, h('span', { class: 'sp' }), hint)
  const stage = h('div', { class: 'lm-stage', tabindex: '0', role: 'img', 'aria-label': 'Map of stored vectors with the query and its hits. The Results table and the inspector list the same hits as text.', title: 'Wheel or pinch to zoom, drag to pan, shift-drag or the Lasso button to select, double-click to reset' })
  const ov = h('canvas', { class: 'lm-ov', 'aria-hidden': 'true' })
  const msg = h('div', { class: 'lm-msg' })
  const prog = h('div', { class: 'lm-prog', hidden: true }, h('i'))
  const tip = h('div', { class: 'lm-tip' })
  const leg = h('div', { class: 'lm-leg' })
  const side = h('div', { class: 'lm-side' })
  const foot = h('p', { class: 'lm-foot', 'aria-live': 'polite' })
  stage.append(ov, prog, msg, tip)
  const lmEl = h('div', { class: 'lmap' }, bar, h('div', { class: 'lm-main' }, h('div', {}, stage, foot), h('div', {}, leg, side)))
  sh.body.append(lmEl)

  // ---- state helpers
  const keyOf = st => (st && st.index ? `${st.index.plugin}|${st.index.index}` : '')
  const visible = () => el.isConnected && stage.clientWidth > 40 && stage.clientHeight > 40
  const showMsg = (text, opts = {}) => {
    msg.className = 'lm-msg' + (opts.err ? ' err' : '')
    msg.replaceChildren(h('span', {}, text), ...(opts.button ? [h('button', { type: 'button', class: 'lm-act', onclick: opts.button[1] }, opts.button[0])] : []))
    msg.hidden = false
  }
  const hideMsg = () => { msg.hidden = true }
  const setLassoMode = on => { S.lassoOn = !!on; bLasso.setAttribute('aria-pressed', String(S.lassoOn)); if (S.renderer) S.renderer.setLassoMode(S.lassoOn); stage.dataset.lasso = S.lassoOn ? 'on' : '' }
  const progress = f => { prog.hidden = f == null; prog.firstChild.style.width = f == null ? '0' : pct(clamp(f, 0, 1)) }

  // ---- data preparation: robust normalisation to [-1,1], group classes, key lookup
  const prepare = v => {
    const n = v.points.length, X = new Float32Array(n), Y = new Float32Array(n)
    for (let i = 0; i < n; i++) { X[i] = v.points[i].v[0]; Y[i] = v.points[i].v[1] }
    const q = (a, p) => { const s = Float32Array.from(a).sort(); return s[clamp(Math.floor(p * (s.length - 1)), 0, s.length - 1)] }
    const x0 = q(X, 0.01), x1 = q(X, 0.99), y0 = q(Y, 0.01), y1 = q(Y, 0.99)
    const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2, half = Math.max(x1 - x0, y1 - y0, 1e-9) / 2 * 1.05
    const gx = new Float32Array(n), gy = new Float32Array(n)
    for (let i = 0; i < n; i++) { gx[i] = (X[i] - cx) / half; gy[i] = (Y[i] - cy) / half }
    const counts = new Array(v.groups.length).fill(0)
    for (const p of v.points) counts[p.g] = (counts[p.g] || 0) + 1
    const order = counts.map((c, g) => g).sort((a, b) => counts[b] - counts[a])
    const cls = new Uint8Array(v.groups.length).fill(7)
    order.slice(0, 7).forEach((g, i) => { if (counts[g] > 0) cls[g] = i })
    const cat = new Uint8Array(n)
    for (let i = 0; i < n; i++) cat[i] = cls[v.points[i].g]
    const byKey = new Map()
    v.points.forEach((p, i) => byKey.set(String(p.key), i))
    const classCount = new Array(8).fill(0)
    for (let i = 0; i < n; i++) classCount[cat[i]]++
    const classNames = Array.from({ length: 8 }, (_, c) => (c < 7 ? order.filter(g => cls[g] === c).map(g => v.groups[g]) : order.filter(g => cls[g] === 7 && counts[g] > 0).map(g => v.groups[g])))
    return { v, n, cx, cy, half, gx, gy, cat, cls, byKey, classCount, classNames, counts, ngroups: counts.filter(c => c > 0).length }
  }
  const toGL = (P, xy) => [(xy[0] - P.cx) / P.half, (xy[1] - P.cy) / P.half]

  // ---- hits from the current search
  const explain = () => (S.st && S.st.result && (S.st.result.explain || (S.st.result.schema === 'search-explain/1' ? S.st.result : null))) || null
  const hitTitle = key => {
    const r = S.st && S.st.result
    const list = (r && r.hits) || []
    const t = list.find(x => String(x.key) === String(key))
    return t ? String(t.title || t.name || t.qualified_name || t.path || t.chunk || '').slice(0, 90) : ''
  }
  const collectHits = () => {
    const ex = explain(), P = S.prep
    S.hits = []; S.query = null
    if (!ex || !P) return
    const local = S.mode === 'local' ? S.local : null
    for (const hh of ex.hits || []) {
      let pos = null
      if (local) { const i = local.byKey.get(String(hh.key)); if (i != null) pos = [local.x[i], local.y[i]] }
      else if (hh.xy) pos = toGL(P, hh.xy)
      else { const i = P.byKey.get(String(hh.key)); if (i != null) pos = [P.gx[i], P.gy[i]] }
      if (pos) S.hits.push({ key: String(hh.key), rank: hh.rank, gl: pos, cos: hh.legs && hh.legs.vector && hh.legs.vector.cosine, legs: hh.legs, title: hitTitle(hh.key) })
    }
    if (!local && ex.query_xy) S.query = toGL(P, ex.query_xy)
  }

  // ---- proximity to the neighbourhood, used for per-point opacity and size
  const proximity = (P, gx, gy) => {
    const n = gx.length, out = new Float32Array(n)
    const anchors = S.hits.map(a => a.gl).concat(S.query ? [S.query] : [])
    if (!anchors.length) { out.fill(0.55); return out }
    const sig = 0.1
    for (let i = 0; i < n; i++) {
      let d2 = Infinity
      for (const a of anchors) { const dx = gx[i] - a[0], dy = gy[i] - a[1]; const d = dx * dx + dy * dy; if (d < d2) d2 = d }
      out[i] = 0.12 + 0.88 * Math.exp(-d2 / (2 * sig * sig))
    }
    return out
  }

  // ---- drawing the data into the renderer
  let cur = null // {x,y,cat,keyIdx} points currently on the renderer
  const paletteNow = () => (S.th && S.th.dark ? PAL_DARK : PAL_LIGHT)
  const setData = (x, y, cat, resetView) => {
    collectHits()
    const prox = proximity(S.prep, x, y)
    cur = { x, y, cat, prox }
    S.renderer.setPoints(cur)
    applyFilter()
    if (resetView) S.renderer.home()
    scheduleOverlay()
  }
  const applyFilter = () => {
    if (!S.renderer || !cur) return
    if (!S.legendSel.size) { S.renderer.setFilter(null); return }
    const allow = new Uint8Array(cur.cat.length)
    for (let i = 0; i < allow.length; i++) allow[i] = S.legendSel.has(cur.cat[i]) ? 1 : 0
    S.renderer.setFilter(allow)
  }

  // ---- renderer lifecycle
  const ensureRenderer = () => {
    if (S.renderer) return
    const cb = { view: () => scheduleOverlay(), lasso: ix => onLasso(ix), lassoPath: p => { S.lassoPoly = p; scheduleOverlay() } }
    const r = makeScatter(stage, cb)
    S.renderer = r
    stage.insertBefore(r.canvas, ov)
    r.resize(stage.clientWidth, stage.clientHeight)
    hint.textContent = r.kind === 'webgl' ? 'WebGL' : '2D canvas, no WebGL'
    r.setLassoMode(S.lassoOn)
  }

  // ---- overlay: query pin, links, hit rings, rank numbers
  const scheduleOverlay = () => { if (!S.raf) S.raf = requestAnimationFrame(drawOverlay) }
  const hitScreen = () => {
    const a = S.renderer.affine()
    return { a, hits: S.hits.map(x => ({ ...x, px: a.ax * x.gl[0] + a.bx, py: a.ay * x.gl[1] + a.by })), q: S.query ? [a.ax * S.query[0] + a.bx, a.ay * S.query[1] + a.by] : null }
  }
  const drawOverlay = () => {
    S.raf = 0
    if (!S.renderer || S.destroyed) return
    const W = stage.clientWidth, H = stage.clientHeight, dpr = Math.min(2, window.devicePixelRatio || 1)
    if (ov.width !== Math.round(W * dpr) || ov.height !== Math.round(H * dpr)) { ov.width = Math.round(W * dpr); ov.height = Math.round(H * dpr); ov.style.width = W + 'px'; ov.style.height = H + 'px' }
    const c = ov.getContext('2d'), th = S.th = theme()
    c.setTransform(dpr, 0, 0, dpr, 0, 0)
    c.clearRect(0, 0, W, H)
    const { hits, q } = hitScreen()
    c.lineCap = 'round'
    if (q) {
      c.strokeStyle = th.teal; c.globalAlpha = 0.45; c.lineWidth = 1
      for (const x of hits) { c.beginPath(); c.moveTo(q[0], q[1]); c.lineTo(x.px, x.py); c.stroke() }
      c.globalAlpha = 1
    }
    const halo = (fn) => { c.strokeStyle = th.bg; c.lineWidth = 4; fn(); c.stroke() }
    c.font = '600 10.5px "JetBrains Mono",ui-monospace,monospace'; c.textAlign = 'center'; c.textBaseline = 'middle'
    for (const x of hits) {
      const sel = S.selected != null && String(S.selected) === x.key, hov = S.hover != null && String(S.hover) === x.key
      const r = sel ? 8 : 6.5
      halo(() => { c.beginPath(); c.arc(x.px, x.py, r, 0, 6.2832) })
      c.strokeStyle = sel ? th.teal : th.ink; c.lineWidth = sel ? 2.6 : hov ? 2.2 : 1.5
      c.beginPath(); c.arc(x.px, x.py, r, 0, 6.2832); c.stroke()
      if (x.rank != null && x.rank <= 12) {
        const tx = x.px + r + 8, ty = x.py - r
        c.strokeStyle = th.bg; c.lineWidth = 3.5; c.strokeText(String(x.rank), tx, ty)
        c.fillStyle = sel ? th.teal : th.ink; c.fillText(String(x.rank), tx, ty)
      }
    }
    if (q) {
      const s = 7
      c.beginPath(); c.moveTo(q[0], q[1] - s); c.lineTo(q[0] + s, q[1]); c.lineTo(q[0], q[1] + s); c.lineTo(q[0] - s, q[1]); c.closePath()
      c.strokeStyle = th.bg; c.lineWidth = 4; c.stroke(); c.fillStyle = th.teal; c.fill()
      c.font = '600 11px Inter,system-ui,sans-serif'; c.textAlign = 'left'
      c.strokeStyle = th.bg; c.lineWidth = 3.5; c.strokeText('query', q[0] + 11, q[1] + 1); c.fillStyle = th.teal; c.fillText('query', q[0] + 11, q[1] + 1)
    }
    if (S.lassoPoly && S.lassoPoly.length > 1) {
      c.strokeStyle = th.teal; c.lineWidth = 1.5; c.setLineDash([4, 3]); c.beginPath()
      S.lassoPoly.forEach(([x, y], i) => (i ? c.lineTo(x, y) : c.moveTo(x, y)))
      c.stroke(); c.setLineDash([])
    }
    if (S.pinned != null && cur) {
      const a = S.renderer.affine(), i = S.pinned, px = a.ax * cur.x[i] + a.bx, py = a.ay * cur.y[i] + a.by
      c.strokeStyle = th.ink; c.lineWidth = 1.5; c.setLineDash([3, 2]); c.beginPath(); c.arc(px, py, 6, 0, 6.2832); c.stroke(); c.setLineDash([])
    }
  }

  // ---- hover and click (own hit test, same for both renderers)
  const pointAt = (px, py) => {
    if (!cur || !S.renderer) return null
    const a = S.renderer.affine(), n = cur.x.length, vis = S.legendSel.size
    let best = -1, bd = 8 * 8
    for (let i = 0; i < n; i++) {
      if (vis && !S.legendSel.has(cur.cat[i])) continue
      const dx = a.ax * cur.x[i] + a.bx - px
      if (dx > 8 || dx < -8) continue
      const dy = a.ay * cur.y[i] + a.by - py
      const d = dx * dx + dy * dy
      if (d < bd) { bd = d; best = i }
    }
    return best < 0 ? null : best
  }
  const nearHit = (px, py) => {
    const { hits } = hitScreen()
    let best = null, bd = 11 * 11
    for (const x of hits) { const d = (x.px - px) ** 2 + (x.py - py) ** 2; if (d < bd) { bd = d; best = x } }
    return best
  }
  const showTip = (px, py, lines, sub) => {
    tip.replaceChildren(h('span', {}, lines), ...(sub ? [h('small', {}, sub)] : []))
    tip.style.opacity = '1'
    const w = tip.offsetWidth, hh = tip.offsetHeight
    tip.style.left = clamp(px + 14, 4, stage.clientWidth - w - 4) + 'px'
    tip.style.top = clamp(py + 14, 4, stage.clientHeight - hh - 4) + 'px'
  }
  const pointInfo = i => {
    if (S.mode === 'local') { const m = S.local.meta[i]; return { t: m.t, sub: [shortG(S.prep.v.groups[m.g]), S.prep.v.kinds[m.k], m.ts].filter(Boolean).join(' · ') } }
    const p = S.prep.v.points[i]
    return { t: p.t, sub: [shortG(S.prep.v.groups[p.g]), S.prep.v.kinds[p.k], p.ts].filter(Boolean).join(' · ') }
  }
  let moveRaf = 0, lastMove = null
  stage.addEventListener('pointermove', e => {
    if (e.buttons) { tip.style.opacity = '0'; return }
    const r = stage.getBoundingClientRect()
    lastMove = [e.clientX - r.left, e.clientY - r.top]
    if (moveRaf) return
    moveRaf = requestAnimationFrame(() => {
      moveRaf = 0
      if (!S.prep || !lastMove) return
      const [px, py] = lastMove
      const hh = nearHit(px, py)
      if (hh) {
        if (S.hover !== hh.key) IX.hover(hh.key)
        showTip(px, py, `#${hh.rank} ${hh.title || hh.key}`, hh.cos != null ? `hit · cosine ${hh.cos.toFixed(3)}` : 'hit')
        stage.style.cursor = 'pointer'
        return
      }
      if (S.hover != null) IX.hover(null)
      const i = pointAt(px, py)
      if (i == null) { tip.style.opacity = '0'; stage.style.cursor = ''; return }
      const pi = pointInfo(i)
      showTip(px, py, pi.t || '(no label)', pi.sub)
      stage.style.cursor = 'pointer'
    })
  })
  stage.addEventListener('pointerleave', () => { tip.style.opacity = '0'; if (S.hover != null) IX.hover(null) })
  let down = null
  stage.addEventListener('pointerdown', e => { down = [e.clientX, e.clientY, e.shiftKey || !!S.lassoOn] })
  stage.addEventListener('pointerup', e => {
    if (!down || down[2] || Math.hypot(e.clientX - down[0], e.clientY - down[1]) > 4 || !S.prep) { down = null; return }
    down = null
    const r = stage.getBoundingClientRect(), px = e.clientX - r.left, py = e.clientY - r.top
    const hh = nearHit(px, py)
    if (hh) { IX.select(hh.key); return }
    const i = pointAt(px, py)
    S.pinned = i
    if (i != null) { const pi = pointInfo(i); foot.textContent = `Point: ${pi.t || '(no label)'} · ${pi.sub}` } else foot.textContent = ''
    scheduleOverlay()
  })
  stage.addEventListener('keydown', e => {
    if (!S.hits.length) return
    const i = S.hits.findIndex(x => String(S.selected) === x.key)
    if (e.key === 'ArrowRight' || e.key === 'ArrowDown') { IX.select(S.hits[(i + 1) % S.hits.length].key); e.preventDefault() }
    else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') { IX.select(S.hits[(i - 1 + S.hits.length) % S.hits.length].key); e.preventDefault() }
    else if (e.key === 'z') zoomResults(true)
    else if (e.key === '0') S.renderer && S.renderer.home()
  })

  // ---- lasso: count and group breakdown
  const onLasso = ix => {
    if (!ix || !ix.length) { setLasso(null); return }
    setLasso(Array.from(ix))
  }
  const setLasso = ix => {
    S.lasso = ix
    foot.textContent = ix ? `Lasso: ${fmt(ix.length)} points, groups listed below the map.` : ''
    side.replaceChildren()
    bClear.hidden = !ix
    if (!ix || !S.prep || !cur) { el.dispatchEvent(new CustomEvent('ixlab:lasso', { bubbles: true, detail: null })); return }
    const tally = new Map()
    for (const i of ix) { const m = S.mode === 'local' ? S.local.meta[i] : S.prep.v.points[i]; tally.set(m.g, (tally.get(m.g) || 0) + 1) }
    const rows = [...tally.entries()].sort((a, b) => b[1] - a[1])
    const keys = ix.map(i => (S.mode === 'local' ? S.local.meta[i] : S.prep.v.points[i]).key)
    const hitsIn = S.hits.filter(x => keys.includes(x.key)).length
    side.append(h('h4', {}, `Lasso · ${fmt(ix.length)} points`),
      ...rows.slice(0, 6).map(([g, n]) => h('div', { class: 'r' }, h('span', { title: S.prep.v.groups[g] }, shortG(S.prep.v.groups[g])), h('span', { class: 'n' }, fmt(n)))),
      rows.length > 6 ? h('div', { class: 'r' }, h('span', {}, `${rows.length - 6} more groups`), h('span', { class: 'n' }, fmt(rows.slice(6).reduce((s, r) => s + r[1], 0)))) : null,
      h('div', { class: 'r' }, h('span', {}, 'Of the current hits'), h('span', { class: 'n' }, `${hitsIn} of ${S.hits.length}`)))
    el.dispatchEvent(new CustomEvent('ixlab:lasso', { bubbles: true, detail: { count: ix.length, keys, groups: rows.map(([g, n]) => ({ group: S.prep.v.groups[g], count: n })) } }))
  }

  // ---- legend: colour classes double as the filter
  const drawLegend = () => {
    const P = S.prep
    leg.replaceChildren()
    if (!P) return
    const pal = paletteNow()
    leg.append(h('h4', {}, 'Group (click to filter)'))
    for (let c = 0; c < 8; c++) {
      if (!P.classCount[c]) continue
      const names = P.classNames[c]
      const label = c < 7 ? shortG(names[0]) : `${names.length} other group${names.length === 1 ? '' : 's'}`
      const on = !S.legendSel.size || S.legendSel.has(c)
      leg.append(h('button', {
        type: 'button', 'aria-pressed': on ? 'true' : 'false', title: names.join('\n'),
        onclick: ev => { if (ev.shiftKey || ev.metaKey) { S.legendSel.has(c) ? S.legendSel.delete(c) : S.legendSel.add(c) } else { S.legendSel = S.legendSel.size === 1 && S.legendSel.has(c) ? new Set() : new Set([c]) } applyFilter(); drawLegend() }
      }, h('i', { class: 'lm-sw', style: `background:${pal[c]}` }), h('span', { class: 'nm' }, label), h('span', { class: 'n' }, fmt(P.classCount[c]))))
    }
  }

  // ---- computed sentences
  const sentences = () => {
    const P = S.prep
    if (!P) { say.textContent = 'Where the index puts its chunks.'; long.textContent = 'Where the index puts its chunks: nearby dots are close in meaning. Waiting for the projection.'; read.textContent = ''; return }
    const v = P.v
    const varr = (v.variance || []).slice(0, 2).reduce((a, b) => a + b, 0)
    if (S.mode === 'local') {
      say.textContent = `UMAP of ${S.hits.length} hits and ${fmt(S.local.n - S.hits.length)} neighbours`
      long.textContent = `A local UMAP of the ${S.hits.length} hits and their ${fmt(S.local.n - S.hits.length)} nearest neighbours by cosine in the ${S.local.d}-dimensional PCA space. Distances inside a cluster are meaningful, distances between clusters are not.`
      read.textContent = S.local.note || ''
      return
    }
    say.textContent = `${fmt(v.count)} of ${fmt(v.total)} vectors, PCA to 2 axes (${pct(varr, 0)} of variance)`
    long.textContent = `${fmt(v.count)} of ${fmt(v.total)} stored vectors, projected to two axes by PCA (together ${pct(varr, 0)} of the variance), coloured by ${v.groups.length > 1 ? 'group' : 'index'}. Dots near the hits are bright. Nearby dots are close in meaning; the two axes keep only part of the variance, so distances are indicative, not exact.`
    const ex = explain()
    if (!ex) { read.textContent = 'Run a search to see where the query and its hits land.'; return }
    if (!S.hits.length) { read.textContent = !(ex.hits || []).length ? 'The search found no hit, so nothing is placed on the map.' : ex.embed && ex.embed.ok === false ? 'The query was not embedded (' + (ex.embed.error || 'embedder unavailable') + '), so it has no position on the map.' : 'This route returned no hit positions: build the map, then run the search again.'; return }
    // typical distance between any two sample points vs between the hits
    const rnd = mulberry32(7), m = Math.min(400, P.n)
    const d = []
    for (let i = 0; i < m; i++) { const a = Math.floor(rnd() * P.n), b = Math.floor(rnd() * P.n); d.push(Math.hypot(P.gx[a] - P.gx[b], P.gy[a] - P.gy[b])) }
    d.sort((a, b) => a - b)
    const typical = d[Math.floor(d.length / 2)] || 1
    const hd = []
    for (let i = 0; i < S.hits.length; i++) for (let j = i + 1; j < S.hits.length; j++) hd.push(Math.hypot(S.hits[i].gl[0] - S.hits[j].gl[0], S.hits[i].gl[1] - S.hits[j].gl[1]))
    hd.sort((a, b) => a - b)
    const ratio = hd.length ? hd[Math.floor(hd.length / 2)] / typical : 0
    // group of each hit = group of its nearest sample point
    const tally = new Map()
    for (const x of S.hits) {
      let bi = 0, bd = Infinity
      for (let i = 0; i < P.n; i++) { const dd = (P.gx[i] - x.gl[0]) ** 2 + (P.gy[i] - x.gl[1]) ** 2; if (dd < bd) { bd = dd; bi = i } }
      const g = v.points[bi].g
      tally.set(g, (tally.get(g) || 0) + 1)
    }
    const top = [...tally.entries()].sort((a, b) => b[1] - a[1])[0]
    const word = ratio < 0.3 ? 'form one tight neighbourhood' : ratio < 0.7 ? 'sit in a few nearby neighbourhoods' : 'are scattered across the map'
    read.replaceChildren(h('b', {}, `${S.hits.length} hits ${word}`), `; ${top[1]} of ${S.hits.length} lie closest to ${shortG(v.groups[top[0]])}.`)
    read.title = `Median gap between the hits: ${pct(ratio)} of the typical distance between two dots.`
  }

  // one plain sentence per way the map can be missing: what happened and what to do
  const mapFailure = err => {
    if (/no vectors command/.test(err)) return { text: 'This index cannot draw a map: its binary has no vectors command. Update the plugin, then reload the page.', retry: false }
    if (/no stored vectors/.test(err)) return { text: 'This index has no stored vectors yet, so there is nothing to draw. Index it with an embedder first, then build the map.', retry: true }
    if (/already being computed/.test(err)) return { text: 'The map is already being built for this index by another request. Wait a few seconds, then build it again.', retry: true }
    if (/did not finish within/.test(err)) return { text: 'The projection did not finish within 120 s. Build the map again; a smaller index or an idle machine helps.', retry: true }
    if (/does not answer/.test(err)) return { text: 'The dashboard server did not answer. Check that it is still running, then build the map again.', retry: true }
    return { text: `The map could not be built: ${err.length > 140 ? err.slice(0, 139) + '…' : err}. Build it again once that is fixed.`, retry: true }
  }

  // ---- loading the projection
  const load = async force => {
    if (S.loading || !S.st || !S.st.index) return
    S.loading = true; S.err = ''
    showMsg('Building the map: reading the stored vectors and projecting them. The first time takes a few seconds.')
    try {
      const v = await IX.fetchVectors({ limit: 20000, dims: 2, force: !!force })
      if (S.destroyed) return
      if (!v || v.schema !== 'vectors/1' || !Array.isArray(v.points)) throw new Error('unexpected reply from the vectors command')
      if (!v.points.length) throw new Error('the index has no stored vectors yet')
      S.vec = v; S.vecKey = keyOf(S.st); S.prep = prepare(v)
      ensureRenderer()
      S.renderer.setBackground((S.th = theme()).bg); S.renderer.setPalette(paletteNow())
      S.mode = 'global'
      setData(S.prep.gx, S.prep.gy, S.prep.cat, true)
      hideMsg(); drawLegend(); sentences(); syncButtons()
      if (S.hits.length) zoomResults(false)
    } catch (e) {
      S.err = String((e && e.message) || e)
      const m = mapFailure(S.err)
      showMsg(m.text, { err: true, button: m.retry ? ['Build map', () => { S.err = ''; load(true) }] : null })
      sentences()
    } finally { S.loading = false }
  }

  const syncButtons = () => {
    const ex = explain()
    bLocal.disabled = !S.prep || !ex || !(ex.hits || []).length || !!S.umap
    bZoom.disabled = !S.hits.length
    bGlobal.setAttribute('aria-pressed', S.mode === 'global' ? 'true' : 'false')
    bLocal.setAttribute('aria-pressed', S.mode === 'local' ? 'true' : 'false')
    bGlobal.disabled = S.mode === 'global' && !S.umap
    bClear.hidden = !S.lasso
    bLasso.disabled = !S.prep
    bReset.disabled = !S.prep
  }

  const zoomResults = anim => {
    if (!S.renderer || !S.hits.length) return
    const pts = S.hits.map(x => x.gl).concat(S.query ? [S.query] : [])
    let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity
    for (const [x, y] of pts) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y) }
    const w = Math.max(x1 - x0, 0.1), hh = Math.max(y1 - y0, 0.1), W = stage.clientWidth, H = stage.clientHeight
    // pad 30%, then widen the shorter side so the box has the stage's aspect and the points are not stretched
    let bw = w * 1.6, bh = hh * 1.6
    const asp = W / H
    if (bw / bh < asp) bw = bh * asp; else bh = bw / asp
    const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2
    S.renderer.zoomTo({ x: cx - bw / 2, y: cy - bh / 2, width: bw, height: bh }, anim)
  }

  // ---- local UMAP
  const fetchFull = async () => {
    const key = keyOf(S.st)
    if (S.full && S.full_key === key) return S.full
    const total = (S.vec && S.vec.total) || 0
    foot.textContent = `Reading all ${fmt(total)} vectors in 32 dimensions for the neighbourhood search (one-off, can take several seconds)…`
    const v = await IX.fetchVectors({ limit: Math.min(200000, Math.max(total, 20000)), dims: 32 })
    if (!v || !Array.isArray(v.points) || !v.points.length) throw new Error('no vectors returned')
    const d = v.points[0].v.length, n = v.points.length
    const flat = new Float32Array(n * d), byKey = new Map()
    for (let i = 0; i < n; i++) {
      const p = v.points[i].v; let s = 0
      for (let j = 0; j < d; j++) s += p[j] * p[j]
      const inv = 1 / (Math.sqrt(s) || 1)
      for (let j = 0; j < d; j++) flat[i * d + j] = p[j] * inv
      byKey.set(String(v.points[i].key), i)
    }
    S.full = { v, flat, n, d, byKey }; S.full_key = key
    return S.full
  }
  const reproject = async () => {
    const ex = explain()
    if (!S.prep || !ex || S.umap) return
    bLocal.disabled = true
    try {
      const F = await fetchFull()
      const hitIdx = [], missing = []
      for (const hh of ex.hits) { const i = F.byKey.get(String(hh.key)); i == null ? missing.push(hh.key) : hitIdx.push(i) }
      if (!hitIdx.length) throw new Error('none of the hits is in the exported vectors')
      // each hit contributes its own nearest neighbours (equal quotas), so one dominant hit does not take the whole sample
      const want = 2000, n = F.n, isHit = new Set(hitIdx), quota = Math.max(1, Math.floor((want - hitIdx.length) / hitIdx.length))
      const taken = new Set(hitIdx), chosen = hitIdx.slice()
      for (const hi of hitIdx) {
        const sim = new Float32Array(n)
        for (let i = 0; i < n; i++) { let s = 0; for (let j = 0; j < F.d; j++) s += F.flat[i * F.d + j] * F.flat[hi * F.d + j]; sim[i] = s }
        const idx = Array.from({ length: n }, (_, i) => i).filter(i => !taken.has(i))
        idx.sort((x, y) => sim[y] - sim[x])
        for (const i of idx.slice(0, quota)) { taken.add(i); chosen.push(i) }
        await new Promise(r => setTimeout(r, 0))
      }
      const m = chosen.length, data = new Float32Array(m * F.d)
      chosen.forEach((src, k) => data.set(F.flat.subarray(src * F.d, (src + 1) * F.d), k * F.d))
      const meta = chosen.map(i => F.v.points[i])
      const byKey = new Map(); meta.forEach((p, i) => byKey.set(String(p.key), i))
      const gmap = new Map(F.v.groups.map((g, i) => [g, i]))
      // the local points reuse the colour classes of the global map where the group name is known
      const cat = new Uint8Array(m)
      meta.forEach((p, i) => { const g = S.prep.v.groups.indexOf(F.v.groups[p.g]); cat[i] = g >= 0 ? S.prep.cls[g] : 7 })
      const local = { n: m, d: F.d, x: new Float32Array(m), y: new Float32Array(m), cat, meta, byKey, note: '', missing, gmap }
      S.local = local
      S.legendSel = new Set()
      S.mode = 'local'
      S.lasso = null; setLasso(null)
      // before the first epoch the local points sit where the global PCA put them
      const epochs = 250, t0 = performance.now()
      const place = emb => {
        const q = a => { const s = Float32Array.from(a).sort(); return s }
        const xs = new Float32Array(m), ys = new Float32Array(m)
        for (let i = 0; i < m; i++) { xs[i] = emb[2 * i]; ys[i] = emb[2 * i + 1] }
        const sx = q(xs), sy = q(ys), at = (s, p) => s[clamp(Math.floor(p * (m - 1)), 0, m - 1)]
        const x0 = at(sx, 0.01), x1 = at(sx, 0.99), y0 = at(sy, 0.01), y1 = at(sy, 0.99)
        const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2, half = Math.max(x1 - x0, y1 - y0, 1e-9) / 2 * 1.08
        for (let i = 0; i < m; i++) { local.x[i] = (xs[i] - cx) / half; local.y[i] = (ys[i] - cy) / half }
      }
      for (let i = 0; i < m; i++) { local.x[i] = F.v.points[chosen[i]].v[0] * 0; local.y[i] = 0 }
      const rnd = mulberry32(1)
      for (let i = 0; i < m; i++) { local.x[i] = rnd() * 0.02 - 0.01; local.y[i] = rnd() * 0.02 - 0.01 }
      local.note = `Computing: ${m} points, ${epochs} epochs.`
      collectHits(); setData(local.x, local.y, local.cat, false); sentences(); syncButtons(); progress(0)
      foot.textContent = ''
      let first = true
      S.umap = startUmap(data, m, F.d, epochs, ev => {
        if (S.destroyed || S.mode !== 'local' || S.local !== local) return
        if (ev.type === 'start') return
        if (ev.type === 'where') { foot.textContent = 'Workers are blocked here: running UMAP on the page thread.'; return }
        if (ev.type === 'err') { S.umap = null; progress(null); foot.textContent = 'UMAP failed: ' + ev.message; backToGlobal(); return }
        place(ev.emb)
        setData(local.x, local.y, local.cat, first); first = false
        const el_ = (performance.now() - t0) / 1000
        if (ev.type === 'p') { progress(ev.epoch / epochs); foot.textContent = `UMAP epoch ${ev.epoch} of ${epochs} · ${el_.toFixed(1)} s · ${S.umap ? S.umap.where : ''}` }
        else {
          const where = S.umap ? S.umap.where : 'worker'
          S.umap = null; progress(null)
          local.ms = Math.round(el_ * 1000)
          local.note = `Computed in ${el_.toFixed(1)} s on the ${where === 'worker' ? 'worker thread' : 'page thread'}. ${missing.length ? `${missing.length} of ${ex.hits.length} hits had no stored vector in the export and are not shown. ` : ''}The query has no 32-dimensional position, so it is not pinned here.`
          foot.textContent = ''
          sentences(); syncButtons(); zoomResults(false)
        }
      })
      S.umap.t0 = t0
    } catch (e) {
      progress(null); S.umap = null
      foot.textContent = 'Re-projection failed: ' + String((e && e.message) || e)
      if (S.mode === 'local') backToGlobal()
    }
    syncButtons()
  }
  const backToGlobal = () => {
    if (S.umap) { S.umap.cancel(); S.umap = null; progress(null) }
    if (S.mode === 'global' || !S.prep) return
    S.mode = 'global'; S.local = null; S.legendSel = new Set(); S.lasso = null; setLasso(null)
    setData(S.prep.gx, S.prep.gy, S.prep.cat, true)
    foot.textContent = ''; drawLegend(); sentences(); syncButtons()
    if (S.hits.length) zoomResults(false)
  }

  // ---- resize and theme
  const ro = new ResizeObserver(() => {
    lmEl.classList.toggle('lm-stack', sh.body.clientWidth < 820)
    if (S.renderer) { S.renderer.resize(stage.clientWidth, stage.clientHeight); scheduleOverlay() }
    if (!S.vec && !S.loading && !S.err && S.st && visible()) load(false)
  })
  ro.observe(stage)

  showMsg('No index is selected, so there is no map to draw. Choose one above.')
  sentences(); syncButtons()

  return {
    update(state) {
      const prevResult = S.lastResult, prevTheme = S.lastTheme
      S.lastResult = state.result; S.lastTheme = state.theme  // the host mutates one state object, so remember what we saw
      S.st = state
      S.selected = state.selected; S.hover = state.hover
      const key = keyOf(state)
      if (key && S.vecKey && key !== S.vecKey) {
        // another index: forget the old map
        backToGlobal(); S.vec = null; S.prep = null; S.vecKey = ''; S.full = null; S.err = ''; S.hits = []; S.query = null; cur = null
        if (S.renderer) S.renderer.setPoints({ x: new Float32Array(0), y: new Float32Array(0), cat: new Uint8Array(0), prox: new Float32Array(0) })
        leg.replaceChildren(); showMsg('Building the map for this index.')
      }
      if (!S.vec && !S.loading && key && visible() && !S.err) load(false)
      if (S.prep && state.result !== prevResult) {
        if (S.mode === 'local') backToGlobal()
        else { setData(S.prep.gx, S.prep.gy, S.prep.cat, false); sentences(); if (S.hits.length) zoomResults(true) }
        syncButtons()
      }
      if (S.renderer && state.theme !== prevTheme) {
        S.th = theme(); S.renderer.setBackground(S.th.bg); S.renderer.setPalette(paletteNow()); drawLegend()
      }
      scheduleOverlay()
    },
    destroy() {
      S.destroyed = true
      if (S.umap) S.umap.cancel()
      ro.disconnect()
      if (S.renderer) S.renderer.destroy()
    }
  }
}

const register = () => {
  if (!window.IXLab) return false
  window.IXLab.register({ id: SVC, label: 'Map', order: 6, mount: (el, ctx) => makeView(el, ctx) })
  return true
}
if (!register()) { addEventListener('DOMContentLoaded', register); addEventListener('load', register) }
})()
