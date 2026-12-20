// Contrast check of the dashboard's colour variables: resolves every light-dark(a,b) custom property of assets/page.html for both
// themes and prints the text/background pairs that fall under 4.5:1. Exit code 1 when any fails. Run: node scripts/contrast.mjs
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = path.dirname(fileURLToPath(import.meta.url))
export function variables(html) {
  const out = { light: {}, dark: {} }
  for (const m of html.matchAll(/--([a-z0-9]+):light-dark\((#[0-9a-f]{6}),(#[0-9a-f]{6})\)/gi)) { out.light[m[1]] = m[2]; out.dark[m[1]] = m[3] }
  return out
}
const rgb = h => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16))
const lin = v => { v /= 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4 }
const lum = c => 0.2126 * lin(c[0]) + 0.7152 * lin(c[1]) + 0.0722 * lin(c[2])
export const ratio = (a, b) => { const x = lum(rgb(a)), y = lum(rgb(b)); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05) }

// text colour -> the backgrounds it is drawn on
export const PAIRS = [['ink', ['bg', 'panel', 'teal2', 'red2']], ['mut', ['bg', 'panel', 'teal2']], ['faint', ['bg', 'panel']], ['teal', ['bg', 'panel', 'teal2']], ['red', ['bg', 'panel', 'red2']], ['amber', ['bg', 'panel', 'amber2']], ['bg', ['teal', 'red']]]
export function check(html) {
  const v = variables(html), fails = []
  for (const theme of ['light', 'dark']) for (const [fg, bgs] of PAIRS) for (const bg of bgs) {
    const a = v[theme][fg], b = v[theme][bg]
    if (!a || !b) continue
    const r = ratio(a, b)
    if (r < 4.5) fails.push({ theme, fg, bg, ratio: Number(r.toFixed(2)), a, b })
  }
  return fails
}
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const fails = check(fs.readFileSync(path.join(HERE, '..', 'assets', 'page.html'), 'utf8'))
  for (const f of fails) console.log(`FAIL ${f.theme}: ${f.fg} ${f.a} on ${f.bg} ${f.b} = ${f.ratio}:1`)
  console.log(fails.length ? `${fails.length} pair(s) under 4.5:1` : 'all text pairs reach 4.5:1 in both themes')
  process.exit(fails.length ? 1 : 0)
}
