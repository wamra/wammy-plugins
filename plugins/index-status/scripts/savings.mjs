// Savings view: what the indexes saved against looking the same things up with grep and file reads.
//
//   saved bytes = lookups that found something x cost of one hunt - bytes the index returned
//
// savingsOf() is a pure function of the status documents and options it is given: no clock, no file, no network.
// The calls come from the session archive (tool_use.history of session-index); without it, from the ledgers the
// indexes keep themselves (the `savings` block of status). Periods are counted back from the newest day present
// in the rows, not from today, so the same input always gives the same output.

// A hunt is the run of grep, read and find calls it takes to look something up without an index. These are the
// cost used until this machine has measured its own, and the least a measured cost counts.
export const HUNT_BYTES = 21036
export const HUNT_CALLS = 7
export const HUNT_MIN_N = 30 // a mean over fewer hunts is not used

export const PARAMS = { version: 3, bytes_per_token: 4 }

// Every indexer command the dashboard runs is tagged as run from the dashboard, so its calls are counted apart
// from the calls an agent makes.
export const CALLER_ENV = { SESSION_INDEX_CALLER: 'lab', CODE_INDEX_CALLER: 'lab', SPECS_INDEX_CALLER: 'lab' }

export const PERIODS = [{ id: '7d', days: 7, label: 'last 7 days' }, { id: '30d', days: 30, label: 'last 30 days' }, { id: 'all', days: 0, label: 'all time' }]

const DAY = 864e5
const isDay = s => typeof s === 'string' && /^\d{4}-\d\d-\d\d$/.test(s)
const isHour = s => typeof s === 'string' && /^\d{4}-\d\d-\d\dT\d\d$/.test(s)
const addDays = (d, n) => new Date(Date.parse(d + 'T00:00:00Z') + n * DAY).toISOString().slice(0, 10)
const num = x => (Number.isFinite(Number(x)) ? Number(x) : 0)
const finite = x => typeof x === 'number' && Number.isFinite(x)
const PLUGIN = { sessions: 'session-index', code: 'code-index', specs: 'specs-index' }

export const plural = (n, word) => `${Number(n).toLocaleString('en-US')} ${word}${n === 1 ? '' : 's'}`
// "found nothing" is known only for the calls an index logged itself
export const foundNothing = t => (t.live_calls ? `${t.zero.toLocaleString('en-US')} of ${plural(t.live_calls, 'live call')} found nothing` : '')

// Past index calls from the session archive, one row per (hour, plugin, op); null when it has none.
function historyOf(tu) {
  const rows = tu?.history?.rows
  if (!Array.isArray(rows)) return null
  const ok = rows.filter(r => r && isHour(r.hour) && typeof r.plugin === 'string')
  return ok.length ? ok : null
}

// The cost of one lookup without an index: the override, else this machine's mean hunt (never below the built-in
// one), else the built-in one, which is then "uncalibrated".
function huntOf(tu, override) {
  const h = tu?.hunt, n = num(h?.n)
  const mean_bytes = finite(h?.mean_bytes) ? h.mean_bytes : null, mean_calls = finite(h?.mean_calls) ? h.mean_calls : null
  const measured = n >= HUNT_MIN_N && mean_bytes != null
  const set = finite(override) && override > 0
  return {
    bytes: set ? override : measured ? Math.max(mean_bytes, HUNT_BYTES) : HUNT_BYTES,
    calls: measured && mean_calls != null ? Math.max(mean_calls, HUNT_CALLS) : HUNT_CALLS,
    source: set ? 'override' : measured ? 'measured' : 'uncalibrated',
    n, mean_bytes, mean_calls,
  }
}

const acc = () => ({ calls: 0, hits: 0, out_b: 0, live: 0, zero: 0, other: { human: 0, lab: 0, other: 0 } })

// A row counts in up to two ways: `source` rows give calls, lookups and returned bytes; ledger rows of an agent
// give the live found-nothing count. Ledger rows of anyone else are only counted apart.
function add(a, r) {
  if (r.other) { a.other[r.other] += r.calls; return }
  if (r.source) { a.calls += r.calls; a.hits += r.hits; a.out_b += r.out_b }
  if (r.live) { a.live += r.calls; a.zero += r.zero }
}

// saved = baseline - what the index returned, signed and never clamped. Dollars exist only with archive prices.
function figures(a, hunt, price) {
  const base_b = a.hits * hunt.bytes, base_c = a.hits * hunt.calls
  const saved_bytes = base_b - a.out_b, saved_tokens = saved_bytes / PARAMS.bytes_per_token
  return {
    calls: a.calls, live_calls: a.live, zero: a.zero, lookups_found: a.hits, out_b: a.out_b, base_b, base_c,
    saved_bytes, saved_pct: base_b ? (saved_bytes / base_b) * 100 : null, saved_tokens, saved_calls: base_c - a.calls,
    ...(price != null ? { usd: (saved_tokens * price) / 1e6 } : {}),
  }
}

export const fmtTok = n => {
  const a = Math.abs(n), s = n < 0 ? '-' : ''
  return a >= 1e6 ? `${s}${(a / 1e6).toFixed(a >= 1e7 ? 0 : 1)}M` : a >= 1e3 ? `${s}${(a / 1e3).toFixed(a >= 1e4 ? 0 : 1)}k` : `${s}${Math.round(a)}`
}
const signTok = n => (n > 0 ? '+' : '') + fmtTok(n)

export function savingsOf(indexes, { huntBytes } = {}) {
  const src = (indexes || []).filter(ix => ix && ix.savings && typeof ix.savings === 'object')
  const tu = ((indexes || []).find(ix => ix && ix.tool_use && typeof ix.tool_use === 'object') || {}).tool_use || null
  const hist = historyOf(tu)
  if (!src.length && !hist) return null
  const pluginOf = ix => ix.plugin || PLUGIN[ix.kind] || ix.kind

  const ledger = []
  for (const ix of src) for (const r of Array.isArray(ix.savings.rows) ? ix.savings.rows : []) if (r && isDay(r.day)) ledger.push({ plugin: pluginOf(ix), r })

  // how often a plugin's calls found nothing, from its own agent rows: the archive has no hit count
  const seen = {}
  for (const { plugin, r } of ledger) {
    if (r.by !== 'agent') continue
    const x = (seen[plugin] ||= { calls: 0, zero: 0 })
    x.calls += num(r.calls); x.zero += num(r.zero)
  }
  const foundRate = pl => (seen[pl]?.calls ? Math.max(0, 1 - seen[pl].zero / seen[pl].calls) : 1)

  // A lookup is a call of an op that has a baseline (searches and the like; not opens). The baseline's size is
  // not used.
  const rows = []
  for (const { plugin, r } of ledger) {
    const calls = num(r.calls), zero = num(r.zero)
    if (r.by !== 'agent') { rows.push({ plugin, day: r.day, calls, other: r.by === 'human' || r.by === 'lab' ? r.by : 'other' }); continue }
    rows.push({ plugin, day: r.day, calls, zero, out_b: num(r.out_b), hits: num(r.base_b) > 0 ? Math.max(0, calls - zero) : 0, source: !hist, live: true })
  }
  for (const r of hist || []) {
    const calls = num(r.calls)
    rows.push({ plugin: r.plugin, day: r.hour.slice(0, 10), calls, out_b: num(r.out_b), hits: num(r.base_b) > 0 ? calls * foundRate(r.plugin) : 0, source: true })
  }

  const days = rows.map(r => r.day).sort()
  const newest = days.length ? days[days.length - 1] : '', first = days.length ? days[0] : ''
  const hunt = huntOf(tu, huntBytes)
  const price = finite(tu?.index_calls?.price_in_usd_per_mtok) ? tu.index_calls.price_in_usd_per_mtok : null
  const installed = [...new Set((indexes || []).filter(ix => ix && typeof ix === 'object').map(pluginOf))]

  const periods = PERIODS.map(p => {
    const from = !newest ? '' : p.id === 'all' ? first : addDays(newest, -(p.days - 1))
    const inP = rows.filter(r => r.day >= from)
    // one row per plugin, summed over its repositories
    const total = acc(), byPlugin = new Map(), byDay = new Map()
    for (const r of inP) {
      add(total, r)
      if (!byPlugin.has(r.plugin)) byPlugin.set(r.plugin, acc())
      add(byPlugin.get(r.plugin), r)
      if (!byDay.has(r.day)) byDay.set(r.day, acc())
      add(byDay.get(r.day), r)
    }
    // every installed index plugin is visible: one without a single call in the period gets a zero row
    for (const pl of installed) if (!byPlugin.has(pl)) byPlugin.set(pl, acc())
    const by_index = [...byPlugin].map(([plugin, a]) => ({ plugin, label: plugin, ...figures(a, hunt, price), ...(a.live ? {} : { zero: null }), other: a.other }))
      .sort((x, y) => y.saved_tokens - x.saved_tokens || (x.label < y.label ? -1 : 1))
    const dayRows = [...byDay].sort((x, y) => (x[0] < y[0] ? -1 : 1)).map(([day, a]) => {
      const { calls, out_b, base_b, saved_bytes, saved_tokens } = figures(a, hunt, null)
      return { day, calls, out_b, base_b, saved_bytes, saved_tokens }
    })
    return { id: p.id, label: p.label, from, to: newest, total: inP.length ? figures(total, hunt, price) : null, by_index, days: dayRows, other: total.other }
  })

  // what building the indexes cost: the measured speed of every model, all time (the daily series carries no tokens)
  const build = { wall_ms: 0, items: 0, tokens: 0, since: '', models: 0 }
  for (const ix of indexes) for (const m of ix.models || []) {
    const s = m && m.speed
    if (!s) continue
    build.models++; build.wall_ms += num(s.wall_ms); build.items += num(s.items); build.tokens += num(s.tokens_in) + num(s.tokens_out)
    if (s.since && (!build.since || s.since < build.since)) build.since = s.since
  }

  return {
    params: PARAMS,
    hunt,
    source: hist ? 'archive' : 'ledger',
    newest, first,
    ...(price != null ? { price_in_usd_per_mtok: price } : {}),
    periods,
    build: build.models ? build : null,
  }
}

const HUNT_WORDS = { measured: 'measured', uncalibrated: 'uncalibrated', override: 'set by INDEX_STATUS_HUNT_BYTES' }

// A few console lines for the 30-day figure (nothing when there is no data in that period).
export function savingsLines(sv) {
  const p = sv?.periods.find(x => x.id === '30d'), t = p?.total
  if (!t) return []
  const L = []
  L.push(`${t.saved_tokens < 0 ? 'cost' : 'saved'} ${fmtTok(Math.abs(t.saved_tokens))} tokens net in the ${p.label} (estimated) · ${plural(t.calls, 'agent call')}${foundNothing(t) ? ' · ' + foundNothing(t) : ''}`)
  L.push(`output measured ${fmtTok(t.out_b / PARAMS.bytes_per_token)} tokens · grep and reads would have been ${fmtTok(t.base_b / PARAMS.bytes_per_token)} (estimated) · ${Math.round(sv.hunt.bytes).toLocaleString('en-US')} B a lookup, ${HUNT_WORDS[sv.hunt.source]}`)
  if (p.by_index.length > 1) L.push(p.by_index.slice(0, 3).map(x => `${x.label} ${signTok(x.saved_tokens)}`).join(' · '))
  if (t.usd != null) L.push(`about $${t.usd < 0 ? '-' : ''}${Math.abs(t.usd).toFixed(2)} of input at the archive price (estimate, from the session archive)`)
  const o = p.other.human + p.other.lab + p.other.other
  if (o) L.push(`${plural(o, 'call')} by people or the dashboard ${o === 1 ? 'is' : 'are'} not counted`)
  return L
}
