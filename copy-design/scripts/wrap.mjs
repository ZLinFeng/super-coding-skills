// Run on explicitly selected public copy. Never include arbitrary DOM strings in Markdown.
async function measure({ selectors, includeEndText }) {
  const wait = ms => new Promise(resolve => setTimeout(resolve, ms))
  // Layout first: resizing can trigger a previously unused font or a style transition.
  await wait(45)
  document.body?.getBoundingClientRect()
  const transitions = document.getAnimations().filter(a => a instanceof CSSTransition &&
    /font|width|padding|margin|spacing|line-height|grid/.test(a.transitionProperty))
  await Promise.race([wait(450), Promise.allSettled([document.fonts.ready, ...transitions.map(a => a.finished)])])
  const items = {}, limits = new Set()
  const privateFields = 'input,textarea,select,option,script,style,noscript,svg,[contenteditable],[role="textbox"],[role="searchbox"],[data-private],[data-sensitive]'
  const visible = el => el.checkVisibility({ checkVisibilityCSS: true, checkOpacity: true })
  const round = n => Math.round(n * 100) / 100
  const px = value => parseFloat(value) || 0
  const textStyles = ['fontFamily','fontSize','fontWeight','fontStyle','fontVariationSettings','lineHeight',
    'letterSpacing','wordSpacing','textTransform','whiteSpace','textWrap','wordBreak','overflowWrap',
    'hyphens','lineBreak','textAlign','textIndent','textOverflow','webkitLineClamp','writingMode','direction','display']
  const cssOf = s => Object.fromEntries(textStyles.map(k => [k, s[k]?.slice(0, 180) ?? '']))
  const content = (el, s) => {
    const pad = px(s.paddingLeft) + px(s.paddingRight)
    const border = pad + px(s.borderLeftWidth) + px(s.borderRightWidth)
    const computed = parseFloat(s.width)
    return round(Math.max(0, Number.isFinite(computed) ? computed - (s.boxSizing === 'border-box' ? border : 0)
      : el.clientWidth - pad))
  }
  let remaining = 6144
  function read(el, id, index) {
    const result = { index, tag: el.localName, visible: visible(el) }
    if (!result.visible) return result
    const rect = el.getBoundingClientRect(), style = getComputedStyle(el)
    let block = el
    while (block.parentElement && ['inline','contents'].includes(getComputedStyle(block).display)) block = block.parentElement
    result.css = cssOf(style)
    result.availableWidth = content(block, getComputedStyle(block))
    result.widthSource = block === el ? 'self' : 'ancestor'
    result.height = round(rect.height)
    if (style.writingMode !== 'horizontal-tb') {
      limits.add(id + ' vertical-writing')
      return result
    }
    const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT)
    const lines = [], runs = [], range = document.createRange()
    let cursor = 0, visited = 0, count = 0, node, raw = '', section, pending = false
    function hard(reason) {
      if (!lines.length || pending) lines.push({ end:cursor, width:0, text:'' })
      lines.at(-1).breakAfter = reason
      pending = true
    }
    outer: while ((node = walker.nextNode())) {
      if (++visited > 320) { result.truncated = true; break }
      if (node.nodeType === Node.ELEMENT_NODE) {
        if (node.localName === 'br' && visible(node) && !node.closest(privateFields)) hard('br')
        continue
      }
      const parent = node.parentElement, css = getComputedStyle(parent)
      if (parent.closest(privateFields) || css.visibility !== 'visible' || (css.display !== 'contents' && !visible(parent))) continue
      const preserve = /^(pre|break-spaces)/.test(css.whiteSpace)
      let local = parent
      while (local !== el && /^(inline(-.*)?|contents)$/.test(getComputedStyle(local).display)) local = local.parentElement
      const run = { tag:parent.localName, start:cursor + 1 }
      let offset = 0
      for (const c of node.data) {
        if (++count > 640 || --remaining < 0) { result.truncated = true; break outer }
        if (includeEndText) raw += c
        range.setStart(node, offset)
        offset += c.length
        range.setEnd(node, offset)
        if (c === '\n' && preserve) { hard('newline'); continue }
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
        if (!r.height) continue
        const space = /\s/u.test(c)
        if (!space) cursor++
        if (!r.width) {
          if (!space && lines.length) lines.at(-1).end = cursor
          continue
        }
        let last = lines.at(-1)
        const overlap = last ? Math.min(r.bottom,last.bottom) - Math.max(r.top,last.top) : 0
        if (!last || pending || overlap < Math.min(last.bottom - last.top, r.height) / 2) {
          if (space && !preserve) continue
          if (last && !pending) last.breakAfter = local === section ? 'wrap' : 'block'
          lines.push(last = { top:r.top, left:r.left, right:r.right, bottom:r.bottom, text:'' })
          pending = false
        }
        last.left = Math.min(last.left,r.left)
        last.right = Math.max(last.right,r.right)
        last.top = Math.min(last.top,r.top)
        last.bottom = Math.max(last.bottom,r.bottom)
        last.end = cursor
        if (includeEndText) last.text += c
        section = local
      }
      if (cursor >= run.start && parent !== el) {
        if (runs.length < 16) runs.push({ ...run, end:cursor, display:css.display, whiteSpace:css.whiteSpace,
          fontFamily:css.fontFamily.slice(0,180), fontSize:css.fontSize, fontWeight:css.fontWeight, letterSpacing:css.letterSpacing })
        else limits.add(id + ' inline-run-limit')
      }
    }
    if (result.truncated) limits.add(id + ' text-limit')
    const expose = includeEndText && !result.truncated && !/@|https?:|[?&][^\s=]+=|[\d -]{13,}|[a-z0-9_-]{40,}/i.test(raw)
    const clip = ['hidden','clip','auto','scroll'].includes(style.overflowY)
    const all = lines.map(l => {
      const out = { end:l.end, breakAfter:l.breakAfter ?? 'end', width:round(l.width ?? (l.right - l.left)) }
      if (l.top != null) {
        out.x = round(l.left - rect.left)
        out.y = round(l.top - rect.top)
        if (clip && (l.top >= rect.bottom || l.bottom <= rect.top)) out.clipped = true
      }
      if (expose) out.tail = [...l.text.trim()].slice(-12).join('')
      return out
    })
    result.runs = runs
    result.lines = all.filter(l => !l.clipped)
    result.lineCount = result.lines.length
    result.clippedLines = all.length - result.lineCount
    result.characters = cursor
    return result
  }
  // Allocate the first match to each selector before spending the rest on repeated paragraphs.
  const matches = selectors.map(selector => document.querySelectorAll(selector))
  let slots = 24
  for (let j = 0; j <= 24; j++) {
    for (const [i, list] of matches.entries()) {
      if (list.length <= j) continue
      const prefix = 'text-' + (i+1)
      if (!slots) { limits.add(prefix + ' match-limit'); continue }
      const el = list[j], id = prefix + '-' + (j+1)
      if (!el.closest(privateFields)) items[id] = read(el, id, j+1)
      slots--
    }
  }
  if (document.fonts.status !== 'loaded') limits.add('fonts-loading')
  if (transitions.some(a => a.playState === 'running')) limits.add('transition-running')
  return { width:innerWidth, items, limits:[...limits] }
}

function difference(a, b, gap) {
  if (a?.visible !== b?.visible) return 'visibility'
  if (!a?.visible || !a.lines || !b.lines || a.truncated || b.truncated) return
  if (a.tag !== b.tag || a.characters !== b.characters) return 'content'
  const shape = t => t.lines.map(l => l.end + '-' + l.breakAfter).join('/')
  const forced = t => t.lines.filter(l => ['br','newline','block'].includes(l.breakAfter))
    .map(l => l.end + '-' + l.breakAfter).join('/')
  if (forced(a) !== forced(b)) return 'forced'
  if (shape(a) === shape(b) && a.clippedLines === b.clippedLines) return
  if (a.clippedLines || b.clippedLines) return 'clip'
  const shift = b.availableWidth - a.availableWidth
  if (shift < -1 || shift > gap * 2 + 1 || JSON.stringify(a.css) !== JSON.stringify(b.css) ||
    JSON.stringify(a.runs) !== JSON.stringify(b.runs)) return 'layout'
  return a.lineCount === b.lineCount ? 'redistribution' : 'wrap'
}

function compare(a, b) {
  const changes = [], gap = b.width - a.width
  for (const id of new Set([...Object.keys(a.items), ...Object.keys(b.items)])) {
    const kind = difference(a.items[id], b.items[id], gap)
    if (kind) changes.push({ id, kind, lower:a.width, upper:b.width, exact:gap === 1 })
  }
  return changes
}

export async function probeWrap(page, selectors, widths, opts = {}) {
  if (!Array.isArray(selectors) || !selectors.length || selectors.length > 16 ||
    selectors.some(s => typeof s !== 'string' || !s.trim() || s.length > 512))
    throw Error('Expected 1–16 public text selectors, up to 512 characters each.')
  if (!Array.isArray(widths) || !widths.length || widths.some(w => !Number.isInteger(w) || w < 1 || w > 8192))
    throw Error('Expected an array of viewport widths from 1 to 8192.')
  const seeds = [...new Set(widths)].sort((a,b) => a-b)
  const budget = opts.maxProbes ?? Math.max(48, seeds.length)
  if (!Number.isInteger(budget) || budget < seeds.length || budget > 96)
    throw Error('Wrap probe budget must cover all seed widths and cannot exceed 96.')
  const viewport = page.viewportSize()
  if (!viewport) throw Error('Wrap probing requires an explicit viewport.')
  const original = await page.evaluate(() => ({ left:scrollX, top:scrollY }))
  const samples = [], limits = new Set()
  const read = async width => {
    await page.setViewportSize({ width, height:viewport.height })
    const data = await page.evaluate(measure, { selectors, includeEndText:opts.includeEndText === true })
    if (width !== data.width) throw Error('Wrap sampling requires viewport CSS pixels equal to the requested width.')
    for (const issue of data.limits) limits.add(issue)
    samples.push(data)
    samples.sort((a,b) => a.width - b.width)
  }
  try {
    for (const width of seeds) await read(width)
    // First look inside wide intervals, even if both endpoints have the same number and distribution of lines.
    // Then refine observed transitions instead of assuming one monotone threshold per selector.
    const scouts = Math.min(8, Math.ceil((budget - seeds.length) / 4))
    while (samples.length < budget) {
      const gaps = []
      for (let i = 1; i < samples.length; i++) {
        const a = samples[i-1], b = samples[i], gap = b.width - a.width
        if (gap <= 1) continue
        const changes = compare(a,b)
        if (samples.length - seeds.length >= scouts && !changes.length) continue
        gaps.push({ mid:Math.floor((a.width+b.width)/2), gap, value:changes.some(c=>c.kind !== 'redistribution') ? 1 : 0 })
      }
      if (!gaps.length) break
      const scout = samples.length - seeds.length < scouts
      gaps.sort((a,b) => (scout ? 0 : b.value - a.value) || b.gap - a.gap)
      await read(gaps[0].mid)
    }
  } finally {
    await page.setViewportSize(viewport)
    await page.evaluate(async pos => {
      await new Promise(done => setTimeout(done, 50))
      window.scrollTo({ ...pos, behavior:'instant' })
    }, original)
  }
  const changes = samples.slice(1).flatMap((b,i) => compare(samples[i],b))
  if (changes.some(c => !c.exact)) limits.add('interval-only')
  for (let i = 0; i < selectors.length; i++)
    if (!samples.some(s => Object.keys(s.items).some(id => id.startsWith('text-' + (i+1) + '-') && s.items[id].visible)))
      limits.add('text-' + (i+1) + ' no-visible-match')
  if (samples.some((s,i) => i && s.width - samples[i-1].width > 1)) limits.add('unsampled-widths')
  return { selectors, seeds, height:viewport.height, budget, samples, changes, limitations:[...limits] }
}

const labels = { visibility:'显隐', content:'内容变化', forced:'强制换行或分块', layout:'换行伴随样式或宽度变化',
  wrap:'行数变化', redistribution:'行末变化', clip:'裁切变化' }
function number(n) {
  if (!Number.isFinite(n) || n < 0) throw Error('Invalid wrap measurement')
  return String(Math.round(n*100)/100)
}
function describe(item) {
  if (!item) return '未匹配'
  if (!item.visible) return '隐藏'
  if (!item.lines) return '不支持'
  const lines = item.lines.slice(0, 8).map(l => number(l.end) + (['br','block','newline'].includes(l.breakAfter) ? '!' : '') +
    '/' + number(l.width))
  const more = item.lines.length > 8 ? ' …' : ''
  const status = (item.truncated ? ' 截断' : '') + (item.clippedLines ? ' 裁切' : '')
  return number(item.availableWidth) + 'px ' + number(item.lineCount) + '行 ' + lines.join('、') + more + status
}
export function wrapRows(report) {
  if (!report?.samples?.length || !Array.isArray(report.changes)) throw Error('Expected a wrap.json report')
  const byWidth = new Map(report.samples.map(s => [s.width,s.items]))
  const rows = [], first = report.samples[0]
  const checked = id => {
    if (typeof id !== 'string' || !/^text-\d+-\d+$/.test(id)) throw Error('Invalid wrap target')
    return id
  }
  for (const [id, item] of Object.entries(first.items)) rows.push([number(first.width),checked(id),'起始',describe(item)])
  for (const {id,kind,lower,upper} of report.changes) {
    if (!Object.hasOwn(labels, kind)) throw Error('Invalid wrap change')
    const range = number(lower) + ' → ' + number(upper) + (upper-lower === 1 ? '' : ' 区间')
    rows.push([range,checked(id),labels[kind],describe(byWidth.get(lower)[id]) + ' → ' + describe(byWidth.get(upper)[id])])
  }
  return rows
}
export function wrapTable(report) {
  const rows = wrapRows(report)
  if (!rows.length) return ''
  return ['| 视口宽度 | 文字编号 | 观察 | 可用宽 行数 行末非空白字符序号/行宽px，! 为强制断行或分块 |',
    '| --- | --- | --- | --- |', ...rows.map(row => '| ' + row.join(' | ') + ' |')].join('\n') + '\n'
}
