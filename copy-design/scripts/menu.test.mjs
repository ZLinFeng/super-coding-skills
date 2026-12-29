import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { probeMenu } from './menu.mjs'

function chromium() {
  const runtime = join(homedir(), '.cache/codex-runtimes/codex-primary-runtime/dependencies/node/package.json')
  for (const base of [import.meta.url, join(process.cwd(), 'package.json'), runtime]) {
    for (const name of ['playwright', '@playwright/test']) {
      try { return createRequire(base)(name).chromium } catch {}
    }
  }
  throw new Error('Playwright required for the browser fixture.')
}

test('menu geometry distinguishes focus, nested text, icons, clipped rows and scroll locks', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'copy-menu-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const browser = await chromium().launch()
  t.after(() => browser.close())
  for (const mobile of [false, true]) {
    const page = await browser.newPage({ hasTouch: mobile, offline: true, viewport: { width: 500, height: 350 } })
    await page.setContent(`<!doctype html>
      <style>
        *{margin:0;padding:0}
        #menu{position:absolute;top:50px;left:25px;width:320px;height:110px;overflow:auto;padding:12px}
        h3{font:400 12px/20px system-ui;margin-bottom:8px}
        a{display:flex;gap:5px;align-items:center;height:40px}
        a span{font:600 18px/24px sans-serif;letter-spacing:1px;color:rgb(10, 20, 30)}
        svg{width:18px;height:14px}
        .hidden{display:none}
        .sr{position:absolute;width:1px;height:1px;overflow:hidden;white-space:nowrap}
      </style>
      <header><button id="toggle" aria-expanded="false" aria-haspopup="dialog" aria-controls="menu">Open</button></header>
      <div id="menu" role="dialog" aria-modal="true" tabindex="-1" hidden>
        <h2 class="sr">Site navigation</h2>
        <div class="sr"><span>Accessible heading</span></div>
        <div><h3>Browse</h3>
          <a id="first" href="/?secret=1"><svg aria-hidden="true"></svg><span class="sr">Invisible label</span><span>Docs</span></a>
          <a href="/demo"><svg class="hidden"></svg>Examples</a>
          <a href="/more">More</a>
          <a href="/below">Below</a>
          <input type="password" value="secret-field"/>
          <a href="/private"><span contenteditable>secret-editor</span></a>
          <button aria-label="secret-aria"></button><a href="/">secret@example.org</a>
          <div data-private>secret-account</div>
          <a href="/hidden" class="hidden">secret-hidden</a>
        </div>
        ${mobile ? '<a href="/more">Extra item</a>'.repeat(125) : ''}
      </div>
      <script>
        const open = value => {
          toggle.setAttribute('aria-expanded',value)
          menu.hidden = !value
          const root = ${mobile} ? document.body : document.documentElement
          root.style.overflow = value ? 'hidden' : ''
          if(value) (${mobile} ? menu : first).focus({preventScroll:true})
          else toggle.focus()
        }
        if(${mobile}) toggle.onclick = () => open(menu.hidden)
        else toggle.onmouseenter = () => open(true)
        document.onkeydown = e => { if(e.key === 'Escape') open(false) }
      </script>`)
    const data = await probeMenu(page, '#toggle', mobile, dir, mobile ? 'mobile' : 'desktop')
    assert.equal(data.verified, true)
    assert.equal(data.initial.focusTarget.where, 'document')
    assert.equal(data.initial.panel, null)
    assert.equal(data.open.aria.panelRole, 'dialog')
    assert.equal(data.open.aria.controlled, true)
    assert.equal(data.open.focusTarget.where, mobile ? 'panel' : 'inside')
    assert.equal(data.open.focusTarget.row, mobile ? null : 1)
    assert.equal(data.open.scrollLock.body, mobile)
    assert.equal(data.open.scrollLock.html, !mobile)
    assert.equal(data.restored.focusTarget.where, 'trigger')
    assert.equal(data.restored.focus, true)
    assert.equal(data.closeInput, mobile ? 'tap' : 'Escape')
    assert.equal(data.restored.scrollLock.body, false)
    assert.equal(data.restored.scrollLock.html, false)
    const { rows, visibleCount, truncated, scrollTop, scrollable } = data.open.panel.content
    assert.equal(scrollTop, 0)
    assert.equal(scrollable, true)
    assert.equal(visibleCount, 4)
    assert.equal(truncated, mobile)
    if (mobile) assert.equal(rows.length, 96)
    assert.equal(rows[0].kind, 'heading')
    assert.equal(rows[1].label, 'Docs')
    assert.equal(rows[1].group, 0)
    assert.equal(rows[1].gapBefore, 8)
    assert.deepEqual(rows[1].rect, { x: 12, y: 40, width: 320, height: 40 })
    assert.equal(rows[1].textRect.x, 35)
    assert.equal(rows[1].css.color, 'rgb(10, 20, 30)')
    assert.equal(rows[1].css.fontSize, '18px')
    assert.equal(rows[1].css.fontWeight, '600')
    assert.equal(rows[1].css.lineHeight, '24px')
    assert.equal(rows[1].icons[0].width, 18)
    assert.equal(rows[1].icons[0].visibility, 'full')
    assert.equal(rows[2].icons.length, 0)
    assert.equal(rows[3].visibility, 'partial')
    assert.equal(rows[4].visibility, 'outside')
    assert.doesNotMatch(JSON.stringify(data), /secret|Site navigation|Accessible heading|Invisible label/)
    await page.close()
  }
})

test('an expanded panel must intersect the viewport after effective ancestor clipping', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'copy-menu-clip-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const browser = await chromium().launch()
  t.after(() => browser.close())
  for (const [name, style, expected] of [
    ['clipped', '', false],
    ['offscreen', 'position:fixed;top:500px', false],
    ['fixed', 'position:fixed;top:60px', true]
  ]) {
    const page = await browser.newPage({ offline: true, viewport: { width: 500, height: 350 } })
    await page.setContent(`<!doctype html>
      <style>
        body{margin:0}
        section{height:0;overflow:hidden;border:4px solid}
        #menu{width:200px;height:90px;${style}}
      </style>
      <header><button id="toggle" aria-expanded="false" aria-controls="menu">Browse</button></header>
      <section><div id="menu" hidden><a href="/">Overview</a></div></section>
      <script>
        function show(value) {
          toggle.setAttribute('aria-expanded', value)
          menu.hidden = !value
          document.body.style.overflow = value ? 'hidden' : ''
          if (value) document.body.dataset.panelHeight = menu.getBoundingClientRect().height
        }
        toggle.onmouseenter = () => show(true)
        document.onkeydown = e => { if (e.key === 'Escape') show(false) }
      </script>`)
    const result = await probeMenu(page, '#toggle', false, dir, name)
    assert.equal(await page.locator('body').getAttribute('data-panel-height'), '90')
    assert.equal(result.open.expanded, 'true')
    assert.equal(result.open.scrollLock.body, true)
    assert.equal(result.open.panelCheckTimedOut, undefined)
    assert.equal(!!result.open.panel, expected, name)
    if (expected) assert.equal(result.open.panel.content.visibleCount, 1)
    assert.equal(result.restored.expanded, 'false')
    assert.equal(result.verified, expected, name)
    await page.close()
  }
})
