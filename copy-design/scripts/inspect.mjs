// Playwright serializes this function into the page, so all helpers live inside it.
export function inspectPage(probe) {
  const root = document.documentElement
  const viewport = { width: innerWidth, height: innerHeight, dpr: devicePixelRatio, scrollX, scrollY }
  const scroll = document.scrollingElement || root
  const page = { language: root.lang || null, direction: getComputedStyle(root).direction,
    width: scroll.scrollWidth, height: scroll.scrollHeight,
    horizontalOverflow: Math.max(0, scroll.scrollWidth - root.clientWidth) }
  const limitations = ['主文档代表样本，未展开 iframe 和 Shadow DOM。坐标为相对文档的 CSS px。']

  function assetUrl(value) {
    if (!value) return undefined
    try {
      const url = new URL(value, document.baseURI)
      if (/^https?:$/.test(url.protocol)) {
        const path=url.pathname.split('/').map((s,i,parts)=>/%|@|[0-9]{12,}|[a-z0-9_-]{36,}|^(?:token|private|auth|session)[-=]/i.test(s) ||
          /^(?:token|private|auth|session)$/i.test(parts[i-1])?'[redacted]':s).join('/')
        return url.origin + (path.length>220?'/[redacted]':path)
      }
    } catch { /* Omit malformed URLs. */ }
    return '[内嵌或非 HTTP 资源]'
  }

  function clean(value) {
    if (value.length > 2048 || /(?:data:|blob:|image-set\()/i.test(value)) return '[已省略]'
    const safe = value.replace(/url\((?:"([^"]*)"|'([^']*)'|([^)]*))\)/gi,
      (_, a, b, c) => `url("${assetUrl(a ?? b ?? c)}")`)
    if (safe.includes('?') || /\/\/[^"')\s]+#/.test(safe)) return '[已省略]'
    return safe.length > 320 ? safe.slice(0, 320) + '…' : safe
  }

  function selector(el) {
    const path = []
    for (let current = el; current; current = current.parentElement) {
      const id = current.id && !/[?#]/.test(current.id) && '#' + CSS.escape(current.id)
      if (id && document.querySelectorAll(id).length === 1) {
        path.unshift(id)
        break
      }
      const tag = CSS.escape(current.localName)
      if (document.getElementsByTagName(current.localName).length === 1) {
        path.unshift(tag)
        break
      }
      let index = 1
      for (let prev = current.previousElementSibling; prev; prev = prev.previousElementSibling) {
        if (prev.localName === current.localName) index++
      }
      path.unshift(tag + `:nth-of-type(${index})`)
    }
    return path.join(' > ')
  }

  function styles(s, typography) {
    const result = { display: s.display, backgroundColor: s.backgroundColor }
    function add(keys) {
      for (const key of keys.split(' ')) if (s[key]) result[key] = clean(s[key])
    }
    if (typography) add('fontFamily fontSize fontWeight lineHeight letterSpacing color textAlign')
    if (s.position !== 'static') add('position inset zIndex')
    if (s.display.includes('flex')) add('flexDirection flexWrap')
    if (s.display.includes('grid')) add('gridTemplateColumns')
    if (/flex|grid/.test(s.display)) add('gap alignItems justifyContent')
    if (s.borderStyle !== 'none') add(s.border ? 'border' : 'borderTop borderRight borderBottom borderLeft')
    if (s.outlineStyle !== 'none') add('outline outlineOffset')
    if (s.backgroundImage !== 'none') add('backgroundImage backgroundSize backgroundPosition backgroundRepeat')
    if (s.transitionDuration !== '0s') add('transition')
    if (s.animationName !== 'none') add('animation')
    const defaults = {
      margin: '0px', padding: '0px', maxWidth: 'none', minHeight: '0px', borderRadius: '0px',
      boxShadow: 'none', opacity: '1', overflow: 'visible', filter: 'none', backdropFilter: 'none',
      transform: 'none', fontStyle: 'normal', textTransform: 'none', textDecorationLine: 'none',
      fontVariationSettings: 'normal', whiteSpace: 'normal', aspectRatio: 'auto', textShadow: 'none',
      textOverflow: 'clip', clipPath: 'none', boxSizing: 'content-box', webkitLineClamp: 'none',
    }
    for (const [key, initial] of Object.entries(defaults)) if (s[key] !== initial) add(key)
    return result
  }

  const nodes = []
  const regions = []
  const controls = 'button,[role="button"],[role="link"],input,textarea,select,summary,a[href]'
  const landmarks = 'header,nav,main,section,article,aside,footer,dialog,[role="main"],[role="banner"],[role="navigation"],[role="contentinfo"],[role="region"]'
  const headings = 'h1,h2,h3,h4,h5,h6,[role="heading"]'
  const mediaTags = 'img,video,svg,canvas,iframe,picture'
  const hovered = document.querySelectorAll(':hover:not(html,body)')
  const target = hovered[hovered.length - 1]
  const control = target?.closest(controls + ',[tabindex]')
  const focus = document.querySelector(':focus')
  const picks = new Set(probe ? document.querySelectorAll(probe) : [])
  const round = n => Math.round(n * 100) / 100
  const owners = new Map()
  const sections = new Map()
  const demos = new Set()
  // The surrounding page can contain a second, simulated UI. Keep its controls out
  // of the page's budget. A single decorative icon does not define a demo.
  for (const el of document.querySelectorAll('[aria-hidden="true"],[inert],[role="img"],[aria-label*="screenshot" i],[class*="mockup" i],[class*="illustration" i],[class*="demo" i]')) {
    if (el.matches('html,body,main,header,footer,nav,svg') || !el.querySelector(controls)) continue
    if (el.matches('[aria-hidden="true"],[inert],[role="img"]') || el.querySelectorAll(controls).length >= 3) demos.add(el)
  }
  // A section header is content, but a section within the site header is chrome.
  // Walk past local headers/footers so nested containers retain the outer scope.
  function regionScope(owner) {
    if (demos.has(owner)) return 'demo'
    if (owner.closest('nav,[role="navigation"],[role="banner"],[role="contentinfo"]')) return 'shell'
    const local = 'main,section,article,aside,dialog,[role="main"],[role="article"],[role="region"],[role="complementary"],[role="dialog"]'
    for (let frame = owner.closest('header,footer'); frame; frame = frame.parentElement?.closest('header,footer')) {
      if (!frame.parentElement?.closest(local)) return 'shell'
    }
    return 'content'
  }
  function regionFor(el) {
    let owner = el.closest(landmarks) || root
    for (let parent = el; parent; parent = parent.parentElement) {
      if (demos.has(parent)) owner = parent
    }
    // Segment flat content by major headings and the footer by column headings.
    if (el.matches('section,article') && !demos.has(owner)) {
      sections.delete(el.parentElement?.closest(landmarks) || root)
    }
    const footer = owner.matches('footer,[role="contentinfo"]')
    if (footer || owner === root || owner.matches('main,[role="main"]')) {
      if (el.matches(footer ? headings : 'h1,h2')) sections.set(owner, el)
      if (!el.matches('html,body')) owner = sections.get(owner) || owner
    }
    if (!owners.has(owner)) {
      const kind = demos.has(owner) ? 'demo' : footer ? 'footer' : ({
        html: 'page', h1: 'hero', h2: 'section', banner: 'header', contentinfo: 'footer',
        navigation: 'nav', region: 'section'
      })[owner.getAttribute('role') || owner.localName] || owner.localName
      const region = { id: kind + '-' + (owners.size + 1), kind, scope: regionScope(owner), selector: selector(owner),
        confidence: kind === 'demo' || owner.matches(headings) ? 'inferred' : 'semantic', seen: 0, sampled: 0 }
      owners.set(owner, region)
      regions.push(region)
    }
    return owners.get(owner)
  }

  // Round-robin within each category before allocating a second sample to any
  // section. Keep structural headings and cards even when their styles match.
  const budgets = { target: 3, inspect: 24, title: 48, control: 24, link: 32, heading: 24,
    card: 24, structure: 28, media: 24, content: 24, detail: 24, demoControl: 5, demo: 5 }
  const groups = new Map(Object.keys(budgets).map(key => [key, new Map()]))
  const counts = new Map()
  let embeddedControls = 0
  const candidates = new Set(document.querySelectorAll([landmarks, headings, controls, mediaTags,
    'html,body,a,blockquote,p,li,table,form,div,span,strong,label,small,figure'].join(',')))
  for (const el of [...picks, target, control, focus]) if (el) candidates.add(el)
  for (const el of candidates) {
    if (!el.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })) continue
    const { x, y, width, height } = el.getBoundingClientRect()
    if (!width || !height || x + width + scrollX <= 0 || y + height + scrollY <= 0) continue
    const region = regionFor(el)
    region.seen++
    const tag = el.localName
    const embedded = region.kind === 'demo'
    let category = 'content', group = 'detail'
    if (el.matches(headings)) {
      category = 'heading'
      group = el.matches('h1,h2,[aria-level="1"],[aria-level="2"]') ? 'title' : 'heading'
    } else if (!embedded && width >= 100 && height >= 72 &&
        (/(^|[\s_-]|[a-z])card(\s|$|--)/i.test(el.getAttribute('class') || '') ||
         (el.matches('article,a[href]') && el.querySelector('h2,h3,img,picture,video')))) {
      group = 'card'
      const hasControl = el.matches(controls) || [...el.querySelectorAll(controls)]
        .some(child => !child.closest('[aria-hidden="true"],[inert],[role="img"]'))
      category = el.closest('a[href],[role="link"]') ? 'card-link' : hasControl ? 'card-interactive' : 'card-static'
    } else if (el.matches('a[href],[role="link"]')) category = group = 'link'
    else if (el.matches(controls)) category = group = 'control'
    else if (el.matches('html,body,' + landmarks)) category = group = 'structure'
    else if (el.matches(mediaTags)) category = group = 'media'
    else if (el.matches('blockquote,p,li,table,form,label,figure')) group = 'content'
    if (embedded) {
      group = el.matches(controls) ? 'demoControl' : 'demo'
      if (group === 'demoControl') embeddedControls++
    }
    if (el === target || el === control || el === focus) group = 'target'
    else if (picks.has(el)) group = 'inspect'
    const s = getComputedStyle(el)
    if (!['target', 'inspect', 'title', 'heading', 'card', 'structure'].includes(group)) {
      const key = [region.id, tag, s.display, s.position, s.backgroundColor, s.backgroundImage,
        s.color, s.fontFamily, s.fontSize, s.fontStyle, s.fontWeight, s.fontVariationSettings, s.lineHeight,
        s.letterSpacing, s.borderRadius, s.padding, s.gap, s.maxWidth, s.gridTemplateColumns].join('|')
      const count = counts.get(key) || 0
      if (count >= (group === 'link' || group === 'control' ? 5 : 2)) continue
      counts.set(key, count + 1)
    }
    const buckets = groups.get(group)
    if (!buckets.has(region)) buckets.set(region, [])
    const bucket = buckets.get(region)
    if (bucket.length < budgets[group]) bucket.push({ el, region, category, tag, s,
      rect: { x: round(x + scrollX), y: round(y + scrollY), width: round(width), height: round(height) } })
  }

  function record({ el, region, category, tag, s, rect }) {
    const fields = 'input,textarea,select,option,[contenteditable]'
    let text = '', direct = ''
    if (!el.closest(fields)) {
      direct = Array.from(el.childNodes).filter(n => n.nodeType === 3).map(n => n.data).join(' ')
      text = el.matches('h1,h2,h3,h4,a,button,summary') && !el.querySelector(fields) ? el.innerText : direct
      text = (text || '').replace(/[^\S\n]+/g, ' ').trim().slice(0, 72)
    }
    const css = styles(s, text || el.matches('html,body,button,input,textarea,select,h1,h2,h3,h4'))
    const node = { tag, selector: selector(el), rect, css, region: region.id, category,
      confidence: category.startsWith('card-') ? 'inferred' : region.confidence }
    if (region.kind === 'demo') node.embedded = true
    if (category.startsWith('card-')) {
      const visual = [...el.querySelectorAll('img,video,canvas,iframe,svg')].find(item => {
        const box = item.getBoundingClientRect()
        if (item.localName === 'svg' && (item.matches('[class*="mask" i],[class*="overlay" i]') ||
            box.width * box.height < rect.width * rect.height * 0.2)) return false
        return box.width >= 64 && box.height >= 48
      })
      if (el.querySelector('blockquote')) node.containsQuote = true
      node.mediaKind = visual?.localName === 'img' ? 'image' : visual?.localName || 'dom'
    }
    if (picks.has(el)) node.inspected = true
    if (el.matches(':focus')) Object.assign(node, { focused: true, focusVisible: el.matches(':focus-visible') })
    if (el === target || el === control) node.hovered = true
    if (text) {
      node.text = text
      node.textSource = direct.trim() ? 'direct' : 'descendant'
    }
    if (text && el.querySelector('br')) node.hasLineBreak = true
    if (el.hasAttribute('role')) node.role = el.getAttribute('role').slice(0, 48)
    if (el.matches('img,video')) {
      node.asset = { src: assetUrl(el.currentSrc || el.src), width: el.naturalWidth ?? el.videoWidth,
        height: el.naturalHeight ?? el.videoHeight, objectFit: s.objectFit, objectPosition: s.objectPosition }
    }
    if (tag === 'svg') node.icon = { viewBox: el.getAttribute('viewBox'), fill: clean(s.fill), stroke: clean(s.stroke), strokeWidth: s.strokeWidth }
    for (const pseudo of ['before', 'after']) {
      const style = getComputedStyle(el, '::' + pseudo)
      if (!['none', 'normal'].includes(style.content)) node[pseudo] = styles(style, false)
    }
    region.sampled++
    nodes.push(node)
  }
  for (const [group, buckets] of groups) {
    let left = budgets[group]
    for (let index = 0; index < budgets[group] && left; index++) {
      for (const bucket of buckets.values()) {
        if (!bucket[index]) continue
        record(bucket[index])
        if (--left === 0) break
      }
    }
  }
  if (probe && !nodes.some(node => node.inspected)) throw new Error('No visible --inspect target')
  if (picks.size > budgets.inspect) limitations.push('指定元素按区域优先抽样，最多 24 个。')
  if (demos.size) limitations.push('演示区域依据隐藏语义或容器线索推断，控件是否可操作仍须复核。')

  // Prefer named design roles to build-generated variables. Never export
  // arbitrary CSS strings, opaque IDs or URLs as additional root variables.
  const rootStyle = getComputedStyle(root)
  const names = Array.from(rootStyle).filter(n => n.startsWith('--'))
  const design = /^--(?:[a-z0-9]+-)?(?:color|bg|surface|brand|accent|text|title|font|display|heading|body|line|leading|tracking|border|shadow|radius|rounded|space|spacing|size|padding|margin|gap|grid|width|height|duration|speed|ease|motion|transition|breakpoint|container|header|footer|page|layout)/i
  const entries = []
  for (const name of names.sort((a, b) => Number(design.test(b)) - Number(design.test(a)) || a.localeCompare(b))) {
    if (entries.length >= 512) break
    if (/token|auth|session|secret|credential|cookie|password|api[-_]?key|private|email/i.test(name)) continue
    const value = rootStyle.getPropertyValue(name).trim()
    if (!value || /(?:url\(|data:|blob:|https?:|@|\?|[a-z0-9_-]{48,})/i.test(value)) continue
    const font = /font|typeface/i.test(name) && CSS.supports('font-family', value)
    if (!CSS.supports('color', value) && !/^-?(?:\d+\.?\d*|\.\d+)(?:[a-z%]+)?$/i.test(value) && !font &&
        !(design.test(name) && ['font', 'box-shadow', 'padding', 'transition-timing-function', 'background-image']
          .some(prop => CSS.supports(prop, value)))) continue
    entries.push([name, clean(value)])
  }
  const variables = Object.fromEntries(entries)
  const sampling = { embeddedControls, seen: regions.reduce((sum, r) => sum + r.seen, 0), sampled: nodes.length,
    variableCount: names.length, sampledVariables: entries.length }
  if (names.length > entries.length) limitations.push('根变量按设计用途优先，省略敏感、非样式及超出 512 项的值。')

  const media = new Set()
  const containers = new Set()
  const sheets = new Set()
  let unreadable = 0
  function scan(sheet) {
    if (!sheet || sheets.has(sheet)) return
    sheets.add(sheet)
    try { walk(sheet.cssRules) } catch { unreadable++ }
  }
  function walk(rules) {
    for (const rule of rules) {
      if (rule instanceof CSSMediaRule) media.add(rule.conditionText)
      if (typeof CSSContainerRule !== 'undefined' && rule instanceof CSSContainerRule) {
        containers.add(rule.conditionText)
      }
      if (rule.styleSheet) scan(rule.styleSheet)
      if (rule.cssRules) walk(rule.cssRules)
    }
  }
  for (const sheet of [...document.styleSheets, ...document.adoptedStyleSheets]) scan(sheet)
  if (unreadable) limitations.push(`${unreadable} 份样式表无法读取规则，计算样式仍可用。`)
  if (media.size > 80 || containers.size > 40) limitations.push('查询条件已截断。')
  return {
    viewport, page, nodes, regions, sampling, variables, limitations,
    media: [...media].slice(0, 80).map(condition => ({ condition, matches: matchMedia(condition).matches })),
    containers: [...containers].slice(0, 40),
  }
}
