import { basename, dirname, extname, join } from 'node:path'

// Look at a small set of hit-test paths instead of scanning the whole DOM.
// Ignore short panels, select boxes, dialogs and pages that scroll normally.
function dominantScrollport() {
  if (!document.scrollingElement || document.scrollingElement.scrollHeight > innerHeight * 1.03 + 1) return null
  const candidates = new Set()
  for (const [x, y] of [[.5,.5],[.2,.3],[.8,.3],[.2,.8],[.8,.8]]) {
    const hits = document.elementsFromPoint(innerWidth*x, innerHeight*y)
    if (hits[0]?.closest('dialog[open],[aria-modal="true"]')) continue
    for (const el of hits) {
      if (!(el instanceof HTMLElement) || el === document.scrollingElement ||
          el.closest('dialog, [role="dialog"], [role="listbox"], nav, aside, textarea, select, [contenteditable], [data-private], [data-sensitive], [hidden], [inert], [aria-hidden="true"]')) continue
      if (el.clientHeight < innerHeight*.72 || el.clientWidth < innerWidth*.75 ||
          el.scrollHeight <= el.clientHeight+2 || !['auto','scroll'].includes(getComputedStyle(el).overflowY) ||
          !el.checkVisibility({ checkOpacity:true, checkVisibilityCSS:true })) continue
      const r = el.getBoundingClientRect()
      const visibleW = Math.min(r.right,innerWidth) - Math.max(0,r.left)
      const visibleH = Math.min(r.bottom,innerHeight) - Math.max(0,r.top)
      if (visibleW >= innerWidth*.75 && visibleH >= innerHeight*.72) candidates.add(el)
    }
  }
  const score = el => (el.matches('main,[role="main"]') ? 1 : 0) + el.clientHeight*el.clientWidth/(innerWidth*innerHeight)
  return [...candidates].sort((a,b) => score(b)-score(a))[0] ?? null
}

function geometry(el) {
  if (!el.isConnected) throw Error('Detached scroller')
  const r = el.getBoundingClientRect()
  const y = r.top + el.clientTop
  const x = r.left + el.clientLeft
  let clipped = y < -1 || y+el.clientHeight > innerHeight+1 || x < -1 || x+el.clientWidth > innerWidth+1
  // A full-size scrollport can itself sit inside a shorter, clipped shell.
  for (let parent=el.parentElement; parent && !clipped; parent=parent.parentElement) {
    const style=getComputedStyle(parent)
    if (style.display==='contents' || style.display==='inline') continue
    const box=parent.getBoundingClientRect()
    const left=box.left+parent.clientLeft, top=box.top+parent.clientTop
    if (style.overflowY!=='visible' && (y<top-1 || y+el.clientHeight>top+parent.clientHeight+1)) clipped=true
    if (style.overflowX!=='visible' && (x<left-1 || x+el.clientWidth>left+parent.clientWidth+1)) clipped=true
  }
  return {
    top: el.scrollTop, bottom: Math.min(el.scrollHeight, el.scrollTop + el.clientHeight),
    clientHeight: el.clientHeight, height: el.scrollHeight,
    clipped: clipped || Math.abs(r.height-el.offsetHeight)>1 || Math.abs(r.width-el.offsetWidth)>1 ||
      !el.checkVisibility({checkOpacity:true,checkVisibilityCSS:true})
  }
}

async function visit(handle, top) {
  return handle.evaluate(async (el, top) => {
    el.scrollTo({top, behavior:'instant'})
    const started = performance.now()
    let previous
    for (;;) {
      await new Promise(resolve => setTimeout(resolve, 120))
      const bounds = el.getBoundingClientRect()
      const pendingImages = [...document.images].slice(0,300).filter(img => {
        if (img.complete || !el.contains(img)) return false
        const r = img.getBoundingClientRect()
        return r.height && r.width && r.top<bounds.bottom && r.bottom>bounds.top &&
          r.left<bounds.right && r.right>bounds.left
      }).length
      const key = [el.scrollTop,el.clientHeight,el.scrollHeight].join('/')
      if ((!pendingImages && key === previous) || performance.now()-started >= 1350)
        return {pendingImages, stable:key===previous}
      previous = key
    }
  },top)
}

// Save independent viewport frames alongside the root screenshot. A visit is
// only counted when the actual position was stable across the screenshot.
export async function captureScrollport(page, fullPath) {
  const handle = await page.evaluateHandle(dominantScrollport)
  if (!handle.asElement()) { await handle.dispose(); return null }
  const report = { stops:[], complete:false, restored:false, sampled:false, limitations:[] }
  const prefix = basename(fullPath, extname(fullPath))
  const start = Date.now()
  try {
    Object.assign(report, await handle.evaluate(el => {
      const path = []
      for (let node=el; node && node!==document.documentElement; node=node.parentElement) {
        let i=1
        for (let prev=node.previousElementSibling; prev; prev=prev.previousElementSibling) i++
        path.unshift(':nth-child('+i+')')
      }
      return {selector:['html',...path].join(' > '), initialTop:el.scrollTop, initialLeft:el.scrollLeft,
        height:el.scrollHeight, clientHeight:el.clientHeight}
    }))
    report.sampled = report.height > 14*report.clientHeight
    const limit = report.sampled ? 6 : 14
    let target = 0
    for (let i=0; i<limit && Date.now()-start<30000; i++) {
      const ready = await visit(handle,target)
      const before = await handle.evaluate(geometry)
      const file = prefix+'-scroll-'+String(i+1).padStart(2,'0')+'.png'
      await page.screenshot({path:join(dirname(fullPath),file),scale:'css',timeout:7000})
      const stop = await handle.evaluate(geometry)
      const stable = ready.stable && before.top === stop.top && before.clientHeight === stop.clientHeight && before.height === stop.height
      report.stops.push({...stop,file,stable,pendingImages:ready.pendingImages})
      report.height = stop.height
      if (stop.bottom >= stop.height-1 || i === limit-1) break
      if (i && stop.top <= report.stops[i-1].top) { report.limitations.push('no-progress'); break }
      const remaining = stop.height-stop.bottom
      const stride = Math.ceil(remaining/(limit-i-1))
      target = stop.top + (report.sampled ? stride : Math.max(Math.floor(.82*stop.clientHeight),stride))
    }
  } catch {
    report.limitations.push('capture-failed')
  } finally {
    if (report.initialTop !== undefined) {
      try {
        const final = await handle.evaluate(async (el,{top,left}) => {
          el.scrollTo({top,left,behavior:'instant'})
          await new Promise(resolve=>setTimeout(resolve,120))
          return {height:el.scrollHeight, restored:el.isConnected && Math.abs(el.scrollTop-top)<1 && Math.abs(el.scrollLeft-left)<1}
        },{top:report.initialTop,left:report.initialLeft})
        Object.assign(report,final)
      } catch { /* The site may have replaced the container. */ }
    }
    await handle.dispose().catch(()=>{})
  }
  const stops=report.stops
  if (!report.restored) report.limitations.push('restore-failed')
  if (report.sampled) report.limitations.push('representative-only')
  if (stops.some(s=>!s.stable)) report.limitations.push('unstable')
  if (stops.some(s=>s.clipped)) report.limitations.push('clipped')
  if (stops.some(s=>s.pendingImages)) report.limitations.push('pending-images')
  if (!stops.length || stops.at(-1).bottom < report.height-1 ||
      stops.some((s,i)=>s.top > (i ? stops[i-1].bottom : 0)+1)) report.limitations.push('coverage-gap')
  report.complete = report.limitations.length===0
  return report
}
