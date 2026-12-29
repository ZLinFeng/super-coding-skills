import assert from 'node:assert/strict'
import {test} from 'node:test'
import {detectTemplates} from './templates.mjs'

const base = {fontFamily:'Sample, sans-serif',fontWeight:'400',fontSize:'16px',
  lineHeight:'24px',letterSpacing:'normal',color:'rgb(15, 20, 25)'}
const alternate = {fontFamily:'Sample, serif',fontWeight:'550',fontSize:'18px',
  lineHeight:'27px',letterSpacing:'-0.25px',color:'rgb(45, 55, 65)'}
function sample(role,pages,overrides={}) {
  const {color,...style} = {...base,...overrides}
  return {style,contexts:[{role,examples:pages.map((page,node)=>({page,node,color}))}]}
}
const detect = (count,...typography)=>detectTemplates({typography},count)

test('groups same-role evidence using ordered font stacks, weight, paint and a single type metrics vote',()=>{
  const report = detect(4,...['paragraph','h2'].flatMap(role=>[
    sample(role,[0,2]),sample(role,[1,3],alternate)
  ]))
  assert.deepEqual(report.groups,[{pages:[0,2]},{pages:[1,3]}])
  assert.deepEqual(report.pairs.map(p=>p.status),['different','similar','different','different','similar','different'])
  const [pair] = report.pairs
  assert.deepEqual(pair.pages,[0,1])
  assert.deepEqual(pair.evidence.map(e=>e.role),['paragraph','h2'])
  assert.deepEqual(pair.evidence[0].different,['fontFamily','fontWeight','color','typography'])
})

test('frames, unknown roles and repeated witnesses cannot turn a single comparable role into a group',()=>{
  const action = sample('action',[0,0,1],{selector:'#private-selector',text:'private-copy'})
  action.contexts[0].examples[0].text='private-example'
  const report = detectTemplates({
    typography:[action,sample('other',[0,1]),sample('nav',[0,1]),sample('paragraph',[0]),sample('link',[1])],
    frames:[{examples:[{page:0},{page:1}]}]
  },3)
  assert.equal(report.profiles[0].roles[0].variants.length,1)
  assert.deepEqual(report.profiles[2],{page:2,roles:[]})
  assert.deepEqual(report.groups,[])
  assert.ok(report.pairs.every(p=>p.status==='insufficient'))
  assert.deepEqual(report.pairs[0].evidence.map(e=>e.role),['action'])
  assert.doesNotMatch(JSON.stringify(report),/private|selector|other|nav/)
  assert.deepEqual(detect(0),{profiles:[],groups:[],pairs:[]})
})

test('profile variants point to the input typography row and witness, with separate roles and paint',()=>{
  const row = sample('paragraph',[0,0,1])
  row.contexts[0].examples[1].color=alternate.color
  row.contexts.push({role:'label',examples:[{page:0,node:7,color:'#abcd00ff'}]})
  const report = detect(2,sample('other',[0,1]),row)
  assert.deepEqual(report.profiles[0].roles,[
    {role:'paragraph',variants:[{typographyIndex:1,node:0,color:base.color},
      {typographyIndex:1,node:1,color:alternate.color}]},
    {role:'label',variants:[{typographyIndex:1,node:7,color:'#abcd00ff'}]}
  ])
  assert.doesNotMatch(JSON.stringify(report),/Sample, sans-serif/)
})

test('a changed display title stays visible without forcing a split or contributing multiple votes',()=>{
  const title = [sample('h1',[0]),sample('h1',[1],alternate)]
  assert.equal(detect(2,...title).pairs[0].status,'insufficient')
  const report = detect(2,...title,sample('paragraph',[0,1]),sample('action',[0,1]))
  assert.deepEqual(report.groups,[{pages:[0,1]}])
  assert.equal(report.pairs[0].evidence[0].status,'different')
  const body = detect(2,sample('paragraph',[0]),sample('paragraph',[1],alternate),
    sample('action',[0,1]),sample('link',[0,1]))
  assert.equal(body.pairs[0].status,'mixed')
  assert.deepEqual(body.groups,[])
})

test('one changed axis does not establish different templates and absent color is not a conflict',()=>{
  for (const change of [{fontFamily:'Another'},{fontWeight:'560'},{color:'rgb(0, 0, 0)'},
    {fontSize:'21px',lineHeight:'33px',letterSpacing:'2px'}]) {
    const report = detect(2,...['paragraph','label'].flatMap(role=>[sample(role,[0]),sample(role,[1],change)]))
    assert.notEqual(report.pairs[0].status,'different')
    assert.ok(report.pairs[0].evidence.every(e=>e.different.length===1))
  }
  const report = detect(2,sample('h2',[0,1],{color:undefined}),sample('paragraph',[0]),
    sample('paragraph',[1],{color:'rgba(0, 0, 0, 0)'}))
  assert.equal(report.pairs[0].status,'similar')
  assert.ok(report.pairs[0].evidence.every(e=>e.missing[0]==='color' && !e.different.length))
})

test('individual intersections do not assemble an unobserved combination across role variants',()=>{
  const report = detect(2,sample('action',[0,1]),
    sample('paragraph',[0]),sample('paragraph',[0],alternate),
    sample('paragraph',[1],{color:alternate.color}),sample('paragraph',[1],{...alternate,color:base.color}))
  const paragraph = report.pairs[0].evidence[1]
  assert.equal(paragraph.shared.length,4)
  assert.equal(paragraph.status,'mixed')
  assert.equal(report.pairs[0].status,'mixed')
  assert.deepEqual(report.groups,[])
})

test('a transitional page cannot transitively merge incompatible groups or be assigned by input order',()=>{
  for (const bridge of [0,2,4]) {
    const [a,b,c,d] = [0,1,2,3,4].filter(i=>i!==bridge)
    const report = detect(5,...['paragraph','action'].flatMap(role=>[
      sample(role,[a,b,bridge]),sample(role,[c,d,bridge],alternate)
    ]))
    assert.deepEqual(report.groups,[{pages:[a,b]},{pages:[c,d]}])
    assert.deepEqual(report.profiles.filter(p=>p.ambiguous).map(p=>p.page),[bridge])
    assert.ok(report.pairs.filter(p=>p.pages.includes(bridge)).every(p=>p.status==='similar'))
  }
})
