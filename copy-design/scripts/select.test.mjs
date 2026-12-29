import assert from 'node:assert/strict'
import {test} from 'node:test'
import {selectRules,rankRules} from './select.mjs'

function data() {
  const style={fontFamily:'Inter',fontSize:'16px',fontWeight:'400',lineHeight:'24px',letterSpacing:'-0.16px'}
  const examples=[0,1].map(page=>({page,node:1,color:'rgb(0, 0, 0)'}))
  const types=[{id:'t1',style,contexts:[{role:'paragraph',support:'crossPage',examples}]}]
  const p={pages:[{},{}],reuse:{typography:types}}
  const t={...style,lineHeight:1.5,letterSpacing:'-0.01em'}
  const c={typography:'{typography.body}',textColor:'{colors.ink}'}
  return {p,d:{colors:{ink:'#000000',weak:'#CCCCCC'},typography:{body:t,promo:{...t,fontSize:'22px'}},
    components:{desc:c,duplicate:{...c},ad:{typography:'{typography.promo}',textColor:'{colors.weak}'},image:{height:'22px'}}}}
}
test('default review preserves the document and resolves equivalent px, em and unitless metrics',()=>{
  const {p,d}=data(),before=structuredClone(d)
  const r=selectRules(p,d)
  assert.equal(r.rows.find(x=>x.path==='typography.body').scope,'recurring')
  assert.equal(r.rows.find(x=>x.path==='components.desc').scope,'recurring')
  assert.equal(r.rows.find(x=>x.path==='components.duplicate').identicalTo,'components.desc')
  assert.deepEqual(r.tokens,d)
  r.tokens.typography.body.fontSize='10px'
  assert.deepEqual(d,before)
})
test('a reason and exact same-group equivalence are mandatory for merges',()=>{
  const {p,d}=data()
  const merge={'components.duplicate':{into:'components.desc',reason:'Same role'}}
  assert.equal(selectRules(p,d,{merge}).summary.merged,1)
  d.components.desc.backgroundColor='{colors.weak}'
  assert.throws(()=>selectRules(p,d,{merge}),/identical/)
  assert.throws(()=>selectRules(p,d,{retire:{'components.ad':' '}}),/rationale/)
  assert.throws(()=>selectRules(p,d,{retire:{'components.missing':'reason'}}),/Unknown/)
})
test('a local color cannot inherit recurrence from the rest of the same style',()=>{
  const {p,d}=data()
  p.reuse.typography[0].contexts[0].examples[1].color='#ccc'
  assert.equal(rankRules(p,d).find(r=>r.path==='components.desc').scope,'local')
  assert.equal(rankRules(p,d).find(r=>r.path==='typography.body').scope,'sharedMetrics')
})
test('aliases and tracking differences require review and retain the last multi-page match',()=>{
  for(const change of [{fontFamily:'Inter alternative'},{letterSpacing:'-1px'}]) {
    const {p,d}=data()
    Object.assign(d.typography.body,change)
    const row=rankRules(p,d).find(r=>r.path==='components.desc')
    assert.equal(row.scope,'sharedMetrics')
    assert.throws(()=>selectRules(p,d,{retire:{'components.desc':'one','components.duplicate':'two'}}),/Last multi-page/)
  }
})
test('broken dependencies, non-text components and protected decisions stop pruning',()=>{
  const {p,d}=data()
  p.reuse.typography.push({id:'t2',style:{...d.typography.promo,lineHeight:'33px'},contexts:[{role:'h1',support:'local',examples:[{page:0,node:3,color:'#CCC'}]}]})
  assert.throws(()=>selectRules(p,d,{retire:{'colors.weak':'remove'}}),/Dangling/)
  assert.throws(()=>selectRules(p,d,{retire:{'components.desc':'remove'}}),/recurring/)
  assert.throws(()=>selectRules(p,d,{retire:{'components.image':{reason:'remove',evidence:'surface'}}}),/Non-text/)
  assert.throws(()=>selectRules(p,d,{keep:{'components.ad':'keep'},retire:{'components.ad':'remove'}}),/Conflicting/)
  assert.throws(()=>selectRules(p,d,{retire:{'components.ad':'remove'},merge:{'components.duplicate':{into:'components.duplicate',reason:'cycle'}}}),/identical/)
  const r=selectRules(p,d,{retire:{'colors.weak':'only ad','components.ad':'one campaign','typography.promo':'only ad'}})
  assert.equal(r.summary.retired,3)
  assert(!r.tokens.colors.weak)
})
test('verified aliases update references without collapsing different measured roles',()=>{
  const {p,d}=data()
  d.typography.extra=structuredClone(d.typography.body)
  d.components.duplicate.typography='{typography.extra}'
  const merge={'typography.extra':{into:'typography.body',reason:'same use'}}
  const r=selectRules(p,d,{merge})
  assert.deepEqual(r.tokens.components.desc,r.tokens.components.duplicate)
  assert(!r.tokens.typography.extra)
  assert.throws(()=>selectRules(p,d,{merge:{...merge,'typography.body':{into:'typography.extra',reason:'cycle'}}}),/must survive/)
})
test('missing desktop evidence cannot authorize removal without an independent source',()=>{
  const {p,d}=data()
  assert.throws(()=>selectRules(p,d,{retire:{'components.ad':'no matches'}}),/Additional evidence/)
  const reason={reason:'out of scope',evidence:'seasonal sample #23'}
  const r=selectRules(p,d,{retire:{'components.ad':reason,'typography.promo':reason}})
  assert.equal(r.summary.retired,2)
})
test('numeric-only matches and different real roles are kept separate',()=>{
  const {p,d}=data()
  p.reuse.typography[0].contexts.push({role:'label',support:'local',examples:[{page:2,node:4,color:'#000'}]})
  p.reuse.typography.push({id:'t2',style:{...p.reuse.typography[0].style,letterSpacing:'normal'},contexts:[{role:'label',support:'local',examples:[{page:3,node:4,color:'#000'}]}]})
  p.pages.push({},{})
  const r=rankRules(p,d).find(x=>x.path==='components.desc')
  assert.deepEqual(r.pages,[0,1,2,3])
  assert.deepEqual(r.fullPages,[0,1,2])
  assert.deepEqual(r.roleEvidence.map(x=>x.pages),[[0,1],[2]])
})
test('a local lead with the same body rhythm retains its exact type and ink even under another tag',()=>{
  const {p,d}=data()
  d.typography.promo={...d.typography.body,fontSize:'18px',letterSpacing:'normal'}
  p.reuse.typography.push({id:'t2',style:{...d.typography.promo,lineHeight:'27px'},contexts:[
    {role:'h2',support:'local',examples:[{page:1,node:8,color:'#CCC'}]}]})
  const row=rankRules(p,d).find(r=>r.path==='components.ad')
  assert.deepEqual(row.guard,{kind:'readingScale',source:'t1'})
  assert.equal(row.scope,'local')
  assert.throws(()=>selectRules(p,d,{retire:{'components.ad':'single page'}}),/readingScale/)
  d.typography.promo.fontWeight=500
  assert(!rankRules(p,d).find(r=>r.path==='components.ad').guard)
})
test('small heading differences do not become exact evidence or authorize an alias',()=>{
  const {p,d}=data()
  p.reuse.typography.push({id:'t2',style:{...d.typography.promo,lineHeight:'32.9px'},contexts:[
    {role:'h3',support:'local',examples:[{page:1,node:8,color:'#CCC'}]}]})
  const row=rankRules(p,d).find(r=>r.path==='typography.promo')
  assert.equal(row.scope,'unsampled')
  assert.equal(row.guard.kind,'headingVariant')
  assert.deepEqual(row.fullPages,[])
})
