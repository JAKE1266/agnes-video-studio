/**
 * End-to-end with MOCK fetch (no real key/network). Verifies:
 *   - create -> poll(processing) -> poll(completed) with URL, per region
 *   - 429 -> 60s penalty -> retry -> complete
 *   - circuit breaker opens and blocks ONLY the affected region
 */
import assert from 'node:assert/strict'
import { RateGovernor } from '../lib/breaker.js'
import { AgnesClient } from '../lib/agnes-client.js'
import { JobRunner } from '../lib/runner.js'

class MemStore {
  constructor() { this.jobs = [] }
  all() { return this.jobs }
  get(id) { return this.jobs.find((j) => j.id === id) ?? null }
  save(job) {
    const i = this.jobs.findIndex((j) => j.id === job.id)
    if (i >= 0) this.jobs[i] = job; else this.jobs.push(job)
    return job
  }
}

let t = 0
const waits = []
const sleep = async (ms) => { waits.push(ms); t += ms }

function makeRegion(fetchImpl, cb = {}, apiKey = 'fake-key') {
  const governor = new RateGovernor({
    createIntervalMs: 4000, penaltyMs: 60000, pollIntervalMs: 20000,
    cb: { enabled: true, windowMs: 120000, minSamples: 5, errorRateThreshold: 0.4, openMs: 180000, ...cb },
    now: () => t, sleep,
  })
  const client = new AgnesClient({ apiKey, baseUrl: 'https://api.test', model: 'agnes-video-2.5-flash', governor, fetchImpl })
  return { governor, client }
}

function makeSetup(fetchCn, fetchIntl = fetchCn) {
  const store = new MemStore()
  const regions = {
    cn: makeRegion(fetchCn),
    intl: makeRegion(fetchIntl),
  }
  const runner = new JobRunner({ regions, store, now: () => t, sleep, log: () => {} })
  return { store, runner, regions }
}

function okResponse(body) { return { ok: true, status: 200, text: async () => JSON.stringify(body) } }
function limitedResponse() { return { ok: false, status: 429, text: async () => JSON.stringify({ detail: 'rate limited' }) } }

let n = 0
async function test(name, fn) {
  try { await fn(); console.log(`ok   ${name}`); n++ }
  catch (e) { console.error(`FAIL ${name}\n     ${e.stack}`); process.exitCode = 1 }
}

await test('happy path: create -> poll -> completed, routed by region', async () => {
  waits.length = 0; t = 0
  let cnCreate = 0, intlCreate = 0
  let cnPoll = 0, intlPoll = 0
  const fetchImpl = async (url) => {
    if (url.includes('/v1/videos')) {
      const isCn = url.includes('api.test-cn')
      if (isCn) cnCreate++; else intlCreate++
      return okResponse({ video_id: isCn ? 'v-cn' : 'v-intl' })
    }
    // First poll per region: processing; second: completed
    const isCn = url.includes('v-cn')
    const count = isCn ? ++cnPoll : ++intlPoll
    if (count === 1) return okResponse({ status: 'processing', progress: 30 })
    return okResponse({ status: 'completed', progress: 100, url: 'https://cdn.test/v.mp4' })
  }
  const { runner, regions } = makeSetup(fetchImpl)
  regions.cn.client.baseUrl = 'https://api.test-cn'
  regions.intl.client.baseUrl = 'https://api.test-intl'

  const cnJob = { id: 'j-cn', region: 'cn', status: 'pending', request: { prompt: '猫', seconds: '4', mode: 'text' }, pollTimeoutMs: 600000 }
  const intlJob = { id: 'j-intl', region: 'intl', status: 'pending', request: { prompt: 'cat', seconds: '5', mode: 'text' }, pollTimeoutMs: 600000 }
  await runner._run(cnJob)
  await runner._run(intlJob)
  assert.equal(cnJob.status, 'completed')
  assert.equal(intlJob.status, 'completed')
  assert.equal(cnCreate, 1, 'cn job must hit cn client only')
  assert.equal(intlCreate, 1, 'intl job must hit intl client only')
  // Each region: 2 polls; first immediate, second waits 20s (independent governors)
  assert.equal(waits.filter((w) => w === 20000).length, 2, `expected two 20s poll waits, got ${waits}`)
})

await test('a 429 on cn applies 60s penalty then retries and completes', async () => {
  waits.length = 0; t = 0
  let createCount = 0
  const fetchImpl = async (url) => {
    if (url.includes('/v1/videos')) {
      createCount++
      if (createCount === 1) return limitedResponse()
      return okResponse({ video_id: 'vid_2' })
    }
    return okResponse({ status: 'completed', progress: 100, url: 'https://cdn.test/v2.mp4' })
  }
  const { runner, regions } = makeSetup(fetchImpl)
  const job = { id: 'j2', region: 'cn', status: 'pending', request: { prompt: '雨夜', seconds: '5', mode: 'text' }, pollTimeoutMs: 600000 }
  await runner._run(job)
  assert.equal(job.status, 'completed')
  assert.equal(createCount, 2)
  assert.ok(waits.includes(60000), `expected 60s penalty, got ${waits}`)
  assert.ok(regions.cn.governor.stats.rateLimited >= 1)
})

await test('breaker on cn blocks cn creates but NOT intl', async () => {
  waits.length = 0; t = 0
  const okFetch = async (url) => url.includes('/v1/videos')
    ? okResponse({ video_id: 'v' })
    : okResponse({ status: 'completed', progress: 100, url: 'https://cdn.test/x.mp4' })
  const { runner, regions } = makeSetup(okFetch)

  // Trip ONLY the cn governor
  const cnGov = regions.cn.governor
  for (let i = 0; i < 3; i++) cnGov.recordRateLimit()
  for (let i = 0; i < 2; i++) cnGov.recordOutcome() // 3/5 = 60% > 40%
  assert.equal(cnGov.state, 'open')
  assert.equal(regions.intl.governor.state, 'closed', 'intl breaker must stay closed')

  // cn job must wait out the breaker
  waits.length = 0
  const cnJob = { id: 'g-cn', region: 'cn', status: 'pending', request: { prompt: 'x', seconds: '4', mode: 'text' }, pollTimeoutMs: 600000 }
  await runner._run(cnJob)
  assert.ok(waits.includes(180000), `cn job should wait breaker, got ${waits}`)
  assert.equal(cnJob.status, 'completed')

  // intl job should NOT wait for the breaker
  waits.length = 0
  const intlJob = { id: 'g-intl', region: 'intl', status: 'pending', request: { prompt: 'x', seconds: '4', mode: 'text' }, pollTimeoutMs: 600000 }
  await runner._run(intlJob)
  assert.equal(intlJob.status, 'completed')
  assert.ok(!waits.includes(180000), `intl job must not wait cn breaker, got ${waits}`)
})

console.log(`\n${n} passed${process.exitCode ? ', some FAILED' : ', 0 failed'}`)
