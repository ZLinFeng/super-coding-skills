import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'

const cli = join(import.meta.dirname, 'propose.ts')
const proposal = (added = '', modified = '') => `# Proposal
## Why
减少手工整理数据的时间。
## What Changes
- 调整报表导出流程。
## Capabilities
### New Capabilities
${added}
### Modified Capabilities
${modified}
## Impact
报表模块。\n`
const tasks = '# Tasks\n\n## 1. 报表\n\n- [ ] 1.1 调整导出流程，运行报表测试验证结果。\n'
const ticket = (id: string, title: string, result: string, blockedBy = 'None') => `# ${id}: ${title}

**What to build:** 保留现有的${title}行为，替换旧报表引擎。

**Blocked by:** ${blockedBy}

**Acceptance criteria:**

- ${result}\n`
const report = ticket('01', '报表', '用户可以下载当前报表并打开 CSV 文件。')

function writePlan(change: string) {
  mkdirSync(join(change, 'tickets'), { recursive: true })
  writeFileSync(join(change, 'tickets/01-report.md'), report)
  writeFileSync(join(change, 'tasks.md'), tasks)
}

function project(t: TestContext) {
  const cwd = mkdtempSync(join(tmpdir(), 'propose-test-'))
  t.after(() => rmSync(cwd, { recursive: true, force: true }))
  const change = join(cwd, 'super-coding/changes/update-report')
  function run(ok: boolean, command: string, name = 'update-report', ...options: string[]) {
    const result = spawnSync(process.execPath, [cli, command, name, ...options], { cwd, encoding: 'utf8' })
    assert.ifError(result.error)
    assert.notEqual(result.status, null)
    assert.equal(result.status === 0, ok, result.stderr || result.stdout || command)
    return result.stdout
  }
  return { cwd, change, run }
}

function reportProject(t: TestContext) {
  const { change, run } = project(t)
  run(true, 'new', 'update-report', '--no-design', '--skip-specs')
  writeFileSync(join(change, 'proposal.md'), proposal())
  writePlan(change)
  return { change, run, path: join(change, 'tasks.md') }
}

test('从随脚本分发的本地 schema 读取指令和模板，与项目工作目录无关', t => {
  const { cwd } = project(t)
  const copy = join(cwd, 'offline skill')
  cpSync(import.meta.dirname, copy, { recursive: true })
  const schemaDir = join(copy, 'schemas/spec-driven')
  const file = join(schemaDir, 'schema.yaml')
  const schema = JSON.parse(readFileSync(file, 'utf8'))
  const item = schema.artifacts.find((a: { id: string }) => a.id === 'tickets')
  item.instruction = '本项目按可复现的使用场景拆票。'
  item.template = 'custom-ticket.md'
  writeFileSync(file, JSON.stringify(schema))
  writeFileSync(join(schemaDir, 'templates', item.template), '自定义本地模板')
  const result = spawnSync(process.execPath, [join(copy, 'propose.ts'), 'instructions', 'tickets'], { cwd, encoding: 'utf8' })
  assert.equal(result.status, 0, result.stderr)
  assert.ok(result.stdout.includes(item.instruction))
  assert.ok(result.stdout.includes('自定义本地模板'))
})

test('创建后拒绝覆盖，按提案补齐分层增量并保留已编辑内容', t => {
  const { cwd, change, run } = project(t)
  run(true, 'new')
  for (const file of ['.super-coding.yaml', 'proposal.md', 'design.md'])
    assert.ok(existsSync(join(change, file)), file)
  assert.ok(!existsSync(join(change, 'tasks.md')))
  run(false, 'validate')
  const file = join(change, 'proposal.md')
  const added = '- `reports/export`: 导出报表'
  writeFileSync(file, proposal(added))
  run(false, 'new')
  assert.equal(readFileSync(file, 'utf8'), proposal(added))
  run(true, 'specs')
  const delta = join(change, 'specs/reports/export/spec.md')
  assert.match(readFileSync(delta, 'utf8'), /^## Purpose$/m)
  writeFileSync(delta, '已编辑')
  writeFileSync(file, proposal(added, '- `reports/view`: 展示导出入口'))
  run(false, 'specs')
  const base = join(cwd, 'super-coding/specs/reports/view')
  mkdirSync(base, { recursive: true })
  writeFileSync(join(base, 'spec.md'), '# Report view Specification\n')
  const list = spawnSync(process.execPath, [cli, 'list'], { cwd, encoding: 'utf8' })
  assert.equal(list.status, 0, list.stderr)
  assert.deepEqual(JSON.parse(list.stdout), {
    root: 'super-coding', changes: ['update-report'], specs: ['reports/view'],
  })
  run(true, 'specs')
  assert.equal(readFileSync(delta, 'utf8'), '已编辑')
  assert.doesNotMatch(readFileSync(join(change, 'specs/reports/view/spec.md'), 'utf8'), /^## Purpose$/m)
})

test('校验区分缺少增量、占位模板和完整需求场景', t => {
  const { change, run } = project(t)
  run(true, 'new', 'update-report', '--no-design')
  writeFileSync(join(change, 'proposal.md'), proposal('- `export`: 导出报表'))
  run(false, 'ticket', 'update-report', 'report')
  writePlan(change)
  run(false, 'validate')
  run(true, 'specs')
  run(false, 'validate')
  const delta = join(change, 'specs/export/spec.md')
  const spec = `# Spec Delta
## Purpose
Allow users to download the currently visible report as a CSV file.
## ADDED Requirements
### Requirement: Export report
The system SHALL export the visible report as CSV.
#### Scenario: Download the visible report
- **WHEN** the user chooses Export
- **THEN** the browser downloads the visible report in CSV format\n`
  writeFileSync(delta, spec.replace('**THEN**', '**AND**'))
  run(false, 'validate')
  writeFileSync(delta, spec)
  run(true, 'validate')
})

test('已有能力可以同时新增、修改、移除和改名，改名不得遗漏配对', t => {
  const { cwd, change, run } = project(t)
  const base = join(cwd, 'super-coding/specs/reports')
  mkdirSync(base, { recursive: true })
  const original = '# Reports Specification\n## Requirements\n### Requirement: View\n### Requirement: Print\n### Requirement: Open'
  writeFileSync(join(base, 'spec.md'), original)
  run(true, 'new', 'update-report', '--no-design')
  writeFileSync(join(change, 'proposal.md'), proposal('', '- `reports`: 更新报表'))
  writePlan(change)
  run(true, 'specs')
  const delta = join(change, 'specs/reports/spec.md')
  const content = [
    '# Spec Delta', '## ADDED Requirements', '### Requirement: Export', '系统 SHALL 支持 CSV。',
    '#### Scenario: 导出', '- **WHEN** 用户导出', '- **THEN** 下载 CSV',
    '## MODIFIED Requirements', '### Requirement: View', '系统 MUST 按时间排序。',
    '#### Scenario: 列表', '- WHEN 打开列表', '- THEN 最新报表在前',
    '## REMOVED Requirements', '### Requirement: Print', '**Reason**: 改用系统打印', '**Migration**: 从浏览器打印',
    '## RENAMED Requirements', '- FROM: `### Requirement: Open`', '- TO: `### Requirement: Open report`',
  ].join('\n')
  writeFileSync(delta, content)
  run(true, 'validate')
  writeFileSync(delta, content + '\n- FROM: `### Requirement: Other`')
  run(false, 'validate')
  assert.equal(readFileSync(join(base, 'spec.md'), 'utf8'), original)
})

test('纯重构可省略增量和设计，仍须先写票据再拆任务', t => {
  const { change, run } = project(t)
  run(true, 'new', 'update-report', '--no-design', '--skip-specs')
  assert.match(readFileSync(join(change, '.super-coding.yaml'), 'utf8'), /^skip_specs: true$/m)
  assert.ok(!existsSync(join(change, 'design.md')))
  writeFileSync(join(change, 'proposal.md'), proposal())
  run(false, 'tasks')
  assert.ok(!existsSync(join(change, 'tasks.md')))
  run(true, 'ticket', 'update-report', 'report')
  assert.ok(existsSync(join(change, 'tickets/01-report.md')))
  run(false, 'tasks')
  writeFileSync(join(change, 'tickets/01-report.md'), report)
  run(true, 'tasks')
  run(false, 'validate')
  writeFileSync(join(change, 'tasks.md'), tasks)
  run(true, 'validate')
})

test('多票按依赖分组，再生成时保留勾选和后续说明', t => {
  const { change, run } = project(t)
  run(true, 'new', 'update-report', '--no-design', '--skip-specs')
  writeFileSync(join(change, 'proposal.md'), proposal())
  run(true, 'ticket', 'update-report', 'report')
  const first = join(change, 'tickets/01-report.md')
  writeFileSync(first, report)
  run(false, 'ticket', 'update-report', 'report')
  run(false, 'ticket', 'update-report', 'invalid', '--blocked-by', '02')
  run(true, 'ticket', 'update-report', 'preview')
  writeFileSync(join(change, 'tickets/02-preview.md'), ticket('02', '预览', '用户可直接预览表格。'))
  run(true, 'ticket', 'update-report', 'compare', '--blocked-by', '01,02')
  const third = join(change, 'tickets/03-compare.md')
  assert.match(readFileSync(third, 'utf8'), /\*\*Blocked by:\*\* +01, *02/)
  writeFileSync(third, ticket('03', '比对', '预览和导出的金额一致。', '01, 02'))
  run(true, 'tasks')
  const path = join(change, 'tasks.md')
  const generated = readFileSync(path, 'utf8')
  assert.deepEqual(generated.match(/^## .+$/gm), ['## 1. 报表', '## 2. 预览', '## 3. 比对'])
  assert.doesNotMatch(generated, /\[E\d+\]|@E\d+|\*\*(?:任务验证|票 \d+ 验收)\*\*/)
  for (const id of [1, 2, 3]) assert.ok(generated.includes(`- [ ] ${id}.1 `))
  const complete = [
    tasks.replace('[ ]', '[x]'), '## 2. 预览', '- [ ] 2.1 优化预览，核对预览行数。',
    '## 3. 比对', '- [ ] 3.1 复用金额格式，核对导出和预览的金额。',
    '## Workflow follow-up', '- 评审后归档。',
  ].join('\n')
  writeFileSync(path, complete)
  run(true, 'tasks')
  assert.equal(readFileSync(path, 'utf8'), complete)
  assert.equal(readFileSync(first, 'utf8'), report)
  run(true, 'validate')
  writeFileSync(path, tasks)
  run(false, 'validate')
  writeFileSync(path, complete)
  writeFileSync(first, report.replace('None', '03'))
  run(false, 'validate')
  writeFileSync(first, report.replace('None', '99'))
  run(false, 'validate')
  writeFileSync(first, report.replace(/- 用户可以.*/, ''))
  run(false, 'validate')
})

test('校验和再生成保留任务证据、整票复验记录及原有勾选', t => {
  const { change, run, path } = reportProject(t)
  writeFileSync(join(change, 'tickets/02-preview.md'), ticket('02', '预览', '可预览表格。', '01'))
  const recorded = [
    tasks.trimEnd().replace('[ ]', '[x]'),
    '  - **任务验证** `npm test` 通过，实际输出含 `- [x] 9.9` 和 `## 摘要`。',
    '  - **任务验证** `grep -F "<!--" report.html` 命中预期注释。',
    '- [X] 1.2 验收报表导出。',
    '  - **任务验证** `npm run export` 输出两行。',
    '  - **票 01 验收** `npm run e2e` 通过，产物含 `<!-- report -->`。',
    '  - **票 01 验收** 环境缺失，复验受阻。',
    '## 2. 预览', '- [ ] 2.1 预览表格。',
    '## Workflow follow-up', '- 归档。', '',
  ].join('\n').replaceAll('\n', '\r\n')
  writeFileSync(path, recorded)
  run(true, 'validate')
  assert.doesNotMatch(run(true, 'tasks'), /^## /m)
  assert.equal(readFileSync(path, 'utf8'), recorded)
})

test('补组保留共享运行与复验的编号、引用、截图链接和历史结果', t => {
  const { change, run, path } = reportProject(t)
  const recorded = [
    tasks.trimEnd().replace('[ ]', '[x]'),
    '  - **任务验证** [E001] `npm run api` 失败，越权返回了附件。',
    '  - **任务验证** @E002 越权返回 403 且无附件，通过。',
    '- [x] 1.2 验证可见记录并从浏览器导出报表。',
    '  - **任务验证** [E002] `npm run api` 2/2 通过。可见记录只有 A、B，越权用例通过。',
    '  - **票 01 验收** [E003] `npm run e2e` 失败。[下载出错](screenshots/E003/download-error.png)。',
    '  - **票 01 验收** [E004] `npm run e2e` 通过。[报表页显示 A、B](screenshots/E004/download-all.png)。CSV 只有 A、B。@E002 越权无附件。',
    '## Workflow follow-up', '- 归档。', '',
  ].join('\n')
  writeFileSync(path, recorded)
  run(true, 'validate')
  writeFileSync(join(change, 'tickets/02-preview.md'), ticket('02', '预览', '可预览表格。', '01'))
  assert.deepEqual(run(true, 'tasks').match(/^## .+$/gm), ['## 2. 预览'])
  assert.equal(readFileSync(path, 'utf8'), recorded)
  run(false, 'validate')
})

test('日志围栏内的标题不影响分组，也不能掩盖新增票的缺失任务组', t => {
  const { change, run, path } = reportProject(t)
  const recorded = tasks + [
    '  - **任务验证** 历史输出如下。',
    '  ````markdown', '```', '## 2. 预览', '- [x] 9.1 日志样例', '  ````',
    '~~~text', '<!-- 示例 -->', '  - [ ] 样例', '~~~', '',
  ].join('\n')
  writeFileSync(path, recorded)
  run(true, 'validate')
  writeFileSync(join(change, 'tickets/02-preview.md'), ticket('02', '预览', '可预览表格。'))
  assert.deepEqual(run(true, 'tasks').match(/^## .+$/gm), ['## 2. 预览'])
  assert.equal(readFileSync(path, 'utf8'), recorded)
  run(false, 'validate')
})

test('围栏内的样例不能充当任务，证据也不能掩盖未闭合围栏或非法任务', t => {
  const { run, path } = reportProject(t)
  const evidence = tasks + '  - **任务验证** 已核对导出文件。\n'
  for (const invalid of [
    '# Tasks\n## 1. 报表\n  - [x] 1.1 组首缩进的复选框\n',
    '# Tasks\n## 1. 报表\n```text\n- [x] 1.1 日志样例\n```\n',
    evidence + '~~~text\n日志\n',
    evidence + '  - [x] 1.2 嵌套复选框\n',
    evidence + '- [ ] 1.1 重复编号\n',
    evidence + '- [ ] 1.2 <!-- 待填写 -->\n',
    evidence + '  - 说明 <!-- 未完成 -->\n',
  ]) {
    writeFileSync(path, invalid)
    run(false, 'validate')
  }
})

test('校验拒绝缺票、重复票号、孤立任务组、跨组或重复的任务编号', t => {
  const { change, run } = project(t)
  run(true, 'new', 'update-report', '--no-design', '--skip-specs')
  writeFileSync(join(change, 'proposal.md'), proposal())
  const path = join(change, 'tasks.md')
  writeFileSync(path, tasks)
  run(false, 'validate')
  writePlan(change)
  run(true, 'validate')
  for (const invalid of [
    tasks + '\n## 2. 多余组\n- [ ] 2.1 添加无票任务。\n',
    tasks.replace('# Tasks\n', '# Tasks\n- [ ] 9.1 组外任务。\n'),
    tasks + '  - [ ] 9.1 缩进的跨组任务。\n',
    tasks + '\n## Workflow follow-up\n- [ ] 9.1 遗漏任务。\n',
    tasks.replace('1. 报表', '1. 其他'),
    tasks.replace('1.1', '2.1'),
    tasks + '- [ ] 1.1 重复任务。\n',
    '# Tasks\n\n## 1. 报表\n',
  ]) {
    writeFileSync(path, invalid)
    run(false, 'validate')
  }
  writeFileSync(path, tasks)
  writeFileSync(join(change, 'tickets/01-copy.md'), report)
  run(false, 'validate')
})

test('拒绝路径穿越和经符号链接写出变更目录', t => {
  const { cwd, change, run } = project(t)
  run(false, 'new', '../escape')
  run(false, 'new', '123-report')
  run(true, 'new')
  writeFileSync(join(change, 'proposal.md'), proposal('- `../escape`: 越界'))
  run(false, 'specs')
  assert.ok(!existsSync(join(change, 'escape')))
  mkdirSync(join(change, 'specs'), { recursive: true })
  symlinkSync(cwd, join(change, 'specs/reports'), 'junction')
  writeFileSync(join(change, 'proposal.md'), proposal('- `reports/external`: 越界'))
  run(false, 'specs')
  assert.ok(!existsSync(join(cwd, 'external')))
  run(true, 'new', 'refactor-report', '--no-design', '--skip-specs')
  const refactor = join(cwd, 'super-coding/changes/refactor-report')
  writeFileSync(join(refactor, 'proposal.md'), proposal())
  run(false, 'ticket', 'refactor-report', '../outside')
  symlinkSync(cwd, join(refactor, 'tickets'), 'junction')
  run(false, 'ticket', 'refactor-report', 'outside')
  assert.ok(!existsSync(join(cwd, '01-outside.md')))
})
