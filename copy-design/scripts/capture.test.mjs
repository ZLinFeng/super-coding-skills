import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'

const cli = fileURLToPath(new URL('capture.mjs', import.meta.url))
const run = (...args) => promisify(execFile)(process.execPath, [cli, ...args])
const html = `<!doctype html><meta name="viewport" content="width=device-width">
<style>
:root { --accent: #2244aa }
body { margin: 0; min-height: 1600px }
header { position: sticky; top: 0; background: white }
main { display: grid; grid-template-columns: 1fr 1fr; gap: 20px }
h1 { font-size: clamp(20px, 4vw, 40px) }
button { color: var(--accent); transition: color 80ms }
button:hover { color: tomato }
button:focus-visible { outline: 3px solid green }
@media (max-width: 700px) { main { grid-template-columns: 1fr } }
@media (prefers-color-scheme: dark) { body { background: #222 } }
</style>
<header><button id="cta">Browse</button></header>
<main><h1>Example<br>Title</h1><img width="64" height="64" src="/logo.svg?private=secret"></main>
<input type="password" value="do-not-copy">`

test('rejects unsupported URLs and ambiguous actions before launching a browser', async () => {
  await assert.rejects(run('file:///tmp/x'), /HTTP/)
  await assert.rejects(run('https://example.org', '--tabs', '1', '--hover', 'button'), /--tabs/)
  for (const option of [['--replica'], ['--visual', 'main'], ['--wrap', 'h1']]) {
    await assert.rejects(run('https://example.org', '--hover', 'button', ...option), /--replica/)
  }
})

async function fixture(t) {
  const tmp = await mkdtemp(join(tmpdir(), 'copy-design-test-'))
  t.after(() => rm(tmp, { recursive: true, force: true }))
  const server = createServer((req, res) => {
    if (req.url.startsWith('/logo.svg')) {
      res.setHeader('Content-Type', 'image/svg+xml')
      res.end('<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64"/>')
    } else if (req.url.startsWith('/error')) res.writeHead(403).end('Access denied')
    else res.writeHead(200, { 'Content-Type': 'text/html' }).end(html)
  })
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  t.after(() => server.close())
  const url = `http://127.0.0.1:${server.address().port}/`
  const out = name => join(tmp, name)
  const read = async (dir, size) => JSON.parse(await readFile(join(out(dir), size + '.json'), 'utf8'))
  return { url, out, read }
}

const node = (data, tag) => data.nodes.find(n => n.tag === tag)
const core = ['701x600.png', '701x600-full.png', '701x600.json', 'patterns.json']

test('default capture keeps design evidence and omits replica files and measurements', async t => {
  const { url, out, read } = await fixture(t)
  await run(url, '--out', out('default'), '--sizes', '701x600')
  const sample = await read('default', '701x600')
  const scan = await read('default', 'responsive')
  const breakpoints = new Set(scan.breakpoints.flatMap(p => p.screenshots))
  assert.ok(scan.breakpoints.some(p => p.lower === 700 && p.upper === 701))
  assert.deepEqual((await readdir(out('default'))).sort(), [...core, 'responsive.json', ...breakpoints].sort())
  assert.ok(Array.isArray(sample.density.groups))
  assert.ok(Array.isArray(sample.density.ellipsisRisks))
  const patterns = await read('default', 'patterns')
  const blue = patterns.colorUsage.colors.find(c => c.value === 'rgb(34, 68, 170)')
  assert.ok(blue.uses.some(u => u.property === 'color' &&
    u.examples.some(e => e.page === 0 && sample.nodes[e.node].tag === 'button')))
  assert.equal(sample.meta.responsive, 'responsive.json')
  assert.equal(sample.meta.changeTable, undefined)
  assert.equal(sample.meta.visual, undefined)
  assert.equal(sample.variables['--accent'], '#2244aa')
  assert.equal(node(sample, 'button').css.color, 'rgb(34, 68, 170)')
  assert.ok(node(sample, 'h1').renderedFonts.some(font => font.familyName && font.glyphCount > 0))
  assert.ok(sample.afterScroll.headings.length)
  assert.ok(sample.afterScroll.assets.length)
  assert.equal(sample.afterScroll.composition, undefined)
  assert.equal(sample.afterScroll.inventory, undefined)
})

test('--wrap adds only text wrap evidence', async t => {
  const { url, out, read } = await fixture(t)
  await run(url, '--out', out('wrap'), '--sizes', '701x600', '--no-responsive',
    '--wrap', 'main h1', '--wrap-widths', '700,701')
  assert.deepEqual((await readdir(out('wrap'))).sort(), [...core, 'wrap.md', 'wrap.json'].sort())
  assert.equal((await read('wrap', 'wrap')).samples[0].items['text-1-1'].lineCount, 2)
  assert.equal((await read('wrap', '701x600')).afterScroll.composition, undefined)
})

test('--visual adds layers and a media inventory only for the primary page', async t => {
  const { url, out, read } = await fixture(t)
  await run(url, '--out', out('visual'), '--sizes', '701x600', '--no-responsive', '--visual', 'main', '--page', '/extra')
  assert.deepEqual((await readdir(out('visual'))).sort(),
    [...core, '701x600-visual.md', '701x600-visual.json', 'assets.json', 'assets.md', 'page-2'].sort())
  assert.deepEqual((await readdir(out('visual/page-2'))).sort(), core.filter(f => f !== 'patterns.json').sort())
  assert.equal((await read('visual', '701x600-visual')).targets[0].selector, 'main')
  assert.ok((await read('visual', 'assets')).items.some(i => i.kind === 'img'))
  assert.equal((await read('visual', '701x600')).afterScroll.composition, undefined)
})

test('--replica preserves detailed composition, layer and media evidence across a breakpoint', async t => {
  const { url, out, read } = await fixture(t)
  await run(url + '?private=secret', '--out', out('base'), '--sizes', '701x600,700x600', '--inspect', 'main,h1', '--replica')
  const wide = await read('base', '701x600'), narrow = await read('base', '700x600')
  const report = await read('base', 'responsive')
  const manifest=await read('base','assets')
  assert.deepEqual(manifest.items.find(i=>i.kind==='img').uses.map(u=>u.width),[701,700])
  assert.ok(manifest.items.some(i=>i.kind==='font'))
  assert.doesNotMatch(JSON.stringify(manifest),/secret/)
  assert.equal((await read('base', '700x600-visual')).viewport.width, 700)
  assert.ok(report.breakpoints.some(p => p.lower === 700 && p.upper === 701))
  assert.match(await readFile(join(out('base'), 'responsive.md'), 'utf8'), /700 → 701 \| main \| 列数 \| 1 → 2/)
  const headline = wide.afterScroll.composition.anchors.find(a => a.kind === 'h1')
  assert.deepEqual(headline.lines.map(l => l.text), ['Example', 'Title'])
  assert.equal(wide.fullPage.saved, true)
  assert.equal(wide.fullPage.coverage.complete, true)
  assert.equal(wide.fullPage.images[0].decoded, true)
  assert.equal(wide.variables['--accent'], '#2244aa')
  assert.equal(wide.viewport.dpr, 1)
  assert.equal(wide.meta.url, url)
  assert.doesNotMatch(JSON.stringify(wide), /secret|do-not-copy/)
  assert.equal(node(wide, 'h1').text, 'Example\nTitle')
  assert.equal(node(wide, 'h1').hasLineBreak, true)
  assert.ok(node(wide, 'h1').renderedFonts.some(font => font.familyName && font.glyphCount > 0))
  assert.ok(node(wide, 'h1').layoutRules.some(r => r.declarations['font-size']?.includes('4vw')))
  assert.ok(node(narrow, 'main').layoutRules.some(r =>
    r.declarations['grid-template-columns'] === '1fr' && r.conditions.some(c => c.includes('700px'))))
  assert.equal(node(wide, 'h1').rect.width, 340.5)
  assert.equal(node(narrow, 'h1').rect.width, 700)
  assert.ok(narrow.media.some(m => m.condition.includes('700px') && m.matches))
  for (const name of [wide.meta.screenshot, wide.meta.fullPage]) {
    const png = await readFile(join(out('base'), name))
    assert.equal(png.readUInt32BE(16), 701)
    assert.equal(png.readUInt32BE(20), name === wide.meta.screenshot ? 600 : 1600)
  }
  await assert.rejects(run(url, '--out', out('base')), /EEXIST/)
  await assert.rejects(run(url + 'error', '--sizes', '700x600', '--out', out('blocked')), /HTTP 403/)
})

test('component states are captured in isolation', async t => {
  const { url, out, read } = await fixture(t)
  await run(url, '--sizes', '701x600', '--out', out('hover'), '--hover', '#cta')
  assert.deepEqual((await readdir(out('hover'))).sort(), ['701x600.json', '701x600.png'])
  const hover = node(await read('hover', '701x600'), 'button')
  assert.equal(hover.css.color, 'rgb(255, 99, 71)')
  assert.equal(hover.hovered, true)
  await run(url, '--mobile', '--dark', '--tabs', '1', '--out', out('focus'))
  const focus = await read('focus', '390x844')
  assert.equal(node(focus, 'body').css.backgroundColor, 'rgb(34, 34, 34)')
  assert.equal(node(focus, 'button').focusVisible, true)
  assert.match(node(focus, 'button').css.outline, /3px/)
  await run(url, '--sizes', '701x600', '--out', out('scroll'), '--scroll', '320')
  const scroll = await read('scroll', '701x600')
  assert.equal(scroll.viewport.scrollY, 320)
  assert.equal(node(scroll, 'header').rect.y, 320)
})

test('cross-page scope and navigation probes are opt-in and verify actual state changes', async t => {
  await assert.rejects(run('https://example.org', '--page', 'https://elsewhere.org/'), /same-origin/)
  await assert.rejects(run('https://example.org', '--page', '/b', '--menu', 'button'), /--menu/)
  const tmp = await mkdtemp(join(tmpdir(), 'copy-design-roles-'))
  t.after(() => rm(tmp, { recursive: true, force: true }))
  const server = createServer((req, res) => res.writeHead(200, { 'Content-Type': 'text/html' }).end(`
    <!doctype html><meta name="viewport" content="width=device-width">
    <style>h1{color:#123456;line-height:1.25}aside{color:${req.url.startsWith('/b') ? 'red' : 'blue'}}</style>
    <header><button id="toggle" aria-expanded="false" aria-controls="panel">Menu</button>
      <div id="panel" style="visibility:hidden;opacity:0">Links</div></header>
    <main><h1>Title</h1><aside>Note</aside><button id="unsafe" aria-expanded="false">Save</button></main>
    <script>
    const show = v => {
      toggle.setAttribute("aria-expanded", v)
      if(location.pathname!=='/broken') {
        panel.style.visibility = v ? "visible" : "hidden"
        panel.style.opacity = v ? "1" : "0"
      }
      toggle.focus()
    }
    toggle.onclick = () => show(toggle.getAttribute('aria-expanded') !== 'true')
    toggle.onmouseenter = () => { if(matchMedia('(hover:hover)').matches) show(true) }
    document.onkeydown = e => { if(e.key==='Escape') show(false) }
    </script>`))
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  t.after(() => server.close())
  const url = `http://127.0.0.1:${server.address().port}/`
  const out = name => join(tmp, name)
  await run(url, '--out', out('multi'), '--sizes', '700x500', '--no-responsive', '--page', '/b', '--page', '/b?secret=omitted')
  const patterns = JSON.parse(await readFile(join(tmp, 'multi/patterns.json'), 'utf8'))
  assert.equal(patterns.pages.length, 2)
  assert.ok(patterns.reuse.typography.some(t=>t.support==='repeatedBlock' && t.contexts.some(c=>c.role==='h1')))
  assert.ok(patterns.shared.some(g => g.value === 'rgb(18, 52, 86)' && g.kind === 'h1' && g.pageCount === 2))
  assert.ok(patterns.local.some(g => g.value === 'rgb(255, 0, 0)'))
  assert.doesNotMatch(JSON.stringify(patterns), /secret/)
  await assert.rejects(run(url, '--out', out('unsafe'), '--sizes', '700x500', '--menu', '#unsafe'), /navigation button/)
  await assert.rejects(run(url + 'broken', '--out', out('broken'), '--sizes', '700x500', '--menu', '#toggle'))
  const broken = JSON.parse(await readFile(join(tmp, 'broken/700x500.json'), 'utf8'))
  assert.equal(broken.menu.open.expanded, 'true')
  assert.equal(broken.menu.verified, false)
  for (const input of ['hover', 'tap']) {
    await run(url, '--out', out(input), '--sizes', '700x500', '--menu', '#toggle', ...(input === 'tap' ? ['--mobile'] : []))
    const { menu, fullPage } = JSON.parse(await readFile(join(tmp, input, '700x500.json'), 'utf8'))
    assert.equal(fullPage, undefined)
    assert.equal(menu.verified, true)
    assert.equal(menu.open.expanded, 'true')
    assert.equal(menu.restored.focus, true)
    assert.equal(menu.restored.expanded, 'false')
    assert.equal(menu.closeInput, input === 'tap' ? 'tap' : 'Escape')
  }
})

test('a missing active stylesheet triggers a bounded retry before measurements', async t => {
  const tmp = await mkdtemp(join(tmpdir(), 'copy-design-css-'))
  t.after(() => rm(tmp, { recursive: true, force: true }))
  let requests = 0
  const server = createServer((req, res) => {
    if (req.url === '/paper.css') return res.writeHead(404).end()
    if (req.url === '/style.css') {
      if (++requests === 1) return res.writeHead(503).end()
      return res.writeHead(200, { 'Content-Type': 'text/css' }).end('h1 { font-size:51px }')
    }
    res.writeHead(200, { 'Content-Type': 'text/html' }).end(
      '<link rel="stylesheet" href="/style.css"><link rel="stylesheet" media="print" href="/paper.css"><h1>Title</h1>')
  })
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  t.after(() => server.close())
  const dir = join(tmp, 'out')
  await run(`http://127.0.0.1:${server.address().port}/`, '--sizes', '700x500', '--out', dir, '--no-responsive')
  const data = JSON.parse(await readFile(join(dir, '700x500.json'), 'utf8'))
  assert.ok(requests >= 2 && data.meta.notes.some(n => n.includes('样式表')), JSON.stringify({requests, meta: data.meta, ready: data.readiness}))
  assert.equal(data.readiness.missingStyles, 0)
  assert.equal(data.nodes.find(n => n.tag === 'h1').css.fontSize, '51px')
})
