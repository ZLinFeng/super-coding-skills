// Classify the requested task before looking at a design or a capture. Reasons
// describe the rule, never echo a user-provided URL, slug or page text.
const types = ['reference','article','collection','lesson','marketing','transaction','unknown']
const signal = (source,type,reason) => ({source,type,reason})

// Consume complete directory phrases first: "lesson index" names one task.
// Separate requests such as "a lesson or a course index" still conflict.
const collectionZh = /(?:博客文章|文章|新闻|博客|更新日志|指南|教程|资料|资源|课程|课时|视频|案例)(?:的)?(?:目录|索引|列表|汇总|合集|库|首页)|文档(?:目录|索引|列表)|(?:资料|资源)中心|课程大纲|资源导航/g
const collectionEn = /\b(?:(?:blog post|article|lesson|documentation|tutorial|guide|course|news)\s+)?(?:index|listing|archive|directory|catalog(?:ue)?|collection|library|syllabus|resource (?:hub|cent(?:er|re)))\b/g
const listEn = /\b(?:list|browse)(?: of)?(?: all)? (?:blog posts|posts|articles|courses|lessons|guides|updates)\b/g
const tasks = [
  ['article', /(?:文章|博客|新闻|方法|指南|更新日志|发布说明)(?:的)?(?:详情|正文|全文|阅读|内容)页?|博客文章|一篇(?:文章|博客|新闻|方法|指南|更新日志)|长文/,
    /\b(?:article|blog post|news story|long[ -]form|changelog entry|release note|guide|(?:news|method|changelog) detail)\b/],
  ['reference', /(?:文档|帮助)(?:中心|站点?|首页|页面?|详情|正文)|查阅(?:文档|帮助|参数)|接口参考|知识库/,
    /\b(?:documentation|help cent(?:er|re)|help page|api reference|knowledge base)\b/],
  ['lesson', /课时(?:页|详情|内容|正文)|课程(?:正文|内容|学习页)|第[零一二三四五六七八九十百\d]+课|(?:分步|逐步)(?:教程|操作说明)|教程(?:步骤|正文|详情)/,
    /\b(?:lesson|tutorial step|step[ -]by[ -]step tutorial|course content)\b/],
  ['marketing', /营销页|宣传页|落地页|品牌首页|(?:功能|产品)(?:介绍|展示|首页|详情|宣传|页)/,
    /\b(?:landing page|marketing page|product (?:overview|page|showcase)|home ?page|feature page)\b/],
  ['transaction', /(?:价格|定价|套餐)(?:对比|比较|页面?)|联系销售|预约演示|提交表单|结[账算]页/,
    /\b(?:pricing page|compare (?:plans|prices)|contact sales|book a demo|checkout page|(?:contact|registration|sign[ -]?up) form)\b/]
]
// In "a blog post about pricing", pricing is a topic, not the page's task.
const topics = [
  ['reference', /文档|^帮助$|\b(?:docs|reference)\b|^help$/],
  ['article', /文章|指南|方法论|\b(?:essay|methodology)\b/],
  ['collection', /目录|索引|资源库|\b(?:resources|academy)\b/],
  ['lesson', /课时|教程|\btutorial\b/],
  ['transaction', /定价|价格|表单|结账|\b(?:pricing|checkout|form)\b/],
  ['marketing', /营销|宣传|官网首页|\bmarketing\b/]
]

function fromBrief(brief) {
  if (typeof brief!=='string') return []
  const clean = brief.trim().toLowerCase().replace(/https?:\/\/\S+|(?:^|\s)[/?#]\S+|--[\w-]+(?:=|\s+)\S+/g,' ')
  const text = clean.replace(collectionZh,' ').replace(collectionEn,' ').replace(listEn,' ')
  const matches = rules => rules.filter(([,pattern,other])=>pattern.test(text) || other?.test(text))
    .map(([type])=>signal('brief',type,rules===tasks?'任务描述明确指向此用途':'任务描述中有相关主题词'))
  const goals = matches(tasks)
  if (text!==clean) goals.unshift(signal('brief','collection','任务要求浏览目录或索引'))
  return goals.length ? goals : matches(topics)
}

function fromPath(url) {
  if (typeof url!=='string' || !url.trim()) return
  let parts
  try {
    const parsed = new URL(url,'https://example.invalid/')
    if (!/^https?:$/.test(parsed.protocol)) return
    parts = parsed.pathname.split('/').filter(Boolean).map(s=>decodeURIComponent(s).toLowerCase())
  } catch { return }
  if (/^[a-z]{2}(?:-[a-z]{2,4})?$/.test(parts[0])) parts.shift()
  if (/^index(?:\.html?)?$/.test(parts.at(-1))) parts.pop()
  const [section,subsection,...rest] = parts
  const hit = (type,reason)=>signal('path',type,reason)
  if (/^(?:docs?|documentation|help|help-center|support|reference|knowledge-base|文档|帮助)$/.test(section))
    return hit('reference','文档、参考或帮助栏目')
  if (/^(?:academy|courses?|课程)$/.test(section))
    return rest.length ? hit('lesson','课程下有独立课时') : hit('collection','课程或课时目录')
  if (/^(?:tutorials?|lessons?|教程|课时)$/.test(section))
    return subsection ? hit('lesson','独立教程或课时') : hit('collection','教程或课时目录')
  if (/^(?:blog|posts?|articles?|news|newsroom|updates?|changelog|releases?|release-notes|methods?|guides?|resources?|博客|文章|新闻|更新日志|指南|资源)$/.test(section)) {
    if (!subsection || /^(?:tags?|categor(?:y|ies)|authors?|page|archive)$/.test(subsection) ||
        (!rest.length && /^(?:resources?|资源)$/.test(section) && /^(?:more|guides|articles|news|blog|library)$/.test(subsection)))
      return hit('collection','内容栏目、分类或分页索引')
    return hit('article','内容栏目下的独立条目')
  }
  if (/^(?:pricing|prices|plans|checkout|cart|contact|contact-sales|book-a-demo|signup|sign-up|forms?|定价|结账|联系销售)$/.test(section))
    return hit('transaction','定价、表单或交易路径')
  if (/^(?:home|products?|features?|solutions?|platform|enterprise|about|landing|产品|功能|解决方案)$/.test(section))
    return hit('marketing','产品介绍或宣传路径')
}

// Counts are optional, non-negative integers for the main content only. A
// search field or a newsletter form alone does not establish a page task.
function fromCounts(structure) {
  const count = key => {
    const n = structure?.[key]
    return Number.isSafeInteger(n) && n>=0 ? n : undefined
  }
  const paragraphs = count('paragraphs'), headings = count('headings')
  if (count('forms')>=1 && count('inputs')>=3)
    return signal('structure','transaction','有表单及多个输入控件')
  if (headings>=3 && count('links')>=6 && paragraphs<=2)
    return signal('structure','collection','多标题、多链接且正文很少')
  if (headings>=1 && paragraphs>=8)
    return signal('structure','article','有标题和连续多段正文，仍需确认阅读任务')
}

export function classifyPage({url,brief,type,structure}={}) {
  if (type!=null && !types.includes(type)) throw TypeError('Unknown page type. Expected one of '+types.join(', '))
  const specified = type ? signal('type',type,'调用方明确指定页面用途') : undefined
  const goals = fromBrief(brief)
  const path = fromPath(url)
  const signals = [specified,...goals,path].filter(Boolean)
  if (!signals.length) {
    const hint = fromCounts(structure)
    return {type:hint?.type??'unknown',confidence:'low',signals:hint?[hint]:[],conflict:false}
  }
  const conflict = new Set(signals.map(s=>s.type)).size>1
  const result = type ?? (goals.length>1 ? 'unknown' : signals[0].type)
  const confidence = result==='unknown' ? 'low' : specified ? 'high' :
    conflict ? 'low' : goals.length && path ? 'high' : 'medium'
  return {type:result,confidence,signals,conflict}
}
