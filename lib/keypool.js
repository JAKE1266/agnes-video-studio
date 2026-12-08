/**
 * KeyPool — round-robin pool of API keys with per-key 429 cooldown.
 *
 * - Multiple keys per region dramatically raise the effective rate limit.
 * - A key that gets HTTP 429 is cooled down (default 60s) and skipped.
 * - If ALL keys are cooling, we still return the one that recovers soonest
 *   (the governor's own penalty/breaker handles the actual pacing).
 * - Keys are masked for display; raw values never leave the server.
 */

export class KeyPool {
  constructor({ keys = [], cooldownMs = 60000, now = () => Date.now() } = {}) {
    this.keys = []
    this.cooldownMs = cooldownMs
    this.now = now
    this.cursor = 0
    for (const k of keys) this.add(k)
  }

  add(raw) {
    const key = String(raw ?? '').trim()
    if (!key || key === 'CLEAR') return false
    if (this.keys.some((e) => e.key === key)) return false
    this.keys.push({ key, coolingUntil: 0, uses: 0, errors: 0 })
    return true
  }

  remove(maskedOrKey) {
    const i = this.keys.findIndex((e) => e.key === maskedOrKey || KeyPool.mask(e.key) === maskedOrKey)
    if (i < 0) return false
    this.keys.splice(i, 1)
    if (this.cursor >= this.keys.length) this.cursor = 0
    return true
  }

  set(keys) {
    this.keys = []
    this.cursor = 0
    for (const k of keys || []) this.add(k)
  }

  get size() { return this.keys.length }
  get configured() { return this.keys.length > 0 }

  /** Pick the next available (not cooling, not invalid) key, round-robin. */
  pick() {
    if (!this.keys.length) return null
    const t = this.now()
    const n = this.keys.length
    const usable = this.keys.filter((e) => this._isUsable(e))
    // Every key is invalid: return the first so the caller surfaces a real 401.
    if (!usable.length) {
      const e = this.keys[this.cursor % n]
      this.cursor = (this.cursor + 1) % n
      e.uses++
      return e.key
    }
    for (let i = 0; i < n; i++) {
      const entry = this.keys[(this.cursor + i) % n]
      if (this._isUsable(entry) && entry.coolingUntil <= t) {
        this.cursor = (this.cursor + i + 1) % n
        entry.uses++
        return entry.key
      }
    }
    // All usable keys are cooling: return the one recovering soonest.
    let best = usable[0]
    for (const e of usable) if (e.coolingUntil < best.coolingUntil) best = e
    this.cursor = (this.cursor + 1) % n
    best.uses++
    return best.key
  }

  /** Resolve a masked or raw key back to the raw value (for pinned polling). */
  resolve(maskedOrRaw) {
    const s = String(maskedOrRaw ?? '')
    for (const e of this.keys) {
      if (e.key === s || KeyPool.mask(e.key) === s) return e.key
    }
    return null
  }

  /** Mark a specific key as rate-limited: cool it down. */
  cool(key, ms = this.cooldownMs) {
    const entry = this.keys.find((e) => e.key === key)
    if (!entry) return
    entry.coolingUntil = Math.max(entry.coolingUntil, this.now() + ms)
    entry.errors++
  }

  /**
   * Mark a key as OK after a successful request: clear cooling only. Do NOT
   * revive an invalid key — a 401/403 means it is dead until the user removes
   * and re-adds it. Reviving here let a concurrent success undo markInvalid and
   * keep hammering a dead key.
   */
  ok(key) {
    const entry = this.keys.find((e) => e.key === key)
    if (entry) {
      entry.coolingUntil = 0
      if (!entry.invalid) entry.lastError = null
    }
  }

  /**
   * Mark a key as INVALID after 401/403 — a bad key never recovers on its own,
   * so it is permanently skipped (not merely cooled) until the user re-adds it.
   */
  markInvalid(key, status = 401) {
    const entry = this.keys.find((e) => e.key === key)
    if (!entry) return
    entry.invalid = true
    entry.errors++
    entry.lastError = `HTTP ${status} 无效或已过期`
  }

  /** Whether a key should be skipped entirely (invalid). */
  _isUsable(entry) { return !entry.invalid }

  /** Mask a key for display: sk-abc...xyz */
  static mask(key) {
    const s = String(key ?? '')
    if (s.length <= 10) return s ? s.slice(0, 2) + '***' : ''
    return `${s.slice(0, 6)}...${s.slice(-4)}`
  }

  /** Safe snapshot for the UI — masked keys + cooldown/invalid state only. */
  snapshot() {
    const t = this.now()
    return this.keys.map((e) => ({
      masked: KeyPool.mask(e.key),
      cooling: e.coolingUntil > t,
      cooldownRemainingMs: Math.max(0, e.coolingUntil - t),
      invalid: !!e.invalid,
      lastError: e.lastError ?? null,
      uses: e.uses,
      errors: e.errors,
    }))
  }
}
