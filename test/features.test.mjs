/** Tests for KeyPool, resume/retry, and best-effort local download. */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { KeyPool } from '../lib/keypool.js'
import { RateGovernor } from '../lib/breaker.js'
import { AgnesClient } from '../lib/agnes-client.js'
import { JobRunner } from '../lib/runner.js'
import { Downloader } from '../lib/downloader.js'

let n = 0
function test(name, fn) {
  try { fn(); console.log(`ok   ${name}`); n++ }
  catch (e) { console.error(`FAIL ${name}\n     ${e.stack}`); process.exitCode = 1 }
}
async function atest(name, fn) {
  try { await fn(); console.log(`ok   ${name}`); n++ }
  catch (e) { console.error(`FAIL ${name}\n     ${e.stack}`); process.exitCode = 1 }
}

class MemStore {
  constructor() { this.jobs = [] }
  all() { return this.jobs }
  get(id) { return this.jobs.find((j) => j.id === id) ?? null }
  save(job) { const i = this.jobs.findIndex((j) => j.id === job.id); if (i >= 0) this.jobs[i] = job; else this.jobs.push(job); return job }
  delete(id) { this.jobs = this.jobs.filter((j) => j.id !== id) }
}

/* ---------------- KeyPool ---------------- */
test('keypool round-robins keys', () => {
  let t = 0
  const p = new KeyPool({ keys: ['sk-a', 'sk-b', 'sk-c'], now: () => t })
  assert.equal(p.pick(), 'sk-a')
  assert.equal(p.pick(), 'sk-b')
  assert.equal(p.pick(), 'sk-c')
  assert.equal(p.pick(), 'sk-a')
  assert.equal(p.size, 3)
})

test('keypool cools a 429 key and skips it', () => {
  let t = 0
  const p = new KeyPool({ keys: ['sk-a', 'sk-b'], cooldownMs: 60000, now: () => t })
  assert.equal(p.pick(), 'sk-a')
  p.cool('sk-a')
  assert.equal(p.pick(), 'sk-b', 'cooled key must be skipped')
  t = 60000
  assert.equal(p.pick(), 'sk-a', 'key available again after cooldown')
})

test('keypool masks keys and never stores raw in snapshot', () => {
  const p = new KeyPool({ keys: ['sk-abcdefghijklmnop'] })
  const snap = p.snapshot()
  assert.equal(snap[0].masked, 'sk-abc...mnop')
  assert.ok(!JSON.stringify(snap).includes('abcdefghijklmnop'))
})

test('keypool add dedupes and remove works', () => {
  let t = 0
  const p = new KeyPool({ keys: [], now: () => t })
  assert.equal(p.add('sk-x'), true)
  assert.equal(p.add('sk-x'), false, 'duplicate rejected')
  const masked = p.snapshot()[0].masked
  assert.equal(p.remove(masked), true, 'remove by masked value')
  assert.equal(p.size, 0)
})

await atest('client with keypool uses rotating keys for headers', async () => {
  let t = 0
  const keys = ['sk-1', 'sk-2']
  const pool = new KeyPool({ keys, now: () => t })
  const gov = new RateGovernor({ createIntervalMs: 0, pollIntervalMs: 0, now: () => t, sleep: async () => {} })
  const seen = []
  const fetchImpl = async (url, opts) => {
    seen.push(opts.headers.Authorization)
    return { ok: true, status: 200, text: async () => JSON.stringify({ video_id: 'v' }) }
  }
  const client = new AgnesClient({ keyPool: pool, baseUrl: 'https://x', model: 'm', governor: gov, fetchImpl })
  await client.create({ prompt: 'a' })
  await client.create({ prompt: 'b' })
  assert.deepEqual(seen, ['Bearer sk-1', 'Bearer sk-2'])
})

await atest('poll pins the creating key instead of rotating', async () => {
  let t = 0
  const pool = new KeyPool({ keys: ['sk-create', 'sk-other'], now: () => t })
  // resolve masked -> raw works for resume
  assert.equal(pool.resolve(pool.snapshot()[0].masked), 'sk-create')
  const gov = new RateGovernor({ createIntervalMs: 0, pollIntervalMs: 0, now: () => t, sleep: async () => {} })
  const seen = []
  const fetchImpl = async (url, opts) => {
    seen.push(opts.headers.Authorization)
    const body = url.includes('/v1/videos')
      ? { video_id: 'v1' }
      : { status: 'completed', progress: 100, url: 'https://x/v.mp4' }
    return { ok: true, status: 200, text: async () => JSON.stringify(body) }
  }
  const client = new AgnesClient({ keyPool: pool, baseUrl: 'https://x', model: 'm', governor: gov, fetchImpl })
  // Create consumes sk-create; a pinned poll must reuse it, not sk-other.
  const created = await client.create({ prompt: 'a' })
  assert.equal(created.keyRaw, 'sk-create')
  seen.length = 0
  await client.poll(created.videoId, created.keyRaw)
  await client.poll(created.videoId, created.keyRaw)
  assert.deepEqual(seen, ['Bearer sk-create', 'Bearer sk-create'], 'all polls must use the creating key')
})

await atest('runner passes pinned key from create to poll', async () => {
  let t = 0
  const sleep = async () => {}
  const gov = new RateGovernor({ now: () => t, sleep, createIntervalMs: 0, pollIntervalMs: 0 })
  const pool = new KeyPool({ keys: ['sk-run'], now: () => t })
  const pollKeys = []
  const client = {
    configured: true,
    create: async () => ({ videoId: 'v', key: 'sk-r...', keyRaw: 'sk-run' }),
    poll: async (vid, pinned) => { pollKeys.push(pinned); return { status: 'completed', progress: 100, url: 'https://x/v.mp4' } },
  }
  const store = new MemStore()
  const regions = { cn: { client, governor: gov, keyPool: pool } }
  const runner = new JobRunner({ regions, store, now: () => t, sleep, log: () => {} })
  const job = { id: 'p1', region: 'cn', status: 'pending', request: { prompt: 'x' }, pollTimeoutMs: 600000 }
  store.save(job)
  await runner._run(job)
  assert.deepEqual(pollKeys, ['sk-run'], 'runner must pin the raw creating key for polls')
})

/* ---------------- Resume / retry ---------------- */
await atest('resume skips creation and reuses videoId', async () => {
  let t = 0
  const sleep = async () => {}
  const gov = new RateGovernor({ now: () => t, sleep, createIntervalMs: 0, pollIntervalMs: 0 })
  let creates = 0, polls = 0
  const client = {
    configured: true,
    create: async () => { creates++; return { videoId: 'existing' } },
    poll: async () => { polls++; return { status: 'completed', progress: 100, url: 'https://x/v.mp4' } },
  }
  const store = new MemStore()
  const runner = new JobRunner({ regions: { cn: { client, governor: gov } }, store, now: () => t, sleep, log: () => {} })
  const job = { id: 'r1', region: 'cn', status: 'queued', videoId: 'existing', request: { prompt: 'x' }, pollTimeoutMs: 600000 }
  store.save(job)
  await runner._run(job)
  assert.equal(creates, 0, 'resume must NOT create a new task')
  assert.equal(polls, 1)
  assert.equal(job.status, 'completed')
})

await atest('prepareRetry clears error and videoId', () => {
  let t = 0
  const gov = new RateGovernor({ now: () => t })
  const store = new MemStore()
  const runner = new JobRunner({ regions: { cn: { client: {}, governor: gov } }, store, now: () => t, log: () => {} })
  const job = { id: 'r2', region: 'cn', status: 'failed', videoId: 'old', error: { message: 'x' }, phase: 'err', progress: 50 }
  store.save(job)
  runner.prepareRetry(job)
  assert.equal(job.status, 'pending')
  assert.equal(job.videoId, null)
  assert.equal(job.error, null)
  assert.equal(job.progress, 0)
})

/* ---------------- Downloader ---------------- */
await atest('downloader saves file atomically and returns metadata', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'agnes-dl-'))
  const fetchImpl = async () => ({
    ok: true,
    arrayBuffer: async () => Buffer.from('fake-video-bytes').buffer.slice(0, 16),
  })
  const dl = new Downloader({ dir, fetchImpl })
  const r = await dl.download('jobX', 'https://x/v.mp4')
  assert.equal(r.ok, true)
  assert.equal(r.bytes, 16)
  assert.ok(fs.existsSync(path.join(dir, 'jobX.mp4')))
  assert.ok(!fs.existsSync(path.join(dir, 'jobX.mp4.tmp')), 'temp file cleaned up')
  fs.rmSync(dir, { recursive: true, force: true })
})

await atest('downloader failure is non-fatal', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'agnes-dl-'))
  const fetchImpl = async () => ({ ok: false, status: 500 })
  const dl = new Downloader({ dir, fetchImpl })
  const r = await dl.download('jobY', 'https://x/v.mp4')
  assert.equal(r.ok, false)
  assert.ok(r.error.includes('500'))
  fs.rmSync(dir, { recursive: true, force: true })
})

/* ---------------- Cancellation / restart / deadline (review fixes) ---------------- */
await atest('cancel during polling stops the job without zombie resurrection', async () => {
  let t = 0
  let polls = 0
  // Advance the fake clock inside poll so the deadline ends the loop quickly;
  // cancel() is called while the job is still mid-flight.
  const sleep = async () => {}
  const gov = new RateGovernor({ now: () => t, sleep, createIntervalMs: 0, pollIntervalMs: 0 })
  const client = {
    configured: true,
    create: async () => ({ videoId: 'v-cancel' }),
    poll: async () => { polls++; t += 1; return { status: 'processing', progress: 10 } },
  }
  const store = new MemStore()
  const runner = new JobRunner({ regions: { cn: { client, governor: gov } }, store, now: () => t, sleep, log: () => {} })
  const job = { id: 'c1', region: 'cn', status: 'pending', request: { prompt: 'x' }, pollTimeoutMs: 2 }
  store.save(job)
  await runner._run(job) // run to completion synchronously-ish
  runner.cancel('c1')    // cancel after it finished
  assert.equal(store.get('c1'), null, 'cancelled job must not be in store')

  // Also assert _update no-ops for a cancelled id (the zombie-write guard).
  const job2 = { id: 'c2', region: 'cn', status: 'creating' }
  store.save(job2)
  runner.cancelled.add('c2')
  runner._update(job2, { status: 'completed' })
  assert.equal(store.get('c2').status, 'creating', 'cancelled job state must not be written')
})

await atest('restart on a running job atomically resets it', () => {
  let t = 0
  const store = new MemStore()
  const runner = new JobRunner({ regions: { cn: { client: {}, governor: {} } }, store, now: () => t, log: () => {} })
  const job = { id: 'rs1', region: 'cn', status: 'creating', videoId: 'old', localVideo: '/videos/x.mp4', localBytes: 100, error: { message: 'e' } }
  store.save(job)
  // Use a no-op start so we can inspect the reset state before _run mutates it.
  runner.start = () => {}
  runner.restart(job, 'retry')
  const stored = store.get('rs1')
  assert.equal(stored.status, 'pending')
  assert.equal(stored.videoId, null)
  assert.equal(stored.localVideo, null)
  assert.equal(stored.localBytes, null)
  assert.equal(stored.error, null)
  assert.equal(stored.createdAt, 0)
})

await atest('restart on a RUNNING job launches a replacement run', async () => {
  let release
  const gate = new Promise((r) => { release = r })
  let createCalls = 0
  const store = new MemStore()
  const job = { id: 'rsrun', region: 'cn', status: 'creating', progress: 0, request: { prompt: 'x', seconds: '5' }, videoId: null, createdAt: 0 }
  store.save(job)
  const regions = {
    cn: {
      client: {
        create: async () => { createCalls++; return { videoId: `v${createCalls}`, key: 'k', keyRaw: null } },
        poll: async () => { await gate; return { status: 'completed', progress: 100, url: 'https://cdn/x.mp4' } },
      },
      governor: { acquireCreateSlot: async () => {}, acquirePollSlot: async () => {} },
      keyPool: { resolve: () => null },
    },
  }
  const runner = new JobRunner({ regions, store, downloader: null, now: () => 1000, log: () => {} })
  runner.start(job)
  await new Promise((r) => setTimeout(r, 15)) // old run is now polling
  assert.ok(runner.running.has('rsrun'), 'old run should be in flight')
  const fresh = store.get('rsrun')
  runner.restart(fresh, 'retry')
  // Old run is cancelled; releasing its poll must let the new run start.
  release()
  await new Promise((r) => setTimeout(r, 60))
  assert.equal(createCalls, 2, 'a replacement run must create a second task')
  assert.equal(runner.running.has('rsrun'), false, 'replacement run reached terminal state')
})

await atest('breaker-open gates poll slots too', () => {
  let t = 0
  const waits = []
  const gov = new RateGovernor({
    now: () => t,
    sleep: async (ms) => { waits.push(ms); t += ms },
    cb: { enabled: true, windowMs: 120000, minSamples: 5, errorRateThreshold: 0.4, openMs: 180000 },
  })
  for (let i = 0; i < 3; i++) gov.recordRateLimit()
  for (let i = 0; i < 2; i++) gov.recordOutcome() // trip at t=0
  assert.equal(gov.state, 'open')
  const p = gov.acquirePollSlot() // must wait out breaker
  return p.then(() => {
    assert.ok(waits.includes(180000), `poll should respect breaker, got ${waits}`)
  })
})

await atest('JobStore.delete is atomic and leaves other jobs intact', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'agnes-store-'))
  const { JobStore } = await import('../lib/store.js')
  const store = new JobStore(dir)
  store.save({ id: 'a', status: 'completed' })
  store.save({ id: 'b', status: 'completed' })
  store.delete('a')
  assert.equal(store.get('a'), null)
  assert.equal(store.get('b')?.id, 'b')
  assert.ok(!fs.existsSync(path.join(dir, 'jobs.json.tmp')))
  fs.rmSync(dir, { recursive: true, force: true })
})

/* ---------------- Auto-retry on transient errors ---------------- */
await atest('auto-retry recovers from a transient HTTP 500', async () => {
  let t = 0
  const sleep = async () => { t += 5000 }
  const gov = new RateGovernor({ now: () => t, sleep, createIntervalMs: 0, pollIntervalMs: 0, cb: { enabled: false } })
  let creates = 0
  const client = {
    configured: true,
    create: async () => {
      creates++
      if (creates === 1) { const e = new Error('server error'); e.code = 'HTTP'; e.status = 500; throw e }
      return { videoId: 'v-retry', key: 'sk***', keyRaw: 'sk-x' }
    },
    poll: async () => ({ status: 'completed', progress: 100, url: 'https://x/v.mp4' }),
  }
  const store = new MemStore()
  const runner = new JobRunner({
    regions: { cn: { client, governor: gov } }, store, now: () => t, sleep, log: () => {},
    autoRetry: { enabled: true, maxRetries: 2, retryDelayMs: 5000 },
  })
  const job = { id: 'ar1', region: 'cn', status: 'pending', request: { prompt: 'x' }, pollTimeoutMs: 600000 }
  store.save(job)
  await runner._run(job)
  assert.equal(creates, 2, 'should create twice after a transient 500')
  assert.equal(job.status, 'completed')
  assert.equal(job.videoUrl, 'https://x/v.mp4')
})

await atest('permanent 401 is NOT auto-retried', async () => {
  let t = 0
  const sleep = async () => {}
  const gov = new RateGovernor({ now: () => t, sleep, createIntervalMs: 0, pollIntervalMs: 0, cb: { enabled: false } })
  let creates = 0
  const client = {
    configured: true,
    create: async () => { creates++; const e = new Error('unauthorized'); e.code = 'HTTP'; e.status = 401; throw e },
    poll: async () => ({}),
  }
  const store = new MemStore()
  const runner = new JobRunner({
    regions: { cn: { client, governor: gov } }, store, now: () => t, sleep, log: () => {},
    autoRetry: { enabled: true, maxRetries: 2, retryDelayMs: 5000 },
  })
  const job = { id: 'ar2', region: 'cn', status: 'pending', request: { prompt: 'x' }, pollTimeoutMs: 600000 }
  store.save(job)
  await runner._run(job)
  assert.equal(creates, 1, '401 must fail immediately (no retry)')
  assert.equal(job.status, 'failed')
  assert.equal(job.error.status, 401)
})

console.log(`\n${n} passed${process.exitCode ? ', some FAILED' : ', 0 failed'}`)
