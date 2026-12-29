// Serialized by page.evaluate. Never sample pixels, extract vector paths or fetch assets.
export function measureVisuals(selectors = []) {
  const notes = new Set(), targets = []
  const round = n => Math.round(n * 100) / 100
  const px = n => parseFloat(n) || 0
  const privateFields = 'input,textarea,select,option,[contenteditable],[role="textbox"],[role="searchbox"],[data-private],[data-sensitive]'
  const media = 'img,svg,canvas,video,iframe'
  const visible = el => !el.closest(privateFields) && el.checkVisibility({checkOpacity: true, checkVisibilityCSS: true})
  function box(r, origin) {
    return {x:round(r.x - (origin?.x ?? -scrollX)), y:round(r.y - (origin?.y ?? -scrollY)),
      width:round(r.width), height:round(r.height)}
  }
  function intersect(a, b, x = true, y = true) {
    const l = x ? Math.max(a.x, b.x) : a.x, t = y ? Math.max(a.y, b.y) : a.y
    const r = x ? Math.min(a.x+a.width,b.x+b.width) : a.x+a.width
    const d = y ? Math.min(a.y+a.height,b.y+b.height) : a.y+a.height
    return {x:l,y:t,width:Math.max(0,r-l),height:Math.max(0,d-t)}
  }
  function source(value) {
    if (!value) return undefined
    if (/^(data:|blob:)/i.test(value)) return '[inline]'
    try {
      const u = new URL(value, document.baseURI)
      if (!/^https?:$/.test(u.protocol)) return '[local]'
      // Omit credentials, query, fragment and high-risk path components.
      const path = u.pathname.split('/').map((part,i,parts) =>
        /%|@|[0-9]{12,}|[a-z0-9_-]{36,}|^(?:token|private|auth|session)[-=]/i.test(part) ||
        /^(?:token|private|auth|session)$/i.test(parts[i-1]) ? '[redacted]' : part).join('/')
      return u.origin + (path.length <= 220 ? path : '/[redacted]')
    } catch { return '[unknown]' }
  }
  // Keep CSS colors and geometry, never arbitrary url(), path(), content strings or variable values.
  const safe = s => s && s.length <= 400 && !/url\(|path\(|[;'"<>?&@\\]|(?:data|blob):/i.test(s) ? s : '[omitted]'
  function paint(s) {
    if (s.backgroundImage === 'none') return {}
    const raw = s.backgroundImage
    const sources = [], gradients = []
    if (raw.length <= 16384) {
      const stripped = raw.replace(/url\("([^"\\]*)"\)/gi, (_,url) => {
        if (sources.length < 4) sources.push(source(url))
        return 'url()'
      })
      for (const m of stripped.matchAll(/(?:repeating-)?(?:radial|linear|conic)-gradient\((?:[^()]|\([^()]*\))*\)/gi)) {
        if (gradients.length === 4) break
        gradients.push(safe(m[0]))
      }
      if (!gradients.length && !sources.length) notes.add('unresolved-background')
    } else notes.add('background-limit')
    return {background:{sources,gradients,size:safe(s.backgroundSize),position:safe(s.backgroundPosition),
      repeat:safe(s.backgroundRepeat),origin:safe(s.backgroundOrigin),clip:safe(s.backgroundClip),
      blend:safe(s.backgroundBlendMode)}}
  }
  function style(s) {
    const result = {position:s.position,zIndex:s.zIndex,backgroundColor:s.backgroundColor, ...paint(s)}
    const defaults = {opacity:'1',mixBlendMode:'normal',borderRadius:'0px',overflow:'visible',boxShadow:'none',
      filter:'none',backdropFilter:'none',transform:'none',translate:'none',rotate:'none',scale:'none',
      clipPath:'none',isolation:'auto',perspective:'none'}
    for (const [k,v] of Object.entries(defaults)) if (s[k] && s[k] !== v) result[k] = safe(s[k])
    if (result.transform || result.rotate || result.scale) result.transformOrigin = safe(s.transformOrigin)
    if (s.maskImage && s.maskImage !== 'none') {
      result.masked = true
      result.mask = {size:safe(s.maskSize),position:safe(s.maskPosition),repeat:safe(s.maskRepeat)}
    }
    if (s.borderStyle !== 'none') result.border = safe(s.border || s.borderTop)
    return result
  }
  function generated(el) {
    const items = []
    for (const which of ['::before','::after']) {
      const s = getComputedStyle(el,which)
      if (s.content === 'none' || s.content === 'normal' || s.display === 'none' || s.visibility !== 'visible' || !Number(s.opacity)) continue
      items.push({which,width:s.width,height:s.height,inset:s.inset,style:style(s)})
    }
    return items
  }
  // Rectangular envelope in document space. Keep the viewport out for full-page probes.
  function clipping(el,r) {
    let clipped = r, complex = false, steps = 0
    for (let p=el; p && p!==document.documentElement; p=p.parentElement) {
      if (++steps>32) {notes.add('ancestor-limit'); complex = true; break}
      const s = getComputedStyle(p)
      if (s.transform !== 'none') {
        const m = new DOMMatrixReadOnly(s.transform)
        if (!m.is2D || m.a<=0 || m.d<=0 || m.b || m.c) complex = true
      }
      if (s.rotate !== 'none' || s.perspective !== 'none' || s.scale.includes('-')) complex = true
      if (s.clipPath!=='none' || s.maskImage!=='none' || s.borderRadius!=='0px') notes.add('nonrectangular-paint')
      if (p===el || p===document.body || (s.overflowX==='visible' && s.overflowY==='visible')) continue
      const pr = p.getBoundingClientRect(), sx = pr.width / (p.offsetWidth || pr.width || 1), sy = pr.height / (p.offsetHeight || pr.height || 1)
      clipped = intersect(clipped,{x:pr.x+p.clientLeft*sx,y:pr.y+p.clientTop*sy,width:p.clientWidth*sx,height:p.clientHeight*sy},
        s.overflowX!=='visible',s.overflowY!=='visible')
    }
    if (complex) notes.add('transformed-envelope')
    return {clipped,complex}
  }
  function offset(input,span) {
    if (/^-?[\d.]+%$/.test(input)) return span*px(input)/100
    if (/^-?[\d.]+px$/.test(input)) return px(input)
    const calc = input.match(/^calc\((-?[\d.]+)% ([-+]) ([\d.]+)px\)$/)
    if (calc) return span*Number(calc[1])/100 + Number(calc[2]+calc[3])
    return NaN
  }
  function fitted(el,s,r,clip,origin,intrinsic) {
    const fit = {mode:s.objectFit,position:safe(s.objectPosition)}
    const {width:iw,height:ih} = intrinsic
    if (!iw || !ih || clip.complex) return fit
    const x0 = px(s.paddingLeft)+px(s.borderLeftWidth), y0 = px(s.paddingTop)+px(s.borderTopWidth)
    const dx = x0+px(s.paddingRight)+px(s.borderRightWidth), dy = y0+px(s.paddingBottom)+px(s.borderBottomWidth)
    const w = px(s.width) - (s.boxSizing==='border-box' ? dx : 0)
    const h = px(s.height) - (s.boxSizing==='border-box' ? dy : 0)
    if (!(w>0 && h>0)) return fit
    const ax = r.width/(w+dx), ay = r.height/(h+dy)
    const content = {x:r.x+x0*ax,y:r.y+y0*ay,width:w*ax,height:h*ay}
    const scale = fit.mode==='cover' ? Math.max(w/iw,h/ih) : fit.mode==='none' ? 1 :
      Math.min(w/iw,h/ih,fit.mode==='scale-down' ? 1 : Infinity)
    const width = fit.mode==='fill' ? w : iw*scale, height = fit.mode==='fill' ? h : ih*scale
    const parts = fit.position.match(/calc\([^)]+\)|[^\s]+/g) || []
    if (parts.length!==2) {notes.add('unresolved-object-position'); return fit}
    const x = offset(parts[0],w-width), y = offset(parts[1],h-height)
    if (!Number.isFinite(x+y)) {notes.add('unresolved-object-position'); return fit}
    const placed = {x:content.x+x*ax,y:content.y+y*ay,width:width*ax,height:height*ay}
    const seen = intersect(intersect(placed,content),clip.clipped)
    fit.placed = box(placed,origin)
    fit.visible = box(seen,origin)
    if (seen.width>0 && seen.height>0) fit.crop = {x:round((seen.x-placed.x)*iw/placed.width),
      y:round((seen.y-placed.y)*ih/placed.height),width:round(seen.width*iw/placed.width),height:round(seen.height*ih/placed.height)}
    return fit
  }
  function vector(el) {
    const vb = el.viewBox?.baseVal, viewBox = vb ? [vb.x,vb.y,vb.width,vb.height].map(round) : []
    const origin = el.getBoundingClientRect(), counts = {}, palette = new Set(), shapes = []
    let n = 0
    const walker = document.createTreeWalker(el, NodeFilter.SHOW_ELEMENT)
    for (let p; (p=walker.nextNode());) {
      if (++n>240) {notes.add('svg-limit');break}
      if (!p.matches('path,rect,circle,ellipse,polygon,polyline,line,text,use,image') ||
          p.closest('defs,clipPath,mask,symbol,pattern') || !visible(p)) continue
      const kind = p.localName, s = getComputedStyle(p), r = p.getBoundingClientRect()
      counts[kind] = (counts[kind]||0)+1
      const [fill,stroke] = [s.fill,s.stroke].map(c => /url\(/i.test(c) ? 'paint-server' : safe(c))
      for (const color of [fill,stroke]) if (color !== 'none' && color !== 'paint-server' && palette.size<8) palette.add(color)
      const shape = {kind,rect:box(r,origin),fill,stroke,strokeWidth:s.strokeWidth,linecap:s.strokeLinecap,
        weight:Math.max(1,r.width)*Math.max(1,r.height)}
      if (kind==='use') {
        const href = p.href?.baseVal
        const ref = href?.startsWith('#') && document.getElementById(href.slice(1))
        if (ref && !ref.closest(privateFields) && ref.viewBox?.baseVal) {
          const b = ref.viewBox.baseVal
          if (b.width>0 && b.height>0) shape.symbolViewBox=[b.x,b.y,b.width,b.height].map(round)
        } else notes.add('unresolved-svg-reference')
      }
      shapes.push(shape)
    }
    const aspect = el.getAttribute('preserveAspectRatio')?.trim()
    return {viewBox:viewBox[2] && viewBox[3] ? viewBox : null,
      aspect:/^(?:none|x(?:Min|Mid|Max)Y(?:Min|Mid|Max)(?:\s+(?:meet|slice))?)$/.test(aspect) ? aspect : 'xMidYMid meet',
      counts,palette:[...palette],shapes:shapes.sort((a,b)=>b.weight-a.weight).slice(0,6).map(({weight,...rest})=>rest)}
  }
  const fallback = {img:'按固有比例和裁切框替换授权图',video:'静帧占位，另测播放阶段',svg:'按视框、色板和主形重绘或换授权图',
    canvas:'按画布比例重绘，另测动态帧',iframe:'保留窗口，不展开内页',background:'保留底色、渐变及焦点',text:'按字号与行框重排',
    panel:'保留遮挡和层叠',root:'保留外框与裁切'}
  function measure({el,s,r,kind,pseudo,order},origin,id) {
    const clip = clipping(el,r)
    const layer = {id,kind,tag:el.localName,order,rect:box(r,origin),visibleRect:box(clip.clipped,origin),
      style:style(s),fallback:fallback[kind]}
    if (pseudo.length) layer.pseudo = pseudo
    if (kind==='text') Object.assign(layer.style,{color:s.color,fontSize:s.fontSize,fontWeight:s.fontWeight,lineHeight:s.lineHeight})
    if (kind==='svg') layer.svg = vector(el)
    if (['img','video','canvas'].includes(kind)) {
      const width = el.naturalWidth ?? el.videoWidth ?? el.width, height = el.naturalHeight ?? el.videoHeight ?? el.height
      layer.intrinsic = {width,height,ratio:width && height ? round(width/height) : null}
      layer.fit = fitted(el,s,r,clip,origin,layer.intrinsic)
      if (!width || !height) notes.add('missing-intrinsic')
    }
    if (kind==='img'||kind==='video') layer.source = source(el.currentSrc || el.getAttribute('src'))
    if (kind==='video') {layer.poster = source(el.poster);layer.time = round(el.currentTime);layer.paused = el.paused}
    if (kind==='background') layer.source = layer.style.background.sources[0]
    const animations = el.getAnimations().slice(0,3)
    if (animations.length) layer.animations = animations.map(a => ({state:a.playState,
      timeMs:Number.isFinite(a.currentTime) ? round(a.currentTime) : null,progress:a.effect?.getComputedTiming().progress ?? null}))
    return layer
  }
  function sample(el,selector,index,id) {
    const r = el.getBoundingClientRect(), candidates = []
    let scanned = 0
    function consider(p) {
      const s = getComputedStyle(p), b = p.getBoundingClientRect()
      if (!b.width || !b.height || !visible(p)) return
      const pseudo = p.matches(media) ? [] : generated(p)
      const hasText = Array.prototype.slice.call(p.childNodes,0,16).some(n=>n.nodeType===3 && n.data.slice(0,100).trim())
      const kind = p.matches(media) ? p.localName : s.backgroundImage!=='none' ? 'background' :
        p===el ? 'root' : hasText || p.matches('h1,h2,h3,h4,p,figcaption,blockquote,[role="heading"]') ? 'text' :
        pseudo.length || ['absolute','fixed','sticky'].includes(s.position) || s.transform!=='none' ||
        s.maskImage!=='none' || s.backgroundColor!=='rgba(0, 0, 0, 0)' || s.borderStyle!=='none' || s.overflow!=='visible' ? 'panel' : null
      if (!kind) return
      const area = b.width*b.height/(r.width*r.height)
      const score = p===el ? Infinity : (p.matches(media) || kind==='background' ? 0.3 : pseudo.length ? 0.2 : 0)+Math.min(1,Math.sqrt(area))
      candidates.push({el:p,s,r:b,kind,pseudo,score,order:scanned})
    }
    consider(el)
    const walker = document.createTreeWalker(el, NodeFilter.SHOW_ELEMENT, {
      acceptNode(p) {return p.matches(privateFields+',svg *,script,style,template,noscript') ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT}
    })
    if (!el.matches(media)) for (let p; (p=walker.nextNode());) {
      if (++scanned>440) {notes.add('descendant-limit');break}
      consider(p)
    }
    const ranked=candidates.sort((a,b)=>b.score-a.score)
    // On a dense DOM demo, several wrappers may cover exactly the same box.
    // Keep a representative of each medium and text before filling with repeated chrome.
    let summaryOrder
    if (ranked.length>18) {
      const pick=new Set([ranked[0]]), used=new Set()
      const signature=p=>p.kind==='panel' ? [p.kind,p.r.x,p.r.y,p.r.width,p.r.height].map(v=>typeof v==='number'?Math.round(v):v).join('/') :
        [p.kind,Math.round(p.r.width/4),Math.round(p.r.height/4)].join('/')
      const take=p=>{if(p){pick.add(p);used.add(signature(p))}}
      for(const kind of ['background','img','video','canvas','iframe','text','svg'])
        take(ranked.find(p=>p.kind===kind && p.el!==el))
      for(const p of ranked) if(!used.has(signature(p)))take(p)
      for(const p of ranked)take(p)
      ranked.splice(0,ranked.length,...pick)
      summaryOrder=new Set(ranked.slice(0,8).map(p=>p.order))
    }
    const shortlist = ranked.slice(0,18).sort((a,b)=>a.order-b.order)
    const layers = shortlist.map((p,i)=>measure(p,r,id+'.'+(i+1)))
    if (candidates.length>layers.length) notes.add('layer-limit')
    const summaryIds=summaryOrder ? layers.filter(l=>summaryOrder.has(l.order)).map(l=>l.id) : undefined
    return {id,selector,index,rect:box(r),layers,summaryIds,truncated:scanned>440 || candidates.length>layers.length}
  }
  const explicit = selectors.length>0
  const inputs = explicit ? selectors.slice(0,12) : [media+',figure,[role="img"]']
  if (selectors.length>12) notes.add('selector-limit')
  const groups = [], seen = new Set()
  for (const [si,selector] of inputs.entries()) {
    let matches
    try { matches = document.querySelectorAll(selector) } catch {notes.add('invalid-selector-'+(si+1));continue}
    const group = []
    for (let i=0; i<Math.min(matches.length,400);i++) {
      const el = matches[i]
      if (seen.has(el) || !visible(el)) continue
      const r = el.getBoundingClientRect()
      if (!r.width || !r.height || (!explicit && r.width*r.height<1600)) continue
      const label = /^[\w.#> :,+~()*-]{1,150}$/.test(selector) && !/[\d]{12,}|[a-z0-9_-]{36,}/i.test(selector) ? selector : '[selector-'+(si+1)+']'
      group.push({el,label,i,id:'v'+(si+1)+'-'+(i+1),area:r.width*r.height})
      seen.add(el)
    }
    if (matches.length>400) notes.add('match-limit')
    if (!group.length && explicit) notes.add('no-visible-match-'+(si+1))
    if (!explicit) group.sort((a,b)=>b.area-a.area)
    groups.push(group)
  }
  // Give each selector one slot before taking additional matches from earlier selectors.
  for (let i=0; groups.some(g=>g.length>i); i++) {
    for (const g of groups) {
      if (!g[i]) continue
      if (targets.length===12) {notes.add('target-limit');break}
      const {el,label,i:index,id} = g[i]
      targets.push(sample(el,label,index,id))
    }
    if (notes.has('target-limit')) break
  }
  return {viewport:{width:innerWidth,height:innerHeight},targets,notes:[...notes]}
}

// Emit only measured values and fixed labels. No URLs, raw selectors or page strings in Markdown.
export function visualTable(report) {
  const number = n => Number.isFinite(n) ? Math.round(n*100)/100 : '–'
  const rect = r => r ? [number(r.x),number(r.y)].join(',')+' · '+number(r.width)+'×'+number(r.height) : '–'
  const label = s => /^[a-z0-9.%-]+$/i.test(s) ? s : '–'
  const rows = []
  for (const t of report.targets) {
    const selected=t.summaryIds?t.layers.filter(l=>t.summaryIds.includes(l.id)):t.layers
    for (const [i,l] of selected.slice(0,8).entries()) {
      const hints = []
      if (l.fit) {
        hints.push(label(l.fit.mode))
        if (/^[0-9%px. -]+$/.test(l.fit.position)) hints.push(l.fit.position)
        if (l.fit.crop) hints.push('源区 '+rect(l.fit.crop))
      }
      if (l.svg?.viewBox) hints.push('视框 '+l.svg.viewBox.map(number).join(' '))
      if (l.style.background) {
        const bg = l.style.background
        hints.push('渐变 '+bg.gradients.length+' 层，图片 '+bg.sources.length+' 层')
        const positions=bg.position?.split(/,\s*/).slice(0,4)??[]
        const sizes=bg.size?.split(/,\s*/).slice(0,4)??[]
        if(positions.length && positions.every(p=>/^[0-9%px. -]+$/.test(p))) hints.push('背景位 '+[...new Set(positions)].join(' / '))
        if(sizes.length && sizes.every(p=>/^(?:cover|contain|auto|[0-9%px. -]+)$/.test(p))) hints.push('背景尺寸 '+[...new Set(sizes)].join(' / '))
      }
      if (l.style.zIndex!=='auto') hints.push('z '+label(l.style.zIndex))
      if (l.style.masked || l.style.clipPath) hints.push('遮罩/裁剪')
      if (l.style.transform) hints.push('变换')
      if (l.pseudo?.length) hints.push('伪元素 '+l.pseudo.length)
      if (l.animations?.length) hints.push('动画采样')
      if (i===0 && (t.truncated || t.layers.length>8)) hints.push('节选')
      rows.push('| '+[number(report.viewport.width),label(l.id),label(l.kind),i===0 ? '文档 '+rect(t.rect) : rect(l.rect),
        rect(l.visibleRect)===rect(l.rect) ? '完整' : rect(l.visibleRect),hints.join('，')||'–'].join(' | ')+' |')
    }
  }
  if (!rows.length) return ''
  return ['| 视口宽 | 图层 | 类型 | x,y · 宽×高 | 溢出裁切后局部框 | 构图 |','| --- | --- | --- | --- | --- | --- |',...rows].join('\n')+'\n'
}
