# index-status

One status view of the index plugins: **session-index**, **code-index** and **specs-index**.

- `/index-status:index-status` prints a console summary: one block per index, then what needs attention, ranked, each with the command that fixes it. `/index-status:index-status html` writes the dashboard page and gives its path.
- `/index-status:index-status serve` starts the live dashboard at `http://127.0.0.1:7391/` in the background and gives its URL. While the page is open it re-reads the indexes every 30 seconds and reloads itself when something changed, keeping your tab, scroll position and selected repository. `/index-status stop` stops it.
- The dashboard (`html`) is one self-contained HTML file: a stage ledger per index (files, symbols, embeddings, summaries, with done, waiting and failed in every bar), daily series, a calendar and treemap of the session archive, a sortable repository table and a subsystem map of each code index. It makes no network request.
- A **Models** tab and a MODELS block in the console summary show, per index, what each embedding and summary model made (done, waiting, failed and why, per day), how fast it ran once a run was measured (items a second, model time per item, tokens a second and per item where the provider reports tokens), and what search got from it: which route answered, how long searches and query embeddings took, how many searches found nothing or fell back to full text, and how many had a result opened. Repositories of one kind are added up by model. An index plugin too old to report this is named as such; speed and search figures start with the first run measured.
- Tabs appear only for plugins that are installed and new enough; the others are listed with the command to install or update them.

Claude Code names a plugin command after the plugin and the file, so the full name is typed; arguments go after it (`html`, `serve`, `stop`, `--scan DIR`, `--port N`).

It reads only the `status --json` output (schema `index-status/1`) of each plugin, so each plugin needs a version that has the `status` command. It never opens a database, starts an index run or calls a model.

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

`serve` runs a small HTTP server from the same script (Node's own `http` module, nothing to install). It listens on 127.0.0.1 only, answers GET only, and refuses requests whose Host is not `127.0.0.1` or `localhost`.

- `serve` starts it as a background process, waits until it answers and prints the URL; if one already runs on the port it prints that URL instead, and says so if it was started with other options or another version. A port held by another program is an error, not a silent fallback.
- The server reads the indexes only when an open page asks, at most once per interval, so an idle server runs nothing. The page polls while it is visible and reloads only when the data changed; it waits for you to stop scrolling or clicking first.
- Failures are visible: a failed read shows in red in the page header with the error, and so does a server that stopped answering, with the time of the snapshot you are looking at. The server logs to `index-status-<port>.log` in the temp folder.
- `--foreground` runs it in the terminal instead; `--port` (default 7391, or `INDEX_STATUS_PORT`) and `--interval` (seconds, default 30) apply to both. It does not start at login. code-index and specs-index keep one index per repository: the current folder is used unless `--root` or `--scan` say otherwise.

Requires Node 18 or newer.

## Third-party

The dashboard embeds d3 v7.9.0 (ISC licence, Mike Bostock), unmodified, in `assets/d3.min.js`.
