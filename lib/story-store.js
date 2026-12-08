/**
 * Story workflows — a story is decomposed into ordered shots, each shot
 * becomes one video job. Persisted to data/stories.json.
 *
 * Shape:
 * {
 *   id, title, story, region, aspectRatio, style,
 *   status: 'draft' | 'decomposing' | 'ready' | 'generating' | 'completed' | 'failed',
 *   shots: [{ n, prompt, seconds, jobId, status, videoUrl, localVideo, error }],
 *   createdAt, updatedAt, finishedAt
 * }
 */
import fs from 'node:fs'
import path from 'node:path'

export class StoryStore {
  constructor(dir) {
    this.dir = dir
    this.file = path.join(dir, 'stories.json')
    fs.mkdirSync(dir, { recursive: true })
    if (!fs.existsSync(this.file)) fs.writeFileSync(this.file, '[]', 'utf8')
  }

  all() {
    if (!fs.existsSync(this.file)) return []
    try {
      const d = JSON.parse(fs.readFileSync(this.file, 'utf8'))
      return Array.isArray(d) ? d : []
    } catch (e) {
      // MOVE the corrupt file aside so repeated reads don't re-backup it and
      // the next save() starts from a clean file (avoids disk buildup).
      try { fs.renameSync(this.file, `${this.file}.corrupt-${Date.now()}`) } catch {}
      console.error('[story-store] corrupt file backed up:', e.message)
      return []
    }
  }

  get(id) { return this.all().find((s) => s.id === id) ?? null }

  save(story) {
    const all = this.all()
    const i = all.findIndex((s) => s.id === story.id)
    story.updatedAt = Date.now()
    if (i >= 0) all[i] = story
    else all.unshift(story)
    this._write(all)
    return story
  }

  delete(id) { this._write(this.all().filter((s) => s.id !== id)) }

  _write(list) {
    const tmp = this.file + '.tmp'
    fs.writeFileSync(tmp, JSON.stringify(list, null, 2), 'utf8')
    fs.renameSync(tmp, this.file)
  }
}
