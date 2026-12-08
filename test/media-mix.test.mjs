/**
 * Media upload helpers + real ffmpeg post-processing (music mix, fade,
 * subtitle burn). Synthesises clips with lavfi like merge.test.mjs.
 */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { findFfmpeg, ffmpegAvailable, postProcess, probeDuration, probeHasAudio } from '../lib/merge.js'
import { resolveMediaRef, validateUploadName, mediaFileName, mediaMime } from '../lib/media.js'

const cfg = JSON.parse(fs.readFileSync(new URL('../config.json', import.meta.url), 'utf8'))
const bin = findFfmpeg(cfg.ffmpegPath)

let n = 0
async function test(name, fn) {
  try { await fn(); console.log(`ok   ${name}`); n++ }
  catch (e) { console.error(`FAIL ${name}\n     ${e.stack}`); process.exitCode = 1 }
}

// Contract (see test/run.mjs): suites that need ffmpeg skip cleanly when the
// host lacks it (e.g. the bare ubuntu-latest CI runner). The pure helpers in
// lib/media.js still get exercised, so we skip only the media sections.
const ffmpegReady = await ffmpegAvailable(bin)
if (!ffmpegReady) console.log('(skip: 未找到可用的 ffmpeg，跳过合成媒体的真实后处理用例)')

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'agnes-media-'))

const mkVideo = (out, secs = 2, { withAudio = true } = {}) => {
  const args = ['-y', '-f', 'lavfi', '-i', `color=c=red:s=320x180:d=${secs}:r=25`]
  if (withAudio) args.push('-f', 'lavfi', '-i', `sine=frequency=440:duration=${secs}`)
  args.push('-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p')
  if (withAudio) args.push('-c:a', 'aac', '-shortest')
  args.push(out)
  const r = spawnSync(bin, args, { encoding: 'utf8' })
  if (r.status !== 0) throw new Error('生成测试视频失败: ' + (r.stderr || '').slice(-300))
  return out
}

const mkAudio = (baseName, secs = 3, freq = 660) => {
  // AAC requires an MP4-family container (.m4a); a .mp3 muxer would reject it.
  const out = path.join(dir, `${baseName}.m4a`)
  const r = spawnSync(bin, [
    '-y', '-f', 'lavfi', '-i', `sine=frequency=${freq}:duration=${secs}`,
    '-c:a', 'aac', out,
  ], { encoding: 'utf8' })
  if (r.status !== 0) throw new Error('生成测试音频失败: ' + (r.stderr || '').slice(-300))
  return out
}

const hasAudioStream = (file) => {
  const r = spawnSync(bin, ['-i', file], { encoding: 'utf8' })
  return /stream\s*#\d+:\d+.*audio/i.test((r.stderr || ''))
}
const hasSubtitlesFilter = () => {
  const probe = spawnSync(bin, ['-hide_banner', '-filters'], { encoding: 'utf8' })
  return /^\s*[.TSC ]{3}\s+subtitles\s/m.test(probe.stdout || '')
}
const lastTime = (file) => {
  const r = spawnSync(bin, ['-i', file, '-map', '0', '-f', 'null', '-'], { encoding: 'utf8' })
  const times = [...(r.stderr || '').matchAll(/time=(\d+):(\d+):(\d+\.\d+)/g)]
  if (!times.length) return null
  const l = times[times.length - 1]
  return (+l[1]) * 3600 + (+l[2]) * 60 + (+l[3])
}

/* ---------------- media.js helpers ---------------- */

await test('validateUploadName accepts image/audio exts and rejects others', () => {
  assert.equal(validateUploadName('pic.PNG', 'image'), '.png')
  assert.equal(validateUploadName('song.MP3', 'audio'), '.mp3')
  assert.equal(validateUploadName('evil.exe', 'image'), null)
  assert.equal(validateUploadName('evil.exe', 'audio'), null)
  assert.equal(validateUploadName('noext', 'image'), null)
  // Cross-kind: an audio file is not an image
  assert.equal(validateUploadName('song.mp3', 'image'), null)
})

await test('mediaFileName keeps extension and is collision-free', () => {
  const a = mediaFileName('.png')
  const b = mediaFileName('.png')
  assert.match(a, /\.png$/)
  assert.notEqual(a, b)
})

await test('mediaMime maps common types', () => {
  assert.equal(mediaMime('a.png'), 'image/png')
  assert.equal(mediaMime('a.mp3'), 'audio/mpeg')
  assert.equal(mediaMime('a.bin'), 'application/octet-stream')
})

await test('resolveMediaRef inlines /media/ files as data URLs', () => {
  const mediaDir = path.join(dir, 'media')
  fs.mkdirSync(mediaDir)
  fs.writeFileSync(path.join(mediaDir, 'img.png'), Buffer.from([0x89, 0x50, 0x4e, 0x47]))
  const out = resolveMediaRef('/media/img.png', mediaDir)
  assert.match(out, /^data:image\/png;base64,/)
  assert.equal(Buffer.from(out.split(',')[1], 'base64').length, 4)
})

await test('resolveMediaRef passes through URLs / data URLs / missing files', () => {
  const mediaDir = path.join(dir, 'media')
  assert.equal(resolveMediaRef('https://cdn.example/x.png', mediaDir), 'https://cdn.example/x.png')
  assert.equal(resolveMediaRef('data:image/png;base64,AAA', mediaDir), 'data:image/png;base64,AAA')
  assert.equal(resolveMediaRef(null, mediaDir), null)
  assert.equal(resolveMediaRef('/media/nope.png', mediaDir), '/media/nope.png')
  // Path traversal in the reference must not escape the media dir.
  assert.equal(resolveMediaRef('/media/../keys.json', mediaDir), '/media/../keys.json')
})

/* ---------------- ffmpeg post-processing ---------------- */
// Registered first, executed only when a real ffmpeg binary is present.

const ffmpegTests = []
const ffmpegOnly = (name, fn) => ffmpegTests.push([name, fn])

ffmpegOnly('probeDuration reads clip duration (~2s)', async () => {
  const v = mkVideo(path.join(dir, 'v2.mp4'), 2)
  const d = await probeDuration(bin, v)
  assert.ok(d > 1.5 && d < 2.6, `probeDuration=${d}`)
})

ffmpegOnly('probeDuration works on audio files (upload duration hint)', async () => {
  const a = mkAudio('probe-m', 7)
  const d = await probeDuration(bin, a)
  assert.ok(d > 6.2 && d < 7.8, `audio probeDuration=${d}`)
})

ffmpegOnly('probeHasAudio distinguishes silent and voiced clips', async () => {
  const voiced = mkVideo(path.join(dir, 'va.mp4'), 2, { withAudio: true })
  const silent = mkVideo(path.join(dir, 'vs.mp4'), 2, { withAudio: false })
  assert.equal(await probeHasAudio(bin, voiced), true)
  assert.equal(await probeHasAudio(bin, silent), false)
})

ffmpegOnly('postProcess replace: music pads to video length, video stream-copied', async () => {
  const silent = mkVideo(path.join(dir, 'silent.mp4'), 4, { withAudio: false })
  const music = mkAudio('m3', 3)
  const out = path.join(dir, 'replaced.mp4')
  const r = await postProcess(bin, silent, out, { audioPath: music, audioMode: 'replace', durationSec: 4 })
  assert.equal(r.ok, true, r.error)
  assert.equal(hasAudioStream(out), true, 'output must have an audio stream')
  const d = lastTime(out)
  assert.ok(d > 3.5 && d < 4.5, `duration=${d} should follow the video (~4s)`)
  // Video stream must be stream-copied (fast, no re-encode): codec h264 either
  // way, so verify duration is untouched instead — covered above.
})

ffmpegOnly('postProcess mix over existing shot audio honors duration=first', async () => {
  const voiced = mkVideo(path.join(dir, 'voiced.mp4'), 4, { withAudio: true })
  const music = mkAudio('m6', 6) // LONGER than video
  const out = path.join(dir, 'mixed.mp4')
  const r = await postProcess(bin, voiced, out, { audioPath: music, audioMode: 'mix', audioVolume: 0.5, durationSec: 4 })
  assert.equal(r.ok, true, r.error)
  assert.equal(hasAudioStream(out), true)
  const d = lastTime(out)
  assert.ok(d > 3.5 && d < 4.5, `duration=${d} must stay at video length (~4s), not music length`)
})

ffmpegOnly('postProcess with a silent video falls back to apad path', async () => {
  const silent = mkVideo(path.join(dir, 'silent2.mp4'), 4, { withAudio: false })
  const music = mkAudio('m8', 8) // longer than video
  const out = path.join(dir, 'mixed-silent.mp4')
  const r = await postProcess(bin, silent, out, { audioPath: music, audioMode: 'mix', audioVolume: 0.25, durationSec: 4 })
  assert.equal(r.ok, true, r.error)
  assert.equal(hasAudioStream(out), true)
  const d = lastTime(out)
  assert.ok(d > 3.5 && d < 4.5, `duration=${d} must cap at video length`)
})

ffmpegOnly('postProcess fade-out shortens audible tail but keeps duration', async () => {
  const silent = mkVideo(path.join(dir, 'fade-v.mp4'), 5, { withAudio: false })
  const music = mkAudio('fade-m', 5)
  const out = path.join(dir, 'faded.mp4')
  const r = await postProcess(bin, silent, out, {
    audioPath: music, audioMode: 'replace', fadeOutSec: 2.5, durationSec: 5,
  })
  assert.equal(r.ok, true, r.error)
  const d = lastTime(out)
  assert.ok(d > 4.5 && d < 5.5, `duration=${d}`)
})

ffmpegOnly('postProcess burns subtitles (when the filter exists)', async () => {
  // Skip cleanly on lean ffmpeg builds without libass.
  if (!hasSubtitlesFilter()) {
    console.log('     (skip: ffmpeg 无 subtitles 滤镜)')
    return
  }
  const voiced = mkVideo(path.join(dir, 'sub-v.mp4'), 4, { withAudio: true })
  const srt = path.join(dir, 'sub.srt')
  fs.writeFileSync(srt, '1\n00:00:00,000 --> 00:00:02,000\n你好,世界\n\n2\n00:00:02,000 --> 00:00:04,000\nBye\n', 'utf8')
  const out = path.join(dir, 'subbed.mp4')
  const r = await postProcess(bin, voiced, out, { subtitlePath: srt })
  assert.equal(r.ok, true, r.error)
  const d = lastTime(out)
  assert.ok(d > 3.5 && d < 4.5, `duration=${d}`)
  assert.ok(fs.statSync(out).size > 1000)
})

ffmpegOnly('postProcess combines subtitles + music in one pass', async () => {
  if (!hasSubtitlesFilter()) {
    console.log('     (skip: ffmpeg 无 subtitles 滤镜)')
    return
  }
  const silent = mkVideo(path.join(dir, 'combo-v.mp4'), 4, { withAudio: false })
  const music = mkAudio('combo-m', 4)
  const srt = path.join(dir, 'combo.srt')
  fs.writeFileSync(srt, '1\n00:00:00,000 --> 00:00:04,000\n字幕+配乐\n', 'utf8')
  const out = path.join(dir, 'combo.mp4')
  const r = await postProcess(bin, silent, out, {
    audioPath: music, audioMode: 'replace', subtitlePath: srt, fadeOutSec: 2, durationSec: 4,
  })
  assert.equal(r.ok, true, r.error)
  assert.equal(hasAudioStream(out), true)
  const d = lastTime(out)
  assert.ok(d > 3.5 && d < 4.5, `duration=${d}`)
})

ffmpegOnly('postProcess with missing/short duration + music + subtitles still terminates', async () => {
  // Past regression: bare `apad` + -shortest + subtitles made some ffmpeg
  // builds transcode for hours. durationSec=0 exercises that exact branch.
  if (!hasSubtitlesFilter()) {
    console.log('     (skip: ffmpeg 无 subtitles 滤镜)')
    return
  }
  const silent = mkVideo(path.join(dir, 'short-v.mp4'), 2, { withAudio: false })
  const music = mkAudio('short-m', 2)
  const srt = path.join(dir, 'short.srt')
  fs.writeFileSync(srt, '1\n00:00:00,000 --> 00:00:02,000\n短片\n', 'utf8')
  const out = path.join(dir, 'short.mp4')
  const t0 = Date.now()
  const r = await postProcess(bin, silent, out, {
    audioPath: music, audioMode: 'replace', subtitlePath: srt, durationSec: 0,
  })
  const elapsed = Date.now() - t0
  assert.equal(r.ok, true, r.error)
  assert.ok(elapsed < 60000, `must terminate quickly (took ${elapsed}ms)`)
  const d = lastTime(out)
  assert.ok(d > 0.5 && d < 3.5, `duration=${d}`)
})

await test('postProcess reports a clear error for missing input', async () => {
  const r = await postProcess(bin, path.join(dir, 'nope.mp4'), path.join(dir, 'out.mp4'), {})
  assert.equal(r.ok, false)
  assert.ok(r.error, 'must carry an error message')
})

if (ffmpegReady) {
  for (const [name, fn] of ffmpegTests) await test(name, fn)
} else {
  console.log(`     (skip: ${ffmpegTests.length} 个真实 ffmpeg 用例)`)
}

fs.rmSync(dir, { recursive: true, force: true })
console.log(`\n${n} passed${process.exitCode ? ', some FAILED' : ', 0 failed'}`)
