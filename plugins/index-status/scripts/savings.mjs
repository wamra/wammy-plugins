// Savings view: what the indexes saved against a fixed "grep plus file reads" baseline.
//
// savingsOf() is a pure function of the status documents it is given: no clock, no file, no network. Every
// index reports a `savings` block (rows per day, rule version, caller, kind) and the session index may add a
// `tool_use` block from the session archive. Periods are counted back from the newest day present in the rows,
// not from today, so the same input always gives the same output.

// Dashboard constants. Bumping `version` changes how the ledger bytes are turned into tokens.
export const PARAMS = { version: 1, bytes_per_token: 4, calibration_tolerance: 0.05 }

// Every indexer command the dashboard runs is tagged as run from the dashboard, so its calls are counted apart
// from the calls an agent makes.
export const CALLER_ENV = { SESSION_INDEX_CALLER: 'lab', CODE_INDEX_CALLER: 'lab', SPECS_INDEX_CALLER: 'lab' }

export const PERIODS = [{ id: '7d', days: 7, label: 'last 7 days' }, { id: '30d', days: 30, label: 'last 30 days' }, { id: 'all', days: 0, label: 'all time' }]

const DAY = 864e5
const isDay = s => typeof s === 'string' && /^\d{4}-\d\d-\d\d$/.test(s)
const addDays = (d, n) => new Date(Date.parse(d + 'T00:00:00Z') + n * DAY).toISOString().slice(0, 10)
const num = x => (Number.isFinite(Number(x)) ? Number(x) : 0)
const finite = x => typeof x === 'number' && Number.isFinite(x)
const PLUGIN = { sessions: 'session-index', code: 'code-index', specs: 'specs-index' }

// "N found nothing" counts live rows only; past calls have no known hit count, so it says so when they are in the total
export const foundNothing = t => (t.live_calls === 0 ? '' : t.live_calls < t.calls ? `${t.zero.toLocaleString('en-US')} of ${plural(t.live_calls, 'live call')} found nothing` : `${t.zero.toLocaleString('en-US')} found nothing`)
export const plural = (n, word) => `${Number(n).toLocaleString('en-US')} ${word}${n === 1 ? '' : 's'}`

// Past index calls from the session archive (tool_use.history), one row per (hour, plugin, op).
const isHour = s => typeof s === 'string' && /^\d{4}-\d\d-\d\dT\d\d$/.test(s)
const opKind = op => (op === 'search' ? 'search' : op === 'show' || op === 'chunks' ? 'open' : 'call')
function historyOf(tu) {
  const h = tu && typeof tu.history === 'object' && tu.history ? tu.history : null
  if (!h || !finite(Number(h.rule)) || !Array.isArray(h.rows)) return null
  const rows = h.rows.filter(r => r && isHour(r.hour) && typeof r.plugin === 'string' && typeof r.op === 'string')
  if (!rows.length) return null
  return { rule: Number(h.rule), params: h.params && typeof h.params === 'object' ? h.params : null, skipped: num(h.skipped_test_builds), rows }
}

const acc = () => ({ calls: 0, live: 0, zero: 0, out_b: 0, base_b: 0, base_c: 0, fu: 0, other: { human: 0, lab: 0, other: 0 } })

function add(a, r) {
  if (r.by !== 'agent') { a.other[r.by === 'human' || r.by === 'lab' ? r.by : 'other'] += num(r.calls); return }
  a.calls += num(r.calls)
  if (!r.hist) { a.live += num(r.calls); a.zero += num(r.zero) } // a past call's hit count is not known
  a.out_b += num(r.out_b); a.base_b += num(r.base_b); a.base_c += num(r.base_c)
  if (r.kind === 'search' || r.kind === 'call') a.fu += num(r.calls) // the calls after which a plain file read may follow
}

// What the session archive says about the calls to an index (all absent without `tool_use`).
function archiveOf(tu) {
  const ic = tu && typeof tu.index_calls === 'object' && tu.index_calls ? tu.index_calls : null
  if (!ic) return { state: 'none', read_b_after: null, price_in: null, index_calls: null }
  const priced = finite(ic.price_in_usd_per_mtok)
  return {
    state: priced ? 'priced' : 'unpriced',
    read_b_after: finite(ic.read_b_after_mean) ? ic.read_b_after_mean : null,
    price_in: priced ? ic.price_in_usd_per_mtok : null,
    index_calls: { calls: num(ic.calls), result_b_mean: num(ic.result_b_mean), reads_after_mean: num(ic.reads_after_mean), read_b_after_mean: num(ic.read_b_after_mean) },
  }
}

// saved = baseline - what the index produced, signed and never clamped. Dollars exist only with archive prices.
function figures(a, arch) {
  const saved_bytes = a.base_b - a.out_b
  const f = { calls: a.calls, live_calls: a.live, zero: a.zero, out_b: a.out_b, base_b: a.base_b, base_c: a.base_c, saved_bytes, saved_tokens: saved_bytes / PARAMS.bytes_per_token, saved_calls: a.base_c - a.calls }
  if (arch.read_b_after != null) {
    f.followup_bytes = arch.read_b_after * a.fu
    f.followup_tokens = f.followup_bytes / PARAMS.bytes_per_token
    f.tokens_after_followup = f.saved_tokens - f.followup_tokens
  }
  // the lead figure: the baseline already holds one file read per lookup, so the reads that follow an index call are deducted
  f.net_basis = f.tokens_after_followup != null ? 'after_reads' : 'before_reads'
  f.net_tokens = f.tokens_after_followup != null ? f.tokens_after_followup : f.saved_tokens
  f.net_bytes = f.net_tokens * PARAMS.bytes_per_token
  if (arch.price_in != null) {
    f.usd = (f.saved_tokens * arch.price_in) / 1e6
    if (f.followup_tokens != null) { f.followup_usd = (f.followup_tokens * arch.price_in) / 1e6; f.usd_after_followup = f.usd - f.followup_usd }
    f.net_usd = f.usd_after_followup != null ? f.usd_after_followup : f.usd
  }
  return f
}

export const fmtTok = n => {
  const a = Math.abs(n), s = n < 0 ? '-' : ''
  return a >= 1e6 ? `${s}${(a / 1e6).toFixed(a >= 1e7 ? 0 : 1)}M` : a >= 1e3 ? `${s}${(a / 1e3).toFixed(a >= 1e4 ? 0 : 1)}k` : `${s}${Math.round(a)}`
}
const signTok = n => (n > 0 ? '+' : '') + fmtTok(n)

// The rule the indexers measured with (their `params`) against what the session archive measured.
function calibrationOf(tu, params) {
  const cal = tu && typeof tu.calibration === 'object' ? tu.calibration : null
  if (!cal || !params) return { state: 'none', items: [], tolerance: PARAMS.calibration_tolerance }
  const pair = (label, unit, indexer, archive, round) => ({ label, unit, indexer: finite(indexer) ? indexer : null, archive: finite(archive) ? archive : null, ok: finite(indexer) && finite(archive) && (round ? Math.round(archive) === indexer : indexer !== 0 ? Math.abs(archive - indexer) / indexer <= PARAMS.calibration_tolerance + 1e-9 : archive === 0) })
  // means are compared within the tolerance; the number of reads per grep is a whole number in the rule, so the mean is rounded to it
  const items = [
    pair('grep result', ' B', params.grep_bytes, cal.grep_b_mean, false),
    pair('file read', ' B', params.read_cap, cal.read_b_mean, false),
    pair('reads after a grep', '', params.read_files, cal.reads_after_grep_mean, true),
  ]
  const state = items.some(i => i.indexer == null || i.archive == null) ? 'none' : items.every(i => i.ok) ? 'calibrated' : 'differs'
  return { state, items, tolerance: PARAMS.calibration_tolerance }
}

function readingOf(period, rule, total, byIndex, anyAgent) {
  const when = period.id === 'all' ? 'Over all time' : `In the ${period.label}`
  if (!anyAgent) return `${when} (rule ${rule}) no agent called an index, so nothing was saved or spent.`
  const net = total.net_tokens, before = total.net_basis === 'before_reads'
  const lead = net >= 0 ? byIndex.reduce((m, x) => (x.net_tokens > m.net_tokens ? x : m), byIndex[0]) : byIndex.reduce((m, x) => (x.net_tokens < m.net_tokens ? x : m), byIndex[0])
  const who = byIndex.length > 1 && lead ? ` The largest ${net >= 0 ? 'saving' : 'cost'} was ${lead.label} (${signTok(lead.net_tokens)}).` : ''
  const verb = net >= 0 ? 'saved' : 'cost', amount = fmtTok(Math.abs(net))
  return before
    ? `${when} (rule ${rule}) the indexes ${verb} a net ${amount} tokens before follow-up reads, against grep and file reads (estimated).${who}`
    : `${when} (rule ${rule}) the indexes ${verb} a net ${amount} tokens against grep and file reads (estimated).${who}`
}

export function savingsOf(indexes) {
  const src = (indexes || []).filter(ix => ix && ix.savings && typeof ix.savings === 'object')
  const tu = ((indexes || []).find(ix => ix && ix.tool_use && typeof ix.tool_use === 'object') || {}).tool_use || null
  const hist = historyOf(tu)
  if (!src.length && !hist) return null
  const pluginOf = ix => ix.plugin || PLUGIN[ix.kind] || ix.kind

  const ixList = [], rows = []
  for (const ix of src) {
    const kind = ix.kind
    const e = { key: `${kind}|${ix.id}`, kind, id: String(ix.id ?? ''), plugin: pluginOf(ix) }
    ixList.push(e)
    for (const r of Array.isArray(ix.savings.rows) ? ix.savings.rows : []) if (r && isDay(r.day) && finite(Number(r.rule))) rows.push({ e, ...r, rule: Number(r.rule) })
  }
  const multi = {}
  for (const e of ixList) multi[e.kind] = (multi[e.kind] || 0) + 1
  for (const e of ixList) e.label = multi[e.kind] > 1 ? `${e.plugin} · ${e.id}` : e.plugin

  // History is added for the time before a plugin's own ledger starts: the hour of the earliest `since` of its indexes.
  // A plugin with no ledger takes all of it.
  const cutoff = {}
  for (const ix of src) {
    const pl = pluginOf(ix), b = ix.savings
    const own = (Array.isArray(b.rows) ? b.rows : []).map(r => r && r.day).filter(isDay).sort()[0]
    const from = typeof b.since === 'string' && b.since.length >= 13 ? b.since.slice(0, 13) : own ? own + 'T00' : ''
    if (from && (!cutoff[pl] || from < cutoff[pl])) cutoff[pl] = from
  }
  const histE = {}
  if (hist) {
    for (const r of hist.rows) {
      if (cutoff[r.plugin] && !(r.hour < cutoff[r.plugin])) continue
      const e = histE[r.plugin] ||= { key: `history|${r.plugin}`, kind: 'history', id: r.plugin, plugin: r.plugin, label: `${r.plugin} · history`, tag: 'from archive' }
      rows.push({ e, day: r.hour.slice(0, 10), rule: hist.rule, by: 'agent', hist: true, kind: opKind(r.op), op: r.op, calls: num(r.calls), zero: num(r.zero), out_b: num(r.out_b), base_b: num(r.base_b), base_c: num(r.base_c) })
    }
  }

  const days = rows.map(r => r.day).sort()
  const newest = days.length ? days[days.length - 1] : '', first = days.length ? days[0] : ''
  const arch = archiveOf(tu)

  // the indexers' own constants, per rule: a block states the parameters of its current rule only
  const paramsByRule = {}
  for (const ix of src) {
    const b = ix.savings
    if (b.params && typeof b.params === 'object' && finite(Number(b.rule))) {
      const k = String(Number(b.rule)), j = JSON.stringify(b.params)
      if (!paramsByRule[k]) paramsByRule[k] = { params: b.params, conflict: false, json: j }
      else if (paramsByRule[k].json !== j) paramsByRule[k].conflict = true
    }
  }
  if (hist && hist.params && !paramsByRule[String(hist.rule)]) paramsByRule[String(hist.rule)] = { params: hist.params, conflict: false, json: JSON.stringify(hist.params) }
  const installed = [...new Set(src.map(pluginOf).concat((indexes || []).filter(ix => ix && typeof ix === 'object').map(pluginOf)))]
  const rulesAll = [...new Set(rows.map(r => r.rule))].sort((a, b) => b - a)

  const periods = PERIODS.map(p => {
    const from = !newest ? '' : p.id === 'all' ? first : addDays(newest, -(p.days - 1))
    const inP = rows.filter(r => r.day >= from)
    const rules = [...new Set(inP.map(r => r.rule))].sort((a, b) => b - a).map(rule => {
      const rs = inP.filter(r => r.rule === rule)
      const total = acc(), byIx = new Map(), byDay = new Map()
      for (const r of rs) {
        add(total, r)
        if (!byIx.has(r.e.key)) byIx.set(r.e.key, { e: r.e, a: acc() })
        add(byIx.get(r.e.key).a, r)
        if (!byDay.has(r.day)) byDay.set(r.day, acc())
        add(byDay.get(r.day), r)
      }
      // every installed index plugin is visible: one without a single call in the period gets a zero row
      for (const pl of installed) {
        if ([...byIx.values()].some(x => x.e.plugin === pl)) continue
        const ix = (indexes || []).find(i => i && pluginOf(i) === pl)
        byIx.set(`zero|${pl}`, { e: { kind: ix.kind, id: '', plugin: pl, label: pl }, a: acc() })
      }
      const by_index = [...byIx.values()].map(({ e, a }) => ({ kind: e.kind, id: e.id, plugin: e.plugin, label: e.label, ...(e.tag ? { tag: e.tag } : {}), ...figures(a, arch), ...(e.kind === 'history' ? { zero: null } : {}), other: a.other }))
        .sort((x, y) => y.net_tokens - x.net_tokens || (x.label < y.label ? -1 : 1))
      const dayRows = [...byDay.entries()].sort((x, y) => (x[0] < y[0] ? -1 : 1)).map(([day, a]) => ({ day, calls: a.calls, out_b: a.out_b, base_b: a.base_b, saved_bytes: a.base_b - a.out_b, saved_tokens: (a.base_b - a.out_b) / PARAMS.bytes_per_token, net_tokens: (a.base_b - a.out_b - (arch.read_b_after != null ? arch.read_b_after * a.fu : 0)) / PARAMS.bytes_per_token }))
      const t = figures(total, arch)
      const anyAgent = total.calls > 0
      return { rule, total: t, by_index, days: dayRows, other: total.other, reading: readingOf(p, rule, t, by_index, anyAgent) }
    })
    return { id: p.id, label: p.label, from, to: newest, rules }
  })

  // what building the indexes cost: the measured speed of every model, all time (the daily series carries no tokens)
  const build = { wall_ms: 0, items: 0, tokens: 0, since: '', models: 0 }
  for (const ix of indexes) for (const m of ix.models || []) {
    const s = m && m.speed
    if (!s) continue
    build.models++; build.wall_ms += num(s.wall_ms); build.items += num(s.items); build.tokens += num(s.tokens_in) + num(s.tokens_out)
    if (s.since && (!build.since || s.since < build.since)) build.since = s.since
  }

  const newestRule = rulesAll[0]
  const cur = paramsByRule[String(newestRule)] || null
  const calibration = calibrationOf(tu, cur && cur.params)
  return {
    params: PARAMS,
    newest, first,
    rules: rulesAll,
    indexer_params: Object.fromEntries(Object.entries(paramsByRule).map(([k, v]) => [k, { ...v.params, ...(v.conflict ? { conflict: true } : {}) }])),
    archive: { state: arch.state, index_calls: arch.index_calls, ...(arch.price_in != null ? { price_in_usd_per_mtok: arch.price_in } : {}) },
    calibration,
    history: hist ? { rule: hist.rule, params: hist.params, skipped_test_builds: hist.skipped, calls: rows.filter(r => r.e.kind === 'history').reduce((n, r) => n + r.calls, 0) } : null,
    periods,
    build: build.models ? build : null,
  }
}

// A few console lines for the 30-day figure of the newest rule (nothing when there is no data in that period).
export function savingsLines(sv) {
  if (!sv) return []
  const p = sv.periods.find(x => x.id === '30d'), r = p && p.rules[0]
  if (!r) return []
  const t = r.total, L = []
  L.push(`${t.net_tokens < 0 ? 'cost' : 'saved'} ${fmtTok(Math.abs(t.net_tokens))} tokens net${t.net_basis === 'before_reads' ? ' before follow-up reads' : ''} in the ${p.label} (estimated, rule ${r.rule}) · ${plural(t.calls, 'agent call')}${foundNothing(t) ? ' · ' + foundNothing(t) : ''}`)
  L.push(`output measured ${fmtTok(t.out_b / PARAMS.bytes_per_token)} tokens · grep and reads would have been ${fmtTok(t.base_b / PARAMS.bytes_per_token)}${t.followup_tokens != null ? ` · follow-up reads ${fmtTok(t.followup_tokens)}` : ''} (estimated)`)
  if (r.by_index.length > 1) L.push(r.by_index.slice(0, 3).map(x => `${x.label} ${signTok(x.net_tokens)}`).join(' · '))
  if (t.net_usd != null) L.push(`about $${t.net_usd < 0 ? "-" : ""}${Math.abs(t.net_usd).toFixed(2)} of input at the archive price (estimate, from the session archive)`)
  const o = r.other.human + r.other.lab + r.other.other
  if (o) L.push(`${plural(o, 'call')} by people or the dashboard ${o === 1 ? 'is' : 'are'} not counted`)
  return L
}
