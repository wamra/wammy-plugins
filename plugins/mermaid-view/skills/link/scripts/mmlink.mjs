#!/usr/bin/env node
// Build a Mermaid View link from Mermaid text. No dependencies; needs Node 18 or newer.
//   mmlink.mjs [options] [FILE]        FILE "-" or no FILE reads standard input
// The link format is described in the skill (SKILL.md, "Link format").
import { readFileSync } from 'node:fs';
import { deflateRawSync } from 'node:zlib';

const DEFAULT_BASE = 'https://mermaid-view.pages.dev/';
const OPTIONS = {
  theme: ['default', 'neutral', 'dark', 'forest', 'base', 'neo', 'neo-dark', 'redux', 'redux-dark', 'redux-color', 'redux-dark-color'],
  look: ['classic', 'handDrawn', 'neo'],
  layout: ['dagre', 'elk'],
  curve: ['basis', 'linear', 'rounded', 'step', 'stepBefore', 'stepAfter', 'natural', 'cardinal', 'catmullRom', 'monotoneX', 'monotoneY', 'bumpX', 'bumpY'],
  bg: ['auto', 'white', 'dark', 'transparent', 'grid'],
  font: ['default', 'sans', 'serif', 'mono'],
  labels: ['html', 'svg'],
  wrap: ['off', 'on'],
  ui: ['full', 'view'],
};

function fail(msg) {
  process.stderr.write(`mmlink: ${msg}\n`);
  process.exit(2);
}

function usage() {
  const lines = Object.entries(OPTIONS).map(([k, v]) => `  --${k} ${v.join('|')}`);
  process.stdout.write(
    `Usage: mmlink.mjs [options] [FILE]\n\nReads Mermaid text from FILE (or standard input) and prints a link that renders it.\n\n` +
      `  --title TEXT     title shown on the page and in the library\n${lines.join('\n')}\n` +
      `  --markdown       print a Markdown link: [view](...)\n  --label TEXT     link text for --markdown (default: view)\n` +
      `  --base URL       page address (default: $MERMAID_VIEW_URL or ${DEFAULT_BASE})\n`,
  );
}

const args = process.argv.slice(2);
const params = {};
let file = '-';
let markdown = false;
let label = 'view';
let base = process.env.MERMAID_VIEW_URL || DEFAULT_BASE;
for (let i = 0; i < args.length; i++) {
  const a = args[i];
  const next = () => (i + 1 < args.length ? args[++i] : fail(`${a} needs a value`));
  if (a === '-h' || a === '--help') {
    usage();
    process.exit(0);
  } else if (a === '--markdown') markdown = true;
  else if (a === '--label') label = next();
  else if (a === '--base') base = next();
  else if (a === '--title') params.title = next();
  else if (a.startsWith('--') && a.slice(2) in OPTIONS) {
    const k = a.slice(2);
    const v = next();
    if (!OPTIONS[k].includes(v)) fail(`--${k} must be one of: ${OPTIONS[k].join(', ')}`);
    params[k] = v;
  } else if (a.startsWith('--')) fail(`unknown option ${a} (see --help)`);
  else file = a;
}

if (!/^https?:\/\/[^\s#?]+$/.test(base)) fail('--base must be an http(s) address without ? or #');
let source = readFileSync(file === '-' ? 0 : file, 'utf8').replace(/\r\n/g, '\n').trim();
const fenced = /```+\s*mermaid[^\n]*\n([\s\S]*?)```/i.exec(source);
if (fenced) source = fenced[1].trim();
if (!source) fail('no Mermaid text given');

const b64url = (buf) => buf.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const raw = Buffer.from(source, 'utf8');
const packed = deflateRawSync(raw, { level: 9 });
let frag = 'd=' + (packed.length < raw.length ? 'z1.' + b64url(packed) : 'b1.' + b64url(raw));
for (const [k, v] of Object.entries(params)) frag += `&${k}=${encodeURIComponent(v)}`;
const url = `${base}#${frag}`;
if (url.length > 30000) process.stderr.write(`mmlink: note: the link is ${url.length} characters long; chat and mail programs may cut it short\n`);
process.stdout.write((markdown ? `[${label.replace(/[\[\]]/g, '')}](${url})` : url) + '\n');
