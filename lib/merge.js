/**
 * Video merger — concatenates a story's shot videos into one file with ffmpeg.
 *
 * Strategy: normalize every input first (same codec/resolution/fps), then
 * concat. Straight `-c copy` concat fails when sources differ in resolution or
 * parameters, which is likely here since each shot is generated independently.
 *
 * ffmpeg is located via (in order): config.ffmpegPath, FFMPEG_PATH env,
 * `ffmpeg` on PATH, then a few known Windows install locations.
 */
import fs from 'node:fs'
import path from 'node:path'
import { spawn } from 'node:child_process'

export function findFfmpeg(explicit) {
  const candidates = [
    explicit,
    process.env.FFMPEG_PATH,
    process.env.FFMPEG_HOME ? path.join(process.env.FFMPEG_HOME, 'ffmpeg.exe') : null,
    'ffmpeg',
    'C:\\ffmpeg\\bin\\ffmpeg.exe',
    path.join(process.env.LOCALAPPDATA ?? '', 'Microsoft', 'WinGet', 'Links', 'ffmpeg.exe'),
  ].filter(Boolean)
  for (const c of candidates) {
    if (c === 'ffmpeg') {
      // Assume PATH resolution; verified lazily by run().
      return c
    }
    if (fs.existsSync(c)) return c
  }
  return null
}

function run(bin, args, { timeoutMs = 300000 } = {}) {
  return new Promise((resolve) => {
    let stdout = ''
    let stderr = ''
    let child
    try {
      child = spawn(bin, args, { windowsHide: true })
    } catch (e) {
      return resolve({ ok: false, code: -1, stdout, stderr: e.message })
    }
    const timer = setTimeout(() => { try { child.kill('SIGKILL') } catch {} }, timeoutMs)
    child.stdout?.on('data', (d) => { stdout += d.toString() })
    child.stderr?.on('data', (d) => { stderr += d.toString() })
    child.on('error', (e) => {
      clearTimeout(timer)
      resolve({ ok: false, code: -1, stdout, stderr: e.message })
    })
    child.on('close', (code) => {
      clearTimeout(timer)
      resolve({ ok: code === 0, code, stdout, stderr })
    })
  })
}

/** Probe availability by running -version. */
export async function ffmpegAvailable(bin) {
  if (!bin) return false
  const r = await run(bin, ['-version'], { timeoutMs: 10000 })
  return r.ok && /ffmpeg version/i.test(r.stdout + r.stderr)
}

/**
 * Total duration (seconds) by decoding to null and reading the LAST time=
 * marker. Returns null when it cannot be determined. Slow (full decode) but
 * needs no ffprobe, which this project deliberately does not require.
 */
export async function probeDuration(bin, file, { timeoutMs = 120000 } = {}) {
  const r = await run(bin, ['-i', file, '-map', '0', '-f', 'null', '-'], { timeoutMs })
  const times = [...(r.stderr || '').matchAll(/time=(\d+):(\d+):(\d+\.\d+)/g)]
  if (!times.length) return null
  const last = times[times.length - 1]
  return (+last[1]) * 3600 + (+last[2]) * 60 + (+last[3])
}

/**
 * Does the file contain an audio stream? Parses the header dump from a bare
 * `-i` run (which exits non-zero by design; only stderr matters).
 */
export async function probeHasAudio(bin, file, { timeoutMs = 30000 } = {}) {
  const r = await run(bin, ['-i', file], { timeoutMs })
  return /stream\s*#\d+:\d+.*\baudio\b/i.test(r.stderr || '')
}

/** Escape a path for use inside an ffmpeg filter argument. */
function filterPath(p) {
  return String(p).replace(/\\/g, '/').replace(/:/g, '\\:').replace(/'/g, "\\\\'")
}

const DEFAULT_SUB_STYLE = 'FontName=Microsoft YaHei,FontSize=16,PrimaryColour=&H00FFFFFF,OutlineColour=&H00000000,BorderStyle=1,Outline=1,Shadow=0,MarginV=24'

/** Default burn-in style with the caller's font size (clamped 10–48). */
function subStyleFor(fontSize) {
  const size = Math.max(10, Math.min(48, Number(fontSize) || 16))
  return DEFAULT_SUB_STYLE.replace(/FontSize=\d+/, `FontSize=${size}`)
}

/**
 * One ffmpeg pass over a merged video: optional music track (mix over the
 * shots' own audio, or replace it entirely), optional ending fade-out, and
 * optional subtitle burn-in. Runs on a temp copy — never in place.
 *
 * Video is stream-copied unless subtitles force a re-encode.
 * @returns { ok, error } — merge.js convention.
 */
export async function postProcess(bin, videoPath, outputPath, opts = {}) {
  if (!bin) return { ok: false, error: '未找到 ffmpeg（可在 config.json 设置 ffmpegPath）' }
  const {
    audioPath = null,
    audioMode = 'mix',          // 'mix' | 'replace'
    audioVolume = 1,
    fadeOutSec = 0,
    durationSec = 0,
    subtitlePath = null,
    subtitleFontSize = 16,
    subtitleStyle = subStyleFor(subtitleFontSize),
  } = opts

  const args = ['-y', '-i', videoPath]
  if (audioPath) args.push('-i', audioPath)

  const subFilters = subtitlePath
    ? [`subtitles='${filterPath(subtitlePath)}'` + (subtitleStyle ? `:force_style='${subtitleStyle}'` : '')]
    : []

  // Music chain. amix/afade assume the video's own audio; when it has none we
  // pad the music to video length instead (apad) so -shortest caps at video.
  let audioChain = null
  let useShortest = false
  if (audioPath) {
    const vol = Math.max(0, Math.min(2, Number(audioVolume) || 1))
    const fade = fadeOutSec > 0 && durationSec > fadeOutSec + 0.5
      ? `,afade=t=out:st=${Math.max(0, durationSec - fadeOutSec).toFixed(2)}:d=${fadeOutSec}`
      : ''
    const hasOwnAudio = await probeHasAudio(bin, videoPath)
    if (audioMode === 'mix' && hasOwnAudio) {
      audioChain = `[1:a]volume=${vol}[m];[0:a][m]amix=inputs=2:duration=first:dropout_transition=2${fade}[aout]`
    } else {
      // Silent video (or replace mode): music becomes the sole audio track.
      // A bare `apad` is infinite. When combined with -shortest AND a subtitles
      // filter_complex, some ffmpeg builds never see a "shortest" stream end and
      // transcode for hours (observed: time=15:xx:xx, killed at the 5min cap).
      // Bound the padded audio to the video duration explicitly so the mux
      // always terminates, independent of -shortest / filter-graph quirks.
      // When the caller's durationSec is missing/unreliable, probe the actual
      // video — a bare `apad` is INFINITE and hung some ffmpeg builds for hours
      // when combined with -shortest + subtitles (observed regression).
      let dur = Number(durationSec) > 0.3 ? Number(durationSec) : 0
      if (!dur) dur = await probeDuration(bin, videoPath) ?? 0
      if (dur > 0.3) {
        const d = dur.toFixed(2)
        audioChain = `[1:a]volume=${vol},atrim=duration=${d},apad,atrim=duration=${d}${fade}[aout]`
        // Explicit -t cap is what actually stops the encode; -shortest alone
        // is unreliable for infinite filtergraph sources.
        args.push('-t', String(Math.ceil(dur * 100) / 100))
        useShortest = false
      } else {
        // Last resort (undecodable video): keep -shortest but cap total time
        // so a pathological filtergraph can never run unbounded.
        audioChain = `[1:a]volume=${vol},apad${fade}[aout]`
        useShortest = true
        args.push('-t', '300') // hard ceiling; the runner's own timeout is 5min
      }
    }
    // When durationSec is reliable and we're in the "own audio" mix branch
    // (no apad), still cap to the measured video duration for safety.
    if (audioMode === 'mix' && hasOwnAudio && durationSec > 0.5) {
      args.push('-t', String(Math.ceil(durationSec * 100) / 100))
    }
  }

  if (audioChain) {
    const chains = subFilters.length ? [`[0:v]${subFilters.join(',')}[vout]`, audioChain] : [audioChain]
    args.push('-filter_complex', chains.join(';'))
    if (subFilters.length) args.push('-map', '[vout]', '-map', '[aout]')
    else args.push('-map', '0:v', '-map', '[aout]')
  } else if (subFilters.length) {
    args.push('-vf', subFilters.join(','))
  }

  if (subFilters.length) args.push('-c:v', 'libx264', '-preset', 'veryfast', '-crf', '20')
  else args.push('-c:v', 'copy')
  args.push('-c:a', 'aac', '-b:a', '192k', '-ar', '44100', '-ac', '2', '-movflags', '+faststart')
  if (useShortest) args.push('-shortest')
  args.push(outputPath)

  const r = await run(bin, args)
  return { ok: r.ok, error: r.ok ? null : (r.stderr || '').split('\n').slice(-8).join('\n') }
}

/**
 * Normalize one input to a consistent intermediate (same size/fps/codec/audio).
 * Returns { ok, path, error }.
 */
async function normalize(bin, input, output, { width, height, fps = 30 }) {
  const vf = `scale=${width}:${height}:force_original_aspect_ratio=decrease,pad=${width}:${height}:(ow-iw)/2:(oh-ih)/2:color=black,fps=${fps},format=yuv420p`
  const args = [
    '-y', '-i', input,
    '-vf', vf,
    '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '20',
    '-c:a', 'aac', '-ar', '44100', '-ac', '2',
    '-movflags', '+faststart',
    output,
  ]
  const r = await run(bin, args)
  return { ok: r.ok, path: output, error: r.ok ? null : (r.stderr || '').split('\n').slice(-6).join('\n') }
}

/**
 * Merge shot videos (ordered) into one MP4.
 * @returns { ok, path, error, note }
 */
export async function mergeVideos(bin, inputs, outputPath, { width = 1280, height = 720, fps = 30 } = {}) {
  if (!bin) return { ok: false, error: '未找到 ffmpeg（可在 config.json 设置 ffmpegPath）' }
  const usable = inputs.filter((p) => p && fs.existsSync(p))
  if (!usable.length) return { ok: false, error: '没有可合并的视频文件' }
  if (usable.length === 1) {
    // Nothing to merge; copy through so downstream logic stays uniform.
    try {
      fs.copyFileSync(usable[0], outputPath)
      return { ok: true, path: outputPath, note: '只有一个镜头，已直接复制' }
    } catch (e) { return { ok: false, error: e.message } }
  }

  const tmpDir = path.join(path.dirname(outputPath), `.merge-${Date.now()}`)
  fs.mkdirSync(tmpDir, { recursive: true })
  try {
    // 1. Normalize each input so concat demuxer can stream-copy.
    const normalized = []
    for (let i = 0; i < usable.length; i++) {
      const out = path.join(tmpDir, `n${String(i).padStart(2, '0')}.mp4`)
      const r = await normalize(bin, usable[i], out, { width, height, fps })
      if (!r.ok) return { ok: false, error: `镜头 ${i + 1} 转码失败: ${r.error}` }
      normalized.push(out)
    }
    // 2. Concat list + merge.
    const listFile = path.join(tmpDir, 'list.txt')
    fs.writeFileSync(listFile, normalized.map((p) => `file '${p.replace(/\\/g, '/')}'`).join('\n'), 'utf8')
    const r = await run(bin, ['-y', '-f', 'concat', '-safe', '0', '-i', listFile, '-c', 'copy', '-movflags', '+faststart', outputPath])
    if (!r.ok) return { ok: false, error: (r.stderr || '').split('\n').slice(-8).join('\n') }
    return { ok: true, path: outputPath, note: `已合并 ${usable.length} 个镜头` }
  } finally {
    try { fs.rmSync(tmpDir, { recursive: true, force: true }) } catch {}
  }
}
