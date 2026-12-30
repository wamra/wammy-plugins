# index-status

One status view of the index plugins: **session-index**, **code-index** and **specs-index**.

- `/index-status:index-status` prints a console summary: one block per index, then what needs attention, ranked, each with the command that fixes it. `/index-status:index-status html` writes the dashboard page and gives its path.
- `/index-status:index-status serve` starts the live dashboard at `http://127.0.0.1:7391/` in the background and gives its URL. While the page is open it re-reads the indexes every 30 seconds and reloads itself when something changed, keeping your tab, scroll position and selected repository. `/index-status:index-status stop` stops it.
- The dashboard (`html`) is one self-contained HTML file: a stage ledger per index (files, symbols, embeddings, summaries, with done, waiting and failed in every bar), daily series, a calendar and treemap of the session archive, a sortable repository table and a subsystem map of each code index. It makes no network request.
- A **Models** tab and a MODELS block in the console summary show, per index, what each embedding and summary model made (done, waiting, failed and why, per day), how fast it ran once a run was measured (items a second, model time per item, tokens a second and per item where the provider reports tokens), and what search got from it: which route answered, how long searches and query embeddings took, how many searches found nothing or fell back to full text, and how many had a result opened. Repositories of one kind are added up by model. An index plugin too old to report this is named as such; speed and search figures start with the first run measured.
- A **Savings** tab (and a SAVINGS block in the console summary) estimates what index calls saved, or cost, against grep plus file reads, for the last 7 days, 30 days or all time, per plugin and per day. See [Savings](#savings).
- Tabs appear only for plugins that are installed and new enough; the others are listed with the command to install or update them.

Claude Code names a plugin command after the plugin and the file, so the full name is typed; arguments go after it (`html`, `serve`, `stop`, `--scan DIR`, `--port N`).

The console summary and the static `html` page read only the `status --json` output (schema `index-status/1`) of each plugin, so each plugin needs a version that has the `status` command. They never open a database, start an index run or call a model. Only the live server has a Control area (below), and it starts a run only when you press a button there.

## Install

```
/plugin install index-status --marketplace wamra/wammy-plugins
```

## Savings

**Net saved = baseline - index output**, in bytes, divided by 4 for tokens. This is the figure before follow-up reads; the tab shows the figure after them in its own tile.

**% saved = (baseline - index output) / baseline**, the first tile and a column of the By index table. It is negative when the output is larger than the baseline, and `–` when there is no baseline.

| Part | What it is | Kind |
|---|---|---|
| Index output | Bytes the index printed for the call | measured |
| Baseline | The larger of what the indexer recorded (one grep plus file reads; a session search uses the matching transcript lines, at most 30,000 B) and one grep hunt, 21,036 B and 7 tool calls, for each call that found something. Opens and `show` have none | estimated |
| Follow-up reads | Average size of the file reads that came after an index call, times the number of lookups. Not taken off the net figure. Needs session-index | estimated |
| Dollars | Net tokens at the input price of the models that made the calls. Needs session-index | estimated |

- The grep hunt is measured: consecutive grep, read and find calls averaged 6.9 tool calls and 21,036 B over 7,071 hunts in one session archive (2026-12-30).
- The recorded grep and read sizes are averages from one archive of about 20,000 greps and 25,000 file reads. The tab compares them with your own archive and says `calibrated` or `differ`. The 4 bytes per token and the 30,000 B limit are assumptions.
- **Past calls.** With session-index 2.8.0 or later, index calls made before the statistics existed come from the session archive. They are added to the plugin's row, and the row's (i) button gives the split: calls from the archive, calls logged live and calls per repository. Their recorded baseline is fixed at 5,811 B per lookup, because the file sizes at that time are not known; the grep hunt minimum applies to them too. Runs of test builds are left out.
- The By index table has one row per plugin, summed over its repositories. Found nothing counts live calls only and is `–` when there are none.
- Only calls made by an agent count. Calls by people and other programs are listed apart, and the dashboard's own searches are never counted.
- A net cost is shown as a cost. An installed index without calls has a zero row.
- Without session-index there are no follow-up reads and no dollars.
- Time saved is not reported, because it is not measured.
- Needs session-index 2.7.0, code-index 4.8.0 or specs-index 2.7.0. The tab is hidden until there is a call to show.

## Command line

```bash
node scripts/index-status.mjs [--json | --html [--open] [--out FILE] | serve [--open] [--port N] [--interval SEC] [--foreground] | stop [--port N]]
                              [--root DIR]... [--scan DIR]... [--no-walk] [--only NAMES] [--bin NAME=PATH]... [--all]
```

Exit code 1 when any index is in the `fail` state, so a script can use it.

## Which repositories are reported

code-index and specs-index keep one index per repository. The same repositories are found from any start folder. For each of the two tools it is the union, by real path, of:

- the tool's own registry (`<tool> repos --json`), where the build has one;
- a walk of the home folder, 5 folders deep, for the tool's database. Hidden folders, `node_modules`, `Library`, `vendor`, `target` and symlinks are not entered, and no database is opened. On macOS the walk also skips `Desktop`, `Documents`, `Downloads`, `Movies`, `Music` and `Pictures` in the home folder, because the privacy prompt on them can block a background server for good (name a repository there with `--root` or `--scan`). The walk runs in a child process, which is killed when it goes quiet for 5 seconds or runs past its time limit; what it had found is kept. The database location comes from the tool's `paths.db` setting (default `.index/code.db` and `.index/specs.db`). The walk is kept for 5 minutes, then renewed on the next read, and gives up after 30 seconds. What it found is saved in `index-status/discovery.json` under `XDG_CACHE_HOME`, else `%LOCALAPPDATA%` (Windows), `~/Library/Caches` (macOS) or `~/.cache`. A walk that gives up is filled from that file with the repositories whose database still exists; the "may be missing" note then appears only if no walk has finished yet (a repository created since the last finished walk shows once a walk finishes);
- the project folders Claude Code knows (`.claude.json`, in `CLAUDE_CONFIG_DIR` when set);
- `--root DIR`, the folders directly under `--scan DIR` (also `INDEX_STATUS_SCAN`) and the start folder.

`--no-walk` (or `INDEX_STATUS_NO_WALK=1`) leaves the walk out. A tool is asked only about repositories that have its database. The console summary ends with a CHECKED block that counts the repositories each source found; the dashboard shows the total, with the same detail behind the (i) button. Repositories that fail or time out, and a tool that answers for another folder than the one asked about, are listed under what needs attention. Repositories with the same folder name are shown with their parent folder.

The plugins run are the ones Claude Code has installed (`installed_plugins.json`), else the newest cached copy, else the one on `PATH`.

## Live dashboard

`serve` runs a small HTTP server from the same script (Node's own `http` module, nothing to install). It listens on 127.0.0.1 only, refuses requests whose Host is not `127.0.0.1` or `localhost`, and answers only GET and HEAD outside `/api/` (see Control area).

- `serve` starts it as a background process, waits until it answers and prints the URL; if one already runs on the port it prints that URL instead, and says so if it was started with other options or another version. A server of an older version that cannot replace itself is replaced (see below). A port held by another program is an error, not a silent fallback.
- The server reads the indexes only when an open page asks, at most once per interval, so an idle server runs nothing. The page polls while it is visible and reloads only when the data changed; it waits for you to stop scrolling or clicking first, and never reloads while Control or Search is open (it reloads when you go back to Observe).
- After a plugin update the server replaces itself. It looks for a newer installed version of this plugin (`installed_plugins.json`, same marketplace, never an older one), waits until no job it started and no Run all is going (nothing is stopped or interrupted), then starts the new version with the same arguments, port and start folder. New jobs are refused only during that handover. If the new version does not serve the page, the old server takes the port back and does not try that version again. While it waits the page says "<version> ready, restarting when the run ends"; open pages then reload once, keeping the URL hash. The job list of the old server is not carried over, and a `--foreground` server's successor runs in the background. A development checkout and a server started with `--bin` never replace themselves.
- Servers older than 1.6.0 cannot replace themselves, so the new version does it. When the plugin starts (a new session, an install, `/reload-plugins`) its hooks module finds your running servers (the process list: `ps` on macOS, `/proc` on Linux, `Win32_Process` through PowerShell on Windows; the default port and `INDEX_STATUS_PORT` even where that fails) and replaces each one that is older than the installed version and does not update itself, on the same port, with its options and launch folder; a short notice says so. `serve` does the same for the server on its port, and options given to it win. A server whose dashboard is running a job is left until a later start; the same or a newer version and a server started with `--bin` are left alone; no server is started where none ran.
- Disabling or uninstalling the plugin stops your running servers, except one that is running a job or was started with `--bin`. A reload or an update stops nothing. It is a running session that does this: after `claude plugin disable` or `uninstall` in a terminal, run `/reload-plugins` in an open session. A new session does not load a disabled plugin, so without that the servers run on until `index-status stop`.
- Failures are visible: a failed read shows in red in the page header with the error, and so does a server that stopped answering, with the time of the snapshot you are looking at. The server logs to `index-status-<port>.log` in the temp folder.
- `--foreground` runs it in the terminal instead; `--port` (default 7391, or `INDEX_STATUS_PORT`) and `--interval` (seconds, default 30) apply to both. It does not start at login. A running server is reused whatever folder `serve` is called from.

## Control area (serve mode only)

The live page has three areas: **Observe** (the six views above), **Control** and **Search** (the search lab, below). Keys: `g o`, `g c`, `g s` switch area, `1` to `7` (Observe), `1` to `3` (Control) or `1` to `7` (Search) switch view, Ctrl/Cmd-K opens a command bar (go to a view, run an action on any index, run all, stop a job, toggle the theme, run a query, switch the search index or view).

Control has three views (Pipelines, Config, Jobs):

- **Pipelines**: a board with one row per index and one column per stage (Read, Embed, Summarize). The copies of a project (the worktrees of one repository, and clones of one origin; a clone of a local path follows that path's origin) fold under one project row with the sums of their stages and the worst of their states; a folder with no git repository or no origin is its own project (its worktrees still fold). Projects start closed, the open ones are in the URL hash, and `l`/`h` or `Enter` open and close them. Each copy is labelled main, worktree, clone or temp: main is a folder that is neither a worktree nor in a temporary folder, the least nested one, then one named like the repository, then the most recently indexed. Grouping is for viewing only: bulk runs still cover every folder. It runs `git` read-only with a time limit; a folder git cannot answer for in time shows on its own. Each cell is a bar of done (teal), waiting (hatched amber, with "+N waiting") and failed (red cap, with "N ✕ failed") work, and is itself the control: click it to open the command that works that stage in the sheet, click it again (or press Shift+Enter) to run it when it needs no input. Above the board a one-line verdict ranks what matters (a failing index, a running job, failed items, waiting work, or "up to date"), a **Next** queue offers up to four concrete buttons with the amount of work and, where a speed was measured, an ETA ("Embed 1,204 chunks", "Retry 48 failed"), and **Run all** shows how many indexes it covers, asks, then updates every index one after the other (session, code, specs), including every discovered clone and worktree; a failure does not end the run, and nothing is deleted or rebuilt. The sheet (docked at the right on wide screens, a drawer on tablets, a bottom sheet on phones) shows the selected index with its needs-attention items, each with its one-click fix, and every command grouped as Routine, Maintenance, Reports and Danger with the exact command line; choosing one opens its form (options, exact command, dry run, typed confirmation, passphrase). Below the board a timeline of this session's runs (one lane per index, bars by outcome, a now line) is linked to the rows, and the log of the picked or running job follows with a Stop button where stopping is safe. The view state (selected index, open command, row filter) is in the URL hash, so a reload or a pasted link returns to the same place. Keys: `j`/`k` or arrows move between indexes, `h`/`l` between stages, `Enter` opens, `Shift+Enter` runs, `u` updates the row, `.` shows the command list, `/` filters it, `f` cycles the row filter, `Esc` backs out, `?` lists them.
- **Config**: the effective config of one index, grouped by section. Keys the indexer lists as settable are edited in place; edits collect in a change set that shows the exact `config set` command before Apply (code-index can write them for all repositories with `--global`). Keys whose name has a word ending in key, token, secret or password show only "set" or "not set". The active capacity preset and the source of each value are shown when the indexer reports them.
- **Jobs**: a timeline of this server session's jobs, one lane per index, and a table; click a job for its log.

What it can run (always an argv array, never a shell string; arguments are typed and range-checked):

| plugin | commands with a button |
|---|---|
| session-index | `sweep`, `summarize`, `doctor`, `embed`, `catch-up`, `backfill`, `ingest --transcript`, `usage`, `usage backfill`, `usage dashboard`, `usage prices`, `config`, `config init`, `install-schedule`, `remove-schedule`, `status`, `stats`, `publish status`, `version`, `unlock`, `lock`, `encrypt`, `decrypt`, `encrypt --recover`, `restore`, `publish init`, `publish`, `repair`, `rebuild-derived`, `rebuild-extras`, `vacuum` |
| code-index (in the repository) | `sweep`, `summarize`, `doctor`, `index`, `index --force`, `map --report`, `config`, `config init`, `config upgrade`, `status`, `stats`, `version`, `vacuum` |
| specs-index (`--root`) | `index`, `index --reembed`, `work`, `doctor`, `add`, `remove`, `coverage`, `status`, `sources`, `config`, `config init`, `ledger export`, `ledger import`, `version` |

`config set` is in the Config view.

**Confirmation.** A command that deletes, rewrites or reaches outside the index shows the exact command and what it does, and runs only after you type the index name; the server checks it. `install-schedule`, `remove-schedule` and `config upgrade` also need a successful dry run of the same command first.

**Passphrases** (`unlock`, `encrypt`, `decrypt`, `publish init`) are typed in the page (a new one twice), sent to the server over loopback and written to the command's standard input. They are never put on the command line, in a log or in the job list. You can copy the command and run it in a terminal instead.

**Stop.** Indexing, embedding and summarizing jobs can be stopped. Commands that rewrite data (encrypt, decrypt, rebuild, repair, vacuum, publish and the like) have no Stop button and keep running if the server is stopped. One job runs per index at a time. `summarize` is refused while chunks wait to be embedded, unless the override is set.

Not buttons: the hook entry points (`ingest --stdin-hook`, `index --hook`, `--stdin-hook`, `--probe`, `publish --wait`), the MCP servers (`mcp`), and the queries (`search` and `vectors` are in the Search area; `show`, `files`, `open`, `callers`, `callees`, `impact`, `path`, `chunks`, `map` and `trace` are for the terminal or Claude). `specs-index index --allow-cloud` is copy only, because it sends document text to a cloud provider. Database path keys cannot be changed here.

The board's data comes from the status the page already reads plus three small server additions: each index in `/page-data` has `rates` (items per second of the current embed and summary model, only where a speed was measured) and `activity` (the last 14 days of archived lines, only where the index reports a daily series); each action of `/api/actions` has `direct` (it needs no typing, confirmation, passphrase or mandatory dry run, so one click may start it) and `cmd` (its command line with no option given).

Safety of the control routes: the token is minted at server start and written only into the served page; every `/api/*` request (GET too) needs it in `x-index-status-token`, the Host check of the server and an `Origin` that is absent or this server's own; POST needs `content-type: application/json` and at most 64 KiB. The static `html` file has no token, no control and no network access. Job logs are files in the temp folder (readable by you only), removed when the server stops unless their job still runs; the last 50 jobs are kept.

## Search lab (serve mode only)

The Search area runs one test query against one index and shows where the time and the ranking went. It needs indexer builds that have `search --explain` and `vectors`; an index whose binary lacks them is left out of the picker. Nothing else changes: the lab only runs `search` and `vectors`, never an index run, and the searches it makes are not written to the indexers' metrics logs (the server sets `SESSION_INDEX_METRICS`, `CODE_INDEX_METRICS` and `SPECS_INDEX_METRICS` to `off` for them), so they do not skew the Models statistics.

The query bar picks the index (a text list), takes the query, the mode (the ones that index offers), the number of hits and an "Explain terms" switch (each query word is also embedded on its own, for the Cosine view). Filters per index: session-index `project`, `since`, `role`, `kind`; code-index `kind`, `lang`, `path`; specs-index none. Enter or Ctrl/Cmd-Enter runs, `/` jumps to the box.

Seven views, picked with `1` to `7` or the switcher. Each states in one line what it shows and gives the one most important reading of the current run, computed from the data:

1. **Plan**: the stages of the search as a graph (dagre layout); box = stage with its time share as a bar and `rows in -> rows out`, line width ~ rows passed on, the slowest stage marked, a skipped leg (for example vectors when the embedder did not answer) drawn dashed with the reason. Click a stage and Results marks the hits that leg found. A Raw JSON toggle shows the explain block.
2. **Results**: dense table of the final ranking: title and snippet as the plugin provides them, the rank each leg gave the hit (`fts 3`, `vector 1`; absent legs dashed), the fused score as a bar on this route's own scale (never compare scores across routes) and the cosine to the query. Up and Down move the selection, Enter opens the hit in the inspector.
3. **Fusion**: bump chart from each leg's rank to the final rank; a filled dot marks the leg that gave the hit its best rank. Only for routes with two or more legs.
4. **Distribution**: the score-gap strip (all candidates, the cut at k, the gaps after rank 1 and after rank k) and the latency strip (this run's stage times against the typical and slow time recorded for the same route in the page's search statistics).
5. **Compare**: the same query in a second mode, with rank slopes, the overlap and the hits only one side found.
6. **Map**: a WebGL scatter plot of a sample of the stored vectors (PCA by the indexer), coloured by group, with the query and the hits marked, lasso filter and a "local UMAP" re-projection of the neighbourhood of the hits.
7. **Cosine**: hit-by-hit cosine matrix, query-term by hit matrix, and query-to-hit bars.

For code-index only, an eighth view, **Graph**, shows the callers and callees of one symbol, file or package as `code-index graph --json` reports them (code-index 4.7.0 or newer). Open it from a result with the Graph button; a click on a box centres the graph on it. It reads `GET /api/graph`.

With code-index 4.10.0 or newer the Graph view has a box per edge kind (calls, implements, extends, uses; imports at file and package level), and three more views appear: **Usages** (every use of a symbol by file, with read, write and type marks and the completeness line), **Dependencies** (what a directory or file depends on and what depends on it, external modules, import cycles) and **Impact** (the callers of a symbol with the risk tag of each). They read `GET /api/usages`, `/api/deps` and `/api/impact`, and stay hidden with an older code-index.

The inspector column shows the selected hit with every leg's rank and raw number (and how to read it: bm25 and L2 distance are lower-is-better), the full text, the route and why it was chosen, and the command that was run. Selection and hover are shared by all views. From 1400 px wide two views are shown side by side (Results with the Map or the picked view); below 900 px one view at a time.

Routes (all need the token like the Control routes; the page uses them, nothing else should): `POST /api/search` (body `plugin`, `index`, `query` of at most 500 characters, `mode`, `k` 1 to 50, `terms`, `filters`; the query is passed after `--` so it can never be read as a flag, timeout 60 s, the query text is never logged or kept), `GET /api/vectors?plugin=&index=&limit=&dims=` (cached in memory per binary, index, size and database time; one computation per index at a time; 120 s), `GET /api/search/capabilities` (per index: whether the binary has `--explain` and `vectors`, its modes and filters).

Requires Node 18 or newer.

## Third-party

The dashboard embeds d3 v7.9.0 (ISC licence, Mike Bostock), unmodified, in `assets/d3.min.js`. The search lab vendors, in `assets/vendor/` (licence texts and build notes in `assets/vendor/LICENSES.md`): @dagrejs/dagre 3.1.5 (MIT), as published, and umap-js 1.4.0 (declared MIT, licence file is Apache-2.0) bundled once with esbuild together with the small ml-* packages it needs (MIT). The static `html` page contains none of them.
