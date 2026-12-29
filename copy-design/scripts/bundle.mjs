// Offline only. A reviewed local selection, never paths from a web page.
import {createHash} from 'node:crypto'
import {existsSync,readFileSync,realpathSync,statSync,writeFileSync,mkdirSync} from 'node:fs'
import {resolve,dirname,join,relative,isAbsolute,sep} from 'node:path'
import {fileURLToPath} from 'node:url'
import {assetRows,assetTable} from './assets.mjs'

const digest=b=>createHash('sha256').update(b).digest('hex')
const readJSON=p=>JSON.parse(readFileSync(p,'utf8'))
const extTypes={png:'89504e470d0a1a0a',jpg:'ffd8ff',woff2:'774f4632',woff:'774f4646',webp:'52494646'}
function local(root, file) {
  if (typeof file!=='string'||!file||isAbsolute(file)) throw Error('Expected relative local path')
  const base=realpathSync(root), p=realpathSync(resolve(base,file)), diff=relative(base,p)
  if(!diff||diff==='..'||diff.startsWith('..'+sep)||isAbsolute(diff)) throw Error('Path outside material directory')
  const st=statSync(p)
  if(!st.isFile()||st.size<16||st.size>16*1024*1024) throw Error('Expected a non-empty file up to 16 MiB')
  const bytes=readFileSync(p)
  const ext=Object.keys(extTypes).find(k=>bytes.subarray(0,8).toString('hex').startsWith(extTypes[k]))
  if(!ext||ext==='webp'&&bytes.toString('ascii',8,12)!=='WEBP') throw Error('Unsupported material signature')
  return {bytes,ext}
}
function credit(item) {
  if(!['license','credit','source','changes'].every(k=>typeof item[k]==='string'&&item[k].trim()&&!/[\r\n]/.test(item[k]))) throw Error('Expected license, credit, source and changes')
  return Object.fromEntries(['license','credit','source','changes'].map(k=>[k,item[k]]))
}
function validateKind(item,ext) {
  if((item.kind==='font')!==ext.startsWith('woff')) throw Error('Font/image mismatch')
}
export function verifyBundle(path,manifest=readJSON(path)) {
  const rows=assetRows(manifest), ids=new Set()
  for(const item of manifest.items) {
    if(ids.has(item.id)) throw Error('Duplicate material id')
    ids.add(item.id)
    if(item.status==='observed'){
      if (item.file) throw Error('Observed asset cannot have a file')
      continue
    }
    credit(item.attribution??{})
    const {bytes,ext}=local(dirname(path),item.file)
    validateKind(item,ext)
    if(item.file!==item.id+'.'+ext||item.bytes!==bytes.length||item.sha256!==digest(bytes)) throw Error('Material verification failed: '+item.id)
  }
  return rows
}
export function bundle(input,review,out) {
  const manifest=readJSON(input), selection=readJSON(review), files=new Map()
  verifyBundle(input,manifest)
  if(!Array.isArray(selection)||!selection.length||manifest.items.some(i=>i.status!=='observed')) throw Error('Expected an unbundled inventory and a nonempty selection')
  for(const row of selection) {
    const item=manifest.items.find(i=>i.id===row.id)
    if (!item||item.file||row.approved!==true) throw Error('Unknown, duplicate or unapproved material')
    const attribution=credit(row)
    const {bytes,ext}=local(dirname(review),row.file)
    validateKind(item,ext)
    const file=item.id+'.'+ext
    if(row.sha256&&row.sha256!==digest(bytes)) throw Error('Unexpected input hash')
    files.set(file,bytes)
    Object.assign(item,{status:'supplied',file,sha256:digest(bytes),bytes:bytes.length,attribution})
  }
  mkdirSync(out)
  for(const [name,bytes] of files) writeFileSync(join(out,name),bytes,{flag:'wx'})
  writeFileSync(join(out,'assets.json'),JSON.stringify(manifest,null,2)+'\n',{flag:'wx'})
  writeFileSync(join(out,'assets.md'),assetTable(manifest),{flag:'wx'})
  writeFileSync(join(out,'CREDITS.txt'),manifest.items.filter(i=>i.file).map(i=>[i.file,...Object.values(i.attribution),'SHA-256 '+i.sha256].join('\n')).join('\n\n')+'\n',{flag:'wx'})
  verifyBundle(join(out,'assets.json'))
  return files.size
}
if(process.argv[1] && existsSync(process.argv[1]) && realpathSync(process.argv[1])===fileURLToPath(import.meta.url)){
  try {
    if(process.argv.length!==5) throw Error('Usage: node bundle.mjs assets.json approved.json NEW_DIR')
    console.log('Files bundled:',bundle(...process.argv.slice(2)))
  } catch(e){console.error(e.message);process.exitCode=1}
}
