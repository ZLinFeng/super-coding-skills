import {test} from 'node:test'
import assert from 'node:assert/strict'
import {synthesize,reviewSystem} from './synthesis.mjs'
import {reviewReuse} from './reuse.mjs'

function fixture(colors=['rgb(0, 0, 0)','#000']) {
  const style={fontFamily:'System',fontWeight:'400',fontSize:'16px',lineHeight:'24px'}
  const examples=colors.map((color,page)=>({page,node:9,color,text:'do not copy'}))
  return {pages:colors.map(()=>({})),reuse:{typography:[{id:'t1',support:'crossPage',style,
    contexts:[{role:'paragraph',support:'crossPage',examples}]}]}}
}
const tokens={colors:{text:{ink:'#000000',secondary:'{colors.text.ink}'}},
  typography:{copy:{fontWeight:400,fontSize:'16px',lineHeight:1.5},alias:'{typography.copy}'},
  components:{line:{textColor:'{colors.text.secondary}',typography:'{typography.alias}'}}}
test('counts distinct pages for an exact role, style and solid ink',()=>{
  const p=fixture(['#000000ff','rgba(0, 0, 0, 1)','#ABC'])
  const ctx=p.reuse.typography[0].contexts
  ctx[0].examples.push({page:2,node:7,color:'#AABBCC'})
  ctx.push({...ctx[0],role:'link',support:'repeatedBlock'},{...ctx[0],role:'other'})
  const s=synthesize(p)
  assert.deepEqual(s.combinations.map(c=>[c.ink,c.scope]),[
    ['#000000','candidate'],['#AABBCC','local'],['#000000','repeatedBlock'],['#AABBCC','local']])
  assert.equal(JSON.stringify(s).includes('do not copy'),false)
})
test('leaves uncertain paints for review and never assigns an adjacent background',()=>{
  const p=fixture(['#000','#000','rgba(0,0,0,0.4)','#222e','color(display-p3 1 0 0)','transparent'])
  p.colorUsage={colors:[{value:'#000',uses:[
    {surface:'content',property:'color',review:['opacity'],examples:[{page:0,node:9}]},
    {surface:'content',property:'color',background:'#fff',examples:[{page:1,node:8}]},
    {surface:'demo',property:'color',examples:[{page:1,node:9}]}]}]}
  const s=synthesize(p)
  assert.equal(s.palette[0].uses.length,2)
  assert.equal(s.review.length,5)
  assert.equal(s.combinations[0].scope,'local')
  assert.deepEqual(s.combinations[0].examples[0].flags,['unverifiedSurface'])
  assert.equal(s.combinations[0].examples[0].background,undefined)
})
test('groups, aliases, px and unitless line-height resolve within one component',()=>{
  const p=fixture(),s=reviewReuse(p,tokens).system
  assert.equal(s.matched.length,1)
  assert.deepEqual(s.matched[0].components,['components.line'])
  assert.equal(reviewSystem(p,{}).missing[0].reason,'noColorToken')
  assert.equal(reviewSystem(p,{...tokens,components:{box:{backgroundColor:'#000'}}}).missing[0].reason,'noTextBinding')
  const components={x:{typography:'{typography.copy}'},y:{textColor:'#000'}}
  assert.equal(reviewSystem(p,{...tokens,components}).missing[0].reason,'separateOrMissingType')
})
test('cycles, missing references and unsupported units cannot produce matches',()=>{
  const components={x:{typography:'{typography.alias}',textColor:'#000'},
    y:{textColor:'{colors.constructor}'},z:{textColor:'#000',typography:{fontSize:'1rem'}}}
  const s=reviewSystem(fixture(),{...tokens,components,typography:{alias:'{typography.alias}'}})
  assert.equal(s.matched.length,0)
  assert.deepEqual(s.unresolved,['components.x','components.y','components.z'])
  assert.equal(reviewSystem({reuse:{}},{}).status,'noPageIndex')
  assert.throws(()=>synthesize({}),/compare.mjs/)
})
test('a shared link across conflicting templates is withheld from automatic coverage',()=>{
  const p=fixture()
  for(const role of ['h1','paragraph','action']) for(const page of [0,1]) {
    const style={fontFamily:'Family'+page,fontSize:'20px',lineHeight:'30px',fontWeight:page?'400':'600'}
    p.reuse.typography.push({style,contexts:[{role,support:'local',examples:[{page,node:3,color:page?'#fff':'#000'}]}]})
  }
  p.reuse.typography[0].contexts[0].role='link'
  const r=reviewSystem(p,tokens)
  assert.equal(r.expected,0)
  assert.deepEqual(r.manual[0].conflicts,[[0,1]])
})
