import assert from 'node:assert/strict'
import { test } from 'node:test'
import { evidenceTable, checkCoverage } from './handoff.mjs'

const report = {
  breakpoints: [{ lower: 700, upper: 701, changes: [
    { target: 'grid-2', property: 'columns', lower: 1, upper: 2 },
    { target: 'grid-9', property: 'columns', lower: 1, upper: 2 },
    { target: 'grid-8', property: 'display', lower: 'hidden', upper: 'grid' }
  ] }],
  samples: [360, 400].map(width => ({ width, items: {
    'action-1': {height:32}, 'action-repeat-1': {height:40}
  }}))
}

test('surface all changed grids and deduplicate same-role exceptions across widths', () => {
  const table = evidenceTable(report)
  const doc = '## Responsive Behavior\n' + table
  assert.deepEqual(checkCoverage(doc,report),{expected:3,missing:[]})
  for (const damaged of [doc.replace('、grid-9',''),doc.replace('1 → 2','1 → 3'),
    doc.replace('32 → 40','32 → 32')]) assert.equal(checkCoverage(damaged,report).missing.length,1)
  assert.equal(checkCoverage('## Responsive Behavior\n## Other\n'+table,report).missing.length,3)
  assert.throws(()=>evidenceTable({breakpoints:[]}))
})

test('track percentages and gaps remain readable and checked without accepting arbitrary input', () => {
  const changes = [
    { target:'grid-2', property:'columnShares', lower:[50,50], upper:[66.67,33.33] },
    { target:'grid-2', property:'rowGap', lower:0, upper:12 },
    { target:'grid-2', property:'columnGap', lower:0, upper:24 },
    { target:'section-1', property:'paddingBottom', lower:12, upper:48 },
    { target:'section-1', property:'marginBottom', lower:12, upper:108 }
  ]
  const data = { ...report, breakpoints:[{lower:700,upper:701,changes}] }
  const table = evidenceTable(data)
  assert.match(table, /50% \/ 50% → 66\.67% \/ 33\.33%/)
  const doc = '## Responsive Behavior\n' + table
  assert.deepEqual(checkCoverage(doc, data), { expected:6, missing:[] })
  for (const value of ['66.67%', '行间距', '列间距', '下内距', '下外距'])
    assert.equal(checkCoverage(doc.replace(value, ''), data).missing.length, 1)
  for (const invalid of [[25,'75|injected'],[0,Infinity],[-1,101],[],Array(25).fill(4)]) {
    changes[0].lower = invalid
    assert.throws(() => evidenceTable(data), /Invalid column shares/)
  }
})
