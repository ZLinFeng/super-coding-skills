// Compare a proposed selection with earlier, independent captures. Only cancel
// retirements. Never invent a declaration or read a path embedded in a capture.
import {readFileSync,realpathSync} from 'node:fs'
import {pathToFileURL} from 'node:url'
import {createRequire} from 'node:module'
import {resolve} from 'node:path'
import {surfaceFor,visibleSample} from './reuse.mjs'
import {selectRules} from './select.mjs'

function metrics(t) {
  if(!/^\d+(\.\d+)?px$/.test(t?.fontSize)) return
  const size=parseFloat(t.fontSize),weight=Number(t.fontWeight)
  const line=typeof t.lineHeight==='number'?size*t.lineHeight:
    /^\d+(\.\d+)?px$/.test(t.lineHeight)?parseFloat(t.lineHeight):NaN
  if([size,weight,line].every(n=>n>0 && Number.isFinite(n)))return [size,weight,+line.toFixed(2)].join('/')
}
function color(v) {
  if(/^#[\da-f]{6}$/i.test(v))return v.toUpperCase()
  const m=/^rgba?\((\d+),\s*(\d+),\s*(\d+)(?:,\s*[\d.]+)?\)$/.exec(v)
  if(m && m.slice(1).every(n=>+n<=255))return '#'+m.slice(1).map(n=>(+n).toString(16).padStart(2,'0')).join('').toUpperCase()
}
const add=(map,value,path)=>{
  if(value==null) return
  if(!map.has(value))map.set(value,[])
  map.get(value).push(path)
}
function declared(tokens) {
  const inks=new Map(),sizes=new Map(),styles=new Map(),bindings=new Map(),uses=new Map()
  for(const [name,c] of Object.entries(tokens.colors??{}))add(inks,color(c),'colors.'+name)
  for(const [name,t] of Object.entries(tokens.typography??{})) {
    const value=metrics(t)
    if(!value)continue
    add(styles,value,'typography.'+name)
    add(sizes,value.split('/')[0],'typography.'+name)
  }
  const token=(v,group)=>typeof v==='string' && v.startsWith('{'+group+'.') && v.endsWith('}') ?
    tokens[group]?.[v.slice(group.length+2,-1)] : v
  for(const [name,c] of Object.entries(tokens.components??{})) {
    const ink=color(token(c?.textColor,'colors'))
    const style=metrics(token(c?.typography,'typography'))
    if(ink)add(uses,ink,'components.'+name)
    if(ink && style)add(bindings,ink+'|'+style,'components.'+name)
  }
  return {bindings,styles,sizes,inks,uses}
}

export function guardRegression(patterns,source,plan,captures) {
  const original=declared(source),decisions=structuredClone(plan)
  const restored=[],unresolved=[],measurements=[]
  if(!captures.length) throw Error('Supply earlier captures, separate from the final test.')
  const normalize=url=>{const u=new URL(url);return u.origin+u.pathname.replace(/\/$/,'')}
  const sources=new Set(patterns.pages.map(p=>normalize(p.url)))
  const origins=new Set(patterns.pages.map(p=>new URL(p.url).origin))
  for(const [page,d] of captures.entries()) {
    const url=normalize(d.meta.url)
    if(sources.has(url) || !origins.has(new URL(url).origin) || d.meta.status!==200 || d.meta.action ||
        d.readiness?.missingStyles!==0)throw Error('Duplicate, foreign or unusable regression page '+page)
    sources.add(url)
    const regions=new Map(d.regions.map(r=>[r.id,r]))
    let accepted=0
    for(const [node,n] of d.nodes.entries()) {
      const region=regions.get(n.region)
      if(!/^(h[1-6]|p|a|button)$/.test(n.tag) || !n.text?.trim() || /[\r\n]/.test(n.text) ||
        n.embedded || n.textSource==='descendant' || region?.kind==='aside' ||
        surfaceFor(region)!=='content' || !visibleSample(n,d.viewport) || n.rect.x<0)continue
      const style=metrics(n.css),ink=color(n.css.color)
      if(!style || !ink) unresolved.push({page,node,reason:!style?'metrics':'paint'})
      if(!style)continue
      measurements.push({page,node,styles:style,sizes:style.split('/')[0],inks:ink,bindings:ink && ink+'|'+style})
      accepted++
    }
    if(!accepted)throw Error('No measurable content on regression page '+page)
  }
  function restore(path,why) {
    if(!Object.hasOwn(decisions.retire??{},path))return
    delete decisions.retire[path]
    const {page,node,field,value}=why
    ;(decisions.keep??={})[path]='回归页 '+page+' 的节点 '+node+' 仍用到 '+value+'，保留原稿对应规则'
    restored.push({path,page,node,field,value})
    const [group,name]=path.split('.')
    for(const m of JSON.stringify(source[group][name]).matchAll(/\{([\w.-]+)\}/g))restore(m[1],why)
  }
  let selected=selectRules(patterns,source,decisions)
  // Start with joint bindings so their dependencies can satisfy later checks.
  for(const field of ['bindings','styles','inks','sizes']) {
    const active=declared(selected.tokens)[field]
    for(const {page,node,[field]:value} of measurements) {
      if(active.has(value)||!original[field].has(value))continue
      const path=original[field].get(value).find(p=>Object.hasOwn(decisions.retire??{},p))
      if(!path)throw Error('Cannot recover '+field+' '+value)
      const why={page,node,field,value}
      restore(path,why)
      if(field==='inks') {
        const role=original.uses.get(value)?.find(p=>Object.hasOwn(decisions.retire??{},p))
        if(role) restore(role,why)
      }
      active.set(value,[path])
    }
    selected=selectRules(patterns,source,decisions)
  }
  const remaining=declared(selected.tokens)
  for(const m of measurements) for(const k of ['bindings','styles','inks','sizes']) {
    if(original[k].has(m[k]) && !remaining[k].has(m[k]))throw Error('Unresolved loss: '+k)
  }
  return {decisions,restored,unresolved,eligible:measurements.length}
}

if(process.argv[1] && process.argv[1]!=='-' && pathToFileURL(realpathSync(process.argv[1])).href===import.meta.url) {
  try {
    const [index,doc,plan,...files]=process.argv.slice(2)
    if(!files.length) throw Error('Usage: node regression.mjs patterns.json DESIGN.md plan.json prior-page.json [...]')
    const json=p=>JSON.parse(readFileSync(p,'utf8'))
    const front=readFileSync(doc,'utf8').match(/^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/)
    if(!front)throw Error('Missing front matter.')
    const source=createRequire(resolve(doc))('yaml').parse(front[1])
    console.log(JSON.stringify(guardRegression(json(index),source,json(plan),files.map(json)),null,2))
  } catch(e) {console.error(e.message);process.exitCode=2}
}
