import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

const cli = join(import.meta.dirname, 'save-screenshot.mjs')
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64')

function project(t) {
  const cwd = mkdtempSync(join(tmpdir(), 'apply-test-'))
  t.after(() => rmSync(cwd, { recursive: true, force: true }))
  const change = join(cwd, 'super-coding/changes/export-report')
  mkdirSync(change, { recursive: true })
  writeFileSync(join(change, '.super-coding.yaml'), 'schema: spec-driven\n')
  writeFileSync(join(change, 'tasks.md'), '# Tasks\n')
  const source = join(cwd, 'browser output.png')
  writeFileSync(source, png)
  function save(...args) {
    const result = spawnSync(process.execPath, [cli, ...args], { cwd, encoding: 'utf8' })
    assert.ifError(result.error)
    return result
  }
  return { cwd, change, source, save }
}

test('同次运行可保留多张截图，复验使用新目录，清理测试输出后相对链接仍有效', t => {
  const { change, source, save } = project(t)
  const first = save('export-report', 'E005', 'download-all', source, 'filtered', source)
  assert.equal(first.status, 0, first.stderr)
  assert.equal(first.stdout.trim(), '[download-all](screenshots/E005/download-all.png) [filtered](screenshots/E005/filtered.png)')
  const retry = save('export-report', 'E006', 'download-all', source)
  assert.equal(retry.status, 0, retry.stderr)
  assert.equal(retry.stdout.trim(), '[download-all](screenshots/E006/download-all.png)')
  rmSync(source)
  for (const file of ['E005/download-all.png', 'E005/filtered.png', 'E006/download-all.png']) {
    assert.deepEqual(readFileSync(join(change, 'screenshots', file)), png)
  }
  assert.equal(readFileSync(join(change, 'tasks.md'), 'utf8'), '# Tasks\n')
})

test('截图已保存但清单尚未写入时，重跑不能覆盖或混入同一编号', t => {
  const { change, source, save } = project(t)
  const directory = join(change, 'screenshots/E005')
  mkdirSync(directory, { recursive: true })
  writeFileSync(join(directory, 'first.png'), '保留原文件')
  for (const scene of ['first', 'second']) {
    assert.notEqual(save('export-report', 'E005', scene, source).status, 0)
  }
  assert.deepEqual(readdirSync(directory), ['first.png'])
  assert.equal(readFileSync(join(directory, 'first.png'), 'utf8'), '保留原文件')
})

test('无效输入不产生截图或链接，也不创建变更', t => {
  const { change, source, save } = project(t)
  for (const args of [
    ['missing', 'E001', 'all'], ['../export-report', 'E001', 'all'], ['export-report', 'E001', '../all'],
    ['export-report', '../E001', 'all'], ['export-report', 'E001', 'all', source, 'all'],
  ]) {
    assert.notEqual(save(...args, source).status, 0)
  }
  for (const bytes of [Buffer.alloc(0), Buffer.from('test failed'), png.subarray(0, -1)]) {
    writeFileSync(source, bytes)
    const result = save('export-report', 'E001', 'all', source)
    assert.notEqual(result.status, 0)
    assert.equal(result.stdout, '')
  }
  assert.deepEqual(readdirSync(join(change, '..')), ['export-report'])
  assert.ok(!existsSync(join(change, 'screenshots')))
})

test('截图目录不能经符号链接指向变更外', t => {
  const { cwd, change, source, save } = project(t)
  const other = join(cwd, 'other')
  mkdirSync(other)
  symlinkSync(other, join(change, 'screenshots'), 'junction')
  assert.notEqual(save('export-report', 'E005', 'download-all', source).status, 0)
  assert.deepEqual(readdirSync(other), [])
})
