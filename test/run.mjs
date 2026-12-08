/**
 * test/run.mjs — 顺序跑全部 test/*.test.mjs 并汇总结果。
 *
 * 每个测试文件都是自包含的（自己设 process.exitCode），这里只负责：
 *   1. 逐个 spawn（避免一个进程的状态污染另一个）
 *   2. 汇总 pass/fail，任一失败则整体失败
 *
 * 需要 ffmpeg 的测试在没有 ffmpeg 的机器上会自己优雅跳过，不算失败。
 */
import { spawnSync } from 'node:child_process'
import { readdirSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = dirname(fileURLToPath(import.meta.url))
const files = readdirSync(HERE)
  .filter((f) => f.endsWith('.test.mjs') || f === 'e2e-mock.mjs') // include the mock E2E suite too
  .sort()

let failed = 0
for (const f of files) {
  process.stdout.write(`\n===== ${f} =====\n`)
  const r = spawnSync(process.execPath, [join(HERE, f)], {
    stdio: 'inherit',
    env: process.env,
  })
  if (r.status !== 0) {
    failed++
    process.stderr.write(`>>>>> ${f} FAILED (exit ${r.status})\n`)
  }
}

process.stdout.write(`\n===== 汇总: ${files.length - failed}/${files.length} 测试文件通过 =====\n`)
if (failed > 0) process.exitCode = 1
