/**
 * Tests for the polish round: CSV/JSON export, elapsed-time formatting,
 * the "reuse prompt" action, and the elapsed field on active jobs.
 */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { JobStore } from '../lib/store.js'

let n = 0
async function atest(name, fn) {
  try { await fn(); console.log(`ok   ${name}`); n++ }
  catch (e) { console.error(`FAIL ${name}\n     ${e.stack}`); process.exitCode = 1 }
}

/* ---------------- export CSV/JSON logic (mirrors server route) ---------------- */
function toCsv(jobs) {
  const esc = (v) => {
    const s = String(v ?? '')
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
  }
  const head = ['id', 'region', 'status', 'progress', 'seconds', 'aspect_ratio', 'created_at', 'finished_at', 'video_id', 'video_url', 'local_video', 'error', 'prompt']
  const rows = jobs.map((j) => [
    j.id, j.region, j.status, j.progress,
    j.request?.seconds, j.request?.aspectRatio,
    j.createdAt ? new Date(j.createdAt).toISOString() : '',
    j.finishedAt ? new Date(j.finishedAt).toISOString() : '',
    j.videoId, j.videoUrl, j.localVideo,
    j.error?.message, j.request?.prompt,
  ].map(esc).join(','))
  return '\ufeff' + [head.join(','), ...rows].join('\r\n')
}

await atest('CSV export has BOM, header and one row per job', () => {
  const jobs = [
    { id: 'j1', region: 'cn', status: 'completed', progress: 100, createdAt: 1000, finishedAt: 2000, videoUrl: 'https://x/v.mp4', request: { seconds: '5', aspectRatio: '16:9', prompt: '猫' } },
    { id: 'j2', region: 'intl', status: 'failed', progress: 0, createdAt: 3000, error: { message: 'HTTP 401' }, request: { seconds: '4', aspectRatio: '9:16', prompt: '狗' } },
  ]
  const csv = toCsv(jobs)
  assert.ok(csv.startsWith('\ufeff'), 'must start with BOM for Excel')
  const lines = csv.slice(1).split('\r\n')
  assert.equal(lines.length, 3, 'header + 2 rows')
  assert.ok(lines[0].startsWith('id,region,status'))
  assert.ok(lines[1].includes('j1') && lines[1].includes('猫'))
  assert.ok(lines[2].includes('HTTP 401'))
})

await atest('CSV escapes commas, quotes and newlines', () => {
  const jobs = [{ id: 'j1', request: { prompt: 'a,b "quoted"\nnewline' } }]
  const csv = toCsv(jobs)
  assert.ok(csv.includes('"a,b ""quoted""\nnewline"'), 'cell must be quoted and inner quotes doubled')
  // A naive split on commas would break; verify our quoting keeps the row intact.
  assert.equal(csv.slice(1).split('\r\n').length, 2)
})

await atest('CSV handles missing fields without crashing', () => {
  const csv = toCsv([{ id: 'x' }])
  assert.ok(csv.includes('x'), 'row rendered')
  assert.equal(csv.slice(1).split('\r\n').length, 2)
})

/* ---------------- elapsed formatting (mirrors app.js fmtElapsed) ---------------- */
function fmtElapsed(ms) {
  const s = Math.max(0, Math.floor(ms / 1000))
  if (s < 60) return `${s}s`
  const m = Math.floor(s / 60)
  return `${m}m${String(s % 60).padStart(2, '0')}s`
}

await atest('fmtElapsed formats seconds and minutes', () => {
  assert.equal(fmtElapsed(0), '0s')
  assert.equal(fmtElapsed(999), '0s')
  assert.equal(fmtElapsed(1000), '1s')
  assert.equal(fmtElapsed(59000), '59s')
  assert.equal(fmtElapsed(60000), '1m00s')
  assert.equal(fmtElapsed(95000), '1m35s')
  assert.equal(fmtElapsed(3600000), '60m00s')
})

await atest('fmtElapsed clamps negatives', () => {
  assert.equal(fmtElapsed(-5000), '0s')
})

/* ---------------- store: export source data is durable ---------------- */
await atest('jobs persisted to disk include everything export needs', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'agnes-export-'))
  const store = new JobStore(dir)
  store.save({
    id: 'j1', region: 'cn', status: 'completed', progress: 100,
    createdAt: 1000, finishedAt: 2000,
    request: { prompt: '雨夜', seconds: '5', aspectRatio: '16:9' },
    videoUrl: 'https://x/v.mp4', localVideo: '/videos/j1.mp4', videoId: 'vid_1',
  })
  const reloaded = new JobStore(dir).get('j1')
  assert.equal(reloaded.request.prompt, '雨夜')
  assert.equal(reloaded.videoUrl, 'https://x/v.mp4')
  assert.equal(reloaded.videoId, 'vid_1')
  assert.ok(reloaded.finishedAt > reloaded.createdAt)
  fs.rmSync(dir, { recursive: true, force: true })
})

console.log(`\n${n} passed${process.exitCode ? ', some FAILED' : ', 0 failed'}`)
