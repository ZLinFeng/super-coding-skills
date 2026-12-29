// Recompute patterns from explicit capture files, including targeted recaptures.
// No URL, screenshot or other path is read from the input JSON.
import {readFileSync} from 'node:fs'
import {comparePages} from './patterns.mjs'

try {
  const files = process.argv.slice(2)
  if (!files.length) throw Error('Usage: node compare.mjs page.json [page-2.json ...] > patterns.json')
  const samples = files.map(file => {
    const data = JSON.parse(readFileSync(file,'utf8'))
    if (!data.meta?.url || !data.viewport?.width || !Array.isArray(data.nodes) || !Array.isArray(data.regions))
      throw Error('Expected capture JSON: ' + file)
    return {file,data}
  })
  const report = comparePages(samples,{designSignals:true,reuse:true})
  if (!report.pages.length) throw Error('No comparable captures. Check status, styles and state.')
  console.log(JSON.stringify(report,null,2))
} catch (error) {
  console.error(error.message)
  process.exitCode = 1
}
