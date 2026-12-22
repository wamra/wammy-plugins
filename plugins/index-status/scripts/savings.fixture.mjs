// Test fixtures for the Savings view: status documents (schema index-status/1) of the three indexers.
//   savingsFixture({ archive: 'priced' | 'unpriced' | 'none', history: historyFixture() | null })  every index reports a `savings` block
//   plainFixture()                                                the same indexes with no `savings` block
// Dates: the newest day is 2026-12-21. Rule 1 ran until 2026-12-17, rule 2 since 2026-12-18.

const stage = (id, label, total, done) => ({ id, label, unit: 'items', total, done, pending: 0, failed: 0 })
const envelope = (plugin, indexes) => ({ schema: 'index-status/1', plugin, version: 'v9.9.9', taken: '2026-12-21T18:00:00Z', indexes })

const row = (day, rule, by, kind, op, calls, zero, out_b, base_b, base_c) => ({ day, rule, by, kind, op, calls, zero, out_b, base_b, base_c })

const P1 = { grep_bytes: 2298, read_cap: 3513, read_files: 1, tool_output_cap: 30000 }
const P2 = { grep_bytes: 2400, read_cap: 3600, read_files: 1, tool_output_cap: 30000 }

const block = (rows, rule = 2) => ({ rule, params: rule === 2 ? P2 : P1, since: '2026-11-25T00:00:00Z', last: '2026-12-21T18:00:00Z', rows })

const speed = (items, ms, tin, tout) => ({ stage: 'embed', model: 'ollama|embeddinggemma|768|x|v1', since: '2026-11-25T10:00:00Z', last: '2026-12-21T11:00:00Z', calls: items, items, failed: 0, chars_in: items * 400, chars_out: 0, tokens_in: tin, tokens_out: tout, ms, wall_ms: ms, by_day: [['2026-12-18', items, ms, ms]] })
const models = sp => [{ stage: 'embed', label: 'Embedding', model: 'ollama|embeddinggemma|768|x|v1', current: true, unit: 'chunks', items: { total: 1000, done: 1000, pending: 0, failed: 0 }, by_day: [['2026-12-18', 1000]], speed: sp }]

// Past index calls from the session archive (tool_use.history). The ledgers all start on 2026-11-25, so the rows from
// 2026-11-22 to 2026-11-24 are the ones the dashboard adds; the 2026-12-02 row falls after the cutoff and is not.
const hrow = (hour, plugin, op, calls, out_b, base_b, base_c) => ({ hour, plugin, op, calls, zero: 0, out_b, base_b, base_c })
export const historyFixture = (rule = 2) => ({
  rule, params: rule === 2 ? { grep_bytes: 2400, read_cap: 3600, read_files: 1 } : { grep_bytes: 2298, read_cap: 3513, read_files: 1 }, skipped_test_builds: 40,
  rows: [
    hrow('2026-11-22T09', 'session-index', 'search', 10, 30000, 60000, 20),
    hrow('2026-11-24T15', 'session-index', 'files', 4, 8000, 24000, 8),
    hrow('2026-11-24T15', 'code-index', 'search', 8, 16000, 48000, 16),
    hrow('2026-11-24T16', 'code-index', 'show', 3, 9000, 0, 0),
    hrow('2026-11-24T22', 'code-index', 'callers', 5, 10000, 30000, 10),
    hrow('2026-12-02T09', 'session-index', 'search', 7, 21000, 42000, 14), // after the ledger started: already in the ledger
  ],
})

const toolUse = (archive, history) => ({
  since: '2026-11-01T00:00:00Z', last: '2026-12-21T18:00:00Z',
  rows: [{ day: '2026-12-21', class: 'grep', calls: 120, with_result: 120, result_b: 300120 }],
  calibration: { grep_b_mean: 2298, read_b_mean: 3513, reads_after_grep_mean: 0.92, grep_calls: 19854, read_calls: 24924 },
  index_calls: {
    calls: 412, result_b_mean: 2348, reads_after_mean: 0.67, read_b_after_mean: 2353, turns_after_mean: 14.2,
    ...(archive === 'priced' ? { price_in_usd_per_mtok: 5.0, price_cache_read_usd_per_mtok: 0.5 } : {}),
  },
  ...(history ? { history } : {}),
})

export function savingsFixture({ archive = 'priced', history = null } = {}) {
  const sessionRows = [
    // rule 1
    row('2026-11-25', 1, 'agent', 'search', 'search', 30, 3, 70000, 410000, 45),
    row('2026-12-01', 1, 'agent', 'search', 'search', 40, 2, 90000, 520000, 60),
    row('2026-12-10', 1, 'agent', 'search', 'search', 25, 6, 60000, 300000, 35),
    row('2026-12-10', 1, 'human', 'search', 'search', 5, 0, 12000, 40000, 5),
    // a day that cost more than it saved: big opens, little baseline
    row('2026-12-15', 1, 'agent', 'open', 'open', 20, 0, 500000, 0, 0),
    row('2026-12-15', 1, 'agent', 'search', 'search', 4, 1, 9000, 20000, 6),
    // rule 2
    row('2026-12-18', 2, 'agent', 'search', 'search', 35, 4, 80000, 520000, 55),
    row('2026-12-20', 2, 'agent', 'search', 'search', 28, 0, 64000, 380000, 40),
    row('2026-12-21', 2, 'agent', 'search', 'search', 22, 1, 52000, 300000, 31),
    row('2026-12-21', 2, 'agent', 'open', 'open', 6, 0, 14000, 0, 0),
    row('2026-12-21', 2, 'lab', 'search', 'search', 9, 0, 21000, 90000, 9),
    row('2026-12-21', 2, 'other', 'search', 'search', 2, 0, 4000, 9000, 2),
  ]
  const apiRows = [
    row('2026-12-08', 1, 'agent', 'search', 'search', 50, 5, 110000, 700000, 75),
    row('2026-12-08', 1, 'agent', 'call', 'callers', 20, 2, 30000, 220000, 22),
    row('2026-12-19', 2, 'agent', 'search', 'search', 45, 3, 100000, 650000, 66),
    row('2026-12-19', 2, 'agent', 'call', 'impact', 12, 1, 90000, 400000, 25),
    row('2026-12-21', 2, 'agent', 'call', 'graph', 9, 0, 70000, 260000, 14),
    row('2026-12-21', 2, 'lab', 'call', 'callers', 3, 0, 5000, 30000, 3),
  ]
  const webRows = [
    row('2026-12-20', 2, 'agent', 'search', 'search', 14, 2, 30000, 150000, 20),
    row('2026-12-21', 2, 'agent', 'search', 'search', 11, 1, 25000, 120000, 16),
    row('2026-12-21', 2, 'human', 'search', 'search', 4, 0, 9000, 30000, 4),
  ]
  const specsRows = [
    row('2026-12-19', 2, 'agent', 'search', 'search', 8, 1, 20000, 90000, 11),
    row('2026-12-21', 2, 'agent', 'call', 'coverage', 2, 0, 60000, 50000, 4),
  ]
  const sess = { id: 'archive', kind: 'sessions', path: '/x', state: 'ok', size_bytes: 1 << 30, stages: [stage('files', 'Transcript files', 10, 10)], counts: {}, attention: [], checks: [], last_run: { finished: '2026-12-21T17:00:00Z', outcome: 'ok', summary: 'ok' }, models: models(speed(1000, 100000, 80000, 0)), savings: block(sessionRows) }
  if (archive !== 'none') sess.tool_use = toolUse(archive, history)
  const repo = (id, rows) => ({ id, kind: 'code', path: `/r/${id}`, state: 'ok', stages: [stage('files', 'Source files', 1, 1)], counts: {}, attention: [], checks: [], savings: block(rows) })
  return {
    session: envelope('session-index', [sess]),
    code: envelope('code-index', [{ ...repo('api', apiRows), models: models(speed(400, 40000, 30000, 0)) }, repo('web', webRows)]),
    specs: envelope('specs-index', [{ id: 'proj', kind: 'specs', path: '/r/proj', state: 'ok', stages: [stage('documents', 'Documents', 3, 3)], counts: {}, attention: [], checks: [], savings: block(specsRows) }]),
  }
}

export function plainFixture() {
  const f = savingsFixture({ archive: 'none' })
  for (const env of Object.values(f)) for (const ix of env.indexes) { delete ix.savings; delete ix.tool_use }
  return f
}
