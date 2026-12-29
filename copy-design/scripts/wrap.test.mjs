import test from 'node:test'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { probeWrap, wrapRows, wrapTable } from './wrap.mjs'

function chromium() {
  const runtime = join(homedir(), '.cache/codex-runtimes/codex-primary-runtime/dependencies/node/package.json')
  for (const base of [import.meta.url, join(process.cwd(), 'package.json'), runtime])
    for (const name of ['playwright', '@playwright/test'])
      try { return createRequire(base)(name).chromium } catch {}
  throw Error('Playwright required for the wrap fixture.')
}
const viewport = { width:800, height:530 }
async function fixture(t, markup) {
  const browser = await chromium().launch()
  t.after(() => browser.close())
  const page = await browser.newPage({ viewport, offline:true })
  await page.setContent('<!doctype html><style>*{margin:0;box-sizing:border-box;font:20px/30px monospace}body{height:1800px}</style>' + markup)
  await page.evaluate(() => scrollTo(0,180))
  return page
}
test('records inline runs, hard line ends, available width, visible clamped lines and paragraph ordinals', async t => {
  const page = await fixture(t, `<style>h1 {width:236px;padding:0 16px;border:2px solid}
    h1 span {font-weight:700}.pre{white-space:pre-line}.short{width:6ch;overflow:hidden;display:-webkit-box;
    -webkit-box-orient:vertical;-webkit-line-clamp:2}</style>
    <h1>Open <span>book</span><br>Page</h1><p class=pre>One\nTwo</p><p class=short>One two three four</p>`)
  const result = await probeWrap(page,['h1','p'],[410],{includeEndText:true})
  const { 'text-1-1':head, 'text-2-1':one, 'text-2-2':two } = result.samples[0].items
  assert.equal(head.availableWidth,200)
  assert.equal(head.runs[0].fontWeight,'700')
  assert.deepEqual(head.lines.map(l=>[l.end,l.tail,l.breakAfter]),[[8,'Open book','br'],[12,'Page','end']])
  assert.deepEqual(one.lines.map(l=>l.breakAfter),['newline','end'])
  assert.equal(two.lineCount,2)
  assert.equal(two.clippedLines,2)
  assert.equal(result.changes.length,0)
  assert.equal(wrapRows(result).length,3)
  assert.doesNotMatch(wrapTable(result),/Page|Open book/)
  assert.match(wrapTable(result),/8!\//)
  assert.deepEqual(page.viewportSize(),viewport)
  assert.equal(await page.evaluate(()=>scrollY),180)
})

test('discovers natural wraps and equal-line redistribution to adjacent pixels',async t=>{
  const page=await fixture(t,`<style>main{width: calc(100vw - 200px)}</style>
  <main><h1>alpha omega</h1><p>alpha two one</p></main>`)
  const data=await probeWrap(page,['main h1','main p'],[280,345],{maxProbes:34})
  const h=data.changes.find(c=>c.id==='text-1-1')
  assert.equal(h.kind,'wrap')
  assert.equal(h.upper - h.lower,1)
  assert.equal(h.exact,true)
  assert.ok(data.changes.some(c=>c.kind==='redistribution' && c.exact))
  assert.ok(data.samples.length<=34)
  assert.doesNotMatch(JSON.stringify(data),/alpha|omega/)
})

test('checks inside equal endpoint ranges, labels hidden and layout changes, keeps unresolved intervals honest',async t=>{
  const page=await fixture(t,`<style>h1{width:24ch}
    @media (400px <= width < 500px){h1{width:7ch} p{display:none}}
    </style><h1>first last</h1><p>Short</p>`)
  const report=await probeWrap(page,['h1','p'],[550,350],{maxProbes:25})
  assert.deepEqual(report.changes.filter(c=>c.kind==='layout').map(c=>c.upper),[400,500])
  assert.deepEqual(report.changes.filter(c=>c.kind==='visibility').map(c=>c.upper),[400,500])
  assert.ok(report.changes.every(c=>c.exact))
  const limited=await probeWrap(page,['h1'],[350,550],{maxProbes:3})
  assert.ok(limited.limitations.includes('interval-only'))
  assert.ok(limited.changes.every(c=>!c.exact))
  assert.equal(limited.samples.length,3)
  assert.match(wrapTable(limited),/区间/)
})

test('skips private, editable, hidden and truncated content and restores the viewport on failure',async t=>{
  const page=await fixture(t,`<p>name<span>@example.org</span></p>
    <p hidden>HIDDEN</p><p>Visible <span contenteditable>SECRET</span><b data-private>PRIVATE</b></p>
    <textarea>PASSWORD</textarea><p>${'A '.repeat(700)}</p><p style="writing-mode:vertical-rl">VERTICAL</p>`)
  const report=await probeWrap(page,['p','textarea'],[360],{includeEndText:true})
  assert.doesNotMatch(JSON.stringify(report),/example|SECRET|PRIVATE|HIDDEN|PASSWORD|VERTICAL/)
  assert.ok(report.limitations.includes('text-1-4 text-limit'))
  assert.ok(report.limitations.includes('text-1-5 vertical-writing'))
  assert.ok(report.limitations.includes('text-2 no-visible-match'))
  assert.throws(()=>wrapRows({samples:[{width:360,items:{'<b>':{}}}],changes:[]}),/target/)
  await assert.rejects(probeWrap(page,['['],[319]))
  assert.deepEqual(page.viewportSize(),viewport)
  assert.equal(await page.evaluate(()=>scrollY),180)
})

test('distinguishes explicit block breaks from ordinary wrapping of inline-block phrases',async t=>{
  const page=await fixture(t,`<style>
    h1{width:7ch} h1 span{display:inline-block}
    @media (width>=500px){h1 span{display:block}}
    </style><h1>first <span>second</span></h1>`)
  const report=await probeWrap(page,['h1'],[499,500])
  assert.equal(report.samples[0].items['text-1-1'].lines[0].breakAfter,'wrap')
  assert.equal(report.samples[1].items['text-1-1'].lines[0].breakAfter,'block')
  assert.equal(report.changes[0].kind,'forced')
  await assert.rejects(probeWrap(page,['h1'],[499,500],{maxProbes:1}),/budget/)
})

test('preserves line geometry of CJK, nonbreaking digits and RTL spans without raw text',async t=>{
  const page=await fixture(t,'<p><span>2&nbsp;134&nbsp;000+</span> 条目 / 條目<br><bdi dir="rtl">فارسی</bdi></p>')
  const data=await probeWrap(page,['p'],[700])
  const item=data.samples[0].items['text-1-1']
  assert.equal(item.lineCount,2)
  assert.deepEqual(item.lines.map(l=>l.end),[13,18])
  assert.equal(item.lines[0].breakAfter,'br')
  assert.doesNotMatch(JSON.stringify(data),/條目|فارسی|134/)
})

test('automatic hyphenation does not merge the two visual rows that share a hyphen fragment',async t=>{
  const page=await fixture(t,'<p lang=en style="font:13px/19.5px -apple-system,system-ui;hyphens:auto;width:110.31px">Community coordination &amp; documentation</p>')
  const data=await probeWrap(page,['p'],[390])
  const target=data.samples[0].items['text-1-1']
  const rows=await page.locator('p').evaluate(el=>Math.round(el.getBoundingClientRect().height/19.5))
  assert.ok(rows>=2)
  assert.equal(target.lineCount,rows)
  assert.ok(target.lines.every((l,i)=>!i || Math.abs(l.y-target.lines[i-1].y-19.5)<1))
})
