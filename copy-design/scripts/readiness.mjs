import { captureScrollport } from './scrollport.mjs'

// Wait for actual viewport changes. A perpetual marquee or an animation on a
// later section should never hold the page open.
export async function settlePage(page) {
  return page.evaluate(async () => {
    const start = performance.now()
    const visible = el => {
      const r = el.getBoundingClientRect()
      return r.width && r.height && r.right > 0 && r.left < innerWidth && r.bottom > 0 && r.top < innerHeight
    }
    let previous, stable = 0
    for (;;) {
      const anchors = [...document.querySelectorAll('header,main,h1,h2,img')].filter(visible).slice(0, 32)
      const geometry = [document.documentElement.scrollHeight, ...anchors.flatMap(el => {
        const r = el.getBoundingClientRect()
        return [r.x, r.y, r.width, r.height].map(Math.round)
      })].join()
      stable = previous === geometry ? stable + 1 : 0
      previous = geometry
      const pendingAnimations = document.getAnimations().filter(a => {
        const target = a.effect?.target
        return a.playState === 'running' && target instanceof Element && visible(target) &&
          a.effect.getComputedTiming().endTime <= 5000
      }).length
      const pendingImages = anchors.filter(el => el.localName === 'img' && !el.complete).length
      const missingStyles = [...document.querySelectorAll('link[rel~="stylesheet"]')].filter(link =>
        !link.disabled && !link.sheet && (!link.media || matchMedia(link.media).matches)).length
      const fonts = document.fonts.status
      const elapsedMs = Math.round(performance.now() - start)
      const layoutStable = stable >= 2
      const ready = fonts === 'loaded' && !missingStyles && layoutStable && !pendingAnimations && !pendingImages
      if (ready || elapsedMs >= 12000) {
        const fontErrors = [...document.fonts].filter(face => face.status === 'error').length
        return { fonts, fontErrors, missingStyles, layoutStable, pendingAnimations, pendingImages, elapsedMs, ready: ready && !fontErrors }
      }
      await new Promise(resolve => setTimeout(resolve, 180))
    }
  })
}

async function visit(page, y, timeout) {
  return page.evaluate(async ({ y, timeout }) => {
    window.scrollTo({ top: y, behavior: 'instant' })
    const start = performance.now()
    // Give IntersectionObserver callbacks a chance to assign the real source.
    for (;;) {
      await new Promise(resolve => setTimeout(resolve, 200))
      const awaiting = [...document.images].filter(img => {
        const r = img.getBoundingClientRect()
        return r.width && r.height && r.bottom > 0 && r.top < innerHeight && r.right > 0 && r.left < innerWidth &&
          (!img.complete || !img.naturalWidth || img.dataset.loaded === 'false' || !img.checkVisibility({ checkOpacity: true }))
      }).length
      if (!awaiting || performance.now() - start >= timeout) {
        return { top: scrollY, bottom: scrollY + innerHeight, height: document.scrollingElement.scrollHeight, awaiting }
      }
    }
  }, { y, timeout })
}

// Keep document.images indices and geometry, never the raw source or alt text.
async function inspectImages() {
  const candidates = [...document.images].map((img, index) => ({ img, index })).filter(({ img }) => {
    const r = img.getBoundingClientRect()
    return r.width && r.height && r.right > 0 && r.left < innerWidth && img.checkVisibility({ checkVisibilityCSS: true })
  })
  const samples = candidates.slice(0, 300)
  await Promise.race([
    Promise.all(samples.map(async sample => {
      const img = sample.img
      if (img.complete && img.naturalWidth) {
        try {
          const source = img.currentSrc
          await img.decode()
          sample.decoded = source === img.currentSrc
        } catch { sample.decoded = false }
      }
    })),
    new Promise(resolve => setTimeout(resolve, 2200))
  ])
  const images = samples.map(({ img, index, decoded = false }) => {
    const r = img.getBoundingClientRect()
    const rect = { x: r.left + scrollX, y: r.top + scrollY, width: r.width, height: r.height }
    const { naturalWidth, naturalHeight, complete } = img
    const visible = img.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })
    const issues = []
    if (!complete || !naturalWidth || !naturalHeight) issues.push('missing')
    else if (!decoded) issues.push('decode')
    if (img.dataset.loaded === 'false') issues.push('placeholder')
    if (!visible) issues.push('invisible')
    if (naturalWidth === 1 && naturalHeight === 1 && rect.width * rect.height > 4096) issues.push('spacer')
    return { index, rect, naturalWidth, naturalHeight, complete, decoded, visible, issues }
  })
  return { images, omitted: candidates.length - samples.length,
    width: document.scrollingElement.scrollWidth, height: document.scrollingElement.scrollHeight }
}

// Sample the actual raster, including masks, opacity and cross-origin media.
// Use an isolated blank context so the inspected site never gets the screenshot.
async function detectFlatRegions(page, png, images) {
  const large = images.filter(({ rect }) => rect.width >= 80 && rect.height >= 80)
  if (!large.length) return
  const scratch = await page.context().browser().newPage()
  try {
    const ranges = await scratch.evaluate(async ({ data, boxes }) => {
      const bytes = Uint8Array.from(atob(data), c => c.charCodeAt(0))
      const bitmap = await createImageBitmap(new Blob([bytes], { type: 'image/png' }))
      const canvas = document.createElement('canvas')
      canvas.width = canvas.height = 32
      const ctx = canvas.getContext('2d', { willReadFrequently: true })
      return boxes.map(({ x, y, width, height }) => {
        const left = Math.max(0, x), top = Math.max(0, y)
        const w = Math.min(bitmap.width, x + width) - left
        const h = Math.min(bitmap.height, y + height) - top
        if (w < 32 || h < 32) return null
        ctx.drawImage(bitmap, left + w * 0.05, top + h * 0.05, w * 0.9, h * 0.9, 0, 0, 32, 32)
        const pixels = ctx.getImageData(0, 0, 32, 32).data
        let range = 0
        for (let channel = 0; channel < 3; channel++) {
          let min = 255, max = 0
          for (let i = channel; i < pixels.length; i += 4) {
            min = Math.min(min, pixels[i])
            max = Math.max(max, pixels[i])
          }
          range = Math.max(range, max - min)
        }
        return range
      })
    }, { data: png.toString('base64'), boxes: large.map(img => img.rect) })
    large.forEach((img, i) => {
      img.pixelRange = ranges[i]
      if (ranges[i] !== null && ranges[i] <= 5) img.issues.push('possibly-blank')
    })
  } finally { await scratch.close() }
}

export async function captureFullPage(page, path, notes = [], waitFor) {
  const origin = await page.evaluate(() => ({ left: scrollX, top: scrollY, behavior: 'instant' }))
  const coverage = { stops: [], complete: false }
  const retries = []
  const result = { saved: false, coverage, retries, images: [] }
  const restore = () => page.evaluate(position => window.scrollTo(position), origin)
  const start = Date.now()
  try {
    for (let y = 0; coverage.stops.length < 48 && Date.now() - start < 40000;) {
      const stop = await visit(page, y, 1800)
      const prior = coverage.stops.at(-1)
      coverage.stops.push(stop)
      if (stop.bottom >= stop.height - 1 || (prior && stop.top <= prior.top)) break
      y = Math.round(stop.top + (stop.bottom - stop.top) * 0.78)
    }
    // A root fullPage raster does not include offscreen content in inner scrollports.
    try {
      const port = await captureScrollport(page, path)
      if (port) {
        result.scrollport = port
        notes.push('根长图仅记录外页。主滚动容器另存 ' + port.stops.length + ' 张分段图，' +
          (port.complete ? '滚动区间连续覆盖，仍需看图核对吸顶遮挡。' : '仅部分取样或未完全验证，见 fullPage.scrollport。'))
      }
    } catch {
      result.scrollport = { stops:[], complete:false, limitations:['detection-failed'] }
      notes.push('主滚动容器探测失败，无法确认内部覆盖。')
    }
    // A feed can replace a placeholder without changing scrollHeight or using any images.
    try {
      if (waitFor) await page.locator(waitFor).first().waitFor({ state: 'visible', timeout: 10000 })
      await page.waitForFunction(() => ![...document.querySelectorAll(
        '[aria-busy="true"],[role="progressbar"]:not([aria-valuenow]),main :is(p,div,span)'
      )].some(el => (el.matches('[aria-busy="true"],[role="progressbar"]') ||
        !el.childElementCount && /^\s*(?:(?:loading|fetching)(?: [^.!?…]{0,32})?|加载中|正在加载)[.…。 ]*$/i.test(el.textContent)) &&
        el.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true }) && el.offsetHeight > 0),
        undefined, { timeout: 3500, polling: 250 })
      result.contentReady = true
    } catch {
      result.contentReady = false
      notes.push('滚动后仍有加载标记或等候的元素未出现，请核对长图。')
    }
  } finally { await restore() }

  async function snap() {
    const settled = await settlePage(page)
    const data = await page.evaluate(inspectImages)
    const { width, height } = data
    if (Math.max(width, height) > 16000 || width * height > 32000000) return { ...data, settled, saved: false }
    const png = await page.screenshot({ path, fullPage: true, scale: 'css', timeout: 25000 })
    let pixelCheck = true
    try { await detectFlatRegions(page, png, data.images) }
    catch { pixelCheck = false }
    return { ...data, settled, saved: true, pixelCheck }
  }
  Object.assign(result, await snap())
  if (result.saved) {
    const suspects = result.images.filter(img => img.issues.length).sort((a, b) => a.rect.y - b.rect.y)
    if (suspects.length) {
      try {
        for (const img of suspects) {
          if (retries.length >= 8 || Date.now() - start >= 60000) break
          const center = img.rect.y + img.rect.height / 2
          const previous = retries.at(-1)
          if (previous && center <= previous.bottom - 40 && center >= previous.top) continue
          const h = coverage.stops[0].bottom - coverage.stops[0].top
          const stop = await visit(page, Math.max(0, center - h / 2), 3600)
          retries.push({ ...stop, index: img.index })
        }
      } finally { await restore() }
      if (retries.length) {
        const retry = await snap()
        // A growing feed can become too large during a retry. Keep the actual first capture.
        if (retry.saved) Object.assign(result, retry)
        else notes.push('重试时页面变大，保留首次长图。')
      }
      result.initialIssues = suspects.map(({ index, rect, issues }) => ({ index, rect, issues }))
    }
  }
  coverage.complete = coverage.stops.at(-1).bottom >= result.height - 1 &&
    coverage.stops.every((s, i, stops) => s.top <= (i ? stops[i - 1].bottom : 0) + 1)
  if (!coverage.complete) notes.push('滚动未覆盖整页，末尾可能含未加载内容。')
  if (result.scrollport) {
    coverage.rootComplete = coverage.complete
    coverage.complete = coverage.rootComplete && result.scrollport.complete
  }
  if (!result.saved) notes.push('页面过大，省略长截图。请用 --scroll 分段补拍。')
  if (!result.settled.ready) notes.push('长图截图前字体、动画或布局未完全稳定，见 settled。')
  if (result.omitted) notes.push('图片样本超出上限，未检查 ' + result.omitted + ' 张。')
  if (result.pixelCheck === false) notes.push('未完成长图像素检查，请看图复核。')
  const unresolved = result.images.filter(img => img.issues.length)
  if (unresolved.length) notes.push('仍有 ' + unresolved.length + ' 张图片需复核，见 images[].issues 和 rect。')
  return result
}
