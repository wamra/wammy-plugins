// Search lab, navigation views (code-index only): Usages (every site that uses a symbol, grouped by file), Dependencies (what a
// package or file depends on, who depends on it, and the dependency cycles) and Impact (the callers of a symbol, each with the
// risk tag the indexer gives it). Each view shows what one indexer command prints (`usages`, `deps`, `impact` with --json);
// the regrouping lives in search-nav.js. A view is offered only while the installed code-index reports the command (see the
// `needs` of each registration). Everything the indexer sends goes on the page through textContent, never as markup.
{
const L = window.IXLab
if (!L) throw new Error('lab-nav.js needs search.js')
const { h, api, store } = window.IXShell
const { clip } = L.util
const N = () => window.IXNav || {}

const css = `
.nv .nv-head{display:flex;align-items:center;gap:8px;position:relative;margin:0 0 4px}
.nv .nv-head h3{font-size:18px;font-weight:700;margin:0}
.nv .nv-i{width:20px;height:20px;border-radius:50%;border:1px solid var(--mut);background:none;color:var(--mut);font:600 12px Inter,system-ui,sans-serif;line-height:1;padding:0;cursor:pointer;display:inline-flex;align-items:center;justify-content:center}
.nv .nv-i:hover,.nv .nv-i[aria-expanded=true]{color:var(--ink);border-color:var(--ink)}
.nv .nv-tip{position:absolute;left:0;top:28px;z-index:6;background:var(--ink);color:var(--bg);font-size:12.5px;line-height:1.45;padding:9px 12px;border-radius:3px;max-width:min(380px,92vw)}
.nv .nv-tip p{margin:0 0 6px}.nv .nv-tip p:last-child{margin:0}
.nv .nv-form{display:flex;flex-wrap:wrap;gap:6px 14px;align-items:flex-end;margin:4px 0 6px}
.nv .nv-form label{display:flex;flex-direction:column;gap:1px;font-size:12px;color:var(--mut)}
.nv .nv-form label.nv-t{flex:1 1 200px;min-width:160px}
.nv .nv-form label.nv-c,.nv .nv-form label.nv-kc{flex-direction:row;align-items:center;gap:7px;font-size:13.5px;color:var(--ink);min-height:32px}
.nv .nv-form input[type=text],.nv .nv-form select{background:transparent;color:var(--ink);border:0;border-bottom:1px solid var(--rule2);font:13px "JetBrains Mono",ui-monospace,monospace;padding:4px 2px;min-height:32px;border-radius:0}
.nv .nv-form select option{background:var(--bg);color:var(--ink)}
.nv .nv-form input[type=checkbox]{accent-color:var(--teal);width:16px;height:16px}
.nv .nv-form input:focus-visible,.nv .nv-form select:focus-visible{outline:2px solid var(--teal);outline-offset:2px}
.nv .nv-form button{margin:0}
.nv .nv-form fieldset{display:flex;flex-wrap:wrap;gap:2px 12px;align-items:center;border:0;margin:0;padding:0;font-size:12px;color:var(--mut)}
.nv .nv-form fieldset legend{padding:0;float:left;margin-right:10px;line-height:32px}
.nv .nv-form label[aria-disabled=true]{opacity:.45}
.nv .nv-sum{display:flex;flex-wrap:wrap;gap:4px 14px;margin:6px 0;font-size:13.5px}
.nv .nv-sum b{font-weight:700}
.nv .nv-comp{margin:6px 0;padding:0 0 0 10px;border-left:3px solid var(--teal);font-size:13.5px;overflow-wrap:anywhere}
.nv .nv-comp.nv-bad{border-left-color:var(--amber)}
.nv .nv-err{margin:6px 0;font:12.5px/1.45 "JetBrains Mono",ui-monospace,monospace;white-space:pre-wrap;overflow-wrap:anywhere;color:var(--ink)}
.nv .nv-notes{margin:4px 0;padding-left:18px;font:12px/1.45 "JetBrains Mono",ui-monospace,monospace;color:var(--mut);overflow-wrap:anywhere}
.nv .nv-sec h4,.nv .nv-file{font:600 11.5px/1.2 Inter,system-ui,sans-serif;letter-spacing:.07em;text-transform:uppercase;color:var(--mut);margin:14px 0 4px}
.nv .nv-file{text-transform:none;letter-spacing:0;font:600 13px "JetBrains Mono",ui-monospace,monospace;color:var(--ink);overflow-wrap:anywhere}
.nv ul.nv-l{list-style:none;margin:0;padding:0}
.nv ul.nv-l li{display:flex;flex-wrap:wrap;align-items:baseline;gap:2px 10px;border-top:1px solid var(--rule);padding:5px 0;font-size:13.5px;min-width:0}
.nv .nv-m{font:12px "JetBrains Mono",ui-monospace,monospace;color:var(--mut);overflow-wrap:anywhere}
.nv .nv-n{font-weight:600;overflow-wrap:anywhere;min-width:0}
.nv .nv-sp{margin-left:auto}
.nv .nv-b{display:inline-block;min-width:44px;text-align:center;font:600 11px/1 "JetBrains Mono",ui-monospace,monospace;padding:3px 6px;border:1px solid var(--rule2);border-radius:3px;color:var(--ink)}
.nv .nv-b.call{border-color:var(--teal);color:var(--teal)}
.nv .nv-b.write{border-color:var(--amber);color:var(--amber);background:var(--amber2)}
.nv .nv-b.read{border-color:var(--ink)}
.nv .nv-b.type{border-style:dashed;border-color:var(--teal);color:var(--teal)}
.nv .nv-b.other{color:var(--mut)}
.nv .nv-b.risk-bad{border-color:var(--amber);color:var(--amber);background:var(--amber2)}
.nv .nv-b.risk-ok{color:var(--mut)}
.nv .nv-go{background:none;border:0;border-bottom:1px solid var(--rule2);color:var(--teal);font:13px Inter,system-ui,sans-serif;min-height:30px;padding:0 2px;cursor:pointer}
.nv .nv-go:focus-visible{outline:2px solid var(--teal);outline-offset:2px}
.nv details.nv-cy{border-top:1px solid var(--rule);padding:6px 0}
.nv details.nv-cy summary{cursor:pointer;font-size:13.5px;overflow-wrap:anywhere}
.nv details.nv-ex{margin:12px 0 0;border-top:1px solid var(--rule);padding-top:6px}
.nv details.nv-ex summary{cursor:pointer;color:var(--teal);width:max-content}
`
let cssDone = false

// a hit chosen in Results stands for a symbol when it has a path and a line (the form every indexer command accepts as a target)
const symbolOf = top => (top && typeof top === 'object' && top.kind !== 'file' && top.kind !== 'text' && top.path && top.line ? `${top.path}:${top.line}` : top && (top.qualified_name || top.name) && top.kind !== 'file' && top.kind !== 'text' ? String(top.qualified_name || top.name) : '')

// One view: a header with an (i) tooltip, a form (the target box, the view's own controls, Show), a reading line and a body.
//  spec: { id, label, order, needs, tip: [..sentences], path, symbolTarget, fields(o, ctl) -> [nodes], params(o) -> object, defaults, render(body, j, ctl), read(j), placeholder }
function view(spec) {
  L.register({
    id: spec.id, label: spec.label, order: spec.order, only: ['code-index'], needs: spec.needs, solo: true,
    mount(el, ctx) {
      if (!cssDone) { document.head.append(h('style', {}, css)); cssDone = true }
      const key = 'ixs-' + spec.id + '-opts'
      const o = { ...spec.defaults }
      try { const s = JSON.parse(store.get(key) || '{}'); for (const k of Object.keys(o)) if (spec.keep && spec.keep.includes(k) && typeof s[k] === typeof o[k]) o[k] = s[k] } catch { /* defaults */ }
      let result = null, busy = false, error = '', errTail = '', seq = 0, abort = null, target = '', ixKey = '', lastSel
      const root = h('div', { class: 'nv' })
      el.replaceChildren(root)
      const tipEl = h('div', { class: 'nv-tip', id: spec.id + '-tip', role: 'tooltip', hidden: true }, ...spec.tip.map(t => h('p', {}, t)))
      let pinned = false
      const info = h('button', { type: 'button', class: 'nv-i', 'aria-label': `About the ${spec.label} view`, 'aria-expanded': 'false', 'aria-describedby': spec.id + '-tip' }, 'i')
      const showTip = on => { tipEl.hidden = !on; info.setAttribute('aria-expanded', String(on)) }
      info.addEventListener('mouseenter', () => showTip(true)); info.addEventListener('mouseleave', () => { if (!pinned) showTip(false) })
      info.addEventListener('focus', () => showTip(true)); info.addEventListener('blur', () => { if (!pinned) showTip(false) })
      info.addEventListener('click', () => { pinned = !pinned; showTip(pinned) })
      info.addEventListener('keydown', e => { if (e.key === 'Escape') { pinned = false; showTip(false) } })
      const tin = h('input', { type: 'text', id: spec.id + '-target', 'data-fid': spec.id + '-target', maxlength: 300, autocomplete: 'off', spellcheck: 'false', placeholder: spec.placeholder })
      tin.addEventListener('keydown', e => { if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); go() } })
      const showBtn = h('button', { type: 'button', class: 'pb', 'data-fid': spec.id + '-show', onclick: () => go() }, 'Show')
      const ctl = {
        o, rerun: () => { const t = tin.value.trim() || target || spec.defaultTarget || ''; if (t) { tin.value = t; load(t) } }, open: t => { tin.value = t; load(t) },   // the form is built once: a rebuild would take the keyboard focus
        save: () => store.set(key, JSON.stringify(o)),
        caps: () => (L.caps()?.indexes || []).find(c => c.key === L.state.index?.key),
        // a check box (id, label) bound to o[k]; the view's own handler runs after the value changed
        chk: (k, label, on) => { const c = h('input', { type: 'checkbox', id: spec.id + '-' + k, 'data-fid': spec.id + '-' + k, checked: o[k] ? true : null }); c.addEventListener('change', () => { o[k] = c.checked; ctl.save(); if (on) on(); ctl.rerun() }); return h('label', { class: 'nv-c', for: spec.id + '-' + k }, c, label) },
        sel: (k, vals, label, text) => { const s = h('select', { id: spec.id + '-' + k, 'data-fid': spec.id + '-' + k }, ...vals.map(v => h('option', { value: String(v), selected: String(o[k]) === String(v) ? true : null }, text ? text(v) : String(v)))); s.addEventListener('change', () => { o[k] = typeof vals[0] === 'number' ? Number(s.value) : s.value; ctl.save(); ctl.rerun() }); return h('label', { for: spec.id + '-' + k }, label, s) },
        // one check box per edge kind; o.kinds is null while the picked set is the indexer's default
        kinds: (all, def, legend) => {
          const set = o.kinds || def
          return h('fieldset', { 'data-fid': spec.id + '-kinds' }, h('legend', {}, legend), ...all.map(k => {
            const c = h('input', { type: 'checkbox', id: `${spec.id}-k-${k}`, 'data-fid': `${spec.id}-k-${k}`, checked: set.includes(k) ? true : null })
            c.addEventListener('change', () => {
              const picked = all.filter(x => (x === k ? c.checked : root.querySelector(`#${spec.id}-k-${x}`)?.checked))
              if (!picked.length) { c.checked = true; return }
              o.kinds = picked.length === def.length && def.every(x => picked.includes(x)) ? null : picked
              ctl.rerun()
            })
            return h('label', { class: 'nv-kc', for: `${spec.id}-k-${k}` }, c, k)
          }))
        },
      }
      const formEl = h('div', { class: 'nv-form' })
      const read = h('p', { class: 'read', role: 'status' })
      const body = h('div', { class: 'nv-body' })
      root.append(h('div', { class: 'nv-head' }, h('h3', {}, spec.label), info, tipEl), formEl, read, body)
      function sync() { formEl.replaceChildren(h('label', { class: 'nv-t', for: spec.id + '-target' }, spec.targetLabel || 'Target', tin), ...spec.fields(o, ctl), showBtn) }
      function go() { const t = tin.value.trim() || (spec.defaultTarget || ''); if (t) { tin.value = t; load(t) } else tin.focus() }
      async function load(t) {
        const ix = L.state.index
        if (!ix || ix.plugin !== 'code-index') return
        const my = ++seq
        if (abort) abort.abort()
        abort = new AbortController()
        busy = true; error = ''; errTail = ''; target = t; draw()
        const q = new URLSearchParams({ plugin: 'code-index', index: ix.index, path: ix.path || '', target: t, ...spec.params(o) })
        const r = await api(`/api/${spec.path}?` + q.toString(), 'GET', undefined, abort.signal)
        if (my !== seq) return
        abort = null; busy = false
        if (!r.ok || r.body.ok === false || (spec.schema && r.body.schema !== spec.schema)) { result = null; error = r.body.error || (r.ok ? 'the indexer sent something that is not what this view reads' : `HTTP ${r.status}`); errTail = r.body.stderr_tail || '' } else result = r.body
        draw()
      }
      function draw() {
        body.replaceChildren(); read.textContent = ''
        if (busy) { read.textContent = 'Reading.'; return }
        if (error) { body.append(h('p', { class: 'lab-empty red', role: 'alert' }, error), errTail && errTail !== error ? h('pre', { class: 'nv-err' }, errTail) : ''); return }
        if (!result) { body.append(h('p', { class: 'lab-empty' }, spec.empty)); return }
        spec.render(body, result, ctl, text => { read.textContent = text })
      }
      sync(); draw()
      return {
        update(st) {
          if (!st.index || st.index.plugin !== 'code-index') return
          if (ixKey !== st.index.key) { ixKey = st.index.key; result = null; error = ''; target = ''; tin.value = ''; lastSel = undefined; sync(); draw() }
          if (spec.symbolTarget && st.selected !== lastSel) {
            lastSel = st.selected
            const m = ctx.model(), hit = st.selected && m ? m.hits.find(x => x.key === st.selected) : null
            const t = hit ? symbolOf(hit.top) : ''
            if (t && t !== target) { tin.value = t; load(t) }
          }
        },
        destroy() { if (abort) abort.abort(); root.replaceChildren() },
      }
    },
  })
}

const plural = (n, a, b) => `${n} ${n === 1 ? a : b}`
const notesEl = notes => (notes.length ? h('ul', { class: 'nv-notes' }, ...notes.map(n => h('li', {}, n))) : '')
const staleEl = n => (n > 0 ? h('p', { class: 'nv-comp nv-bad' }, `${n} file${n === 1 ? '' : 's'} changed since indexing: this may be out of date.`) : '')

// ---- Usages -------------------------------------------------------------------------------------------------------------
view({
  id: 'usages', label: 'Usages', order: 9, needs: 'usages', path: 'usages', schema: 'code-usages/1', symbolTarget: true, targetLabel: 'Symbol',
  placeholder: 'symbol name or path:line', empty: 'No symbol yet. Type one above, or select a hit in Results and open it here.',
  tip: ['Every place that uses the symbol, grouped by file, with the symbol around the site.', 'The badge is the kind of use: call, read, write, type or other. Reads and writes come from the language server and are only there once the project was indexed with usages on.', 'The line under the counts is the indexer\'s own statement of whether the answer is complete for this workspace.', 'Via implementations also lists the sites that use the implementations of an interface.'],
  defaults: { kinds: null, via: false }, keep: ['via'],
  params: o => ({ ...(o.kinds ? { kind: o.kinds.join(',') } : {}), via: o.via ? '1' : '0' }),
  fields: (o, c) => [c.kinds(N().USAGE_KINDS || [], N().USAGE_KINDS || [], 'Kinds'), c.chk('via', 'Via implementations')],
  render(body, j, c, say) {
    const v = N().usagesView(j)
    const s = v.symbol
    say(`${plural(v.total, 'site', 'sites')} that use ${clip(s.qualified_name || '', 60)}${s.path ? ` (${s.kind || 'symbol'} · ${s.path}${s.line ? ':' + s.line : ''})` : ''}.`)
    body.append(
      h('div', { class: 'nv-sum' }, ...v.counts.map(k => h('span', {}, h('span', { class: 'nv-b ' + k.kind }, k.kind), ' ', h('b', {}, String(k.n))))),
      v.line ? h('p', { class: 'nv-comp' + (v.complete ? '' : ' nv-bad'), 'data-fid': 'usages-complete' }, v.line) : '',
      notesEl(v.notes),
      ...v.files.map(f => h('section', { class: 'nv-sec' }, h('p', { class: 'nv-file' }, `${f.path} (${f.sites.length})`),
        h('ul', { class: 'nv-l' }, ...f.sites.map(x => h('li', {}, h('span', { class: 'nv-b ' + x.kind }, x.kind), h('span', { class: 'nv-m' }, `${x.line}:${x.col}`), x.in ? h('span', { class: 'nv-n' }, `in ${x.in}`) : '', x.in_kind ? h('span', { class: 'nv-m' }, x.in_kind) : ''))))),
      v.files.length ? '' : h('p', { class: 'lab-empty' }, 'No site uses this symbol.'))
  },
})

// ---- Dependencies -------------------------------------------------------------------------------------------------------
const depsSection = (title, rows, c) => h('section', { class: 'nv-sec' }, h('h4', {}, `${title} (${rows.length})`),
  rows.length ? h('ul', { class: 'nv-l' }, ...rows.map(r => h('li', {}, h('span', { class: 'nv-n', title: r.name }, r.name), h('span', { class: 'nv-m' }, [r.kinds, r.sites ? plural(r.sites, 'site', 'sites') : '', r.direct ? '' : `depth ${r.depth}`].filter(Boolean).join(' · ')),
    h('button', { type: 'button', class: 'nv-go nv-sp', 'aria-label': `Show the dependencies of ${r.name}`, onclick: () => c.open(r.name) }, 'Open')))) : h('p', { class: 'lab-empty' }, 'None.'))
view({
  id: 'deps', label: 'Dependencies', order: 10, needs: 'deps', path: 'deps', schema: 'code-deps/1', symbolTarget: false, targetLabel: 'Directory or file', defaultTarget: '.',
  placeholder: 'directory or file path; . for the whole workspace', empty: 'Nothing shown yet. Type a directory (. for all of it) and press Show.',
  tip: ['What a package or file depends on, and what depends on it, rolled up from import edges and symbol edges. Each row says which kinds of edge make the dependency and how many sites.', 'Cycles lists the dependency cycles under the target (a directory; . for all) on the kinds ticked.', 'External modules adds the modules outside the workspace that the units import.'],
  defaults: { level: 'package', dir: 'both', depth: 2, kinds: null, external: false, cycles: false }, keep: ['level', 'dir', 'depth'],
  params: o => ({ level: o.level, ...(o.kinds ? { kinds: o.kinds.join(',') } : {}), ...(o.cycles ? { cycles: '1' } : { dir: o.dir, depth: String(o.depth), external: o.external ? '1' : '0' }) }),
  fields: (o, c) => [c.sel('level', ['package', 'file'], 'Level'), c.sel('dir', ['both', 'in', 'out'], 'Direction', v => ({ both: 'Both ways', in: 'Depended on by', out: 'Depends on' }[v])), c.sel('depth', [1, 2, 3, 4, 5], 'Depth'),
    c.kinds(N().DEPS_KINDS || [], N().DEPS_KINDS || [], 'Edge kinds'), c.chk('external', 'External modules'), c.chk('cycles', 'Cycles')],
  render(body, j, c, say) {
    if (c.o.cycles) {
      const v = N().cyclesView(j)
      say(v.cycles.length ? `${plural(v.cycles.length, 'cycle', 'cycles')} among ${plural(v.units, 'unit', 'units')} (scope ${v.scope}).` : `No cycle among ${plural(v.units, 'unit', 'units')} (scope ${v.scope}).`)
      body.append(staleEl(v.stale), notesEl(v.notes), ...v.cycles.map(cy => h('details', { class: 'nv-cy' }, h('summary', {}, `${plural(cy.members.length, 'unit', 'units')}: ${cy.path.join(' → ')}`),
        h('ul', { class: 'nv-l' }, ...cy.edges.map(e => h('li', {}, h('span', { class: 'nv-n' }, `${e.from} → ${e.to}`), h('span', { class: 'nv-m' }, e.kinds))),
          h('li', {}, h('span', { class: 'nv-m' }, 'Members: ' + cy.members.join(', ')))))))
      return
    }
    const v = N().depsView(j)
    say(`${v.target.qualified_name}: ${plural(v.out.length, 'dependency', 'dependencies')} and ${plural(v.in.length, 'dependent', 'dependents')} (${v.level} level).`)
    body.append(staleEl(v.stale), notesEl(v.notes),
      c.o.dir !== 'in' ? depsSection('Depends on', v.out, c) : '', c.o.dir !== 'out' ? depsSection('Depended on by', v.in, c) : '',
      v.hasExternal ? h('details', { class: 'nv-ex' }, h('summary', {}, `External modules (${v.external.length})`), h('ul', { class: 'nv-l' }, ...v.external.map(x => h('li', {}, h('span', { class: 'nv-n' }, x.name), h('span', { class: 'nv-m' }, `${plural(x.count, 'import', 'imports')}${x.path ? ` · ${x.path}${x.line ? ':' + x.line : ''}` : ''}`))))) : '')
  },
})

// ---- Impact -------------------------------------------------------------------------------------------------------------
view({
  id: 'impact', label: 'Impact', order: 11, needs: 'impact', path: 'impact', schema: null, symbolTarget: true, targetLabel: 'Symbol',
  placeholder: 'symbol name or path:line', empty: 'No symbol yet. Type one above, or select a hit in Results and open it here.',
  tip: ['Everything that would be touched by changing the symbol: its callers, then their callers, down to the depth chosen.', 'When the indexer tags an edge, the tag shows how sure the link is (exact or not), how many callers the caller itself has (fan-in) and whether a test reaches it. The indexer lists the riskiest callers first.', 'Edge kinds adds the type relations and the files that import the symbol.'],
  defaults: { depth: 3, kinds: null }, keep: ['depth'],
  params: o => ({ depth: String(o.depth), ...(o.kinds ? { kinds: o.kinds.join(',') } : {}) }),
  fields: (o, c) => [c.sel('depth', [1, 2, 3, 4, 5], 'Depth'), c.kinds(N().IMPACT_KINDS || [], ['calls'], 'Edge kinds')],
  render(body, j, c, say) {
    const v = N().impactView(j)
    say(`${plural(v.rows.length, 'edge', 'edges')} reach ${clip(v.symbol.qualified_name || '', 60)} within ${plural(v.depth, 'level', 'levels')}.`)
    body.append(v.rows.length ? h('ul', { class: 'nv-l' }, ...v.rows.map(r => h('li', {}, h('span', { class: 'nv-b' }, `d${r.depth}`), h('span', { class: 'nv-n' }, `${r.from} → ${r.to}`), h('span', { class: 'nv-m' }, `${r.kind} · ${r.path}${r.line ? ':' + r.line : ''}`),
      r.risk ? h('span', { class: 'nv-b nv-sp ' + (r.tested === false ? 'risk-bad' : 'risk-ok'), 'data-fid': 'impact-risk', title: 'The indexer\'s risk tag for this edge' }, r.risk) : ''))) : h('p', { class: 'lab-empty' }, 'Nothing reaches this symbol.'))
  },
})
}
