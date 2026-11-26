/**
 * Minimal ZIP writer (store-only, no compression) — zero dependencies.
 *
 * MP4 is already compressed, so storing is the right tradeoff: no deflate
 * implementation needed, and the archive is still a valid ZIP every OS opens.
 * Includes CRC-32, UTF-8 filename flag, and a proper central directory.
 */
import fs from 'node:fs'
import path from 'node:path'
import { storyToSrt } from './subtitles.js'

const CRC_TABLE = (() => {
  const t = new Int32Array(256)
  for (let n = 0; n < 256; n++) {
    let c = n
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    t[n] = c
  }
  return t
})()

export function crc32(buf) {
  let c = -1
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8)
  return (c ^ -1) >>> 0
}

function dosDateTime(d = new Date()) {
  const time = ((d.getHours() & 0x1f) << 11) | ((d.getMinutes() & 0x3f) << 5) | ((d.getSeconds() / 2) & 0x1f)
  const date = (((d.getFullYear() - 1980) & 0x7f) << 9) | (((d.getMonth() + 1) & 0x0f) << 5) | (d.getDate() & 0x1f)
  return { time, date }
}

/**
 * Build a ZIP buffer from [{ name, data: Buffer }].
 * Names are stored as UTF-8 (flag bit 11).
 */
export function buildZip(entries) {
  const locals = []
  const centrals = []
  let offset = 0
  const { time, date } = dosDateTime()

  for (const e of entries) {
    const nameBuf = Buffer.from(e.name, 'utf8')
    const data = e.data
    const crc = crc32(data)
    const size = data.length

    // ---- local file header ----
    const lh = Buffer.alloc(30)
    lh.writeUInt32LE(0x04034b50, 0)   // signature
    lh.writeUInt16LE(20, 4)           // version needed
    lh.writeUInt16LE(0x0800, 6)       // flags: UTF-8 name
    lh.writeUInt16LE(0, 8)            // method: store
    lh.writeUInt16LE(time, 10)
    lh.writeUInt16LE(date, 12)
    lh.writeUInt32LE(crc, 14)
    lh.writeUInt32LE(size, 18)        // compressed size
    lh.writeUInt32LE(size, 22)        // uncompressed size
    lh.writeUInt16LE(nameBuf.length, 26)
    lh.writeUInt16LE(0, 28)           // extra length
    locals.push(lh, nameBuf, data)

    // ---- central directory record ----
    const ch = Buffer.alloc(46)
    ch.writeUInt32LE(0x02014b50, 0)
    ch.writeUInt16LE(20, 4)           // version made by
    ch.writeUInt16LE(20, 6)           // version needed
    ch.writeUInt16LE(0x0800, 8)
    ch.writeUInt16LE(0, 10)
    ch.writeUInt16LE(time, 12)
    ch.writeUInt16LE(date, 14)
    ch.writeUInt32LE(crc, 16)
    ch.writeUInt32LE(size, 20)
    ch.writeUInt32LE(size, 24)
    ch.writeUInt16LE(nameBuf.length, 28)
    ch.writeUInt16LE(0, 30)           // extra
    ch.writeUInt16LE(0, 32)           // comment
    ch.writeUInt16LE(0, 34)           // disk number
    ch.writeUInt16LE(0, 36)           // internal attrs
    ch.writeUInt32LE(0, 38)           // external attrs
    ch.writeUInt32LE(offset, 42)      // local header offset
    centrals.push(ch, nameBuf)

    offset += lh.length + nameBuf.length + size
  }

  const centralBuf = Buffer.concat(centrals)
  const eocd = Buffer.alloc(22)
  eocd.writeUInt32LE(0x06054b50, 0)
  eocd.writeUInt16LE(0, 4)
  eocd.writeUInt16LE(0, 6)
  eocd.writeUInt16LE(entries.length, 8)
  eocd.writeUInt16LE(entries.length, 10)
  eocd.writeUInt32LE(centralBuf.length, 12)
  eocd.writeUInt32LE(offset, 16)
  eocd.writeUInt16LE(0, 20)

  return Buffer.concat([...locals, centralBuf, eocd])
}

/**
 * Collect a story's deliverables into a ZIP buffer: per-shot videos, the
 * merged film (when present), the subtitle track and the background music,
 * plus the storyboard text.
 */
export function zipStoryVideos(story, videoDir, mediaDir = null) {
  const entries = []
  for (const shot of story.shots ?? []) {
    if (!shot.localVideo) continue
    const name = path.basename(shot.localVideo)
    const file = path.join(videoDir, name)
    if (!fs.existsSync(file)) continue
    const pad = String(shot.n).padStart(2, '0')
    entries.push({ name: `shot-${pad}.mp4`, data: fs.readFileSync(file) })
  }
  if (!entries.length) return null
  // The merged film is the actual deliverable — include it when it exists.
  if (story.mergedVideo) {
    const merged = path.join(videoDir, path.basename(story.mergedVideo))
    if (fs.existsSync(merged)) entries.push({ name: 'merged.mp4', data: fs.readFileSync(merged) })
  }
  // Subtitle track built from lyrics segments / <d> dialogue (timing uses the
  // measured shot durations recorded at merge time).
  const shotFiles = (story.shots ?? []).filter((x) => x.localVideo)
  const srt = storyToSrt({ shots: shotFiles }, { durations: story.shotDurations })
  if (srt.cues.length) entries.push({ name: 'subtitle.srt', data: Buffer.from(srt.text, 'utf8') })
  // Background music, if one was attached to the story.
  if (story.audio && mediaDir) {
    const bgm = path.join(mediaDir, path.basename(story.audio))
    if (fs.existsSync(bgm)) {
      entries.push({ name: `bgm${path.extname(bgm) || '.m4a'}`, data: fs.readFileSync(bgm) })
    }
  }
  const safeTitle = String(story.title ?? 'story').replace(/[\\/:*?"<>|]/g, '_').slice(0, 40)
  entries.push({
    name: 'storyboard.txt',
    data: Buffer.from(
      `# ${story.title}\n\n` +
      `故事：\n${story.story}\n\n` +
      `画幅：${story.aspectRatio}\n\n` +
      story.shots.map((s) => `## 镜头 ${s.n}（${s.seconds}s）${s.transition ? ` → ${s.transition} ` : ''}\n${s.prompt}`).join('\n\n'),
      'utf8'
    ),
  })
  return { buffer: buildZip(entries), filename: `${safeTitle}.zip` }
}
