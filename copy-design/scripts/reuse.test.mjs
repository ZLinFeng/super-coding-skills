import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { comparePages } from './patterns.mjs'
import { reviewReuse, surfaceFor } from './reuse.mjs'

const css = { fontFamily: 'Inter', fontSize: '16px', fontWeight: '500', lineHeight: '24px',
  letterSpacing: 'normal', color: 'rgb(255, 255, 255)', backgroundColor: 'rgb(20, 60, 90)',
  padding: '10px 16px', borderRadius: '8px' }
const rect = { x: 20, y: 40, width: 100, height: 44 }
const button = (text, style = {}) => ({ tag: 'button', category: 'control', region: 'body',
  selector: '#private-selector', text, textSource: 'direct', rect, css: { ...css, ...style } })
const heading = (text, style) => ({ ...button(text, style), tag: 'h1', category: 'heading' })
function page(name, nodes, { meta, viewport, language = 'en', readiness } = {}) {
  return { file: name + '.json', data: {
    meta: { url: 'https://example.test/' + name, status: 200, mobile: false, colorScheme: 'light', ...meta },
    viewport: { width: 1200, height: 800, dpr: 1, ...viewport }, page: { language }, readiness, nodes,
    regions: [
      { id: 'body', kind: 'header', scope: 'content' },
      { id: 'site', kind: 'section', scope: 'shell' },
      { id: 'preview', kind: 'section', scope: 'demo' }
    ]
  } }
}
const compare = (...samples) => comparePages(samples, { reuse: true, designSignals: true })

test('bar heights stay separate from inner navigation and page-specific headings', () => {
  const box = (tag,height,region='site') => ({...button(''),tag,region,category:'structure',rect:{...rect,height}})
  const bars = [box('header',68),box('nav',56)]
  const {frames} = compare(page('a',[...bars,box('main',1500,'body')]),
    page('b',[...bars,box('main',2900,'body'),box('header',68,'body')])).reuse
  assert.deepEqual(frames.map(f=>[f.tag,f.surface,f.height,f.examples.length]),[
    ['header','shell',68,2],['nav','shell',56,2],['main','content',undefined,2],['header','content',68,1]
  ])
})

test('only comparable successful routes contribute to evidence and its page indices', () => {
  const rejected = [
    ['state', { meta: { action: { hover: '#cta' }, colorScheme: 'dark' } }],
    ['http', { meta: { status: 404 } }],
    ['styles', { readiness: { missingStyles: 1 } }],
    ['fonts', { readiness: { fonts: 'loading' } }],
    ['fonts', { readiness: { fonts: 'loaded', fontErrors: 1, ready: false } }],
    ['duplicate', { meta: { url: 'https://example.test/a?private-query#hash' } }],
    ...[{ meta: { url: 'https://elsewhere.test/a' } }, { meta: { mobile: true } },
      { meta: { colorScheme: 'dark' } }, { language: 'fr' }, { viewport: { dpr: 2 } },
      { viewport: { width: 360 } }, { viewport: { height: 640 } }].map(opts => ['environment', opts])
  ]
  const bad = rejected.map(([, opts], i) => page('bad-' + i, [button('Ignored', { fontSize: '99px' })], opts))
  const report = compare(bad[0], page('a', [button('Send')]), ...bad.slice(1), page('b', [button('Buy')]))
  assert.deepEqual(report.reuse.skipped, rejected.map(([reason], i) => ({ file: bad[i].file, reason })))
  assert.deepEqual(report.pages.map(p => p.file), ['a.json', 'b.json'])
  assert.deepEqual(report.reuse.typography.map(t => t.style.fontSize), ['16px'])
  assert.deepEqual(report.reuse.typography[0].contexts[0].examples.map(e => e.page), [0, 1])
  assert.equal(report.actionFamilies[0].occurrences, 2)
  assert.doesNotMatch(JSON.stringify(report), /private-query|99px/)
})

test('common chrome and embedded previews do not establish content reuse', () => {
  const shell = text => ({ ...button(text), region: 'site' })
  const demo = { ...button('Preview', { color: 'rgb(1, 2, 3)' }), region: 'preview' }
  const report = compare(page('a', [shell('Help'), demo, button('Buy')]),
    page('b', [shell('Support'), demo, { ...demo, region: 'body', embedded: true }]))
  assert.deepEqual(report.reuse.typography.map(t => t.support), ['local'])
  const [family] = report.actionFamilies
  assert.deepEqual([family.pageCount, family.contentPageCount, family.occurrences], [2, 1, 3])
  assert.ok(report.shared.every(g => g.surface === 'shell'))
  assert.ok(report.local.some(g => g.surface === 'content'))
  assert.doesNotMatch(JSON.stringify(report), /rgb\(1, 2, 3\)/)
  assert.equal(surfaceFor({ kind: 'header', selector: 'main > article > header' }), 'content')
  assert.equal(surfaceFor({ kind: 'section', selector: 'header > section' }), 'shell')
  assert.equal(surfaceFor({ kind: 'footer', selector: '#legacy' }), 'footer')
})

test('reordered repeated copy and values shared across unrelated roles are not independent rules', () => {
  const big = { fontSize: '32px', lineHeight: '40px' }
  const report = compare(page('a', [button('Agree'), button('Read   more'), heading('Intro', big)]),
    page('b', [button('Read more'), button('Agree'), button('Agree'), button('Start', big)]))
  const [block, shared] = report.reuse.typography
  assert.equal(block.support, 'repeatedBlock')
  assert.equal(shared.support, 'sharedValue')
  assert.deepEqual(shared.contexts.map(c => [c.role, c.support]), [['h1', 'local'], ['action', 'local']])
  assert.equal(reviewReuse(report, {}).expected, 0)
})

test('cross-page examples point to the changed label even when the first label and color repeat', () => {
  const common = button('private-label-1')
  const report = compare(page('a', [common]), page('b', [common, button('private-label-2')]))
  const [style] = report.reuse.typography
  assert.equal(style.support, 'crossPage')
  assert.ok(style.contexts[0].examples.some(e => e.page === 1 && e.node === 1))
  assert.doesNotMatch(JSON.stringify(report), /private-label|private-selector/)
})

test('painted links and buttons share a family while retaining typeface and tracking variants', () => {
  const link = { ...button('Read', { fontFamily: 'Georgia' }), tag: 'a', category: 'link' }
  const report = compare(page('a', [button('Go'), link]), page('b', [button('Join', { letterSpacing: '-0.5px' })]))
  const { typography, families: [family] } = report.reuse
  assert.equal(family.role, 'action')
  assert.equal(family.fixed.fontWeight, '500')
  assert.deepEqual(family.changes, ['fontFamily', 'letterSpacing'])
  assert.deepEqual(family.variants, typography.map(t => t.id))
  const variants = [['Inter', 'normal'], ['Georgia', 'normal'], ['Inter', '-0.5px']]
  assert.deepEqual(typography.map(t => [t.style.fontFamily, t.style.letterSpacing]), variants)
  assert.deepEqual(report.actionFamilies[0].variants.map(v => [v.fontFamily, v.letterSpacing]), variants)
})

test('off-screen or invisible controls cannot supply paint, actions or typography', () => {
  const hidden = [{ rect: { ...rect, x: 1200 } }, { rect: { ...rect, x: -100 } },
    { rect: { ...rect, width: 0 } }, { css: { ...css, opacity: '0' } },
    { css: { ...css, display: 'none' } }, { css: { ...css, visibility: 'hidden' } }]
    .map(overrides => ({ ...button('Hidden'), ...overrides }))
  // Full-page samples still include partially visible and below-the-fold content.
  const shown = { ...button('Shown'), rect: { ...rect, x: -20, y: 1800 } }
  const report = compare(page('a', [shown]), page('b', hidden))
  assert.deepEqual(report.reuse.typography.map(t => t.support), ['local'])
  assert.deepEqual(report.actionFamilies, [])
  assert.deepEqual(report.shared, [])
  assert.ok(report.colorUsage.colors.every(c => c.uses.every(u => u.examples.every(e => e.page === 0))))
})

test('a descendant-only label preserves wrapper geometry and background without claiming its text style', () => {
  const wrapper = text => ({ ...button(text), textSource: 'descendant' })
  const report = compare(page('a', [wrapper('Play')]), page('b', [wrapper('Pause')]))
  assert.deepEqual(report.reuse.typography, [])
  assert.deepEqual(report.reuse.review.map(r => r.reason), ['descendant', 'descendant'])
  assert.deepEqual(report.actionFamilies, [])
  assert.deepEqual(report.shared.map(g => g.property).sort(), ['backgroundColor', 'borderRadius', 'padding'])
  assert.deepEqual(report.colorUsage.colors.map(c => c.value), [css.backgroundColor])
})

test('incomplete measurements and multiline containers are review items', () => {
  const report = compare(page('a', [heading('Intro', { lineHeight: 'normal' }),
    heading('More', { fontFamily: 'Cut off…' }), { ...button('Title\nDetails'), rect: { ...rect, height: 96 } }]))
  assert.deepEqual(report.reuse.typography, [])
  assert.deepEqual(report.reuse.review.map(r => [r.node, r.reason]), [[0, 'incomplete'], [1, 'incomplete'], [2, 'container']])
})

test('only complete token combinations count, including grouped paths and numeric line-height ratios', () => {
  const title = { fontSize: '32px', fontWeight: '700', lineHeight: '40px' }
  const report = compare(page('a', [button('Send'), heading('Intro', title)]),
    page('b', [button('Join'), heading('News', title)]))
  const [action, h1] = report.reuse.typography
  const tokens = { typography: {
    ui: { action: { fontSize: '16px', fontWeight: 500, lineHeight: 1.5 } },
    large: { ...title, fontWeight: 500 }, bold: { ...title, lineHeight: '48px' },
    fluid: { ...title, fontSize: '2rem' }, auto: { ...title, lineHeight: 'normal' }
  } }
  const review = reviewReuse(report, tokens)
  assert.equal(review.expected, 2)
  assert.deepEqual(review.ambiguousMetrics, [])
  assert.deepEqual(review.matched.map(m => m.paths), [['typography.ui.action']])
  assert.deepEqual(review.missing, [{ id: h1.id, metrics: '32/700/40.00', roles: ['h1'] }])
  assert.deepEqual(review.unboundActions, [action.id])
  assert.deepEqual(review.unmeasured, ['typography.fluid', 'typography.auto'])
  const bound = reviewReuse(report, { ...tokens, components: { submit: { typography: '{typography.ui.action}' } } })
  assert.deepEqual(bound.matched[0].bindings, ['submit'])
  assert.deepEqual(bound.unboundActions, [])
  assert.throws(() => reviewReuse({}, {}), /reuse\.typography/)
})

test('identical metrics cannot silently cover two independently recurring typefaces', () => {
  const nodes = text => [button(text), heading(text, { fontFamily: 'Georgia' })]
  const report = compare(page('a', nodes('Intro')), page('b', nodes('News')))
  const token = { fontFamily: 'Georgia', fontSize: '16px', fontWeight: 500, lineHeight: '24px' }
  const review = reviewReuse(report, { typography: { title: token }, components: { hero: { typography: '{typography.title}' } } })
  assert.deepEqual(review.ambiguousMetrics, [{ metrics: '16/500/24.00',
    ids: report.reuse.typography.map(t => t.id), paths: ['typography.title'] }])
  const one = compare(page('a', [button('Save')]), page('b', [button('Buy')]))
  const many = reviewReuse(one, { typography: { title: token, action: { ...token, fontFamily: 'Inter' } } })
  assert.deepEqual(many.ambiguousMetrics, [{ metrics: '16/500/24.00',
    ids: [one.reuse.typography[0].id], paths: ['typography.title', 'typography.action'] }])
})

test('the offline CLI accepts explicit capture files and rejects missing, malformed or unusable input', t => {
  const cwd = mkdtempSync(join(tmpdir(), 'copy-design compare '))
  t.after(() => rmSync(cwd, { recursive: true, force: true }))
  const cli = fileURLToPath(new URL('compare.mjs', import.meta.url))
  const run = (...args) => spawnSync(process.execPath, [cli, ...args], { cwd, encoding: 'utf8' })
  const a = page('a', [button('Join')]), b = page('b', [button('Subscribe')])
  for (const sample of [a, b, page('bad', [], { meta: { status: 500 } })])
    writeFileSync(join(cwd, sample.file), JSON.stringify(sample.data))
  writeFileSync(join(cwd, 'invalid.json'), '{}')
  const result = run(a.file, b.file)
  assert.equal(result.status, 0, result.stderr)
  assert.deepEqual(JSON.parse(result.stdout), JSON.parse(JSON.stringify(compare(a, b))))
  for (const [args, message] of [[[], /Usage/], [[a.file, 'invalid.json'], /Expected capture JSON/],
    [['bad.json'], /No comparable captures/]]) {
    const error = run(...args)
    assert.equal(error.status, 1)
    assert.equal(error.stdout, '')
    assert.match(error.stderr, message)
  }
})

test('screen-reader-only headings do not contribute visible type, but a one-pixel divider remains', () => {
  const cropped = text => ({...heading(text,{position:'absolute',overflow:'hidden',clipPath:'inset(50%)'}),
    rect:{...rect,width:1,height:1}})
  const rule = {...button(''),tag:'div',category:'structure',rect:{...rect,height:1}}
  const result=compare(page('a',[cropped('First'),rule]),page('b',[cropped('Second'),rule]))
  assert.deepEqual(result.reuse.typography,[])
  assert.ok(result.shared.some(g=>g.kind==='structure' && g.property==='backgroundColor'))
  assert.ok(!result.shared.some(g=>g.kind==='h1'))
})
