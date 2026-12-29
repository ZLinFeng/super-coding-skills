import assert from 'node:assert/strict'
import { test } from 'node:test'
import { comparePages } from './patterns.mjs'

const css = {
  color: 'rgb(30, 0, 0)', backgroundColor: 'rgba(255, 255, 255, 0.05)',
  borderRadius: '12px', fontSize: '15px', padding: '0px 16px'
}
const link = {
  category: 'link', tag: 'a', text: 'Open', region: 'hero',
  rect: { width: 90, height: 40 }, css
}
const button = { ...link, category: 'control', tag: 'button' }
function page(path, ...nodes) {
  return {
    file: path + '.json',
    data: {
      meta: { url: 'https://example.org/' + path }, nodes,
      regions: ['hero', 'section', 'header', 'nav', 'footer', 'demo'].map(kind => ({ id: kind, kind }))
    }
  }
}

test('groups link and button paint without merging their sizes or semantic evidence', () => {
  const large = { ...button, rect: { width: 120, height: 44 }, css: { ...css, padding: '0px 20px' } }
  const small = { ...link, region: 'header', css: { ...css, fontSize: '13px' } }
  const result = comparePages([
    page('a', link, { ...link, region: 'section' }), page('b', large), page('c', small),
    page('a', large) // A second viewport or redirect cannot provide another independent page.
  ])
  assert.equal(result.pages.length, 3)
  assert.equal(result.actionFamilies.length, 1)
  const [family] = result.actionFamilies
  assert.equal(family.pageCount, 3)
  assert.equal(family.contentPageCount, 2)
  assert.equal(family.occurrences, 4)
  assert.deepEqual(family.variants.map(v => [v.fontSize, v.height, v.padding]), [
    ['15px', 40, '0px 16px'], ['15px', 44, '0px 20px'], ['13px', 40, '0px 16px']
  ])
  assert.deepEqual(family.variants.flatMap(v => v.examples), [
    { page: 0, node: 0, tag: 'a', region: 'hero', surface: 'content' },
    { page: 0, node: 1, tag: 'a', region: 'section', surface: 'content' },
    { page: 1, node: 0, tag: 'button', region: 'hero', surface: 'content' },
    { page: 2, node: 0, tag: 'a', region: 'header', surface: 'header' }
  ])
  assert.deepEqual(result.shared, [])
  assert.deepEqual(result.local.filter(g => g.property === 'pair').map(g => [g.kind, g.surface]), [
    ['link', 'content'], ['control', 'content'], ['link', 'header']
  ])
})

test('repeated navigation remains distinct from content and missing computed defaults normalize to zero', () => {
  const nav = { ...button, tag: 'div', role: 'button', region: 'nav',
    css: { color: css.color, backgroundColor: css.backgroundColor, fontSize: css.fontSize } }
  const footer = { ...nav, region: 'footer', css: { ...nav.css, padding: '0px', borderRadius: '0px' } }
  const { actionFamilies: [group] } = comparePages([page('a', nav), page('b', nav, footer)])
  assert.equal(group.pageCount, 2)
  assert.equal(group.contentPageCount, 0)
  assert.equal(group.borderRadius, '0px')
  assert.equal(group.variants.length, 1)
  assert.equal(group.variants[0].padding, '0px')
  assert.ok(group.variants[0].examples.every(e => e.role === 'button'))
})

test('distinct actions on one page are local evidence even with the same size and region', () => {
  const { actionFamilies: [group] } = comparePages([page('a', link, button)])
  assert.equal(group.pageCount, 1)
  assert.equal(group.contentPageCount, 1)
  assert.deepEqual(group.variants[0].examples.map(e => e.node), [0, 1])
})

test('only repeated visible text actions with matching foreground, background and radius qualify', () => {
  const singletons = [link, ...[
    { color: 'rgb(0, 0, 0)' }, { backgroundColor: 'rgb(230, 230, 230)' }, { borderRadius: '10px' }
  ].map(change => ({ ...button, css: { ...css, ...change } }))]
  const excluded = [
    { text: '   ' }, { tag: 'input', role: 'button' }, { tag: 'select' }, { role: 'combobox' },
    { category: 'card-link' }, { category: 'card-interactive' }, { category: 'card-static' },
    { embedded: true }, { region: 'demo' }, { rect: { width: 10, height: 0 } },
    ...[
      { opacity: '0' }, { display: 'none' }, { visibility: 'hidden' },
      { color: 'transparent' }, { backgroundColor: 'rgba(4, 5, 6, 0)' },
      { backgroundColor: 'color(display-p3 1 1 1 / 0%)' }, { backgroundImage: 'linear-gradient(red, blue)' }
    ].map(change => ({ css: { ...css, ...change } }))
  ].map(change => ({ ...button, ...change }))
  const report = comparePages([page('a', ...singletons, ...excluded), page('b', ...excluded)])
  assert.deepEqual(report.actionFamilies, [])
})

test('color evidence is opt-in and distinguishes uses, navigation, and single-page exceptions', () => {
  const bg = 'rgb(20, 20, 20)'
  const nav = { ...link, region: 'nav', css: { ...css, backgroundColor: bg } }
  const paragraph = { ...link, tag: 'p', category: 'content', css: { ...css, backgroundColor: bg } }
  const section = { ...link, tag: 'section', category: 'structure', text: '', css: { backgroundColor: css.color } }
  const pages = [
    page('a', nav, paragraph, paragraph, section, { ...nav, region: 'hero' }),
    page('b', nav, paragraph, button), page('b', section)
  ]
  const { colorUsage, ...base } = comparePages(pages, { designSignals: true })
  assert.deepEqual(base, comparePages(pages))
  assert.ok(!('colorUsage' in base))
  const uses = colorUsage.colors.find(c => c.value === css.color).uses
  assert.deepEqual(uses.map(u=>[u.role, u.property, u.surface, u.examples.map(e=>[e.page,e.node])]), [
    ['link', 'color', 'nav', [[0,0],[1,0]]],
    ['content', 'color', 'content', [[0,1],[1,1]]],
    ['structure', 'backgroundColor', 'content', [[0,3]]],
    ['link', 'color', 'content', [[0,4]]],
    ['control', 'color', 'content', [[1,2]]]
  ])
  assert.equal(uses[0].background, bg)
  assert.equal(uses[0].review, undefined)
  assert.deepEqual(uses.at(-1).review, ['backdrop'])
})

test('preserves CSS alpha and alternate backdrops without guessing a composite or leaking assets', () => {
  const alpha = 'color(display-p3 0.1 0.5 0.1 / 25%)'
  const image = { ...button, css: { ...css, backgroundColor: alpha, opacity: '0.8', backgroundImage: 'url(secret)' } }
  const underlay = { ...button, css: { ...css, backgroundColor: 'transparent' } }
  const alt = { ...button, css: { ...css, backgroundColor: '#000f' } }
  const { colorUsage }=comparePages([page('a', image, underlay, alt, button)], { designSignals: true })
  const text = colorUsage.colors.find(c=>c.value===css.color).uses
  assert.deepEqual(text.map(t=>t.background), [alpha, undefined, '#000f', css.backgroundColor])
  assert.deepEqual(text[0].review, ['opacity','image','backdrop'])
  assert.deepEqual(text[1].review, ['backdrop'])
  assert.deepEqual(text[2].review, undefined)
  assert.deepEqual(colorUsage.colors.find(c=>c.value===alpha).uses[0].review, ['alpha','opacity','image'])
  assert.deepEqual(colorUsage.colors.find(c=>c.value===css.backgroundColor).uses[0].review, ['alpha'])
  assert.doesNotMatch(JSON.stringify(colorUsage), /secret|transparent|Open/)
})

test('marks decorative evidence, ignores unpainted or untrusted layers and skips embedded demos', () => {
  const blue = 'rgb(30, 90, 230)'
  const line = { ...link, text: '', tag: 'div', category: 'structure', region: 'unclassified',
    css: { borderTop: '1px solid '+blue, borderLeft: '0px none rgb(0, 1, 2)', outline: blue+' solid 2px' },
    before: { display: 'block', backgroundColor: blue }, after: { display: 'none', backgroundColor: '#abc' } }
  const svg = { ...line, tag: 'svg', category: 'media', before: undefined, css: {}, icon: { fill:blue, stroke:blue, strokeWidth:'2px' } }
  const skipped = [
    { ...line, region: 'demo' }, { ...button, embedded: true }, { ...button, rect: {width:0, height:60} },
    { ...button, css: { ...css, opacity:'0' } }, { ...button, css: { ...css, visibility:'hidden' } },
    ...['rgba(1, 2, 3, 0)','color(srgb 1 0 0 / 0%)','#ffffff00','[已省略]','url(secret)','none'].map(fill=>
      ({...svg, icon:{fill, stroke:'rgb(0, 1, 2)', strokeWidth:'0px'}}))
  ]
  const { colorUsage }=comparePages([page('a',line,svg,...skipped),page('b',...skipped)], {designSignals:true})
  assert.deepEqual(colorUsage.colors.map(c=>c.value), [blue])
  const uses = colorUsage.colors[0].uses
  assert.ok(uses.every(u=>u.surface==='unknown' && u.examples.length===1))
  assert.deepEqual(uses.map(u=>[u.property,u.review]), [
    ['borderTop',undefined],['outline',undefined],['before.backgroundColor',['pseudo']],
    ['icon.fill',['svg-root']],['icon.stroke',['svg-root']]
  ])
})
