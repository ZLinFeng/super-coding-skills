import { spawnSync } from 'node:child_process'
import { readFileSync, statSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { checkCoverage } from './handoff.mjs'
import { wrapRows } from './wrap.mjs'
import { verifyBundle } from './bundle.mjs'
import { visualTable } from './visual.mjs'
import { reviewReuse } from './reuse.mjs'

const tool = '@google/design.md@0.5.0'
const headings = [
  'Overview', 'Colors', 'Typography', 'Layout', 'Elevation & Depth', 'Shapes',
  'Motion & Micro-interaction', 'Voice & Content Strategy', 'Components', "Do's and Don'ts"
]
const replicaHeadings = [
  'Page Anatomy', 'Responsive Behavior', 'Assets & Imagery',
  'Interaction States', 'Implementation Notes', 'Visual Verification'
]

function runPackage(file, source, pkg, args) {
  // The CLI's option parser needs "--" before the stdin marker. Keep user paths out of the shell.
  const result = spawnSync('npm', [
    'exec', '--yes', '--ignore-scripts', '--prefer-offline', '--fetch-retries=1',
    '--package=' + pkg, '--', ...args
  ], {
    cwd: dirname(file), input: source, encoding: 'utf8', timeout: 120000,
    shell: process.platform === 'win32', maxBuffer: 8 * 1024 * 1024
  })
  if (result.stderr) process.stderr.write(result.stderr)
  if (result.error) throw result.error
  return result
}

function googleLint(file, source) {
  const result = runPackage(file, source, tool, ['designmd', 'lint', '--format', 'json', '--', '-'])
  let report
  try { report = JSON.parse(result.stdout) } catch {
    throw new Error('Google lint did not return JSON. Check npm and registry access.')
  }
  if (!Array.isArray(report.findings) || !Number.isInteger(report.summary?.errors) ||
      !Number.isInteger(report.summary?.warnings) || (result.status !== 0 && !report.summary.errors))
    throw new Error('Incomplete Google lint result. Verify with designmd lint directly.')
  return report
}

// These checks cover copy-design conventions, separate from Google's open format.
function checkDelivery(file, source, google, report, extra) {
  const errors = []
  const warnings = []
  const front = /^---\n([\s\S]*?)\n---(?:\n|$)/.exec(source)
  const name = /^name:[ \t]+(.+)$/m.exec(front?.[1] ?? '')?.[1].trim()
  if (!front || !name || /^(#|""$|''$|null$|~$)/i.test(name) ||
      !/^version:[ \t]+["']?alpha["']?[ \t]*(?:#.*)?$/m.test(front[1]))
    errors.push('Expected YAML front matter with version: alpha and name.')
  // v0.5.0 can return zero errors on malformed or duplicate YAML keys without parsing any tokens.
  if (!google.findings.some(f => f.rule === 'token-summary'))
    errors.push('Google did not produce a token summary. Check YAML and the reported findings.')
  const body = source.slice(front?.[0].length ?? 0)
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/^ {0,3}(`{3,}|~{3,})(.*)\n[\s\S]*?^ {0,3}\1[ \t]*$/gm, (_, fence, info) => {
      if (/^ya?ml\b/i.test(info.trim())) errors.push('Keep all design tokens in the YAML front matter.')
      return ''
    })
  const sections = body.split(/^##[ \t]+/m).slice(1)
  const titles = sections.map(s => s.split('\n', 1)[0].trim())
  let previous = -1
  const required = [...headings]
  if (extra.replica) required.push(...replicaHeadings)
  else if (report) required.push('Responsive Behavior')
  for (const heading of required) {
    const index = titles.indexOf(heading)
    if (index < 0 || !sections[index].slice(heading.length).trim()) {
      errors.push('Missing or empty section: ' + heading)
    } else if (titles.lastIndexOf(heading) !== index) {
      errors.push('Duplicate section: ' + heading)
    } else if (index < previous) errors.push('Out of order: ' + heading)
    else previous = index
  }
  // Only inspect local evidence links in the simple relative Markdown format used by the skill.
  const links = [...body.replace(/`[^`\n]*`/g, '').matchAll(/\]\(<?((?:\.\/)?design-evidence\/[^)>#\n]+)(?:#[^)>\n]*)?>?\)/g)]
  if (extra.replica && !links.length) warnings.push('No local evidence links. Attach available captures or explain the limitation.')
  for (const [, path] of links) {
    try {
      if (!statSync(resolve(dirname(file), decodeURIComponent(path))).isFile()) throw new Error()
    } catch { errors.push('Missing evidence: ' + path) }
  }
  let coverage
  if (report) {
    coverage = checkCoverage(body, report)
    for (const row of coverage.missing) errors.push('Missing measured change: ' + row.join(' | '))
    if (!coverage.expected) warnings.push('No measured transitions. Review responsive limitations and untested intervals.')
  }
  const checks={}
  if (extra.patterns && front && !google.summary.errors && !errors.length) {
    const patterns = JSON.parse(readFileSync(extra.patterns,'utf8'))
    const parsed = runPackage(file,front[1],'yaml@2.9.1',['yaml','--json','--single','--strict'])
    if (parsed.status!==0) throw Error('Could not parse YAML for --patterns.')
    const review = checks.reuse = reviewReuse(patterns,JSON.parse(parsed.stdout))
    if (!review.expected) warnings.push('No independent recurring text styles. Check sample scope and review candidates.')
    for (const t of review.missing)
      warnings.push('Review missing typography metrics: '+t.id+' '+t.metrics+' ('+t.roles.join(', ')+')')
    for (const id of review.unboundActions) warnings.push('Review component binding for recurring action: '+id)
    for (const {metrics,ids,paths} of review.ambiguousMetrics)
      warnings.push('Review ambiguous typography metrics: '+metrics+' ('+ids.join(', ')+' → '+paths.join(', ')+')')
  }
  const normalize=cells=>cells.map(c=>c.replace(/\s+/g,'')).join('|')
  const cells=line=>line.trim().replace(/^\||\|$/g,'').split('|')
  const check=(key,names,expected)=>{
    const rows=new Set(sections.filter(s=>names.includes(s.split('\n')[0].trim()))
      .flatMap(s=>s.split('\n')).filter(s=>/^\s{0,3}\|/.test(s)).map(s=>normalize(cells(s))))
    const missing=expected.filter(row=>!rows.has(normalize(row)))
    checks[key]={expected:expected.length,missing}
    if(!expected.length) errors.push('No measured entries: '+key)
    for(const row of missing) errors.push('Missing '+key+' row: '+row.join(' | '))
  }
  if(extra.wrap) {
    const data=JSON.parse(readFileSync(extra.wrap,'utf8'))
    check('wrap',['Typography','Responsive Behavior'],wrapRows(data))
    for(const limit of data.limitations??[]){
      if(limit.includes('no-visible-match')) errors.push('Unmeasured wrap selector: '+limit)
      else warnings.push('Wrap: '+limit)
    }
  }
  if(extra.assets) check('assets',['Assets & Imagery'],verifyBundle(extra.assets))
  for(const [i,file] of (extra.visual??[]).entries()) {
    const data=JSON.parse(readFileSync(file,'utf8'))
    const expected=visualTable(data).trim().split('\n').slice(2).map(cells)
    check('visual-'+(i+1),['Page Anatomy','Assets & Imagery'],expected)
    for (const note of data.notes??[]) warnings.push('Visual: '+note)
  }
  return { deliveryErrors: errors, deliveryWarnings: warnings, coverage, checks }
}

try {
  const fileOption={type:'string'}
  const { positionals, values } = parseArgs({ allowPositionals: true, options: {
    replica:{type:'boolean'},
    patterns:fileOption,responsive:fileOption,wrap:fileOption,assets:fileOption,visual:{...fileOption,multiple:true}
  } })
  if (positionals.length > 1) throw Error('Usage: validate.mjs [DESIGN.md] [--patterns patterns.json] [--replica] [--responsive responsive.json] [--wrap wrap.json] [--assets assets.json] [--visual SIZE-visual.json ...]')
  const file = resolve(positionals[0] ?? 'DESIGN.md')
  const report = values.responsive ? JSON.parse(readFileSync(resolve(values.responsive), 'utf8')) : undefined
  const source = readFileSync(file, 'utf8').replace(/^\uFEFF/, '').replace(/\r\n/g, '\n')
  const google = googleLint(file, source)
  const { deliveryErrors, deliveryWarnings, coverage, checks } = checkDelivery(file, source, google, report,values)
  console.log(JSON.stringify({ tool, google, deliveryErrors, deliveryWarnings, coverage, checks }, null, 2))
  if (google.summary.errors || deliveryErrors.length) process.exitCode = 1
} catch (error) {
  console.error('Validation unavailable:', error.message)
  process.exitCode = 2
}
