// Carry visible, numeric evidence into the Markdown itself. Never inject arbitrary page text.
const fields = {
  columns: '列数', display: '显示', direction: '方向', fontSize: '字号', height: '高度',
  links: '链接数', buttons: '按钮数', paddingLeft: '左内距', paddingTop: '上内距', paddingBottom: '下内距',
  marginLeft: '左外距', marginTop: '上外距', marginBottom: '下外距',
  rowGap: '行间距', columnGap: '列间距', columnShares: '轨道占比'
}
const safe = value => {
  if (typeof value === 'number' && Number.isFinite(value)) return String(Math.round(value * 100) / 100)
  if (typeof value === 'string' && /^[a-z][a-z0-9 -]{0,60}$/i.test(value)) return value
  throw Error('Invalid responsive value')
}
function format(property, value) {
  if (property !== 'columnShares') return safe(value)
  if (!Array.isArray(value) || value.length < 2 || value.length > 24 ||
      !value.every(n => Number.isFinite(n) && n >= 0 && n <= 100))
    throw Error('Invalid column shares')
  return value.map(n => safe(n) + '%').join(' / ')
}

export function evidenceRows(report) {
  if (!Array.isArray(report.breakpoints) || !report.samples?.length) throw Error('Expected a responsive.json report')
  const rows = []
  for (const pair of report.breakpoints) {
    const byChange = new Map()
    for (const item of pair.changes) {
      const property = safe(item.property)
      const lower = format(property, item.lower), upper = format(property, item.upper)
      const key = JSON.stringify([property, lower, upper])
      if (!byChange.has(key)) byChange.set(key, { property, lower, upper, names: [] })
      byChange.get(key).names.push(safe(item.target))
    }
    for (const { property, lower, upper, names } of byChange.values()) {
      rows.push([safe(pair.lower) + ' → ' + safe(pair.upper), names.join('、'),
        Object.hasOwn(fields, property) ? fields[property] : property, lower + ' → ' + upper])
    }
  }
  // A repeated action can stay constant even as the leading instance changes.
  const seen = new Set()
  for (const {width,items} of report.samples) {
    for (const key of Object.keys(items).filter(k => /^action-repeat-\d+$/.test(k))) {
      const first = key.replace('-repeat', '')
      if (!items[first]) continue
      for (const prop of ['height','fontSize','paddingLeft']) {
        const a = items[first][prop], b = items[key][prop]
        if (a == null || b == null || Math.abs(a-b) < 1 || Math.max(a,b)>96) continue
        const row = [first + ' → ' + key, fields[prop], safe(a) + ' → ' + safe(b)]
        const id = row.join('|')
        if (!seen.has(id)) rows.push([safe(width) + ' 同页', ...row])
        seen.add(id)
      }
    }
  }
  return rows
}

export function evidenceTable(report) {
  const rows = evidenceRows(report)
  if (!rows.length) return ''
  return ['| 采样宽度 | 对象 | 属性 | 实测变化 |','| --- | --- | --- | --- |',
    ...rows.map(cells => '| ' + cells.join(' | ') + ' |')].join('\n') + '\n'
}

export function checkCoverage(source, report) {
  const start = source.split(/^##[ \t]+Responsive Behavior[ \t]*$/m)[1] ?? ''
  const section = start.split(/^##[ \t]+/m)[0]
  const key = cells => cells.map(c => c.replace(/[`*\s]/g,'')).join('|')
  const actual = new Set(section.split('\n').filter(l => /^\s*\|/.test(l))
    .map(l => key(l.trim().split('|').slice(1,5))))
  const expected = evidenceRows(report)
  return { expected: expected.length, missing: expected.filter(row => !actual.has(key(row))) }
}
