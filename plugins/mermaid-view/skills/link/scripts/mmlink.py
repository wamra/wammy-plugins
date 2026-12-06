#!/usr/bin/env python3
"""Build a Mermaid View link from Mermaid text. Standard library only; Python 3.8 or newer.

    mmlink.py [options] [FILE]        FILE "-" or no FILE reads standard input

The link format is described in the skill (SKILL.md, "Link format").
"""
import argparse
import base64
import os
import re
import sys
import zlib
from urllib.parse import quote

DEFAULT_BASE = "https://mermaid-view.pages.dev/"
OPTIONS = {
    "theme": ["default", "neutral", "dark", "forest", "base", "neo", "neo-dark", "redux", "redux-dark", "redux-color", "redux-dark-color"],
    "look": ["classic", "handDrawn", "neo"],
    "layout": ["dagre", "elk"],
    "curve": ["basis", "linear", "rounded", "step", "stepBefore", "stepAfter", "natural", "cardinal", "catmullRom", "monotoneX", "monotoneY", "bumpX", "bumpY"],
    "bg": ["auto", "white", "dark", "transparent", "grid"],
    "font": ["default", "sans", "serif", "mono"],
    "labels": ["html", "svg"],
    "wrap": ["off", "on"],
    "ui": ["full", "view"],
}


def b64url(data: bytes) -> str:
    return base64.urlsafe_b64encode(data).decode("ascii").rstrip("=")


def main() -> int:
    p = argparse.ArgumentParser(description="Read Mermaid text and print a link that renders it.")
    p.add_argument("file", nargs="?", default="-", help='file with Mermaid text; "-" or nothing reads standard input')
    p.add_argument("--title", help="title shown on the page and in the library")
    for key, values in OPTIONS.items():
        p.add_argument("--" + key, choices=values)
    p.add_argument("--markdown", action="store_true", help="print a Markdown link: [view](...)")
    p.add_argument("--label", default="view", help="link text for --markdown (default: view)")
    p.add_argument("--base", default=os.environ.get("MERMAID_VIEW_URL") or DEFAULT_BASE, help="page address")
    a = p.parse_args()

    if not re.fullmatch(r"https?://[^\s#?]+", a.base):
        p.error("--base must be an http(s) address without ? or #")
    if a.file == "-":
        text = sys.stdin.buffer.read().decode("utf-8")
    else:
        with open(a.file, "rb") as fh:
            text = fh.read().decode("utf-8")
    source = text.replace("\r\n", "\n").strip()
    fenced = re.search(r"```+\s*mermaid[^\n]*\n([\s\S]*?)```", source, re.I)
    if fenced:
        source = fenced.group(1).strip()
    if not source:
        p.error("no Mermaid text given")

    raw = source.encode("utf-8")
    comp = zlib.compressobj(9, zlib.DEFLATED, -15)
    packed = comp.compress(raw) + comp.flush()
    frag = "d=" + ("z1." + b64url(packed) if len(packed) < len(raw) else "b1." + b64url(raw))
    params = {"title": a.title, **{k: getattr(a, k) for k in OPTIONS}}
    for key, value in params.items():
        if value:
            frag += "&%s=%s" % (key, quote(value, safe="-_.!~*'()"))
    url = a.base + "#" + frag
    if len(url) > 30000:
        sys.stderr.write("mmlink: note: the link is %d characters long; chat and mail programs may cut it short\n" % len(url))
    label = re.sub(r"[\[\]]", "", a.label)
    # Bytes, not text: text mode would end the line with CRLF on Windows.
    sys.stdout.buffer.write((("[%s](%s)" % (label, url) if a.markdown else url) + "\n").encode("utf-8"))
    return 0


if __name__ == "__main__":
    sys.exit(main())
