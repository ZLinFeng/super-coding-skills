// Browser inventory. No downloads, response bodies, SVG markup, font bytes or signed URLs.
export function inventoryMedia() {
  const entries = [], limitations = new Set()
  const nodes = document.querySelectorAll('body,body *')
  function source(raw) {
    if (!raw) return ''
    try {
      const u = new URL(raw, document.baseURI)
      if (/^https?:$/.test(u.protocol)) {
        if (u.search || u.hash) limitations.add('URL 参数和片段已去除，同路径可能含多种变体。')
        const path=u.pathname.split('/').map((s,i,parts)=>/%|@|[0-9]{12,}|[a-z0-9_-]{36,}|^(?:token|private|auth|session)[-=]/i.test(s) ||
          /^(?:token|private|auth|session)$/i.test(parts[i-1])?'[redacted]':s).join('/')
        return u.origin + (path.length>220?'/[redacted]':path)
      }
    } catch {}
    return '[inline]'
  }
  for (let i=0; i<nodes.length; i++) {
    if (i>=4500 || entries.length>=300) { limitations.add('节点或素材样本达到上限。'); break }
    const el=nodes[i]
    if (el.closest('svg') && el.localName!=='svg' || el.closest('template,script,style,[contenteditable],textarea,select,option,input,[data-private],[data-sensitive],[role=textbox],[role=searchbox]')) continue
    const r=el.getBoundingClientRect()
    if (r.width<2||r.height<2||!el.checkVisibility({checkOpacity:true,checkVisibilityCSS:true})) continue
    const media = ['img','svg','canvas','video'].includes(el.localName)
    const add=(kind,url,css,extra={})=>{
      entries.push({kind,source:source(url),node:i+1,display:[r.width,r.height].map(v=>Math.round(v*100)/100),
        placement:css?[css.backgroundPosition,css.backgroundSize,css.backgroundRepeat]:undefined,...extra})
    }
    if (media) {
      const s=getComputedStyle(el)
      add(el.localName,el.currentSrc||el.getAttribute('src'),null,{
        intrinsic:[el.naturalWidth??el.videoWidth??el.width,el.naturalHeight??el.videoHeight??el.height].map(n=>Number.isFinite(n)?n:null),
        objectFit:s.objectFit,objectPosition:s.objectPosition})
      if (el.poster) add('poster',el.poster)
    }
    for (const pseudo of [null,'::before','::after']) {
      const s=getComputedStyle(el,pseudo)
      if (pseudo && (['normal','none'].includes(s.content)||s.display==='none')) continue
      for (const [kind,css] of [['background',s.backgroundImage],['mask',s.maskImage],['content',s.content]]) {
        if (!css?.includes('url(')) continue
        for (const m of css.matchAll(/url\("([^"]+)"\)/g)) {
          add(kind,m[1],kind==='background'?s:null,{pseudo:pseudo??undefined,...(kind==='mask'?{placement:[s.maskPosition,s.maskSize,s.maskRepeat]}:{})})
          if (entries.length>=300) break
        }
      }
    }
  }
  return {entries:entries.slice(0,300), limitations:[...limitations]}
}

export function makeInventory(records) {
  const byKey=new Map(), limitations=new Set()
  const add=(key,kind,source,width,detail)=>{
    if (!byKey.has(key)) byKey.set(key,{id:'asset-'+(byKey.size+1),kind,source,status:'observed',uses:[]})
    const entry=byKey.get(key)
    if (entry.uses.filter(use=>use.width===width).length<32) entry.uses.push({width,...detail})
    else limitations.add('同一宽度下重复使用的素材仅保留前 32 个位置。')
  }
  for(const record of records) {
    const width=record.meta.requestedViewport.width
    const catalog=record.afterScroll?.inventory
    for(const note of catalog?.limitations??[]) limitations.add(note)
    for(const {kind,source,...detail} of catalog?.entries??[]) {
      // Inline shapes are not interchangeable. Their index is only meaningful in a single sample.
      const id=source.startsWith('http')?kind+' '+source:[kind,width,detail.node,detail.pseudo].join(' ')
      add(id,kind,source,width,detail)
    }
    const seen=new Set()
    for(const node of record.nodes) for(const f of node.renderedFonts??[]) {
      const name=f.postScriptName || f.familyName
      if(!name || seen.has(name))continue
      seen.add(name)
      add('font '+name,'font',name,width,{family:f.familyName,webFont:f.isCustomFont})
    }
  }
  return {version:1,items:[...byKey.values()],limitations:[...limitations]}
}

export function assetRows(manifest) {
  if(manifest.version!==1||!Array.isArray(manifest.items)) throw Error('Invalid asset inventory')
  return manifest.items.map(item=>{
    if(!/^asset-[1-9]\d*$/.test(item.id)||!['img','background','poster','mask','svg','video','canvas','content','font'].includes(item.kind)) throw Error('Invalid asset entry')
    const placed=item.uses.map(use=>use.display?.map(n=>Number.isFinite(n)?n:'?').join('×')).filter(Boolean)
    const sizes=[...new Set(placed)]
    if(!['observed','supplied'].includes(item.status)) throw Error('Invalid handoff status')
    return [item.id,item.kind,sizes.slice(0,3).join(' / ')+(sizes.length>3?' …':'')||'–',item.status==='supplied'?'已附文件':'仅测量']
  })
}

export function assetTable(report) {
  const rows=assetRows(report)
  return rows.length?['| 素材 | 类型 | 显示尺寸样本 | 交付 |','| --- | --- | --- | --- |',...rows.map(c=>'| '+c.join(' | ')+' |')].join('\n')+'\n':''
}
