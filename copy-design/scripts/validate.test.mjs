import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { evidenceTable } from './handoff.mjs'

const cli = fileURLToPath(new URL('validate.mjs', import.meta.url))
const example = readFileSync(new URL('../references/example.md', import.meta.url), 'utf8')
const sections = titles => titles.map(title => '\n## ' + title + '\n\nDetails.\n').join('')
const extensions = [
  'Page Anatomy', 'Responsive Behavior', 'Assets & Imagery',
  'Interaction States', 'Implementation Notes', 'Visual Verification'
]
const replica = example + sections(extensions)

function check(t, source, status, options = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'copy-design lint '))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  mkdirSync(join(dir, 'design-evidence'))
  writeFileSync(join(dir, 'design-evidence', 'desktop view.json'), '{}')
  const file = join(dir, 'DESIGN.md')
  writeFileSync(file, source)
  const args = [cli, file]
  for (const [flag, report] of Object.entries(options)) {
    args.push('--' + flag)
    if (report === true) continue
    const evidence = join(dir, flag + '.json')
    writeFileSync(evidence, JSON.stringify(report))
    args.push(evidence)
  }
  const result = spawnSync(process.execPath, args, { encoding: 'utf8' })
  assert.equal(result.status, status, result.stderr + result.stdout)
  return JSON.parse(result.stdout)
}

test('the bundled ten-section design system works without any attachments or replica sections', t => {
  assert.equal(example.match(/^## /gm).length, 10)
  const result = check(t, example, 0)
  assert.deepEqual(result.deliveryWarnings, [])
  assert.deepEqual(result.checks, {})
  assert.equal(result.coverage, undefined)
})

test('--patterns checks individual YAML metrics and action references without failing on review items', t => {
  const candidate = (id,role,size,weight,line) => ({
    id,support:'crossPage',contexts:[{role,support:'crossPage'}],
    style:{fontSize:size+'px',fontWeight:String(weight),lineHeight:line+'px'}
  })
  const patterns = {reuse:{typography:[
    candidate('t1','paragraph',16,400,24),
    candidate('t2','action',15,600,20),
    candidate('t3','link',16,600,24)
  ]}}
  const result = check(t,example,0,{patterns})
  const r = result.checks.reuse
  assert.equal(r.expected,3)
  assert.deepEqual(r.matched[0].paths,['typography.body'])
  assert.deepEqual(r.matched[1].bindings,['button-primary'])
  assert.deepEqual(r.unboundActions,[])
  assert.deepEqual(r.missing.map(x=>x.id),['t3'])
  assert.equal(result.deliveryWarnings.length,1)
  assert.match(result.deliveryWarnings[0],/t3 16\/600\/24\.00/)
})

test('only --replica requires the six legacy sections and recommends evidence links', t => {
  const incomplete = check(t, example, 1, { replica: true })
  assert.deepEqual(incomplete.deliveryErrors, extensions.map(title => 'Missing or empty section: ' + title))
  const complete = check(t, replica, 0, { replica: true })
  assert.ok(complete.deliveryWarnings.some(message => message.includes('evidence')))
})

test('an optional local evidence index can be linked without enabling replica mode', t => {
  const result = check(t, example + '\n[Evidence](design-evidence/desktop%20view.json)\n', 0)
  assert.deepEqual(result.deliveryWarnings, [])
  assert.deepEqual(result.deliveryErrors, [])
})

test('an explicit responsive report needs its section even with no measured transitions', t => {
  const responsive = { samples: [{ width: 600, items: {} }], breakpoints: [] }
  const result = check(t, example, 1, { responsive })
  assert.deepEqual(result.deliveryErrors, ['Missing or empty section: Responsive Behavior'])
})

test('coverage checks published values in the correct section independently of Google lint', t => {
  const report={samples:[{width:600,items:{}}],breakpoints:[{lower:600,upper:601,changes:[
    {target:'grid-7',property:'columns',lower:1,upper:3}
  ]}]}
  const table=evidenceTable(report)
  const doc=example+'\n## Responsive Behavior\n\n'+table
  assert.deepEqual(check(t,doc,0,{responsive:report}).coverage,{expected:1,missing:[]})
  const bad=doc.replace(table,'<!-- '+table+' -->\n'+table.replace('1 → 3','1 → 2'))
  const result=check(t,bad,1,{responsive:report})
  assert.equal(result.google.summary.errors,0)
  assert.equal(result.coverage.missing.length,1)
  assert.ok(result.deliveryErrors.some(e=>e.includes('grid-7')))
})

test('the real Google CLI reports source contrast issues without failing a complete document', t => {
  const { google, deliveryErrors, deliveryWarnings } = check(t, example.replaceAll('\n', '\r\n'), 0)
  assert.equal(google.summary.errors, 0)
  assert.ok(google.findings.some(f => f.rule === 'contrast-ratio' && f.severity === 'warning'))
  assert.deepEqual(deliveryErrors, [])
  assert.deepEqual(deliveryWarnings, [])
})

test('the official tool rejects an unresolved design token', t => {
  const { google } = check(t, example.replace('{colors.primary}', '{colors.unknown}'), 1)
  assert.ok(google.findings.some(f => f.rule === 'broken-ref' && f.severity === 'error'))
})

test('a YAML parser warning without a parsed token tree is not a pass', t => {
  const { deliveryErrors } = check(t, example.replace('colors:', 'colors: {}\ncolors:'), 1)
  assert.ok(deliveryErrors.some(message => message.includes('token summary')))
})

test('separate YAML blocks are reported outside Google lint', t => {
  const source = example + '\n~~~yaml\ndescription: Additional metadata\n~~~\n'
  const { deliveryErrors } = check(t, source, 1)
  assert.ok(deliveryErrors.some(message => message.includes('front matter')))
})

test('copy-design separately checks real sections and relative evidence files', t => {
  const source = example.replace('## Layout', '~~~md\n## Layout\n~~~') +
    '\n## Components\n\nMore\n\n[实测](design-evidence/missing.png)\n'
  const { google, deliveryErrors } = check(t, source, 1)
  assert.equal(google.summary.errors, 0)
  for (const problem of ['Layout', 'Components', 'missing.png'])
    assert.ok(deliveryErrors.some(message => message.includes(problem)))
})

test('missing CLI cannot produce a successful validation report', () => {
  const result = spawnSync(process.execPath, [cli, fileURLToPath(new URL('../references/example.md', import.meta.url))], {
    encoding: 'utf8', env: { ...process.env, PATH: '' }
  })
  assert.equal(result.status, 2)
  assert.equal(result.stdout, '')
})

test('requires visible geometry and material rows, independent from the Google schema', t=>{
  const assets={version:1,items:[{id:'asset-1',kind:'img',status:'observed',uses:[{display:[21,41]}]}]}
  const rect={x:0,y:0,width:21,height:41}
  const visual={viewport:{width:400},targets:[{rect,layers:[{id:'v1-1.1',kind:'root',rect,visibleRect:rect,style:{zIndex:'auto'}}]}]}
  const text='| asset-1 | img | 21×41 | 仅测量 |\n| 400 | v1-1.1 | root | 文档 0,0 · 21×41 | 完整 | – |'
  for(const hidden of [false,true]){
    const source=example+'\n## Assets & Imagery\n\n'+(hidden?'~~~\n'+text+'\n~~~':text)
    const result=check(t,source,Number(hidden),{assets,visual})
    assert.equal(result.deliveryErrors.length,hidden?2:0)
  }
})

test('checks measured line endings even if a document repeats the correct line count',t=>{
  const wrap={samples:[{width:400,items:{'text-1-1':{
    visible:true,lineCount:1,availableWidth:222,lines:[{end:10,width:130,breakAfter:'end'}]
  }}}],changes:[],limitations:['unsampled-widths']}
  for(const end of [10,9]){
    const source=example.replace('## Typography','## Typography\n\n| 400 | text-1-1 | 起始 | 222px 1行 '+end+'/130 |')
    const output=check(t,source,end===10?0:1,{wrap})
    assert.ok(output.deliveryWarnings.includes('Wrap: unsampled-widths'))
    assert.equal(output.checks.wrap.missing.length,Number(end===9))
  }
})
