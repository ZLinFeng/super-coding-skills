import assert from 'node:assert/strict'
import { lstatSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'

// 先拒绝日志、空文件和明显截断的图片。截图内容仍由主代理打开核对。
function imageExtension(bytes) {
  if (bytes.length > 32 && bytes.subarray(0, 8).toString('hex') === '89504e470d0a1a0a' &&
      bytes.subarray(-12).toString('hex') === '0000000049454e44ae426082') return 'png'
  if (bytes.length > 4 && bytes.subarray(0, 3).toString('hex') === 'ffd8ff' &&
      bytes.subarray(-2).toString('hex') === 'ffd9') return 'jpg'
  throw new Error('请提供本次 E2E 生成的完整 PNG 或 JPEG 截图')
}

function save(args) {
  assert(args.length >= 4 && args.length % 2 === 0,
    '用法：node save-screenshot.mjs <变更名> <证据编号> <场景短名> <截图源文件> [<场景短名> <截图源文件> ...]')
  const [name, id, ...sources] = args
  assert(/^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/.test(name) && name !== 'archive', '变更名无效')
  assert(/^E\d{3,}$/.test(id) && Number(id.slice(1)) > 0, '证据编号应为 E001 等')

  const change = join('super-coding', 'changes', name)
  const directory = join(change, 'screenshots')
  for (let path = directory; path !== '.'; path = dirname(path)) {
    const entry = lstatSync(path, { throwIfNoEntry: false })
    assert(!entry || entry.isDirectory(), '拒绝写入符号链接或非目录 ' + path)
  }
  for (const file of ['.super-coding.yaml', 'tasks.md']) {
    assert(lstatSync(join(change, file), { throwIfNoEntry: false })?.isFile(), '找不到变更文件 ' + join(change, file))
  }
  const images = new Map()
  for (let i = 0; i < sources.length; i += 2) {
    const scene = sources[i], source = sources[i + 1]
    assert(/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(scene), '场景短名须为 kebab-case')
    assert(!images.has(scene), '场景短名重复 ' + scene)
    assert(lstatSync(source).isFile(), '截图源文件须为普通文件')
    const bytes = readFileSync(source)
    images.set(scene, { bytes, relative: `screenshots/${id}/${scene}.${imageExtension(bytes)}` })
  }

  // 一个编号只接收一次运行，避免中断后混入下一次的图片。
  mkdirSync(directory, { recursive: true })
  mkdirSync(join(directory, id))
  const links = []
  for (const [scene, { bytes, relative }] of images) {
    writeFileSync(join(change, relative), bytes, { flag: 'wx' })
    links.push(`[${scene}](${relative})`)
  }
  console.log(links.join(' '))
}

try {
  save(process.argv.slice(2))
} catch (error) {
  console.error(error.message)
  process.exitCode = 1
}
