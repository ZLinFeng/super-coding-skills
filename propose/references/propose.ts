import assert from 'node:assert/strict'
import { lstatSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { parseArgs } from 'node:util'

const usage = `node propose.ts list
node propose.ts instructions <proposal|specs|design|tickets|tasks>
node propose.ts new <name> [--no-design] [--skip-specs]
node propose.ts specs <name>
node propose.ts ticket <name> <slug> [--blocked-by 01,02]
node propose.ts tasks <name>
node propose.ts validate <name>`

type Artifact = {
  id: string
  generates: string
  template: string
  requires: string[]
  instruction: string
}

// 使用 YAML 兼容的 JSON 写法，Node 可以离线读取，无需安装 YAML 解析器。
const schemaDir = join(import.meta.dirname, 'schemas', 'spec-driven')
const schema: { name: string, artifacts: Artifact[], apply: { requires: string[] } } =
  JSON.parse(readFileSync(join(schemaDir, 'schema.yaml'), 'utf8'))

function artifact(id: string) {
  const item = schema.artifacts.find(a => a.id === id)
  assert(item, '本地 schema 中没有文档类型 ' + id)
  return item
}

const template = (id: string) => readFileSync(join(schemaDir, 'templates', artifact(id).template), 'utf8')
const proposalFile = artifact('proposal').generates
const designFile = artifact('design').generates
const tasksFile = artifact('tasks').generates
const ticketsDir = artifact('tickets').generates.split('/')[0]
const specsDir = artifact('specs').generates.split('/')[0]
const root = 'super-coding'
const metadataFile = `.${root}.yaml`
const changes = join(root, 'changes')
const mainSpecs = join(root, 'specs')
const kebab = /^[a-z0-9]+(?:-[a-z0-9]+)*$/

// 检查每一级目录，也拒绝目标文件本身是符号链接的情况。
function checked(path: string) {
  for (let p = path; p !== '.'; p = dirname(p)) {
    assert(!lstatSync(p, { throwIfNoEntry: false })?.isSymbolicLink(), '拒绝访问符号链接 ' + p)
  }
  return path
}

function entries(path: string) {
  return lstatSync(checked(path), { throwIfNoEntry: false }) ? readdirSync(path, { withFileTypes: true }) : []
}

function inventory(root: string, prefix = ''): string[] {
  const result: string[] = []
  for (const entry of entries(join(root, prefix))) {
    if (entry.isDirectory()) {
      result.push(...inventory(root, prefix ? prefix + '/' + entry.name : entry.name))
    } else if (entry.name === 'spec.md' && entry.isFile()) {
      result.push(prefix)
    }
  }
  return result.sort()
}

function create(dir: string, skipSpecs: boolean, noDesign: boolean) {
  const date = new Date().toISOString().slice(0, 10)
  const metadata = 'schema: ' + schema.name + '\ncreated: ' + date + '\n' + (skipSpecs ? 'skip_specs: true\n' : '')
  const proposal = template('proposal')
  const files = new Map([
    [metadataFile, metadata],
    [proposalFile, skipSpecs ? proposal.replace(/^- `<.*$/gm, '') : proposal],
  ])
  if (!noDesign) files.set(designFile, template('design'))
  assert(!lstatSync(checked(dir), { throwIfNoEntry: false }), '变更已存在，未覆盖 ' + dir)
  mkdirSync(changes, { recursive: true })
  mkdirSync(dir)
  for (const [file, text] of files) writeFileSync(join(dir, file), text, { flag: 'wx' })
  console.log(dir)
}

// 每次只切分一个父章节，保留下级标题和正文供下一层检查。
function sections(text: string, level: number, keepIndent = false) {
  const headings = [...text.matchAll(new RegExp('^#{' + level + '} +(.+)$', 'gm'))]
  return headings.map((match, i) => {
    const body = text.slice(match.index + match[0].length, headings[i + 1]?.index)
    return { title: match[1].trim(), body: keepIndent ? body : body.trim() }
  })
}

function readMarkdown(path: string) {
  return readFileSync(checked(path), 'utf8').replaceAll('\r\n', '\n')
}

// 校验与补组只读取任务结构。证据和旧日志可以包含标题、复选框或 HTML 注释。
function taskStructure(path: string) {
  const lines: string[] = []
  let fence = ''
  for (const line of readMarkdown(path).split('\n')) {
    const marker = /^(`{3,}|~{3,})(.*)$/.exec(line.trim())
    if (fence) {
      // 同类且不短于起始围栏的独立标记才会闭合。
      if (marker && marker[1].startsWith(fence) && !marker[2]) fence = ''
      continue
    }
    if (marker && (marker[1][0] === '~' || !marker[2].includes('`'))) {
      fence = marker[1]
      continue
    }
    if (/^  - \*\*(?:任务验证|票 \d{2,} 验收)\*\*[ \t]+/.test(line)) continue
    lines.push(line)
  }
  assert(!fence, path + ' 代码围栏未闭合，请先检查日志和后续任务')
  return lines.join('\n')
}

function document(path: string, title: string, required: string[] = []) {
  const isTasks = title === 'Tasks'
  const text = (isTasks ? taskStructure(path) : readMarkdown(path)).trim()
  assert(text.startsWith('# ' + title + '\n'), path + ' 缺少标题 # ' + title)
  assert(!text.includes('<!--'), path + ' 仍有模板注释，请填完并移除')
  if (isTasks) assert(/^# Tasks\n\s*## /.test(text), path + ' 请将所有任务写在对应票的任务组内')
  // 保留组内首行的缩进，避免把嵌套复选框识别为顶层任务。
  const parts = sections(text, 2, isTasks)
  for (const [i, name] of required.entries()) {
    assert(parts[i]?.title === name && parts[i].body, path + ' 请按模板填写 ## ' + name)
  }
  return parts
}

function capabilities(dir: string) {
  const metadata = readFileSync(checked(join(dir, metadataFile)), 'utf8')
  assert(/^schema:[ \t]*(\S+)/m.exec(metadata)?.[1] === schema.name, '仅支持 ' + schema.name)
  const skip = /^skip_specs:[ \t]*true[ \t]*(?:#.*)?\r?$/m.test(metadata)
  const proposal = document(join(dir, proposalFile), 'Proposal', ['Why', 'What Changes', 'Capabilities', 'Impact'])
  const groups = sections(proposal[2].body, 3)
  const existing = new Set(inventory(mainSpecs))
  const result = new Map<string, boolean>()
  for (const [i, title] of ['New Capabilities', 'Modified Capabilities'].entries()) {
    assert(groups[i]?.title === title, 'proposal.md 请按模板填写 ### ' + title)
    for (const line of groups[i].body.split('\n').filter(line => line.trim())) {
      const id = line.match(/^- `([^`]+)`[:：]\s*\S/)?.[1]
      assert(id, '能力条目格式应为 - `path`: 描述，无条目时留空。请检查 ' + line)
      assert(!result.has(id), '能力重复 ' + id)
      const isNew = i === 0
      if (isNew) {
        assert(id.split('/').every(s => kebab.test(s)), '新能力路径各段须用 kebab-case ' + id)
        assert(!existing.has(id), '已有能力请放入 Modified Capabilities ' + id)
      } else {
        assert(existing.has(id), '主规格中没有该能力 ' + id)
      }
      result.set(id, isNew)
    }
  }
  assert(skip === (result.size === 0), skip ? 'skip_specs 与能力清单冲突' : '请列出能力，确无行为变化时设置 skip_specs: true')
  return result
}

function generateSpecs(dir: string, declared: Map<string, boolean>) {
  const source = template('specs')
  const existing = source.replace(
    /## Purpose[\s\S]*?(?=## ADDED Requirements)/,
    '<!-- 对照主规格选择操作。新增独立需求用 ADDED，修改原有需求用 MODIFIED 并保留完整场景。可按需使用 REMOVED 和 RENAMED。 -->\n\n',
  )
  for (const [id, isNew] of declared) {
    const path = checked(join(dir, specsDir, id, 'spec.md'))
    const current = lstatSync(path, { throwIfNoEntry: false })
    if (current) {
      assert(current.isFile(), '路径不是文件 ' + path)
      console.log('保留 ' + path)
      continue
    }
    mkdirSync(dirname(path), { recursive: true })
    writeFileSync(path, isNew ? source : existing, { flag: 'wx' })
    console.log('创建 ' + path)
  }
}

function validateSpec(path: string, isNew: boolean) {
  const parts = document(path, 'Spec Delta')
  if (isNew) {
    assert(parts[0]?.title === 'Purpose' && parts[0].body, path + ' 新能力须以 ## Purpose 开头')
    parts.shift()
    assert(parts.every(p => p.title === 'ADDED Requirements'), path + ' 新能力只应添加需求')
  }
  assert(parts.length, path + ' 缺少增量')
  for (const { title, body } of parts) {
    if (title === 'RENAMED Requirements') {
      const lines = body.split('\n').filter(line => line.trim())
      const pairs = lines.every((line, i) => {
        const label = /^- (FROM|TO): +`### Requirement: [^`]+`$/.exec(line.trim())?.[1]
        return label === (i % 2 ? 'TO' : 'FROM')
      })
      assert(lines.length && lines.length % 2 === 0 && pairs, path + ' 改名须按 FROM 和 TO 成对填写完整需求标题')
      continue
    }
    assert(/^(ADDED|MODIFIED|REMOVED) Requirements$/.test(title), path + ' 未识别的增量标题 ' + title)
    const requirements = sections(body, 3)
    assert(requirements.length, path + ' 缺少需求 ' + title)
    for (const req of requirements) {
      const location = path + ' ' + req.title
      assert(/^Requirement: +\S/.test(req.title), location + ' 应为 ### Requirement: 名称')
      if (title === 'REMOVED Requirements') {
        assert(/\*\*Reason\*\*:\s*\S/.test(req.body) && /\*\*Migration\*\*:\s*\S/.test(req.body), location + ' 缺少 Reason 或 Migration')
        continue
      }
      assert(/\b(SHALL|MUST)\b/.test(req.body.split(/^#### /m)[0]), location + ' 正文缺少 SHALL 或 MUST')
      const scenarios = sections(req.body, 4)
      assert(scenarios.length, location + ' 缺少 #### Scenario')
      for (const scenario of scenarios) {
        const steps = scenario.body.replaceAll('**', '')
        assert(/^Scenario: +\S/.test(scenario.title) && /^- (WHEN|GIVEN) +\S[\s\S]*^- THEN +\S/m.test(steps),
          location + ' 请检查场景名称、触发条件和预期结果 ' + scenario.title)
      }
    }
  }
}

function ticketNumber(n: number) {
  return String(n).padStart(2, '0')
}

function ticketFiles(dir: string) {
  const folder = join(dir, ticketsDir)
  const files = entries(folder)
    .filter(entry => entry.name.endsWith('.md'))
    .map(entry => {
      const match = /^(\d{2,})-(.+)\.md$/.exec(entry.name)
      assert(entry.isFile() && match && kebab.test(match[2]), '票据须为 NN-slug.md 普通文件 ' + entry.name)
      return { id: match[1], slug: match[2], path: join(folder, entry.name) }
    })
    .sort((a, b) => Number(a.id) - Number(b.id))
  for (const [i, file] of files.entries()) {
    assert(file.id === ticketNumber(i + 1), '票号须从 01 连续编号，检查遗漏或重复 ' + file.path)
  }
  return files
}

// 只允许依赖排在前面的票。独立的票不必依赖上一张。
function blockers(value: string, id: string) {
  if (value === 'None') return value
  const ids = value.split(',').map(s => s.trim())
  assert(new Set(ids).size === ids.length && ids.every(n =>
    /^\d+$/.test(n) && n === ticketNumber(Number(n)) && Number(n) > 0 && Number(n) < Number(id)),
    '票 ' + id + ' 的前置票必须已存在且不重复，请填写 None 或逗号分隔的前序票号')
  return ids.join(', ')
}

function createTicket(dir: string, slug: string, blockedBy: string) {
  assert(kebab.test(slug), '票据短名须为 kebab-case')
  const files = ticketFiles(dir)
  assert(!files.some(file => file.slug === slug), '票据短名已存在，未覆盖 ' + slug)
  const id = ticketNumber(files.length + 1)
  const path = checked(join(dir, ticketsDir, id + '-' + slug + '.md'))
  const text = template('tickets').replace('{{id}}', id).replace('{{blockers}}', blockers(blockedBy, id))
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, text, { flag: 'wx' })
  console.log(path)
}

type Ticket = { number: number, title: string }

function readTickets(dir: string): Ticket[] {
  const files = ticketFiles(dir)
  assert(files.length, '请先按可独立验收的结果创建 ticket，再拆分任务')
  return files.map(({ id, path }) => {
    const text = readMarkdown(path).trim()
    assert(!text.includes('<!--'), path + ' 仍有未填的模板注释')
    const [header, ...lines] = text.split('\n').filter(line => line.trim())
    const title = header?.match(/^# (\d+): +(.+)$/)
    assert(title && title[1] === id && title[2].trim(), path + ' 标题应为 # ' + id + ': 交付结果')
    assert(/^\*\*What to build:\*\* +\S/.test(lines[0] ?? ''), path + ' 缺少交付行为')
    const deps = lines[1]?.match(/^\*\*Blocked by:\*\* +(.+)$/)?.[1]
    assert(deps, path + ' 缺少 Blocked by')
    blockers(deps.trim(), id)
    assert(lines[2]?.trim() === '**Acceptance criteria:**' && lines.length > 3 &&
      lines.slice(3).every(line => /^- +\S/.test(line) && !/^- +\[.\]/.test(line)),
      path + ' 请用普通列表写明验收条件，实施进度只在 tasks.md 中跟踪')
    return { number: Number(id), title: title[2].trim() }
  })
}

function generateTasks(dir: string, tickets: Ticket[]) {
  const path = checked(join(dir, tasksFile))
  const source = template('tasks')
  const start = source.indexOf('\n## ')
  assert(start > 0, '任务模板缺少编号组')
  const groups = tickets.map(({ number, title }) =>
    source.slice(start).trim().replaceAll('{{number}}', String(number)).replace('{{title}}', () => title))
  const current = lstatSync(path, { throwIfNoEntry: false })
  if (current) {
    assert(current.isFile(), '路径不是文件 ' + path)
    const existing = sections(taskStructure(path), 2)
    console.log('保留 ' + path + '。以下缺少的任务组可手动补入，已有内容及进度未改动。')
    for (const [i, group] of groups.entries()) {
      if (!existing.some(s => s.title.startsWith(tickets[i].number + '. '))) console.log('\n' + group)
    }
    return
  }
  const text = [source.slice(0, start).trim(), ...groups].join('\n\n') + '\n'
  writeFileSync(path, text, { flag: 'wx' })
  console.log(path)
}

function validateTasks(dir: string, tickets: Ticket[]) {
  const groups = document(join(dir, tasksFile), 'Tasks')
  const checkbox = /^[ \t]*(?:[-+*]|\d+[.)])[ \t]+\[[^\]\n]?\]/m
  if (groups.at(-1)?.title === 'Workflow follow-up') {
    assert(!checkbox.test(groups.pop()!.body), 'Workflow follow-up 只放普通列表')
  }
  assert(groups.length === tickets.length, 'tasks.md 的任务组与票据须一一对应')
  for (const [i, { number, title }] of tickets.entries()) {
    const group = groups[i]
    const heading = number + '. ' + title
    assert(group.title === heading, 'tasks.md 任务组应为 ## ' + heading)
    const tasks = group.body.split('\n').filter(line => checkbox.test(line))
    assert(tasks.length, '任务组缺少任务 ' + heading)
    const seen = new Set<string>()
    for (const task of tasks) {
      const match = /^- \[[ xX]\] (\d+)\.([1-9]\d*) +\S/.exec(task)
      assert(match && match[1] === String(number) && !seen.has(match[2]), '检查任务编号和格式 ' + task)
      seen.add(match[2])
    }
  }
}

// 从本次操作的输入回溯，检查所有上游文档。可选产物仍按变更的实际情况处理。
function checkInputs(dir: string, required: string[]) {
  const needed = new Set(required)
  for (const id of needed) {
    for (const dependency of artifact(id).requires) needed.add(dependency)
  }
  const declared = capabilities(dir)
  if (needed.has('specs')) {
    const specs = join(dir, specsDir)
    for (const id of inventory(specs)) assert(declared.has(id), '提案未声明增量 ' + id)
    for (const [id, isNew] of declared) validateSpec(join(specs, id, 'spec.md'), isNew)
  }
  const design = checked(join(dir, designFile))
  if (needed.has('design') && lstatSync(design, { throwIfNoEntry: false })) {
    const parts = document(design, 'Design', ['Context', 'Goals / Non-Goals', 'Decisions', 'Risks / Trade-offs'])
    assert(/\*\*Goals:\*\*\s*\S[\s\S]*\*\*Non-Goals:\*\*\s*\S/.test(parts[1].body), 'design.md 请填写 Goals 和 Non-Goals')
  }
  const tickets = needed.has('tickets') ? readTickets(dir) : []
  if (needed.has('tasks')) validateTasks(dir, tickets)
  return { declared, tickets }
}

function main() {
  const { positionals, values } = parseArgs({
    allowPositionals: true,
    options: {
      'skip-specs': { type: 'boolean' },
      'no-design': { type: 'boolean' },
      'blocked-by': { type: 'string' },
      help: { type: 'boolean' },
    },
  })
  const [command, name, slug] = positionals
  if (values.help || !command) return console.log(usage)
  assert(command === 'new' || !(values['skip-specs'] || values['no-design']), usage)
  assert(command === 'ticket' || values['blocked-by'] === undefined, usage)
  if (command === 'list' && positionals.length === 1) {
    const active = entries(changes).filter(e => e.isDirectory() && e.name !== 'archive').map(e => e.name)
    return console.log(JSON.stringify({ root, changes: active.sort(), specs: inventory(mainSpecs) }, null, 2))
  }
  assert(positionals.length === (command === 'ticket' ? 3 : 2), usage)
  if (command === 'instructions') {
    const item = artifact(name)
    return console.log([item.generates, item.instruction, template(name)].join('\n\n'))
  }
  assert(/^[a-z]/.test(name) && kebab.test(name) && name !== 'archive', '变更名须为小写字母开头的 kebab-case，archive 是保留名')
  const dir = join(changes, name)
  switch (command) {
    case 'new': return create(dir, !!values['skip-specs'], !!values['no-design'])
    case 'specs': return generateSpecs(dir, checkInputs(dir, artifact('specs').requires).declared)
    case 'ticket':
      checkInputs(dir, artifact('tickets').requires)
      return createTicket(dir, slug, values['blocked-by'] ?? 'None')
    case 'tasks': return generateTasks(dir, checkInputs(dir, artifact('tasks').requires).tickets)
    case 'validate':
      checkInputs(dir, schema.apply.requires)
      return console.log('文档结构检查通过 ' + dir)
    default: throw new Error(usage)
  }
}

try {
  main()
} catch (error) {
  console.error(error instanceof Error ? error.message : error)
  process.exitCode = 1
}
