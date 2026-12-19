// Search lab, Cosine view: how alike the hits are (hit by hit matrix), which query words pull on which hit (term by hit
// matrix, needs "Explain terms"), and how close each hit is to the query (bars). All numbers come from explain.cosine and
// explain.terms; nothing is computed from text. Drawn as SVG, text only through textContent.
(() => {
'use strict'
const NS = 'http://www.w3.org/2000/svg'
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
const sv = (tag, attrs, ...kids) => {
  const e = document.createElementNS(NS, tag)
  for (const [k, v] of Object.entries(attrs || {})) if (v != null && v !== false) e.setAttribute(k, v)
  for (const c of kids.flat()) if (c != null && c !== false) e.append(c.nodeType ? c : document.createTextNode(String(c)))
  return e
}
const clamp = (v, a, b) => Math.min(b, Math.max(a, v))
const f2 = v => (v == null || !isFinite(v) ? '-' : v.toFixed(2))
const f3 = v => (v == null || !isFinite(v) ? '-' : v.toFixed(3))
const clip = (s, n) => { s = String(s == null ? '' : s).replace(/\s+/g, ' ').trim(); return s.length > n ? s.slice(0, n - 1) + '…' : s }

// colours: rgb strings in, rgb strings out; text on a cell takes whichever of ink or bg has the better contrast
const rgb = c => (String(c).match(/[\d.]+/g) || [0, 0, 0]).slice(0, 3).map(Number)
const lin = v => { v /= 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4 }
const lumOf = c => 0.2126 * lin(c[0]) + 0.7152 * lin(c[1]) + 0.0722 * lin(c[2])
const contrast = (a, b) => { const x = lumOf(a), y = lumOf(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05) }
const mix = (a, b, t) => a.map((v, i) => v + (b[i] - v) * clamp(t, 0, 1))
const css = c => `rgb(${c.map(v => Math.round(v)).join(',')})`
// ColorBrewer BrBG ends (colour-blind safe diverging pair): brown for less alike than usual, teal for more alike
const DIV = { light: { lo: [140, 81, 10], hi: [1, 102, 94] }, dark: { lo: [223, 175, 98], hi: [90, 190, 180] } }

const CSS = `
.lc .grid2{display:grid;grid-template-columns:minmax(0,1fr);gap:26px 40px}
@media (min-width:1100px){.lc .grid2.lc-two{grid-template-columns:minmax(0,1.15fr) minmax(0,1fr)}}
.lc h4{font:600 11.5px/1.2 Inter,system-ui,sans-serif;letter-spacing:.07em;text-transform:uppercase;color:var(--mut);margin:0 0 4px}
.lc .lc-sub{font-size:13px;color:var(--mut);margin:0 0 8px;max-width:64ch}
.lc .sec{border-top:1px solid var(--rule);padding-top:12px;min-width:0}
.lc .ctl{display:flex;gap:4px 16px;flex-wrap:wrap;align-items:center;margin:0 0 8px}
.lc .ctl button{background:none;border:0;border-bottom:1px solid var(--rule2);color:var(--teal);padding:2px 1px;font:inherit;font-size:13.5px;min-height:30px;cursor:pointer}
.lc .ctl button[aria-pressed=true]{color:var(--ink);border-bottom:2px solid var(--teal)}
.lc svg text.cv{font:10.5px "JetBrains Mono",ui-monospace,monospace;fill:currentColor}
.lc svg g.cell{cursor:pointer}
.lc svg g.cell:focus{outline:none}
.lc svg g.cell:focus-visible rect.bx,.lc svg rect.sel{stroke:var(--teal);stroke-width:2}
.lc .key{display:flex;align-items:center;gap:8px;font:11.5px "JetBrains Mono",ui-monospace,monospace;color:var(--mut);margin-top:8px}
.lc .key i{display:block;width:150px;height:8px}
.lc .lc-tip{position:fixed;pointer-events:none;background:var(--ink);color:var(--bg);font-size:12.5px;line-height:1.4;padding:6px 9px;border-radius:3px;max-width:300px;z-index:30;opacity:0;transition:opacity .1s;overflow-wrap:anywhere}
.lc .lc-tip small{display:block;font:11.5px "JetBrains Mono",ui-monospace,monospace;opacity:.85}
.lc .wide{overflow-x:auto}
@media (prefers-reduced-motion:reduce){.lc .lc-tip{transition:none}}
`
let cssDone = false

// average-linkage ordering of the hits so that alike hits sit together; returns the leaf order
const clusterOrder = M => {
  const n = M.length
  if (n < 3) return M.map((_, i) => i)
  let cl = M.map((_, i) => ({ items: [i], order: [i] }))
  const dist = (a, b) => { let s = 0; for (const i of a.items) for (const j of b.items) s += 1 - M[i][j]; return s / (a.items.length * b.items.length) }
  while (cl.length > 1) {
    let bi = 0, bj = 1, bd = Infinity
    for (let i = 0; i < cl.length; i++) for (let j = i + 1; j < cl.length; j++) { const d = dist(cl[i], cl[j]); if (d < bd) { bd = d; bi = i; bj = j } }
    const a = cl[bi], b = cl[bj]
    cl = cl.filter((_, k) => k !== bi && k !== bj)
    cl.push({ items: a.items.concat(b.items), order: a.order.concat(b.order) })
  }
  // keep the best-ranked hit first so the reading starts from the top
  const o = cl[0].order
  if (o.indexOf(0) > o.length / 2) o.reverse()
  return o
}

const make = (el, ctx) => {
  if (!cssDone) { document.head.append(h('style', {}, CSS)); cssDone = true }
  const IX = window.IXLab
  const sh = IX.shell(el, { title: 'Cosine', what: 'Cosine: 1 is the same direction, 0 unrelated.', detail: 'Cosine is the angle between two stored vectors: 1 means the same direction, 0 unrelated. Three views of it: hit against hit, query word against hit, and query against hit.' })
  el.classList.add('lc')
  const tip = h('div', { class: 'lc-tip' })
  document.body.append(tip)
  const S = { order: 'cluster', st: null, w: 600 }
  const bClust = h('button', { type: 'button', class: 'tb', 'aria-pressed': 'true', onclick: () => setOrder('cluster') }, 'Alike hits together')
  const bRank = h('button', { type: 'button', class: 'tb', 'aria-pressed': 'false', onclick: () => setOrder('rank') }, 'Rank order')
  sh.tools.append(bClust, bRank)
  const setOrder = o => { S.order = o; bClust.setAttribute('aria-pressed', String(o === 'cluster')); bRank.setAttribute('aria-pressed', String(o === 'rank')); draw() }
  const secA = h('div', { class: 'sec' }), secB = h('div', { class: 'sec' }), secC = h('div', { class: 'sec' })
  const g2 = h('div', { class: 'grid2' }, secA, secB)
  sh.body.append(g2, secC)
  const ro = new ResizeObserver(() => { const w = Math.round(sh.body.clientWidth); if (w && Math.abs(w - S.w) > 12 && S.st) { S.w = w; draw() } })
  ro.observe(sh.body)

  const showTip = (e, title, sub) => {
    tip.replaceChildren(h('span', {}, title), h('small', {}, sub))
    tip.style.opacity = '1'
    const w = tip.offsetWidth
    tip.style.left = clamp(e.clientX + 14, 4, innerWidth - w - 4) + 'px'
    tip.style.top = clamp(e.clientY + 16, 4, innerHeight - tip.offsetHeight - 4) + 'px'
  }
  const hideTip = () => { tip.style.opacity = '0' }

  const info = M => {
    // model: hits keyed by string key with title and rank, in the order of explain.cosine.keys
    const ex = M && M.explain
    if (!ex || !ex.cosine || !Array.isArray(ex.cosine.keys) || !ex.cosine.keys.length) return null
    const byKey = new Map(M.hits.map(x => [x.key, x]))
    const items = ex.cosine.keys.map((k, i) => {
      const x = byKey.get(String(k)) || {}
      const lab = IX.label ? IX.label(x.top, IX.state.index && IX.state.index.plugin, String(k)) : { title: String(k) }
      return { key: String(k), rank: x.rank != null ? x.rank : i + 1, title: clip(lab.title || k, 44), full: lab.full || lab.title || String(k) }
    })
    return { items, matrix: ex.cosine.matrix, query: ex.cosine.query || [], terms: ex.terms || null }
  }

  const matrixSvg = (cfg) => {
    // cfg: {rows:[{label,sub}], cols:[{label,key}], val(r,c), colour(v)->[r,g,b], cell, left, top, mark?, rowMark?, selKey}
    const th = IX.colors()
    const ink = rgb(th.ink), bgc = rgb(th.bg)
    const nR = cfg.rows.length, nC = cfg.cols.length
    const cell = cfg.cell, L = cfg.left, T = cfg.top, W = L + nC * cell + 2, Hh = T + nR * cell + 2
    const svg = sv('svg', { viewBox: `0 0 ${W} ${Hh}`, width: W, height: Hh, role: 'img', 'aria-label': cfg.aria, style: `max-width:${W}px;overflow:visible` })
    cfg.cols.forEach((c, j) => {
      const t = sv('text', { x: L + j * cell + cell / 2, y: T - 6, 'text-anchor': 'middle', class: 'mono ink' }, c.label)
      svg.append(t)
    })
    cfg.rows.forEach((r, i) => {
      const t = sv('text', { x: L - 8, y: T + i * cell + cell / 2 + 4, 'text-anchor': 'end', class: cfg.rowMark === i ? 'ink' : '', style: cfg.rowMark === i ? 'font-weight:600' : '' }, r.label)
      svg.append(t)
    })
    for (let i = 0; i < nR; i++) for (let j = 0; j < nC; j++) {
      const v = cfg.val(i, j)
      const fill = cfg.colour(v)
      const txt = contrast(fill, ink) >= contrast(fill, bgc) ? ink : bgc
      const g = sv('g', { class: 'cell', tabindex: '0', role: 'img', 'aria-label': `${cfg.rows[i].full || cfg.rows[i].label} and ${cfg.cols[j].full || cfg.cols[j].label}: ${f3(v)}` })
      g.append(sv('rect', { class: 'bx', x: L + j * cell, y: T + i * cell, width: cell - 1, height: cell - 1, fill: css(fill) }))
      if (cell >= 30) g.append(sv('text', { class: 'cv', x: L + j * cell + cell / 2 - 0.5, y: T + i * cell + cell / 2 + 3.5, 'text-anchor': 'middle', style: `color:${css(txt)}` }, cfg.fmt(v)))
      const show = e => { showTip(e, `${cfg.rows[i].full || cfg.rows[i].label} × ${cfg.cols[j].full || cfg.cols[j].label}`, `cosine ${f3(v)}`); if (cfg.cols[j].key) IX.hover(cfg.cols[j].key) }
      g.addEventListener('pointermove', show); g.addEventListener('focus', () => { const r = g.getBoundingClientRect(); show({ clientX: r.left + r.width / 2, clientY: r.top }) })
      g.addEventListener('pointerleave', () => { hideTip(); IX.hover(null) }); g.addEventListener('blur', hideTip)
      g.addEventListener('click', () => { const k = cfg.cols[j].key || cfg.rows[i].key; if (k) IX.select(k) })
      g.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); g.dispatchEvent(new Event('click')) } })
      svg.append(g)
    }
    if (cfg.selKey != null) {
      const j = cfg.cols.findIndex(c => c.key === cfg.selKey), i = cfg.rows.findIndex(r => r.key === cfg.selKey)
      if (j >= 0) svg.append(sv('rect', { class: 'sel', x: L + j * cell - 1, y: T - 1, width: cell + 1, height: nR * cell + 1, fill: 'none', 'pointer-events': 'none' }))
      if (i >= 0) svg.append(sv('rect', { class: 'sel', x: L - 1, y: T + i * cell - 1, width: nC * cell + 1, height: cell + 1, fill: 'none', 'pointer-events': 'none' }))
    }
    return svg
  }
  const legend = (lo, hi, a, b, mid) => {
    const bar = h('i', { style: `background:linear-gradient(90deg,${lo},${mid || hi},${hi})` })
    if (!mid) bar.style.background = `linear-gradient(90deg,${lo},${hi})`
    return h('div', { class: 'key' }, a, bar, b)
  }

  const draw = () => {
    const st = S.st
    if (!st) return
    const th = IX.colors(), dark = lumOf(rgb(th.bg)) < 0.2
    const M = IX.model && IX.model()
    const I = info(M)
    for (const s of [secA, secB, secC]) s.replaceChildren()
    g2.classList.remove('lc-two')
    const sel = st.selected != null ? String(st.selected) : null
    if (!I) {
      const why = !st.result ? 'Run a search first.' : M && M.explain && M.explain.embed && M.explain.embed.ok === false ? 'The query could not be embedded, so there are no cosines to show.' : 'This answer carries no cosines: they exist for routes that use vectors, once the map has been built.'
      secA.append(h('p', { class: 'lab-empty' }, why)); sh.read.textContent = ''
      secB.hidden = secC.hidden = true
      return
    }
    secB.hidden = secC.hidden = false
    const n = I.items.length, Mx = I.matrix
    const order = S.order === 'cluster' ? clusterOrder(Mx) : I.items.map((_, i) => i)
    const D = DIV[dark ? 'dark' : 'light'], mid = rgb(th.panel)
    // ---- (a) hit by hit
    let sum = 0, cnt = 0, mx = -1, mxp = [0, 0]
    const inv = new Set(); let pairs90 = 0
    for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) { const v = Mx[i][j]; sum += v; cnt++; if (v > mx) { mx = v; mxp = [i, j] } if (v > 0.9) { pairs90++; inv.add(i); inv.add(j) } }
    const mean = cnt ? sum / cnt : 0
    let lo = Infinity, hi = -Infinity
    for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) if (i !== j) { lo = Math.min(lo, Mx[i][j]); hi = Math.max(hi, Mx[i][j]) }
    if (!isFinite(lo)) { lo = 0; hi = 1 }
    const span = Math.max(mean - lo, hi - mean, 0.05)
    const divCol = v => { const t = clamp((v - mean) / span, -1, 1); return t >= 0 ? mix(mid, D.hi, t) : mix(mid, D.lo, -t) }
    const avail = Math.max(240, (secA.clientWidth || S.w) - 8)
    const twoCol = S.w >= 1100 && I.terms
    const wA = twoCol ? Math.floor(S.w * 0.54) : S.w
    const left = clamp(Math.round(wA * 0.3), 90, 210), cellA = clamp(Math.floor((Math.min(wA, 640) - left - 8) / n), 14, 52)
    const rowsA = order.map(i => ({ label: `${I.items[i].rank}  ${clip(I.items[i].title, Math.max(6, Math.floor((left - 14) / 6.3) - 4))}`, full: I.items[i].full, key: I.items[i].key }))
    const colsA = order.map(i => ({ label: String(I.items[i].rank), full: I.items[i].full, key: I.items[i].key }))
    secA.append(h('h4', {}, 'Hit against hit'),
      h('p', { class: 'lc-sub' }, 'Each cell is the cosine between two hits. Teal is more alike than the average pair, brown less alike; the middle is the mean.'),
      h('div', { class: 'wide' }, matrixSvg({
        rows: rowsA, cols: colsA, val: (r, c) => Mx[order[r]][order[c]], colour: divCol, cell: cellA, left, top: 24, fmt: v => v.toFixed(2).replace(/^0/, ''),
        aria: 'Cosine between every pair of hits', selKey: sel
      })),
      legend(css(D.lo), css(D.hi), f2(lo), f2(hi), css(mid)),
      h('p', { class: 'lc-sub', style: 'margin-top:4px' }, `Mean of the pairs ${f2(mean)}; centre colour = ${f2(mean)}.`))
    // ---- (b) term by hit
    const T = I.terms
    if (T && Array.isArray(T.terms) && T.terms.length && Array.isArray(T.matrix)) {
      g2.classList.toggle('lc-two', twoCol)
      let tlo = Infinity, thi = -Infinity
      for (const r of T.matrix) for (const v of r) { tlo = Math.min(tlo, v); thi = Math.max(thi, v) }
      const seq = v => mix(mid, D.hi, (v - tlo) / Math.max(thi - tlo, 1e-6))
      const means = T.matrix.map(r => r.reduce((a, b) => a + b, 0) / (r.length || 1))
      const top = means.indexOf(Math.max(...means)), low = means.indexOf(Math.min(...means))
      const cellB = clamp(Math.floor(((twoCol ? S.w * 0.4 : Math.min(S.w, 640)) - 100) / n), 14, 52)
      const rowsB = T.terms.map((t, i) => ({ label: clip(t, 16), full: t }))
      secB.append(h('h4', {}, 'Query word against hit'),
        h('p', { class: 'lc-sub' }, `Each word of the query embedded on its own (${Math.round(T.ms || 0)} ms), against each hit. The darker the teal, the harder the word pulls toward that hit. The bold row pulls hardest.`),
        h('div', { class: 'wide' }, matrixSvg({
          rows: rowsB, cols: colsA, val: (r, c) => T.matrix[r][order[c]], colour: seq, cell: cellB, left: 100, top: 24, fmt: v => v.toFixed(2).replace(/^0/, ''),
          aria: 'Cosine between each query word and each hit', rowMark: top, selKey: sel
        })),
        legend(css(mid), css(D.hi), f2(tlo), f2(thi)),
        h('p', { class: 'lc-sub', style: 'margin-top:4px' }, T.terms.length > 1 ? `"${T.terms[top]}" averages ${f2(means[top])}, "${T.terms[low]}" only ${f2(means[low])}.` : ''))
      I.termTop = [T.terms[top], means[top]]
    } else {
      secB.append(h('h4', {}, 'Query word against hit'),
        h('p', { class: 'lc-sub' }, 'Not computed. Tick "Explain terms" in the query bar and run the search again: every word of the query is embedded on its own and compared with each hit.'),
        h('div', { class: 'ctl' }, h('button', { type: 'button', onclick: () => { if (typeof IX.run === 'function') { IX.state.terms = true; const b = document.getElementById('lab-terms'); if (b) b.checked = true; IX.run() } } }, 'Run again with terms')))
    }
    // ---- (c) query against hit
    const q = I.query
    if (q.length) {
      const rows = order.map(i => i)
      const min = Math.min(...q), max = Math.max(...q), base = Math.min(0, min)
      const rowH = 24, labW = clamp(Math.round(S.w * 0.34), 110, 260), bw = Math.max(120, Math.min(S.w, 760) - labW - 56)
      const svg = sv('svg', { viewBox: `0 0 ${labW + bw + 56} ${rows.length * rowH + 4}`, width: labW + bw + 56, height: rows.length * rowH + 4, role: 'img', 'aria-label': 'Cosine between the query and each hit', style: `max-width:${labW + bw + 56}px;overflow:visible` })
      const scale = v => ((v - base) / Math.max(max - base, 1e-6)) * bw
      rows.forEach((i, r) => {
        const it = I.items[i], v = q[i], y = r * rowH, on = sel === it.key
        const g = sv('g', { class: 'cell', tabindex: '0', role: 'img', 'aria-label': `${it.full}: cosine to the query ${f3(v)}` })
        g.append(sv('text', { x: labW - 8, y: y + 16, 'text-anchor': 'end', class: on ? 'ink' : '' }, `${it.rank}  ${clip(it.title, Math.max(6, Math.floor((labW - 14) / 6.3) - 4))}`))
        g.append(sv('rect', { class: 'bx', x: labW, y: y + 4, width: Math.max(1, scale(v)), height: rowH - 9, fill: th.teal, 'fill-opacity': on ? 1 : 0.55 }))
        g.append(sv('text', { class: 'mono ink', x: labW + Math.max(1, scale(v)) + 6, y: y + 16 }, f3(v)))
        const show = e => { showTip(e, it.full, `cosine to the query ${f3(v)}`); IX.hover(it.key) }
        g.addEventListener('pointermove', show); g.addEventListener('pointerleave', () => { hideTip(); IX.hover(null) })
        g.addEventListener('click', () => IX.select(it.key))
        g.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); IX.select(it.key) } })
        svg.append(g)
      })
      // the bars are on the rank order of the matrix above, so the order switch moves them too
      secC.append(h('h4', {}, 'Query against hit'), h('p', { class: 'lc-sub' }, 'Cosine between the query vector and each hit, bar length from 0 to the largest. The score the ranking used may differ: this is the plain angle.'), h('div', { class: 'wide' }, svg))
    } else secC.append(h('h4', {}, 'Query against hit'), h('p', { class: 'lc-sub' }, 'The query vector is not available for this answer.'))
    // ---- the reading
    const qMean = q.length ? q.reduce((a, b) => a + b, 0) / q.length : null
    let r = pairs90 ? `${inv.size} of ${n} hits are above 0.90 similar to another hit: they say much the same thing.` : `No two hits are above 0.90 similar (closest pair ${f2(mx)}, ranks ${I.items[mxp[0]].rank} and ${I.items[mxp[1]].rank}), so the hits are not redundant.`
    if (qMean != null) r += ` Query to hit averages ${f2(qMean)}.`
    if (I.termTop) r += ` "${I.termTop[0]}" pulls hardest.`
    sh.read.textContent = r
  }

  return {
    update(state) { S.st = state; S.w = Math.round(sh.body.clientWidth) || S.w; draw() },
    destroy() { ro.disconnect(); tip.remove(); el.replaceChildren() }
  }
}

const register = () => {
  if (!window.IXLab) return false
  window.IXLab.register({ id: 'cosine', label: 'Cosine', order: 7, mount: (el, ctx) => make(el, ctx) })
  return true
}
if (!register()) { addEventListener('DOMContentLoaded', register); addEventListener('load', register) }
})()
