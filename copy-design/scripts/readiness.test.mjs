import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { captureFullPage, settlePage } from './readiness.mjs'

function chromium() {
  const runtime = join(homedir(), '.cache/codex-runtimes/codex-primary-runtime/dependencies/node/package.json')
  for (const base of [import.meta.url, join(process.cwd(), 'package.json'), runtime]) {
    for (const name of ['playwright', '@playwright/test']) {
      try { return createRequire(base)(name).chromium } catch {}
    }
  }
  throw new Error('Playwright required for the browser fixture.')
}

async function fixture(t, html) {
  const browser = await chromium().launch()
  t.after(() => browser.close())
  const page = await browser.newPage({ viewport: { width: 480, height: 300 } })
  const dir = await mkdtemp(join(tmpdir(), 'copy-design-ready-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  await page.setContent('<!doctype html><style>body { margin: 0 }</style>' + html)
  return { page, path: join(dir, 'full.png') }
}

const flat = 'data:image/svg+xml,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="300" height="200"/>')
const art = 'data:image/svg+xml,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="300" height="200"><circle cx="120" cy="70" r="40" fill="red"/></svg>')

test('settles finite entrance, ignores perpetual motion and checks decoded lazy art past 12 screens', async t => {
  const { page, path } = await fixture(t, `
    <style>@keyframes enter {from {opacity:0} to {opacity:1}}
      h1 {margin:0; animation: enter .8s} span {animation: enter 1s infinite}</style>
    <h1>Title<span>!</span></h1><div style="height:4300px"></div>
    <img width="300" height="200" data-loaded="false" alt="secret">
    <img style="display:none" width="300" height="200" src="${flat}">
    <script>
      const img = document.images[0]
      new IntersectionObserver(entries => {
        if (entries.some(e => e.isIntersecting)) setTimeout(() => {
          img.src = '${art}'; img.dataset.loaded = 'true'
        }, 500)
      }).observe(img)
    </script>`)
  const state = await settlePage(page)
  assert.equal(state.ready, true)
  assert.equal(await page.locator('h1').evaluate(el => getComputedStyle(el).opacity), '1')
  await page.evaluate(() => window.scrollTo(0, 20))
  const result = await captureFullPage(page, path)
  assert.equal(result.saved, true)
  assert.equal(result.coverage.complete, true)
  assert.ok(result.coverage.stops.length > 12)
  assert.equal(result.images.length, 1)
  assert.equal(result.images[0].decoded, true)
  assert.ok(result.images[0].pixelRange > 10)
  assert.deepEqual(result.images[0].issues, [])
  assert.equal(await page.evaluate(() => scrollY), 20)
  assert.doesNotMatch(JSON.stringify(result), /secret|data:image/)
  assert.equal((await readFile(path)).readUInt32BE(20), result.height)
})

test('a valid but empty raster triggers a bounded revisit and fresh capture', async t => {
  const { page, path } = await fixture(t, `
    <div style="height:600px"></div><img src="${flat}" width="300" height="200">
    <script>
      let visits = 0
      new IntersectionObserver(([entry]) => {
        if (entry.isIntersecting && ++visits === 2) entry.target.src = '${art}'
      }).observe(document.images[0])
    </script>`)
  const result = await captureFullPage(page, path)
  assert.equal(result.retries.length, 1)
  assert.deepEqual(result.initialIssues[0].issues, ['possibly-blank'])
  assert.deepEqual(result.images[0].issues, [])
  assert.ok(result.images[0].pixelRange > 5)
})

test('an irrecoverable image stays flagged after retry and still yields a screenshot', async t => {
  const { page, path } = await fixture(t, '<img width="160" height="120" src="data:image/png,invalid">')
  const notes = []
  const result = await captureFullPage(page, path, notes)
  assert.equal(result.saved, true)
  assert.equal(result.retries.length, 1)
  assert.ok(result.images[0].issues.includes('missing'))
  assert.equal(result.images[0].decoded, false)
  assert.ok(notes.some(n => n.includes('复核')))
})

test('oversized documents never enter the full-page raster path', async t => {
  const { page, path } = await fixture(t, '<div style="width:17000px;height:20px"></div>')
  const notes = []
  const result = await captureFullPage(page, path, notes)
  assert.equal(result.saved, false)
  assert.ok(notes.some(n => n.includes('页面过大')))
  await assert.rejects(readFile(path), { code: 'ENOENT' })
})

test('waits for text replacing a fixed-height loading placeholder after the final scroll', async t => {
  const { page, path } = await fixture(t, `<main><div style="height:1000px"></div>
    <div id="feed" style="height:220px">Fetching updates…</div></main>
    <script>
      new IntersectionObserver(([e], observer) => {
        if (!e.isIntersecting) return
        observer.disconnect()
        setTimeout(() => { feed.innerHTML = '<h2>News</h2>' }, 2300)
      }).observe(feed)
    </script>`)
  const result = await captureFullPage(page, path)
  assert.equal(result.contentReady, true)
  assert.equal(await page.locator('#feed h2').count(), 1)
})
