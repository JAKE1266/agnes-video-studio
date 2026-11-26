/**
 * Thin client for the Agnes Video 2.5 Flash API (OpenAI Videos compatible).
 *
 *   create: POST {baseUrl}/v1/videos  -> { id, task_id, video_id, ... }
 *   poll:   GET  {baseUrl}/agnesapi?video_id=<id>&model_name=<model>
 *                -> { status, progress, url, error, ... }
 *
 * Supports either a single apiKey (legacy) or a KeyPool (multi-key rotation).
 * Only HTTP 429 is fed to the governor; with a pool, 429 also cools that key.
 */

export class AgnesClient {
  constructor({ apiKey, keyPool, baseUrl, model, governor, fetchImpl = globalThis.fetch }) {
    this.keyPool = keyPool ?? null
    this.apiKey = apiKey ?? ''          // legacy single key, used if no pool
    this.baseUrl = baseUrl.replace(/\/+$/, '')
    this.model = model
    this.governor = governor
    this.fetch = fetchImpl
  }

  get configured() {
    return (this.keyPool && this.keyPool.configured) ||
      (typeof this.apiKey === 'string' && this.apiKey.trim().length > 0)
  }

  /** Resolve a key for this request; track it so 429 can cool the right one. */
  _pickKey() {
    if (this.keyPool && this.keyPool.configured) return this.keyPool.pick()
    return this.apiKey || null
  }

  _headers(key) {
    return { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' }
  }

  async _request(url, options = {}, key = null) {
    const usedKey = key ?? this._pickKey()
    let res
    try {
      res = await this.fetch(url, { ...options, signal: AbortSignal.timeout(60000) })
    } catch (e) {
      const err = new Error(`网络错误: ${e.message}`)
      err.code = 'TRANSPORT'
      throw err
    }

    let body
    const text = await res.text()
    try {
      body = text ? JSON.parse(text) : {}
    } catch {
      body = { raw: text.slice(0, 500) }
    }

    if (res.status === 429) {
      this.governor.recordRateLimit()
      if (this.keyPool && usedKey) this.keyPool.cool(usedKey)
      const err = new Error('HTTP 429 请求过于频繁（已触发 60 秒罚时）')
      err.code = 'RATE_LIMIT'
      err.status = 429
      err.body = body
      throw err
    }
    if (!res.ok) {
      const detail = body?.detail ?? body?.error?.message ?? body?.message ?? text.slice(0, 200)
      // 401/403 means the key itself is dead — mark it invalid so the pool
      // stops burning requests on it until the user replaces it.
      if ((res.status === 401 || res.status === 403) && this.keyPool && usedKey) {
        this.keyPool.markInvalid(usedKey, res.status)
      }
      const err = new Error(`HTTP ${res.status}: ${detail}`)
      err.code = 'HTTP'
      err.status = res.status
      err.body = body
      throw err
    }
    this.governor.recordOutcome()
    if (this.keyPool && usedKey) this.keyPool.ok(usedKey)
    return body
  }

  async create({ prompt, seconds = '5', mode = 'text', aspectRatio = '16:9', firstFrame, lastFrame, images, audios, seed }) {
    if (!this.configured) {
      const err = new Error('未配置 API Key：请在网页「API Key 设置」面板填入')
      err.code = 'NO_KEY'
      throw err
    }
    const key = this._pickKey()
    const payload = {
      model: this.model, prompt, seconds: String(seconds), mode,
      size: '720P', aspect_ratio: aspectRatio,
    }
    if (Number.isInteger(seed)) payload.seed = seed
    if (mode === 'keyframe') {
      if (firstFrame) payload.first_frame = firstFrame
      if (lastFrame) payload.last_frame = lastFrame
    } else if (mode === 'reference') {
      if (Array.isArray(images) && images.length) payload.images = images
      if (Array.isArray(audios) && audios.length) payload.audios = audios
    }
    const body = await this._request(`${this.baseUrl}/v1/videos`, {
      method: 'POST', headers: this._headers(key), body: JSON.stringify(payload),
    }, key)
    const videoId = body.video_id ?? body.id ?? body.task_id
    if (!videoId) {
      const err = new Error('创建响应缺少 video_id/id/task_id')
      err.code = 'BAD_RESPONSE'
      err.body = body
      throw err
    }
    // `keyRaw` is the real key, kept in memory only by the runner for pinned
    // polling; never persisted to disk. `key` is the masked display value.
    return { videoId, raw: body, key: KeyPoolSafety.mask(key), keyRaw: key }
  }

  async poll(videoId, pinnedKey = null) {
    if (!this.configured) {
      const err = new Error('未配置 API Key')
      err.code = 'NO_KEY'
      throw err
    }
    // A video task belongs to the API Key that created it. Polling with a
    // different (rotated) key can return 404 / no-access, so use the pinned
    // key when provided; only fall back to rotation for legacy jobs.
    const key = pinnedKey || this._pickKey()
    const url = `${this.baseUrl}/agnesapi?video_id=${encodeURIComponent(videoId)}&model_name=${encodeURIComponent(this.model)}`
    const body = await this._request(url, { method: 'GET', headers: this._headers(key) }, key)
    return {
      status: body.status ?? 'unknown',
      progress: Number.isFinite(body.progress) ? body.progress : 0,
      url: typeof body.url === 'string' ? body.url : null,
      error: body.error ?? null,
      seconds: body.seconds, size: body.size, raw: body,
    }
  }
}

// Avoid hard import cycle in ESM by inlining a tiny mask helper here.
const KeyPoolSafety = {
  mask(key) {
    const s = String(key ?? '')
    if (s.length <= 10) return s ? s.slice(0, 2) + '***' : ''
    return `${s.slice(0, 6)}...${s.slice(-4)}`
  },
}
