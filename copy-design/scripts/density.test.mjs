import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { measureDensity } from './density.mjs'

const require = createRequire(import.meta.url)
const { chromium } = require(require.resolve('playwright', { paths: [import.meta.dirname, process.cwd(),
  join(homedir(), '.cache/codex-runtimes/codex-primary-runtime/dependencies/node')] }))

async function fixture(t, markup) {
  const browser = await chromium.launch()
  t.after(() => browser.close())
  const page = await browser.newPage({ viewport: {width:900,height:640}, offline:true })
  await page.setContent('<!doctype html><style>*{box-sizing:border-box;margin:0;padding:0;font:14px/20px sans-serif}</style>'+markup)
  return page
}

test('samples visible rows and controls, preserves traceable selectors and follows grid reflow', async t => {
  const page = await fixture(t, `<style>
    table{border-collapse:collapse}td{height:40px} th{height:75px}
    .grid{display:grid;grid-template-columns:repeat(3,1fr);gap:9px 13px}.grid div{height:80px}
    .tools{display:flex;gap:7.5px}button{height:32px}
    @media(max-width:600px){.grid{grid-template-columns:1fr}td:last-child{display:none}}
  </style><main><table><thead><tr><th>Head</th></tr></thead>
    <tbody><tr><th>Header</th></tr><tr><td>Foo</td><td>3</td></tr><tr><td>Bar</td><td>4</td></tr></tbody></table>
    <div class="grid">${'<div>Public</div>'.repeat(6)}</div>
    <div class="tools"><button hidden>Skip</button><button>Open</button><button>Close</button></div></main>`)
  for(const width of [900,390]) {
    await page.setViewportSize({width,height:640})
    const { groups } = await measureDensity(page)
    const row = groups.find(g => g.kind === 'table-rows')
    assert.equal(row.sampled,2)
    assert.equal(row.medianHeight,40)
    assert.equal(row.visibleCells,width===900 ? 2 : 1)
    assert.deepEqual(row.text,{fontSize:14,lineHeight:20})
    const actions = groups.find(g => g.kind==='actions')
    assert.equal(actions.sampled,2)
    assert.equal(actions.columnGap,7.5)
    assert.equal(actions.height,32)
    assert.equal(await page.locator(actions.selector).innerText(),'Open')
    const grid = groups.find(g => g.kind==='grid-items')
    assert.equal(grid.firstRowItems,width===900 ? 3 : 1)
    assert.equal(grid.columnGap,width===900 ? 13 : null)
    assert.equal(grid.rowGap,9)
    assert.equal(grid.sampled,6)
  }
})

test('detects fractional ellipsis, discounts padding and excludes private or helper text without mutation', async t => {
  const page = await fixture(t,`<style>
    .cut {white-space:nowrap;overflow:hidden;text-overflow:ellipsis;border:1px solid;padding:0 6px;width:42px}
    .tiny{position:absolute;clip:rect(0 0 0 0);width:1px;height:1px;padding:0;border:0}
    body{height:2000px}
  </style><div id="secret-user" class="cut">secret-name</div>
  <p class="cut" data-private>secret-payment</p><p class="cut" aria-hidden="true">secret-number</p>
  <p class="cut" style="opacity:0">secret-text</p><p class="cut" contenteditable>secret-edit</p>
  <p class="cut tiny">secret-helper</p><p class="cut" style="clip-path:inset(50%)">secret-masked-label</p><p class="cut" style="width:140px">Fits</p>
  <div data-sensitive><button>S</button><button>H</button></div>`)
  const before = await page.evaluate(()=>{
    const el=document.querySelector('div'), range=document.createRange()
    range.selectNodeContents(el)
    el.style.width=(range.getBoundingClientRect().width + 14 - 1/64)+'px'
    scrollTo(0,200)
    return [scrollY,document.body.innerHTML]
  })
  const result = await measureDensity(page)
  assert.deepEqual(result.groups,[])
  assert.equal(result.ellipsisRisks.length,1)
  const risk=result.ellipsisRisks[0]
  assert.ok(risk.excess>0 && risk.excess<0.02)
  assert.equal(risk.y,0)
  assert.equal(await page.locator(risk.selector).innerText(),'secret-name')
  assert.doesNotMatch(JSON.stringify(result),/secret|payment|user|edit/)
  assert.deepEqual(await page.evaluate(()=>[scrollY,document.body.innerHTML]),before)
})

test('bounds repeated samples, overflow candidates and total DOM scan', async t=>{
  const page=await fixture(t,`<style>li{overflow:hidden;white-space:nowrap;text-overflow:ellipsis;width:16px}</style>
    <main>${('<ul>'+'<li>Read more</li>'.repeat(29)+'</ul>').repeat(4)}</main>
    ${'<span></span>'.repeat(3200)}`)
  const {groups,coverage,ellipsisRisks} = await measureDensity(page)
  assert.equal(groups.length,3)
  assert.equal(groups[0].sampled,24)
  assert.equal(coverage.groupCandidates,4)
  assert.equal(coverage.itemLimited,true)
  assert.equal(coverage.scanLimited,true)
  assert.equal(coverage.visited,3000)
  assert.equal(ellipsisRisks.length,8)
  assert.equal(coverage.riskCount,116)
})

test('counts whole sampled items through viewport and scrollport clipping without moving either', async t => {
  const page = await fixture(t, `<style>
    ul{height:115px;overflow:auto;margin-top:550px}li{height:30px}
  </style><ul>${'<li>Row</li>'.repeat(8)}</ul>`)
  const count = async () => (await measureDensity(page)).groups[0].inViewport
  assert.equal(await count(), 3)
  await page.locator('ul').evaluate(el => { el.scrollTop = 10 })
  assert.equal(await count(), 2)
  await page.evaluate(() => scrollTo(0, 25))
  assert.equal(await count(), 3)
  assert.deepEqual(await page.evaluate(() => [scrollY, document.querySelector('ul').scrollTop]), [25, 10])
})

test('reports compact number hints without retaining values or treating metadata as a visible action', async t => {
  const page = await fixture(t, `<main>
    <span id="private-name" title="91234567 units" aria-label="Secret 91234567">91.23M</span>
    <button aria-expanded="false" aria-labelledby="private-name"><strong>−9.81k</strong></button>
    <details><summary>价值 3.5亿元</summary><span>13.2M</span></details>
    <p>新增 2万次</p><p>125K+</p><p style="margin-top:700px">£1.26 B</p>
    <p>2026-12-29 10:38 AM, 15:30, 45m, 5 min, 256 KB, 55kHz, ID203M</p>
    <p hidden>12M</p><p data-private>50K</p><p data-sensitive>3B</p>
    <p aria-hidden="true">127k</p><p style="opacity:0">10万</p><p contenteditable>6M</p>
  </main>`)
  const result = await measureDensity(page)
  const { compactNumbers: samples, coverage } = result
  assert.equal(coverage.compactCount, 6)
  assert.equal(samples.length, 6)
  assert.deepEqual(samples.map(n => [n.hasControl, n.hasDisclosure, n.hasNameHint, n.hasTitle]), [
    [false,false,true,true], [true,true,true,false], [true,true,false,false],
    [false,false,false,false], [false,false,false,false], [false,false,false,false]
  ])
  assert.equal(samples[0].inViewport, true)
  assert.equal(samples[5].inViewport, false)
  assert.equal(await page.locator(samples[1].selector).innerText(), '−9.81k')
  assert.doesNotMatch(JSON.stringify(result), /private-name|91234567|91\.23|9\.81|Secret|价值|新增|1\.26 B/)
  assert.equal(await page.locator('details').evaluate(el => el.open), false)
  await page.setContent('<main>'+'<p><b>85.1M</b></p>'.repeat(21)+'</main>')
  const many = await measureDensity(page)
  assert.equal(many.coverage.compactCount, 21)
  assert.equal(many.compactNumbers.length, 8)
})

test('finds local numeric overflow despite a fitting page, without returning source values', async t => {
  const page = await fixture(t, `<style>
    main{margin:0 180px}
    button,[role=cell]{display:block;width:38px;border:0;white-space:nowrap;text-align:left}
    .narrow{display:block;width:100%;overflow:hidden;text-overflow:ellipsis}
    .scroller{display:block;width:100%;overflow-x:auto}
  </style><main>
    <button id="private-field"><b>  123,456,789.5  </b></button>
    <div role="cell"><span style="position:relative;left:-100px">−98.76%</span></div>
    <button><b class="narrow">123,456,789.5</b></button>
    <button><b class="scroller">$123,456,789</b></button>
    <button data-private>912345678</button>
    <button>Heading 123,456,789</button>
    <button>12</button>
    <div style="width:5px">123,456,789</div>
  </main>`)
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth), 0)
  const result = await measureDensity(page)
  const [a,b] = result.numericOverflowRisks
  assert.equal(result.coverage.numericOverflowCount, 2)
  assert.equal(a.containerWidth, 38)
  assert.ok(a.rightExcess > 1 && a.leftExcess === 0)
  assert.ok(b.leftExcess > 1 && b.rightExcess === 0)
  assert.equal(await page.locator(a.container).getAttribute('id'), 'private-field')
  assert.equal(await page.locator(a.selector).innerText(), '123,456,789.5')
  assert.doesNotMatch(JSON.stringify(result), /private-field|123,456|98\.76%|912345678/)
})

test('ignores a one-pixel numeric overhang and caps samples independently of the count', async t => {
  const page = await fixture(t, `<style>
    [role=button]{display:block;width:max-content;white-space:nowrap}
    span{position:relative;left:1px}
  </style>${'<div role="button"><span>329,876</span></div>'.repeat(12)}`)
  assert.equal((await measureDensity(page)).coverage.numericOverflowCount, 0)
  await page.addStyleTag({ content: 'span{left:1.25px}' })
  const result = await measureDensity(page)
  assert.equal(result.coverage.numericOverflowCount, 12)
  assert.equal(result.numericOverflowRisks.length, 8)
  assert.equal(result.numericOverflowRisks[0].rightExcess, 1.25)
})
