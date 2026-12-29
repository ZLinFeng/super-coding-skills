import test from 'node:test'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { inspectPage } from './inspect.mjs'
import { measureComposition } from './composition.mjs'

const require = createRequire(import.meta.url)
const { chromium } = require(require.resolve('playwright', { paths: [import.meta.dirname, process.cwd(),
  join(homedir(), '.cache/codex-runtimes/codex-primary-runtime/dependencies/node')] }))

async function run(t, html) {
  const browser = await chromium.launch()
  t.after(() => browser.close())
  const page = await browser.newPage({ offline: true, viewport: { width: 800, height: 600 } })
  await page.setContent('<!doctype html><style>*{margin:0;box-sizing:border-box}</style>' + html)
  await page.evaluate(() => window.scrollTo(0, 40))
  const data = await page.evaluate(inspectPage)
  return page.evaluate(measureComposition, data.nodes)
}

test('measures document anchors, adjacent gaps, natural lines and explicit breaks', async t => {
  const r = await run(t, `<style>
    h1,h2 { font:20px/30px monospace } h2 {width:6ch}
    button {height:32px} section:last-child button {height:40px} footer{height:800px}
    </style><header style="height:80px">Menu</header><main>
    <h1>One <span>word</span><br>Next</h1>
    <section><button>Go</button><button>More</button></section>
    <section style="margin-top:50px"><h2>First final</h2><button>Go</button></section>
    </main><footer>Footer</footer>`)
  const [h1, h2] = r.anchors.filter(a => /^h/.test(a.kind) && a.kind !== 'header')
  assert.equal(h1.rect.y, 80)
  assert.deepEqual(h1.lines.map(l => [l.text, l.breakBefore]), [['One word', 'start'], ['Next', 'br']])
  assert.ok(Math.abs(h1.lines[0].width - 2 * h1.lines[1].width) < 0.15)
  assert.deepEqual(h2.lines.map(l => [l.text, l.breakBefore]), [['First', 'start'], ['final', 'layout']])
  assert.deepEqual(r.anchors.filter(a => a.kind === 'action').map(a => [a.label, a.rect.height]),
    [['Go', 32], ['More', 32], ['Go', 40]])
  assert.equal(r.spans.find(s => s.to === 'h2-1').edgeGap, 50)
  assert.equal(r.spans.at(-1).edgeGap, 0)
  assert.equal(r.spans.at(-1).from, 'footer-1')
})

test('distinguishes overlaid and stacked layers, clipping, and embedded controls', async t => {
  const r = await run(t, `<style>
    .card {position:relative;overflow:hidden;width:280px;height:180px;display:block}
    .card img{display:block;width:300px;height:120px} p{height:30px;width:200px}
    #floating p {position:absolute;left:10px;top:100px}
    svg{position:absolute;right:10px;bottom:10px}
    </style><main>
    <a href="/" id="floating" class="card"><img alt=""><p>Read</p><svg width="24" height="24"></svg></a>
    <div class="card"><img alt=""><p>Caption</p></div>
    <div aria-hidden="true" style="width:400px;height:250px"><button>Internal</button>
      <div style="width:250px;height:120px;background:black"></div></div>
    </main>`)
  const [overlay, below] = r.cards
  assert.equal(overlay.relation, 'overlap')
  assert.equal(overlay.captionTopMinusMediaBottom, -20)
  assert.deepEqual(overlay.intersection, { width: 200, height: 20 })
  assert.equal(overlay.media.rect.width, 300)
  assert.equal(overlay.media.clippedRect.width, 280)
  assert.equal(overlay.arrow.rect.x, 246)
  assert.equal(below.relation, 'separate')
  assert.equal(below.caption.rect.y, 120)
  assert.equal(r.anchors.filter(a => a.kind === 'action').length, 0)
  assert.equal(r.demos.length, 1)
  assert.ok(r.demos[0].parts.some(p => p.rect.width === 250 && p.rect.height === 120))
})

test('bounds long content and omits editable text, invisible nodes and field values', async t => {
  const r = await run(t, `<main><h1>Intro<span style="display:none">HIDDEN</span><em contenteditable>SECRET</em></h1>
    <h2>person@example.org</h2>
    <h2>${'abc '.repeat(200)}</h2>
    <input value="PASSWORD"><textarea>SECRET</textarea>
    <button data-private>PRIVATE</button></main>`)
  assert.doesNotMatch(JSON.stringify(r), /SECRET|PRIVATE|HIDDEN|PASSWORD|example\.org/)
  assert.ok(r.limitations.includes('heading-text-limit'))
})

test('compares caption band and icon wrapper rather than only inner text and glyphs', async t => {
  const r = await run(t, `<style>
    .card {position:relative;display:block;width:320px;height:360px}
    img {display:block;width:320px;height:359px}
    .band {position:absolute;bottom:0;width:100%;display:flex;justify-content:space-between;padding:24px;height:104px}
    p {width:180px;height:48px} span{display:grid;place-items:center;width:40px;height:40px}
    </style><main><a href="/" class="card"><img alt=""><div class="band">
    <p>Sample caption</p><span><svg width="17" height="17"></svg></span></div></a></main>`)
  const c = r.cards[0]
  assert.equal(c.intersection.height,103)
  assert.equal(c.caption.rect.height,104)
  assert.equal(c.textBlock.rect.height,48)
  assert.equal(c.arrow.rect.width,40)
  assert.equal(c.glyph.rect.width,17)
})

test('automatic hyphenation keeps the next line separate in heading geometry',async t=>{
  const report=await run(t,'<h1 lang=en style="font:13px/19.5px -apple-system,system-ui;hyphens:auto;width:110.31px">Community coordination &amp; documentation</h1>')
  const h=report.anchors.find(a=>a.kind==='h1')
  assert.equal(h.lines.length,Math.round(h.rect.height/19.5))
})
