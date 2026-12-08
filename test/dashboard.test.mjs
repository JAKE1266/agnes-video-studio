/** Tests for dashboard metrics aggregation and the runner metrics hook. */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { JobRunner } from '../lib/runner.js'
import { computeStats } from '../lib/stats.js'
import {
  initDashboardDataDir, getDashboardStats, recordVideoGeneration, recordVideoMerge,
  recordPromptOptimize, recordLlmUsage, getRecentJobs, getTemplates, saveTemplate, deleteTemplate,
} from '../lib/dashboard.js'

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

/* ---------------- dashboard: record* + aggregation fields ---------------- */
await atest('record* events feed all aggregation fields', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'agnes-dash3-'))
  initDashboardDataDir(dir)
  recordVideoGeneration({ status: 'completed', region: 'cn', durationMs: 4000, tokensUsed: 100, totalSeconds: 5 })
  recordVideoGeneration({ status: 'failed', region: 'cn', durationMs: 2000, error: { message: 'HTTP 500' } })
  recordVideoMerge({ storyId: 's1', region: 'cn', mergeDurationMs: 3000, shotsCount: 2 })
  recordPromptOptimize({ originalPrompt: 'a', optimizedPrompt: 'b', tokensSaved: 5, qualityScore: 1, usage: { prompt_tokens: 10, completion_tokens: 20, total_tokens: 30 } })
  recordLlmUsage({ region: 'cn', model: 'm', usage: { prompt_tokens: 5, completion_tokens: 5, total_tokens: 10 } })
  const s = getDashboardStats({ hours: 24 })
  assert.equal(s.totalJobs, 2)
  assert.equal(s.successCount, 1)
  assert.equal(s.failedCount, 1)
  assert.equal(s.successRate, 0.5)
  assert.equal(s.totalTokens, 140, '100 video + 30 optimize + 10 llm usage')
  assert.equal(s.avgDurationSec, 3, '(4000+2000)/2')
  assert.equal(s.avgMergeSec, 3, 'video_merge event')
  assert.deepEqual(s.byRegion, { cn: 2 })
  assert.equal(s.recentFailures.length, 1)
  assert.equal(s.recentFailures[0].error, 'HTTP 500')
  fs.rmSync(dir, { recursive: true, force: true })
})

await atest('getDashboardStats guards non-finite hours (no 500)', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'agnes-dash4-'))
  initDashboardDataDir(dir)
  recordVideoGeneration({ status: 'completed', region: 'cn', durationMs: 1000 })
  for (const hours of [Infinity, -1, NaN, 1e308]) {
    const s = getDashboardStats({ hours })
    assert.ok(Array.isArray(s.timeline) && s.timeline.length >= 1, `hours=${hours} must not throw`)
    assert.ok(s.timeline.every((b) => Number.isFinite(b.total)))
  }
  fs.rmSync(dir, { recursive: true, force: true })
})

await atest('getDashboardStats clamps events stamped past the window edge into the newest bucket', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'agnes-dash7-'))
  initDashboardDataDir(dir)
  // Regression: `since` is captured inside getDashboardStats, but recordMetric
  // stamps events with its own Date.now(). An event stamped >=1ms after `since`
  // yields idx === bucketCount and used to be dropped, so the buckets summed to
  // fewer than totalJobs. CI saw 2 !== 3 here while local runs happened to pass.
  const now = Date.now()
  const events = [
    { type: 'video_generation', status: 'completed', region: 'cn', durationMs: 1000, timestamp: now },
    { type: 'video_generation', status: 'completed', region: 'intl', durationMs: 2000, timestamp: now + 1 },
    { type: 'video_generation', status: 'failed', region: 'cn', durationMs: 500, timestamp: now + 2 },
  ]
  fs.writeFileSync(path.join(dir, 'metrics.json'), JSON.stringify(events))
  const s = getDashboardStats({ hours: 24 })
  assert.equal(s.totalJobs, 3)
  assert.equal(s.timeline.reduce((a, b) => a + b.total, 0), 3, 'every counted job must land in a bucket')
  assert.equal(s.timeline.reduce((a, b) => a + b.success, 0), 2)
  assert.equal(s.timeline.reduce((a, b) => a + b.failed, 0), 1)
  fs.rmSync(dir, { recursive: true, force: true })
})

await atest('getRecentJobs sorts by time and respects limit', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'agnes-dash5-'))
  initDashboardDataDir(dir)
  const now = Date.now()
  for (let i = 0; i < 5; i++) {
    recordVideoGeneration({ status: 'completed', region: 'cn', durationMs: 1000, storyId: `s${i}`, tokensUsed: i * 10 })
  }
  const recent = getRecentJobs({ limit: 3 })
  assert.equal(recent.length, 3)
  assert.ok(recent.every((j, i) => i === 0 || recent[i - 1].time >= j.time), 'sorted newest first')
  fs.rmSync(dir, { recursive: true, force: true })
})

await atest('template CRUD: upsert by id, category filter, delete', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'agnes-dash6-'))
  initDashboardDataDir(dir)
  const t1 = saveTemplate({ id: 'tpl_a', name: 'A', category: 'style', prompt: 'p1', tagsZh: ['x'] })
  assert.equal(t1.id, 'tpl_a')
  saveTemplate({ id: 'tpl_a', name: 'A2', category: 'style', prompt: 'p2' }) // upsert
  saveTemplate({ id: 'tpl_b', name: 'B', category: 'music_mv', prompt: 'p3' })
  const all = getTemplates()
  assert.equal(all.length, 2, 'upsert must not duplicate')
  assert.equal(all.find((t) => t.id === 'tpl_a').name, 'A2')
  assert.equal(getTemplates({ category: 'music_mv' }).length, 1)
  deleteTemplate('tpl_a')
  assert.equal(getTemplates().length, 1)
  fs.rmSync(dir, { recursive: true, force: true })
})

console.log(`\n${n} passed`)
