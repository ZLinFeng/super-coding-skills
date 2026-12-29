import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { inspectPage } from './inspect.mjs'
import { probeResponsive } from './responsive.mjs'

function chromium() {
  const runtime = join(homedir(), '.cache/codex-runtimes/codex-primary-runtime/dependencies/node/package.json')
  for (const base of [import.meta.url, join(process.cwd(), 'package.json'), runtime]) {
    for (const name of ['playwright', '@playwright/test']) {
      try { return createRequire(base)(name).chromium } catch {}
    }
  }
  throw new Error('Playwright required for the browser fixture.')
}

test('reports adjacent measured changes, preserves unverified queries and ignores fluid sizing', async t => {
  const out = await mkdtemp(join(tmpdir(), 'copy-responsive-'))
  t.after(() => rm(out, { recursive: true, force: true }))
  const browser = await chromium().launch()
  t.after(() => browser.close())
  const viewport = { width: 1333, height: 731 }
  const page = await browser.newPage({ viewport })
  await page.setContent(`<!doctype html><style>
    html { font-size: 20px }
    body { margin: 0 }
    h1 { font-size: 4vw; }
    main a { display: block; width: 90px; height: 30px; margin-left: auto }
    main a.small { display: none }
    @media (width <= 700px) { main a.wide {display:none} main a.small {display:block} }
    h2 { font-size: 36px }
    .grid, footer { display: grid; grid-template-columns: repeat(3, 1fr) }
    .grid div { height: 100px }
    @media (max-width: 1000.7px) { nav a { display: none } .grid { grid-template-columns: repeat(2, 1fr) } }
    @media (width <= 43.75em) { h2 { font-size: 23px } footer { grid-template-columns: 1fr } }
    @media (min-width: 701px) { main { padding-left: 30px } main a { height: 44px } }
    @media (800px < width < 850px) { main a {font-size: 10px} }
    @media (max-width: 759.99px) { h2 { padding-left: 14px } }
    @media (max-width: 901px) { h1 { color: teal } }
    @media (min-width: 4000px) { h1 { font-size: 50px } }
    @container (width < 350px) { h2 { display: none } }
    </style><header><nav><a href="/?secret">Home</a><button>Menu</button></nav></header>
    <main><h1>Example title with flow</h1><a class="wide" href="/">Open</a><a class="small" href="/">Open</a>
    <section><h2>Cards</h2><div class="grid"><div></div><div></div><div></div></div></section>
    <a href="/" style="height:44px">Open</a></main>
    <footer><div>one</div><div>two</div><div>three</div></footer>
    <script>onresize = () => document.querySelector('nav button').hidden = innerWidth > 1171; onresize()</script>`)
  const data = await page.evaluate(inspectPage)
  const report = await probeResponsive(page, data, out)
  assert.deepEqual(page.viewportSize(), viewport)
  const byLower = new Map(report.breakpoints.map(pair => [pair.lower, pair]))
  const fractional = await page.evaluate(() => matchMedia('(max-width:759.99px)').matches) // Original viewport restored.
  assert.equal(fractional, false)
  const edge = report.samples.find(s => s.width === 760).matched.some(q => q.includes('759.99')) ? 760 : 759
  assert.deepEqual([...byLower.keys()], [700, edge, 800, 849, 1000, 1171])
  assert.ok(byLower.get(edge).conditions.some(q => q.includes('759.99')))
  assert.equal(byLower.get(700).conditions.length, 3)
  assert.equal(byLower.get(1171).conditions.length, 0)
  assert.equal(report.containers.length, 1)
  assert.equal(report.owners['grid-1'], 'h2-1')
  assert.equal(report.owners['action-repeat-1'], 'h2-1')
  assert.equal(report.samples.find(s => s.width === 700).items['action-repeat-1'].height, 44)
  assert.equal(report.samples.find(s => s.width === 700).items['action-1'].height, 30)
  assert.ok(report.untested.some(q => q.condition?.includes('4000px')))
  assert.ok(report.candidates.some(q => q.lower === 901 && q.changeCount === 0))
  assert.ok(byLower.get(1000).changes.some(c => c.property === 'columns' && c.lower === 2 && c.upper === 3))
  assert.ok(byLower.get(1000).changes.some(c => c.target === 'navigation' && c.property === 'links'))
  assert.ok(byLower.get(700).changes.some(c => c.target === 'footer' && c.property === 'columns'))
  assert.ok(byLower.get(700).changes.some(c => c.target === 'h2-1' && c.lower === 23 && c.upper === 36))
  assert.ok(byLower.get(700).changes.some(c => c.target === 'main' && c.property === 'paddingLeft'))
  assert.ok(byLower.get(700).changes.some(c => c.target === 'action-1' && c.property === 'height' && c.upper === 44))
  assert.doesNotMatch(JSON.stringify(report), /secret/)
  for (const p of report.breakpoints) {
    assert.equal(p.upper, p.lower + 1)
    assert.equal(p.screenshots.length, 2)
    for (const [i, file] of p.screenshots.entries()) {
      const png = await readFile(join(out, file))
      assert.equal(png.readUInt32BE(16), p.lower + i)
      assert.equal(png.readUInt32BE(20), viewport.height)
    }
  }
})

test('captures equal-count track rebalancing and section spacing without fluid rail jitter', async t => {
  const out = await mkdtemp(join(tmpdir(), 'copy-geometry-'))
  t.after(() => rm(out, { recursive: true, force: true }))
  const browser = await chromium().launch()
  t.after(() => browser.close())
  const page = await browser.newPage()
  await page.setContent(`<!doctype html><style>
    body { margin: 0 }
    .grid, .fluid { display:grid; grid-template-columns: 1fr 1fr; gap: normal }
    .fluid { grid-template-columns: 192px 1fr }
    .grid > div, .fluid > div { height: 60px }
    section { padding-bottom:12px; margin-block:12px }
    @media (min-width:701px) {
      .grid { grid-template-columns: [left] 2fr [right] 1fr; gap:12px 24px }
      section { padding-bottom:48px; margin-block:60px 108px }
    }
    @media (min-width:821px) { h2 {color:teal} }
    </style>
    <main><h1>Heading</h1>
      <section><h2>Section</h2><div class="grid"><div></div><div></div></div>
      <div class="fluid"><div></div><div></div></div></section>
    </main>`)
  const report = await probeResponsive(page, await page.evaluate(inspectPage), out)
  assert.deepEqual(report.breakpoints.map(p => p.lower), [700])
  const changes = report.breakpoints[0].changes
  assert.ok(!changes.some(c => c.target === 'grid-2' || c.property === 'columns'))
  const share = changes.find(c => c.target === 'grid-1' && c.property === 'columnShares')
  assert.deepEqual(share.lower, [50,50])
  assert.deepEqual(share.upper, [66.67,33.33])
  for (const [target, property, upper] of [['grid-1','rowGap',12],['grid-1','columnGap',24],
    ['section-1','paddingBottom',48],['section-1','marginTop',60],['section-1','marginBottom',108]])
    assert.ok(changes.some(c => c.target === target && c.property === property && c.upper === upper))
})

test('separates repeated same-destination actions with no H2 or a preceding H2', async t => {
  const out = await mkdtemp(join(tmpdir(), 'copy-cta-'))
  t.after(() => rm(out, { recursive: true, force: true }))
  const browser = await chromium().launch()
  t.after(() => browser.close())
  const page = await browser.newPage()
  for (const intro of ['', '<h2>First section</h2>']) {
    await page.setContent(`<!doctype html><base href="https://example.test/">
      <style>a { display:block; height:32px } section + section a { height:40px }</style>
      <main><h1>Start</h1><section>${intro}<a href="./go">Join</a></section>
      <section><a href="https://example.test/go">Join</a></section>
      <section><a href="/different?secret=123" style="height:52px">Join</a></section></main>`)
    const report = await probeResponsive(page, await page.evaluate(inspectPage), out)
    for (const {items} of report.samples) {
      assert.equal(items['action-1'].height,32)
      assert.equal(items['action-repeat-1'].height,40)
      assert.equal(items['action-3'].height,52)
      assert.ok(!items['action-repeat-3'])
    }
    assert.doesNotMatch(JSON.stringify(report), /secret|example\.test|Join/)
  }
})
