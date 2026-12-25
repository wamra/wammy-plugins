// Search lab, navigation views (code-index only), pure rules (no DOM): which edge kinds each level offers, how the JSON of
// `usages`, `deps` and `impact` becomes the rows a view draws, and the risk tag of an impact edge. Nothing is analysed here: each
// function only regroups what the indexer printed. The page loads this file as a plain script (window.IXNav); the tests load
// the same file with require().
;(function (root) {
'use strict'
const isObj = v => v !== null && typeof v === 'object' && !Array.isArray(v)
const num = v => (typeof v === 'number' && isFinite(v) ? v : Number(v) || 0)
const str = v => (v == null ? '' : String(v))

// ---- edge kinds ---------------------------------------------------------------------------------------------------------
const GRAPH_KINDS = { symbol: ['calls', 'implements', 'extends', 'uses'], file: ['calls', 'imports', 'implements', 'extends'], package: ['calls', 'imports', 'implements', 'extends'] }
const DEPS_KINDS = ['imports', 'calls', 'implements', 'extends']
const IMPACT_KINDS = ['calls', 'implements', 'extends', 'imports']
const USAGE_KINDS = ['call', 'read', 'write', 'type', 'other']
const kindsFor = level => GRAPH_KINDS[level] || GRAPH_KINDS.symbol
// the kinds an edge carries: graph edges send a list, deps edges send {kind: count}
const edgeKinds = e => (Array.isArray(e && e.kinds) ? e.kinds.map(str) : isObj(e && e.kinds) ? Object.keys(e.kinds) : [])
// one kind to draw an edge with when it carries several: a type relation outranks a use, a use outranks a call
const DRAW_ORDER = ['implements', 'extends', 'uses', 'imports', 'calls']
const drawKind = kinds => DRAW_ORDER.find(k => kinds.includes(k)) || kinds[0] || 'calls'
// "calls 57, implements 4" for a {kind: count} object, "calls, uses" for a list
const kindsText = k => (Array.isArray(k) ? k.map(str).join(', ') : isObj(k) ? Object.entries(k).map(([a, n]) => `${a} ${num(n)}`).join(', ') : '')
// the kinds to pass on: the picked ones in the order the level lists them, or null when the pick is the indexer's own default
const pickKinds = (picked, level, def) => {
  const all = kindsFor(level), list = all.filter(k => (picked || []).includes(k))
  return !list.length || (def && def.length === list.length && def.every(k => list.includes(k))) ? null : list
}

// ---- usages -------------------------------------------------------------------------------------------------------------
// counts per kind, then the sites grouped by file (files and lines in order)
function usagesView(j) {
  if (!isObj(j)) return null
  const counts = USAGE_KINDS.map(k => ({ kind: k, n: num(isObj(j.counts) ? j.counts[k] : 0) }))
  const files = new Map()
  for (const s of Array.isArray(j.sites) ? j.sites : []) {
    if (!isObj(s)) continue
    const p = str(s.path)
    if (!files.has(p)) files.set(p, { path: p, sites: [] })
    files.get(p).sites.push({ kind: str(s.kind), line: num(s.line), col: num(s.col), in: str(s.in), in_kind: str(s.in_kind) })
  }
  const list = [...files.values()].sort((a, b) => a.path.localeCompare(b.path))
  for (const f of list) f.sites.sort((a, b) => a.line - b.line || a.col - b.col)
  const c = isObj(j.completeness) ? j.completeness : {}
  // the sentence is the indexer's own line; when a build does not print it, only the reasons it sent are shown
  const line = str(j.completeness_line) || (Array.isArray(c.reasons) && c.reasons.length ? c.reasons.map(str).join('; ') : '')
  return { symbol: isObj(j.symbol) ? j.symbol : {}, total: num(j.total), counts, files: list, line, complete: c.complete === true, notes: (Array.isArray(j.notes) ? j.notes : []).map(str).filter(Boolean) }
}

// ---- deps ---------------------------------------------------------------------------------------------------------------
// the units the target depends on (out) and the units that depend on it (in), each reached by following the edges away from it
function depsView(j) {
  if (!isObj(j) || !isObj(j.target)) return null
  const nodes = new Map((Array.isArray(j.nodes) ? j.nodes : []).filter(isObj).map(n => [n.id, n]))
  const out = new Map(), inn = new Map()
  for (const e of Array.isArray(j.edges) ? j.edges : []) {
    if (!isObj(e) || e.from === e.to) continue;
    (out.get(e.from) || out.set(e.from, []).get(e.from)).push(e);
    (inn.get(e.to) || inn.set(e.to, []).get(e.to)).push(e)
  }
  const walk = (m, pick) => {
    const seen = new Set([j.target.id]), rows = [], q = [j.target.id]
    while (q.length) {
      const a = q.shift()
      for (const e of m.get(a) || []) {
        const b = pick(e)
        if (seen.has(b)) continue
        seen.add(b); q.push(b)
        const n = nodes.get(b)
        if (n) rows.push({ id: b, name: str(n.qualified_name), path: str(n.path), kind: str(n.kind), depth: num(n.depth), kinds: kindsText(e.kinds), sites: num(e.sites), direct: a === j.target.id })
      }
    }
    return rows.sort((x, y) => x.depth - y.depth || y.sites - x.sites || x.name.localeCompare(y.name))
  }
  const external = (Array.isArray(j.external) ? j.external : []).filter(isObj).map(x => ({ name: str(x.name), count: num(x.count), path: str(x.path), line: num(x.line) }))
  return { target: j.target, level: str(j.level), dir: str(j.dir), out: walk(out, e => e.to), in: walk(inn, e => e.from), external, hasExternal: Array.isArray(j.external), notes: (Array.isArray(j.notes) ? j.notes : []).map(str).filter(Boolean), stale: num(j.stale_files) }
}
// each cycle: how many units, the path the indexer found, and the edges of that path with their kinds
function cyclesView(j) {
  if (!isObj(j)) return null
  const cycles = (Array.isArray(j.cycles) ? j.cycles : []).filter(isObj).map(c => ({
    members: (Array.isArray(c.members) ? c.members : []).map(str),
    path: (Array.isArray(c.path) ? c.path : []).map(str),
    edges: (Array.isArray(c.edges) ? c.edges : []).filter(isObj).map(e => ({ from: str(e.from), to: str(e.to), kinds: kindsText(e.kinds) })),
  }))
  return { scope: str(j.scope), level: str(j.level), units: num(j.units), cycles, notes: (Array.isArray(j.notes) ? j.notes : []).map(str).filter(Boolean), stale: num(j.stale_files) }
}

// ---- impact -------------------------------------------------------------------------------------------------------------
// the tag the indexer prints after a line of `impact`: "risk: exact, fan-in 58, tested"; '' for a build whose edges have no risk
function riskTag(e) {
  const r = e && e.risk
  if (!isObj(r)) return ''
  return `risk: ${r.exact ? 'exact' : 'not exact'}, fan-in ${num(r.fan_in)}, ${r.tested ? 'tested' : 'untested'}`
}
// the callers in the order the indexer sent them (it sorts by risk), with their tag
function impactView(j) {
  if (!isObj(j)) return null
  const rows = (Array.isArray(j.edges) ? j.edges : []).filter(isObj).map(e => ({ kind: str(e.kind), from: str(e.from), from_kind: str(e.from_kind), to: str(e.to), path: str(e.path), line: num(e.line), depth: num(e.depth), provenance: str(e.provenance), risk: riskTag(e), tested: isObj(e.risk) ? e.risk.tested === true : null, fan_in: isObj(e.risk) ? num(e.risk.fan_in) : null }))
  return { symbol: isObj(j.symbol) ? j.symbol : {}, depth: num(j.depth), rows, hasRisk: rows.some(r => r.risk) }
}

const api = { GRAPH_KINDS, DEPS_KINDS, IMPACT_KINDS, USAGE_KINDS, kindsFor, edgeKinds, drawKind, kindsText, pickKinds, usagesView, depsView, cyclesView, riskTag, impactView }
if (typeof module !== 'undefined' && module.exports) module.exports = api
else root.IXNav = api
})(typeof window !== 'undefined' ? window : globalThis)
