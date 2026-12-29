import test from 'node:test'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { measureVisuals, visualTable } from './visual.mjs'

const require = createRequire(import.meta.url)
const { chromium } = require(require.resolve('playwright', { paths:[import.meta.dirname,process.cwd(),
  join(homedir(),'.cache/codex-runtimes/codex-primary-runtime/dependencies/node')] }))
const src = 'data:image/svg+xml,'+encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="400" height="200"><rect width="400" height="200" fill="red"/></svg>')

async function measure(t,html,selectors) {
  const browser = await chromium.launch()
  t.after(()=>browser.close())
  const page = await browser.newPage({offline:true,viewport:{width:840,height:640}})
  await page.setContent('<!DOCTYPE html><style>*{margin:0}body{height:2000px}img,svg{display:block}</style>'+html)
  await page.evaluate(()=>scrollTo(0,100))
  const before = await page.evaluate(()=>document.body.innerHTML)
  const data = await page.evaluate(measureVisuals,selectors)
  assert.deepEqual(await page.evaluate(()=>[document.body.innerHTML,scrollY]),[before,100])
  return data
}

test('visuals recover the image placement, overflow and source crop under scale',async t=>{
  const report = await measure(t,`<style>
    figure{width:180px;height:100px;overflow:hidden;position:relative;top:200px;left:10px}
    img{position:absolute;width:200px;height:120px;top:10px;left:20px;object-fit:cover;object-position:75% 50%}
    #scaled{transform:scale(2);transform-origin:top left}
    </style><figure><img src="${src}"></figure><figure id="scaled"><img src="${src}"></figure>`,['figure'])
  const [normal,scaled] = report.targets
  assert.deepEqual(normal.rect,{x:10,y:200,width:180,height:100})
  const image = normal.layers[1]
  assert.equal(image.source,'[inline]')
  assert.deepEqual(image.intrinsic,{width:400,height:200,ratio:2})
  assert.deepEqual(image.fit.placed,{x:-10,y:10,width:240,height:120})
  assert.deepEqual(image.visibleRect,{x:20,y:10,width:160,height:90})
  assert.deepEqual(image.fit.crop,{x:50,y:0,width:266.67,height:150})
  assert.deepEqual(scaled.layers[1].fit.crop,image.fit.crop)
  assert.deepEqual(scaled.layers[1].fit.visible,{x:40,y:20,width:320,height:180})
  assert.match(visualTable(report),/cover，75% 50%，源区 50,0 · 266.67×150/)
})

test('visuals summarize SVG shapes, gradient, generated layers and animation without serializing private content',async t=>{
  const report = await measure(t,`<style>
    main{height:360px;position:relative;background:linear-gradient(to right, #f0f, #cff),url("https://test.invalid/paper.png?secret=PASS")}
    main:before{content:"SENSITIVE";position:absolute;inset:2px;filter:blur(2px)}
    main:after{content:"";position:absolute;z-index:9;inset:0;background:url("${src}")}
    svg{width:240px;height:120px;position:absolute;top:12px;left:8px}
    @keyframes fade{from{opacity:1}to{opacity:.7}}svg{animation:fade 4s infinite}
    </style><main><svg viewBox="0 0 40 20" preserveAspectRatio="xMinYMin slice">
    <defs><path d="M2 2L4 4"/></defs>
    <circle cx="8" cy="8" r="4" stroke="red" fill="#fc0"/>
    <path fill="none" stroke="blue" d="M9 3L10 2"/></svg>
    <p>EXAMPLE</p><input type="password" value="SECRET">
    <div data-private><img src="https://test.invalid/PRIVATE.png"></div>
    <img style="display:none" src="https://test.invalid/INVISIBLE.png"></main>`,['main'])
  const [root,svg,text] = report.targets[0].layers
  assert.equal(root.style.background.gradients.length,1)
  assert.deepEqual(root.style.background.sources,['https://test.invalid/paper.png'])
  assert.equal(root.pseudo[0].style.filter,'blur(2px)')
  assert.equal(root.pseudo[1].style.zIndex,'9')
  assert.deepEqual(root.pseudo[1].style.background.sources,['[inline]'])
  assert.deepEqual(svg.svg.viewBox,[0,0,40,20])
  assert.equal(svg.svg.aspect,'xMinYMin slice')
  assert.deepEqual(svg.svg.counts,{circle:1,path:1})
  assert.deepEqual(svg.svg.shapes[0].rect,{x:24,y:24,width:48,height:48})
  assert.ok(svg.svg.palette.includes('rgb(255, 204, 0)'))
  assert.equal(svg.animations.length,1)
  assert.equal(text.kind,'text')
  assert.doesNotMatch(JSON.stringify(report),/PASS|M9 3|SENSITIVE|PRIVATE|EXAMPLE|SECRET|INVISIBLE|data:image/)
  assert.doesNotMatch(visualTable(report),/test.invalid/)
})

test('visuals separate canvas, unavailable video, transforms and contained pixel bounds',async t=>{
  const r = await measure(t,`<style>
    canvas{padding:10px;border:1px solid;width:200px;height:200px;object-fit:contain;object-position:right bottom}
    img{width:110px;height:120px;transform:rotate(12deg)}
    </style><article><canvas width="240" height="120"></canvas>
    <video width="360" height="240" poster="https://user:pwd@cdn.invalid/asset.jpg?key=TOKEN#frag"></video>
    <img src="${src}"></article>`,['canvas','video','img'])
  const [canvas,video,rotated] = r.targets.map(t=>t.layers[0])
  assert.deepEqual(canvas.fit.placed,{x:11,y:111,width:200,height:100})
  assert.deepEqual(canvas.fit.crop,{x:0,y:0,width:240,height:120})
  assert.equal(video.poster,'https://cdn.invalid/asset.jpg')
  assert.equal(video.intrinsic.ratio,null)
  assert.ok(!rotated.fit.crop)
  assert.ok(r.notes.includes('missing-intrinsic'))
  assert.ok(r.notes.includes('transformed-envelope'))
})

test('visuals bound repeated media and prioritize explicit selectors',async t=>{
  const r = await measure(t,'<div>'+ '<canvas width="100" height="80"></canvas>'.repeat(42)+'</div><figure style="height:20px"></figure>',
    ['div','canvas','figure','[','article'])
  assert.equal(r.targets.length,12)
  assert.equal(r.targets[2].selector,'figure')
  assert.equal(r.targets[0].layers.length,18)
  assert.ok(r.targets[0].truncated)
  assert.ok(['invalid-selector-4','no-visible-match-5','target-limit','layer-limit'].every(s=>r.notes.includes(s)))
  assert.equal(visualTable(r).trim().split('\n').length,2+8+11)
})

test('visuals auto sample by area and omit URLs, SVG path data and CSS clip-path values in the table',async t=>{
  const r = await measure(t,`<img style="width:150px;height:100px;clip-path:path('M31 15L80 20Z')" src="https://test.invalid/i/abcd%40efg.jpg?key=PASS"><canvas></canvas>`,[])
  assert.equal(r.targets[0].layers[0].kind,'canvas')
  const img=r.targets[1].layers[0]
  assert.equal(img.source,'https://test.invalid/i/[redacted]')
  assert.equal(img.style.clipPath,'[omitted]')
  assert.doesNotMatch(JSON.stringify(r),/M31|efg|PASS/)
  assert.doesNotMatch(visualTable(r),/test.invalid|M31|efg|PASS/)
})

test('visuals expose CSS sprite offsets, local symbol bounds and masked text layers',async t=>{
  const report = await measure(t,`<svg width="0" height="0">
    <symbol id="pin" viewBox="0 0 18 16"><path d="M0 0L10 10"/></symbol></svg>
    <header><i style="display:block;width:32px;height:32px;background:url(https://test.invalid/sprite.png) -8px -32px / 160px 420px no-repeat"></i>
    <svg width="18" height="16"><use href="#pin"/></svg>
    <span style="mask-image:linear-gradient(to right,#000,transparent)">Private word</span></header>`,['header'])
  const [,sprite,svg,text]=report.targets[0].layers
  assert.equal(sprite.style.background.size,'160px 420px')
  assert.equal(sprite.style.background.position,'-8px -32px')
  assert.match(visualTable(report),/背景位 -8px -32px，背景尺寸 160px 420px/)
  assert.deepEqual(svg.svg.shapes[0].symbolViewBox,[0,0,18,16])
  assert.equal(text.kind,'text')
  assert.ok(text.style.masked)
  assert.doesNotMatch(JSON.stringify(report),/Private word/)
})

test('dense demo summaries leave space for body text, controls and the inner panel',async t=>{
  const d=await measure(t,'<main style="width:600px;height:400px;position:relative">'+
    '<div style="position:absolute;inset:0"></div>'.repeat(26)+
    '<div style="position:absolute;inset:24px;background:linear-gradient(red,blue)">'+
    '<svg width="10" height="10"></svg>'.repeat(25)+'<p>Demo</p></div></main>',['main'])
  assert.equal(d.targets[0].summaryIds.length,8)
  const out=visualTable(d)
  for(const kind of ['background','svg','text','root'])assert.ok(out.includes('| '+kind+' |'),out)
})
