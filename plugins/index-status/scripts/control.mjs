// index-status control plane: the /api/* routes of `serve` mode.
//
// A fixed table of command templates is the only thing that can run. Every command is started with an
// argv array (never a shell string); user input only ever fills a typed value slot (an integer, a boolean,
// a choice from a list, a pattern-checked word or a checked path), never a flag name. A command that
// destroys or rewrites something needs a confirmation the server checks. A passphrase goes to the
// command's stdin only: never into argv, a job record or a log.
// Every /api request needs the per-start token, the Host check of the server and an Origin that is absent
// or the server's own.
import { execFile, spawn } from 'node:child_process'
import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { CALLER_ENV } from './savings.mjs'

const MAX_BODY = 64 * 1024
const MAX_LOG_CHUNK = 256 * 1024
const KEEP_JOBS = 50
const KILL_AFTER_MS = 10_000
const DRY_VALID_MS = 10 * 60_000
// A key is secret when one of its words (split at _ . - and so on) ends in key, token, secret or password:
// api_key_env and key_dir are, max_tokens is not.
const isSecretName = name => String(name).split(/[^A-Za-z0-9]+/).some(w => /(key|token|secret|password)$/i.test(w))

// ---- the catalogue -----------------------------------------------------------------------------------------------
// One entry per button. The same entry drives the preview (the exact command), the confirmation check and the run.
//   group    primary | maintain | report | danger
//   args     typed value slots: int, bool, enum, text (pattern), path (inside the root), newfile (inside the root,
//            not there yet), dir (absolute), file (absolute, existing)
//   build    (args, ix) -> argv after the binary
//   confirm  what the run does (text, or a function of the args): the run needs `confirm` equal to the index name
//   dry      (args, ix) -> argv of the dry run; dryFirst: a successful one is needed before the real run
//   secret   (args) -> { repeat, optional }: a passphrase the command reads from stdin, never from argv
//   stop     false: the job cannot be stopped from the dashboard and is left running when the server stops

const INT = (name, label, max = 10_000_000, min = 1) => ({ name, type: 'int', label, min, max })
const BOOL = (name, label) => ({ name, type: 'bool', label })
const ENUM = (name, label, values) => ({ name, type: 'enum', label, values })
const TEXT = (name, label, re, hint, more = {}) => ({ name, type: 'text', label, re, hint, ...more })
const SLOT = (type, name, label, more = {}) => ({ name, type, label, ...more })
const flag = (on, ...f) => (on ? f : [])
const opt = (name, v) => (v === undefined || v === null || v === '' ? [] : [name, String(v)])
const minutes = (name, v) => (v === undefined ? [] : [name, v === 0 ? '0' : `${v}m`])
const pick = (name, v, dflt) => (v && v !== dflt ? [name, v] : [])

// chunks the status says still wait for an embedding (session-index only; 0 when the field is missing)
const embedBacklog = ix => Number((ix.stages || []).find(s => s.id === 'embedded')?.pending) || 0
const backlogGuard = (a, ix) => { const n = embedBacklog(ix); return n > 0 && !a.ignore_backlog ? `summarize is blocked while ${n} chunks wait to be embedded: run embed first, or set ignore_backlog to override` : '' }

// A button: act(label, group, help, argv | build(args, ix), extras)
const act = (label, group, help, build, more = {}) => ({ label, group, help, args: [], build: typeof build === 'function' ? build : () => build, ...more })
// specs-index takes --root DIR with every command: it goes right after the command words.
const specs = (words, build = () => []) => (a, ix) => [...words, '--root', ix.path, ...build(a, ix)]

const restoreArgv = a => {
  const inPlace = a.to === 'their original places'
  if (inPlace && a.dir) throw bad('leave the folder empty when restoring to the original places')
  if (!inPlace && !a.dir) throw bad('dir is required to restore into a folder')
  return ['restore', ...(inPlace ? ['--in-place'] : ['--to', a.dir]), ...flag(a.file_history, '--with-file-history'), ...flag(a.profile_dirs, '--with-profile-dirs'), '--', a.session]
}
const catchUpArgv = a => ['catch-up', ...minutes('--budget', a.budget_minutes), ...pick('--max-load', a.max_load, '0.7'), ...flag(a.force, '--force')]
const EVERY = ['30m', '5m', '10m', '15m', '1h', '2h', '6h', '12h', '24h']
const scheduleArgv = a => ['install-schedule', '--every', a.every || EVERY[0]]
const codeSummarizeArgv = a => ['summarize', ...pick('--kind', a.kind, 'config default'), ...opt('--limit', a.limit), ...minutes('--budget', a.budget_minutes), ...flag(a.ignore_backlog, '--ignore-backlog'), ...flag(a.force, '--force')]
const EMBED_AFTER = ENUM('embed', 'Embedding after the run', ['default', 'embed', 'no-embed'])
const embedFlag = v => (v === 'embed' ? ['--embed'] : v === 'no-embed' ? ['--no-embed'] : [])

export const ACTIONS = {
  'session-index': {
    update: act('Update', 'primary', 'Archive new and changed transcripts, then embed what is waiting.', ['sweep', '--embed']),
    summarize: act('Summarize', 'primary', 'Write summaries for items that have none (calls the configured model).',
      a => ['summarize', ...opt('--max', a.max), ...minutes('--budget', a.budget_minutes), ...pick('--kind', a.kind, 'all'), ...opt('--model', a.model), ...opt('--parallel', a.parallel), ...flag(a.retry_failed, '--retry-failed'), ...flag(a.ignore_backlog, '--ignore-backlog')], {
        args: [INT('max', 'Stop after this many summaries'), INT('budget_minutes', 'Stop after this many minutes (0 = no limit; empty = the default)', 1440, 0), ENUM('kind', 'Only this kind', ['all', 'tool', 'change', 'asset']), TEXT('model', 'Model (empty = from the config)', /^[\w.:\/-]{1,100}$/, 'a model name'), INT('parallel', 'Requests at once', 32), BOOL('retry_failed', 'First retry parked failures'), BOOL('ignore_backlog', 'Override: summarize although chunks wait for embedding')],
        // the server refuses a summarize run while the status reports chunks waiting for embedding, unless ignore_backlog is set
        guard: backlogGuard,
      }),
    doctor: act('Check', 'primary', 'Check the archive and the models.', a => ['doctor', ...flag(a.full, '--full')], { args: [BOOL('full', 'Also run the integrity check (slow on large archives)')], quick: true }),
    sweep: act('Sweep', 'maintain', 'Archive new and changed transcripts.', a => ['sweep', ...flag(a.all_profiles, '--all-profiles'), ...flag(a.embed, '--embed')], { args: [BOOL('all_profiles', 'Every profile'), BOOL('embed', 'Embed afterwards')] }),
    embed: act('Embed', 'maintain', 'Embed chunks that have no vector yet.', a => ['embed', ...opt('--max', a.max), ...opt('--batch', a.batch)], { args: [INT('max', 'Stop after this many chunks'), INT('batch', 'Chunks per request', 2048)] }),
    'catch-up': act('Catch up', 'maintain', 'Sweep, embed and summarize while the machine is idle.', catchUpArgv, {
      args: [INT('budget_minutes', 'Stop after this many minutes (0 = no limit; empty = 30)', 1440, 0), ENUM('max_load', 'Do not start above this load per CPU', ['0.7', '0.3', '0.5', '1.0', '2.0']), BOOL('force', 'Skip the idle check (battery, load, activity)')],
      dry: a => [...catchUpArgv(a), '--dry-run'],
    }),
    backfill: act('Backfill', 'maintain', 'Archive every transcript already on disk.', a => ['backfill', ...flag(a.embed, '--embed'), ...minutes('--embed-deadline', a.deadline_minutes)], { args: [BOOL('embed', 'Embed afterwards'), INT('deadline_minutes', 'Stop embedding after this many minutes (empty = 20)', 1440)] }),
    ingest: act('Ingest one transcript', 'maintain', 'Archive one transcript file.', a => ['ingest', '--transcript', a.transcript, ...flag(a.embed, '--embed')], { args: [SLOT('file', 'transcript', 'Transcript file (absolute path to a .jsonl)', { required: true, ext: '.jsonl' }), BOOL('embed', 'Embed afterwards')], stop: false }),
    'usage-backfill': act('Collect usage', 'maintain', 'Read token usage from archived lines not read yet.', a => ['usage', 'backfill', ...flag(a.full, '--full')], { args: [BOOL('full', 'Re-read every line')], stop: false }),
    'usage-dashboard': act('Usage dashboard', 'maintain', 'Write the usage dashboard page next to the archive.', a => ['usage', 'dashboard', ...flag(a.own, '--own')], { args: [BOOL('own', 'This machine only')], stop: false }),
    'config-init': act('Write config file', 'maintain', 'Write a commented default config file.', a => ['config', 'init', ...flag(a.force, '--force')], { args: [BOOL('force', 'Overwrite an existing config file')], confirm: a => (a.force ? 'Replaces your config file with the default one. Your settings in it are lost.' : ''), stop: false }),
    'install-schedule': act('Install schedule', 'maintain', 'Start catch-up on a timer with the system scheduler.', scheduleArgv, {
      args: [ENUM('every', 'How often', EVERY)], dry: a => [...scheduleArgv(a), '--dry-run'], dryFirst: true,
      confirm: 'Adds an entry to the system scheduler (launchd, systemd or Task Scheduler) that runs catch-up on a timer.', stop: false,
    }),
    'remove-schedule': act('Remove schedule', 'maintain', 'Remove the scheduler entry.', ['remove-schedule'], { dry: () => ['remove-schedule', '--dry-run'], dryFirst: true, confirm: 'Removes the scheduler entry: catch-up no longer runs on a timer.', stop: false }),
    status: act('Status', 'report', 'Print the status as text.', a => ['status', ...flag(a.detail, '--detail')], { args: [BOOL('detail', 'With detail')], quick: true }),
    stats: act('Statistics', 'report', 'Counts of the archive.', ['stats']),
    usage: act('Token usage', 'report', 'Token usage and cost from the archive.', a => ['usage', ...pick('--by', a.by, 'model'), ...pick('--since', a.since, 'all time')], { args: [ENUM('by', 'Group by', ['model', 'day', 'week', 'month', 'project', 'session', 'agent', 'kind']), ENUM('since', 'Since', ['all time', '24h', '7d', '30d'])] }),
    prices: act('Usage prices', 'report', 'The prices used for cost.', ['usage', 'prices']),
    'publish-status': act('Publish status', 'report', 'The replica folder and the last publish.', ['publish', 'status']),
    'config-show': act('Show config', 'report', 'Print the effective configuration.', ['config']),
    version: act('Version', 'report', 'The version of this build.', ['version']),
    unlock: act('Unlock', 'danger', 'Unlock the encrypted archive on this machine.', ['unlock'], { secret: () => ({ repeat: false }), stop: false }),
    lock: act('Lock', 'danger', 'Remove the unlocked key from this machine.', ['lock'], { confirm: 'Removes the key from this machine. Nothing can be archived or searched until you unlock with the passphrase.', stop: false }),
    encrypt: act('Encrypt', 'danger', 'Encrypt the archive with a passphrase.', ['encrypt'], {
      secret: () => ({ repeat: true }), stop: false,
      confirm: 'Rewrites the archive encrypted. Without the passphrase it can never be read again. A plaintext copy is kept beside it until you delete it.',
    }),
    decrypt: act('Decrypt', 'danger', 'Turn the archive back into plain text.', ['decrypt'], { secret: () => ({ repeat: false, optional: true }), confirm: 'Rewrites the archive as plain text, readable by anyone with the file. The encrypted copy is kept beside it.', stop: false }),
    recover: act('Recover encrypt', 'danger', 'Repair an interrupted encrypt or decrypt run.', ['encrypt', '--recover'], { confirm: 'Puts the archive back as it was before an interrupted encrypt or decrypt run.', stop: false }),
    restore: act('Restore', 'danger', 'Write a session\'s files back to disk.', restoreArgv, {
      args: [TEXT('session', 'Session id (or plans:PROFILE and the like)', /^[A-Za-z0-9][A-Za-z0-9_.:\/-]{2,200}$/, 'a session id', { required: true }), ENUM('to', 'Restore into', ['a folder', 'their original places']), SLOT('dir', 'dir', 'Folder (absolute path)'), BOOL('file_history', 'With file history'), BOOL('profile_dirs', 'With uploads and tasks')],
      confirm: 'Writes the archived files of this session to disk. Existing files are never overwritten: the command refuses instead.', stop: false,
    }),
    'publish-init': act('Set up publishing', 'danger', 'Create or import the key of the replica folder.', a => ['publish', 'init', ...opt('--dir', a.dir), ...opt('--import', a.import)], {
      args: [SLOT('dir', 'dir', 'Replica folder (empty = paths.publish)'), SLOT('file', 'import', 'Import this archive.key of another machine (optional)')],
      secret: a => ({ repeat: !a.import }), confirm: 'Writes an archive key into the replica folder and unlocks it on this machine.', stop: false,
    }),
    publish: act('Publish', 'danger', 'Write an encrypted replica of the archive.', a => ['publish', ...opt('--dir', a.dir)], { args: [SLOT('dir', 'dir', 'Replica folder (empty = paths.publish)')], confirm: 'Copies the archive, encrypted, into the replica folder (often a synced folder) and replaces the replica there.', stop: false }),
    repair: act('Repair', 'danger', 'Remove derived rows without a record and rebuild the text indexes.', ['repair'], { confirm: 'Deletes orphaned derived rows and rebuilds both text indexes.', stop: false }),
    'rebuild-derived': act('Rebuild derived', 'danger', 'Empty the derived tables and derive them again.', ['rebuild-derived'], { confirm: 'Empties messages and chunks and derives them again from the archived records. Every vector is lost: embed again afterwards.', stop: false }),
    'rebuild-extras': act('Rebuild extras', 'danger', 'Derive file changes and tool outputs again.', ['rebuild-extras'], { confirm: 'Deletes and derives again the file changes, tool outputs and their summaries and chunks.', stop: false }),
    vacuum: act('Vacuum', 'danger', 'Rewrite the database file to free unused space.', ['vacuum'], { confirm: 'Rewrites the whole archive file. It needs free disk space of about its size.', stop: false }),
  },
  'code-index': {
    update: act('Update', 'primary', 'Bring the index up to date with the files on disk.', ['sweep']),
    summarize: act('Summarize', 'primary', 'Summarize pending functions and chunks (calls the configured model).', codeSummarizeArgv, {
      args: [INT('limit', 'Send at most this many items'), ENUM('kind', 'Only this kind', ['config default', 'function', 'chunk', 'all']), INT('budget_minutes', 'Stop after this many minutes (0 = no limit; empty = the default)', 1440, 0), BOOL('ignore_backlog', 'Override: summarize although chunks wait for embedding'), BOOL('force', 'Summarize again what already has a summary')],
      dry: a => [...codeSummarizeArgv(a), '--dry-run'],
      confirm: a => (a.force ? 'Summarizes every item again, also those with a current summary. This calls the model for each one.' : ''),
    }),
    doctor: act('Check', 'primary', 'Check the configuration, language servers and index.', ['doctor']),
    index: act('Index', 'maintain', 'Index changed files of this repository.', a => ['index', ...embedFlag(a.embed), ...flag(a.summarize, '--summarize'), ...flag(a.no_edges, '--no-edges')], { args: [EMBED_AFTER, BOOL('summarize', 'Summarize afterwards (calls the configured model)'), BOOL('no_edges', 'Skip the call graph')] }),
    sweep: act('Sweep', 'maintain', 'Bring the index up to date with the files on disk.', a => ['sweep', ...embedFlag(a.embed), ...flag(a.summarize, '--summarize'), ...flag(a.no_edges, '--no-edges')], { args: [EMBED_AFTER, BOOL('summarize', 'Summarize afterwards (calls the configured model)'), BOOL('no_edges', 'Skip the call graph')] }),
    'map-report': act('Write map report', 'maintain', 'Write the subsystem map to .index/MAP.md.', ['map', '--report'], { stop: false }),
    'config-init': act('Write config file', 'maintain', 'Write a starter config file with the language servers found here.', a => ['config', 'init', ...flag(a.force, '--force')], { args: [BOOL('force', 'Overwrite an existing config file')], confirm: a => (a.force ? 'Replaces the config file of code-index (all repositories) with a starter one. Your settings in it are lost.' : ''), stop: false }),
    'config-upgrade': act('Upgrade config', 'maintain', 'Remove the old embeddings-off setting from the config file.', ['config', 'upgrade', '--write'], { dry: () => ['config', 'upgrade'], dryFirst: true, confirm: 'Rewrites the config file as the dry run shows. The old one is kept as a .bak.', stop: false }),
    status: act('Status', 'report', 'Print the status as text.', a => ['status', ...flag(a.detail, '--detail')], { args: [BOOL('detail', 'With detail')], quick: true }),
    stats: act('Statistics', 'report', 'Counts of this index.', ['stats']),
    'config-show': act('Show config', 'report', 'Print the effective configuration.', ['config']),
    version: act('Version', 'report', 'The version of this build.', ['version']),
    rebuild: act('Force rebuild', 'danger', 'Index every file again.', a => ['index', '--force', ...embedFlag(a.embed)], { args: [EMBED_AFTER], confirm: 'Parses and indexes every file again, also unchanged ones. This can take long on a large repository.' }),
    vacuum: act('Vacuum', 'danger', 'Checkpoint and rewrite the index database.', ['vacuum'], { confirm: 'Rewrites the whole index database file.', stop: false }),
  },
  'specs-index': {
    update: act('Update', 'primary', 'Index the registered sources.', specs(['index'])),
    work: act('Follow-up', 'primary', 'Run the follow-up steps of the automatic runs (embedding, model pass).', specs(['work'])),
    doctor: act('Check', 'primary', 'Check the index and the embedder.', specs(['doctor'])),
    index: act('Index', 'maintain', 'Index the registered sources, with options.', specs(['index'], a => [...flag(a.no_embed, '--no-embed'), ...flag(a.infer, '--infer')]), { args: [BOOL('no_embed', 'Text only, do not embed'), BOOL('infer', 'Also store suggested links (never counted as coverage)')] }),
    add: act('Add source', 'maintain', 'Register a file or folder inside the project root.', specs(['add'], a => [a.path]), { args: [SLOT('path', 'path', 'Path inside the project', { required: true })], stop: false }),
    'ledger-export': act('Export ledger', 'maintain', 'Write the identity ledger to a new file, or show it in the log.', specs(['ledger', 'export'], a => opt('--out', a.out)), { args: [SLOT('newfile', 'out', 'New .json file inside the project (empty = show in the log)', { ext: '.json' })], stop: false }),
    'config-init': act('Write config file', 'maintain', 'Write an example config file (refuses if one exists).', specs(['config'], () => ['init']), { stop: false }),
    coverage: act('Coverage', 'report', 'Requirements, designs and scenarios with gaps.', specs(['coverage'], a => flag(a.no_candidates, '--no-candidates')), { args: [BOOL('no_candidates', 'Skip candidate links')], quick: true }),
    status: act('Status', 'report', 'Index counts and the embedder.', specs(['status'])),
    sources: act('Sources', 'report', 'The registered sources.', specs(['sources'])),
    'config-show': act('Show config', 'report', 'Print the effective configuration.', specs(['config'])),
    version: act('Version', 'report', 'The version of this build.', ['version']),
    remove: act('Remove source', 'danger', 'Unregister a source.', specs(['remove'], a => [a.path]), { args: [SLOT('path', 'path', 'Path inside the project', { required: true })], confirm: 'Unregisters the source and drops the documents only it covered from the index. The files stay on disk.', stop: false }),
    reembed: act('Re-embed', 'danger', 'Discard every vector and embed all chunks again.', specs(['index'], () => ['--reembed']), { confirm: 'Discards every vector and embeds all chunks again. Vector search is incomplete until it ends.', stop: false }),
    'ledger-import': act('Import ledger', 'danger', 'Merge an identity ledger file.', specs(['ledger', 'import'], a => [a.file]), { args: [SLOT('file', 'file', 'Ledger file (absolute path to a .json)', { required: true, ext: '.json' })], confirm: 'Merges the identities of that file into this project. Conflicts are reported, never overwritten.', stop: false }),
  },
}
const ACTION_ORDER = ['primary', 'maintain', 'report', 'danger']
const needsSecret = (def, args) => (def.secret ? def.secret(args) : null)
const confirmOf = (def, args) => (typeof def.confirm === 'function' ? def.confirm(args) : def.confirm || '')

// Shown for copy only; no payload can run any of these.
const TERMINAL = {
  'specs-index': [{ id: 'allow-cloud', command: 'specs-index index --allow-cloud', why: 'sends the text of your documents to a cloud embedding provider' }],
}

// session-index prints its effective config as JSON but has no `config --json` yet: what it can set is built in.
const SETTABLE_BUILTIN = {
  'session-index': [
    { key: 'paths.profile', type: 'string', help: 'Name of this machine in the archive.' },
    { key: 'paths.publish', type: 'string', help: 'Folder the publish step writes to.' },
    { key: 'paths.peers', type: 'list', help: 'Other archives searched read-only; separate paths with ;' },
    { key: 'publish.enabled', type: 'bool', help: 'Publish the archive when idle.' },
    { key: 'publish.idle_minutes', type: 'int', help: 'Minutes of quiet before publishing.' },
    { key: 'publish.max_hours', type: 'int', help: 'Longest time between publishes.' },
    { key: 'publish.keep_daily', type: 'int', help: 'Daily copies kept.' },
    { key: 'publish.keep_weekly', type: 'int', help: 'Weekly copies kept.' },
    { key: 'embed.model', type: 'string', help: 'Embedding model.' },
    { key: 'summarize.model', type: 'string', help: 'Summary model.' },
    { key: 'summarize.enabled', type: 'bool', help: 'Write summaries.' },
  ],
}
const DB_KEY = /(^|\.)db$/

// ---- the search lab: what a test query may carry ---------------------------------------------------------------------
const LAB_MODES = { 'session-index': ['auto', 'fts', 'vector', 'hybrid'], 'code-index': ['auto', 'fts', 'vector', 'hybrid'], 'specs-index': ['auto', 'exact', 'fts', 'vector', 'hybrid'] }
// filters: only these names, each passed as --name=VALUE so a value can never be read as a flag
const LAB_FILTERS = {
  'session-index': {
    project: { hint: 'part of a project name' },
    since: { re: /^(\d{1,4}[dh]|\d{4}-\d{2}-\d{2})$/, hint: 'use 7d, 24h or YYYY-MM-DD' },
    role: { re: /^(user|assistant|recap)$/, hint: 'user, assistant or recap' },
    kind: { re: /^(main|subagent|workflow|plan)$/, hint: 'main, subagent, workflow or plan' },
  },
  'code-index': {
    kind: { re: /^[A-Za-z0-9_ -]{1,40}$/, hint: 'a symbol kind such as function, class, file or text' },
    lang: { re: /^[A-Za-z0-9_+#.-]{1,40}$/, hint: 'a language name' },
    path: { hint: 'a path fragment, glob or re:REGEX' },
  },
  'specs-index': {},
}

const sessionCwd = () => os.homedir() // never the folder the server was started from: it may be gone

// ---- small helpers -----------------------------------------------------------------------------------------------

// The search lab's scripts, in load order: vendored libraries, the host (search.js), its views (search-*.js), then the lab-*.js views.
// They are not part of the page: the page asks for them the first time the Search area opens (GET /api/lab.js), so Observe and
// Control load exactly what they loaded before the lab existed.
const ASSETS = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'assets')
export function labFiles() {
  const part = dir => { try { return fs.readdirSync(dir).filter(f => f.endsWith('.js')).sort() } catch { return [] } }
  return [...part(path.join(ASSETS, 'vendor')).map(f => `vendor/${f}`), 'search.js', ...part(ASSETS).filter(f => /^search-.*\.js$/.test(f)), ...part(ASSETS).filter(f => /^lab-.*\.js$/.test(f))]
}
const labBundle = () => ({ schema: 'index-status-lab/1', files: labFiles().map(name => ({ name, text: fs.readFileSync(path.join(ASSETS, name), 'utf8') })) })

class HttpError extends Error { constructor(status, message) { super(message); this.status = status } }
const bad = m => new HttpError(400, m)
const isObj = v => v !== null && typeof v === 'object' && !Array.isArray(v)
const isDir = p => { try { return fs.statSync(p).isDirectory() } catch { return false } }
const q = s => (/^[A-Za-z0-9_@%+=:,./-]+$/.test(s) ? s : `'${String(s).replace(/'/g, `'\\''`)}'`)
const stripAnsi = s => s.replace(/\x1b\[[0-9;?]*[A-Za-z]/g, '')

function runCmd(argv, cwd, timeoutMs) {
  return new Promise(resolve => {
    execFile(argv[0], argv.slice(1), { cwd, timeout: timeoutMs, maxBuffer: 16 << 20, windowsHide: true, env: { ...process.env, NO_COLOR: '1', ...CALLER_ENV } }, (err, stdout, stderr) => {
      resolve({ code: err ? (typeof err.code === 'number' ? err.code : -1) : 0, stdout: String(stdout || ''), stderr: String(stderr || ''), spawnError: err && typeof err.code === 'string' ? err.code : '' })
    })
  })
}

// True when PATH (relative to root, or absolute) resolves inside root, also through symlinks of what exists.
function insideRoot(root, p) {
  if (typeof p !== 'string' || !p || p.length > 1024 || p.includes('\0')) return null
  if (p.split(/[\\/]/).includes('..')) return null
  const realRoot = fs.realpathSync(root)
  const abs = path.resolve(root, p)
  const within = (base, target) => { const r = path.relative(base, target); return r !== '' && !r.startsWith('..') && !path.isAbsolute(r) }
  if (!within(root, abs) && !within(realRoot, abs)) return null
  let probe = abs
  while (!fs.existsSync(probe)) { const up = path.dirname(probe); if (up === probe) return null; probe = up }
  const realProbe = fs.realpathSync(probe)
  if (realProbe !== realRoot && !within(realRoot, realProbe)) return null
  const lex = within(root, abs) ? path.relative(root, abs) : path.relative(realRoot, abs)
  return `.${path.sep}${lex}`
}

const oneLine = v => typeof v === 'string' && v.length <= 1024 && !/[\0-\x1f\x7f]/.test(v)
const absPath = v => {
  if (!oneLine(v)) return null
  const p = v === '~' || v.startsWith('~/') ? path.join(os.homedir(), v.slice(1)) : v
  return path.isAbsolute(p) && !p.split(/[\\/]/).includes('..') ? path.normalize(p) : null
}

function checkArgs(spec, input, ix) {
  if (input === undefined || input === null) input = {}
  if (!isObj(input)) throw bad('args must be an object')
  for (const k of Object.keys(input)) if (!spec.some(a => a.name === k)) throw bad(`unknown argument ${JSON.stringify(k)}`)
  const out = {}
  for (const a of spec) {
    const v = input[a.name]
    if (v === undefined || v === null || v === '') { if (a.required) throw bad(`${a.name} is required`); continue }
    if (a.type === 'int') {
      if (typeof v !== 'number' || !Number.isInteger(v) || v < a.min || v > a.max) throw bad(`${a.name} must be a whole number from ${a.min} to ${a.max}`)
    } else if (a.type === 'bool') {
      if (typeof v !== 'boolean') throw bad(`${a.name} must be true or false`)
    } else if (a.type === 'enum') {
      if (typeof v !== 'string' || !a.values.includes(v)) throw bad(`${a.name} must be one of ${a.values.join(', ')}`)
    } else if (a.type === 'text') {
      // never starting with "-", so a value cannot be read as a flag
      if (!oneLine(v) || v.startsWith('-') || !a.re.test(v)) throw bad(`${a.name} must be ${a.hint}`)
    } else if (a.type === 'path' || a.type === 'newfile') {
      const rel = insideRoot(ix.path, v)
      if (!rel) throw bad(`${a.name} must be a path inside ${ix.path}`)
      if (a.ext && !rel.endsWith(a.ext)) throw bad(`${a.name} must end in ${a.ext}`)
      if (a.type === 'newfile') {
        const abs = path.resolve(ix.path, rel)
        let there = true
        try { fs.lstatSync(abs) } catch { there = false }
        if (there) throw bad(`${a.name}: ${rel} exists already; name a new file`)
      }
      out[a.name] = rel
      continue
    } else if (a.type === 'dir' || a.type === 'file') {
      const p = absPath(v)
      if (!p) throw bad(`${a.name} must be an absolute path without ".."`)
      if (a.ext && !p.endsWith(a.ext)) throw bad(`${a.name} must end in ${a.ext}`)
      if (a.type === 'file') { let st; try { st = fs.statSync(p) } catch { /* none */ } if (!st?.isFile()) throw bad(`${a.name}: no such file: ${p}`) }
      out[a.name] = p
      continue
    } else throw bad(`${a.name} cannot be set`)
    out[a.name] = v
  }
  return out
}

// The passphrase of a command that reads one from stdin. It is returned to the caller only: never stored, never logged.
function checkSecret(need, body) {
  const given = body.secret
  if (!need) { if (given !== undefined) throw bad('this action takes no passphrase'); return null }
  if (given === undefined || given === '') { if (need.optional) return null; throw bad('a passphrase is required') }
  if (typeof given !== 'string' || given.length > 1024 || /[\0\r\n]/.test(given)) throw bad('the passphrase must be one line of text')
  if (given.length < 8) throw bad('the passphrase must have at least 8 characters')
  if (need.repeat && body.secret_repeat !== given) throw bad('the two passphrases differ')
  return given
}

const maskKey = (k, v) => (isSecretName(k) ? (v === '' || v == null || v === 'none' || v === false ? 'not set' : 'set') : undefined)
function mask(node, key = '') {
  if (Array.isArray(node)) return node.map(x => mask(x, key))
  if (isObj(node)) { const out = {}; for (const [k, v] of Object.entries(node)) out[k] = mask(v, k); return out }
  const m = maskKey(key, node)
  return m === undefined ? node : m
}
const getPath = (obj, dotted) => dotted.split('.').reduce((o, k) => (isObj(o) ? o[k] : undefined), obj)

// ---- the control plane -------------------------------------------------------------------------------------------

// holding: a reason to refuse new work (the server is handing over to a newer version), or ''.
export function createControl({ getBundle, binFor, refresh, getPort, holding = () => '', log = () => {} }) {
  const token = crypto.randomBytes(32).toString('hex')
  const tokenHash = crypto.createHash('sha256').update(token).digest()
  const jobs = [] // oldest first
  const children = new Map()
  let seq = 0
  let requests = 0 // /api/ requests being answered
  const refuseWhileHolding = () => { const why = holding(); if (why) throw new HttpError(503, why) }
  const runId = crypto.randomBytes(2).toString('hex')

  const indexesNow = () => (getBundle()?.indexes || [])
  const keyOf = ix => `${ix.plugin}|${ix.path || ix.id}`

  function findIndex(plugin, id, p) {
    if (typeof plugin !== 'string' || typeof id !== 'string') throw bad('plugin and index are required')
    if (!ACTIONS[plugin]) throw bad(`unknown plugin ${JSON.stringify(plugin)}`)
    let hits = indexesNow().filter(i => i.plugin === plugin && i.id === id)
    if (typeof p === 'string' && p) hits = hits.filter(i => i.path === p)
    if (!hits.length) throw bad(`no index ${JSON.stringify(id)} of ${plugin} in the current read`)
    if (hits.length > 1) throw bad(`index ${JSON.stringify(id)} is ambiguous: send its path too`)
    const ix = hits[0]
    if (ix.kind !== 'sessions' && !(ix.path && isDir(ix.path))) throw bad(`the folder of ${id} does not exist: ${ix.path || ''}`)
    return ix
  }

  const logFile = id => path.join(os.tmpdir(), `index-status-job-${getPort()}-${runId}-${id}.log`)

  function lastLine(j) {
    try {
      const fd = fs.openSync(j.log, 'r')
      try {
        const size = fs.fstatSync(fd).size
        const len = Math.min(size, 4096)
        const buf = Buffer.alloc(len)
        fs.readSync(fd, buf, 0, len, size - len)
        const lines = stripAnsi(buf.toString('utf8')).split(/[\r\n]+/).map(s => s.trim()).filter(Boolean)
        return (lines[lines.length - 1] || '').slice(0, 200)
      } finally { fs.closeSync(fd) }
    } catch { return '' }
  }
  const pub = j => ({ id: j.id, plugin: j.plugin, index: j.index, path: j.path, action: j.action, argv: j.argv, pid: j.pid, started: j.started, finished: j.finished, exit: j.exit, signal: j.signal, state: j.state, stoppable: j.stoppable, dry: j.dry, log_size: (() => { try { return fs.statSync(j.log).size } catch { return 0 } })(), last: lastLine(j) })

  function trim() {
    while (jobs.length > KEEP_JOBS) {
      const i = jobs.findIndex(j => j.state !== 'running')
      if (i < 0) break
      const [old] = jobs.splice(i, 1)
      try { fs.unlinkSync(old.log) } catch { /* gone */ }
    }
  }

  const defOf = (plugin, actionId) => {
    const def = Object.hasOwn(ACTIONS[plugin] || {}, actionId) ? ACTIONS[plugin][actionId] : null
    if (!def) throw bad(`unknown action ${JSON.stringify(actionId)} for ${plugin}`)
    return def
  }
  const display = (plugin, argv) => [plugin, ...argv.map(q)].join(' ')
  const cwdOf = (plugin, ix) => (plugin === 'session-index' ? sessionCwd() : ix.path)
  // the command as typed in a terminal
  const terminal = (plugin, ix, argv) => (plugin === 'code-index' ? `cd ${q(ix.path)} && ` : '') + display(plugin, argv)

  // What a button would run, before it runs.
  function preview(plugin, ix, actionId, rawArgs) {
    const def = defOf(plugin, actionId)
    const args = checkArgs(def.args, rawArgs, ix)
    const argv = def.build(args, ix)
    const effect = confirmOf(def, args)
    return { argv: display(plugin, argv), command: terminal(plugin, ix, argv), cwd: cwdOf(plugin, ix), effect, confirm: effect ? ix.id : '', dry: def.dry ? display(plugin, def.dry(args, ix)) : '', dry_first: !!def.dryFirst, secret: needsSecret(def, args), stoppable: def.stop !== false, blocked: def.guard ? def.guard(args, ix) : '' }
  }

  // request: { args, confirm, secret, secret_repeat, dry }
  function start(plugin, ix, actionId, request = {}) {
    refuseWhileHolding()
    const def = defOf(plugin, actionId)
    const k = keyOf(ix)
    if (jobs.some(j => j.state === 'running' && `${j.plugin}|${j.path || j.index}` === k)) throw new HttpError(409, `a job is already running on ${ix.id}`)
    const args = checkArgs(def.args, request.args, ix)
    const dry = request.dry === true
    if (dry && !def.dry) throw bad(`${actionId} has no dry run`)
    let secret = null
    const argv = dry ? def.dry(args, ix) : def.build(args, ix)
    if (!dry) {
      const blocked = def.guard ? def.guard(args, ix) : ''
      if (blocked) throw new HttpError(409, blocked)
      if (confirmOf(def, args) && request.confirm !== ix.id) throw new HttpError(428, `confirm by typing the index name: ${ix.id}`)
      if (def.dryFirst) {
        const want = display(plugin, def.dry(args, ix))
        if (!jobs.some(j => j.dry && j.state === 'ok' && j.argv === want && `${j.plugin}|${j.path || j.index}` === k && Date.now() - Date.parse(j.finished) < DRY_VALID_MS)) throw new HttpError(428, 'run the dry run first')
      }
      secret = checkSecret(needsSecret(def, args), request)
    }
    const bin = binFor(plugin)
    if (!bin) throw new HttpError(409, `${plugin} is not available`)
    const cwd = cwdOf(plugin, ix)
    const id = `j${++seq}`
    const file = logFile(id)
    const argvDisplay = display(plugin, argv)
    const stoppable = dry || def.stop !== false
    const job = { id, plugin, index: ix.id, path: ix.path || '', action: actionId, argv: argvDisplay, pid: 0, started: new Date().toISOString(), finished: '', exit: null, signal: '', state: 'running', log: file, stopRequested: false, stoppable, dry }
    const fd = fs.openSync(file, 'w', 0o600)
    let child
    try {
      // a job that must not be interrupted gets its own process group, so a signal to the server's group does not reach it
      child = spawn(bin[0], [...bin.slice(1), ...argv], { cwd: isDir(cwd) ? cwd : undefined, stdio: [secret === null ? 'ignore' : 'pipe', fd, fd], env: { ...process.env, NO_COLOR: '1', ...CALLER_ENV }, windowsHide: true, detached: !stoppable && process.platform !== 'win32' })
    } finally { fs.closeSync(fd) }
    if (child.stdin) { child.stdin.on('error', () => {}); child.stdin.end(secret + '\n') }
    job.pid = child.pid || 0
    jobs.push(job)
    children.set(id, child)
    trim()
    let done = false, settle
    job.done = new Promise(r => { settle = r })
    const finish = (code, signal, note) => {
      if (done) return
      done = true
      children.delete(id)
      if (job.killTimer) clearTimeout(job.killTimer)
      job.finished = new Date().toISOString()
      job.exit = code
      job.signal = signal || ''
      job.state = job.stopRequested && (signal || code !== 0) ? 'stopped' : code === 0 ? 'ok' : 'failed'
      if (note) { try { fs.appendFileSync(file, note) } catch { /* ignore */ } }
      log(`job ${id} ${job.argv}: ${job.state} (exit ${code}${signal ? ', ' + signal : ''})`)
      refresh().catch(() => {})
      settle(job)
    }
    child.on('error', e => finish(-1, '', `index-status: could not start: ${e.message}\n`))
    child.on('exit', (code, signal) => finish(code, signal))
    log(`job ${id} started: ${argvDisplay} (pid ${job.pid}, cwd ${cwd})`)
    refresh().catch(() => {})
    return job
  }

  function stop(id) {
    const job = jobs.find(j => j.id === id)
    if (!job) throw new HttpError(404, 'no such job')
    const child = children.get(id)
    if (job.state !== 'running' || !child) throw new HttpError(409, 'the job is not running')
    if (!job.stoppable) throw new HttpError(409, `${job.action} must not be interrupted: it cannot be stopped from the dashboard`)
    job.stopRequested = true
    child.kill('SIGTERM')
    if (job.plugin !== 'session-index' && !job.killTimer) {
      job.killTimer = setTimeout(() => { if (children.get(id) === child) { log(`job ${id} ignored SIGTERM for 10 s: SIGKILL`); child.kill('SIGKILL') } }, KILL_AFTER_MS)
      job.killTimer.unref?.()
    }
    return job
  }

  // ---- run all: update every index, one after the other ------------------------------------------------------------
  let all = null
  const pubAll = () => (all ? { action: all.action, state: all.state, started: all.started, finished: all.finished, steps: all.steps.map(({ ix: _ix, ...s }) => s) } : null)
  // body: {} updates every index; {action: 'summarize', indexes: [{plugin, index, path}]} runs that one stage on the listed indexes
  function runAll(body = {}) {
    refuseWhileHolding()
    if (all?.state === 'running') throw new HttpError(409, 'a run of every index is already going')
    const action = body.action === undefined ? 'update' : body.action
    if (action !== 'update' && action !== 'summarize') throw bad('run-all can only update or summarize')
    let list = ['session-index', 'code-index', 'specs-index'].flatMap(p => indexesNow().filter(i => i.plugin === p))
    if (body.indexes !== undefined) {
      if (!Array.isArray(body.indexes) || body.indexes.length > 500) throw bad('indexes must be a list')
      list = body.indexes.map(x => findIndex(x && x.plugin, x && x.index, x && x.path))
    }
    if (!list.length) throw new HttpError(409, 'there is no index to update')
    const run = all = { action, state: 'running', started: new Date().toISOString(), finished: '', stop: false, steps: list.map(ix => ({ plugin: ix.plugin, index: ix.id, path: ix.path || '', key: keyOf(ix), state: 'waiting', job: '', note: '', ix })) }
    ;(async () => {
      for (const s of run.steps) {
        if (run.stop) { s.state = 'skipped'; s.note = 'stopped'; continue }
        try {
          const ix = findIndex(s.plugin, s.index, s.path)
          const job = start(s.plugin, ix, action)
          s.state = 'running'; s.job = job.id
          await job.done
          s.state = job.state
        } catch (e) { s.state = 'skipped'; s.note = String(e && e.message || e) }
      }
      run.state = run.stop ? 'stopped' : run.steps.every(s => s.state === 'ok') ? 'ok' : 'failed'
      run.finished = new Date().toISOString()
      log(`run all: ${run.state}`)
    })()
    log(`run all: ${list.length} indexes`)
    return pubAll()
  }
  function stopAll() {
    if (all?.state !== 'running') throw new HttpError(409, 'no run of every index is going')
    all.stop = true
    const s = all.steps.find(x => x.state === 'running')
    if (s && children.has(s.job)) stop(s.job)
    return pubAll()
  }

  function readLog(job, from) {
    let fd
    try { fd = fs.openSync(job.log, 'r') } catch { return { text: '', from, next: from, size: 0 } }
    try {
      const size = fs.fstatSync(fd).size
      if (from > size) from = 0
      const len = Math.min(size - from, MAX_LOG_CHUNK)
      const buf = Buffer.alloc(len)
      fs.readSync(fd, buf, 0, len, from)
      let end = len
      // do not cut a multi-byte character in two: the rest comes with the next request
      if (from + len < size || job.state === 'running') {
        let i = len - 1, back = 0
        while (i >= 0 && back < 3 && (buf[i] & 0xc0) === 0x80) { i--; back++ }
        if (i >= 0 && buf[i] >= 0xc0) { const need = buf[i] >= 0xf0 ? 4 : buf[i] >= 0xe0 ? 3 : 2; if (len - i < need) end = i }
      }
      return { text: buf.subarray(0, end).toString('utf8'), from, next: from + end, size }
    } finally { fs.closeSync(fd) }
  }

  // ---- config ----------------------------------------------------------------------------------------------------
  const configArgv = (plugin, ix, rest) => (plugin === 'specs-index' ? ['config', '--root', ix.path, ...rest] : ['config', ...rest])
  const configCwd = (plugin, ix) => (plugin === 'code-index' && ix.path && isDir(ix.path) ? ix.path : plugin === 'session-index' ? sessionCwd() : undefined)

  async function readConfig(plugin, ix) {
    const bin = binFor(plugin)
    if (!bin) throw new HttpError(409, `${plugin} is not available`)
    const cwd = configCwd(plugin, ix)
    let obj = null, source = '', text = ''
    const a = await runCmd([...bin, ...configArgv(plugin, ix, ['--json'])], cwd, 30_000)
    if (a.code === 0) { try { const j = JSON.parse(a.stdout); if (isObj(j)) { obj = j; source = 'config --json' } } catch { /* fall back */ } }
    if (!obj) {
      const b = await runCmd([...bin, ...configArgv(plugin, ix, [])], cwd, 30_000)
      if (b.code !== 0) throw new HttpError(502, `${plugin} config failed: ${(b.stderr || b.stdout).trim().split('\n')[0] || `exit ${b.code}`}`)
      try { const j = JSON.parse(b.stdout); if (isObj(j)) { obj = j; source = 'config' } } catch { text = b.stdout.slice(0, 20000); source = 'config (text)' }
    }
    let effective = null, file = '', settable = []
    // Where each value comes from, as far as the indexer says so: `sources` (config/1), `_preset_values` (session-index),
    // `_from_preset` (code-index). Nothing is derived here: no field, no source.
    const sources = {}
    const label = v => { const m = /\(([^)]*)\)\s*$/.exec(String(v)); return m ? m[1] : 'preset' }
    const presetValues = {}
    if (obj && isObj(obj.sources)) for (const [k, v] of Object.entries(obj.sources)) if (typeof v === 'string') sources[k] = v
    for (const pv of [obj?._preset_values, obj?._from_preset]) {
      if (Array.isArray(pv)) for (const k of pv) { if (typeof k === 'string') { sources[k] ||= 'preset'; presetValues[k] = 'preset' } }
      else if (isObj(pv)) for (const [k, v] of Object.entries(pv)) { sources[k] ||= label(v); presetValues[k] = String(v) }
    }
    const preset = obj ? String(obj._preset ?? obj.preset ?? '') : ''
    if (obj && typeof obj.schema === 'string' && obj.schema.startsWith('config/') && isObj(obj.effective)) {
      effective = obj.effective; file = String(obj.file || '')
      settable = (Array.isArray(obj.settable) ? obj.settable : []).filter(s => isObj(s) && typeof s.key === 'string')
        .map(s => ({ key: s.key, type: ['string', 'bool', 'int', 'enum', 'list'].includes(s.type) ? s.type : 'string', enum: Array.isArray(s.enum) ? s.enum.map(String) : undefined, value: s.value ?? null, default: s.default ?? null, help: String(s.help || '') }))
    } else if (obj) {
      effective = obj
      file = String(obj._source || (isObj(obj._sources) ? Object.values(obj._sources)[0] || '' : ''))
      settable = (SETTABLE_BUILTIN[plugin] || []).map(s => ({ ...s, value: getPath(obj, s.key) ?? null, default: null }))
    }
    const refusedKeys = []
    settable = settable.filter(s => {
      if (DB_KEY.test(s.key)) { refusedKeys.push({ key: s.key, why: 'a database path is changed in a terminal' }); return false }
      if (isSecretName(s.key)) return false
      return true
    })
    if (plugin === 'session-index' && !refusedKeys.some(r => r.key === 'paths.db')) refusedKeys.push({ key: 'paths.db', why: 'a database path is changed in a terminal' })
        return { schema: 'index-status-config/1', plugin, index: ix.id, path: ix.path || '', file, source, supported: settable.length > 0, effective: effective ? mask(effective) : null, text, preset, sources, preset_values: presetValues, settable, refused_keys: refusedKeys }
  }

  function configValue(def, v) {
    const bool = x => { if (typeof x === 'boolean') return String(x); if (x === 'true' || x === 'false') return x; throw bad(`${def.key} must be true or false`) }
    const noCtl = s => { if (typeof s !== 'string' || s.length > 1024 || /[\0\r\n]/.test(s)) throw bad(`${def.key}: the value must be one line of text`); return s }
    if (v === null || v === '') return ''
    switch (def.type) {
      case 'bool': return bool(v)
      case 'int': { const s = String(v); if (!/^\d{1,9}$/.test(s)) throw bad(`${def.key} must be a whole number of 0 or more`); return s }
      case 'enum': { const s = String(v); if (!(def.enum || []).includes(s)) throw bad(`${def.key} must be one of ${(def.enum || []).join(', ')}`); return s }
      case 'list': { const list = Array.isArray(v) ? v : String(v).split(';'); return list.map(x => noCtl(String(x)).trim()).filter(Boolean).join(';') }
      default: return noCtl(typeof v === 'string' ? v : typeof v === 'number' ? String(v) : (() => { throw bad(`${def.key} must be text`) })())
    }
  }

  // ---- search lab: /api/search, /api/vectors, /api/search/capabilities ----------------------------------------------
  const labCaps = new Map() // binary argv joined -> { explain, vectors, at }
  async function capsOf(plugin) {
    const bin = binFor(plugin)
    if (!bin) return { explain: false, vectors: false, graph: false, kinds: false, usages: false, deps: false, impact: false, available: false }
    const k = bin.join('\0')
    const hit = labCaps.get(k)
    if (hit) return hit
    const none = { stdout: '', stderr: '' }, code = plugin === 'code-index'
    const [s, v, g, u, d, im] = await Promise.all([runCmd([...bin, 'search', '--help'], undefined, 15_000), runCmd([...bin, 'vectors', '--help'], undefined, 15_000), code ? runCmd([...bin, 'graph', '--help'], undefined, 15_000) : none,
      code ? runCmd([...bin, 'usages', '--help'], undefined, 15_000) : none, code ? runCmd([...bin, 'deps', '--help'], undefined, 15_000) : none, code ? runCmd([...bin, 'impact', '--help'], undefined, 15_000) : none])
    const sText = s.stdout + s.stderr, vText = v.stdout + v.stderr, gText = g.stdout + g.stderr, uText = u.stdout + u.stderr, dText = d.stdout + d.stderr, iText = im.stdout + im.stderr
    // what each control needs is read from the binary's own help, never from its version number
    const caps = { available: true, explain: /(^|\s)-{1,2}explain\b/m.test(sText), vectors: /Usage of vectors/i.test(vText) && /-limit\b/.test(vText), graph: /Usage of graph/i.test(gText) && /-level\b/.test(gText),
      kinds: /Usage of graph/i.test(gText) && /-kinds\b/.test(gText), usages: /Usage of usages/i.test(uText) && /-kind\b/.test(uText), deps: /Usage of deps/i.test(dText) && /-cycles\b/.test(dText), impact: /Usage of impact/i.test(iText) && /-kinds\b/.test(iText) }
    // a binary that could not even start is not cached: the next call tries again
    if (!s.spawnError) labCaps.set(k, caps)
    return caps
  }
  const dbStamp = ix => {
    let best = 0
    const look = p => { try { const st = fs.statSync(p); if (st.isFile()) best = Math.max(best, st.mtimeMs) } catch { /* none */ } }
    const root = ix.path || ''
    try {
      if (root && fs.statSync(root).isFile()) { look(root); look(root + '-wal') } else if (root) {
        for (const d of [root, path.join(root, '.index')]) { let names = []; try { names = fs.readdirSync(d) } catch { /* none */ } for (const n of names) if (/\.(db|sqlite3?)(-wal)?$/.test(n)) look(path.join(d, n)) }
      }
    } catch { /* none */ }
    return best
  }
  const labCwd = (plugin, ix) => (plugin === 'session-index' ? sessionCwd() : ix.path && isDir(ix.path) ? ix.path : undefined)
  const labRoot = (plugin, ix) => (plugin === 'specs-index' ? ['--root', ix.path] : [])
  const labEnv = { SESSION_INDEX_METRICS: 'off', CODE_INDEX_METRICS: 'off', SPECS_INDEX_METRICS: 'off', ...CALLER_ENV }
  const runLab = (argv, cwd, timeoutMs, signal) => new Promise(resolve => {
    execFile(argv[0], argv.slice(1), { cwd, timeout: timeoutMs, signal, maxBuffer: 256 << 20, windowsHide: true, env: { ...process.env, NO_COLOR: '1', ...labEnv } }, (err, stdout, stderr) => {
      resolve({ code: err ? (typeof err.code === 'number' ? err.code : -1) : 0, killed: !!(err && err.killed), aborted: !!(err && err.name === 'AbortError'), stdout: String(stdout || ''), stderr: String(stderr || ''), spawnError: err && typeof err.code === 'string' ? err.code : '' })
    })
  })
  const stderrTail = s => stripAnsi(s).trim().split('\n').slice(-6).join('\n').slice(-1200)

  function labFilters(plugin, raw) {
    if (raw === undefined || raw === null) return []
    if (!isObj(raw)) throw bad('filters must be an object')
    const allowed = LAB_FILTERS[plugin] || {}
    const out = []
    for (const [k, v] of Object.entries(raw)) {
      const rule = allowed[k]
      if (!rule) throw bad(`filter ${JSON.stringify(k)} is not available for ${plugin}`)
      if (v === '' || v === null || v === undefined) continue
      if (typeof v !== 'string' || v.length > 200 || /[\0\r\n]/.test(v)) throw bad(`filter ${k} must be one line of text of at most 200 characters`)
      if (rule.re && !rule.re.test(v)) throw bad(`filter ${k}: ${rule.hint}`)
      out.push(`--${k}=${v}`)
    }
    return out
  }
  async function doSearch(b, signal) {
    const ix = findIndex(b.plugin, b.index, b.path)
    const plugin = ix.plugin
    if (typeof b.query !== 'string') throw bad('query is required')
    const query = b.query.replace(/\0/g, '').trim()
    if (!query) throw bad('query is empty')
    if (query.length > 500) throw bad('query is longer than 500 characters')
    const mode = b.mode === undefined || b.mode === '' ? 'auto' : b.mode
    if (typeof mode !== 'string' || !LAB_MODES[plugin].includes(mode)) throw bad(`mode must be one of ${LAB_MODES[plugin].join(', ')}`)
    const k = b.k === undefined ? 10 : b.k
    if (typeof k !== 'number' || !Number.isInteger(k) || k < 1 || k > 50) throw bad('k must be a whole number from 1 to 50')
    if (b.terms !== undefined && typeof b.terms !== 'boolean') throw bad('terms must be true or false')
    const filters = labFilters(plugin, b.filters)
    const bin = binFor(plugin)
    if (!bin) throw new HttpError(409, `${plugin} is not available`)
    const caps = await capsOf(plugin)
    if (!caps.explain) return { ok: false, error: 'binary has no --explain', stderr_tail: '' }
    const flags = ['--json', '--explain', ...(b.terms ? ['--explain-terms'] : []), '--mode', mode, '--k', String(k), ...filters]
    const rest = [...labRoot(plugin, ix), ...flags, '--', query]
    const t0 = process.hrtime.bigint()
    const r = await runLab([...bin, 'search', ...rest], labCwd(plugin, ix), 60_000, signal)
    const ms = Number(process.hrtime.bigint() - t0) / 1e6
    const display = `${plugin} search ${[...labRoot(plugin, ix), ...flags].map(q).join(' ')} -- ${q(query)}`
    // The query text is not logged: only the plugin, the index and the outcome.
    log(`search on ${plugin} ${ix.id}: ${mode} k=${k} -> exit ${r.code} in ${Math.round(ms)} ms`)
    if (r.aborted) return { ok: false, error: 'cancelled', stderr_tail: '' }   // the page went away or pressed Esc: the indexer was stopped
    if (r.code !== 0) {
      const err = stderrTail(r.stderr)
      if (/flag provided but not defined: -{1,2}explain/.test(r.stderr)) { labCaps.delete(bin.join('\0')); return { ok: false, error: 'binary has no --explain', stderr_tail: err } }
      return { ok: false, error: r.killed ? 'the search did not finish within 60 s' : (err.split('\n').pop() || `exit ${r.code}`), stderr_tail: err }
    }
    let result
    try { result = JSON.parse(r.stdout) } catch { return { ok: false, error: 'the indexer did not print JSON', stderr_tail: stderrTail(r.stderr) } }
    if (!isObj(result)) return { ok: false, error: 'the indexer printed something other than an object', stderr_tail: '' }
    return { ok: true, ms_wall: Math.round(ms * 10) / 10, result, argv_display: display }
  }

  const vecCache = new Map() // key -> JSON text
  const vecFlight = new Map() // index key -> promise
  async function doVectors(url) {
    const ix = findIndex(url.searchParams.get('plugin'), url.searchParams.get('index'), url.searchParams.get('path') || '')
    const plugin = ix.plugin
    const intParam = (name, def, lo, hi) => { const s = url.searchParams.get(name); if (s === null || s === '') return def; if (!/^\d{1,7}$/.test(s) || +s < lo || +s > hi) throw bad(`${name} must be a whole number from ${lo} to ${hi}`); return +s }
    const limit = intParam('limit', 20000, 1, 200000)
    const dims = intParam('dims', 2, 1, 32)
    const bin = binFor(plugin)
    if (!bin) throw new HttpError(409, `${plugin} is not available`)
    const caps = await capsOf(plugin)
    if (!caps.vectors) return { status: 200, text: JSON.stringify({ ok: false, error: 'binary has no vectors command' }) }
    const ck = [bin.join('\0'), keyOf(ix), limit, dims, dbStamp(ix)].join('|')
    if (vecCache.has(ck)) { const v = vecCache.get(ck); vecCache.delete(ck); vecCache.set(ck, v); return { status: 200, text: v } }
    const fk = keyOf(ix)
    if (vecFlight.has(fk)) throw new HttpError(409, `vectors of ${ix.id} are already being computed`)
    const p = (async () => {
      const t0 = Date.now()
      const r = await runLab([...bin, 'vectors', ...labRoot(plugin, ix), '--json', '--limit', String(limit), '--dims', String(dims)], labCwd(plugin, ix), 120_000)
      log(`vectors on ${plugin} ${ix.id}: limit=${limit} dims=${dims} -> exit ${r.code} in ${Date.now() - t0} ms`)
      if (r.code !== 0) return JSON.stringify({ ok: false, error: r.killed ? 'the projection did not finish within 120 s' : (stderrTail(r.stderr).split('\n').pop() || `exit ${r.code}`), stderr_tail: stderrTail(r.stderr) })
      try { JSON.parse(r.stdout) } catch { return JSON.stringify({ ok: false, error: 'the indexer did not print JSON' }) }
      vecCache.set(ck, r.stdout)
      while (vecCache.size > 4) vecCache.delete(vecCache.keys().next().value)
      return r.stdout
    })()
    vecFlight.set(fk, p)
    try { return { status: 200, text: await p } } finally { vecFlight.delete(fk) }
  }

  // ?kinds=a,b: a comma list out of the allowed ones, no repeats; empty when absent (the indexer then uses its own default)
  const GRAPH_KINDS_SYMBOL = ['calls', 'implements', 'extends', 'uses'], GRAPH_KINDS_FILE = ['calls', 'imports', 'implements', 'extends']
  const kindsParam = (url, allowed, name = 'kinds') => {
    const v = url.searchParams.get(name)
    if (v === null || v === '') return []
    const list = [...new Set(v.split(','))]
    for (const k of list) if (!allowed.includes(k)) throw bad(`${name} must be a comma list of ${allowed.join(', ')}`)
    return list
  }
  const navTarget = (url, def = '') => {
    const target = (url.searchParams.get('target') || def).replace(/\0/g, '').trim()
    if (!target) throw bad('target is required')
    if (target.length > 300 || /[\r\n]/.test(target)) throw bad('target must be one line of at most 300 characters')
    return target
  }
  const navInt = (url, name, def, lo, hi) => { const v = url.searchParams.get(name); if (v === null || v === '') return def; if (!/^\d{1,3}$/.test(v) || +v < lo || +v > hi) throw bad(`${name} must be a whole number from ${lo} to ${hi}`); return +v }
  const navFlag = (url, name) => { const v = url.searchParams.get(name); if (v === null || v === '' || v === '0') return false; if (v === '1') return true; throw bad(`${name} must be 0 or 1`) }
  const navIndex = url => { const ix = findIndex(url.searchParams.get('plugin') || 'code-index', url.searchParams.get('index'), url.searchParams.get('path') || ''); if (ix.plugin !== 'code-index') throw bad('only code-index has this view'); return ix }
  // one indexer call whose --json output goes back verbatim (usages, deps, impact)
  async function navRun(name, ix, caps, flag, argv, schema, signal, text = false) {
    if (!binFor(ix.plugin)) throw new HttpError(409, `${ix.plugin} is not available`)
    if (!caps[flag]) return { r: { ok: false, error: `binary has no ${name} command`, stderr_tail: '' } }
    const t0 = Date.now()
    const r = await runLab(argv, labCwd(ix.plugin, ix), 60_000, signal)
    log(`${name} on ${ix.plugin} ${ix.id} -> exit ${r.code} in ${Date.now() - t0} ms`)   // the target is not logged
    if (r.aborted) return { r: { ok: false, error: 'cancelled', stderr_tail: '' } }
    if (r.code !== 0) { const err = stderrTail(r.stderr); return { r: { ok: false, error: r.killed ? `${name} did not finish within 60 s` : (err.split('\n').pop() || `exit ${r.code}`), stderr_tail: err } } }
    let out
    try { out = JSON.parse(r.stdout) } catch { return { r: { ok: false, error: 'the indexer did not print JSON', stderr_tail: stderrTail(r.stderr) } } }
    if (!isObj(out)) return { r: { ok: false, error: 'the indexer printed something other than an object', stderr_tail: '' } }
    if (schema && out.schema !== schema) return { r: { ok: false, error: `the indexer sent something that is not ${schema}`, stderr_tail: '' } }
    return { r: out, text: text ? r : null }
  }
  const USAGE_KINDS = ['call', 'read', 'write', 'type', 'other'], DEPS_KINDS = ['imports', 'calls', 'implements', 'extends'], IMPACT_KINDS = ['calls', 'implements', 'extends', 'imports']

  // GET /api/usages: every site that uses a symbol (`usages --json`, schema code-usages/1), verbatim, plus the "complete:" line the
  // indexer prints in its text answer (the JSON has the same facts as fields, but not the sentence)
  async function doUsages(url, signal) {
    const ix = navIndex(url)
    const target = navTarget(url), kinds = kindsParam(url, USAGE_KINDS, 'kind'), via = navFlag(url, 'via')
    const caps = await capsOf(ix.plugin), bin = binFor(ix.plugin)
    const flags = [...(kinds.length ? ['--kind', kinds.join(',')] : []), ...(via ? ['--via-implementations'] : [])]
    const { r, text } = await navRun('usages', ix, caps, 'usages', [...bin || [], 'usages', '--json', ...flags, '--', target], 'code-usages/1', signal)
    if (r.ok === false || !bin) return r
    const t = await runLab([...bin, 'usages', ...flags, '--', target], labCwd(ix.plugin, ix), 60_000, signal)
    const line = t.code === 0 ? stripAnsi(t.stdout).split('\n').find(l => /^complete: /.test(l)) : ''
    return { ...r, completeness_line: line || '' }
  }

  // GET /api/deps: what a package or file depends on and who depends on it, or its dependency cycles (`deps --json`, code-deps/1)
  async function doDeps(url, signal) {
    const ix = navIndex(url)
    const target = navTarget(url, '.')
    const level = (v => { if (v === null || v === '') return 'package'; if (!['file', 'package'].includes(v)) throw bad('level must be one of file, package'); return v })(url.searchParams.get('level'))
    const dir = (v => { if (v === null || v === '') return 'both'; if (!GRAPH_ENUMS.dir.includes(v)) throw bad(`dir must be one of ${GRAPH_ENUMS.dir.join(', ')}`); return v })(url.searchParams.get('dir'))
    const depth = navInt(url, 'depth', 2, 1, 5), cap = navInt(url, 'cap', 25, 1, 50)
    const kinds = kindsParam(url, DEPS_KINDS), external = navFlag(url, 'external'), cycles = navFlag(url, 'cycles')
    const caps = await capsOf(ix.plugin), bin = binFor(ix.plugin) || []
    const flags = ['--level', level, ...(kinds.length ? ['--kinds', kinds.join(',')] : [])]
    const argv = cycles ? [...bin, 'deps', '--json', '--cycles', ...flags, '--', target]
      : [...bin, 'deps', '--json', '--dir', dir, '--depth', String(depth), '--cap', String(cap), ...flags, ...(external ? ['--external'] : []), '--', target]
    return (await navRun('deps', ix, caps, 'deps', argv, 'code-deps/1', signal)).r
  }

  // GET /api/impact: the transitive callers of a symbol (`impact --json`); each edge carries a risk tag in a build that has it
  async function doImpact(url, signal) {
    const ix = navIndex(url)
    const target = navTarget(url), depth = navInt(url, 'depth', 3, 1, 5), kinds = kindsParam(url, IMPACT_KINDS)
    const caps = await capsOf(ix.plugin), bin = binFor(ix.plugin) || []
    return (await navRun('impact', ix, caps, 'impact', [...bin, 'impact', '--json', '--depth', String(depth), ...(kinds.length ? ['--kinds', kinds.join(',')] : []), '--', target], null, signal)).r
  }

  // GET /api/graph: the call graph around one symbol, file or package, as the code indexer prints it (`graph --json`), verbatim
  const GRAPH_ENUMS = { dir: ['in', 'out', 'both'], level: ['symbol', 'file', 'package'] }
  async function doGraph(url, signal) {
    const ix = findIndex(url.searchParams.get('plugin') || 'code-index', url.searchParams.get('index'), url.searchParams.get('path') || '')
    if (ix.plugin !== 'code-index') throw bad('only code-index has a graph')
    const enumParam = (name, def) => { const v = url.searchParams.get(name); if (v === null || v === '') return def; if (!GRAPH_ENUMS[name].includes(v)) throw bad(`${name} must be one of ${GRAPH_ENUMS[name].join(', ')}`); return v }
    const intParam = (name, def, lo, hi) => { const v = url.searchParams.get(name); if (v === null || v === '') return def; if (!/^\d{1,3}$/.test(v) || +v < lo || +v > hi) throw bad(`${name} must be a whole number from ${lo} to ${hi}`); return +v }
    const flagParam = name => { const v = url.searchParams.get(name); if (v === null || v === '' || v === '0') return false; if (v === '1') return true; throw bad(`${name} must be 0 or 1`) }
    const target = (url.searchParams.get('target') || '').replace(/\0/g, '').trim()
    if (!target) throw bad('target is required')
    if (target.length > 300 || /[\r\n]/.test(target)) throw bad('target must be one line of at most 300 characters')
    const dir = enumParam('dir', 'both'), level = enumParam('level', 'symbol')
    const depth = intParam('depth', 2, 1, 5), cap = intParam('cap', 25, 1, 50)
    const tests = flagParam('tests'), exact = flagParam('exact')
    if (tests && (level !== 'symbol' || dir === 'out')) throw bad('tests needs level symbol and a direction of in or both')
    const kinds = kindsParam(url, level === 'symbol' ? GRAPH_KINDS_SYMBOL : GRAPH_KINDS_FILE)
    if (kinds.length && tests) throw bad('kinds and tests cannot be combined')
    const bin = binFor(ix.plugin)
    if (!bin) throw new HttpError(409, `${ix.plugin} is not available`)
    const caps = await capsOf(ix.plugin)
    if (!caps.graph) return { ok: false, error: 'binary has no graph command', stderr_tail: '' }
    if (kinds.length && !caps.kinds) return { ok: false, error: 'binary has no --kinds option for graph', stderr_tail: '' }
    const argv = [...bin, 'graph', '--json', '--dir', dir, '--depth', String(depth), '--cap', String(cap), '--level', level, ...(kinds.length ? ['--kinds', kinds.join(',')] : []), ...(tests ? ['--tests'] : []), ...(exact ? ['--exact'] : []), '--', target]
    const t0 = Date.now()
    const r = await runLab(argv, labCwd(ix.plugin, ix), 60_000, signal)
    log(`graph on ${ix.plugin} ${ix.id}: ${level} ${dir} depth ${depth} -> exit ${r.code} in ${Date.now() - t0} ms`)   // the target is not logged
    if (r.aborted) return { ok: false, error: 'cancelled', stderr_tail: '' }
    if (r.code !== 0) {
      const err = stderrTail(r.stderr)
      return { ok: false, error: r.killed ? 'the graph did not finish within 60 s' : (err.split('\n').pop() || `exit ${r.code}`), stderr_tail: err }
    }
    let out
    try { out = JSON.parse(r.stdout) } catch { return { ok: false, error: 'the indexer did not print JSON', stderr_tail: stderrTail(r.stderr) } }
    return isObj(out) ? out : { ok: false, error: 'the indexer printed something other than an object', stderr_tail: '' }
  }

  async function doCapabilities() {
    const list = []
    for (const ix of indexesNow().filter(i => ACTIONS[i.plugin])) {
      const caps = await capsOf(ix.plugin)
      list.push({ plugin: ix.plugin, index: ix.id, path: ix.path || '', kind: ix.kind, key: keyOf(ix), available: caps.available !== false, explain: !!caps.explain, vectors: !!caps.vectors, graph: !!caps.graph, kinds: !!caps.kinds, usages: !!caps.usages, deps: !!caps.deps, impact: !!caps.impact, modes: LAB_MODES[ix.plugin], filters: Object.entries(LAB_FILTERS[ix.plugin] || {}).map(([name, r]) => ({ name, hint: r.hint })) })
    }
    return { schema: 'index-status-search-capabilities/1', indexes: list }
  }

  // ---- HTTP ------------------------------------------------------------------------------------------------------
  const json = (res, code, body) => {
    res.writeHead(code, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', 'referrer-policy': 'no-referrer' })
    res.end(JSON.stringify(body))
  }
  const tokenOk = given => {
    if (typeof given !== 'string') return false
    return crypto.timingSafeEqual(crypto.createHash('sha256').update(given).digest(), tokenHash)
  }
  const readBody = req => new Promise((resolve, reject) => {
    let n = 0, over = false
    const chunks = []
    req.on('data', c => { n += c.length; if (n > MAX_BODY) over = true; else chunks.push(c) })
    req.on('end', () => (over ? reject(new HttpError(413, 'body larger than 64 KiB')) : resolve(Buffer.concat(chunks).toString('utf8'))))
    req.on('error', reject)
  })
  async function jsonBody(req) {
    const ct = String(req.headers['content-type'] || '').split(';')[0].trim().toLowerCase()
    if (ct !== 'application/json') { req.resume(); throw new HttpError(415, 'content-type must be application/json') }
    const raw = await readBody(req)
    let v
    try { v = JSON.parse(raw) } catch { throw bad('the body is not valid JSON') }
    if (!isObj(v)) throw bad('the body must be a JSON object')
    return v
  }

  // A command the board may start from one click: nothing to type, nothing to confirm, no passphrase, no mandatory dry run.
  const isDirect = d => !(d.confirm && typeof d.confirm !== 'function') && !d.secret && !d.dryFirst && !d.args.some(a => a.required) && d.group !== 'danger'
  // The command line with no argument given, without the folder to run it in (the command list shows it); '' when the command cannot be formed without input.
  const cmdOf = (ix, d) => {
    try {
      const argv = d.build({}, ix)
      return Array.isArray(argv) && argv.every(x => typeof x === 'string' && x !== '') ? display(ix.plugin, argv) : ''
    } catch { return '' }
  }

  function catalogue() {
    const idx = indexesNow().filter(i => ACTIONS[i.plugin]).map(ix => ({
      plugin: ix.plugin, index: ix.id, path: ix.path || '', kind: ix.kind, key: keyOf(ix), available: !!binFor(ix.plugin),
      actions: Object.entries(ACTIONS[ix.plugin]).map(([id, d]) => ({ id, label: d.label, help: d.help, group: d.group, args: d.args.map(({ re: _re, ...a }) => a), panel: !!(d.confirm && typeof d.confirm !== 'function') || !!d.secret || !!d.dry || d.args.some(a => a.required) || (d.args.length > 0 && !d.quick), direct: isDirect(d), cmd: cmdOf(ix, d) }))
        .sort((a, b) => ACTION_ORDER.indexOf(a.group) - ACTION_ORDER.indexOf(b.group)),
      terminal: (TERMINAL[ix.plugin] || []).map(r => ({ id: r.id, why: r.why, command: r.command.replace(/^specs-index (\S+)/, (_m, c) => `specs-index ${c} --root ${q(ix.path || '')}`) })),
    }))
    return { schema: 'index-status-control/2', indexes: idx }
  }

  async function handle(req, res, url) {
    requests++
    try {
      const port = getPort()
      const origin = req.headers.origin
      if (origin !== undefined && origin !== `http://127.0.0.1:${port}` && origin !== `http://localhost:${port}`) throw new HttpError(403, 'foreign Origin')
      if (!tokenOk(req.headers['x-index-status-token'])) throw new HttpError(403, 'missing or wrong token')
      const p = url.pathname
      const method = req.method
      const only = m => { if (method !== m) throw new HttpError(405, `${m} only`) }
      if (p === '/api/actions') { only('GET'); return json(res, 200, catalogue()) }
      if (p === '/api/lab.js') { only('GET'); return json(res, 200, labBundle()) }
      if (p === '/api/search/capabilities') { only('GET'); return json(res, 200, await doCapabilities()) }
      if (p === '/api/search') {
        only('POST')
        // a page that cancels (Esc) or closes drops the connection: stop the indexer instead of letting it run to its timeout
        const ac = new AbortController()
        res.on('close', () => { if (!res.writableEnded) ac.abort() })
        return json(res, 200, await doSearch(await jsonBody(req), ac.signal))
      }
      if (p === '/api/graph') {
        only('GET')
        const ac = new AbortController()
        res.on('close', () => { if (!res.writableEnded) ac.abort() })
        return json(res, 200, await doGraph(url, ac.signal))
      }
      if (p === '/api/usages' || p === '/api/deps' || p === '/api/impact') {
        only('GET')
        const ac = new AbortController()
        res.on('close', () => { if (!res.writableEnded) ac.abort() })
        return json(res, 200, await (p === '/api/usages' ? doUsages : p === '/api/deps' ? doDeps : doImpact)(url, ac.signal))
      }
      if (p === '/api/vectors') {
        only('GET')
        const v = await doVectors(url)
        res.writeHead(v.status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', 'referrer-policy': 'no-referrer' })
        return res.end(v.text)
      }
      if (p === '/api/jobs') { only('GET'); return json(res, 200, { jobs: jobs.map(pub), run_all: pubAll(), now: new Date().toISOString() }) }
      const lm = p.match(/^\/api\/jobs\/([A-Za-z0-9]+)\/log$/)
      if (lm) {
        only('GET')
        const job = jobs.find(j => j.id === lm[1])
        if (!job) throw new HttpError(404, 'no such job')
        const from = Number(url.searchParams.get('from') || 0)
        if (!Number.isInteger(from) || from < 0) throw bad('from must be a byte offset')
        return json(res, 200, { id: job.id, state: job.state, ...readLog(job, from) })
      }
      if (p === '/api/run' || p === '/api/preview') {
        only('POST')
        const b = await jsonBody(req)
        const ix = findIndex(b.plugin, b.index, b.path)
        if (typeof b.action !== 'string') throw bad('action is required')
        if (p === '/api/preview') return json(res, 200, preview(b.plugin, ix, b.action, b.args))
        return json(res, 200, { job: pub(start(b.plugin, ix, b.action, b)) })
      }
      if (p === '/api/run-all' || p === '/api/run-all/stop') {
        only('POST')
        const rb = await jsonBody(req)
        return json(res, 200, { run_all: p === '/api/run-all' ? runAll(rb) : stopAll() })
      }
      if (p === '/api/stop') {
        only('POST')
        const b = await jsonBody(req)
        if (typeof b.job !== 'string') throw bad('job is required')
        return json(res, 200, { job: pub(stop(b.job)) })
      }
      if (p === '/api/config') {
        if (method === 'GET') {
          const ix = findIndex(url.searchParams.get('plugin'), url.searchParams.get('index'), url.searchParams.get('path') || '')
          return json(res, 200, await readConfig(ix.plugin, ix))
        }
        only('POST')
        const b = await jsonBody(req)
        const ix = findIndex(b.plugin, b.index, b.path)
        if (!isObj(b.set) || !Object.keys(b.set).length) throw bad('set must be an object with at least one key')
        if (Object.keys(b.set).length > 20) throw bad('at most 20 keys at once')
        if (b.global !== undefined && (typeof b.global !== 'boolean' || (b.global && ix.plugin !== 'code-index'))) throw bad('global is a true or false switch of code-index only')
        const cfg = await readConfig(ix.plugin, ix)
        refuseWhileHolding()
        if (!cfg.supported) return json(res, 200, { supported: false, ok: false, error: `${ix.plugin} does not report settable keys: edit ${cfg.file || 'its config file'}` })
        const pairs = []
        for (const [k, v] of Object.entries(b.set)) {
          if (DB_KEY.test(k)) throw bad(`${k} cannot be changed from the dashboard`)
          const def = cfg.settable.find(s => s.key === k)
          if (!def) throw bad(`${k} is not a settable key`)
          pairs.push(`${k}=${configValue(def, v)}`)
        }
        const bin = binFor(ix.plugin)
        const set = ['set', ...(b.global ? ['--global'] : []), ...pairs]
        const argv = [...bin, ...configArgv(ix.plugin, ix, set)]
        const r = await runCmd(argv, configCwd(ix.plugin, ix), 30_000)
        log(`config set on ${ix.plugin} ${ix.id}: ${pairs.map(s => s.split('=')[0]).join(', ')} -> exit ${r.code}`)
        refresh().catch(() => {})
        return json(res, r.code === 0 ? 200 : 422, { supported: true, ok: r.code === 0, exit: r.code, argv: `${ix.plugin} ${configArgv(ix.plugin, ix, set).map(q).join(' ')}`, stdout: r.stdout.slice(0, 8000), stderr: r.stderr.slice(0, 8000) })
      }
      throw new HttpError(404, 'no such route')
    } catch (e) {
      if (e instanceof HttpError) return json(res, e.status, { error: e.message })
      log(`ERROR ${req.method} ${req.url}: ${e && e.stack || e}`)
      return json(res, 500, { error: String(e && e.message || e) })
    } finally { requests-- }
  }

  // A job or a run of every index that this server started is still going (detached jobs included).
  const running = () => all?.state === 'running' || jobs.some(j => j.state === 'running')
  // Nothing is going and no request is being answered: the process may be replaced.
  const idle = () => !running() && requests === 0

  // The jobs of this server and the `running` arrays of status --json, as one list.
  function busy() {
    const out = []
    for (const ix of indexesNow()) for (const r of ix.running || []) out.push({ plugin: ix.plugin, index: ix.id, path: ix.path || '', job: r.job || '', since: r.since || '', source: 'status' })
    for (const j of jobs) if (j.state === 'running') out.push({ plugin: j.plugin, index: j.index, path: j.path, job: j.action, since: j.started, source: 'dashboard', id: j.id })
    return out
  }

  function shutdown() {
    if (all) all.stop = true
    for (const [id, c] of children) {
      const j = jobs.find(x => x.id === id)
      if (j && !j.stoppable) { log(`job ${id} ${j.argv} is left running (pid ${j.pid}): it must not be interrupted; log ${j.log}`); continue }
      try { c.kill('SIGTERM') } catch { /* gone */ }
    }
    for (const j of jobs) if (j.stoppable || j.state !== 'running') { try { fs.unlinkSync(j.log) } catch { /* gone */ } }
  }

  return { token, handle, busy, running, idle, shutdown, jobs: () => jobs.map(pub) }
}
