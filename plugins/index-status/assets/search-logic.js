// Search lab, pure rules (no DOM): the verdict sentence of a run, the shortening of path-like names, the near-duplicate
// finder and the score scale of a route. The page loads this file as a plain script (window.IXLogic); the tests load the
// same file with require(). Every sentence is built from the data it is given: nothing here is canned text without a number.
;(function (root) {
'use strict'
const isObj = v => v !== null && typeof v === 'object' && !Array.isArray(v)
const num = v => (typeof v === 'number' && isFinite(v) ? v : Number(v))
const ms1 = v => (v == null || !isFinite(v) ? '–' : v < 10 ? v.toFixed(1) + ' ms' : v < 1000 ? Math.round(v) + ' ms' : (v / 1000).toFixed(v < 10000 ? 2 : 1) + ' s')
const thousands = n => String(Math.round(n)).replace(/\B(?=(\d{3})+(?!\d))/g, ',')
const clip = (s, n) => { s = String(s ?? '').replace(/\s+/g, ' ').trim(); return s.length > n ? s.slice(0, n - 1) + '…' : s }

// ---- names -----------------------------------------------------------------------------------------------------------
// A project name such as "Library-CloudStorage-OneDrive-Personal-OneDrive-Documents-Development-OpenClaw" is a folder path
// with the slashes turned into dashes. Show its last two segments with a leading ellipsis; the caller keeps the full text for
// title and aria-label. Anything with a space, or short, is left alone.
function shortName(s) {
  s = String(s ?? '')
  if (!s || /\s/.test(s)) return s
  if (/[\\/]/.test(s)) {
    const parts = s.split(/[\\/]+/).filter(Boolean)
    return parts.length > 2 ? '…/' + parts.slice(-2).join('/') : s
  }
  if (s.length <= 24) return s
  const parts = s.split('-').filter(Boolean)
  return parts.length >= 4 ? '…' + parts.slice(-2).join('-') : s
}

// ---- near duplicates ---------------------------------------------------------------------------------------------------
// From explain.cosine: for each hit key, the earlier hit it repeats (cosine >= limit), as {key -> {rank, cos}}; and the groups.
function duplicates(ex, hits, limit = 0.99) {
  const out = { of: new Map(), groups: [], members: 0, minCos: 1 }
  const c = ex && ex.cosine
  if (!c || !Array.isArray(c.keys) || !Array.isArray(c.matrix)) return out
  const keys = c.keys.map(String), n = keys.length
  const rankOf = new Map((hits || []).map(h => [String(h.key), h.rank]))
  const order = keys.map((k, i) => ({ k, i, r: rankOf.has(k) ? rankOf.get(k) : i + 1 })).sort((a, b) => a.r - b.r)
  const uf = keys.map((_, i) => i)
  const find = i => (uf[i] === i ? i : (uf[i] = find(uf[i])))
  for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) {
    const v = num(c.matrix[i] && c.matrix[i][j])
    if (v >= limit) { uf[find(i)] = find(j); out.minCos = Math.min(out.minCos, v) }
  }
  for (let a = 0; a < order.length; a++) {
    for (let b = 0; b < a; b++) {
      const v = num(c.matrix[order[a].i][order[b].i])
      if (v >= limit) { out.of.set(order[a].k, { rank: order[b].r, key: order[b].k, cos: v }); break }
    }
  }
  const g = new Map()
  for (let i = 0; i < n; i++) { const r = find(i); if (!g.has(r)) g.set(r, []); g.get(r).push(keys[i]) }
  out.groups = [...g.values()].filter(x => x.length > 1)
  out.members = out.groups.reduce((a, x) => a + x.length, 0)
  return out
}

// ---- score scale of a route ----------------------------------------------------------------------------------------------
// The fused score means different things per route: reciprocal-rank fusion on text and hybrid routes (small positive numbers),
// 1 - L2 distance on a vector-only route (can be negative). Return what to call it and how to draw a bar for it.
function scoreScale(ex, hits) {
  const legs = (ex && Array.isArray(ex.legs) ? ex.legs : [])
  const scores = (hits || []).map(h => num(h.score)).filter(isFinite)
  const lo = scores.length ? Math.min(...scores) : 0, hi = scores.length ? Math.max(...scores) : 0
  const l2 = legs.length === 1 && String(legs[0].metric || '').toLowerCase() === 'l2'
  const outside = scores.some(s => s < 0 || s > 1)
  if (l2 || (outside && legs.length <= 1)) {
    const span = hi - lo
    return { label: '1 − L2', hint: 'one minus the L2 distance to the query; the bar runs from the lowest to the highest of these hits', bar: s => (span > 0 ? 8 + 92 * (num(s) - lo) / span : 100), digits: 3 }
  }
  const m = hi > 0 ? hi : 1
  return { label: 'RRF', hint: 'reciprocal rank fusion: the sum over legs of 1 / (60 + rank)', bar: s => Math.max(2, Math.min(100, (num(s) / m) * 100)), digits: 4 }
}

// ---- the verdict ---------------------------------------------------------------------------------------------------------
const LEG = { fts: 'Full text', vector: 'Vector', exact: 'Exact' }
const legName = id => LEG[id] || (String(id).charAt(0).toUpperCase() + String(id).slice(1))
const ROUTE = { fts: 'Full text', vector: 'Vector', hybrid: 'Hybrid', exact: 'Exact' }
const routeName = r => ROUTE[r] || (r ? String(r).charAt(0).toUpperCase() + String(r).slice(1) : 'This')
const STAGE = {
  embed: () => 'embedding the query',
  'leg:vector': s => (num(s.rows_in) > 1 ? `the scan of ${thousands(num(s.rows_in))} vectors` : 'the vector scan'),
  'leg:fts': s => (num(s.rows_in) > 1 ? `the full-text search over ${thousands(num(s.rows_in))} rows` : 'the full-text search'),
  fuse: () => 'rank fusion',
  filter: () => 'filtering and grouping',
  hydrate: () => 'loading the rows',
}

// input: {ex: explain block or null, hits: [{key, rank, score, legs}], k, route, ms_wall}
// output: {kind, tone: 'fail'|'warn'|'note', text, parts: [raw numbers]}
function verdict(inp) {
  const ex = inp && isObj(inp.ex) ? inp.ex : null
  const hits = (inp && Array.isArray(inp.hits) ? inp.hits : [])
  const N = hits.length
  const route = (ex && ex.route) || (inp && inp.route) || ''
  const raw = [`${N} ${N === 1 ? 'hit' : 'hits'}`, route ? `route ${route}` : '', ex ? `${ms1(num(ex.total_ms))} in the indexer` : '', inp && inp.ms_wall != null ? `${ms1(num(inp.ms_wall))} wall` : ''].filter(Boolean)
  const out = (kind, tone, text) => ({ kind, tone, text, parts: raw })
  const legs = ex && Array.isArray(ex.legs) ? ex.legs : []

  // 1. failure or fallback
  if (!ex) return out('noexplain', 'fail', 'This indexer answered without an explain block, so there is nothing to read the run from.')
  if (ex.embed && ex.embed.ok === false) {
    const why = ex.embed.error ? ' (' + clip(ex.embed.error, 70) + ')' : ''
    if (!N) return out('fallback', 'fail', `Embedder down: the query could not be embedded and nothing was found${why}. Start the embedder, then run it again.`)
    const text = legs.some(l => l.id === 'fts') || /fts|hybrid|text/.test(route)
      ? `Embedder down: this run fell back to full text${why}. Start the embedder to get the vector leg.`
      : `Embedder down: the query could not be embedded, so no vector search ran${why}. Start the embedder, then run it again.`
    return out('fallback', 'fail', text)
  }
  if (!N) return out('empty', 'warn', `No hit: the query matched nothing on the ${route || 'chosen'} route. Try other words or another mode.`)

  // 2. near duplicates
  const dup = duplicates(ex, hits)
  if (dup.members) {
    const c = dup.minCos >= 0.995 ? '1.00' : dup.minCos.toFixed(2)
    const rep = dup.groups.length === 1 && dup.groups[0].length === 2 ? 'twice' : 'more than once'
    return out('duplicates', 'warn', `${dup.members} of ${N} hits are near-duplicates (cosine ${dup.minCos >= 0.995 ? c : '≥ ' + c}): the index holds the same text ${rep}.`)
  }

  // 3. the legs agree or disagree
  if (legs.length >= 2) {
    const ids = legs.map(l => l.id)
    const all = hits.filter(h => ids.every(id => h.legs && h.legs[id])).length
    const names = ids.length === 2 ? `${legName(ids[0])} and ${legName(ids[1]).toLowerCase()}` : `All ${ids.length} legs`
    if (all === N) return out('agree', 'note', `${names} agree on all ${N} hits.`)
    if (all === 0) return out('disagree', 'warn', `${names} disagree: none of the ${N} hits was found by both.`)
    return out('agree', 'note', `${names} agree on ${all} of ${N} hits.`)
  }

  // 4. the top hit stands apart
  const pool = (Array.isArray(ex.candidates) && ex.candidates.length >= 3 ? ex.candidates : hits).map(h => num(h.score)).filter(isFinite)
  if (pool.length >= 3) {
    const gaps = []
    for (let i = 1; i < pool.length; i++) gaps.push(pool[i - 1] - pool[i])
    const sorted = [...gaps].sort((a, b) => a - b)
    const med = sorted[Math.floor(sorted.length / 2)]
    const g1 = gaps[0]
    if (med > 0 && g1 >= 3 * med) return out('separation', 'note', `Top hit is clearly separated (gap ${g1.toFixed(3)} vs median gap ${med.toFixed(3)}).`)
  }

  // 5. where the time went
  const stages = (Array.isArray(ex.stages) ? ex.stages : []).filter(s => s.id !== 'route' && num(s.ms) > 0)
  const total = num(ex.total_ms) || stages.reduce((a, s) => a + num(s.ms), 0)
  if (stages.length && total > 0) {
    const slow = stages.reduce((a, s) => (num(s.ms) > num(a.ms) ? s : a), stages[0])
    const share = Math.round((num(slow.ms) / total) * 100)
    const what = (STAGE[slow.id] ? STAGE[slow.id](slow) : String(slow.label || slow.id).toLowerCase())
    return out('slowest', 'note', `${routeName(route)} search found ${N === 1 ? 'the answer' : 'its ' + N + ' hits'} in ${ms1(total)}; ${share}% of it was ${what}.`)
  }
  return out('plain', 'note', `${N} ${N === 1 ? 'hit' : 'hits'} on the ${route || 'chosen'} route.`)
}

// ---- states: what to say when there is no result to read ------------------------------------------------------------------
// One plain sentence each: what happened and what to do. `detail` is the stderr tail of the indexer, shown apart, never as JSON.
function failure(error, tail, plugin) {
  const e = String(error || '').trim(), last = clip(e, 160), name = plugin || 'the indexer'
  const detail = String(tail || '').trim()
  if (/has no --explain/.test(e)) return { kind: 'noexplain', text: `${name} cannot explain a search: its binary is older than the lab and has no --explain option. Update the plugin, then reload this page.`, detail }
  if (/did not finish within/.test(e)) return { kind: 'timeout', text: `The search did not finish within 60 s. Try fewer words or a smaller hit count, make sure the index is not being rebuilt, then run it again.`, detail }
  if (/does not answer/.test(e)) return { kind: 'server', text: 'The dashboard server did not answer. Check that index-status is still running, then run the search again.', detail }
  if (/cancel/i.test(e)) return { kind: 'cancelled', text: 'Search cancelled.', detail }
  if (/not available/.test(e)) return { kind: 'missing', text: `${name} is not installed or not found, so it cannot be searched. Install it or pass --bin, then reload this page.`, detail }
  return { kind: 'failed', text: `The search failed: ${last}. ${detail ? 'The last lines the indexer printed are below. ' : ''}Fix that, then run it again.`, detail }
}
// Indexes the host knows but cannot use, as one sentence (nothing usable) or '' (something usable).
function capsText(caps) {
  if (!caps) return 'Checking which indexes can explain a search.'
  if (caps.error) return `The dashboard could not read which indexes can explain a search (${clip(caps.error, 80)}). Reload the page; if it stays like this, the server log has the reason.`
  const list = Array.isArray(caps.indexes) ? caps.indexes : []
  if (!list.length) return 'No index was found. Start the dashboard with --root on a folder that has a code-index or specs-index, or index some sessions first.'
  if (list.some(c => c.explain && c.available)) return ''
  const old = list.filter(c => c.available && !c.explain).map(c => c.plugin)
  return old.length ? `${[...new Set(old)].join(', ')} ${old.length > 1 ? 'have' : 'has'} no --explain option, so the lab cannot read a search from ${old.length > 1 ? 'them' : 'it'}. Update ${old.length > 1 ? 'those plugins' : 'that plugin'}, then reload this page.` : 'No installed indexer is available. Install session-index, code-index or specs-index, then reload this page.'
}
// "explain terms off, no filters": what the collapsed options of a narrow screen stand for.
function optionsSummary(o) {
  const f = Object.entries((o && o.filters) || {}).filter(([, v]) => v).map(([k]) => k)
  return `explain terms ${o && o.terms ? 'on' : 'off'}, ${f.length ? f.length + (f.length === 1 ? ' filter' : ' filters') + ' (' + f.join(', ') + ')' : 'no filters'}`
}
// The keys the help overlay lists: [keys, what].
const SHORTCUTS = [
  ['g o, g c, g s', 'go to Observe, Control, Search'],
  ['1 to 7', 'switch the view (Plan, Results, Fusion, Distribution, Compare, Map, Cosine)'],
  ['/', 'jump to the query box'],
  ['Cmd or Ctrl + Enter', 'run the query, from anywhere'],
  ['Cmd or Ctrl + K', 'open the command bar'],
  ['Up and Down', 'move through the results (focus the list first)'],
  ['Left and Right', 'move between the view tabs and the index tabs'],
  ['Esc', 'close this list, then the command bar, then cancel a running search, then clear the selection'],
  ['?', 'show this list'],
]
// What Esc does next, in order: help, command bar, a running search, the selection, nothing.
const escAction = s => (s.help ? 'help' : s.palette ? 'palette' : s.busy ? 'cancel' : s.selected ? 'deselect' : 'none')

const api = { failure, capsText, optionsSummary, SHORTCUTS, escAction, shortName, duplicates, scoreScale, verdict, ms1, clip }
if (typeof module !== 'undefined' && module.exports) module.exports = api
else root.IXLogic = api
})(typeof window !== 'undefined' ? window : globalThis)
