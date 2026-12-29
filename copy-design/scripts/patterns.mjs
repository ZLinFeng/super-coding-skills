import { buildReuse, surfaceFor, visibleSample } from './reuse.mjs'

// Computed colors may use legacy rgba() or a modern slash-separated alpha.
function hasPaint(value) {
  if (!value || /^(?:transparent|none)$|已省略|url\(/i.test(value)) return false
  const channels = value.split(',')
  const alpha = value.includes('/') ? value.split('/').at(-1) : channels[3]
  return alpha === undefined || Number.parseFloat(alpha) > 0
}

function addAction(groups, n, source, reuse) {
  const s = n.css
  // inspectPage already checks CSS visibility. Keep form fields and inferred cards
  // out even when a native element also carries an action-like role.
  if (!['link', 'control'].includes(n.category) || !n.text?.trim() ||
      ['input', 'textarea', 'select', 'option'].includes(n.tag) ||
      !(n.role ? ['button', 'link'].includes(n.role) : ['a', 'button', 'summary'].includes(n.tag)) ||
      !(n.rect?.width > 0 && n.rect.height > 0) || Number(s.opacity) === 0 ||
      s.display === 'none' || ['hidden', 'collapse'].includes(s.visibility) ||
      !hasPaint(s.color) || !hasPaint(s.backgroundColor) ||
      (s.backgroundImage && s.backgroundImage !== 'none')) return

  // inspectPage omits computed defaults of 0px for radius and padding.
  const { color, backgroundColor, borderRadius = '0px', fontSize, padding = '0px' } = s
  const key = JSON.stringify([color, backgroundColor, borderRadius])
  if (!groups.has(key)) groups.set(key, { color, backgroundColor, borderRadius, variants: new Map() })
  const { variants } = groups.get(key)
  const { height } = n.rect
  const metrics = {fontSize,height,padding}
  if (reuse) Object.assign(metrics, {fontFamily:s.fontFamily, fontWeight:s.fontWeight,
    lineHeight:s.lineHeight, letterSpacing:s.letterSpacing})
  const size = JSON.stringify(metrics)
  if (!variants.has(size)) variants.set(size, { ...metrics, examples: [] })
  const example = { ...source, tag: n.tag }
  if (n.role) example.role = n.role
  variants.get(size).examples.push(example)
}

function repeatedActions(groups) {
  const result = []
  for (const { variants: sizes, ...paint } of groups.values()) {
    const variants = [...sizes.values()]
    const examples = variants.flatMap(v => v.examples)
    if (examples.length < 2) continue
    const pageCount = new Set(examples.map(e => e.page)).size
    const contentPageCount = new Set(examples.filter(e => e.surface === 'content').map(e => e.page)).size
    result.push({ ...paint, pageCount, contentPageCount, occurrences: examples.length, variants })
  }
  return result.sort((a, b) => b.contentPageCount - a.contentPageCount || b.pageCount - a.pageCount || b.occurrences - a.occurrences)
}

// inspectPage records computed CSS, not the final pixels. In particular, an
// inherited SVG fill may never be painted and a text node may sit over an image.
function alpha(value) {
  if (!hasPaint(value) || /…|(?:data|blob):/i.test(value)) return 0
  if (/^#(?:[a-f\d]{4}|[a-f\d]{8})$/i.test(value)) {
    const digits = value.length === 5 ? 1 : 2
    return parseInt(value.slice(-digits), 16) / (digits === 1 ? 15 : 255)
  }
  const token = value.includes('/') ? value.split('/').at(-1) : value.split(',')[3]
  return token === undefined ? 1 : Number.parseFloat(token) / (token.includes('%') ? 100 : 1)
}

function addColors(groups, n, source) {
  const s = n.css
  if (!(n.rect?.width > 0 && n.rect.height > 0) || Number(s.opacity) === 0 ||
      s.display === 'none' || ['hidden', 'collapse'].includes(s.visibility)) return
  const role = n.category
  function add(property, value, layer = s) {
    const a = alpha(value)
    if (!(a > 0)) return
    const usage = { role, property, surface: source.surface }
    const review = []
    if (a < 1) review.push('alpha')
    if (Number(s.opacity) < 1 || Number(layer.opacity) < 1) review.push('opacity')
    if (layer.backgroundImage && layer.backgroundImage !== 'none') review.push('image')
    if (property === 'color') {
      const bg = alpha(s.backgroundColor)
      if (bg > 0) usage.background = s.backgroundColor
      if (bg < 1) review.push('backdrop')
    }
    if (property.startsWith('icon.')) review.push('svg-root')
    if (layer !== s) review.push('pseudo')
    if (review.length) usage.review = review
    if (!groups.has(value)) groups.set(value, new Map())
    const uses = groups.get(value)
    const key = JSON.stringify(usage)
    if (!uses.has(key)) uses.set(key, { ...usage, examples: [] })
    const examples = uses.get(key).examples
    // One reference per page and context. Abundant nodes are not higher priority.
    if (examples.at(-1)?.page !== source.page) examples.push({ page: source.page, node: source.node })
  }
  if (n.text?.trim()) add('color', s.color)
  add('backgroundColor', s.backgroundColor)
  for (const key of ['border', 'borderTop', 'borderRight', 'borderBottom', 'borderLeft', 'outline']) {
    const line = s[key]
    if (!line || /\b(?:none|hidden)\b/.test(line) || !(parseFloat(line.match(/([\d.]+)px\b/)?.[1]) > 0)) continue
    const color = line.match(/(?:rgba?|hsla?|hwb|oklch|oklab|lch|lab|color)\([^()]+\)|#[\da-f]{3,8}\b/i)?.[0]
    add(key, color)
  }
  if (n.icon) {
    add('icon.fill', n.icon.fill)
    if (parseFloat(n.icon.strokeWidth) !== 0) add('icon.stroke', n.icon.stroke)
  }
  for (const key of ['before', 'after']) {
    const pseudo = n[key]
    if (pseudo && pseudo.display !== 'none' && Number(pseudo.opacity) !== 0)
      add(key + '.backgroundColor', pseudo.backgroundColor, pseudo)
  }
}

// Keep evidence and interpretations separate. A shared computed value can have unrelated uses.
export function comparePages(samples, { designSignals = false, reuse = false } = {}) {
  const groups = new Map()
  const actions = new Map()
  const colors = new Map()
  const pages = []
  const seen = new Set()
  const accepted = [], skipped = []
  let environment
  for (const { file, data } of samples) {
    let { url } = data.meta
    if (reuse) {
      const path = new URL(url)
      url = path.origin + path.pathname
      const {status,action,colorScheme,mobile} = data.meta
      const context = JSON.stringify([path.origin,data.viewport?.width,data.viewport?.height,
        data.viewport?.dpr,!!mobile,colorScheme,data.page?.language])
      const reason = action ? 'state' : status && (status<200 || status>=300) ? 'http' :
        data.readiness?.missingStyles ? 'styles' :
        data.readiness?.fonts==='loading' || data.readiness?.fontErrors>0 ? 'fonts' :
        environment && context!==environment ? 'environment' : seen.has(url) ? 'duplicate' : null
      if (reason) {
        skipped.push({file,reason})
        continue
      }
      environment = context
      accepted.push({file,data})
    }
    if (seen.has(url)) continue // Different widths, query strings and redirects are not independent page evidence.
    seen.add(url)
    const page = pages.length
    const regions = new Map(data.regions.map(r => [r.id, r]))
    pages.push({ url, file, viewport: data.viewport, notes: data.meta.notes })
    for (const [index, n] of data.nodes.entries()) {
      if (n.embedded) continue
      const owner = regions.get(n.region)
      const region = owner?.kind ?? 'unknown'
      if (reuse && (region==='demo' || owner?.scope==='demo' || !visibleSample(n,data.viewport))) continue
      // A parent whose text is drawn only by descendants still has paint and
      // geometry. Its inherited foreground and type need not be visible.
      const drawn = reuse && n.textSource==='descendant' ? {...n,text:''} : n
      // Do not equate repeated site navigation with an independently repeated content rule.
      const surface = reuse ? surfaceFor(owner) : ['header', 'nav', 'footer'].includes(region) ? region : 'content'
      const source = { page, region: n.region, node: index, surface: region === 'unknown' ? region : surface }
      if (designSignals && region !== 'demo') addColors(colors, drawn, source)
      if (n.category === 'media') continue
      if (region !== 'demo') addAction(actions, drawn, source, reuse)
      const kind = n.category === 'heading' ? n.tag : n.category
      const add = (property, value) => {
        if (!value || /已省略|url\(/.test(value)) return
        const key = JSON.stringify([property, value, surface, kind])
        if (!groups.has(key)) groups.set(key, { property, value, surface, kind, examples: [], occurrences: 0 })
        const group = groups.get(key)
        group.occurrences++
        if (!group.examples.some(e => e.page === page && e.region === n.region))
          group.examples.push({ page, region: n.region, node: index })
      }
      const s = n.css
      if (drawn.text && s.fontFamily) {
        add('typography', [s.fontFamily, s.fontWeight, s.fontSize, s.lineHeight, s.letterSpacing].join(' / '))
        add('textColor', s.color)
      }
      if (s.backgroundColor && s.backgroundColor !== 'rgba(0, 0, 0, 0)') {
        add('backgroundColor', s.backgroundColor)
        if (drawn.text && s.color) add('pair', s.color + ' on ' + s.backgroundColor)
      }
      for (const k of ['padding', 'borderRadius', 'gap']) if (s[k] !== 'normal' && s[k] !== '0px') add(k, s[k])
    }
  }
  const candidates = [...groups.values()].map(group => ({
    ...group, pageCount: new Set(group.examples.map(e => e.page)).size
  })).sort((a, b) => b.pageCount - a.pageCount || b.examples.length - a.examples.length)
  const result = {
    pages, basis: '页码和 nodes 下标从 0 起。按最终 URL 路径去重，仅比较首档视口。排除推测的嵌入演示。跨页相同值是候选，需核对用途、状态与透明底色。未采到不代表不存在。',
    shared: candidates.filter(g => g.pageCount > 1),
    local: candidates.filter(g => g.pageCount === 1),
    actionFamilies: repeatedActions(actions)
  }
  if (designSignals) result.colorUsage = {
    basis: '按计算值分组，每种用途每页保留一个节点索引。角色来自采样分类，不代表语义或重要性。background 仅指自身底色。透明叠色、背景图、祖先样式、SVG 根与伪元素均需看图核实，不能直接用来判断对比度。',
    colors: [...colors].map(([value, uses]) => ({ value, uses: [...uses.values()] }))
  }
  if (reuse) result.reuse = { ...buildReuse(accepted), skipped }
  return result
}
