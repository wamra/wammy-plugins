---
description: Status of the session, code and specs indexes: console summary, or the HTML dashboard with "html"
argument-hint: [html] [--root DIR] [--scan DIR]
allowed-tools: Bash(node:*)
---

Show the user the result below, then name the one or two items under NEEDS ATTENTION that matter most, each with the command that fixes it. Do not run a fix unless asked.

If the arguments start with `html`, the command wrote the dashboard page and printed its path: give the user that path (it opens in any browser; `html --open` opens it for them).

!`node "${CLAUDE_PLUGIN_ROOT}/scripts/index-status.mjs" $ARGUMENTS`
