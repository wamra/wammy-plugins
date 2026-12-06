# mermaid-view — links that open a Mermaid diagram rendered

Gives Claude Code one skill, `mermaid-view:link`, that turns Mermaid text into a link to [Mermaid View](https://mermaid-view.pages.dev/), a static page that draws the diagram in your browser:

```
[view](https://mermaid-view.pages.dev/#d=z1.K0otLE0t...&layout=elk)
```

- **Nothing is uploaded.** The diagram sits after the `#` of the link, which browsers do not send to the server. The page is served with a content policy that forbids it from calling any server.
- **Past Mermaid's stock limits.** The page accepts 5,000,000 characters and 100,000 edges instead of 50,000 and 500.
- **Readable at any size.** Zoom, pan, fit, full screen, ELK layout for dense graphs, themes and looks.
- **Export.** SVG and PNG, and a library of saved and recent diagrams kept in the browser.

Anyone who has a link can read its diagram: the link is the diagram. Do not make links for diagrams that hold secrets.

## Requirements

- `node` 18+ **or** Python 3.8+ on PATH. The skill ships both `mmlink.mjs` and `mmlink.py`; neither has dependencies.
- macOS, Linux or Windows.

## Install

```bash
claude plugin marketplace add wamra/wammy-plugins
claude plugin install mermaid-view@wammy-plugins
```

Restart Claude Code; plugins load at session start.

## Use

Ask Claude for a link to a diagram, or to "view" one it just wrote. Or run the encoder yourself:

```bash
node skills/link/scripts/mmlink.mjs --markdown --title "Order flow" --layout elk diagram.mmd
python3 skills/link/scripts/mmlink.py --ui view - < diagram.mmd
```

| Option | Values |
|---|---|
| `--title` | any text |
| `--theme` | `default` `neutral` `dark` `forest` `base` `neo` `neo-dark` `redux` `redux-dark` `redux-color` `redux-dark-color` |
| `--look` | `classic` `handDrawn` `neo` |
| `--layout` | `dagre` `elk` |
| `--curve` | `basis` `linear` `rounded` `step` `stepBefore` `stepAfter` `natural` `cardinal` `catmullRom` `monotoneX` `monotoneY` `bumpX` `bumpY` |
| `--bg` | `auto` `white` `dark` `transparent` `grid` |
| `--font` | `default` `sans` `serif` `mono` |
| `--labels` | `html` `svg` |
| `--wrap` | `off` `on` |
| `--ui` | `full` (editor and library) `view` (diagram only) |
| `--markdown`, `--label TEXT` | print `[view](...)` with the given link text |
| `--base URL` | another copy of the page; `MERMAID_VIEW_URL` does the same |

A Markdown file works as input: the first fenced `mermaid` block is used.

## Link format

```
<page address>#d=<payload>&<option>=<value>&...
payload = "z1." + base64url(raw-deflate(UTF-8 text))
        | "b1." + base64url(UTF-8 text)
```

base64url is RFC 4648 section 5 without padding. The page also opens mermaid.live `#pako:` links.

## Third-party components

The page bundles Mermaid (MIT) and the ELK layout engine (EPL-2.0). This plugin contains neither: it only writes links.

## License

MIT
