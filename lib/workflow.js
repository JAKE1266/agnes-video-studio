/**
 * Workflow orchestrator — drives a story's shots through the existing job
 * pipeline one at a time, mirroring each shot's state back onto the story.
 *
 * Why sequential: the create slot is globally paced (4s + 429 penalties +
 * breaker). Firing all shots at once would just queue them anyway, and
 * sequential keeps the story's progress meaningful and cancellable.
 */

const sleepReal = (ms) => new Promise((r) => setTimeout(r, ms))

export class WorkflowRunner {
  constructor({ stories, store, runner, createJob, now = () => Date.now(), sleep = sleepReal, log = () => {} }) {
    this.stories = stories      // StoryStore
    this.store = store          // JobStore
    this.runner = runner        // JobRunner
    this.createJob = createJob  // (regionKey, body) => { job, error }
    this.now = now
    this.sleep = sleep
    this.log = log
    this.active = new Map()     // storyId -> { cancelled: bool } — ONLY running workflows
    this.cancelRequested = new Set() // cancel intent for stories not currently running
    this.deleted = new Set()    // storyIds removed while a run may still be winding down
  }

  isRunning(storyId) { return this.active.has(storyId) }

  /** Mark a story as deleted so an in-flight run cannot resurrect it. */
  markDeleted(storyId) {
    // Only a RUNNING story can be resurrected by a winding-down run. Tracking
    // idle deletions would leak IDs into this Set forever (cleanup happens in
    // start()'s finally, which idle deletions never reach).
    const s = this.active.get(storyId)
    if (s) {
      this.deleted.add(storyId)
      s.cancelled = true
    }
    this.cancelRequested.delete(storyId)
  }

  /** Fire-and-forget: start generating every pending shot of a story. */
  start(story) {
    if (this.active.has(story.id)) return false
    // A cancel issued while idle means "don't run". Consume it and pause.
    if (this.cancelRequested.delete(story.id)) {
      this.stories.save({ ...story, status: 'paused' })
      return false
    }
    this.active.set(story.id, { cancelled: false })
    this._run(story).catch((e) => {
      this.log(`[story/${story.id}] unhandled: ${e.message}`)
    }).finally(() => {
      this.active.delete(story.id)
      this.deleted.delete(story.id)
    })
    return true
  }

  /** Ask a workflow to stop after the current shot finishes. */
  cancel(storyId) {
    const s = this.active.get(storyId)
    if (s) { s.cancelled = true; return }
    // Idle: record the intent separately so it never blocks start() forever.
    this.cancelRequested.add(storyId)
  }

  _save(story, patch = {}) {
    // A deleted story must never be written back by a winding-down run.
    if (this.deleted.has(story.id)) return story
    Object.assign(story, patch)
    return this.stories.save(story)
  }

  /** Mirror one shot's job state onto the shot record. */
  _syncShot(story, shot) {
    if (!shot.jobId) return
    const job = this.store.get(shot.jobId)
    if (!job) return
    shot.status = job.status
    shot.progress = job.progress ?? 0
    shot.videoUrl = job.videoUrl ?? null
    shot.localVideo = job.localVideo ?? null
    shot.error = job.error?.message ?? null
    shot.phase = job.phase ?? ''
  }

  async _run(story) {
    // Ensure an active entry exists even when _run is invoked directly, so
    // cancel() and the loop share the same control object.
    if (!this.active.has(story.id)) this.active.set(story.id, { cancelled: false })
    const ctl = this.active.get(story.id)
    this._save(story, { status: 'generating', finishedAt: null })

    for (const shot of story.shots) {
      if (ctl?.cancelled) {
        this._save(story, { status: 'paused' })
        this.log(`[story/${story.id}] cancelled before shot ${shot.n}`)
        return
      }
      // Skip shots already done (resume-friendly).
      this._syncShot(story, shot)
      if (shot.status === 'completed' && (shot.localVideo || shot.videoUrl)) continue

      // Reuse an existing in-flight job for this shot, else create one.
      let job = shot.jobId ? this.store.get(shot.jobId) : null
      if (!job || job.status === 'failed') {
        const { job: created, error } = this.createJob(story.region, {
          prompt: shot.prompt,
          seconds: shot.seconds,
          mode: 'text',
          aspectRatio: story.aspectRatio || '16:9',
          storyId: story.id,
          shotN: shot.n,
        })
        if (error || !created) {
          shot.status = 'failed'
          shot.error = error || '创建任务失败'
          this._save(story)
          continue
        }
        job = created
        shot.jobId = job.id
        shot.status = 'queued'
        shot.error = null
        this._save(story)
      } else if (job.status === 'completed') {
        this._syncShot(story, shot)
        this._save(story)
        continue
      }

      // Wait for this shot's job to reach a terminal state.
      const result = await this._waitJob(job.id, ctl)
      this._syncShot(story, shot)
      if (result === 'cancelled') {
        this._save(story, { status: 'paused' })
        return
      }
      if (result === 'timeout' || result === 'failed') {
        // A poll timeout OR a job deleted mid-run must fail the shot explicitly;
        // otherwise it stays 'queued' and the story ends as 'ready' with no
        // error shown (a permanently incomplete shot).
        shot.status = 'failed'
        shot.error = result === 'timeout' ? '等待任务超时' : '任务已丢失（可能被删除）'
        this._save(story)
        continue
      }
      this._save(story)
      this.log(`[story/${story.id}] shot ${shot.n} -> ${shot.status}`)
    }

    const failed = story.shots.filter((s) => s.status === 'failed').length
    const done = story.shots.filter((s) => s.status === 'completed').length
    this._save(story, {
      status: done === story.shots.length ? 'completed' : failed ? 'failed' : 'ready',
      finishedAt: this.now(),
    })
    this.log(`[story/${story.id}] finished: ${done}/${story.shots.length} ok, ${failed} failed`)
  }

  /**
   * Poll a job until it completes/fails, is cancelled, or times out.
   * Returns 'done' | 'failed' | 'cancelled' | 'timeout'.
   */
  async _waitJob(jobId, ctl, timeoutMs = 900000) {
    const deadline = this.now() + timeoutMs
    while (this.now() < deadline) {
      if (ctl?.cancelled) return 'cancelled'
      const job = this.store.get(jobId)
      if (!job) return 'failed'
      if (job.status === 'completed') return 'done'
      if (job.status === 'failed') return 'failed'
      await this.sleep(3000)
    }
    return 'timeout'
  }
}
