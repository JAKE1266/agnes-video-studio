/**
 * Job runner: takes a submitted job through create -> poll -> done/failed,
 * governed by the RateGovernor of the job's region (cn / intl).
 *
 * Features: multi-key client, 429 backoff/retry, circuit breaker isolation,
 * resume (restart-safe), manual retry, cancellation (no zombie writes), and
 * best-effort local video download.
 */

const sleepReal = (ms) => new Promise((r) => setTimeout(r, ms))

export class JobRunner {
  constructor({ regions, store, downloader, now = () => Date.now(), sleep = sleepReal, log = () => {}, maxRateRetries = 5, autoRetry = null, onFinish = null, resolveRequest = null }) {
    this.regions = regions
    this.store = store
    this.downloader = downloader
    // Optional transform applied to job.request right before create() — used
    // to inline local /media/ uploads as base64 data URLs for the API call
    // while jobs.json keeps storing only the small path reference.
    this.resolveRequest = resolveRequest
    this.now = now
    this.sleep = sleep
    this.log = log
    this.maxRateRetries = maxRateRetries
    this.autoRetry = autoRetry && autoRetry.enabled
      ? { maxRetries: autoRetry.maxRetries ?? 2, retryDelayMs: autoRetry.retryDelayMs ?? 5000 }
      : null
    // Optional metrics hook: called once when a job reaches a terminal state.
    this.onFinish = onFinish
    this.running = new Set()
    // Cancelled job ids. A cancelled runner will NOT write to the store
    // anymore, so deleting an in-flight job can't resurrect it as a zombie.
    this.cancelled = new Set()
    // Tracks each in-flight run promise by job id so restart() can defer the
    // replacement run until the old one has unwound (see restart()).
    this.runPromises = new Map()
  }

  isCancelled(jobId) { return this.cancelled.has(jobId) }

  /** Cancel an in-flight job: stop future writes and remove it from the store. */
  cancel(jobId) {
    this.cancelled.add(jobId)
    // Atomic delete; the cancelled marker prevents the live runner from
    // writing the job back via _update().
    this.store.delete(jobId)
    if (!this.running.has(jobId)) this.cancelled.delete(jobId)
  }

  /**
   * Replace a job atomically (retry/resume), including one that is running.
   *
   * The old run must be allowed to unwind before the new one starts: start()
   * refuses to launch while the id is still in `running`, and the cancelled
   * marker would otherwise be cleared by the old run's finally block. We grab
   * the in-flight promise first, cancel, persist the reset state, then chain
   * the new start off the old promise's settlement.
   */
  restart(job, mode) {
    const old = this.runPromises.get(job.id) ?? null
    this.cancel(job.id)
    if (mode === 'retry') {
      job.status = 'pending'; job.phase = '重试排队中…'; job.progress = 0
      job.videoId = null; job.videoUrl = null; job.localVideo = null
      job.localBytes = null; job.error = null; job.finishedAt = null
      job.createdAt = this.now()
    } else {
      job.status = 'queued'; job.phase = '断点续传：恢复轮询…'
      job.error = null; job.finishedAt = null
    }
    job.updatedAt = this.now()
    this.store.save(job)
    if (old) {
      // Wait for the previous run (cancelled) to release running/cancelled
      // state, then launch the replacement. BUT if the job was deleted in the
      // meantime (e.g. user hit delete right after retry), do NOT resurrect it.
      old.finally(() => {
        if (!this.store.get(job.id)) return // deleted while the old run unwound
        this.start(job)
      })
    } else {
      this.start(job)
    }
  }

  _update(job, patch) {
    if (this.isCancelled(job.id)) return job // no zombie writes
    Object.assign(job, patch, { updatedAt: this.now() })
    this.store.save(job)
    return job
  }

  /** Report a terminal job state to the metrics hook (best-effort). */
  _finish(job, status) {
    if (typeof this.onFinish !== 'function') return
    try {
      this.onFinish({
        jobId: job.id,
        storyId: job.storyId,
        shotN: job.shotN,
        region: job.region,
        status,
        durationMs: job.finishedAt && job.createdAt ? job.finishedAt - job.createdAt : 0,
        totalSeconds: Number(job.request?.seconds) || 0,
        error: job.error ?? null,
        model: job.request?.model ?? null,
      })
    } catch (e) {
      this.log(`[metrics] onFinish failed: ${e.message}`)
    }
  }

  /** Check cancellation at a safe point; throws a sentinel to unwind. */
  _checkCancelled(job) {
    if (this.isCancelled(job.id)) {
      const e = new Error('任务已取消')
      e.code = 'CANCELLED'
      throw e
    }
  }

  /** Fire-and-forget start; returns the in-flight run promise when already running. */
  start(job) {
    if (this.running.has(job.id)) return this.runPromises.get(job.id) ?? null
    this.cancelled.delete(job.id) // a fresh start clears any stale marker
    this.running.add(job.id)
    const p = this._run(job)
      .catch((e) => { console.error(`[${job.region}/${job.id}] unhandled runner error:`, e) })
      .finally(() => {
        this.running.delete(job.id)
        this.cancelled.delete(job.id)
        this.runPromises.delete(job.id)
      })
    this.runPromises.set(job.id, p)
    return p
  }

  /** Reset a failed/interrupted job so it can be retried from scratch. */
  prepareRetry(job) {
    return this._update(job, {
      status: 'pending', phase: '重试排队中…', progress: 0,
      videoId: null, videoUrl: null, localVideo: null, error: null,
      createdAt: this.now(), finishedAt: null,
    })
  }

  /** Prepare a job that already has a videoId to resume polling only. */
  prepareResume(job) {
    return this._update(job, {
      status: 'queued', phase: '断点续传：恢复轮询…',
      error: null, finishedAt: null,
    })
  }

  /** Whether an error is a transient failure worth auto-retrying. */
  _isTransient(e) {
    if (e.code === 'TRANSPORT' || e.code === 'TIMEOUT') return true
    if (e.code === 'HTTP' && e.status >= 500) return true
    return false // 401/403/400/generation failures are not transient
  }

  async _run(job) {
    // Auto-retry wrapper for transient failures (network / 5xx). Each attempt
    // reuses the same job; state is reset so a retry starts clean.
    const maxAttempts = this.autoRetry ? this.autoRetry.maxRetries + 1 : 1
    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      const result = await this._runOnce(job, attempt)
      if (result === 'done' || result === 'cancelled') return
      // Retry only transient failures; permanent errors fail immediately.
      if (attempt < maxAttempts && this._isTransient(result)) {
        this._update(job, {
          phase: `瞬时故障，自动重试 ${attempt}/${maxAttempts - 1}…`,
          error: null,
        })
        this.log(`[${job.region}/${job.id}] auto-retry ${attempt}/${maxAttempts - 1}`)
        await this.sleep(this.autoRetry.retryDelayMs)
        if (this.isCancelled(job.id)) return
        // Reset for a fresh run
        job.videoId = null; job.videoUrl = null; job.localVideo = null
        job.progress = 0
        continue
      }
      // Exhausted retries -> mark failed with the last error
      const e = result
      this._update(job, {
        status: 'failed', phase: e.message,
        error: { code: e.code ?? 'ERROR', message: e.message, status: e.status },
        finishedAt: this.now(),
      })
      this.log(`[${job.region}/${job.id}] FAILED: ${e.message}`)
      this._finish(job, 'failed')
      return
    }
  }

  async _runOnce(job, attempt = 1) {
    const region = this.regions[job.region]
    if (!region) {
      const e = new Error(`未知站点: ${job.region}`); e.code = 'BAD_REGION'
      return e
    }
    const { client, governor } = region
    // Poll deadline starts at the FIRST POLL, not before creation — creation
    // can burn minutes on 429 penalties / breaker waits and must not eat the
    // generation budget.
    let deadline = 0
    let rateRetries = 0
    try {
      // ---- 1. Create task (SKIP if resuming an existing videoId) ----
      let videoId = job.videoId
      // The video task belongs to the key that created it. Keep that key in
      // memory (not persisted) so polling always uses the same account.
      let pinnedKey = null
      if (videoId) {
        // Resume: recover the creating key from its masked display value.
        if (job.keyUsed && region.keyPool) pinnedKey = region.keyPool.resolve(job.keyUsed)
        this._update(job, { status: 'queued', phase: '断点续传：恢复轮询…' })
        this.log(`[${job.region}/${job.id}] RESUME video_id=${videoId}`)
      } else {
        this._update(job, { status: 'creating', phase: '创建任务中…' })
        let created = null
        while (!created) {
          this._checkCancelled(job)
          await governor.acquireCreateSlot()
          this._checkCancelled(job)
          try {
            created = await client.create(this.resolveRequest ? this.resolveRequest(job.request) : job.request)
            rateRetries = 0
          } catch (e) {
            if (e.code === 'CANCELLED') throw e
            if (e.code === 'RATE_LIMIT') {
              rateRetries++
              if (rateRetries > this.maxRateRetries) throw new Error('创建任务连续 429，已放弃')
              this._update(job, { phase: `触发限流，罚时重试 ${rateRetries}/${this.maxRateRetries}…` })
              continue
            }
            throw e
          }
        }
        videoId = created.videoId
        pinnedKey = created.keyRaw || null
        // Only the MASKED key is persisted; the real key stays in memory.
        this._update(job, {
          status: 'queued', phase: '已提交，等待生成…',
          videoId, createdAt: this.now(), keyUsed: created.key,
        })
        this.log(`[${job.region}/${job.id}] created video_id=${videoId}`)
      }

      // ---- 2. Poll loop ----
      let consecutiveTransportErrors = 0
      if (!deadline) deadline = this.now() + (job.pollTimeoutMs ?? 600000)
      while (this.now() < deadline) {
        this._checkCancelled(job)
        await governor.acquirePollSlot()
        this._checkCancelled(job)
        let poll
        try {
          poll = await client.poll(videoId, pinnedKey)
          consecutiveTransportErrors = 0
        } catch (e) {
          if (e.code === 'CANCELLED' || this.isCancelled(job.id)) throw e
          if (e.code === 'RATE_LIMIT') {
            this._update(job, { phase: '查询触发限流，罚时后重试…' })
            continue
          }
          if (e.code === 'HTTP') throw e
          consecutiveTransportErrors++
          this._update(job, { phase: `网络波动，重试 ${consecutiveTransportErrors}/5…` })
          if (consecutiveTransportErrors >= 5) throw e
          continue
        }

        this._checkCancelled(job)
        this._update(job, { status: poll.status, progress: poll.progress, phase: `生成中… ${poll.progress}%` })

        if (poll.status === 'completed') {
          if (!poll.url) throw new Error('任务完成但未返回视频 URL')
          this._update(job, {
            status: 'completed', progress: 100, phase: '完成',
            videoUrl: poll.url, finishedAt: this.now(),
          })
          this.log(`[${job.region}/${job.id}] completed -> ${poll.url}`)
          if (this.downloader && !job.localVideo) {
            const dl = await this.downloader.download(job.id, poll.url)
            if (this.isCancelled(job.id)) return 'cancelled' // cancelled during download
            if (dl.ok) {
              this._update(job, { localVideo: `/videos/${dl.name}`, localBytes: dl.bytes })
              this.log(`[${job.region}/${job.id}] downloaded ${dl.bytes} bytes -> ${dl.name}`)
            } else {
              this._update(job, { downloadError: dl.error })
              this.log(`[${job.region}/${job.id}] download failed: ${dl.error}`)
            }
          }
          this._finish(job, 'completed')
          return 'done'
        }
        if (poll.status === 'failed' || poll.status === 'cancelled') {
          throw new Error(`生成失败: ${poll.error ?? poll.status}`)
        }
      }
      throw new Error('轮询超时（10 分钟内未完成）')
    } catch (e) {
      if (e.code === 'CANCELLED' || this.isCancelled(job.id)) {
        this.log(`[${job.region}/${job.id}] cancelled (no state write)`)
        return 'cancelled'
      }
      // Return transient errors to the outer wrapper for auto-retry; other
      // errors are also returned so the wrapper can mark them failed once.
      return e
    }
  }
}
