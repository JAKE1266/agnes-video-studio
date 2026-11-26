/** Tiny JSON-file store for jobs. Atomic writes, no dependencies. */
import fs from 'node:fs'
import path from 'node:path'

export class JobStore {
  constructor(dir) {
    this.dir = dir
    this.file = path.join(dir, 'jobs.json')
    fs.mkdirSync(dir, { recursive: true })
    if (!fs.existsSync(this.file)) fs.writeFileSync(this.file, '[]', 'utf8')
  }

  all() {
    if (!fs.existsSync(this.file)) return []
    let text
    try {
      text = fs.readFileSync(this.file, 'utf8')
    } catch {
      return []
    }
    try {
      const data = JSON.parse(text)
      return Array.isArray(data) ? data : []
    } catch (e) {
      // Never silently wipe: MOVE the corrupt file out of the way (rename is
      // atomic) so the next save() starts clean instead of re-backing-up the
      // same corrupt bytes on every read. The original stays in the backup.
      try {
        const backup = this.file + `.corrupt-${Date.now()}`
        fs.renameSync(this.file, backup)
        console.error(`[store] corrupt jobs.json backed up to ${backup}: ${e.message}`)
      } catch {}
      return []
    }
  }

  get(id) {
    return this.all().find((j) => j.id === id) ?? null
  }

  save(job) {
    const jobs = this.all()
    const i = jobs.findIndex((j) => j.id === job.id)
    if (i >= 0) jobs[i] = job
    else jobs.push(job)
    this._write(jobs)
    return job
  }

  /** Atomically delete one job by id. */
  delete(id) {
    this._write(this.all().filter((j) => j.id !== id))
  }

  /** Atomically replace the whole job list (used by cancellation). */
  replaceAll(jobs) {
    this._write(Array.isArray(jobs) ? jobs : [])
  }

  _write(jobs) {
    const tmp = this.file + '.tmp'
    fs.writeFileSync(tmp, JSON.stringify(jobs, null, 2), 'utf8')
    fs.renameSync(tmp, this.file)
  }
}
