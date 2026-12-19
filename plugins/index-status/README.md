# index-status

One status view of the index plugins: **session-index**, **code-index** and **specs-index**.

- `/index-status:index-status` prints a console summary: one block per index, then what needs attention, ranked, each with the command that fixes it. `/index-status:index-status html` writes the dashboard page and gives its path.
- `/index-status:index-status serve` starts the live dashboard at `http://127.0.0.1:7391/` in the background and gives its URL. While the page is open it re-reads the indexes every 30 seconds and reloads itself when something changed, keeping your tab, scroll position and selected repository. `/index-status stop` stops it.
- The dashboard (`html`) is one self-contained HTML file: a stage ledger per index (files, symbols, embeddings, summaries, with done, waiting and failed in every bar), daily series, a calendar and treemap of the session archive, a sortable repository table and a subsystem map of each code index. It makes no network request.
- A **Models** tab and a MODELS block in the console summary show, per index, what each embedding and summary model made (done, waiting, failed and why, per day), how fast it ran once a run was measured (items a second, model time per item, tokens a second and per item where the provider reports tokens), and what search got from it: which route answered, how long searches and query embeddings took, how many searches found nothing or fell back to full text, and how many had a result opened. Repositories of one kind are added up by model. An index plugin too old to report this is named as such; speed and search figures start with the first run measured.
- Tabs appear only for plugins that are installed and new enough; the others are listed with the command to install or update them.

Claude Code names a plugin command after the plugin and the file, so the full name is typed; arguments go after it (`html`, `serve`, `stop`, `--scan DIR`, `--port N`).

The console summary and the static `html` page read only the `status --json` output (schema `index-status/1`) of each plugin, so each plugin needs a version that has the `status` command. They never open a database, start an index run or call a model. Only the live server has a Control area (below), and it starts a run only when you press a button there.

## Install

```
/plugin install index-status --marketplace wamra/wammy-plugins
```

## Command line

```bash
node scripts/index-status.mjs [--json | --html [--open] [--out FILE] | serve [--open] [--port N] [--interval SEC] [--foreground] | stop [--port N]]
                              [--root DIR]... [--scan DIR]... [--only NAMES] [--bin NAME=PATH]... [--all]
```

Exit code 1 when any index is in the `fail` state, so a script can use it.

## Live dashboard

`serve` runs a small HTTP server from the same script (Node's own `http` module, nothing to install). It listens on 127.0.0.1 only, refuses requests whose Host is not `127.0.0.1` or `localhost`, and answers only GET and HEAD outside `/api/` (see Control area).

- `serve` starts it as a background process, waits until it answers and prints the URL; if one already runs on the port it prints that URL instead, and says so if it was started with other options or another version. A port held by another program is an error, not a silent fallback.
- The server reads the indexes only when an open page asks, at most once per interval, so an idle server runs nothing. The page polls while it is visible and reloads only when the data changed; it waits for you to stop scrolling or clicking first, and never reloads while Control or Search is open (it reloads when you go back to Observe).
- Failures are visible: a failed read shows in red in the page header with the error, and so does a server that stopped answering, with the time of the snapshot you are looking at. The server logs to `index-status-<port>.log` in the temp folder.
- `--foreground` runs it in the terminal instead; `--port` (default 7391, or `INDEX_STATUS_PORT`) and `--interval` (seconds, default 30) apply to both. It does not start at login. code-index and specs-index keep one index per repository: the current folder is used unless `--root` or `--scan` say otherwise.

## Control area (serve mode only)

The live page has three areas: **Observe** (the six views above), **Control** and **Search** (a placeholder until the indexers add search explanations). Keys: `g o`, `g c`, `g s` switch area, `1` to `6` (Observe) or `1` to `3` (Control) switch view, Ctrl/Cmd-K opens a command bar (go to a view, run an allowed action on any index, stop a job, toggle the theme).

Control has three views:

- **Switchboard**: one row per index with its stages, last run, the live job (elapsed time, last log line, Stop) and the allowed actions. Options of an action open inline. The side column shows the selected index's attention items, embedding backlog and last embed complaint, the log of its latest job and the commands the dashboard refuses to run, with copy buttons.
- **Config**: the effective config of one index, grouped by section. Keys the indexer lists as settable are edited in place; edits collect in a change set that shows the exact `config set` command before Apply. Keys whose name has a word ending in key, token, secret or password show only "set" or "not set". The active capacity preset and the source of each value are shown when the indexer reports them.
- **Jobs**: a timeline of this server session's jobs, one lane per index, and a table; click a job for its log.

What it can run (always an argv array, never a shell string; arguments are typed and range-checked):

| plugin | actions |
|---|---|
| session-index | `sweep`, `embed [--max N]`, `summarize [--max N] [--budget Nm] [--retry-failed] [--ignore-backlog]`, `doctor`, `status` |
| code-index (in the repository) | `index [--embed or --no-embed] [--summarize]`, `sweep`, `summarize [--limit N]`, `doctor` |
| specs-index (`--root`) | `index [--no-embed]`, `work`, `doctor`, `add PATH`, `remove PATH` (PATH inside the project root) |

`summarize` is refused while the status reports chunks waiting to be embedded, unless the override is set. One job runs per index at a time. Jobs are children of the server: stopping the server stops them (SIGTERM; a job of code-index or specs-index that ignores it for 10 seconds is killed). The dashboard only ever signals processes it started.

Never run from the dashboard, listed for copy only: session-index `encrypt`, `decrypt`, `lock`, `unlock`, `restore`, `repair`, `rebuild-derived`, `rebuild-extras`, `vacuum`, `publish`, `backfill` and any `paths.db` change; code-index `index --force` and `vacuum`; specs-index `index --reembed`, `--allow-cloud` and `ledger import`.

Safety of the control routes: the token is minted at server start and written only into the served page; every `/api/*` request (GET too) needs it in `x-index-status-token`, the Host check of the server and an `Origin` that is absent or this server's own; POST needs `content-type: application/json` and at most 64 KiB. The static `html` file has no token, no control and no network access. Job logs are files in the temp folder, removed when the server stops; the last 50 jobs are kept.

Requires Node 18 or newer.

## Third-party

The dashboard embeds d3 v7.9.0 (ISC licence, Mike Bostock), unmodified, in `assets/d3.min.js`.
