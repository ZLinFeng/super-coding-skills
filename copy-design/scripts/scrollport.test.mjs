import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm, readFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { captureFullPage } from './readiness.mjs'
import { captureScrollport } from './scrollport.mjs'

const require = createRequire(import.meta.url)
const { chromium } = require(require.resolve('playwright', { paths:[import.meta.dirname,process.cwd(),
  join(homedir(),'.cache/codex-runtimes/codex-primary-runtime/dependencies/node')] }))

async function setup(t,body) {
  const browser=await chromium.launch()
  t.after(()=>browser.close())
  const page=await browser.newPage({viewport:{width:480,height:300},offline:true})
  const dir=await mkdtemp(join(tmpdir(),'copy-design inner-'))
  t.after(()=>rm(dir,{force:true,recursive:true}))
  await page.setContent('<!doctype html><style>body{margin:0}main{overflow:auto;height:100vh}section{height:810px;background:linear-gradient(red,blue)}</style>'+body)
  return {page,dir,path:join(dir,'480x300-full.png')}
}

test('a dominant scroller emits adjacent viewport frames and restores both axes before the root shot',async t=>{
  const {page,path,dir}=await setup(t,'<main id="private-user"><section style="width:600px"></section></main>')
  const el=page.locator('main')
  await el.evaluate(e=>e.scrollTo(21,96))
  const notes=[]
  const data=await captureFullPage(page,path,notes)
  assert.ok(data.saved && data.coverage.complete && data.coverage.rootComplete)
  assert.equal(data.height,300)
  const {scrollport:p}=data
  assert.equal(p.height,810)
  assert.equal(p.clientHeight,300)
  assert.ok(p.complete && p.restored && !p.sampled)
  assert.deepEqual(await page.locator(p.selector).evaluate(e=>[e.scrollLeft,e.scrollTop]),[21,96])
  assert.equal(p.stops[0].top,0)
  assert.equal(p.stops.at(-1).bottom,810)
  assert.equal(p.stops[0].file,'480x300-full-scroll-01.png')
  assert.ok(p.stops.every((s,i,a)=>!i || s.top<=a[i-1].bottom))
  assert.doesNotMatch(JSON.stringify(p),/private-user/)
  assert.ok(notes.some(n=>n.includes('分段图')))
  const pictures=await Promise.all(p.stops.map(s=>readFile(join(dir,s.file))))
  assert.notDeepEqual(pictures[0],pictures.at(-1))
  assert.equal((await readFile(path)).readUInt32BE(20),300)
})

test('long internal feeds are sampled at six positions without claiming full coverage',async t=>{
  const {page,path}=await setup(t,'<div role="main" style="height:300px;overflow-y:scroll"><section style="height:9800px"></section></div>')
  const result=await captureFullPage(page,path)
  assert.equal(result.coverage.rootComplete,true)
  assert.equal(result.coverage.complete,false)
  const p=result.scrollport
  assert.equal(p.sampled,true)
  assert.equal(p.stops.length,6)
  assert.equal(p.stops.at(-1).bottom,9800)
  assert.ok(p.limitations.includes('coverage-gap'))
  assert.ok(p.restored)
})

test('no extra scrolling on ordinary tall documents, smaller panels, or hidden overlays',async t=>{
  const {page,path}=await setup(t,'<main><section></section></main><section></section>')
  assert.equal(await captureScrollport(page,path),null)
  await page.setContent('<main style="width:42%;height:240px;overflow:auto"><div style="height:850px"></div></main>')
  assert.equal(await captureScrollport(page,path),null)
  await page.setContent('<main aria-hidden="true" style="height:280px;overflow:auto"><div style="height:850px"></div></main>')
  assert.equal(await captureScrollport(page,path),null)
})

test('a failed segment leaves the root raster available, restores the scroller and fails coverage',async t=>{
  const {page,path}=await setup(t,'<main><section></section></main>')
  await page.locator('main').evaluate(el=>el.scrollTop=73)
  const screenshot=page.screenshot.bind(page)
  page.screenshot=opts=>{
    if (opts.path.includes('-scroll-02')) throw Error('simulated failure')
    return screenshot(opts)
  }
  const result=await captureFullPage(page,path)
  assert.ok(result.saved && result.scrollport.restored)
  assert.equal(result.coverage.complete,false)
  assert.ok(result.scrollport.limitations.includes('capture-failed'))
  assert.equal(await page.locator('main').evaluate(el=>el.scrollTop),73)
})

test('a shorter overflow-hidden shell prevents a false complete result even at the last stop',async t=>{
  const {page,path}=await setup(t,'<div style="overflow:hidden;height:240px"><main><section></section></main></div>')
  const port=await captureScrollport(page,path)
  assert.equal(port.stops.at(-1).bottom,810)
  assert.equal(port.complete,false)
  assert.ok(port.limitations.includes('clipped'))
  assert.ok(port.restored)
})
