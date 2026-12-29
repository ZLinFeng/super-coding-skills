import {test} from 'node:test'
import assert from 'node:assert/strict'
import {guardRegression} from './regression.mjs'
const title={fontFamily:'Example',fontWeight:450,fontSize:'16px',lineHeight:'24px'}
const source={colors:{black:'#000000',minor:'#7D7D7D'},typography:{body:{...title,fontSize:'18px'},title},
  components:{copy:{textColor:'{colors.black}',typography:'{typography.body}'},label:{textColor:'{colors.minor}',typography:'{typography.title}'}}}
const patterns={pages:[{url:'https://a.test/'}],reuse:{typography:[{id:'t1',style:title,contexts:[{role:'h2',support:'local',examples:[{page:0,node:1,color:'#7D7D7D'}]}]}]}}
const plan={retire:{'components.label':'local','typography.title':'local','colors.minor':'local'}}
const capture={meta:{url:'https://a.test/old',status:200},viewport:{width:1440},readiness:{missingStyles:0},regions:[{id:'x',kind:'article',scope:'content'}],
  nodes:[{region:'x',tag:'p',text:'not in the output',css:{...title,color:'rgb(125, 125, 125)'},rect:{x:12,y:12,width:200,height:24}}]}
test('recovers only previous matches, including dependencies, without copying source text',()=>{
  const before=structuredClone(plan)
  const result=guardRegression(patterns,source,plan,[capture])
  assert.equal(result.restored.length,3)
  assert.deepEqual(result.decisions.retire,{})
  assert.deepEqual(plan,before)
  assert(!JSON.stringify(result).includes('not in the output'))
})
test('does not add declarations or copy content for unmeasured values',()=>{
  const other=structuredClone(capture)
  Object.assign(other.nodes[0].css,{fontSize:'25px',color:'color(display-p3 1 0 0)'})
  const r=guardRegression(patterns,source,plan,[other])
  assert.deepEqual(r.decisions,plan)
  assert.equal(r.unresolved[0].reason,'paint')
})
test('preserves the role behind a lost foreground even when the new type is different',()=>{
  const other=structuredClone(capture)
  other.nodes[0].css.fontWeight=803
  other.nodes[0].css.fontSize='25px'
  const r=guardRegression(patterns,source,plan,[other])
  assert.deepEqual(r.decisions.retire,{})
  assert(r.restored.every(a=>a.field==='inks'))
})
test('rejects overlap, foreign captures, hidden-only pages and duplicate paths',()=>{
  assert.throws(()=>guardRegression(patterns,source,plan,[capture,capture]),/Duplicate/)
  for(const url of ['https://a.test/?x=20','https://b.test/old']) {
    const d=structuredClone(capture)
    d.meta.url=url
    assert.throws(()=>guardRegression(patterns,source,plan,[d]),/unusable/)
  }
  const d=structuredClone(capture)
  d.nodes[0].css.display='none'
  assert.throws(()=>guardRegression(patterns,source,plan,[d]),/No measurable/)
})
