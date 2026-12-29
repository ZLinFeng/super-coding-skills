import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { inspectPage } from './inspect.mjs'

const require = createRequire(import.meta.url)
const { chromium } = require(require.resolve('playwright', { paths: [import.meta.dirname, process.cwd(),
  join(homedir(), '.cache/codex-runtimes/codex-primary-runtime/dependencies/node')] }))

test('keeps page actions, repeated sections and static cards separate from mock controls', async t => {
  const browser = await chromium.launch()
  t.after(() => browser.close())
  const page = await browser.newPage()
  const noise = Array.from({ length: 600 }, (_, i) => '--junk-' + i + ': 1px').join(';')
  const sections = Array.from({ length: 6 }, (_, i) =>
    '<section><h2>Feature ' + i + '</h2><a href="/">Read</a><button>Open</button></section>').join('')
  await page.setContent(`<!doctype html>
    <style>
      :root { ${noise}; --color-brand-bg: #665432; --font-weight-bold: 590; --accent: #456;
        --token: 12345; --color-secret: red; --text: url("https://example.test/?secret=abc");
        --bogus: 'do-not-copy' }
      img { display: block }
      .card { display: block; width: 330px; height: 160px }
    </style>
    <header><nav><a href="/products">Products</a></nav></header>
    <main>
      <h1>Intro</h1><a href="/start" id="start">Start here</a>
      <div aria-hidden="true">${'<div>Decorative widget</div>'.repeat(40)}${'<button tabindex="-1">Simulated control</button>'.repeat(90)}</div>
      ${sections}
      <section>
        <a class="card" href="/explore"><img width="160" height="120" alt="Preview"></a>
        <div class="card"><svg class="overlayMask" width="330" height="160"></svg><p>DOM graphic</p></div>
        <article class="card"><button>Save</button></article>
        <a href="/story"><div class="card"><blockquote>A quote</blockquote></div></a>
      </section>
    </main>
    <footer><h3>Help</h3>${'<a href="/">Link</a>'.repeat(36)}
      <h3>More</h3><a href="/about">About</a></footer>`)
  const data = await page.evaluate(inspectPage)
  const { nodes, regions, variables, sampling } = data
  assert.equal(nodes.filter(n => n.tag === 'h2').length, 6)
  assert.equal(nodes.filter(n => n.tag === 'button' && n.text === 'Open').length, 6)
  assert.ok(nodes.some(n => n.selector === '#start' && n.category === 'link' && !n.embedded))
  const footer = nodes.find(n => n.text === 'About')
  assert.ok(regions.some(r => r.id === footer.region && r.kind === 'footer'))
  const mock = nodes.filter(n => n.text === 'Simulated control')
  assert.ok(mock.length >= 1 && mock.length <= 10 && mock.every(n => n.embedded))
  assert.ok(nodes.some(n => n.category === 'card-link' && n.mediaKind === 'image'))
  assert.ok(nodes.some(n => n.category === 'card-static' && n.mediaKind === 'dom'))
  assert.ok(nodes.some(n => n.category === 'card-interactive'))
  assert.ok(nodes.some(n => n.category === 'card-link' && n.containsQuote))
  assert.equal(sampling.embeddedControls, 90)
  assert.equal(sampling.sampled, nodes.length)
  assert.equal(regions.reduce((n, r) => n + r.sampled, 0), nodes.length)
  assert.equal(variables['--color-brand-bg'], '#665432')
  assert.equal(variables['--font-weight-bold'], '590')
  assert.equal(variables['--accent'], '#456')
  assert.ok(sampling.sampledVariables <= 512 && sampling.variableCount > 600)
  assert.doesNotMatch(JSON.stringify(variables), /secret|do-not-copy|12345|https:/)
  const picked = await page.evaluate(inspectPage, 'a,button')
  assert.ok(picked.nodes.some(n => n.inspected && n.text === 'About'))
  assert.ok(picked.nodes.filter(n => n.inspected).length <= 24)
  await assert.rejects(page.evaluate(inspectPage, '#missing'), /No visible/)
})

test('distinguishes local headings and card footers from site chrome by ancestry', async t => {
  const browser = await chromium.launch()
  t.after(() => browser.close())
  const page = await browser.newPage()
  await page.setContent(`<!doctype html>
    <header>
      <section><a id="site-action" href="/">Try</a></section>
      <aside><p id="announcement">Today</p></aside>
    </header>
    <main>
      <header><h1 id="title">Overview</h1></header>
      <section>
        <header><h2 id="section-title">Latest</h2></header>
        <article><footer><h3>About</h3><a href="/" id="author">Author</a></footer></article>
      </section>
      <nav><section><a href="/" id="pager">Next</a></section></nav>
      <div role="banner"><section><p id="banner">Site banner</p></section></div>
      <div aria-hidden="true"><nav><button id="mock">Preview</button></nav></div>
    </main>
    <section><header><h2 id="local">Start</h2></header></section>
    <footer><h3>Resources</h3><a id="resources" href="/">Guides</a></footer>`)
  const { nodes, regions } = await page.evaluate(inspectPage)
  function match(id, kind, scope) {
    const node = nodes.find(n => n.selector === '#' + id)
    const r = regions.find(r => r.id === node.region)
    assert.deepEqual([r.kind, r.scope], [kind, scope], id)
  }
  match('site-action', 'section', 'shell')
  match('announcement', 'aside', 'shell')
  match('title', 'header', 'content')
  match('section-title', 'header', 'content')
  match('author', 'footer', 'content')
  match('pager', 'section', 'shell')
  match('banner', 'section', 'shell')
  match('mock', 'demo', 'demo')
  match('local', 'header', 'content')
  match('resources', 'footer', 'shell')
})

test('tracks text ownership and retains typography differences within a region', async t => {
  const browser = await chromium.launch()
  t.after(() => browser.close())
  const page = await browser.newPage()
  await page.setContent(`<!doctype html>
    <style>p { font: 16px/20px sans-serif }</style>
    <main>
      <h1 id="wrapper"> <span id="glyphs" style="font-size:44px">Intro</span> </h1>
      <a id="link" href="/">Read <strong>more</strong></a>
      <button id="icon" aria-label="menu"><svg width="8" height="8"></svg></button>
      <section contenteditable="true"><p id="editable">private-text</p></section>
      <p>First</p><p>Second</p><p>Third</p>
      <p style="line-height:26px">Tall</p>
      <p style="letter-spacing:-.4px">Tight</p>
      <p style="font-family:serif">Alternate</p>
      <p style="font-style:italic">Italic</p>
    </main>`)
  const { nodes } = await page.evaluate(inspectPage)
  const byId = id => nodes.find(n => n.selector === '#' + id)
  assert.equal(byId('wrapper').text, 'Intro')
  assert.equal(byId('wrapper').textSource, 'descendant')
  assert.equal(byId('glyphs').textSource, 'direct')
  assert.equal(byId('glyphs').css.fontSize, '44px')
  assert.equal(byId('link').text, 'Read more')
  assert.equal(byId('link').textSource, 'direct')
  assert.ok(!('textSource' in byId('icon')))
  assert.ok(!('textSource' in byId('editable')))
  assert.doesNotMatch(JSON.stringify(nodes), /private-text/)
  const paragraphs = nodes.filter(n => n.tag === 'p' && n.text)
  assert.deepEqual(paragraphs.map(n => n.text), ['First', 'Second', 'Tall', 'Tight', 'Alternate', 'Italic'])
})
