import { join } from 'node:path'
import { settlePage } from './readiness.mjs'

// Only an explicitly selected, initially collapsed navigation button is eligible.
export async function probeMenu(page, selector, touch, directory, stem) {
  const trigger = page.locator(selector).filter({ visible: true })
  await trigger.first().waitFor({ state: 'visible' })
  if (await trigger.count() !== 1) throw new Error('Select exactly one visible navigation trigger.')
  const handle = await trigger.elementHandle()
  const eligible = el => el.matches('button[aria-expanded="false"]:enabled') &&
    !!el.closest('header,nav,[role="navigation"],[role="banner"]') &&
    !el.form && !el.closest('a,[contenteditable]') && el.getAttribute('aria-disabled') !== 'true'
  if (!await handle.evaluate(eligible)) throw new Error('Expected a closed aria-expanded navigation button outside forms.')
  const state = () => handle.evaluate(readMenuState)
  const wait = async (expected, timeout) => {
    const ok = await page.waitForFunction(({ el, expected }) => el.getAttribute('aria-expanded') === expected,
      { el: handle, expected }, { timeout }).then(() => true, () => false)
    if (ok) {
      await page.waitForTimeout(250)
      await settlePage(page)
    }
    return ok
  }
  const save = async suffix => {
    const screenshot = stem + '-' + suffix + '.png'
    await page.screenshot({ path: join(directory, screenshot) })
    return { ...await state(), screenshot }
  }
  const result = { input: touch ? 'tap' : 'hover', initial: await save('initial'), attempts: 0 }
  // Hydration can trail the visible button. Re-check the same element before a bounded retry.
  for (let i = 0; i < 3 && await handle.evaluate(eligible); i++) {
    result.attempts++
    if (touch) await handle.tap()
    else {
      if (i) await page.mouse.move(1, 1)
      await handle.hover()
    }
    if (await wait('true', 3500)) break
  }
  result.open = await save('open')
  if (result.open.expanded !== 'true') return { ...result, verified: false }
  result.closeInput = touch ? 'tap' : 'Escape'
  if (touch) {
    // A scroll-locked overlay can move the original button. Never tap its old position.
    const point = await handle.evaluate(el => {
      const r = el.getBoundingClientRect()
      const x = r.x + r.width / 2, y = r.y + r.height / 2
      const hit = document.elementFromPoint(x, y)
      if (el.contains(hit)) return { x, y, target: 'trigger' }
      // Some modal libraries place a non-interactive dismissal layer over the icon.
      if (!hit?.matches('[role="presentation"]') || hit.closest('a,button,form,[role="button"]')) return null
      const scrim = hit.getBoundingClientRect()
      const dialog = [...document.querySelectorAll('dialog[open],[role="dialog"]')]
        .find(n => n.checkVisibility() && n.offsetWidth)?.getBoundingClientRect()
      if (dialog && scrim.width >= innerWidth && scrim.height >= innerHeight &&
          (y < dialog.top || y > dialog.bottom || x < dialog.left || x > dialog.right))
        return { x, y, target: 'backdrop' }
      return null
    })
    if (point) {
      result.closeTarget = point.target
      await page.touchscreen.tap(point.x, point.y)
    } else {
      result.closeInput = 'Escape'
      await page.keyboard.press('Escape')
    }
  } else await page.keyboard.press('Escape')
  if (!await wait('false', 2000) && result.closeInput === 'tap') {
    result.closeInput = 'tap then Escape'
    await page.keyboard.press('Escape')
    await wait('false', 1500)
  }
  result.restored = await save('restored')
  result.verified = result.restored.expanded === 'false' && !result.initial.panel && !!result.open.panel && !result.restored.panel &&
    [result.initial, result.open, result.restored].every(state => !state.panelCheckTimedOut)
  result.scrollRestored = Math.abs(result.restored.scrollY - result.initial.scrollY) < 1
  return result
}

// Playwright serializes this function into the page. Do not export hrefs, selector
// strings, field contents or arbitrary ARIA labels with the measured rows.
async function readMenuState(el) {
  const box = node => {
    const { x, y, width, height } = node.getBoundingClientRect()
    const { backgroundColor, color, overflow, padding, backdropFilter } = getComputedStyle(node)
    return { x, y, width, height, backgroundColor, color, overflow, padding, backdropFilter, scrollHeight: node.scrollHeight }
  }
  const painted = node => node.checkVisibility({ checkVisibilityCSS: true, checkOpacity: true }) &&
    node.getBoundingClientRect().width > 0 && node.getBoundingClientRect().height > 0
  const controls = (el.getAttribute('aria-controls') || '').split(/\s+/).filter(Boolean)
  const targets = controls.map(id => document.getElementById(id)).filter(Boolean)
  const candidates = (targets.length ? targets :
    [...document.querySelectorAll('dialog[open],[role="dialog"],[role="menu"]')]).filter(painted)
  // The browser intersects ancestor clips with the viewport, accounting for
  // viewport-propagated body overflow and panels escaping via fixed positioning.
  const intersections = !candidates.length ? [] : await new Promise(resolve => {
    const observer = new IntersectionObserver(entries => {
      clearTimeout(timer)
      observer.disconnect()
      resolve(entries)
    })
    const timer = setTimeout(() => { observer.disconnect(); resolve(null) }, 1500)
    for (const node of candidates) observer.observe(node)
  })
  const intersection = intersections?.find(({ target, intersectionRect: rect }) =>
    rect.width > 0 && rect.height > 0 && painted(target))
  const panel = intersection?.target
  const role = node => {
    const explicit = node.getAttribute('role')
    if (/^[a-z-]{1,32}$/.test(explicit || '')) return explicit
    if (node.matches('a[href]')) return 'link'
    if (node.matches('h1,h2,h3,h4,h5,h6')) return 'heading'
    if (node.matches('button,dialog,nav,summary')) return node.localName
    return null
  }
  const active = document.activeElement
  const focusTarget = active ? {
    tag: active.localName, role: role(active), row: null,
    where: el.contains(active) ? 'trigger' : active === panel ? 'panel' : panel?.contains(active) ? 'inside' :
      active === document.body || active === document.documentElement ? 'document' : 'outside'
  } : null
  const html = getComputedStyle(document.documentElement), body = getComputedStyle(document.body)
  const locked = css => ['hidden', 'clip'].includes(css.overflowY)
  const state = {
    expanded: el.getAttribute('aria-expanded'), scrollY, bodyOverflow: body.overflow, htmlOverflow: html.overflow,
    focus: el.matches(':focus'), focusVisible: el.matches(':focus-visible'), trigger: box(el), focusTarget,
    scrollLock: { html: locked(html), body: locked(body), fixedBody: body.position === 'fixed' },
    aria: { hasPopup: el.ariaHasPopup, controlled: targets.length > 0, panelRole: panel ? role(panel) : null,
      modal: panel?.ariaModal ?? null, hidden: panel?.ariaHidden ?? null },
    panel: panel ? box(panel) : null,
    ...(intersections === null ? { panelCheckTimedOut: true } : {})
  }
  if (!panel || state.expanded !== 'true') return state

  const source = panel.getBoundingClientRect()
  const round = n => Math.round(n * 100) / 100
  const relative = r => ({ x: round(r.left - source.left), y: round(r.top - source.top),
    width: round(r.width), height: round(r.height) })
  // Include off-screen rows for scrollable menus, but do not scroll or focus them.
  function visibility(node) {
    const r = node.getBoundingClientRect()
    const bounds = intersection.intersectionRect
    let left = Math.max(bounds.left, r.left), top = Math.max(bounds.top, r.top)
    let right = Math.min(bounds.right, r.right), bottom = Math.min(bounds.bottom, r.bottom)
    // The panel intersection already accounts for its external clipping.
    for (let p = node.parentElement; p && p !== panel; p = p.parentElement) {
      const css = getComputedStyle(p), clip = p.getBoundingClientRect()
      if (css.overflowX !== 'visible') {
        left = Math.max(left, clip.left)
        right = Math.min(right, clip.right)
      }
      if (css.overflowY !== 'visible') {
        top = Math.max(top, clip.top)
        bottom = Math.min(bottom, clip.bottom)
      }
    }
    if (left >= right || top >= bottom) return 'outside'
    return left > r.left || top > r.top || right < r.right || bottom < r.bottom ? 'partial' : 'full'
  }
  const action = 'a[href],button,summary,[role="button"],[role="link"],[role^="menuitem"],[role="option"]'
  const heading = 'h1,h2,h3,h4,h5,h6,[role="heading"],legend'
  const sensitive = 'form,input,textarea,select,option,[contenteditable],[role="textbox"],[role="searchbox"],[role="combobox"],[data-private],[data-sensitive]'
  const skip = sensitive + ',[inert],[aria-hidden="true"],script,style,svg,template,noscript'
  // checkVisibility() includes accessibility-only headings with a 1px
  // clipped box. Neither they nor their descendants make up painted rows.
  function visuallyHidden(node) {
    for (let p = node; p && p !== panel; p = p.parentElement) {
      const css = getComputedStyle(p), rect = p.getBoundingClientRect()
      if ((rect.width <= 1 && /hidden|clip/.test(css.overflowX)) ||
          (rect.height <= 1 && /hidden|clip/.test(css.overflowY)) ||
          css.clipPath === 'inset(50%)' || css.clip === 'rect(0px, 0px, 0px, 0px)') return true
    }
    return false
  }
  const rows = []
  const labels = new Map()
  const maxRows = 96, maxNodes = 1600
  let scanned = 0, truncated = false
  const walker = document.createTreeWalker(panel, NodeFilter.SHOW_ELEMENT)
  for (let row = walker.nextNode(); row; row = walker.nextNode()) {
    if (++scanned > maxNodes || rows.length >= maxRows) { truncated = true; break }
    if (row.closest(skip) || row.parentElement.closest(action + ',' + heading) || !painted(row)) continue
    const kind = row.matches(action) ? 'item' : row.matches(heading) ? 'heading' : 'label'
    if (kind === 'label' && ![...row.childNodes].some(n => n.nodeType === 3 && n.data.trim())) continue
    if (visuallyHidden(row)) continue

    const rect = relative(row.getBoundingClientRect())
    const css = getComputedStyle(row)
    const texts = document.createTreeWalker(row, NodeFilter.SHOW_TEXT)
    let first, label = '', seen = 0
    for (let node = texts.nextNode(); node && seen++ < 96; node = texts.nextNode()) {
      const container = node.parentElement
      if (container.closest(skip) || (kind === 'label' && container !== row) || visuallyHidden(container) ||
          !node.data.trim() || !container.checkVisibility({ checkVisibilityCSS: true, checkOpacity: true })) continue
      const range = new Range()
      range.selectNodeContents(node)
      const textRect = range.getBoundingClientRect()
      if (!textRect.width || !textRect.height) continue
      first ??= { rect: relative(textRect), style: getComputedStyle(container) }
      label += ' ' + node.data.trim().replace(/\s+/g, ' ').slice(0, 100)
      if (label.length > 80) break
    }
    if (!first && kind !== 'item') continue
    // Keep menu labels short. An item's geometry still matters when its text is withheld.
    label = label.trim()
    const omit = !label || row.querySelector(sensitive) || /@|https?:|[?&]\S+=|\d{6,}/i.test(label)
    const { fontSize, fontWeight, lineHeight, letterSpacing, color } = first?.style ?? css
    const icons = []
    for (const icon of row.querySelectorAll('svg,img,[role="img"]')) {
      if (icons.length >= 4) break
      if (!painted(icon) || icon.closest(sensitive) || icon.parentElement.closest('svg,[role="img"]')) continue
      icons.push({ ...relative(icon.getBoundingClientRect()), visibility: visibility(icon) })
    }
    let depth = 1, group = null
    for (let parent = row.parentElement; parent; parent = parent.parentElement) {
      group ??= labels.get(parent) ?? null
      if (parent === panel) break
      depth++
    }
    // An explicit heading or a short plain-text sibling preceding links can label a column.
    const index = rows.length
    if (kind === 'heading' || (kind === 'label' && row.parentElement.querySelector(action))) {
      labels.set(row.parentElement, index)
      group = null
    }
    const previous = rows.findLast(r => r.rect.y + r.rect.height <= rect.y + 0.01 &&
      r.rect.x < rect.x + rect.width && r.rect.x + r.rect.width > rect.x)
    const gapBefore = previous ? round(rect.y - previous.rect.y - previous.rect.height) : null
    if (active && row.contains(active)) focusTarget.row = index
    rows.push({ index, kind, role: role(row), group, depth, tag: row.localName, rect, textRect: first?.rect ?? null,
      label: omit ? null : label.slice(0, 72), labelTruncated: !omit && (label.length > 72 || seen > 96),
      css: { fontSize, fontWeight, lineHeight, letterSpacing, color, padding: css.padding, gap: css.gap },
      icons, visibility: visibility(row), gapBefore })
  }
  state.panel.content = {
    rows, truncated, visibleCount: rows.filter(row => row.visibility !== 'outside').length,
    scrollTop: panel.scrollTop, clientHeight: panel.clientHeight,
    scrollable: panel.scrollHeight > panel.clientHeight && /auto|scroll/.test(getComputedStyle(panel).overflowY)
  }
  return state
}
