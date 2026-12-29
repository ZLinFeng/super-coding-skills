// The reader uses only node built-ins. No design file is opened until after selection.
import {realpathSync, readFileSync} from 'node:fs'
import {resolve, dirname} from 'node:path'
import {fileURLToPath} from 'node:url'
import {parseArgs} from 'node:util'
import {classifyPage} from './page-type.mjs'

export function sectionOf(url, origin) {
  try {
    const parsed = new URL(url, origin)
    if (parsed.origin !== origin) return
    return parsed.pathname.split('/').filter(Boolean)[0]
  } catch { return }
}

export function choose(manifest, input) {
  if (manifest.version !== 1 || !manifest.packs) throw Error('Invalid rules manifest')
  const result = classifyPage(input)
  const {type, confidence, conflict} = result
  const section = sectionOf(input?.url, manifest.origin)
  const pack = Object.hasOwn(manifest.packs, type) && manifest.packs[type]
  let file = 'full.md', reason = '用途不明或该类型缺少实测，保留全量规则'
  if (confidence === 'low' || type === 'unknown') {
    reason = conflict ? '用途冲突，保留全量规则' : '证据不足，保留全量规则'
  } else if (['marketing','transaction'].includes(type)) {
    file = 'base.md'
    reason = '使用原设计系统中的营销与交易规则'
  } else if (pack) {
    const scoped = section && pack.sections?.find(s => s.section === section)
    file = scoped?.file ?? pack.file
    reason = scoped ? '用途与同站栏目均有对应实测' : '按用途加载，未限定栏目'
  }
  if (!/^[a-z][a-z0-9-]*\.md$/.test(file)) throw Error('Invalid module path')
  return {...result, file, reason}
}

export function loadRules(path, input, read = readFileSync) {
  const route = choose(JSON.parse(read(path, 'utf8')), input)
  return {route, markdown:read(resolve(dirname(path),route.file),'utf8')}
}

if (process.argv[1] && process.argv[1] !== '-' && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const {values,positionals} = parseArgs({allowPositionals:true,options:{
    type:{type:'string'},url:{type:'string'},brief:{type:'string'},explain:{type:'boolean'}
  }})
  if (positionals.length !== 1) throw Error('Usage: load-rules.mjs manifest.json [--url URL] [--brief TEXT] [--type TYPE] [--explain]')
  const [path] = positionals
  if (values.explain) console.log(JSON.stringify(choose(JSON.parse(readFileSync(path)),values),null,2))
  else {
    const {route,markdown} = loadRules(path,values)
    console.error(JSON.stringify(route))
    process.stdout.write(markdown)
  }
}
