/** Chat sessions persisted to data/chats.json (survive restarts). */
import fs from 'node:fs'
import path from 'node:path'

export class ChatStore {
  constructor(dir) {
    this.dir = dir
    this.file = path.join(dir, 'chats.json')
    fs.mkdirSync(dir, { recursive: true })
    if (!fs.existsSync(this.file)) fs.writeFileSync(this.file, '[]', 'utf8')
  }

  all() {
    if (!fs.existsSync(this.file)) return []
    try {
      const d = JSON.parse(fs.readFileSync(this.file, 'utf8'))
      return Array.isArray(d) ? d : []
    } catch (e) {
      // MOVE (not copy) the corrupt file aside: a copy leaves the bad file in
      // place so every subsequent all() backs it up again → disk accumulation,
      // and the next save() overwrites it without a clean slate.
      try { fs.renameSync(this.file, `${this.file}.corrupt-${Date.now()}`) } catch {}
      console.error('[chat-store] corrupt file backed up:', e.message)
      return []
    }
  }

  get(id) { return this.all().find((c) => c.id === id) ?? null }

  save(session) {
    const all = this.all()
    const i = all.findIndex((c) => c.id === session.id)
    if (i >= 0) all[i] = session
    else all.unshift(session)
    this._write(all.slice(0, 100)) // keep the newest 100 sessions
    return session
  }

  delete(id) { this._write(this.all().filter((c) => c.id !== id)) }

  _write(list) {
    const tmp = this.file + '.tmp'
    fs.writeFileSync(tmp, JSON.stringify(list, null, 2), 'utf8')
    fs.renameSync(tmp, this.file)
  }
}
