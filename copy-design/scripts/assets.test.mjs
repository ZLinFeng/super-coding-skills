import {test} from 'node:test'
import assert from 'node:assert/strict'
import {mkdtempSync,rmSync,writeFileSync,readFileSync,symlinkSync,mkdirSync} from 'node:fs'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import {makeInventory,assetTable} from './assets.mjs'
import {bundle,verifyBundle} from './bundle.mjs'
const image=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=','base64')
function records(width) {
  return {meta:{requestedViewport:{width}},nodes:[{renderedFonts:[{familyName:'Example',isCustomFont:true}]}],
    afterScroll:{inventory:{entries:Array.from({length:40},(_,i)=>({source:'https://example.org/pic',kind:'img',node:i,display:[width/4,30]}))}}}
}
const manifest=makeInventory([records(400),records(800)])
test('keeps mobile placements of repeated sprites and reports font use separately',()=>{
  assert.equal(manifest.items.length,2)
  assert.equal(manifest.items[0].uses.length,64)
  assert.match(assetTable(manifest),/100×30 \/ 200×30/)
  assert.doesNotMatch(assetTable(manifest),/example.org/)
})
function fixture(t) {
  const directory=mkdtempSync(join(tmpdir(),'materials-'))
  t.after(()=>rmSync(directory,{recursive:true,force:true}))
  const src=join(directory,'local')
  mkdirSync(src)
  const input=join(src,'assets.json'),review=join(src,'review.json'),out=join(directory,'bundle')
  writeFileSync(input,JSON.stringify(manifest))
  writeFileSync(join(src,'pixel.png'),image)
  const run=(changes={})=>{
    writeFileSync(review,JSON.stringify([{id:'asset-1',approved:true,license:'own',credit:'Author',source:'local fixture',changes:'none',file:'pixel.png',...changes}]))
    return bundle(input,review,out)
  }
  return {src,directory,out,run}
}
test('only reviewed local files are bundled, credited and reverified by hash',t=>{
  const {run,out}=fixture(t)
  assert.equal(run(),1)
  const file=join(out,'assets.json')
  assert.equal(verifyBundle(file)[0].at(-1),'已附文件')
  assert.match(readFileSync(join(out,'CREDITS.txt'),'utf8'),/Author/)
  assert.throws(()=>run(),/EEXIST/)
  writeFileSync(join(out,'asset-1.png'),Buffer.concat([image,image]))
  assert.throws(()=>verifyBundle(file),/verification/)
})
test('rejects unapproved, mismatched, active, remote or escaped files',t=>{
  const {run,src,directory}=fixture(t)
  writeFileSync(join(directory,'outside.png'),image)
  symlinkSync(join(directory,'outside.png'),join(src,'link.png'))
  writeFileSync(join(src,'active.png'),'<svg><script>alert(1)</script></svg>')
  for(const options of [{approved:false},{credit:''},{id:'asset-2'},{id:'fake'},{file:'active.png'},{file:'../outside.png'},{file:'link.png'},{file:'https://example.org/image.jpg'},{sha256:'mistake'}])
    assert.throws(()=>run(options))
})

test('the CLI also runs from a linked project skill folder', async t=>{
  const {spawnSync}=await import('node:child_process')
  const {fileURLToPath}=await import('node:url')
  const {directory}=fixture(t)
  const link=join(directory,'linked-scripts')
  symlinkSync(fileURLToPath(new URL('.',import.meta.url)),link,'dir')
  const result=spawnSync(process.execPath,[join(link,'bundle.mjs')],{encoding:'utf8'})
  assert.equal(result.status,1)
  assert.match(result.stderr,/Usage:/)
})
