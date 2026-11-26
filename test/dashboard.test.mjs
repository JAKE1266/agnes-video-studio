/** Tests for dashboard metrics aggregation and the runner metrics hook. */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { JobRunner } from '../lib/runner.js'
import { computeStats } from '../lib/stats.js'
import { initDashboardDataDir, getDashboardStats, recordVideoGeneration } from '../lib/dashboard.js'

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

/* ---------------- stats: ACTIVE states ---------------- */
test('computeStats counts all in-flight states as active', () => {
  const jobs = [
    { id: '1', status: 'completed', createdAt: 0, finishedAt: 1000, request: { seconds: '5' } },
    { id: '2', status: 'failed', createdAt: 0, finishedAt: 1000 },
    { id: '3', status: 'pending', createdAt: 0 },
    { id: '4', status: 'creating', createdAt: 0 },
    { id: '5', status: 'queued', createdAt: 0 },
    { id: '6', status: 'processing', createdAt: 0 },
    { id: '7', status: 'in_progress', createdAt: 0 },
    { id: '8', status: 'running', createdAt: 0 },
  ]
  const s = computeStats(jobs, 2000)
  assert.equal(s.active, 6, 'pending/creating/queued/processing/in_progress/running all active')
  assert.equal(s.completed, 1)
  assert.equal(s.failed, 1)
})

/* ---------------- runner onFinish hook ---------------- */
await atest('runner calls onFinish once with completed status', async () => {
  const store = new MemStore()
  const job = {
    id: 'j1', region: 'cn', status: 'pending', progress: 0,
    request: { prompt: 'x', seconds: '5' }, createdAt: 0,
    storyId: 'story_1', shotN: 2,
  }
  store.save(job)
  const regions = {
    cn: {
      client: {
        create: async () => ({ videoId: 'v1', key: 'sk-x...z', keyRaw: 'sk-real' }),
        poll: async () => ({ status: 'completed', progress: 100, url: 'https://cdn/x.mp4' }),
      },
      governor: { acquireCreateSlot: async () => {}, acquirePollSlot: async () => {} },
      keyPool: { resolve: () => null },
    },
  }
  const finished = []
  const runner = new JobRunner({
    regions, store, downloader: null,
    now: () => 1000,
    onFinish: (info) => finished.push(info),
  })
  runner.start(job)
  await new Promise((r) => setTimeout(r, 60))
  assert.equal(finished.length, 1, 'onFinish called exactly once')
  assert.equal(finished[0].status, 'completed')
  assert.equal(finished[0].storyId, 'story_1')
  assert.equal(finished[0].shotN, 2)
  assert.equal(finished[0].region, 'cn')
  assert.equal(finished[0].totalSeconds, 5)
})

await atest('runner onFinish is optional and never crashes the run', async () => {
  const store = new MemStore()
  const job = { id: 'j2', region: 'cn', status: 'pending', progress: 0, request: {}, createdAt: 0 }
  store.save(job)
  const regions = {
    cn: {
      client: {
        create: async () => ({ videoId: 'v2', key: 'k', keyRaw: null }),
        poll: async () => ({ status: 'failed', error: 'boom' }),
      },
      governor: { acquireCreateSlot: async () => {}, acquirePollSlot: async () => {} },
      keyPool: { resolve: () => null },
    },
  }
  const runner = new JobRunner({ regions, store, downloader: null, now: () => 1000, onFinish: () => { throw new Error('hook exploded') } })
  runner.start(job)
  await new Promise((r) => setTimeout(r, 60))
  assert.equal(store.get('j2').status, 'failed', 'job still marked failed despite hook throwing')
})

/* ---------------- dashboard: 24h timeline buckets ---------------- */
await atest('getDashboardStats builds 24 hourly buckets from metrics', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'agnes-dash-'))
  initDashboardDataDir(dir) // isolate: metrics must NOT touch the real data dir
  recordVideoGeneration({ status: 'completed', region: 'cn', durationMs: 1000 })
  recordVideoGeneration({ status: 'completed', region: 'intl', durationMs: 2000 })
  recordVideoGeneration({ status: 'failed', region: 'cn', durationMs: 500, error: { message: 'HTTP 429' } })
  const s = getDashboardStats({ hours: 24 })
  assert.equal(s.totalJobs, 3)
  assert.equal(s.successCount, 2)
  assert.equal(s.failedCount, 1)
  assert.ok(Array.isArray(s.timeline) && s.timeline.length === 24, `timeline.length=${s.timeline?.length}`)
  const sum = s.timeline.reduce((a, b) => a + b.total, 0)
  assert.equal(sum, 3, 'all buckets together must count every job')
  const last = s.timeline[s.timeline.length - 1]
  assert.equal(last.total, 3)
  assert.equal(last.success, 2)
  assert.equal(last.failed, 1)
  assert.match(last.hour, /^\d{2}:00$/)
  fs.rmSync(dir, { recursive: true, force: true })
})

await atest('timeline buckets stay stable when data dir is overridden', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'agnes-dash2-'))
  const before = getDashboardStats({ hours: 24 }).totalJobs
  initDashboardDataDir(dir)
  const after = getDashboardStats({ hours: 24 }).totalJobs
  assert.equal(after, 0, 'fresh data dir starts at zero')
  assert.ok(before >= 0)
  fs.rmSync(dir, { recursive: true, force: true })
})

console.log(`\n${n} passed`)
