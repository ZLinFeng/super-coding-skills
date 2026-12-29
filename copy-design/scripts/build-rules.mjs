// Build once from reviewed, non-test sources. Every routed declaration is copied from full.
import {realpathSync, readFileSync, writeFileSync, mkdirSync, existsSync} from 'node:fs'
import {createRequire} from 'node:module'
import {dirname, join, relative, resolve, sep} from 'node:path'
import {fileURLToPath} from 'node:url'
import {isDeepStrictEqual} from 'node:util'
import {visibleSample, surfaceFor} from './reuse.mjs'
import {sectionOf} from './load-rules.mjs'

const tasks = {
  article:['文章详情','连续阅读','标题、署名和导语组成入口。保持正文单列，长文可加小节锚点。','让标题说明结论，日期和作者退到辅助层。'],
  collection:['资料目录','浏览和选择条目','重复对齐条目标题与摘要。窄屏按阅读顺序收为单列，保留筛选入口。','用可独立理解的条目名区分目的地，状态和日期只辅助选择。'],
  reference:['参考文档','定位并查阅信息','分离目录、正文和页内锚点。窄屏折叠目录，保留当前位置及返回入口。','小节用可检索的术语，参数旁写单位、限制和示例。'],
  lesson:['课时正文','按顺序学习和操作','让当前步骤与示例相邻。窄屏先给步骤，长代码局部横滚，保留进度和下一步。','每一步用动作开头，给出预期结果与出错后的恢复方法。']
}
const roles = {h1:'title',h2:'section',h3:'subsection',h4:'minor',h5:'minor',h6:'minor',a:'link',p:'text',button:'control',code:'code',blockquote:'quote'}
const hex = s => Number(s).toString(16).padStart(2,'0').toUpperCase()
const dimension = /^\d+(?:\.\d+)?px$/
const unique = xs => [...new Set(xs)]
function nextName(map, name) {
  if (!Object.hasOwn(map,name)) return name
  let i = 2
  while (Object.hasOwn(map,name+'-'+i)) i++
  return name+'-'+i
}
function intern(map, name, value) {
  const old = Object.keys(map).find(k=>isDeepStrictEqual(map[k],value))
  const key = old ?? nextName(map,name)
  map[key] = value
  return key
}

export function collect(data) {
  const regions = new Map(data.regions.map(r=>[r.id,r]))
  const excluded = data.regions.filter(r=>['shell','demo'].includes(r.scope) ||
    ['demo','footer','nav','aside','dialog'].includes(r.kind)).map(r=>r.selector).filter(Boolean)
  const headings = new Map(data.nodes.filter(n=>/^h[1-6]$/.test(n.tag) && n.selector).map(n=>[n.selector,roles[n.tag]]))
  const rows = []
  for (const [i,n] of data.nodes.entries()) {
    const region = regions.get(n.region)
    if (!Object.hasOwn(roles,n.tag) || !n.text?.trim() || /[\r\n]/.test(n.text) ||
        n.textSource==='descendant' || n.embedded || surfaceFor(region)!=='content' ||
        !visibleSample(n,data.viewport) || n.rect.x<0 ||
        excluded.some(s=>[region.selector,n.selector].some(p=>p===s || p?.startsWith(s+' > ')))) continue
    const s = n.css
    const rgb = /^rgb\((\d+),\s*(\d+),\s*(\d+)\)$/.exec(s.color)?.slice(1)
    const fontFamily = s.fontFamily?.split(',')[0].trim().replace(/^['"]|['"]$/g,'')
    const fontWeight = Number(s.fontWeight)
    if (!rgb || rgb.some(v=>Number(v)>255) || Number(s.opacity??1)!==1 || !fontFamily ||
        !dimension.test(s.fontSize) || !dimension.test(s.lineHeight) || !(fontWeight>0 && fontWeight<=1000) ||
        (s.fontStyle && s.fontStyle!=='normal') || (s.fontVariationSettings && s.fontVariationSettings!=='normal')) continue
    const style = {fontFamily, fontSize:s.fontSize, fontWeight, lineHeight:s.lineHeight}
    if (s.letterSpacing && s.letterSpacing!=='normal') {
      if (!/^-?\d+(?:\.\d+)?px$/.test(s.letterSpacing)) continue
      if (parseFloat(s.letterSpacing)) style.letterSpacing = s.letterSpacing
    }
    // When an anchor paints a heading, use the anchor's actual CSS and the
    // parent's semantic role. Do not count the container's inherited style.
    const parent = n.selector?.split(' > ').slice(0,-1).join(' > ')
    const heading = n.tag==='a' && headings.get(parent)
    const role = heading ? heading+'-link' : roles[n.tag]
    rows.push({role,style,color:'#'+rgb.map(hex).join(''),i})
  }
  return rows
}

function render(doc, body, yaml) {
  return '---\n'+yaml.stringify(doc,{lineWidth:0})+'---\n\n'+body.trim()+'\n'
}
function guide(type,rows,width) {
  const [title,goal,layout,voice] = tasks[type]
  const sections = [
    ['Overview',title+'用于'+goal+'。以下组合来自 '+width+'px 宽的同站样本。仅一页出现的组合限原栏目试用。布局与交互为迁移建议。'],
    ['Colors','文字沿用组件的 textColor。背景与品牌色沿用基础稿，叠图、反色和焦点对比度需在目标底色上复核。'],
    ['Typography','从同用途组件读取字体、字号、字重、行高和字距。先选同栏目证据，其次选多页共用组合。不要拆配标题和正文。'],
    ['Layout',layout],
    ['Elevation & Depth','优先用间距和分隔线组织同级内容。浮层需要独立层次，避免整段正文悬浮。'],
    ['Shapes','沿用基础稿已有的间距和圆角。普通段落不套卡片，交互边界需可辨。'],
    ['Motion & Micro-interaction','建议给链接可见焦点和非色彩提示。跳转后将焦点移到目标，减少动态效果时直接定位。未实测窄屏和交互。'],
    ['Voice & Content Strategy',voice],
    ['Components','名称按实测标签分组，链接可能承载标题。用下表核对栏目和层级，编号只区分变体。\n\n| 组件 | 字阶 | 前景 | 来源栏目 | 页数 |\n|---|---|---|---|---:|\n'+rows.map(r=>
      '| '+r.name+' | '+r.font+' | '+r.ink+' | '+unique(r.refs.map(t=>t.section)).join('、')+' | '+unique(r.refs.map(t=>t.page)).length+' |').join('\n')],
    ["Do's and Don'ts",'换栏目时先复核主标题与正文。新任务缺少对应组合时查全量稿或补测，不能把本页局部规则推广到全站。']
  ]
  return sections.map(([h,p])=>'## '+h+'\n\n'+p).join('\n\n')
}

export function buildRules(base, list, out) {
  const yaml = createRequire(resolve(base))('yaml')
  const source = readFileSync(base,'utf8').replaceAll('\r\n','\n')
  const front = /^---\n([\s\S]*?)\n---\n/.exec(source)
  if (!front) throw Error('Expected DESIGN.md with YAML')
  const full = yaml.parse(front[1])
  if (full.version!=='alpha' || !full.name || !full.colors?.primary || !full.typography) throw Error('Invalid base DESIGN.md')
  full.components ??= {}
  const back = relative(out,dirname(base)).split(sep).join('/')
  const body = source.slice(front[0].length).replace(/\]\((?![/#]|[\w+.-]+:)([^)\n]+)\)/g,(_,link)=>']('+(back?back+'/':'')+link+')')
  const files = {'base.md':render(full,body,yaml)}
  const evidence = [], pages = [], seen = new Set()
  const manifest = {version:1,packs:{}}
  const groups = new Map()
  let setup
  for (const {type,file} of JSON.parse(readFileSync(list))) {
    if (!Object.hasOwn(tasks,type)) throw Error('Unsupported source type: '+type)
    const d = JSON.parse(readFileSync(resolve(dirname(list),file)))
    const u = new URL(d.meta.url)
    const signature = [u.origin,d.viewport.width,d.viewport.height,d.viewport.dpr,d.meta.colorScheme,d.page.language]
    setup ??= signature
    if (!isDeepStrictEqual(setup,signature) || !/^https?:$/.test(u.protocol) ||
        d.meta.status!==200 || d.readiness?.missingStyles>0) throw Error('Mismatched or failed capture: '+file)
    manifest.origin = u.origin
    const url = u.origin+u.pathname
    if (seen.has(url)) throw Error('Duplicate source path: '+url)
    seen.add(url)
    const first = sectionOf(url,u.origin)
    const section = /^[a-z0-9_-]{1,48}$/i.test(first??'') ? first : 'other'
    const page = pages.length
    pages.push({url,type,section,file:relative(out,resolve(dirname(list),file)).split(sep).join('/')})
    for (const {role,style,color,i} of collect(d)) {
      const key = JSON.stringify([type,role,style,color])
      if (!groups.has(key)) groups.set(key,{type,role,style,color,refs:[]})
      groups.get(key).refs.push({page,section,i})
    }
  }
  if (!pages.length) throw Error('Empty source list')
  for (const {type,role,style,color,refs} of groups.values()) {
    // Keep even rare headings, paragraphs and controls. A one-off plain link
    // needs corroboration unless its type scale is that of a heading.
    if (role==='link' && refs.length===1 && parseFloat(style.fontSize)<20) continue
    const label = type+'-'+role
    const name = nextName(full.components,label)
    const font = intern(full.typography,label,style)
    const ink = intern(full.colors,label+'-ink',color)
    full.components[name] = {textColor:'{colors.'+ink+'}',typography:'{typography.'+font+'}'}
    evidence.push({type,role,name,font,ink,refs})
  }
  function savePack(type,rows,file) {
    const {version,name,spacing,rounded} = full
    const pick = (map,keys)=>Object.fromEntries(unique(keys).filter(k=>Object.hasOwn(map,k)).map(k=>[k,map[k]]))
    const doc = {version,name:name+' · '+tasks[type][0],description:tasks[type][1],
      colors:pick(full.colors,['primary','canvas','paper','background','focus',...rows.map(r=>r.ink)]),
      typography:pick(full.typography,rows.map(r=>r.font)),spacing,rounded,
      components:pick(full.components,rows.map(r=>r.name))}
    // Preserve transitive token dependencies (for example, aliased spacing).
    const pending = [doc]
    while (pending.length) {
      for (const [,group,key] of JSON.stringify(pending.pop()).matchAll(/\{([\w-]+)\.([\w-]+)\}/g)) {
        if (!Object.hasOwn(full,group) || !Object.hasOwn(full[group],key)) throw Error('Missing token: '+group+'.'+key)
        if (Object.hasOwn(doc,group) && Object.hasOwn(doc[group],key)) continue
        if (!Object.hasOwn(doc,group)) doc[group] = {}
        Object.defineProperty(doc[group],key,{value:full[group][key],enumerable:true})
        pending.push(full[group][key])
      }
    }
    files[file] = render(doc,guide(type,rows,setup[1]),yaml)
  }
  for (const type of unique(evidence.map(r=>r.type))) {
    const rows = evidence.filter(r=>r.type===type)
    const pack = manifest.packs[type] = {file:type+'.md',sections:[]}
    savePack(type,rows,pack.file)
    const sameType = pages.filter(p=>p.type===type)
    for (const section of unique(sameType.map(p=>p.section))) {
      if (section==='other' || sameType.filter(p=>p.section===section).length<2) continue
      const subset = rows.filter(r=>r.refs.some(t=>t.section===section))
      if (!subset.length || subset.length===rows.length) continue
      const file = type+'-'+section.toLowerCase().replaceAll('_','-')+'.md'
      if (Object.hasOwn(files,file)) throw Error('Duplicate section filename: '+file)
      pack.sections.push({section,file})
      savePack(type,subset,file)
    }
  }
  const note = '内容页补充规则按用途和实测标签命名。先确认文章、目录、文档或课时，再按栏目选组件。仅一页的组合只作局部参考。详见 [组件来源](evidence.json)。'
  files['full.md'] = render(full,body.replace(/^## Components$/m,'## Components\n\n'+note),yaml)
  files['evidence.json'] = JSON.stringify({pages,combinations:evidence},null,2)+'\n'
  files['manifest.json'] = JSON.stringify(manifest,null,2)+'\n'
  mkdirSync(out,{recursive:true})
  for (const name of Object.keys(files)) if (existsSync(join(out,name))) throw Error('Use a fresh directory: '+name)
  for (const [name,text] of Object.entries(files)) writeFileSync(join(out,name),text,{flag:'wx'})
  return manifest
}
if (process.argv[1] && process.argv[1] !== '-' && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2)
  if (args.length!==3) throw Error('Usage: build-rules.mjs DESIGN.md sources.json output-directory')
  console.log(JSON.stringify(buildRules(...args)))
}
