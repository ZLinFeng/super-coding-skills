// Serialized via page.evaluate(measureComposition, final.nodes) after scrolling.
// All anchor and line rectangles use document CSS pixels. Child layers use their owner's origin.
export function measureComposition(nodes) {
  const anchors = [], spans = [], cards = [], demos = [], warnings = new Set()
  const round = n => Math.round(n * 100) / 100
  const box = (r, origin) => ({ x: round(r.x - (origin?.x ?? -scrollX)), y: round(r.y - (origin?.y ?? -scrollY)),
    width: round(r.width), height: round(r.height) })
  const visible = el => el.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })
  const privateFields = 'input,textarea,select,option,[contenteditable],[role="textbox"],[role="searchbox"],[data-private],[data-sensitive]'
  const safe = text => /@|https?:|[?&][^\s=]+=|[\d -]{13,}|[a-z0-9_-]{40,}/i.test(text) ? '[redacted]' : text
  function * descendants(el, limit, text = false) {
    const walker = document.createTreeWalker(el, NodeFilter.SHOW_ELEMENT | (text ? NodeFilter.SHOW_TEXT : 0))
    let n = 0, node
    while ((node = walker.nextNode())) {
      if (++n > limit) { warnings.add('descendant-limit'); break }
      yield node
    }
  }

  // Range gives inline layout widths, including spacing. It does not measure painted glyph contours.
  let remaining = 4096
  function headingLines(el) {
    const range = document.createRange(), lines = []
    let count = 0, hardBreak = null
    const vertical = getComputedStyle(el).writingMode !== 'horizontal-tb'
    if (vertical) { warnings.add('vertical-heading'); return [] }
    outer: for (const node of descendants(el, 320, true)) {
      if (node.nodeType === Node.ELEMENT_NODE) {
        if (node.matches('br') && visible(node)) hardBreak = 'br'
        continue
      }
      const parent = node.parentElement
      if (parent.closest(privateFields + ',script,style,noscript,svg') || getComputedStyle(parent).visibility !== 'visible') continue
      // A display:contents span has no box, but its text still participates in line layout.
      if (getComputedStyle(parent).display !== 'contents' && !visible(parent)) continue
      const preserve = /^(pre|break-spaces)/.test(getComputedStyle(parent).whiteSpace)
      let offset = 0
      for (const ch of node.data) {
        if (++count > 256 || --remaining < 0) { warnings.add('heading-text-limit'); break outer }
        range.setStart(node, offset)
        offset += ch.length
        range.setEnd(node, offset)
        if (ch === '\n' && preserve) { hardBreak = 'newline'; continue }
        // With auto hyphenation Chromium may include the preceding line's
        // discretionary hyphen again in the first letter of the next line.
        // Combine fragments on the current baseline only.
        const fragments = Array.from(range.getClientRects())
        let r = fragments.at(-1)
        if (!r) continue
        if (fragments.length > 1) {
          const row = fragments.filter(q => Math.abs(q.top-r.top) < 0.5)
          const left = Math.min(...row.map(q=>q.left)), right = Math.max(...row.map(q=>q.right))
          r = {left,right,width:right-left,top:r.top,bottom:r.bottom,height:r.height}
        }
        if (!r.height || !r.width) continue
        const last = lines.at(-1)
        const center = (r.top + r.bottom) / 2
        if (!last || hardBreak || center < last.top || center > last.bottom) {
          if (/^\s$/.test(ch) && !preserve) continue
          lines.push({ text: ch, breakBefore: !last ? 'start' : hardBreak || 'layout',
            left: r.left, top: r.top, right: r.right, bottom: r.bottom })
          hardBreak = null
        } else {
          last.text += !preserve && /\s/.test(ch) ? ' ' : ch
          last.left = Math.min(last.left, r.left)
          last.right = Math.max(last.right, r.right)
          last.top = Math.min(last.top, r.top)
          last.bottom = Math.max(last.bottom, r.bottom)
        }
      }
    }
    return lines.map(l => ({ text: safe(l.text.trim()), breakBefore: l.breakBefore, x: round(l.left + scrollX),
      y: round(l.top + scrollY), width: round(l.right - l.left), height: round(l.bottom - l.top) }))
  }

  const style = el => {
    const s = getComputedStyle(el)
    return { position: s.position, zIndex: s.zIndex, display: s.display, overflow: s.overflow, padding: s.padding,
      backgroundColor: s.backgroundColor, borderRadius: s.borderRadius,
      ...(s.clipPath !== 'none' ? { clipPath: true } : {}), ...(s.maskImage !== 'none' ? { masked: true } : {}) }
  }
  // Only overflow clips are geometric. Masks, occlusion and object-fit need a visual check.
  function clip(el, origin) {
    let { left, top, right, bottom } = el.getBoundingClientRect()
    let n = 0
    for (let p = el.parentElement; p && p !== document.documentElement && n < 16; p = p.parentElement, n++) {
      const s = getComputedStyle(p), r = p.getBoundingClientRect()
      if (s.overflowX !== 'visible') {
        left = Math.max(left, r.left + p.clientLeft)
        right = Math.min(right, r.left + p.clientLeft + p.clientWidth)
      }
      if (s.overflowY !== 'visible') {
        top = Math.max(top, r.top + p.clientTop)
        bottom = Math.min(bottom, r.top + p.clientTop + p.clientHeight)
      }
    }
    return box({ x: left, y: top, width: Math.max(0, right - left), height: Math.max(0, bottom - top) }, origin)
  }
  function layer(el, origin) {
    if (!el) return null
    const s = getComputedStyle(el)
    return { tag: el.localName, rect: box(el.getBoundingClientRect(), origin), clippedRect: clip(el, origin),
      css: style(el), ...(el.matches('img,video') ? { objectFit: s.objectFit, objectPosition: s.objectPosition,
        intrinsicWidth: el.naturalWidth ?? el.videoWidth, intrinsicHeight: el.naturalHeight ?? el.videoHeight } : {}) }
  }
  function card(el, id) {
    const origin = el.getBoundingClientRect()
    let media, caption, arrow, bestMedia = 0, bestCaption = -Infinity, bestArrow = -Infinity
    for (const child of descendants(el, 240)) {
      if (!visible(child) || child.closest(privateFields)) continue
      const r = child.getBoundingClientRect(), area = r.width * r.height
      if (!area) continue
      const s = getComputedStyle(child)
      const graphic = child.matches('img,video,canvas,iframe,svg')
      if (r.width >= 64 && r.height >= 48 && area > bestMedia &&
          (graphic || s.backgroundImage.includes('url(')) &&
          !child.matches('svg[class*="mask" i],svg[class*="overlay" i]')) {
        media = child
        bestMedia = area
      }
      if (r.width <= 80 && r.height <= 80 && child.matches('svg,button,[role="button"],[class*="arrow" i]')) {
        const score = (r.right - origin.left) / origin.width + (r.bottom - origin.top) / origin.height +
          (child.matches('[class*="arrow" i]') ? 2 : 0) + (child.localName === 'svg' ? 0 : 0.1)
        if (score > 1.25 && score > bestArrow) { arrow = child; bestArrow = score }
      }
      if (graphic || child.closest('svg') || r.height > origin.height * 0.85) continue
      const semantic = child.matches('p,figcaption,blockquote,h2,h3,h4,[class*="caption" i],[class*="description" i]')
      const text = Array.prototype.slice.call(child.childNodes, 0, 12)
        .some(n => n.nodeType === Node.TEXT_NODE && n.data.slice(0, 96).trim())
      if (!semantic && !text) continue
      const score = (semantic ? 2 : 0) + r.width / origin.width + (r.bottom - origin.top) / origin.height
      if (score > bestCaption) { caption = child; bestCaption = score }
    }
    // Distinguish an icon's ink box from its surrounding button, and the text
    // paragraph from the padded caption band it shares with that button.
    const glyph = arrow, textBlock = caption
    if (arrow) {
      for (let p = arrow.parentElement; p && p !== el; p = p.parentElement) {
        const r = p.getBoundingClientRect()
        if (r.width > 80 || r.height > 80 || !r.width || !r.height || (caption && p.contains(caption))) break
        if (Math.abs(r.width - r.height) <= 2 || p.matches('button,[role="button"]')) arrow = p
      }
    }
    if (caption && arrow && !caption.contains(arrow)) {
      for (let p = caption.parentElement; p && p !== el; p = p.parentElement) {
        if (media && p.contains(media)) break
        if (!p.contains(arrow)) continue
        const r = p.getBoundingClientRect()
        if (r.width >= origin.width * 0.6 && r.height > 0 && r.height <= origin.height * 0.7) caption = p
        break
      }
    }
    const result = { id, media: layer(media, origin), caption: layer(caption, origin),
      arrow: layer(arrow, origin), relation: 'unknown' }
    if (glyph !== arrow) result.glyph = layer(glyph, origin)
    if (textBlock !== caption) result.textBlock = layer(textBlock, origin)
    if (caption) {
      const s = getComputedStyle(caption)
      Object.assign(result.caption.css, { fontSize: s.fontSize, lineHeight: s.lineHeight, color: s.color })
    }
    if (media && caption) {
      const a = media.getBoundingClientRect(), b = caption.getBoundingClientRect()
      const w = Math.max(0, Math.min(a.right, b.right) - Math.max(a.left, b.left))
      const h = Math.max(0, Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top))
      result.relation = w && h ? 'overlap' : 'separate'
      result.intersection = { width: round(w), height: round(h) }
      result.captionTopMinusMediaBottom = round(b.top - a.bottom)
    }
    return result
  }

  function demo(el, id) {
    const origin = el.getBoundingClientRect()
    const parts = new Map()
    for (const child of descendants(el, 640)) {
      if (child.matches('svg,svg *') || !visible(child)) continue
      const r = child.getBoundingClientRect()
      if (r.width < 42 || r.height < 32 || r.width * r.height < origin.width * origin.height * 0.007) continue
      const rect = box(r, origin)
      const key = Object.values(rect).map(Math.round).join('/')
      const css = style(child)
      const score = (css.position === 'absolute' || css.position === 'fixed' ? 2 : 0) +
        (css.borderRadius !== '0px' ? 1 : 0) + (css.overflow !== 'visible' ? 1 : 0) +
        Math.min(1, r.width * r.height / (origin.width * origin.height))
      if (!parts.has(key) || parts.get(key).score < score) parts.set(key, { child, score })
    }
    const selected = [...parts.values()].sort((a, b) => b.score - a.score).slice(0, 20)
    return { id, parts: selected.map(p => layer(p.child, origin)), omitted: parts.size - selected.length }
  }

  const sampled = [], embedded = new Map(), cardElements = new Set()
  for (const n of nodes.slice(0, 512)) {
    const el = document.querySelector(n.selector)
    if (!el || !visible(el)) continue
    const r = el.getBoundingClientRect()
    if (!r.width || !r.height) continue
    let kind
    if (n.embedded) {
      if (r.width >= 160 && r.height >= 100 && el.matches('div,section,article,figure,aside,main')) {
        const previous = embedded.get(n.region)
        if (!previous || r.width * r.height > previous.area) embedded.set(n.region, { n, el, kind: 'demo', area: r.width * r.height })
      }
      continue
    }
    if (el.matches('h1,[role="heading"][aria-level="1"]')) kind = 'h1'
    else if (el.matches('h2,[role="heading"][aria-level="2"]')) kind = 'h2'
    else if (el.matches('header,[role="banner"]')) kind = 'header'
    else if (el.matches('footer,[role="contentinfo"]')) kind = 'footer'
    else if (n.category.startsWith('card-')) { kind = 'card'; cardElements.add(el) }
    else if (['control', 'link'].includes(n.category) && !el.closest('header,footer,nav,[role="navigation"],' + privateFields)) kind = 'action'
    if (kind) sampled.push({ n, el, kind })
  }
  sampled.push(...[...embedded.values()].slice(0, 6))
  const counts = {}
  const order = (a, b) => a.rect.y - b.rect.y || a.rect.x - b.rect.x
  for (const { n, el, kind } of sampled) {
    if (kind === 'action' && [...cardElements].some(card => card.contains(el))) continue
    const rect = box(el.getBoundingClientRect())
    anchors.push({ kind, tag: n.tag, region: n.region, selector: n.selector, rect, el, n })
  }
  anchors.sort(order)
  for (const a of anchors) {
    const { kind, el, n } = a
    delete a.el
    delete a.n
    counts[kind] = (counts[kind] || 0) + 1
    a.id = kind + '-' + counts[kind]
    a.css = style(el)
    if (/^h[12]$/.test(kind) || kind === 'action') {
      const s = getComputedStyle(el)
      Object.assign(a.css, { color: s.color, fontSize: s.fontSize, fontWeight: s.fontWeight, lineHeight: s.lineHeight,
        letterSpacing: s.letterSpacing, whiteSpace: s.whiteSpace, maxWidth: s.maxWidth })
      if (kind === 'action' && n.text && !el.closest(privateFields)) a.label = safe(n.text.slice(0, 72))
      if (kind !== 'action' && !el.closest(privateFields)) a.lines = headingLines(el)
    }
    if (kind === 'card') cards.push(card(el, a.id))
    if (kind === 'demo') demos.push(demo(el, a.id))
  }
  // Compare adjacent rows with one anchor at each top. A negative gap can mean nested or overlapping boxes.
  let prev = { id: 'top', y: 0, bottom: 0 }
  for (const a of [...anchors, { id: 'bottom', rect: { y: document.scrollingElement.scrollHeight, height: 0 } }]) {
    const { y, height } = a.rect
    if (prev.id !== 'top' && a.id !== 'bottom' && Math.abs(y - prev.y) < 1) {
      prev.bottom = Math.max(prev.bottom, y + height)
      continue
    }
    spans.push({ from: prev.id, to: a.id, topDelta: round(y - prev.y), edgeGap: round(y - prev.bottom) })
    prev = { id: a.id, y, bottom: y + height }
  }
  if (nodes.length > 512) warnings.add('node-limit')
  if (embedded.size > 6) warnings.add('demo-limit')
  return { anchors, spans, cards, demos, limitations: [...warnings] }
}
