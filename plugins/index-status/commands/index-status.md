---
description: Status of the session, code and specs indexes: console summary, the HTML dashboard with "html", or a live self-updating dashboard with "serve"
argument-hint: [html | serve | stop] [--root DIR] [--scan DIR] [--no-walk] [--port N]
allowed-tools: Bash(node:*)
---

Show the user the result below, then name the one or two items under NEEDS ATTENTION that matter most, each with the command that fixes it. Do not run a fix unless asked.

If the arguments start with `html`, the command wrote the dashboard page and printed its path: give the user that path (it opens in any browser; `html --open` opens it for them).

If the arguments start with `serve`, the command started the live dashboard server in the background (or found it already running) and printed its URL: give the user that URL and say the page keeps itself current while it is open and has a Control area (localhost only, token-protected) that has a pipeline board with buttons for the index commands (destructive ones ask for the index name first) and edits settable config keys, and a Search area (the search lab) that runs a test query and shows where its time and ranking went; `/index-status:index-status stop` stops the server (not needed after a plugin update: the server restarts itself, or an older one is replaced at a session start, `/reload-plugins` or by `serve`, when no job is running). The console summary and `html` never start an index run. If it printed an error instead, show it as is.

!`node "${CLAUDE_PLUGIN_ROOT}/scripts/index-status.mjs" $ARGUMENTS`
