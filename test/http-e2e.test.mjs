/**
 * HTTP E2E — boots the REAL server from a throwaway copy (isolated data dir,
 * ephemeral port) and exercises the upload / media / merge / SRT / ZIP /
 * story APIs end-to-end over HTTP. This is the permanent version of the
 * manual smoke pass: server.js itself has no unit tests (no test imports it),
 * so this file is the only automated guard on the HTTP layer.
 *
 * Requires ffmpeg on the configured path (real merges, like merge.test.mjs).
 * Per the runner contract (test/run.mjs), a host without ffmpeg skips this
 * suite cleanly instead of failing it.
 */
import assert from 'node:assert/strict'
import { spawn, spawnSync } from 'node:child_process'
import fs from 'node:fs'
import net from 'node:net'
import os from 'node:os'
import path from 'node:path'
import { findFfmpeg, ffmpegAvailable } from '../lib/merge.js'
import { fileURLToPath } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const cfg = JSON.parse(fs.readFileSync(new URL('../config.json', import.meta.url), 'utf8'))
const bin = findFfmpeg(cfg.ffmpegPath)
if (!(await ffmpegAvailable(bin))) {
  console.log('\n(skip: 未找到可用的 ffmpeg，跳过 HTTP E2E 的真实媒体用例)')
  process.exit(0)
}

let n = 0
async function test(name, fn) {
  try { await fn(); console.log(`ok   ${name}`); n++ }
  catch (e) { console.error(`FAIL ${name}\n     ${e.stack}`); process.exitCode = 1 }
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

function freePort() {
  return new Promise((resolve) => {
    const srv = net.createServer()
    srv.listen(0, '127.0.0.1', () => {
      const p = srv.address().port
      srv.close(() => resolve(p))
    })
  })
}

function killTree(child) {
  if (process.platform === 'win32') {
    spawnSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore' })
  } else {
    child.kill('SIGKILL')
  }
}

const makeVideo = (out, secs = 4, color = 'blue') => {
  const r = spawnSync(bin, [
    '-y', '-f', 'lavfi', '-i', `color=c=${color}:s=320x180:d=${secs}:r=25`,
    '-f', 'lavfi', '-i', `sine=frequency=440:duration=${secs}`,
    '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p',
    '-c:a', 'aac', '-shortest', out,
  ], { encoding: 'utf8' })
  if (r.status !== 0) throw new Error('ffmpeg 生成镜头失败: ' + (r.stderr || '').slice(-300))
  return out
}
const makeAudio = (out, secs = 9) => {
  const r = spawnSync(bin, ['-y', '-f', 'lavfi', '-i', `sine=frequency=330:duration=${secs}`, '-c:a', 'aac', out], { encoding: 'utf8' })
  if (r.status !== 0) throw new Error('ffmpeg 生成音频失败: ' + (r.stderr || '').slice(-300))
  return out
}

/* ---------------- boot isolated server ---------------- */
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'agnes-e2e-'))
const port = await freePort()
const base = `http://127.0.0.1:${port}`
for (const item of ['server.js', 'package.json', 'config.json', 'lib', 'public']) {
  fs.cpSync(path.join(ROOT, item), path.join(tmp, item), { recursive: true })
}
// Isolated config: unique port, no keys (job creation isn't exercised here).
const tmpCfg = JSON.parse(fs.readFileSync(path.join(tmp, 'config.json'), 'utf8'))
tmpCfg.port = port
tmpCfg.ffmpegPath = cfg.ffmpegPath
for (const r of Object.values(tmpCfg.regions)) r.apiKey = ''
fs.writeFileSync(path.join(tmp, 'config.json'), JSON.stringify(tmpCfg, null, 2), 'utf8')
fs.mkdirSync(path.join(tmp, 'data/videos'), { recursive: true })
fs.mkdirSync(path.join(tmp, 'data/media'), { recursive: true })
// Fixture story with dialogue-bearing shots.
const shots = [
  { n: 1, prompt: '开场 <d>[Chinese] 你好呀</d>', seconds: '4', transition: 'hard_cut', jobId: 'job_e1', status: 'completed', videoUrl: null, localVideo: '/videos/e2e_shot1.mp4', error: null },
  { n: 2, prompt: '收尾 <d>[Chinese] 再见啦</d>', seconds: '4', transition: 'hard_cut', jobId: 'job_e2', status: 'completed', videoUrl: null, localVideo: '/videos/e2e_shot2.mp4', error: null },
]
const story = {
  id: 'story_e2e', title: 'E2E故事', story: '测试故事', region: 'cn', aspectRatio: '16:9',
  style: '', shots, status: 'completed', isMusic: true, createdAt: 1, updatedAt: 1,
}
fs.writeFileSync(path.join(tmp, 'data/stories.json'), JSON.stringify([story]), 'utf8')
fs.writeFileSync(path.join(tmp, 'data/jobs.json'), '[]', 'utf8')
fs.writeFileSync(path.join(tmp, 'data/keys.json'), JSON.stringify({ cn: [], intl: [] }), 'utf8')
makeVideo(path.join(tmp, 'data/videos/e2e_shot1.mp4'), 4, 'blue')
makeVideo(path.join(tmp, 'data/videos/e2e_shot2.mp4'), 4, 'green')

const child = spawn(process.execPath, ['server.js'], { cwd: tmp, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true })
const serverLog = []
child.stdout.on('data', (d) => serverLog.push(d.toString()))
child.stderr.on('data', (d) => serverLog.push(d.toString()))

// Wait for the server to accept requests (up to ~15s).
let up = false
for (let i = 0; i < 60 && !up; i++) {
  try {
    const res = await fetch(`${base}/api/config`)
    up = res.ok
  } catch { await sleep(250) }
}

try {
  if (!up) throw new Error('服务器未能在 15s 内启动: ' + serverLog.join('').slice(-500))

  await test('GET /api/config 端口/ffmpeg/站点状态正确', async () => {
    // ffmpegOk is set by an async -version probe after listen(); poll briefly
    // so a fast first request doesn't race the probe under parallel test load.
    let c
    for (let i = 0; i < 40; i++) {
      c = await (await fetch(`${base}/api/config`)).json()
      if (c.workflow.ffmpeg) break
      await sleep(250)
    }
    assert.equal(c.workflow.ffmpeg, true)
    assert.equal(c.regions.cn.configured, false, '无 Key 时 configured 必须为 false')
  })

  await test('畸形 JSON / 超大 body 返回 4xx 而非 500', async () => {
    const bad = await fetch(`${base}/api/prompt/lint`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{not json' })
    assert.equal(bad.status, 400, 'malformed JSON should be 400')
    const big = await fetch(`${base}/api/prompt/lint`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ prompt: 'x'.repeat(3 * 1024 * 1024) }) })
    assert.equal(big.status, 413, 'oversized body should be 413')
    // Server must remain alive after rejecting bodies.
    assert.ok((await fetch(`${base}/api/config`)).ok)
  })

  await test('图片上传:坏后缀 400,好文件落盘可访问,Range 生效', async () => {
    const bad = await fetch(`${base}/api/upload/image?name=evil.exe`, { method: 'POST', body: Buffer.from('MZ') })
    assert.equal(bad.status, 400)
    const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
    const up = await (await fetch(`${base}/api/upload/image?name=pic.png`, { method: 'POST', body: png })).json()
    assert.match(up.url, /^\/media\/.+\.png$/)
    const served = await fetch(`${base}${up.url}`)
    assert.equal(served.status, 200)
    assert.match(served.headers.get('content-type') ?? '', /image\/png/)
    assert.equal(Buffer.from(await served.arrayBuffer()).length, png.length)
    const range = await fetch(`${base}${up.url}`, { headers: { Range: 'bytes=0-3' } })
    assert.equal(range.status, 206)
    assert.equal((await range.arrayBuffer()).byteLength, 4)
  })

  await test('音频上传返回实测 duration', async () => {
    const a = makeAudio(path.join(tmp, 'bgm.m4a'), 9)
    const r = await (await fetch(`${base}/api/upload/audio?name=bgm.m4a`, { method: 'POST', body: fs.readFileSync(a) })).json()
    assert.match(r.url, /^\/media\/.+\.m4a$/)
    assert.ok(r.duration > 7.5 && r.duration < 10.5, `duration=${r.duration}`)
  })

  await test('故事列表与详情', async () => {
    const list = await (await fetch(`${base}/api/stories`)).json()
    assert.equal(list.length, 1)
    assert.equal(list[0].doneCount, 2)
    assert.equal(list[0].hasMerged, false)
    const s = await (await fetch(`${base}/api/stories/story_e2e`)).json()
    assert.equal(s.shots.length, 2)
  })

  let audioUrl = ''
  await test('PATCH 持久化伴奏与时长', async () => {
    audioUrl = (await (await fetch(`${base}/api/upload/audio?name=bgm2.m4a`, { method: 'POST', body: fs.readFileSync(path.join(tmp, 'bgm.m4a')) })).json()).url
    const patched = await (await fetch(`${base}/api/stories/story_e2e`, {
      method: 'PATCH', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ audio: audioUrl, audioTitle: 'bgm2.m4a', audioDuration: 8.98 }),
    })).json()
    assert.equal(patched.audio, audioUrl)
    assert.equal(patched.audioDuration, 8.98)
  })

  await test('合并:混音 + 烧录字幕 + 实测每镜时长', async () => {
    const r = await (await fetch(`${base}/api/stories/story_e2e/merge`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ audioMode: 'mix', audioVolume: 0.5, burnSubtitles: true, subtitleFontSize: 20 }),
    })).json()
    assert.equal(r.ok, true, r.error)
    assert.match(r.note, /配乐已混入/)
    assert.match(r.note, /已烧录 2 条字幕/)
    assert.equal(r.shotDurations.length, 2)
    for (const d of r.shotDurations) assert.ok(d > 3.5 && d < 4.5, `shotDuration=${d}`)
  })

  await test('成片可 Range 播放,SRT 可下载且用实测时长', async () => {
    const head = await fetch(`${base}/videos/story_e2e.mp4`, { headers: { Range: 'bytes=0-99' } })
    assert.equal(head.status, 206)
    const srt = await (await fetch(`${base}/api/stories/story_e2e/srt`)).text()
    assert.match(srt, /你好呀/)
    assert.match(srt, /再见啦/)
    // The final cue must end on the *measured* clip lengths, not the requested
    // 4s per shot. Cues are cumulative over both shots, so the end equals the
    // sum of the probed durations. Comparing against the API's own shotDurations
    // (rather than a literal, or than "not a whole second") keeps this portable:
    // ffmpeg 6 probes 3.99 and ffmpeg 8 probes exactly 4.000, so an exact value
    // or a non-integer check would be encoder-dependent and could not tell a
    // measured 4.000 apart from a requested 4.
    const merged = await (await fetch(`${base}/api/stories/story_e2e`)).json()
    const measured = (merged.shotDurations ?? []).filter((d) => d > 0)
    assert.equal(measured.length, 2, '两个镜头都应有实测时长')
    const expectedEnd = measured.reduce((a, b) => a + b, 0)
    const stamps = [...srt.matchAll(/(\d{2}):(\d{2}):(\d{2}),(\d{3})/g)]
    assert.ok(stamps.length > 0, 'SRT 必须含时间轴')
    const last = stamps[stamps.length - 1]
    const lastSecs = +last[1] * 3600 + +last[2] * 60 + +last[3] + +last[4] / 1000
    assert.ok(
      Math.abs(lastSecs - expectedEnd) <= 0.002,
      `SRT 末尾 ${lastSecs}s 应等于实测总长 ${expectedEnd}s`,
    )
  })

  await test('ZIP 包含镜头+成片+SRT+伴奏+分镜脚本', async () => {
    const z = await (await fetch(`${base}/api/stories/story_e2e/zip`)).arrayBuffer()
    const buf = Buffer.from(z)
    for (const name of ['shot-01.mp4', 'shot-02.mp4', 'merged.mp4', 'subtitle.srt', 'bgm.m4a', 'storyboard.txt']) {
      assert.ok(buf.includes(Buffer.from(name)), `ZIP 缺少 ${name}`)
    }
  })

  await test('重合并 replace 模式:替换原声备注正确', async () => {
    const r = await (await fetch(`${base}/api/stories/story_e2e/merge`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ audioMode: 'replace' }),
    })).json()
    assert.equal(r.ok, true, r.error)
    assert.match(r.note, /已替换为伴奏/)
    assert.ok(!/已烧录/.test(r.note), '未勾选字幕时不应烧录')
  })

  await test('仪表盘 timeline 分时桶形状正确', async () => {
    const s = await (await fetch(`${base}/api/dashboard/stats`)).json()
    assert.ok(Array.isArray(s.timeline) && s.timeline.length === 24, `timeline.length=${s.timeline?.length}`)
    for (const b of s.timeline) {
      assert.ok(typeof b.hour === 'string' && /^\d{2}:00$/.test(b.hour))
      assert.ok(b.total >= 0 && b.success >= 0 && b.failed >= 0)
    }
  })

  await test('数据隔离:dashboard 文件落在副本 data 目录', async () => {
    assert.ok(fs.existsSync(path.join(tmp, 'data/metrics.json')), 'metrics 必须写入副本 data 目录')
    assert.ok(fs.existsSync(path.join(tmp, 'data/templates.json')), 'templates 必须写入副本 data 目录')
  })

  await test('DELETE 故事后列表为空、成片文件删除', async () => {
    const del = await fetch(`${base}/api/stories/story_e2e`, { method: 'DELETE' })
    assert.equal(del.status, 200)
    const list = await (await fetch(`${base}/api/stories`)).json()
    assert.equal(list.length, 0)
    const gone = await fetch(`${base}/api/stories/story_e2e`)
    assert.equal(gone.status, 404)
    assert.equal(fs.existsSync(path.join(tmp, 'data/videos/story_e2e.mp4')), false, '成片文件应一并删除')
  })
} finally {
  killTree(child)
  await sleep(500)
  try { fs.rmSync(tmp, { recursive: true, force: true }) } catch {}
}

console.log(`\n${n} passed${process.exitCode ? ', some FAILED' : ', 0 failed'}`)
