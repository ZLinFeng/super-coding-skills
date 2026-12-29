import { mkdir, mkdtemp, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { homedir } from 'node:os'
import { dirname, join, relative, resolve, sep } from 'node:path'
import { parseArgs } from 'node:util'
import { inspectPage } from './inspect.mjs'
import { captureFullPage, settlePage } from './readiness.mjs'
import { probeResponsive } from './responsive.mjs'
import { probeMenu } from './menu.mjs'
import { comparePages } from './patterns.mjs'
import { measureDensity } from './density.mjs'
import { measureComposition } from './composition.mjs'
import { evidenceTable } from './handoff.mjs'
import { inventoryMedia, makeInventory, assetTable } from './assets.mjs'
import { measureVisuals, visualTable } from './visual.mjs'
import { probeWrap, wrapTable } from './wrap.mjs'

const usage = `node capture.mjs URL [--out NEW_DIR] [--sizes 1440x900,768x1024,390x844]
  [--dark] [--mobile] [--wait-for CSS] [--wait-after-scroll CSS] [--inspect CSS] [--no-responsive]
  [--replica] [--wrap CSS ...] [--wrap-widths 360,640,960,1440] [--wrap-budget N] [--visual CSS ...]
  [--page SAME_ORIGIN_URL ... | --hover CSS | --tabs N | --scroll PX | --menu CSS]
Default: viewport + full-page screenshots, rendered samples, density evidence, color roles and reuse in patterns.json and one desktop responsive.json scan.
--replica adds composition, media inventory, visual layers and a responsive change table when available.
--visual CSS adds visual layers and media inventory on the primary page. --wrap CSS adds text wrap probes.
Additional pages use the first viewport only. State probes skip full pages and resizing
and cannot be combined with --replica, --visual or --wrap.
--menu checks a single navigation button by hover + Escape or mobile tap + tap.`

function playwright() {
  // Resolve from the skill, the target project, or the optional Codex runtime.
  for (const base of [import.meta.url, join(process.cwd(), 'package.json'),
    join(homedir(), '.cache/codex-runtimes/codex-primary-runtime/dependencies/node/package.json')]) {
    const require = createRequire(base)
    for (const name of ['playwright', '@playwright/test']) {
      let path
      try { path = require.resolve(name) } catch { continue }
      return require(path)
    }
  }
  throw new Error('Playwright not found. Use a browser tool or provide playwright via NODE_PATH.')
}

function options() {
  const string = { type: 'string' }, boolean = { type: 'boolean' }
  const { positionals, values } = parseArgs({ allowPositionals: true, options: {
    out: string, sizes: string, dark: boolean, mobile: boolean, 'wait-for': string, 'wait-after-scroll': string, inspect: string,
    hover: string, tabs: string, scroll: string, menu: string, help: boolean, replica: boolean,
    page: { ...string, multiple: true }, 'no-responsive': boolean, visual: {...string,multiple:true},
    wrap: {...string,multiple:true}, 'wrap-widths':string, 'wrap-budget':string
  } })
  if (values.help) { console.log(usage); process.exit(0) }
  if (positionals.length !== 1) throw new Error(usage)
  const url = new URL(positionals[0])
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password)
    throw new Error('Expected an HTTP(S) URL without embedded credentials.')
  const sizes = values.sizes ?? (values.mobile ? '390x844' : '1440x900,768x1024,390x844')
  const viewports = [...new Set(sizes.split(','))].map(size => {
    const [width, height] = size.split('x').map(Number)
    if (!/^[1-9]\d*x[1-9]\d*$/.test(size) || Math.max(width, height) > 8192 || width * height > 20000000)
      throw new Error(`Invalid viewport: ${size}`)
    return { width, height }
  })
  const pages = (values.page ?? []).map(path => {
    const extra = new URL(path, url)
    if (extra.origin !== url.origin || extra.username || extra.password)
      throw new Error('Expected same-origin public pages without credentials.')
    return extra
  })
  const actions = ['hover', 'tabs', 'scroll', 'menu'].filter(key => values[key] !== undefined)
  const wrapWidths = values['wrap-widths']?.split(',').map(Number) ??
    [...new Set([360,640,768,1024,1440,...viewports.map(v=>v.width)])]
  const wrapBudget=Number(values['wrap-budget']??48)
  if ((values.wrap && values.mobile) || (actions.length && (values.replica || values.visual || values.wrap)) ||
      (!values.wrap && ('wrap-widths' in values || 'wrap-budget' in values)) ||
      (values.wrap && (wrapWidths.some(w=>!Number.isInteger(w)||w<1||w>8192) ||
       !Number.isInteger(wrapBudget)||wrapBudget>96||wrapBudget<new Set(wrapWidths).size)) ||
      values.visual?.length>12 || [values.wrap,values.visual].some(a=>a && (a.length>16||a.some(s=>!s.trim()||s.length>512)))) throw Error(usage)
  if (actions.length > 1 || (actions.length && (pages.length || values['wait-after-scroll'])) || values.menu === '' || values.hover === '' ||
    (values.tabs !== undefined && (!/^[1-9]\d*$/.test(values.tabs) || Number(values.tabs) > 100)) ||
    (values.scroll !== undefined && !/^\d{1,8}$/.test(values.scroll))) throw new Error(usage)
  return { ...values, url, pages, viewports, wrapWidths, wrapBudget, action: actions[0] }
}

// Matched declarations can include overridden values. Keep them separate from computed CSS.
function layoutRules({ matchedCSSRules, inlineStyle }) {
  const rules = matchedCSSRules.map(match => match.rule).filter(r => r.origin === 'regular')
  if (inlineStyle) rules.push({ style: inlineStyle })
  const result = []
  for (const rule of rules) {
    const declarations = {}
    for (const p of rule.style.cssProperties) {
      if (p.disabled || p.implicit || p.parsedOk === false || /url\(|[?]|data:/i.test(p.value)) continue
      if (/^((min-|max-)?(width|height)|grid-template-(columns|rows)|flex(-basis)?|gap|padding|margin|font-size|line-height|letter-spacing|aspect-ratio|inset)$/.test(p.name))
        declarations[p.name] = p.value.slice(0, 256) + (p.important ? ' !important' : '')
    }
    if (Object.keys(declarations).length) {
      const conditions = [...(rule.media ?? []), ...(rule.containerQueries ?? [])].map(q => q.text)
      result.push({ conditions, declarations })
    }
  }
  return result.slice(-16)
}

async function inspectRendering(page, data) {
  const text = data.nodes.filter(n => n.text && n.css.fontFamily && !n.embedded)
  const lead = new Map()
  for (const n of text) if (!lead.has(n.region)) lead.set(n.region, n)
  const samples = [...new Set([...data.nodes.filter(n => n.inspected), ...text.filter(n => n.category === 'heading'),
    ...lead.values(), ...text.filter(n => ['a', 'button'].includes(n.tag)), ...text])].slice(0, 48)
  if (!samples.length) return
  const session = await page.context().newCDPSession(page)
  try {
    await session.send('DOM.enable')
    await session.send('CSS.enable')
    const { root } = await session.send('DOM.getDocument', { depth: 0 })
    for (const node of samples) {
      const { nodeId } = await session.send('DOM.querySelector', {
        nodeId: root.nodeId, selector: node.selector
      })
      if (!nodeId) continue
      if (node.text) {
        const { fonts } = await session.send('CSS.getPlatformFontsForNode', { nodeId })
        if (fonts.length) node.renderedFonts = fonts
      }
      if (node.inspected)
        node.layoutRules = layoutRules(await session.send('CSS.getMatchedStylesForNode', { nodeId }))
    }
  } finally { await session.detach() }
}

async function capture(context, opts, viewport, directory, scan) {
  const page = await context.newPage()
  const stem = `${viewport.width}x${viewport.height}`
  const notes = []
  page.setDefaultTimeout(10000)
  // A failed CSS response can still create an empty CSSStyleSheet. Do not infer success from link.sheet alone.
  const failedStyles = new Set()
  page.on('response', r => {
    if (r.request().resourceType() !== 'stylesheet') return
    if (r.status() >= 400) failedStyles.add(r.url())
    else if (r.ok()) failedStyles.delete(r.url())
  })
  page.on('requestfailed', r => { if (r.resourceType() === 'stylesheet') failedStyles.add(r.url()) })
  let response, readiness
  for (let attempt = 1; ; attempt++) {
    failedStyles.clear()
    try {
      response = await page.goto(opts.url.href, { waitUntil: 'domcontentloaded', timeout: 60000 })
    } catch (error) {
      if (attempt >= 3 || !/net::ERR_(?:TIMED_OUT|CONNECTION_(?:CLOSED|RESET)|NETWORK_CHANGED)|Timeout .*exceeded/.test(error.message))
        throw error
      notes.push('第 ' + attempt + ' 次导航超时或连接中断，已重试。')
      await page.waitForTimeout(1000 * attempt)
      continue
    }
    if (!response?.ok()) throw new Error(`HTTP ${response?.status() ?? 'no response'}`)
    if (opts.extra && new URL(page.url()).origin !== opts.url.origin)
      throw new Error('Additional page redirected outside the requested origin.')
    await page.waitForLoadState('load', { timeout: 8000 }).catch(() => notes.push('页面 load 等待超时。'))
    if (opts['wait-for']) await page.locator(opts['wait-for']).first().waitFor({ state: 'visible', timeout: 25000 })
    readiness = await settlePage(page)
    if (failedStyles.size) {
      const active = await page.evaluate(() => [...document.querySelectorAll('link[rel~="stylesheet"]')]
        .filter(el => !el.disabled && (!el.media || matchMedia(el.media).matches)).map(el => el.href))
      readiness.missingStyles = Math.max(readiness.missingStyles, active.filter(url => failedStyles.has(url)).length)
      if (readiness.missingStyles) readiness.ready = false
    }
    if (!readiness.missingStyles || attempt >= 3) break
    notes.push('本轮有 ' + readiness.missingStyles + ' 份生效样式表未加载，重新导航。')
  }
  if (!readiness.ready) notes.push('初始样式表、字体、图片、布局或动画未就绪，查看 readiness。')
  if (readiness.missingStyles) {
    notes.push('关键样式表仍缺失，本轮仅供排错，不参与跨页归纳与断点判定。')
    process.exitCode = 1
  }
  if (opts.action === 'hover') await page.locator(opts.hover).hover()
  if (opts.action === 'tabs') {
    for (let i = 0; i < Number(opts.tabs); i++) await page.keyboard.press('Tab')
  }
  if (opts.action === 'scroll') {
    await page.evaluate(top => window.scrollTo({ top, behavior: 'instant' }), Number(opts.scroll))
  }
  if (opts.action && opts.action !== 'menu') {
    readiness = await settlePage(page)
    if (!readiness.ready) notes.push('操作后视口未稳定，查看 readiness。')
  }

  const data = await page.evaluate(inspectPage, opts.inspect)
  if (!opts.action) {
    try { data.density = await measureDensity(page) }
    catch (err) { notes.push('信息密度采样失败，需结合截图核对。' + err.name) }
  }
  data.readiness = readiness
  const actual = new URL(page.url())
  const meta = {
    url: actual.origin + actual.pathname, status: response.status(), captured: new Date().toISOString(),
    browser: `Chromium ${context.browser().version()}`, requestedViewport: viewport,
    colorScheme: opts.dark ? 'dark' : 'light', mobile: !!opts.mobile,
    action: opts.action ? { [opts.action]: opts[opts.action] } : null,
    screenshot: stem + '.png', notes
  }
  await page.screenshot({ path: join(directory, meta.screenshot), timeout: 25000 })
  await inspectRendering(page, data).catch(() => notes.push('实际字体或布局声明采样不完整，请单独核对。'))
  if (!opts.action) {
    const file = stem + '-full.png'
    try {
      data.fullPage = await captureFullPage(page, join(directory, file), notes, opts['wait-after-scroll'])
      if (data.fullPage.saved) meta.fullPage = file
      // Keep first-paint positions and update late-loading DOM samples separately.
      const final = await page.evaluate(inspectPage)
      const initial = new Set(data.nodes.map(n => n.selector))
      data.afterScroll = { page: final.page, sampling: final.sampling,
        added: final.nodes.filter(n => !n.embedded && !initial.has(n.selector) &&
          ['heading', 'link', 'control', 'card-link', 'card-static'].includes(n.category)),
        assets: final.nodes.filter(n => n.asset).map(({ selector, rect, asset }) => ({ selector, rect, asset })),
        headings: final.nodes.filter(n => /^h[12]$/.test(n.tag) && !n.embedded).map(n => ({ text: n.text, rect: n.rect })) }
      if (opts.replica) data.afterScroll.composition = await page.evaluate(measureComposition, final.nodes)
      if (opts.replica || (opts.visual && !opts.extra)) {
        data.afterScroll.inventory = await page.evaluate(inventoryMedia)
        const visual = await page.evaluate(measureVisuals, opts.extra ? [] : opts.visual ?? [])
        meta.visual = stem + '-visual.json'
        await writeFile(join(directory, meta.visual), JSON.stringify(visual, null, 2) + '\n')
        const summary = visualTable(visual)
        if (summary) await writeFile(join(directory, stem + '-visual.md'), summary)
        if (opts.visual && !opts.extra && !visual.targets.length) notes.push('未命中可见图层，请检查选择器。')
      }
    } catch (error) {
      notes.push('长图采集或复查失败，保留初始视口证据。' + error.name)
      process.exitCode = 1
    }
  } else if (opts.menu) {
    data.menu = await probeMenu(page, opts.menu, opts.mobile, directory, stem)
    if (!data.menu.verified) {
      notes.push('未验证菜单完整开合，请检查 menu。')
      process.exitCode = 1
    }
  }
  if (!opts.extra && opts.wrap && viewport===opts.viewports[0] && !readiness.missingStyles) {
    try {
      const report=await probeWrap(page,opts.wrap,opts.wrapWidths,{maxProbes:opts.wrapBudget})
      await writeFile(join(directory,'wrap.json'),JSON.stringify(report,null,2)+'\n')
      meta.wrap='wrap.json'
      const table=wrapTable(report)
      if(table) await writeFile(join(directory,'wrap.md'),table)
      if(!table || report.limitations?.some(s=>s.includes('no-visible-match')))
        notes.push('换行探测存在未匹配到的可见文字，请核对 wrap.json。')
    } catch(error) {
      notes.push('换行探测失败，保留基准。'+error.name)
      console.error(error.message.split('\n')[0])
      process.exitCode=1
    }
  }
  if (scan && !readiness.missingStyles) {
    try {
      const report = await probeResponsive(page, data, directory)
      await writeFile(join(directory, 'responsive.json'), JSON.stringify(report, null, 2) + '\n')
      meta.responsive = 'responsive.json'
      const table = opts.replica && evidenceTable(report)
      if (table) {
        await writeFile(join(directory, 'responsive.md'), table)
        meta.changeTable = 'responsive.md'
      }
    } catch (error) {
      notes.push('断点探测失败，保留基准。' + error.name)
      console.error(error.message.split('\n')[0])
      process.exitCode = 1
    }
  }
  await writeFile(join(directory, stem + '.json'), JSON.stringify({ meta, ...data }, null, 2) + '\n')
  console.log(`${stem}: ${data.nodes.length} nodes. ${notes.join(' ')}`)
  return { file: stem + '.json', data: { meta, ...data } }
}

async function main() {
  const opts = options()
  const { chromium, devices } = playwright()
  const browser = await chromium.launch()
  try {
    const root = resolve(opts.out ?? 'design-evidence')
    await mkdir(opts.out ? dirname(root) : root, { recursive: true })
    if (opts.out) await mkdir(root)
    const directory = opts.out ? root : await mkdtemp(join(root, 'run-'))
    console.log(directory)
    const samples = [], catalogs = new Map()
    const jobs = opts.viewports.map((viewport, i) => ({
      viewport, directory, opts, scan: !i && !opts.action && !opts.mobile && !opts['no-responsive']
    }))
    for (const [i, url] of opts.pages.entries()) {
      const dest = join(directory, 'page-' + (i + 2))
      await mkdir(dest)
      jobs.push({ viewport: opts.viewports[0], directory: dest,
        opts: { ...opts, url, extra: true, inspect: undefined, 'wait-for': undefined, 'wait-after-scroll': undefined } })
    }
    for (const job of jobs) {
      const { viewport } = job
      const context = await browser.newContext({
        ...(opts.mobile ? devices['Pixel 5'] : {}), viewport, screen: viewport,
        deviceScaleFactor: 1, colorScheme: opts.dark ? 'dark' : 'light', acceptDownloads: false
      })
      try {
        const result = await capture(context, job.opts, viewport, job.directory, job.scan)
        if (!opts.action && result.data.afterScroll?.inventory && !result.data.readiness.missingStyles) {
          if(!catalogs.has(job.directory)) catalogs.set(job.directory,[])
          catalogs.get(job.directory).push(result.data)
        }
        if (!opts.action && viewport === opts.viewports[0]) {
          result.file = relative(directory, join(job.directory, result.file)).split(sep).join('/')
          samples.push(result)
        }
      } catch (error) {
        console.error(`${job.opts.url.pathname} ${viewport.width}x${viewport.height}: ${error.message.split('\n')[0].replace(/\?[^\s]+/g, '?…')}`)
        process.exitCode = 1
      } finally { await context.close() }
    }
    for(const [dest,records] of catalogs) {
      const manifest=makeInventory(records)
      await writeFile(join(dest,'assets.json'),JSON.stringify(manifest,null,2)+'\n')
      await writeFile(join(dest,'assets.md'),assetTable(manifest))
    }
    if (samples.length) await writeFile(join(directory, 'patterns.json'), JSON.stringify(comparePages(samples, { designSignals: true, reuse: true }), null, 2) + '\n')
  } finally { await browser.close() }
}

main().catch(error => { console.error(error.message); process.exitCode = 1 })
