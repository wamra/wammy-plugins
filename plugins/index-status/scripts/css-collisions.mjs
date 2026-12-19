// Lists the CSS class names defined by both the dashboard's own stylesheet (assets/page.html and control.js) and the search lab's
// scripts: a class used by both would let one area restyle the other. Run: node scripts/css-collisions.mjs (exit 1 when any).
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
const A = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'assets')
const read = f => fs.readFileSync(path.join(A, f), 'utf8')
// A rule of the lab is safe when each of its selectors starts at a class that belongs to the lab (these prefixes). The dashboard's own
// stylesheet must not define such a class either. Anything else that both sides define is a collision.
const LAB = /^(lab|lm|lmap|rs|rr|lc|lq|lf|fu|ds|cm)([-_]|$)/
function rules(css) {
  const out = []
  css = css.replace(/\/\*[\s\S]*?\*\//g, '')
  for (const m of css.matchAll(/([^{}@;]+)\{/g)) for (const sel of m[1].split(',')) { const cl = [...sel.matchAll(/\.(-?[A-Za-z_][\w-]*)/g)].map(c => c[1]); if (cl.length) out.push({ sel: sel.trim(), cl }) }
  return out
}
function templates(js) { // every backtick template that looks like CSS
  const out = []
  for (const m of js.matchAll(/`([^`]*)`/g)) if (/\{[^{}]*:[^{}]*\}/.test(m[1]) && /^\s*[.\[#@a-z:*][^`]*\{/.test(m[1]) && !m[1].includes('${')) out.push(m[1])
  return out
}
const style = html => [...html.matchAll(/<style[^>]*>([\s\S]*?)<\/style>/g)].map(m => m[1]).join('\n')
// Utility classes the lab takes from the dashboard on purpose (text colours, the underlined button and the filled button)
const SHARED = new Set(['tb', 'pb', 'mut', 'sm', 'mono', 'red', 'teal', 'ink', 'num', 'lab4'])
export function collisions() {
  const ownRules = [...rules(style(read('page.html'))), ...templates(read('control.js')).flatMap(rules)]
  const own = new Map()
  // only a dashboard rule that starts at the class styles it wherever it appears; ".stat.err" or "td .sb" need their own parent first
  for (const r of ownRules) { const first = (r.sel.match(/^[^\s>+~]+/) || [''])[0]; const fc = [...first.matchAll(/\.(-?[A-Za-z_][\w-]*)/g)].map(m => m[1]); if (fc.length === 1 && !own.has(fc[0])) own.set(fc[0], r.sel) }
  const bad = new Map()
  const note = (c, f, how) => { if (own.has(c) && !SHARED.has(c) && !bad.has(c + f)) bad.set(c + f, { class: c, file: f, how, dashboard: own.get(c) }) }
  for (const f of fs.readdirSync(A).filter(f => /^(search.*|lab-.*)\.js$/.test(f))) {
    const src = read(f)
    for (const t of templates(src)) for (const r of rules(t)) for (const c of r.cl) note(c, f, 'css')
    // class names put on elements: class: 'a b', classList.add/toggle('x'), className = 'x'
    for (const m of src.matchAll(/class(?:Name)?\s*[:=]\s*(['"`])([^'"`$]*)\1/g)) for (const c of m[2].split(/\s+/).filter(Boolean)) note(c, f, 'markup')
    for (const m of src.matchAll(/classList\.(?:add|toggle|remove)\(\s*'([\w-]+)'/g)) note(m[1], f, 'markup')
    for (const m of src.matchAll(/class(?:Name)?\s*:\s*[^'"`,}]*\?\s*'([^']*)'/g)) for (const c of m[1].trim().split(/\s+/).filter(Boolean)) note(c, f, 'markup')
  }
  // the other direction: a lab rule that does not start at a lab class restyles every dashboard element that carries those classes
  const used = new Set()
  const html = read('page.html'), ctl = read('control.js')
  for (const src of [html, ctl]) {
    for (const m of src.matchAll(/class="([^"]*)"/g)) for (const c of m[1].split(/\s+/)) used.add(c)
    for (const m of src.matchAll(/class(?:Name)?\s*[:=]\s*(['"`])([^'"`$]*)\1/g)) for (const c of m[2].split(/\s+/)) used.add(c)
    for (const m of src.matchAll(/(?:classed|attr)\(\s*'class(?:ed)?'?\s*,\s*'([^']*)'/g)) for (const c of m[1].split(/\s+/)) used.add(c)
    for (const m of src.matchAll(/classed\(\s*'([^']*)'/g)) for (const c of m[1].split(/\s+/)) used.add(c)
  }
  for (const f of fs.readdirSync(A).filter(f => /^(search.*|lab-.*)\.js$/.test(f))) for (const t of templates(read(f))) for (const r of rules(t)) {
    const first = r.sel.match(/^\s*(?:[a-z]+)?\.(-?[A-Za-z_][\w-]*)/)
    if (first && LAB.test(first[1])) continue
    for (const c of r.cl) if (used.has(c) && !SHARED.has(c)) bad.set('rev' + c + f, { class: c, file: f, how: 'css rule not rooted in a lab class', dashboard: 'used on dashboard elements' })
  }
  return [...bad.values()]
}
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const c = collisions()
  for (const x of c) console.log(`collision: .${x.class} used by ${x.file} (${x.how}), also styled by the dashboard: ${x.dashboard}`)
  console.log(c.length ? `${c.length} class name(s) of the search lab are also styled by the dashboard` : 'no class name of the search lab is styled by the dashboard (apart from the shared utilities)')
  process.exit(c.length ? 1 : 0)
}
