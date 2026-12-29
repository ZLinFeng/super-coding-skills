import test from 'node:test'
import assert from 'node:assert/strict'
import {collect} from './build-rules.mjs'

const css = {color:'rgb(10, 20, 30)',fontSize:'16px',fontWeight:'450',fontFamily:'"A B", sans-serif',lineHeight:'24px',letterSpacing:'-0.3px'}
const node = {region:'copy',selector:'main > p',tag:'p',css,rect:{x:5,y:5,width:90,height:20},text:'Private text'}
const capture = nodes => ({viewport:{width:1440},regions:[{id:'copy',kind:'main',selector:'main'},
  {id:'nav',kind:'nav',selector:'nav'},{id:'widget',kind:'demo',selector:'#app'}], nodes})

test('records complete visible combinations, no page text, selectors, hidden or composite nodes',()=>{
  const bad=[{textSource:'descendant'},{embedded:true},{tag:'div'},{text:'a\nb'},{region:'nav'},
    {region:'widget'},{selector:'nav > p'},{rect:{...node.rect,x:2100}}]
  const result=collect(capture([node,...bad.map(x=>({...node,...x}))]))
  assert.deepEqual(result,[{role:'text',i:0,color:'#0A141E',style:{fontFamily:'A B',fontSize:'16px',fontWeight:450,lineHeight:'24px',letterSpacing:'-0.3px'}}])
})
test('a linked heading keeps the actual child style and the measured parent role',()=>{
  const head={...node,selector:'#title',tag:'h1',textSource:'descendant'}
  const link={...node,tag:'a',selector:'#title > a:nth-of-type(1)',css:{...css,fontSize:'42px',lineHeight:'48px'}}
  const [r]=collect(capture([head,link]))
  assert.equal(r.role,'title-link')
  assert.equal(r.style.fontSize,'42px')
  assert.equal(r.i,1)
})
test('does not guess the background, weight, variation or normal line height',()=>{
  for (const invalid of [{color:'rgba(0, 0, 0, 0.6)'},{opacity:0.3},{lineHeight:'normal'},{fontWeight:'bold'},
    {fontStyle:'italic'},{fontVariationSettings:'"wdth" 25'},{fontSize:'12em'},{letterSpacing:'4%'}])
    assert.deepEqual(collect(capture([{...node,css:{...css,...invalid}}])),[])
})
