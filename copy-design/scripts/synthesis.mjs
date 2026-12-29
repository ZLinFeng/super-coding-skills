// Derive review candidates from compare.mjs, without fetching any referenced files.
import {readFileSync,realpathSync} from 'node:fs'
import {pathToFileURL} from 'node:url'
import {detectTemplates} from './templates.mjs'

function solid(value) {
  if (typeof value!=='string') return
  let hex=value.match(/^#([0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/i)?.[1]
  if (hex) {
    hex=hex.toUpperCase()
    if (hex.length<=4) hex=[...hex].map(x=>x+x).join('')
    if (hex.length===6 || hex.endsWith('FF')) return '#'+hex.slice(0,6)
  }
  const rgb=value.match(/^rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)(?:\s*,\s*(?:1(?:\.0+)?|100%))?\s*\)$/i)
  if (rgb && rgb.slice(1).every(c=>Number(c)<=255))
    return '#'+rgb.slice(1).map(c=>Number(c).toString(16).padStart(2,'0')).join('').toUpperCase()
}

function indexPaint(patterns) {
  const palette=[], foreground=new Map()
  for (const {value,uses} of patterns.colorUsage?.colors??[]) {
    const rows=[]
    for (const {surface,role,property,background,review,examples} of uses) {
      if (surface!=='content') continue
      const refs=examples.map(({page,node})=>({page,node}))
      rows.push({role,property,background,review,examples:refs})
      if (property==='color') for (const {page,node} of refs)
        foreground.set(page+'/'+node,{background,review})
    }
    if (rows.length) palette.push({value,hex:solid(value),uses:rows})
  }
  return {palette,foreground}
}

export function synthesize(patterns) {
  const {pages,reuse}=patterns
  if (!Array.isArray(pages) || !Array.isArray(reuse?.typography))
    throw Error('Expected pages and reuse.typography from compare.mjs.')
  const templates=detectTemplates(reuse,pages.length)
  const {palette,foreground}=indexPaint(patterns)
  const combinations=[],review=[]
  for (const {id,style,contexts} of reuse.typography) for (const context of contexts) {
    const {role,support,examples}=context
    if (role==='other') continue
    const byColor=new Map()
    for (const {page,node,color} of examples) {
      const ink=solid(color)
      // colorUsage and reuse independently retain a subset of witnesses.
      // Only join exact node references. Missing paint context stays unknown.
      const paint=foreground.get(page+'/'+node)
      const flags=paint ? paint.review??[] : ['unverifiedSurface']
      if (!ink || flags.some(f=>['alpha','image','opacity'].includes(f))) {
        review.push({id,role,page,node,color,flags:ink?flags:[...flags,'unresolvedInk']})
        continue
      }
      if (!byColor.has(ink)) byColor.set(ink,[])
      byColor.get(ink).push({page,node,background:paint?.background,flags})
    }
    for (const [ink,refs] of byColor) {
      const pages=[...new Set(refs.map(e=>e.page))]
      const scope=pages.length<2 ? 'local' : support==='crossPage' ? 'candidate' : support
      const within=templates.groups.filter(g=>g.pages.filter(p=>pages.includes(p)).length>=2)
      const conflicts=templates.pairs.filter(p=>(p.status==='different' || p.evidence.filter(e=>e.status==='different').length>=2) && p.pages.every(i=>pages.includes(i)))
      combinations.push({id,role,ink,scope,style,pages,within:within.map(g=>g.pages.filter(p=>pages.includes(p))),
        conflicts:conflicts.map(p=>p.pages),examples:refs})
    }
  }
  return {templates,palette,combinations,review}
}

function resolveToken(value,tokens) {
  const seen=new Set()
  while (typeof value==='string') {
    const path=value.match(/^\{([^{}]+)\}$/)?.[1]
    if (!path) return value
    if (seen.has(path)) return
    seen.add(path)
    value=tokens
    for (const part of path.split('.')) {
      if (!value || typeof value!=='object' || !Object.hasOwn(value,part)) return
      value=value[part]
    }
  }
  return value
}
function metricKey(t,resolve) {
  const px=v=>/^\d+(?:\.\d+)?px$/.test(v) ? parseFloat(v) : NaN
  const size=px(resolve(t?.fontSize)), weight=Number(resolve(t?.fontWeight))
  const h=resolve(t?.lineHeight), line=typeof h==='number'? h*size : px(h)
  if ([size,weight,line].every(n=>Number.isFinite(n) && n>0)) return [size,weight,line.toFixed(2)].join('/')
}

// Numeric coverage is weaker than semantic agreement. Do not infer a component
// from two independent token hits, or silently substitute a background color.
export function reviewSystem(patterns,tokens) {
  if (!Array.isArray(patterns.pages)) return {status:'noPageIndex'}
  const {templates,combinations,review}=synthesize(patterns)
  const resolve=v=>resolveToken(v,tokens)
  const palette=new Set(),components=[],unresolved=[]
  function visit(group,path,colors) {
    for (const [name,value] of Object.entries(group??{})) {
      const key=path+'.'+name
      if (colors) {
        if (value && typeof value==='object') visit(value,key,true)
        else if (solid(resolve(value))) palette.add(solid(resolve(value)))
        continue
      }
      if (!value || typeof value!=='object') continue
      if (!('typography' in value || 'textColor' in value)) {visit(value,key,false);continue}
      const ink=solid(resolve(value.textColor)), style=resolve(value.typography)
      const metrics=metricKey(style,resolve)
      if ((value.textColor && !ink) || (value.typography && !metrics)) unresolved.push(key)
      components.push({key,ink,metrics,style})
    }
  }
  visit(tokens.colors,'colors',true)
  visit(tokens.components,'components',false)
  const matched=[],missing=[],manual=[]
  for (const {id,role,ink,style,scope,pages,conflicts} of combinations) {
    if (scope!=='candidate') continue
    const metrics=metricKey(style,v=>v)
    const row={id,role,ink,metrics,pages}
    if (conflicts.length || !metrics) {manual.push({...row,conflicts});continue}
    const fg=components.filter(c=>c.ink===ink)
    const hits=fg.filter(c=>c.metrics===metrics)
    if (hits.length) matched.push({...row,components:hits.map(c=>c.key)})
    else missing.push({...row,reason:fg.length?'separateOrMissingType':palette.has(ink)?'noTextBinding':'noColorToken'})
  }
  return {groups:templates.groups,ambiguous:templates.profiles.filter(p=>p.ambiguous).map(p=>p.page),
    expected:matched.length+missing.length,matched,missing,manual,unresolved,
    reviewCount:review.length,localCount:combinations.filter(c=>c.scope==='local').length}
}

if (process.argv[1] && process.argv[1]!=='-' && pathToFileURL(realpathSync(process.argv[1])).href===import.meta.url) {
  try {
    if (process.argv.length!==3) throw Error('Usage: node synthesis.mjs patterns.json')
    console.log(JSON.stringify(synthesize(JSON.parse(readFileSync(process.argv[2],'utf8'))),null,2))
  } catch (error) {console.error(error.message);process.exitCode=2}
}
