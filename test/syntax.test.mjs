/**
 * Syntax guard: every backend file must parse as ESM.
 *
 * Why this exists: `node --check` silently uses Script (CJS) parse goal when
 * there is no package.json, which can pass a file that the ESM loader then
 * rejects (real regression: server.js lost a closing brace and nothing caught
 * it, because no test imports server.js and the test suite never starts it).
 * The project package.json declares "type":"module", so --check below is a
 * true ESM parse of exactly what `node server.js` would load.
 */
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

let n = 0
let failures = 0
function checkFile(rel) {
  const abs = path.join(ROOT, rel)
  const r = spawnSync(process.execPath, ['--check', abs], { encoding: 'utf8' })
  if (r.status !== 0) {
    failures++
    console.error(`FAIL ${rel}\n     ${(r.stderr || '').trim().split('\n').slice(0, 4).join('\n     ')}`)
  } else {
    console.log(`ok   ${rel}`)
    n++
  }
}

const targets = ['server.js', 'public/app.js', ...fs.readdirSync(path.join(ROOT, 'lib')).filter((f) => f.endsWith('.js')).map((f) => `lib/${f}`)]
for (const rel of targets) checkFile(rel)

// package.json must stay ESM for the checks above to be meaningful.
const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'))
if (pkg.type !== 'module') {
  failures++
  console.error('FAIL package.json\n     需要 "type":"module"，否则 --check 会退回 Script 解析目标')
} else {
  console.log('ok   package.json type=module')
  n++
}

console.log(`\n${n} passed${failures ? `, ${failures} FAILED` : ', 0 failed'}`)
process.exitCode = failures ? 1 : 0
