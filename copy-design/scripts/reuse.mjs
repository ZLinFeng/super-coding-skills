import { reviewSystem } from "./synthesis.mjs"
// Compare complete combinations before counting pages. Never copy text or selectors
// into this index. Use the sampled strings only to flag a repeated block.
const unique = values => [...new Set(values)]
const dim = /^\d+(?:\.\d+)?px$/
const keys = ['fontFamily','fontSize','fontWeight','lineHeight','letterSpacing','fontStyle','fontVariationSettings']

// Full-page captures include text below the fold. Reject horizontally displaced
// slides, hidden elements and zero-area boxes across every evidence channel.
export function visibleSample(n, viewport) {
  const s = n.css, r = n.rect
  // Screen-reader headings can pass checkVisibility() even when cropped to
  // nothing. Do not drop one-pixel rules or visible decorative borders.
  if (n.text && r?.width<=1 && r.height<=1 &&
      (s?.clipPath==='inset(50%)' || (s?.position==='absolute' && s?.overflow==='hidden'))) return false
  return !!s && r?.width > 0 && r.height > 0 &&
    !(r.x >= viewport?.width || r.x + r.width <= 0) &&
    Number(s.opacity)!==0 && s.display!=='none' && !['hidden','collapse'].includes(s.visibility)
}

// Older captures have no DOM scope. Look for a content ancestor of a nested header
// in the recorded path, otherwise leave ambiguous header/footer samples in the shell.
export function surfaceFor(region) {
  if (!region) return 'unknown'
  if (region.scope === 'demo' || region.kind === 'demo') return 'demo'
  if (region.scope === 'content') return 'content'
  const shell = ['header','nav','footer'].includes(region.kind)
  if (region.scope === 'shell') return shell ? region.kind : 'shell'
  const path = (region.selector ?? '').split(' > ').map(s=>s.split(':')[0])
  for (const tag of path.slice(0,-1)) {
    if (['header','footer','nav'].includes(tag)) return 'shell'
    if (['main','article','section'].includes(tag)) break
  }
  if (region.kind !== 'nav' && path.slice(0,-1).some(tag=>['main','article','section'].includes(tag))) return 'content'
  return shell ? region.kind : 'content'
}

function roleOf(n) {
  if (n.category === 'heading') return /^h[1-6]$/.test(n.tag) ? n.tag : 'heading'
  if (n.tag === 'label' || n.tag === 'small') return n.tag
  if (n.category === 'control' || n.role === 'button') return 'action'
  if (n.category === 'link') {
    const bg = n.css.backgroundColor
    const painted = bg && !/^(?:transparent|rgba\([^)]*,\s*0\)|#0000)$/i.test(bg)
    return painted && n.rect.height >= parseFloat(n.css.fontSize) * 1.5 ? 'action' : 'link'
  }
  if (n.tag === 'p' || n.tag === 'blockquote') return 'paragraph'
  return 'other'
}

function evidence(samples) {
  const pages = new Set(), texts = new Map()
  for (const s of samples) {
    pages.add(s.page)
    if (!texts.has(s.text)) texts.set(s.text,new Set())
    texts.get(s.text).add(s.page)
  }
  if (pages.size < 2) return {support:'local'}
  // Find a sampled text absent on at least one route. Otherwise the whole set
  // may be one repeated template, regardless of order or count.
  const witness = samples.find(s=>texts.get(s.text).size < pages.size)
  return {support:witness ? 'crossPage' : 'repeatedBlock',witness}
}

export function buildReuse(samples) {
  const groups = new Map(), review = [], roles = new Map(), frames = new Map()
  for (const [page,{data}] of samples.entries()) {
    const regions = new Map(data.regions.map(r=>[r.id,r]))
    for (const [node,n] of data.nodes.entries()) {
      const s = n.css
      const surface = surfaceFor(regions.get(n.region))
      if (n.embedded || surface==='demo' || !visibleSample(n,data.viewport)) continue
      // Keep shell geometry separate from typography. Full document height
      // depends on content length, so compare height only for bars.
      const tag = ({banner:'header',navigation:'nav',main:'main'})[n.role] ?? n.tag
      if (['header','nav','main'].includes(tag)) {
        const frame = {tag,surface,width:n.rect.width,maxWidth:s.maxWidth ?? 'none',
          padding:s.padding ?? '0px',position:s.position ?? 'static'}
        if (tag!=='main') frame.height=n.rect.height
        const key = JSON.stringify(frame)
        if (!frames.has(key)) frames.set(key,{...frame,examples:[]})
        const examples = frames.get(key).examples
        if (examples.at(-1)?.page!==page) examples.push({page,node})
      }
      if (!n.text?.trim() || surface !== 'content' ||
          !['content','link','control','heading'].includes(n.category)) continue
      const role = roleOf(n)
      const reason = n.textSource==='descendant' ? 'descendant' :
        !dim.test(s.fontSize) || !dim.test(s.lineHeight) || !/^\d+(\.\d+)?$/.test(s.fontWeight) ||
        !s.fontFamily || /已省略|…/.test(s.fontFamily) ? 'incomplete' :
        (n.category==='link' || n.category==='control') && n.text.includes('\n') &&
        n.rect.height > parseFloat(s.lineHeight)*2 ? 'container' : null
      if (reason) {
        review.push({page,node,role,reason})
        continue
      }
      const style = Object.fromEntries(keys.map(k=>[k,s[k] ?? 'normal']))
      const key = JSON.stringify(style)
      if (!groups.has(key)) groups.set(key,{style,uses:[]})
      groups.get(key).uses.push({page,node,role,text:n.text.replace(/\s+/g,' '),color:s.color})
    }
  }
  const typography = []
  for (const {style,uses} of groups.values()) {
    const id = 't'+(typography.length+1)
    const contexts = []
    for (const role of unique(uses.map(s=>s.role))) {
      const rows = uses.filter(s=>s.role===role)
      const examples = []
      for (const {page,node,color} of rows) {
        if (!examples.some(e=>e.page===page && e.color===color)) examples.push({page,node,color})
      }
      const {support,witness} = evidence(rows)
      // The first example may be the same CTA on every page.
      if (witness && !examples.some(e=>e.page===witness.page && e.node===witness.node)) {
        const {page,node,color}=witness
        examples.push({page,node,color})
      }
      contexts.push({role,support,occurrences:rows.length,examples})
      if (!roles.has(role)) roles.set(role,[])
      roles.get(role).push({id,style})
    }
    const pageCount = unique(uses.map(s=>s.page)).length
    const support = contexts.some(c=>c.support==='crossPage' && c.role!=='other') ? 'crossPage' :
      pageCount===1 ? 'local' : contexts.some(c=>c.support==='repeatedBlock') ? 'repeatedBlock' : 'sharedValue'
    typography.push({id,style,support,pageCount,contexts})
  }
  // Dimensions that vary within one role should be reviewed together. Do not
  // manufacture a scale by mixing values from different variants.
  const families = []
  for (const [role,rows] of roles) {
    if (rows.length < 2 || role==='other') continue
    const fixed = {}, changes = []
    for (const key of keys) {
      const values = unique(rows.map(r=>r.style[key]))
      if (values.length===1) fixed[key]=values[0]
      else changes.push(key)
    }
    families.push({role,fixed,changes,variants:rows.map(r=>r.id)})
  }
  return {typography,families,frames:[...frames.values()],review}
}

// This checks whether one token supplies the measured metrics. Family aliases,
// glyph fallback, tracking, paint and semantic fit still require inspection.
function metricKey(t) {
  if (!dim.test(t.fontSize) || !(Number(t.fontWeight)>0)) return
  const size = parseFloat(t.fontSize)
  const line = dim.test(t.lineHeight) ? parseFloat(t.lineHeight) :
    typeof t.lineHeight === 'number' ? size*t.lineHeight : NaN
  if (size>0 && line>0 && Number.isFinite(line)) return [size,Number(t.fontWeight),line.toFixed(2)].join('/')
}

export function reviewReuse(patterns, tokens) {
  const candidates = patterns.reuse?.typography
  if (!Array.isArray(candidates)) throw Error('Expected patterns.json with reuse.typography. Rebuild it with compare.mjs.')
  const names = new Map(), unmeasured = []
  function visit(group, prefix) {
    for (const [name,t] of Object.entries(group)) {
      const path = prefix + name
      if (!t || typeof t!=='object') { unmeasured.push(path); continue }
      if (!('fontSize' in t || 'fontFamily' in t || 'lineHeight' in t)) {
        visit(t,path+'.')
        continue
      }
      const key = metricKey(t)
      if (!key) { unmeasured.push(path); continue }
      if (!names.has(key)) names.set(key,[])
      names.get(key).push(path)
    }
  }
  visit(tokens.typography ?? {},'typography.')
  const matched = [], missing = [], unboundActions = [], byMetrics = new Map()
  for (const {id,style,support,contexts} of candidates) {
    if (support!=='crossPage') continue
    const metrics = metricKey(style)
    const roles = contexts.filter(c=>c.support==='crossPage' && c.role!=='other').map(c=>c.role)
    const paths = names.get(metrics)
    if (!paths) {
      missing.push({id,metrics,roles})
      continue
    }
    const bindings = Object.entries(tokens.components ?? {}).filter(([,c])=>
      paths.some(path=>c?.typography==='{'+path+'}')).map(([name])=>name)
    matched.push({id,metrics,roles,paths,bindings})
    if (!byMetrics.has(metrics)) byMetrics.set(metrics,{metrics,ids:[],paths})
    byMetrics.get(metrics).ids.push(id)
    if (roles.includes('action') && !bindings.length) unboundActions.push(id)
  }
  const ambiguousMetrics = [...byMetrics.values()].filter(g=>g.ids.length>1 || g.paths.length>1)
  return {expected:matched.length+missing.length,matched,missing,unboundActions,unmeasured,ambiguousMetrics,system:reviewSystem(patterns,tokens)}
}
