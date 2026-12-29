// Read-only, bounded samples. Keep labels, site-defined identifiers and URLs out of this report.
export async function measureDensity(page) {
  return page.evaluate(() => {
    const groups = [], ellipsisRisks = [], compactNumbers = [], numericOverflowRisks = []
    const coverage = { visited: 0, scanLimited: false, itemLimited: false, groupCandidates: 0, riskCount: 0, skippedLabels: 0,
      compactCount: 0, numericOverflowCount: 0 }
    const limitations = [
      '仅测主文档中有布局的代表样本。跨宽度时按位置与截图核对，DOM 路径可能变化。',
      '首排按顶边相差不超过 1px 的样本推断。非等高、错位、横滑和变换需看图复核。',
      '省略风险仅测单行横排文字，未覆盖多行裁切、伪元素和图标挤占。',
      '视口数量仅计样本中完整落在视口和祖先滚动区域内的矩形，无法判断遮挡。',
      '数字越界仅查短数字文本超过所属按钮或表格单元格左右外框 1px 以上的风险。跳过省略和横滚，裁切或相邻遮挡须看图判断。',
      '数量级仅筛查短文本中的 k/K/M/B、万和亿，可能有单位歧义或漏掉跨元素文字。属性与控件只提供线索，精确值和键盘、触屏操作须另测。'
    ]
    const result = { groups, ellipsisRisks, compactNumbers, numericOverflowRisks, coverage, limitations }
    if (!document.body) return result
    const round = n => Math.round(n * 1000) / 1000
    const px = value => parseFloat(value) || 0
    const privateOrHidden = 'script,style,template,noscript,svg,canvas,iframe,[hidden],[inert],[aria-hidden="true"],[contenteditable],input,textarea,select,option,[role="textbox"],[role="searchbox"],[data-private],[data-sensitive]'
    const visible = el => {
      if (el.closest(privateOrHidden) || !el.checkVisibility({ checkVisibilityCSS: true, checkOpacity: true })) return false
      const css = getComputedStyle(el)
      if (css.clip !== 'auto' || /^inset\((?:50|100)%\)/.test(css.clipPath)) return false
      const r = el.getBoundingClientRect()
      return r.width > 2 && r.height > 2 && r.right + scrollX > 0 && r.bottom + scrollY > 0
    }
    // Numeric child paths are valid CSS selectors without leaking IDs, classes or custom tag names.
    function path(el) {
      const steps = []
      for (; el && el !== document.body; el = el.parentElement) {
        let i = 1
        for (let prev = el.previousElementSibling; prev; prev = prev.previousElementSibling) i++
        steps.unshift(' > :nth-child(' + i + ')')
      }
      return 'body' + steps.join('')
    }
    const point = r => ({ x: round(r.left + scrollX), y: round(r.top + scrollY) })
    function textStyle(el) {
      const s = getComputedStyle(el)
      return { fontSize: px(s.fontSize), lineHeight: s.lineHeight === 'normal' ? null : round(px(s.lineHeight)) }
    }
    function firstText(el) {
      const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT)
      for (let i = 0; i < 32; i++) {
        const n = walker.nextNode()
        if (!n) break
        if (n.nodeType === Node.TEXT_NODE && visible(n.parentElement) && n.substringData(0, 512).trim()) return textStyle(n.parentElement)
      }
      return null
    }
    function inViewport(el, r) {
      if (r.top < 0 || r.left < 0 || r.bottom > innerHeight || r.right > innerWidth) return false
      for (let p = el.parentElement; p && p !== document.scrollingElement; p = p.parentElement) {
        const s = getComputedStyle(p)
        if (s.overflow === 'visible' || s.display === 'contents' || s.display === 'inline') continue
        const box = p.getBoundingClientRect()
        const top = box.top + p.clientTop, left = box.left + p.clientLeft
        // clientHeight/clientWidth round fractional CSS sizes to integers.
        if (s.overflowY !== 'visible' && (r.top < top - .5 || r.bottom > top + p.clientHeight + .5)) return false
        if (s.overflowX !== 'visible' && (r.left < left - .5 || r.right > left + p.clientWidth + .5)) return false
      }
      return true
    }
    // Only inspect direct text. Never serialize amounts, attributes or neighboring text.
    const numeric = /^[+−-]?[$€£¥]?\s*\d+(?:[., \u00a0\u202f]\d+)*(?:\s*(?:[%‰kKMB万亿]|pp|hrs?|s|h))?$/
    function checkNumericBounds(el, node) {
      const host = el.closest('button,[role="button"],td,th,[role="cell"],[role="gridcell"]')
      if (!host || !visible(el) || !visible(host)) return
      for (let p = el; ; p = p.parentElement) {
        const css = getComputedStyle(p)
        if (css.writingMode !== 'horizontal-tb' || css.textOverflow === 'ellipsis' ||
            ['auto','scroll'].includes(css.overflowX) || css.transform !== 'none') return
        if (p === host) break
        if (['absolute','fixed'].includes(css.position)) return
      }
      const range = document.createRange()
      range.setStart(node, node.length - node.data.trimStart().length)
      range.setEnd(node, node.data.trimEnd().length)
      const text = range.getBoundingClientRect(), box = host.getBoundingClientRect()
      const left = Math.max(0, box.left - text.left), right = Math.max(0, text.right - box.right)
      if (!text.width || !text.height || Math.max(left,right) <= 1) return
      coverage.numericOverflowCount++
      if (numericOverflowRisks.length < 8) numericOverflowRisks.push({
        selector: path(el), container: path(host), ...point(text), textWidth: round(text.width),
        containerWidth: round(box.width), leftExcess: round(left), rightExcess: round(right)
      })
    }
    const compact = /(?<![a-zA-Z0-9_:/.,-])[-+−]?\d+(?:[.,]\d+)*\s*(?:[kKMB](?![a-zA-Z0-9_])|[万亿])/
    function checkNumber(el) {
      if (el.childNodes.length > 12) return
      let match = false
      for (const n of el.childNodes) {
        if (n.nodeType !== Node.TEXT_NODE || n.length > 128) continue
        if (n.length <= 48 && numeric.test(n.data.trim())) checkNumericBounds(el, n)
        if (compact.test(n.data)) match = true
      }
      if (!match || !visible(el)) return
      coverage.compactCount++
      if (compactNumbers.length >= 8) return
      const control = el.closest('button,a[href],summary,[role="button"],[role="link"],[role="tab"],[popovertarget]')
      const hasControl = !!control && visible(control)
      const nodes = hasControl && control !== el ? [el, control] : [el]
      const has = name => nodes.some(n => n.getAttribute(name)?.trim())
      compactNumbers.push({
        selector: path(el), inViewport: inViewport(el, el.getBoundingClientRect()),
        hasControl, hasNameHint: has('aria-label') || has('aria-labelledby'),
        hasTitle: has('title'), hasDisclosure: nodes.some(n => n.matches('summary,[aria-expanded],[popovertarget]')) ||
          nodes.some(n => n.hasAttribute('aria-haspopup') && n.getAttribute('aria-haspopup') !== 'false')
      })
    }
    function checkLabel(el, css) {
      if (css.textOverflow !== 'ellipsis' || !['hidden', 'clip'].includes(css.overflowX) ||
          css.writingMode !== 'horizontal-tb' || !['nowrap', 'pre'].includes(css.whiteSpace) ||
          css.transform !== 'none' || !visible(el)) return
      // Restrict to plain text or a short group of inline text runs. Avoid measuring
      // accessible-only text, nested controls, images and multi-line fragments as glyphs.
      if (el.childNodes.length > 24) { coverage.skippedLabels++; return }
      const range = document.createRange()
      let left = Infinity, right = -Infinity, length = 0
      for (const child of el.childNodes) {
        if (child.nodeType === Node.ELEMENT_NODE) {
          if (!visible(child)) continue
          if (child.childElementCount || child.childNodes.length > 24 || getComputedStyle(child).display !== 'inline') {
            coverage.skippedLabels++
            return
          }
          for (const part of child.childNodes) length += part.length ?? 0
        } else if (child.nodeType === Node.TEXT_NODE) length += child.length
        else continue
        if (length > 1024) { coverage.skippedLabels++; return }
        range.selectNodeContents(child)
        for (const r of range.getClientRects()) {
          if (!r.width || !r.height) continue
          left = Math.min(left, r.left)
          right = Math.max(right, r.right)
        }
      }
      const r = el.getBoundingClientRect()
      const available = r.width - px(css.borderLeftWidth) - px(css.borderRightWidth) -
        px(css.paddingLeft) - px(css.paddingRight)
      const measured = right - left
      // Compare before rounding. Chromium can ellipsize a title for a 1/64 CSS px deficit.
      if (available <= 0 || measured <= available) return
      coverage.riskCount++
      if (ellipsisRisks.length < 8) ellipsisRisks.push({ selector: path(el), ...point(r),
        ...textStyle(el), textWidth: round(measured), availableWidth: round(available), excess: round(measured - available) })
    }
    const sets = new Map()
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_ELEMENT)
    let el
    while ((el = walker.nextNode())) {
      if (coverage.visited === 3000) { coverage.scanLimited = true; break }
      coverage.visited++
      if (!(el instanceof HTMLElement) || el.closest(privateOrHidden)) continue
      const css = getComputedStyle(el)
      checkLabel(el, css)
      checkNumber(el)
      const parent = el.parentElement
      const kind = el.matches('tr,[role="row"]') ? 'table-rows'
        : el.matches('li,[role="listitem"]') ? 'list-items'
        : el.matches('button,a[href],summary,[role="button"],[role="link"],[role="tab"]') ? 'actions'
        : el.matches('article,[role="article"]') ? 'articles'
        : getComputedStyle(parent).display.includes('grid') ? 'grid-items' : null
      if (!kind || !visible(el) || ['fixed', 'absolute'].includes(css.position)) continue
      if (kind === 'table-rows') {
        if (el.childElementCount > 128) { coverage.itemLimited = true; continue }
        if (el.closest('thead,tfoot') || el.querySelector(':scope > [role="columnheader"]') ||
          (el.matches('tr') && !el.querySelector(':scope > td'))) continue
      }
      if (!sets.has(kind)) sets.set(kind, new Map())
      const byParent = sets.get(kind)
      if (!byParent.has(parent)) byParent.set(parent, [])
      const items = byParent.get(parent)
      if (items.length < 24) items.push({ el, rect: el.getBoundingClientRect() })
      else coverage.itemLimited = true
    }
    for (const [kind, byParent] of sets) {
      const repeated = [...byParent.values()].filter(items => items.length > 1)
      coverage.groupCandidates += repeated.length
      // Prefer main content over repeated peripheral groups, but retain a mix of structures.
      const main = a => Number(!!a[0].el.closest('main,[role="main"]'))
      repeated.sort((a,b) => main(b) - main(a) || b.length - a.length)
      for (const items of repeated.slice(0, 3)) {
        items.sort((a,b) => a.rect.top - b.rect.top)
        const first = items.filter(a => a.rect.top <= items[0].rect.top + 1)
          .sort((a,b) => a.rect.left - b.rect.left)
        const next = items[first.length]
        const { el, rect } = first[0]
        const heights = items.map(a => a.rect.height).sort((a,b) => a-b)
        const mid = Math.floor(heights.length / 2)
        const median = (heights[mid] + heights[heights.length - 1 - mid]) / 2
        const sample = { kind, selector: path(el), ...point(rect), sampled: items.length, firstRowItems: first.length,
          inViewport: items.filter(a => inViewport(a.el, a.rect)).length,
          height: round(rect.height), medianHeight: round(median), text: firstText(el),
          columnGap: first.length > 1 ? round(first[1].rect.left - rect.right) : null,
          rowGap: next ? round(next.rect.top - Math.max(...first.map(a => a.rect.bottom))) : null }
        if (kind === 'table-rows') sample.visibleCells = Array.from(el.children)
          .filter(cell => cell.matches('td, th, [role="cell"], [role="gridcell"], [role="rowheader"]') && visible(cell)).length
        groups.push(sample)
      }
    }
    return result
  })
}
