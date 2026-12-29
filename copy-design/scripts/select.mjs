// Audit first. A plan can only retire explicitly reviewed items or merge exact
// duplicates. Neither the CLI nor the library writes to the input document.
import {readFileSync,realpathSync} from 'node:fs'
import {createRequire} from 'node:module'
import {resolve} from 'node:path'
import {pathToFileURL} from 'node:url'
import {isDeepStrictEqual} from 'node:util'
import {synthesize} from './synthesis.mjs'

const families=['typography','components','colors']
const text=x=>typeof x==='string' && x.trim().length>0
const ref=/\{([\w.-]+)\}/g
const unique=xs=>[...new Set(xs)]
const decimal=(n,unit='px')=>typeof n==='string' && n.endsWith(unit) && /^-?(?:\d+\.?\d*|\.\d+)$/.test(n.slice(0,-unit.length)) ? parseFloat(n) : NaN
const refs=t=>[...JSON.stringify(t).matchAll(ref)].map(m=>m[1])

function describe(style) {
  if (!style || typeof style!=='object') return
  const size=decimal(style.fontSize),weight=Number(style.fontWeight)
  const line=typeof style.lineHeight==='number'?size*style.lineHeight:decimal(style.lineHeight)
  const tracking=style.letterSpacing??'normal'
  const space=tracking==='normal'?0:tracking.endsWith?.('em')?size*decimal(tracking,'em'):decimal(tracking)
  const name=style.fontFamily?.toString().split(',')[0].trim().replace(/^['"]|['"]$/g,'').toLowerCase()
  if (!name || ![size,weight,line].every(n=>n>0 && Number.isFinite(n)) || !Number.isFinite(space)) return
  const metric=[size,weight,+line.toFixed(2)].join('/')
  return {metric,name,size,line,weight,key:JSON.stringify([metric,name,+space.toFixed(4),style.fontStyle??'normal',style.fontVariationSettings??'normal'])}
}

function exactRef(t,root) {
  if (typeof t!=='string') return t
  const name=t.match(/^\{([\w.-]+)\}$/)?.[1]
  if(!name) return t
  return name.split('.').reduce((o,k)=>o && Object.hasOwn(o,k)?o[k]:undefined,root)
}

// Share measurements only as evidence. Never infer alias equivalence from a
// triplet. Family names, tracking, axes, surface and functional role can differ.
function evidenceFor(type,ink,combinations) {
  const info=describe(type)
  if(!info || (ink!==undefined && !/^#[\da-f]{6}$/i.test(ink))) return {scope:'unknown'}
  const matches=combinations.filter(c=>c.info?.metric===info.metric && (!ink || c.ink===ink.toUpperCase()))
  const full=matches.filter(c=>c.info.key===info.key)
  const pages=unique(matches.flatMap(c=>c.pages)).sort((a,b)=>a-b)
  const scope=full.some(c=>c.scope==='candidate')?'recurring':
    full.some(c=>c.scope==='repeatedBlock')?'block':
    pages.length>1?'sharedMetrics':full.length?'local':pages.length?'checkFont':'unsampled'
  // One-off labels can carry a scaled reading style. Protect the observed
  // original, never manufacture a new exact match or use proximity to score.
  const sameFace=c=>c.info && c.info.name===info.name && c.info.weight===info.weight
  const reading=full.length && combinations.find(c=>c.role==='paragraph' && c.scope==='candidate' && sameFace(c) &&
    info.size>c.info.size && info.size<=c.info.size*1.25 && info.line/info.size>=1.4 &&
    Math.abs(info.line/info.size-c.info.line/c.info.size)<0.005)
  const heading=!ink && !pages.length && combinations.find(c=>/^h[1-6]$/.test(c.role) && sameFace(c) &&
    info.size===c.info.size && Math.abs(info.line-c.info.line)<=0.25)
  const guard=reading?{kind:'readingScale',source:reading.id}:heading?{kind:'headingVariant',source:heading.id}:undefined
  return {scope,pages,...(guard?{guard}:{}),measurement:info.metric+(ink?'|'+ink.toUpperCase():''),roles:unique(full.map(c=>c.role)),styles:unique(full.map(c=>c.id)),
    fullPages:unique(full.flatMap(c=>c.pages)).sort((a,b)=>a-b),
    roleEvidence:full.map(({id,role,scope,pages})=>({id,role,scope,pages})),
    ...(matches.some(c=>c.conflicts.length)?{conflict:true}:{})}
}

export function rankRules(patterns,tokens) {
  if(!tokens || !tokens.components || !tokens.typography) throw Error('Expected DESIGN tokens with typography and components.')
  const {combinations}=synthesize(patterns)
  const observed=combinations.map(c=>({...c,info:describe(c.style)}))
  const rows=[]
  for(const group of families) {
    const previous=[]
    for(const [key,value] of Object.entries(tokens[group]??{})) {
      const path=group+'.'+key
      const row={path}
      const duplicate=previous.find(t=>isDeepStrictEqual(t.value,value))
      if(duplicate) row.identicalTo=duplicate.path
      else previous.push({path,value})
      if(group==='typography') Object.assign(row,evidenceFor(value,undefined,observed))
      if(group==='components') {
        const type=exactRef(value?.typography,tokens)
        const ink=exactRef(value?.textColor,tokens)
        if(type && typeof ink==='string') Object.assign(row,evidenceFor(type,ink,observed))
        else row.scope='unknown'
      }
      if(group==='colors') row.scope='palette'
      row.suggestion=row.identicalTo?'checkDuplicate':row.scope==='recurring' || row.guard?'retain':
        row.scope==='local' || row.scope==='block' ? 'checkScope':'inspect'
      rows.push(row)
    }
  }
  return rows
}

function replaceRefs(object,aliases) {
  if(typeof object==='string') return object.replace(ref,(whole,path)=>aliases.has(path)?'{'+aliases.get(path)+'}':whole)
  if(Array.isArray(object)) return object.map(o=>replaceRefs(o,aliases))
  if(object && typeof object==='object') return Object.fromEntries(Object.entries(object).map(([k,v])=>[k,replaceRefs(v,aliases)]))
  return object
}

// Only flat entries are editable. Nested, inline and unmeasured values are
// retained in the absence of an explicit, documented decision.
export function selectRules(patterns,source,plan={}) {
  const rows=rankRules(patterns,source)
  const byPath=new Map(rows.map(row=>[row.path,row]))
  const actions=new Map(),aliases=new Map()
  for(const key of Object.keys(plan)) if(!['keep','retire','merge'].includes(key)) throw Error('Unknown plan section: '+key)
  function check(path) {
    if(!/^(components|typography|colors)\.[\w-]+$/.test(path) || !byPath.has(path)) throw Error('Unknown or nested token: '+path)
    const [group,name]=path.split('.')
    return source[group][name]
  }
  for(const action of ['keep','retire','merge']) for(const [path,decision] of Object.entries(plan[action]??{})) {
    const from=check(path)
    if(actions.has(path)) throw Error('Conflicting decisions: '+path)
    const reason=typeof decision==='object'?decision?.reason:decision
    if(!text(reason)) throw Error('Missing rationale: '+path)
    const row=byPath.get(path)
    if(action==='merge') {
      const to=decision.into
      if(!isDeepStrictEqual(from,check(to)) || path===to || path.split('.')[0]!==to.split('.')[0])
        throw Error('Merge requires identical values in one group: '+path)
      aliases.set(path,to)
    }
    if(action==='retire') {
      if(row.guard) throw Error('Protect '+row.guard.kind+' relative to '+row.guard.source+': '+path)
      if(['unknown','unsampled'].includes(row.scope)) {
        if(!text(decision?.evidence)) throw Error('Additional evidence required for unobserved rule: '+path)
        row.evidence=decision.evidence
      }
      if(row.scope==='recurring') throw Error('Protect recurring combination: '+path)
      if(path.startsWith('typography.') && !describe(from)) throw Error('Unmeasured typography: '+path)
      if(path.startsWith('colors.') && typeof from!=='string') throw Error('Grouped color: '+path)
      if(path.startsWith('components.') && (!from || typeof from!=='object' || !Object.hasOwn(from,'typography') ||
          !describe(exactRef(from.typography,source)))) throw Error('Non-text or unresolved component: '+path)
    }
    actions.set(path,action)
    Object.assign(row,{action,reason,...(aliases.has(path)?{into:decision.into}:{})})
  }
  for(const to of aliases.values()) if(actions.has(to) && actions.get(to)!=='keep') throw Error('Merge target must survive: '+to)
  // Resolve CSS family aliases conservatively. Never discard the last
  // measured match just because its declared family has another name.
  const surviving=new Set(rows.filter(row=>row.measurement && !['retire','merge'].includes(row.action)).map(r=>r.measurement))
  for(const row of rows) if(row.pages?.length>=2 && !surviving.has(row.measurement))
    throw Error('Last multi-page measurement: '+row.path)
  const tokens=replaceRefs(source,aliases)
  for(const [path,action] of actions) if(action!=='keep') {
    const [group,name]=path.split('.')
    delete tokens[group][name]
  }
  for(const path of refs(tokens)) {
    if(path.split('.').reduce((o,k)=>o!=null && Object.hasOwn(o,k)?o[k]:undefined,tokens)===undefined)
      throw Error('Dangling reference: '+path)
  }
  for(const group of families) if(Object.keys(source[group]??{}).length && !Object.keys(tokens[group]).length)
    throw Error('Cannot empty '+group)
  const before=rows.length, after=before-[...actions.values()].filter(a=>a!=='keep').length
  return {summary:{before,after,merged:aliases.size,retired:before-after-aliases.size},rows,tokens}
}

if(process.argv[1] && process.argv[1]!=='-' && pathToFileURL(realpathSync(process.argv[1])).href===import.meta.url) {
  try {
    const [patternsPath,documentPath,policyPath,...extra]=process.argv.slice(2)
    if(!documentPath || extra.length) throw Error('Usage: node select.mjs patterns.json DESIGN.md [plan.json]')
    const json=file=>JSON.parse(readFileSync(file,'utf8'))
    const doc=readFileSync(documentPath,'utf8')
    const front=doc.match(/^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/)
    if(!front) throw Error('Missing YAML front matter.')
    const require=createRequire(resolve(documentPath))
    const yaml=require('yaml')
    const {summary,rows,tokens}=selectRules(json(patternsPath),yaml.parse(front[1]),policyPath?json(policyPath):{})
    console.log(JSON.stringify({summary,rows,...(policyPath?{tokens}:{})},null,2))
  } catch(e) {console.error(e.message);process.exitCode=2}
}
