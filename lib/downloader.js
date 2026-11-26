/**
 * Download completed videos to a local directory and expose metadata for
 * playback via the server. Failures are recorded on the job but NEVER fail
 * the generation itself (the remote URL still works).
 */
import fs from 'node:fs'
import path from 'node:path'

export class Downloader {
  constructor({ dir, fetchImpl = globalThis.fetch, now = () => Date.now() }) {
    this.dir = dir
    this.fetch = fetchImpl
    this.now = now
    fs.mkdirSync(dir, { recursive: true })
  }

  localPath(jobId) {
    return path.join(this.dir, `${jobId}.mp4`)
  }

  /** Download url to disk. Returns { ok, path, bytes, error }. */
  async download(jobId, url) {
    const target = this.localPath(jobId)
    try {
      const res = await this.fetch(url, { signal: AbortSignal.timeout(180000) })
      if (!res.ok) throw new Error(`HTTP ${res.status}`)
      const buf = Buffer.from(await res.arrayBuffer())
      if (!buf.length) throw new Error('空文件')
      // Atomic write via temp file.
      const tmp = target + '.tmp'
      fs.writeFileSync(tmp, buf)
      fs.renameSync(tmp, target)
      return { ok: true, path: target, bytes: buf.length, name: path.basename(target) }
    } catch (e) {
      return { ok: false, error: e.message }
    }
  }
}
