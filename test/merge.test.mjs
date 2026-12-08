/** Real ffmpeg merge test: synthesise two clips, merge them, verify output. */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { findFfmpeg, ffmpegAvailable, mergeVideos } from '../lib/merge.js'

const cfg = JSON.parse(fs.readFileSync(new URL('../config.json', import.meta.url), 'utf8'))
const bin = findFfmpeg(cfg.ffmpegPath)
console.log('ffmpeg:', bin)

let n = 0
async function atest(name, fn) {
  try { await fn(); console.log(`ok   ${name}`); n++ }
  catch (e) { console.error(`FAIL ${name}\n     ${e.stack}`); process.exitCode = 1 }
}

// Contract (see test/run.mjs): suites that need ffmpeg skip cleanly on a host
// that does not have it, e.g. the bare ubuntu-latest CI runner. Everything
// below depends on a working binary, so bail out early instead of reporting
// every assertion as a hard failure.
if (!(await ffmpegAvailable(bin))) {
  console.log(`\n(skip: 未找到可用的 ffmpeg，跳过 ${import.meta.url.split(/[\\/]/).pop()} 的真实媒体用例)`)
  process.exit(0)
}

await atest('ffmpeg is available', async () => {
  const ok = await ffmpegAvailable(bin)
  assert.equal(ok, true, 'ffmpeg 不可用')
})

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'agnes-merge-'))
const mk = (out, color, secs = 2) => {
  const r = spawnSync(bin, [
    '-y', '-f', 'lavfi', '-i', `color=c=${color}:s=640x360:d=${secs}:r=25`,
    '-f', 'lavfi', '-i', `sine=frequency=440:duration=${secs}`,
    '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p',
    '-c:a', 'aac', '-shortest', out,
  ], { encoding: 'utf8' })
  if (r.status !== 0) throw new Error('生成测试视频失败: ' + (r.stderr || '').slice(-300))
  return out
}

await atest('mergeVideos concatenates two clips into one playable file', async () => {
  const a = mk(path.join(dir, 'a.mp4'), 'red', 2)
  const b = mk(path.join(dir, 'b.mp4'), 'blue', 2)
  const out = path.join(dir, 'merged.mp4')
  const r = await mergeVideos(bin, [a, b], out, { width: 640, height: 360, fps: 25 })
  assert.equal(r.ok, true, r.error)
  assert.ok(fs.existsSync(out))
  const size = fs.statSync(out).size
  assert.ok(size > 1000, `输出文件太小: ${size}`)
  // Verify duration by re-encoding and reading the LAST time= reported
  // (the first match is just the opening frame).
  const probe = spawnSync(bin, ['-i', out, '-f', 'null', '-'], { encoding: 'utf8' })
  const times = [...(probe.stderr || '').matchAll(/time=(\d+):(\d+):(\d+\.\d+)/g)]
  assert.ok(times.length > 0, '无法读取时长')
  const last = times[times.length - 1]
  const secs = (+last[1]) * 3600 + (+last[2]) * 60 + (+last[3])
  assert.ok(secs >= 3.5 && secs <= 4.6, `合并后时长异常: ${secs}s（应约 4s）`)
})

await atest('mergeVideos normalizes mismatched resolutions', async () => {
  // Different sizes must still merge (that is what normalization is for).
  const c = path.join(dir, 'c.mp4')
  const r1 = spawnSync(bin, ['-y', '-f', 'lavfi', '-i', 'color=c=green:s=1280x720:d=1:r=30', '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', c], { encoding: 'utf8' })
  assert.equal(r1.status, 0)
  const out = path.join(dir, 'mixed.mp4')
  const r = await mergeVideos(bin, [path.join(dir, 'a.mp4'), c], out, { width: 640, height: 360, fps: 25 })
  assert.equal(r.ok, true, r.error)
  assert.ok(fs.statSync(out).size > 1000)
})

await atest('mergeVideos handles a single input by copying', async () => {
  const a = path.join(dir, 'a.mp4')
  const out = path.join(dir, 'single.mp4')
  const r = await mergeVideos(bin, [a], out)
  assert.equal(r.ok, true)
  assert.ok(fs.existsSync(out))
  assert.ok(r.note.includes('复制'))
})

await atest('mergeVideos reports a clear error for missing files', async () => {
  const r = await mergeVideos(bin, ['/nope/a.mp4', '/nope/b.mp4'], path.join(dir, 'x.mp4'))
  assert.equal(r.ok, false)
  assert.ok(r.error.includes('没有可合并'))
})

fs.rmSync(dir, { recursive: true, force: true })
console.log(`\n${n} passed${process.exitCode ? ', some FAILED' : ', 0 failed'}`)
