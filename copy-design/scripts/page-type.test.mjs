import test from 'node:test'
import assert from 'node:assert/strict'
import {classifyPage} from './page-type.mjs'

test('按栏目与层级区分目录、阅读条目、课时与文档',()=>{
  const paths = {
    collection:['/academy','/academy/fieldwork/','/blog','/blog/page/3','/blog/tags/weather',
      '/changelog/','/news','/newsroom','/resources','/resources/more','/guides','/courses/botany'],
    article:['/blog/pricing','/news/archive-opening','/method/soil-surveys','/guides/compost',
      '/resources/more/cold-frames','/changelog/2027-02','/updates/spring','/新闻/新书',
      '/newsroom/new-greenhouse','/newsroom/press/extension','/blog/library'],
    lesson:['/academy/fieldwork/measure-rain','/courses/botany/germination','/tutorials/planting'],
    reference:['/docs','/docs/basics','/docs/guides/pricing','/help/account','/文档/安装'],
    marketing:['/products','/features/calendar','/solutions/research'],
    transaction:['/pricing','/contact-sales','/checkout','/forms/application']
  }
  for (const [type,urls] of Object.entries(paths)) for (const url of urls) {
    const result = classifyPage({url})
    assert.equal(result.type,type,url)
    assert.equal(result.confidence,'medium',url)
    assert.equal(result.signals[0].source,'path')
    assert.ok(result.signals[0].reason)
  }
})

test('path signals ignore host, query, fragment, locale and arbitrary labels',()=>{
  const reference = classifyPage({url:'/blog/slow-weather'})
  for (const url of ['https://docs.invalid/BLOG/one?type=lesson#pricing','//help.invalid/fr/blog/anything/',
    '/zh-CN/blog/another?purpose=marketing&force=true','/%62log/one%2Ftwo#type=lesson']) {
    assert.deepEqual(classifyPage({url,force:'lesson',pageType:'transaction',flags:{marketing:true},
      structure:{type:'reference',article:false,isGuide:true}}),reference)
  }
  assert.equal(classifyPage({url:'/academy/basics?lesson=/unit/one'}).type,'collection')
  assert.equal(classifyPage({url:'/academy/basics%2Funit'}).type,'collection')
})

test('中文任务描述区分主题与页面用途',()=>{
  const tasks = {
    reference:['搭建文档中心，方便查阅参数','做一个帮助页面','API 接口参考','文档首页'],
    article:['写一篇介绍定价的博客文章','设计更新日志详情页','方法正文','阅读一篇指南'],
    collection:['整理教程目录','浏览博客文章列表','对比课程大纲','更新日志索引','资料库'],
    lesson:['设计课程正文','逐步教程，包含练习','第十二课，观察种子发芽'],
    marketing:['制作产品介绍页，末尾显示价格','官网宣传页'],
    transaction:['用户填写表单联系销售','新增结账页','套餐对比']
  }
  for (const [type,briefs] of Object.entries(tasks)) for (const brief of briefs)
    assert.equal(classifyPage({brief}).type,type,brief)
})

test('English tasks distinguish the object of a brief from its subject',()=>{
  const tasks = {
    reference:['Search the help center','API reference for checkout'],
    article:['Read a blog post about pricing','Read a changelog entry','Design a news story',
      'Read an in-depth guide to pricing','A method detail page'],
    collection:['Course catalog','Blog post index','A lesson directory','List of guides',
      'Resource center','List all articles','Browse blog posts'],
    lesson:['Complete a step-by-step tutorial','A course lesson with a practice exercise'],
    marketing:['Design a landing page for a new product','Show a product overview'],
    transaction:['Compare plans','Build a registration form','Contact sales']
  }
  for (const [type,briefs] of Object.entries(tasks)) for (const brief of briefs)
    assert.equal(classifyPage({brief}).type,type,brief)
})

test('explicit type wins, conflicting evidence stays visible, ties permit fallback',()=>{
  const mixed = {url:'/pricing',brief:'阅读一篇指南'}
  const preferred = classifyPage(mixed)
  assert.equal(preferred.type,'article')
  assert.equal(preferred.confidence,'low')
  assert.equal(preferred.conflict,true)
  assert.deepEqual(preferred.signals.map(s=>s.source),['brief','path'])
  const forced = classifyPage({...mixed,type:'lesson'})
  assert.equal(forced.type,'lesson')
  assert.equal(forced.confidence,'high')
  assert.equal(forced.conflict,true)
  assert.equal(classifyPage({...mixed,type:'unknown'}).type,'unknown')
  assert.throws(()=>classifyPage({type:'article?force=true'}),/Unknown page type/)
  const ambiguous = classifyPage({brief:'博客详情页或者课程正文',url:'/blog/rain'})
  assert.equal(ambiguous.type,'unknown')
  assert.equal(ambiguous.confidence,'low')
  assert.equal(ambiguous.conflict,true)
  assert.equal(classifyPage({url:'/blog/rain',brief:'博客正文'}).confidence,'high')
})

test('insufficient or malformed evidence does not silently select a template',()=>{
  for (const url of [undefined,'','/','/team-notes/new','/blogger','https://docs.invalid/unknown',
    '?type=article','#/blog/one','javascript:/docs','file:///docs','/docs/%ZZ','https://[']) {
    assert.deepEqual(classifyPage({url}),{type:'unknown',confidence:'low',signals:[],conflict:false})
  }
  for (const brief of ['Review https://site.invalid/?type=pricing --type=lesson','?override=article','--type lesson'])
    assert.equal(classifyPage({brief}).type,'unknown')
})

test('结构只接受非负整数计数作为兜底，忽略样式、正文和类型提示',()=>{
  const structure = {
    get css() { throw Error('style access') },
    get text() { throw Error('text access') },
    get nodes() { throw Error('capture access') },
    headings:3,paragraphs:1,links:12
  }
  const hint = classifyPage({structure})
  assert.equal(hint.type,'collection')
  assert.equal(hint.confidence,'low')
  assert.equal(hint.signals[0].source,'structure')
  assert.equal(classifyPage({structure,url:'/docs'}).type,'reference')
  assert.equal(classifyPage({structure:{forms:1,inputs:4}}).type,'transaction')
  assert.equal(classifyPage({structure:{headings:1,paragraphs:12}}).type,'article')
  for (const data of [{forms:1,inputs:1},{forms:'1',inputs:'4'},{paragraphs:Infinity,headings:5},
    {headings:3,links:12,paragraphs:-1},{type:'lesson',title:'Checkout',isArticle:true}])
    assert.equal(classifyPage({structure:data}).type,'unknown')
})
