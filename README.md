# wammy-plugins

Eight Claude Code plugins by [wamra](https://github.com/wamra). Three indexes and three language servers work as one toolkit: Claude looks things up instead of re-reading them. A dashboard shows the state of the indexes and what they save, and one plugin makes diagrams readable.

- **Find it, don't re-read it.** Indexes answer "where is X" without a grep-and-read loop.
- **Know what breaks before you change it.** Callers, callees and impact come from a call graph.
- **Never lose a decision.** Every session is archived losslessly and stays searchable.
- **Trace requirements to code.** From requirement to design, scenario and the code tagged as implementing it.
- **See if it pays off.** The dashboard estimates what index calls saved, or cost, against grep and file reads.

## How they fit together

```mermaid
%%{init: {"theme": "dark", "themeVariables": {"background": "#0a0e17", "primaryColor": "#1f2937", "primaryTextColor": "#e2e8f0", "primaryBorderColor": "#334155", "lineColor": "#94a3b8"}}}%%
flowchart LR
    SESSIONS["💬 Your Claude Code sessions"]
    OLL["🦙 Local Ollama, optional<br/>embeddings for search by meaning<br/>cloud models refused"]

    subgraph memory["🧠 Memory"]
        SESS["🗂️ session-index<br/>lossless, searchable archive<br/>usage and cost reports"]
    end

    subgraph requirements["📋 Requirements to code"]
        SPEC["📋 specs-index<br/>requirement → design → scenario<br/>coverage gaps"]
        AUD["🔎 link-auditor agent<br/>requirements with no code<br/>code with no requirement"]
        CODE["🧭 code-index<br/>search · callers · impact<br/>call graph with confidence labels"]
    end

    subgraph servers["🛠️ Language servers"]
        BASH["🐚 bash-lsp"]
        PS["💠 powershell-lsp"]
        RAT["🐍 rattle-lsp"]
    end

    DASH["📊 index-status<br/>one dashboard for the three indexes<br/>health · control · search lab · savings"]

    SESSIONS -->|"archived losslessly"| SESS
    SESS -->|"status"| DASH
    SPEC -->|"status"| DASH
    CODE -->|"status"| DASH
    SPEC -->|"requirement IDs"| AUD
    CODE -->|"Implements and Verifies tags"| AUD
    BASH -->|"definitions, references, call graph"| CODE
    PS -->|"definitions, references"| CODE
    OLL -.->|"embeddings"| SESS
    OLL -.->|"embeddings"| SPEC
    OLL -.->|"embeddings"| CODE

    classDef idx fill:#1e3a5f,color:#e2e8f0,stroke:#60a5fa;
    classDef lsp fill:#14532d,color:#e2e8f0,stroke:#22c55e;
    classDef agent fill:#4c1d95,color:#e2e8f0,stroke:#a78bfa;
    classDef dash fill:#134e4a,color:#e2e8f0,stroke:#2dd4bf;
    classDef ext fill:#374151,color:#e2e8f0,stroke:#9ca3af,stroke-dasharray: 4 3;
    class SESS,SPEC,CODE idx;
    class BASH,PS,RAT lsp;
    class AUD agent;
    class DASH dash;
    class OLL,SESSIONS ext;
```

session-index stands alone: it archives the sessions in which you use the others. The `link-auditor` agent ships with specs-index and reads code-index when it is installed.

## Indexes

Look things up instead of re-reading them.

| Plugin | Version | What you get |
|---|---|---|
| [`session-index`](https://github.com/wamra/session-index) | 4.0.0 | A lossless, searchable archive of your Claude Code sessions, with usage and cost reports. |
| [`code-index`](https://github.com/wamra/code-index) | 4.10.0 | Code search, callers, callees, usages, implementations, import dependencies, impact of a change, call paths and a one-screen architecture map. |
| [`specs-index`](https://github.com/wamra/specs-index) | 2.8.0 | Requirement, design and Gherkin search; trace a requirement to its designs and scenarios; list coverage gaps. |

## Dashboard

One page for the three indexes.

| Plugin | Version | What you get |
|---|---|---|
| [`index-status`](plugins/index-status) | 1.12.0 | A console summary and a live local dashboard: what is indexed, waiting or failed, buttons to run the index commands, a search lab that explains a query, and a **Savings** tab. |

```
/index-status:index-status serve
```

The **Savings** tab compares each index call with a baseline of one grep hunt (the grep and file reads it takes without an index). The file reads that followed the index call are shown beside the figure, not taken off it. It counts past calls from the session archive too. Every figure is marked measured or estimated, and a net cost is shown as a cost. [How it is calculated](plugins/index-status#savings).

## Language servers

Exact definitions and references for your scripts.

| Plugin | Version | What you get |
|---|---|---|
| [`bash-lsp`](https://github.com/wamra/bash-lsp) | 1.0.0 | Bash language server: definition, references, call hierarchy, diagnostics, and a rename that refuses when it cannot prove safety. |
| [`rattle-lsp`](https://github.com/wamra/rattle-lsp) | 0.1.1 | Rattle language server for `.rt` files: definition, references, hover with contract clauses, call hierarchy, syntax diagnostics, and a rename command that refuses unless every use is found. |
| [`powershell-lsp`](plugins/powershell-lsp) | 1.0.0 | PowerShell language server (Microsoft PowerShell Editor Services): cross-file definition, references, hover, rename. |

## Diagrams

Read a diagram at any size.

| Plugin | Version | What you get |
|---|---|---|
| [`mermaid-view`](plugins/mermaid-view) | 0.1.0 | A `[view]` link for any Mermaid diagram: it opens rendered in a static page with zoom, pan, ELK layout, themes and SVG/PNG export. The diagram travels inside the link and is never uploaded. |

## One workflow

1. **specs-index** finds the requirement and shows which designs and scenarios cover it.
2. **code-index** finds the code and lists what a change would break. Every call edge is labelled `exact`, `inferred` or `unknown`.
3. **bash-lsp** and **powershell-lsp** give exact definitions and references in shell code. code-index builds its call graph from the language servers it finds, and bash-lsp can export its call graph to it.
4. **session-index** remembers why it was decided: search past sessions, earlier commands and the sessions that changed a file.

The pieces connect. The specs-index `link-auditor` agent reports requirements with no code and code with no requirement, and uses the code-index tools when they are installed.

## Install

```bash
claude plugin marketplace add wamra/wammy-plugins
claude plugin install session-index@wammy-plugins
claude plugin install code-index@wammy-plugins
claude plugin install specs-index@wammy-plugins
claude plugin install index-status@wammy-plugins
claude plugin install bash-lsp@wammy-plugins
claude plugin install rattle-lsp@wammy-plugins
claude plugin install powershell-lsp@wammy-plugins
claude plugin install mermaid-view@wammy-plugins
```

Restart Claude Code after installing; plugins and their language servers load at session start. Install any subset.

- The three indexes, `bash-lsp` and `rattle-lsp` bundle their binaries for macOS, Linux and Windows.
- `code-index` requires Claude Code v2.1.287 or later.
- `powershell-lsp` needs PowerShell 7+ (`pwsh`) and Claude Code 2.1.50+, and downloads PowerShell Editor Services on first run.
- `index-status` needs `node` and at least one of the three indexes.
- `mermaid-view` needs `node` 18+ or Python 3.8+ on PATH; it has no other dependencies.
- `index-status`, `powershell-lsp` and `mermaid-view` are hosted in this repository. The others install from the `plugin` branch of their own repositories.

### Update

```bash
claude plugin marketplace update wammy-plugins
claude plugin update session-index@wammy-plugins    # one command per installed plugin
```

Restart Claude Code to apply the new versions.

### Not seeing updates?

This repository's history was rewritten in late November 2026. If you added the marketplace before then and never see updates, run the commands above first. In a simulation with Claude Code 2.1.339, `marketplace update` replaced a local copy whose history no longer matched, and kept the installed plugins and their options.

Two plugins from before the rewrite have new names, which an update does not follow: `code-index-search` is now `code-index`, and `session-index-search` is part of `session-index`. Uninstall the old one (`claude plugin uninstall code-index-search@wammy-plugins`) and install the new one.

If that does not help, remove the marketplace and add it again. **Removing it also uninstalls all of its plugins and deletes their saved options, secrets and data**, so write down what you have first:

```bash
claude plugin list                                           # the plugins to reinstall
claude plugin configure session-index@wammy-plugins --json   # your options; repeat for code-index

claude plugin marketplace remove wammy-plugins
claude plugin marketplace add wamra/wammy-plugins
claude plugin install session-index@wammy-plugins            # one per plugin you had, by its current name
```

Restart Claude Code. Options do not come back by themselves: set them again with `/plugin configure session-index@wammy-plugins` (the same for `code-index`). The session archive, the `.index/` folders in your projects and the settings files under `~/.config/` are not part of the plugins and stay.

## Local first

The three indexes work without a model. Search by meaning is optional and uses a local Ollama. Ollama cloud models, which a local Ollama forwards to a hosted service, are refused. Text reaches a hosted provider only if you configure one explicitly.

## Measured

Only what has been measured. Each row is one setup on one machine, not a promise for your code.

**Indexes**

| Plugin | Measure | Result | Conditions | Source |
|---|---|---|---|---|
| specs-index | Search accuracy | Recall@5 1, MRR@10 0.946541, exact-ID accuracy@1 1. Without embeddings: recall@5 0.716981 | Fixture corpus: 11 documents, 88 entities, 53 labelled queries; hybrid search with a local embedding model | [1] [2] |
| specs-index | Search latency | p50 58.761 ms, p95 118.727 ms, query embedding included. Without embeddings: p50 0.217 ms, p95 0.397 ms | Same corpus, in-process, 20 repeats, Apple Silicon desktop | [1] [2] |
| specs-index | Requirement detection (precision / recall / F1, %) | Well-formed documents: 100 / 100 / 100. Untidy held-back set: rules alone 25.0 / 10.0 / 14.3; with the local model pass 82.4 / 93.3 / 87.5 | Synthetic corpora: 90 and 321 well-formed requirements, 30 untidy | [3] |
| code-index | Output size | About 13× fewer bytes than grep plus file reads. grep still wins vague, concept-style questions | 31 questions on code-index's own source tree; fixed scripted strategies, no live model | [4] |
| session-index | Search accuracy | R@1 0.559, R@5 0.783, MRR 0.660 | 558 labelled queries over 150 candidate sessions; vector-only with a local embedding model; single run, one archive | [5] |

**Language servers**

| Plugin | Measure | Result | Conditions | Source |
|---|---|---|---|---|
| bash-lsp | Accuracy | 127 of 138 gating cases, 17 of 17 design cases. bash-language-server 5.6.0, default settings: 94 of 138 (14 n/a), 7 of 17 (3 n/a) | 155-case suite written by the bash-lsp author before any result was seen; bash-lsp 0.4.0; macOS only | [6] |
| bash-lsp | Accuracy | 28 of 28. bash-language-server: 11 of 28 | The original 28-case comparison | [6] |
| bash-lsp | Startup | Initialise 4 ms, 14 MB. bash-language-server: 211 ms, 63 MB | Same comparison, one machine | [6] |
| powershell-lsp | - | No measurements yet | - | - |

`mermaid-view` has no measurements: it writes links and does not search or analyse.

Tokens and tool calls saved in live sessions depend on your code and habits, so no figure is published here: the Savings tab of `index-status` estimates them from your own calls. No latency figures are published for code-index or session-index.

Sources: [1] `specs-index/bench/results/B.json` · [2] `specs-index/bench/results/baseline-auto.json` · [3] `specs-index/bench/README.md` · [4] `code-index/README.md`, method in `code-index/bench/README.md` · [5] embedding model benchmark of 2026-11-26; the report is not published in the repository. · [6] `bash-lsp/docs/benchmark.md`

## Third-party components

`powershell-lsp` downloads PowerShell Editor Services (MIT, Microsoft) from its official releases at install time; this repository does not redistribute it.

## License

MIT
