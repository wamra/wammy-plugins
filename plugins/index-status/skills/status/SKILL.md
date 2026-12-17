---
name: status
description: Report the state of the session-index, code-index and specs-index indexes: what is indexed, what is waiting for embeddings or summaries, what failed, what changed on disk since the last run, and what to do about it. Use when asked "how are my indexes", "is the index up to date", "index status", "why is search missing results", or for a dashboard of the indexes.
---

# Index status

`scripts/index-status.mjs` under the plugin root runs each installed index plugin's read-only `status --json` and prints one summary. It never indexes, writes to a database or calls a model.

```bash
node "<plugin-root>/scripts/index-status.mjs"                    # console summary; exit 1 if an index is failing
node "<plugin-root>/scripts/index-status.mjs" --html --open      # writes the dashboard page and opens it
node "<plugin-root>/scripts/index-status.mjs" --json             # the collected data
```

- code-index and specs-index keep one index per repository: the current folder is checked by default. `--root DIR` adds a repository; `--scan DIR` adds every folder directly under DIR that has an index (also `INDEX_STATUS_SCAN`).
- `--only session-index,code-index` limits the plugins asked.
- A plugin that is missing or too old to have `status` is listed as such, with the command to install or update it.
- Report the NEEDS ATTENTION list in order, each with its command. Do not run a fix unless the user asks.
- The dashboard page is one self-contained file and makes no network request.
