import test from 'node:test'
import assert from 'node:assert/strict'
import {spawnSync} from 'node:child_process'
import {mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {dirname, join} from 'node:path'
import {fileURLToPath} from 'node:url'
import {choose, loadRules} from './load-rules.mjs'

const cli = fileURLToPath(new URL('./load-rules.mjs',import.meta.url))
const manifest = {
  version:1, origin:'https://garden.invalid',
  packs:{
    reference:{file:'reference.md'},
    article:{file:'article.md',sections:[{section:'blog',file:'blog-article.md'}]},
    collection:{file:'collection.md'}
  }
}

// Create only the requested documents. Trying to pre-load other modules fails.
function fixture(t,docs={}) {
  const dir = mkdtempSync(join(tmpdir(),'copy-design-rules-'))
  t.after(()=>rmSync(dir,{recursive:true,force:true}))
  const path = join(dir,'manifest.json')
  writeFileSync(path,JSON.stringify(manifest))
  for (const [name,content] of Object.entries(docs)) writeFileSync(join(dir,name),content)
  return path
}

test('同站同用途只读取清单和栏目文件，无需其余模块或全文',t=>{
  const content = '# 专栏正文\n\n保留原有空行。\n'
  const path = fixture(t,{'blog-article.md':content})
  const reads = []
  const {route,markdown} = loadRules(path,{url:'/blog/spring?type=lesson#checkout'},(file,encoding)=>{
    reads.push(file)
    return readFileSync(file,encoding)
  })
  assert.equal(route.type,'article')
  assert.equal(route.file,'blog-article.md')
  assert.ok(route.reason)
  assert.equal(markdown,content)
  assert.deepEqual(reads,[path,join(dirname(path),route.file)])
})

test('同源栏目覆盖仅在用途与路径段都匹配时生效',t=>{
  const path = fixture(t,{'article.md':'通用文章','blog-article.md':'博客文章','collection.md':'目录'})
  for (const url of ['blog/tree','https://garden.invalid:443/blog/tree','//garden.invalid/blog/tree'])
    assert.equal(loadRules(path,{url}).markdown,'博客文章',url)
  for (const url of ['/news/tree','https://other.invalid/blog/tree','//garden.invalid.evil.invalid/blog/tree',
    'http://garden.invalid/blog/tree','https://garden.invalid:8443/blog/tree'])
    assert.equal(loadRules(path,{url}).markdown,'通用文章',url)
  assert.equal(loadRules(path,{type:'article',url:'/blogging/tree'}).markdown,'通用文章')
  assert.equal(loadRules(path,{url:'/blog'}).markdown,'目录')
})

test('证据不足、描述冲突或用途无对应实测时读取全文',t=>{
  const path = fixture(t,{'full.md':'完整规则'})
  for (const input of [{},{url:'/opaque/item'},{type:'unknown',url:'/docs'},
    {structure:{headings:2,paragraphs:10}},{brief:'博客正文或教程步骤'},
    {brief:'API reference',url:'/blog/spring'},{url:'/academy/fieldwork/rain'}]) {
    const {route,markdown} = loadRules(path,input)
    assert.equal(route.file,'full.md')
    assert.equal(markdown,'完整规则')
    assert.ok(route.reason)
  }
  const conflict = choose(manifest,{brief:'API reference',url:'/blog/spring'})
  const missing = choose(manifest,{url:'/academy/fieldwork/rain'})
  assert.equal(conflict.conflict,true)
  assert.equal(conflict.confidence,'low')
  assert.equal(missing.type,'lesson')
  assert.equal(missing.conflict,false)
  assert.notEqual(conflict.reason,missing.reason)
})

test('明确类型覆盖相反提示，只有任务描述时也可选用已实测模块',t=>{
  const path = fixture(t,{'reference.md':'文档','article.md':'阅读'})
  const {route,markdown} = loadRules(path,{type:'reference',url:'/blog/spring',brief:'Contact sales'})
  assert.equal(markdown,'文档')
  assert.equal(route.type,'reference')
  assert.equal(route.conflict,true)
  assert.equal(route.signals[0].source,'type')
  assert.equal(loadRules(path,{brief:'Read a news story'}).markdown,'阅读')
  assert.equal(loadRules(path,{url:'/opaque/item',brief:'查阅文档'}).markdown,'文档')
})

test('营销与交易共用原有规则',t=>{
  const path = fixture(t,{'base.md':'主站规则'})
  for (const input of [{url:'/features/timer'},{brief:'联系销售'},{type:'transaction'}]) {
    const {route,markdown} = loadRules(path,input)
    assert.equal(route.file,'base.md')
    assert.equal(markdown,'主站规则')
  }
})

test('拒绝无效清单及越界文件名，通用和栏目分支均在第二次读取之前终止',()=>{
  for (const bad of [{version:2,packs:{}},{version:1}])
    assert.throws(()=>choose(bad,{}),/Invalid rules manifest/)
  for (const file of ['../other.md','/tmp/other.md','nested/doc.md','..\\other.md','file:///other.md',
    'a%2Fb.md','doc.md?x','note.txt','.hidden.md']) {
    for (const [url,article] of [['/blog/spring',{file:'article.md',sections:[{section:'blog',file}]}],
      ['/news/spring',{file}]]) {
      const reads = []
      assert.throws(()=>loadRules('manifest.json',{url},path=>{
        reads.push(path)
        return JSON.stringify({...manifest,packs:{article}})
      }),/Invalid module path/)
      assert.deepEqual(reads,['manifest.json'])
    }
  }
})

test('CLI 默认将 Markdown 原样写入 stdout，选择依据单独写入 stderr',t=>{
  const path = fixture(t,{'reference.md':'# 手册\n下一步'})
  const result = spawnSync(process.execPath,[cli,path,'--url','/pricing','--type','reference'],{encoding:'utf8'})
  assert.equal(result.status,0,result.stderr)
  assert.equal(result.stdout,'# 手册\n下一步')
  assert.equal(JSON.parse(result.stderr).file,'reference.md')
})

test('--explain 仅需清单，通过技能目录软链接调用也能输出相同决策',t=>{
  const path = fixture(t)
  const link = join(dirname(path),'scripts')
  symlinkSync(dirname(cli),link,'junction')
  const brief = '阅读一篇博客文章'
  for (const entry of [cli,join(link,'load-rules.mjs')]) {
    const result = spawnSync(process.execPath,[entry,path,'--brief',brief,'--explain'],{encoding:'utf8'})
    assert.equal(result.status,0,result.stderr)
    assert.equal(result.stderr,'')
    assert.deepEqual(JSON.parse(result.stdout),choose(manifest,{brief}))
  }
  assert.throws(()=>loadRules(path,{brief}),{code:'ENOENT'})
})
