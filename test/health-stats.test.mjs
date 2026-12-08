/** Tests for invalid-key handling and the stats aggregator. */
import assert from 'node:assert/strict'
import { KeyPool } from '../lib/keypool.js'
import { computeStats } from '../lib/stats.js'

let n = 0
function test(name, fn) {
  try { fn(); console.log(`ok   ${name}`); n++ }
  catch (e) { console.error(`FAIL ${name}\n     ${e.stack}`); process.exitCode = 1 }
}

/* ---------------- invalid keys ---------------- */
test('a 401-marked key is skipped by pick()', () => {
  let t = 0
  const p = new KeyPool({ keys: ['sk-bad', 'sk-good'], now: () => t })
  p.markInvalid('sk-bad', 401)
  const picked = [p.pick(), p.pick(), p.pick()]
  assert.ok(!picked.includes('sk-bad'), `bad key must be skipped, got ${picked}`)
  assert.ok(picked.every((k) => k === 'sk-good'))
})

test('invalid state survives ok(); only re-adding clears it', () => {
  let t = 0
  const p = new KeyPool({ keys: ['sk-x'], now: () => t })
  p.markInvalid('sk-x', 403)
  let snap = p.snapshot()[0]
  assert.equal(snap.invalid, true)
  assert.ok(snap.lastError.includes('403'))
  p.ok('sk-x') // a success from a concurrent request must NOT revive a dead key
  assert.equal(p.snapshot()[0].invalid, true, 'ok() must not revive an invalid key')
  // The documented recovery path is remove + re-add by the user.
  p.remove('sk-x')
  p.add('sk-x')
  const fresh = p.snapshot()[0]
  assert.equal(fresh.invalid, false)
  assert.equal(fresh.lastError, null)
})

test('all keys invalid still returns one so a real 401 surfaces', () => {
  let t = 0
  const p = new KeyPool({ keys: ['sk-a'], now: () => t })
  p.markInvalid('sk-a', 401)
  assert.equal(p.pick(), 'sk-a')
})

test('invalid keys do not block cooling logic for healthy keys', () => {
  let t = 0
  const p = new KeyPool({ keys: ['sk-bad', 'sk-1', 'sk-2'], cooldownMs: 1000, now: () => t })
  p.markInvalid('sk-bad')
  assert.equal(p.pick(), 'sk-1')
  p.cool('sk-1', 1000)
  assert.equal(p.pick(), 'sk-2')
})

/* ---------------- stats ---------------- */
test('stats counts statuses and success rate', () => {
  const now = 1_000_000
  const jobs = [
    { status: 'completed', region: 'cn', createdAt: now - 1000, finishedAt: now - 500, request: { seconds: '5' } },
    { status: 'completed', region: 'cn', createdAt: now - 2000, finishedAt: now - 1000, request: { seconds: '8' } },
    { status: 'failed', region: 'intl', createdAt: now - 3000, error: { code: 'HTTP', status: 401 } },
    { status: 'queued', region: 'cn', createdAt: now - 4000 },
  ]
  const s = computeStats(jobs, now)
  assert.equal(s.total, 4)
  assert.equal(s.completed, 2)
  assert.equal(s.failed, 1)
  assert.equal(s.active, 1)
  assert.equal(s.successRate, 2 / 3)
  assert.equal(s.totalSeconds, 13)
  assert.equal(s.byRegion.cn.total, 3)
  assert.equal(s.byRegion.intl.failed, 1)
  assert.equal(s.avgDurationMs, 750) // (500 + 1000) / 2
})

test('stats buckets failure reasons by http status', () => {
  const now = 1_000_000
  const jobs = [
    { status: 'failed', region: 'cn', createdAt: now, error: { code: 'HTTP', status: 401 } },
    { status: 'failed', region: 'cn', createdAt: now, error: { code: 'HTTP', status: 401 } },
    { status: 'failed', region: 'cn', createdAt: now, error: { code: 'TRANSPORT' } },
  ]
  const s = computeStats(jobs, now)
  assert.equal(s.failureReasons['HTTP 401'], 2)
  assert.equal(s.failureReasons.TRANSPORT, 1)
})

test('stats is safe on an empty list', () => {
  const s = computeStats([], 1000)
  assert.equal(s.total, 0)
  assert.equal(s.successRate, 0)
  assert.equal(s.avgDurationMs, 0)
  assert.deepEqual(s.failureReasons, {})
})

test('recent24h only counts jobs from the last day', () => {
  const now = 100 * 24 * 3600 * 1000
  const jobs = [
    { status: 'completed', region: 'cn', createdAt: now - 1000 },
    { status: 'completed', region: 'cn', createdAt: now - 2 * 24 * 3600 * 1000 },
  ]
  assert.equal(computeStats(jobs, now).recent24h, 1)
})

console.log(`\n${n} passed${process.exitCode ? ', some FAILED' : ', 0 failed'}`)
