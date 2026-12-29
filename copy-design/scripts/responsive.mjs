import { join } from 'node:path'

// Use integer CSS pixel neighbours, including exclusive ranges and fractional endpoints.
// Chromium's default media-query em is 16px. Verify the whole condition with matchMedia.
function mediaEdges(media, untested) {
  const pairs = new Map()
  for (const { condition } of media ?? []) {
    if (!/\bwidth\b/i.test(condition)) continue
    const edges = new Set()
    const add = (op, value, unit) => {
      const n = Number(value) * (unit === 'px' ? 1 : 16)
      if (op === '>=' || op === '<' || op === '=') edges.add(Math.ceil(n) - 1)
      if (op === '<=' || op === '>' || op === '=') edges.add(Math.floor(n))
    }
    for (const [, prefix, op, n, unit] of condition.matchAll(
      /(?:^|[\s(])(?:(min|max)-)?width\s*(:|[<>]=?|=)\s*([\d.]+)(px|r?em)\b/g))
      add(prefix ? (prefix === 'min' ? '>=' : '<=') : op === ':' ? '=' : op, n, unit)
    for (const [, n, unit, op] of condition.matchAll(/([\d.]+)(px|r?em)\s*([<>]=?|=)\s*width\b/g))
      add(op.replace(/[<>]/, c => c === '>' ? '<' : '>'), n, unit)
    if (!edges.size) untested.push({ condition, reason: '无法解析为视口宽度' })
    for (const lower of edges) {
      if (!Number.isInteger(lower) || lower < 240 || lower >= 2560) {
        untested.push({ condition, reason: '超出 240–2560px 探测范围' })
        continue
      }
      if (!pairs.has(lower)) pairs.set(lower, [])
      pairs.get(lower).push(condition)
    }
  }
  return [...pairs].sort((a, b) => b[1].length - a[1].length)
}

// Label only structural paths. Avoid recording names, URLs, class strings or input values.
function findTargets() {
  const result = {}
  const owners = {}
  const limits = []
  const main = document.querySelector('main,[role="main"]') || document.body
  const footer = document.querySelector('footer,[role="contentinfo"]')
  const header = document.querySelector('header,[role="banner"]')
  const seen = new Set()
  const headings = [...main.querySelectorAll('h2')]
  function pathOf(element) {
    const path = []
    for (let el = element; el && el !== document.body; el = el.parentElement) {
      let i = 1
      for (let prev = el.previousElementSibling; prev; prev = prev.previousElementSibling)
        if (prev.localName === el.localName) i++
      path.unshift(CSS.escape(el.localName) + ':nth-of-type(' + i + ')')
    }
    return ['body', ...path].join(' > ')
  }
  function add(name, element, alternatives = []) {
    if (!element || seen.has(element)) return
    seen.add(element)
    result[name] = [element, ...alternatives].map(pathOf).join(', ')
    // Document-order hints are anonymous and stay useful when a class is rehashed.
    const before = headings.findLastIndex(h => h === element ||
      (h.compareDocumentPosition(element) & Node.DOCUMENT_POSITION_FOLLOWING))
    owners[name] = footer?.contains(element) ? 'footer' : header?.contains(element) ? 'header'
      : before >= 0 ? 'h2-' + (before + 1) : 'lead'
  }
  add('header', header)
  add('navigation', document.querySelector('nav,[role="navigation"]'))
  add('main', main)
  add('footer', footer)
  const title = main.querySelector('h1')
  add('h1', title)
  add('h1-parent', title?.parentElement)
  add('h1-wrapper', title?.parentElement?.parentElement)
  headings.forEach((h, i) => { if (i < 12 || i === headings.length - 1) add('h2-' + (i + 1), h) })
  const controls = [...main.querySelectorAll('a[href],button,[role="button"]')].filter(el =>
    !el.closest('header,nav,footer') && el.checkVisibility() && el.getBoundingClientRect().height >= 20)
  // A section can have no H2 or open with one. Keep responsive alternatives local to
  // the same section and heading interval, but look for repeated actions across them.
  const owner = el => el.closest('section,article,[role="region"]') || main
  const preceding = el => headings.findLast(h => h.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING)
  const local = (a, b) => owner(a) === owner(b) && preceding(a) === preceding(b)
  const label = el => el.textContent.replace(/\s+/g, ' ').trim()
  // Compare browser-resolved URLs in memory only. Equal text on two different links
  // does not establish that they invoke the same action.
  const equivalent = (a, b) => a.localName === b.localName && (a.localName !== 'a' || a.href === b.href) &&
    label(a) && label(a) === label(b)
  const alternatives = el => el.matches('a[href]') ? [...main.querySelectorAll('a[href]')].filter(other =>
    other !== el && !other.closest('nav,header,footer') && equivalent(el, other) &&
    local(el, other) && !other.checkVisibility()).slice(0, 3) : []
  for (const [index, el] of controls.slice(0, 3).entries()) {
    if (seen.has(el)) continue
    add('action-' + (index + 1), el, alternatives(el))
    const last = controls.findLast(other => !seen.has(other) && equivalent(el, other) && !local(el, other))
    if (last) add('action-repeat-' + (index + 1), last, alternatives(last))
  }

  // Keep large grids in different sections, including ones that start as a single column.
  function grids(root, name, cap) {
    if (!root) return
    let count = 0
    const elements = root.querySelectorAll('div,section,article,ul,ol,nav,aside')
    if (elements.length > 3000) limits.push(name + '候选超过 3000 个，需检查末段。')
    for (const el of [...elements].slice(0, 3000)) {
      if (el.children.length < 2 || seen.has(el) || !getComputedStyle(el).display.includes('grid')) continue
      const rect = el.getBoundingClientRect()
      if (rect.width < root.clientWidth * 0.42 || rect.height < 35) continue
      if (count >= cap) { limits.push(name + '超过采样上限 ' + cap + '，需检查未覆盖区域。'); break }
      add(name + ++count, el)
    }
  }
  grids(footer, 'footer-grid-', 3)
  grids(main, 'grid-', 32)
  // Section spacing often lives on a wrapper, outside both its heading and its grid.
  headings.forEach((heading, i) => {
    const section = owner(heading)
    if (section !== main && (i < 12 || i === headings.length - 1)) add('section-' + (i + 1), section)
  })
  return { targets: result, owners, limits }
}

async function measure({ targets, conditions }) {
  // Let resize handlers and finite transitions settle. Never wait for looping animations.
  await new Promise(done => setTimeout(done, 100))
  const running = document.getAnimations().filter(a => a instanceof CSSTransition)
  if (running.length) await Promise.race([
    Promise.allSettled(running.map(a => a.finished)), new Promise(done => setTimeout(done, 300))
  ])
  // A <picture> can swap to an unloaded lazy source on resize, shifting every later section.
  // Revisit only pending large images and restore the scroll position before using coordinates.
  const pending = () => [...document.images].filter(el => el.checkVisibility({checkVisibilityCSS:true})
    && el.getBoundingClientRect().width >= 80 && (!el.complete || !el.naturalWidth))
  const changed = pending()
  if (changed.length) {
    const top = scrollY, left = scrollX
    try {
      for (const el of changed.slice(0, 16)) {
        if (el.complete) continue
        window.scrollTo({ top: scrollY + el.getBoundingClientRect().y - innerHeight * 0.25, behavior: 'instant' })
        await new Promise(resolve => requestAnimationFrame(resolve))
      }
      await Promise.race([Promise.allSettled(changed.slice(0,16).map(el => el.decode())),
        new Promise(resolve => setTimeout(resolve, 1200))])
    } finally {
      window.scrollTo({ top, left, behavior:'instant' })
      await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
    }
  }
  const round = n => Math.round(n * 100) / 100
  const present = el => el.checkVisibility({ checkVisibilityCSS: true }) && el.getClientRects().length
  const items = {}
  for (const [name, selector] of Object.entries(targets)) {
    const el = [...document.querySelectorAll(selector)].find(present)
    if (!el) { items[name] = { display: 'hidden' }; continue }
    const css = getComputedStyle(el)
    const r = el.getBoundingClientRect()
    const item = items[name] = { display: css.display, x: round(r.x), y: round(r.y + scrollY),
      width: round(r.width), height: round(r.height), paddingLeft: parseFloat(css.paddingLeft),
      paddingTop: parseFloat(css.paddingTop), paddingBottom: parseFloat(css.paddingBottom),
      marginLeft: parseFloat(css.marginLeft), marginTop: parseFloat(css.marginTop), marginBottom: parseFloat(css.marginBottom) }
    if (/^h[12]$/.test(el.localName) || name.startsWith('action-')) item.fontSize = parseFloat(css.fontSize)
    if (name.startsWith('action-')) {
      const range = document.createRange()
      range.selectNodeContents(el)
      item.fragments = range.getClientRects().length
    }
    if (css.display.includes('flex')) item.direction = css.flexDirection
    if (/flex|grid/.test(css.display)) {
      for (const key of ['rowGap', 'columnGap']) {
        if (css[key] === 'normal') item[key] = 0
        else if (css[key].endsWith('px')) item[key] = parseFloat(css[key])
      }
    }
    if (css.display.includes('grid')) {
      const tracks = (css.gridTemplateColumns.replace(/\[[^\]]*\]/g, '').match(/[\d.]+px/g) ?? [])
        .map(parseFloat).filter(n => n > 0)
      item.columns = tracks.length
      if (tracks.length > 1 && tracks.length <= 24) {
        const sum = tracks.reduce((a, b) => a + b, 0)
        item.columnShares = tracks.map(n => round(100 * n / sum))
      }
    }
    if (name === 'header' || name === 'navigation') {
      item.links = [...el.querySelectorAll('a[href]')].filter(present).length
      item.buttons = [...el.querySelectorAll('button,[role="button"]')].filter(present).length
    }
  }
  const pendingImages = pending().length
  return { width: innerWidth, pageHeight: document.scrollingElement.scrollHeight, pendingImages,
    overflow: Math.max(0, document.documentElement.scrollWidth - innerWidth),
    matched: conditions.filter(c => matchMedia(c).matches), items }
}

function differences(a, b, structuralOnly = false) {
  const changes = []
  for (const [target, x] of Object.entries(a.items)) {
    const y = b.items[target]
    // No heading heights or raw positions: normal wrapping and fluid layouts move both.
    const fields = ['display', 'links', 'buttons', 'columns', 'direction']
    if (!structuralOnly) {
      fields.push('fontSize', 'paddingLeft', 'paddingTop', 'paddingBottom', 'marginLeft',
        'marginTop', 'marginBottom', 'rowGap', 'columnGap')
      // A fixed rail plus a fluid track naturally changes share across distant samples.
      // Only report sizeable jumps across adjacent CSS pixels, with equal track counts.
      if (b.width - a.width === 1 && x.columnShares && y.columnShares && x.columns === y.columns &&
          x.columnShares.some((n, i) => Math.abs(n - y.columnShares[i]) >= 2))
        changes.push({ target, property: 'columnShares', lower: x.columnShares, upper: y.columnShares })
    }
    if (!structuralOnly && target.startsWith('action-') && x.fragments === y.fragments &&
        Math.max(x.height, y.height) <= 96) fields.push('height')
    for (const property of fields) {
      const lower = x[property], upper = y[property]
      if (lower == null || upper == null || lower === upper) continue
      if (typeof lower === 'number' && Math.abs(lower - upper) < (property.startsWith('margin') ? 2 : 1)) continue
      changes.push({ target, property, lower, upper })
    }
  }
  return changes
}

export async function probeResponsive(page, data, outDir) {
  const origin = page.viewportSize()
  const height = Math.min(origin.height, 1200)
  const { targets, owners, limits } = await page.evaluate(findTargets)
  const untested = [], candidates = [], breakpoints = [], samples = new Map()
  const limitations = [...limits, '仅检查初始布局选定的元素。相邻宽度的变化与媒体条件同时出现，不能单独证明因果。容器查询未换算为视口断点。']
  const pairs = mediaEdges(data.media, untested)
  const conditions = [...new Set(pairs.flatMap(([, queries]) => queries))]
  const options = { targets, conditions }
  const sample = async width => {
    if (!samples.has(width)) {
      await page.setViewportSize({ width, height })
      samples.set(width, await page.evaluate(measure, options))
    }
    return samples.get(width)
  }
  const compare = async (lower, queries) => {
    const upper = lower + 1
    const a = await sample(lower), b = await sample(upper)
    if (a.width !== lower || b.width !== upper) {
      untested.push({ lower, upper, reason: '页面实际宽度与请求的视口不同' })
      return
    }
    const toggled = conditions.filter(c => a.matched.includes(c) !== b.matched.includes(c))
    const changes = differences(a, b)
    candidates.push({ lower, upper, queries, toggled, changeCount: changes.length })
    if (changes.length) breakpoints.push({ lower, upper, conditions: toggled, changes, screenshots: [] })
  }
  try {
    for (const [i, [lower, queries]] of pairs.entries()) {
      if (i < 16) {
        await compare(lower, queries)
        // Subpixel media bounds can round to a neighbouring CSS pixel in the browser.
        if (!candidates.at(-1)?.toggled.length && queries.some(q => /\d\.\d/.test(q))) {
          for (const edge of [lower - 1, lower + 1]) {
            if (pairs.some(([x]) => x === edge) || candidates.some(c => c.lower === edge)) continue
            const a = await sample(edge), b = await sample(edge + 1)
            if (queries.some(q => a.matched.includes(q) !== b.matched.includes(q))) await compare(edge, queries)
          }
        }
      } else untested.push({ lower, upper: lower + 1, queries, reason: '超出 16 组媒体条件预算' })
    }
    // Look for unaccounted structural changes, including JS-driven menus and auto-fit.
    for (const width of [360, 768, 1024, 1440]) await sample(width)
    const widths = [...samples.keys()].sort((a, b) => a - b)
    let budget = 18
    async function refine(lo, hi) {
      if (!differences(samples.get(lo), samples.get(hi), true).length) return
      if (hi - lo === 1) {
        if (!candidates.some(c => c.lower === lo)) await compare(lo, [])
      } else if (budget > 0) {
        const mid = Math.floor((lo + hi) / 2)
        budget--
        await sample(mid)
        await refine(lo, mid)
        await refine(mid, hi)
      } else untested.push({ lower: lo, upper: hi, reason: '仅证实区间内结构变化，需继续缩小范围' })
    }
    for (let i = 1; i < widths.length; i++) await refine(widths[i - 1], widths[i])
    // Save evidence for the largest observed transitions, not every CSS declaration.
    for (const pair of [...breakpoints].sort((a, b) => b.changes.length - a.changes.length).slice(0, 6)) {
      for (const width of [pair.lower, pair.upper]) {
        const file = 'break-' + width + '.png'
        try {
          await page.setViewportSize({ width, height })
          await page.waitForTimeout(350)
          await page.screenshot({ path: join(outDir, file), timeout: 3500 })
          pair.screenshots.push(file)
        } catch { limitations.push(width + 'px 截图失败。') }
      }
    }
  } finally { await page.setViewportSize(origin) }
  if (breakpoints.some(p => !p.conditions.length))
    limitations.push('无匹配媒体条件的变化仅为实测现象，可能来自容器、网格自动排布或脚本。')
  const pending = [...samples.values()].filter(s => s.pendingImages).map(s => s.width)
  if (pending.length) limitations.push('以下宽度有图片未加载，纵坐标需独立补拍后再用：' + pending.join(', '))
  return { height, targets, owners, samples: [...samples.values()].sort((a, b) => a.width - b.width),
    breakpoints: breakpoints.sort((a, b) => a.lower - b.lower), candidates, untested,
    containers: data.containers ?? [], limitations }
}
