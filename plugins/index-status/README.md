# index-status

One status view of the index plugins: **session-index**, **code-index** and **specs-index**.

- `/index-status` prints a console summary: one block per index, then what needs attention, ranked, each with the command that fixes it. `/index-status html` writes the dashboard page and gives its path.
- The dashboard is one self-contained HTML file: a stage ledger per index (files, symbols, embeddings, summaries, with done, waiting and failed in every bar), daily series, a calendar and treemap of the session archive, a sortable repository table and a subsystem map of each code index. It makes no network request.
- Tabs appear only for plugins that are installed and new enough; the others are listed with the command to install or update them.

It reads only the `status --json` output (schema `index-status/1`) of each plugin, so each plugin needs a version that has the `status` command. It never opens a database, starts an index run or calls a model.

## Install

```
/plugin install index-status --marketplace wamra/wammy-plugins
```

## Command line

```bash
node scripts/index-status.mjs [--json | --html [--open] [--out FILE]]
                              [--root DIR]... [--scan DIR]... [--only NAMES] [--bin NAME=PATH]... [--all]
```

Exit code 1 when any index is in the `fail` state, so a script can use it. code-index and specs-index keep one index per repository: the current folder is used unless `--root` or `--scan` say otherwise.

Requires Node 18 or newer.

## Third-party

The dashboard embeds d3 v7.9.0 (ISC licence, Mike Bostock), unmodified, in `assets/d3.min.js`.
