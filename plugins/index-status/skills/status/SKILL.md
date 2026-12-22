---
name: status
description: Report the state of the session-index, code-index and specs-index indexes: what is indexed, what is waiting for embeddings or summaries, what failed, what changed on disk since the last run, and what to do about it. Use when asked "how are my indexes", "is the index up to date", "index status", "why is search missing results", or for a dashboard of the indexes.
---

# Index status

`scripts/index-status.mjs` under the plugin root runs each installed index plugin's read-only `status --json` and prints one summary. The console summary and the static html never index, write to a database or call a model. Only the live `serve` page has a Control area that can run index commands, including destructive ones, when the user presses a button; do not start those yourself.

```bash
node "<plugin-root>/scripts/index-status.mjs"                    # console summary; exit 1 if an index is failing
node "<plugin-root>/scripts/index-status.mjs" --html --open      # writes the dashboard page and opens it
node "<plugin-root>/scripts/index-status.mjs" --json             # the collected data
node "<plugin-root>/scripts/index-status.mjs" serve --open      # live dashboard at http://127.0.0.1:7391/, runs in the background
node "<plugin-root>/scripts/index-status.mjs" stop              # stops that server
```

- code-index and specs-index keep one index per repository. They are discovered the same way from any folder: the tools' registry (`repos --json`), a walk of the home folder (depth 5), Claude Code's project folders, `--root DIR`, `--scan DIR` (also `INDEX_STATUS_SCAN`) and the current folder. `--no-walk` leaves the walk out. The CHECKED block of the summary counts what each source found; quote it when a repository is missing.
- `--only session-index,code-index` limits the plugins asked.
- A plugin that is missing or too old to have `status` is listed as such, with the command to install or update it.
- The MODELS block (and the dashboard's Models tab) gives, per model, what it made, its measured speed and tokens, and for search the share of each route, empty results and opened results. "speed not measured yet" means no embed or summarize run happened since the index plugin began measuring; "had a result opened" counts only results opened through the index, so it is a lower bound.
- Report the NEEDS ATTENTION list in order, each with its command. Do not run a fix unless the user asks.
- The `--html` page is one self-contained file and makes no network request; it has no Control or Search area.
- `serve` starts a small local server (127.0.0.1 only, no dependencies) and prints its URL; a second `serve` reuses the running one. After a plugin update a running server (1.6.0 or newer) restarts itself into the new version once none of its jobs is running; do not stop it for that. An older server is replaced on its port, with its options, at a session start or `/reload-plugins`, or by `serve`. Disabling or uninstalling the plugin stops its servers. While the page is open and visible it re-reads the indexes every 30 s (`--interval`) and reloads only when something changed, keeping the tab, scroll position and selected repository. A failed read or a stopped server shows in red in the page header. Log: `index-status-<port>.log` in the temp folder. The page's Control area (localhost, per-start token) has a pipeline board (a row per index, Read / Embed / Summarize columns whose cells run the command for that stage, a ranked Next queue, and a sheet listing every command of session-index, code-index and specs-index), a Run all button that updates every index, a timeline and log of the session's runs, and editing of settable config keys. Commands that delete or rewrite data need the index name typed in the page, and passphrases are typed there by the user; never drive either for them.
- The live page also has a Search area (`g s`, the search lab): one test query against one index with a plan graph of the stages and their times, the ranking with each leg's rank, a fusion chart, score and latency distributions, a mode comparison, a vector map and cosine matrices. It needs indexer builds with `search --explain`; its test searches are not written to the metrics logs. Mention it when the user asks why a search ranked or answered as it did; do not run searches on the user's behalf through it.
