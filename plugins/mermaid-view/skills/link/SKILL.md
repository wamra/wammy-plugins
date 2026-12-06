---
name: link
description: Turn Mermaid diagram text into a link that opens the diagram rendered in the Mermaid View page (zoom, pan, themes, ELK layout, SVG/PNG export, no size limits). Use after writing a Mermaid diagram in a reply or a file, or when asked to "view", "open", "render", "share" or "give me a link to" a Mermaid diagram, or when a diagram is too large or too dense to read where it is shown.
---

# Mermaid View links

Mermaid View is a static page that renders a Mermaid diagram carried in the link itself. The diagram sits after the `#`, which browsers never send to a server, so nothing is uploaded: the page decodes and renders it in the reader's browser. Use it to give the user a `[view]` link next to a diagram you wrote.

## Make a link

Run the encoder that ships in this skill's `scripts` folder (the skill's base directory is shown when the skill loads). Use `mmlink.mjs` when `node` is available, otherwise `mmlink.py` with Python 3; both take the same options and print the same kind of link.

```bash
node "<skill-dir>/scripts/mmlink.mjs" --markdown diagram.mmd        # prints [view](https://...)
node "<skill-dir>/scripts/mmlink.mjs" --markdown --title "Order flow" - <<'MMD'
flowchart TD
  order[Client order] --> risk{Risk check}
MMD
```

- The input is a file, or standard input when the file is `-` or missing. A Markdown file is accepted: the first fenced `mermaid` block is used.
- `--markdown` prints `[view](URL)`; `--label TEXT` changes the link text. Without it the bare URL is printed.
- Pass the text through a file or a quoted heredoc as above. Never put diagram text on the command line, where the shell would interpret it.
- Copy the printed link into your reply exactly. Do not shorten, re-wrap or rebuild it by hand, and do not compose a link yourself: the payload is compressed and one changed character breaks it.

## Options

Every option is optional and is carried in the link; the reader can change all of them on the page.

| Option | Values | Use |
|---|---|---|
| `--title` | any text | Name shown on the page and in the reader's library |
| `--theme` | `default` `neutral` `dark` `forest` `base` `neo` `neo-dark` `redux` `redux-dark` `redux-color` `redux-dark-color` | Colours |
| `--look` | `classic` `handDrawn` `neo` | Drawing style |
| `--layout` | `dagre` `elk` | `elk` for large or dense graphs where the default layout tangles |
| `--curve` | `basis` `linear` `rounded` `step` `stepBefore` `stepAfter` `natural` `cardinal` `catmullRom` `monotoneX` `monotoneY` `bumpX` `bumpY` | Flowchart edge shape |
| `--bg` | `auto` `white` `dark` `transparent` `grid` | Page and export background |
| `--font` | `default` `sans` `serif` `mono` | Text font |
| `--labels` | `html` `svg` | `svg` when the reader will export images |
| `--wrap` | `off` `on` | Wrap long text |
| `--ui` | `full` `view` | `view` shows only the diagram with zoom buttons; `full` adds the editor and the library |

`--help` prints the same list. An unknown value is refused, so the link is never silently wrong.

## When to offer one

- After a diagram you wrote in a reply or a file: add one `[view]` link under it. Use `--ui view` when the reader only needs to look.
- For a diagram past roughly 30 nodes, add `--layout elk`.
- One link per diagram. For several diagrams, give each its own link next to its own heading.
- Check that the diagram parses before linking it, the way you would before showing it. A link to a broken diagram opens with the parser's error message.

## Limits and privacy

- Anyone who has the link can read the diagram: the whole text is inside it. Do not make links for diagrams that contain secrets, and tell the user this when the diagram holds anything sensitive.
- The diagram is not sent to the page's server, and the page is served with a policy that forbids it from calling any server. The reader's browser keeps a short list of recently opened diagrams locally.
- A link grows with the diagram, by roughly a third to a half of the text size after compression. The encoder warns on standard error past 30,000 characters: such a link still opens in a browser, but chat and mail programs may cut it short. In that case give the user the `.mmd` file too; they can drop it on the page.
- `MERMAID_VIEW_URL` or `--base URL` points the link at another copy of the page (for example a local preview).

## Link format

For other tools that need to write these links:

```
<page address>#d=<payload>&<option>=<value>&...
payload = "z1." + base64url(raw-deflate(UTF-8 text))     or
          "b1." + base64url(UTF-8 text)
```

base64url is RFC 4648 section 5 without `=` padding. Option names and values are the ones in the table without the leading dashes. The page also opens mermaid.live `#pako:` links.
