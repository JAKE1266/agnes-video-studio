/** Tests for the story workflow: storyboard parsing, ZIP writer, workflow state. */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { extractJson, normalizeStoryboard, buildDecomposeRequest } from '../lib/storyboard.js'
import { buildZip, crc32, zipStoryVideos } from '../lib/zip.js'
import { StoryStore } from '../lib/story-store.js'
import { WorkflowRunner } from '../lib/workflow.js'

let n = 0
async function atest(name, fn) {
  try { await fn(); console.log(`ok   ${name}`); n++ }
  catch (e) { console.error(`FAIL ${name}\n     ${e.stack}`); process.exitCode = 1 }
}

/* ---------------- JSON extraction ---------------- */
await atest('extractJson handles plain JSON', () => {
  const r = extractJson('{"title":"x","shots":[{"prompt":"a"}]}')
  assert.equal(r.title, 'x')
  assert.equal(r.shots.length, 1)
})

await atest('extractJson strips code fences', () => {
  const r = extractJson('```json\n{"title":"y","shots":[]}\n```')
  assert.equal(r.title, 'y')
})

await atest('extractJson ignores surrounding prose', () => {
  const r = extractJson('好的，这是分镜：\n{"title":"z","shots":[{"prompt":"p"}]}\n希望有帮助！')
  assert.equal(r.title, 'z')
})

await atest('extractJson tolerates braces inside strings', () => {
  const r = extractJson('{"title":"a{b}c","shots":[{"prompt":"x}y"}]}')
  assert.equal(r.title, 'a{b}c')
  assert.equal(r.shots[0].prompt, 'x}y')
})

await atest('extractJson returns null on garbage', () => {
  assert.equal(extractJson('完全不是 JSON'), null)
  assert.equal(extractJson('{"broken": '), null)
})

/* ---------------- storyboard normalization ---------------- */
await atest('normalizeStoryboard renumbers and clamps seconds', () => {
  const r = normalizeStoryboard({
    title: '测试故事',
    shots: [
      { prompt: '镜头一', seconds: '3' },   // too short -> 4
      { prompt: '镜头二', seconds: '99' },  // too long -> 12
      { prompt: '镜头三', seconds: 'abc' }, // invalid -> 5
    ],
  })
  assert.equal(r.title, '测试故事')
  assert.deepEqual(r.shots.map((s) => s.n), [1, 2, 3])
  assert.deepEqual(r.shots.map((s) => s.seconds), ['4', '12', '5'])
})

await atest('normalizeStoryboard drops empty prompts', () => {
  const r = normalizeStoryboard({ shots: [{ prompt: 'ok' }, { prompt: '   ' }, { prompt: 'ok2' }] })
  assert.equal(r.shots.length, 2)
  assert.deepEqual(r.shots.map((s) => s.n), [1, 2])
})

await atest('normalizeStoryboard caps shot count', () => {
  const shots = Array.from({ length: 20 }, (_, i) => ({ prompt: `p${i}` }))
  const r = normalizeStoryboard({ shots }, { maxShots: 5 })
  assert.equal(r.shots.length, 5)
})

await atest('normalizeStoryboard throws on bad shape', () => {
  assert.throws(() => normalizeStoryboard({ notShots: [] }), /分镜/)
  assert.throws(() => normalizeStoryboard({ shots: [{ prompt: '' }] }), /有效镜头/)
})

await atest('buildDecomposeRequest carries story and constraints', () => {
  const r = buildDecomposeRequest({ story: '一只猫的旅行', shotCount: 3, aspectRatio: '9:16', style: '水彩' })
  assert.ok(r.system.includes('JSON'))
  assert.ok(r.messages[0].content.includes('一只猫的旅行'))
  assert.ok(r.messages[0].content.includes('3 个'))
  assert.ok(r.messages[0].content.includes('9:16'))
  assert.ok(r.messages[0].content.includes('水彩'))
})

/* ---------------- ZIP writer ---------------- */
await atest('crc32 matches known values', () => {
  // Standard CRC-32 check value for "123456789".
  assert.equal(crc32(Buffer.from('123456789')), 0xcbf43926)
  assert.equal(crc32(Buffer.from('')), 0)
})

await atest('buildZip produces a valid archive structure', () => {
  const zip = buildZip([
    { name: 'a.txt', data: Buffer.from('hello') },
    { name: '中文.txt', data: Buffer.from('世界') },
  ])
  // Local file header signature at 0.
  assert.equal(zip.readUInt32LE(0), 0x04034b50)
  // End of central directory at the tail.
  const eocdAt = zip.length - 22
  assert.equal(zip.readUInt32LE(eocdAt), 0x06054b50)
  assert.equal(zip.readUInt16LE(eocdAt + 8), 2, 'two entries recorded')
  // Names are stored UTF-8 with the flag set.
  assert.ok(zip.includes(Buffer.from('a.txt')))
  assert.ok(zip.includes(Buffer.from('中文.txt', 'utf8')))
})

await atest('zipStoryVideos skips missing files and adds storyboard', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'agnes-zip-'))
  fs.writeFileSync(path.join(dir, 's1.mp4'), Buffer.from('fake-video-1'))
  const story = {
    title: '测试片',
    story: '一个故事',
    aspectRatio: '16:9',
    shots: [
      { n: 1, prompt: '镜头一', seconds: '5', localVideo: '/videos/s1.mp4' },
      { n: 2, prompt: '镜头二', seconds: '5', localVideo: '/videos/missing.mp4' },
    ],
  }
  const z = zipStoryVideos(story, dir)
  assert.ok(z)
  assert.ok(z.filename.endsWith('.zip'))
  assert.ok(z.buffer.length > 100)
  assert.ok(z.buffer.includes(Buffer.from('shot-01.mp4')))
  assert.ok(!z.buffer.includes(Buffer.from('shot-02.mp4')), 'missing file must be skipped')
  assert.ok(z.buffer.includes(Buffer.from('storyboard.txt')))
  fs.rmSync(dir, { recursive: true, force: true })
})

await atest('zipStoryVideos returns null when nothing is downloaded', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'agnes-zip-'))
  const z = zipStoryVideos({ title: 'x', shots: [{ n: 1, localVideo: null }] }, dir)
  assert.equal(z, null)
  fs.rmSync(dir, { recursive: true, force: true })
})

await atest('zipStoryVideos packs merged film, SRT and bgm when present', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'agnes-zip2-'))
  const media = fs.mkdtempSync(path.join(os.tmpdir(), 'agnes-zip2-media-'))
  fs.writeFileSync(path.join(dir, 's1.mp4'), Buffer.from('fake-shot'))
  fs.writeFileSync(path.join(dir, 'story_smoke.mp4'), Buffer.from('fake-merged'))
  fs.writeFileSync(path.join(media, 'bgm.m4a'), Buffer.from('fake-bgm'))
  const story = {
    title: '成片打包',
    story: '一个故事',
    aspectRatio: '16:9',
    mergedVideo: '/videos/story_smoke.mp4',
    audio: '/media/bgm.m4a',
    shotDurations: [4.2],
    shots: [
      { n: 1, prompt: '她说: <d>[Chinese] 你好</d>', seconds: '5', localVideo: '/videos/s1.mp4' },
    ],
  }
  const z = zipStoryVideos(story, dir, media)
  assert.ok(z)
  const names = ['shot-01.mp4', 'merged.mp4', 'subtitle.srt', 'bgm.m4a', 'storyboard.txt']
  for (const name of names) {
    assert.ok(z.buffer.includes(Buffer.from(name)), `ZIP 应包含 ${name}`)
  }
  // SRT timing uses the measured 4.2s duration, not the requested 5s.
  assert.ok(z.buffer.includes(Buffer.from('00:00:04,200', 'utf8')), 'SRT 用实测时长')
  fs.rmSync(dir, { recursive: true, force: true })
  fs.rmSync(media, { recursive: true, force: true })
})

/* ---------------- story store ---------------- */
await atest('story store round-trips and deletes', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'agnes-story-'))
  const st = new StoryStore(dir)
  st.save({ id: 's1', title: 'A', shots: [], status: 'ready' })
  st.save({ id: 's2', title: 'B', shots: [], status: 'draft' })
  assert.equal(st.all().length, 2)
  assert.equal(st.all()[0].id, 's2', 'newest first')
  assert.equal(st.get('s1').title, 'A')
  st.delete('s1')
  assert.equal(st.get('s1'), null)
  fs.rmSync(dir, { recursive: true, force: true })
})

await atest('story store backs up a corrupt file', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'agnes-story-'))
  fs.writeFileSync(path.join(dir, 'stories.json'), '{bad', 'utf8')
  const st = new StoryStore(dir)
  assert.deepEqual(st.all(), [])
  assert.ok(fs.readdirSync(dir).some((f) => f.includes('corrupt')))
  fs.rmSync(dir, { recursive: true, force: true })
})

/* ---------------- workflow runner ---------------- */
class MemStories {
  constructor() { this.list = [] }
  all() { return this.list }
  get(id) { return this.list.find((s) => s.id === id) ?? null }
  save(s) { const i = this.list.findIndex((x) => x.id === s.id); if (i >= 0) this.list[i] = s; else this.list.push(s); s.updatedAt = Date.now(); return s }
  delete(id) { this.list = this.list.filter((s) => s.id !== id) }
}
class MemJobs {
  constructor() { this.jobs = [] }
  all() { return this.jobs }
  get(id) { return this.jobs.find((j) => j.id === id) ?? null }
  save(j) { const i = this.jobs.findIndex((x) => x.id === j.id); if (i >= 0) this.jobs[i] = j; else this.jobs.push(j); return j }
  delete(id) { this.jobs = this.jobs.filter((j) => j.id !== id) }
}

function makeWorkflow({ autoComplete = true } = {}) {
  const stories = new MemStories()
  const store = new MemJobs()
  let jobSeq = 0
  let clock = 0
  const createJob = (regionKey, body) => {
    const job = { id: `job_${++jobSeq}`, region: regionKey, status: autoComplete ? 'completed' : 'queued', progress: autoComplete ? 100 : 0, request: body, videoUrl: autoComplete ? `https://x/${jobSeq}.mp4` : null, localVideo: autoComplete ? `/videos/${jobSeq}.mp4` : null }
    store.save(job)
    return { job }
  }
  const wf = new WorkflowRunner({
    stories, store, runner: {}, createJob,
    // Fake clock that advances on every sleep so _waitJob can reach its
    // deadline instead of spinning forever with an instant sleep.
    now: () => clock,
    sleep: async (ms) => { clock += ms },
    log: () => {},
  })
  return { wf, stories, store }
}

await atest('workflow generates each shot sequentially and completes', async () => {
  const { wf, stories, store } = makeWorkflow({ autoComplete: true })
  const story = {
    id: 's1', region: 'cn', aspectRatio: '16:9', status: 'ready',
    shots: [
      { n: 1, prompt: 'a', seconds: '5', jobId: null, status: 'pending' },
      { n: 2, prompt: 'b', seconds: '5', jobId: null, status: 'pending' },
    ],
  }
  stories.save(story)
  await wf._run(story)
  assert.equal(story.status, 'completed')
  assert.equal(story.shots.every((s) => s.status === 'completed'), true)
  assert.equal(store.all().length, 2, 'one job per shot')
  assert.ok(story.shots[0].localVideo, 'local video mirrored onto shot')
})

await atest('workflow skips already-completed shots on rerun', async () => {
  const { wf, stories, store } = makeWorkflow({ autoComplete: true })
  const story = {
    id: 's2', region: 'cn', status: 'ready',
    shots: [
      { n: 1, prompt: 'a', seconds: '5', jobId: 'old', status: 'completed', localVideo: '/videos/old.mp4' },
      { n: 2, prompt: 'b', seconds: '5', jobId: null, status: 'pending' },
    ],
  }
  store.save({ id: 'old', status: 'completed', localVideo: '/videos/old.mp4' })
  stories.save(story)
  await wf._run(story)
  assert.equal(store.all().filter((j) => j.id !== 'old').length, 1, 'only the pending shot creates a job')
})

await atest('workflow honours cancellation and marks paused', async () => {
  const stories = new MemStories()
  const store = new MemJobs()
  let clock = 0
  let seq = 0
  const createJob = () => {
    const job = { id: `j${++seq}`, status: 'queued', progress: 0 }
    store.save(job)
    return { job }
  }
  const wf = new WorkflowRunner({
    stories, store, runner: {}, createJob,
    now: () => clock,
    sleep: async (ms) => { clock += ms },
    log: () => {},
  })
  const story = {
    id: 's3', region: 'cn', status: 'ready',
    shots: [
      { n: 1, prompt: 'a', seconds: '5', jobId: null, status: 'pending' },
      { n: 2, prompt: 'b', seconds: '5', jobId: null, status: 'pending' },
    ],
  }
  stories.save(story)
  const p = wf._run(story)
  wf.cancel('s3')   // cancel while the first shot is being awaited
  await p
  assert.equal(story.status, 'paused')
})

await atest('workflow marks failed when a shot fails', async () => {
  const stories = new MemStories()
  const store = new MemJobs()
  const createJob = () => ({ error: '该站点未配置 Key' })
  const wf = new WorkflowRunner({ stories, store, runner: {}, createJob, sleep: async () => {}, log: () => {} })
  const story = { id: 's4', region: 'cn', status: 'ready', shots: [{ n: 1, prompt: 'a', seconds: '5', status: 'pending' }] }
  stories.save(story)
  await wf._run(story)
  assert.equal(story.shots[0].status, 'failed')
  assert.equal(story.status, 'failed')
  assert.ok(story.shots[0].error.includes('未配置'))
})

await atest('cancel on idle story does not permanently block start', async () => {
  const stories = new MemStories()
  const store = new MemJobs()
  const wf = new WorkflowRunner({
    stories, store, runner: {},
    createJob: () => ({ error: 'no key' }), // fails fast so _run ends immediately
    sleep: async () => {}, log: () => {},
  })
  wf.cancel('idle1') // cancel while NOT running
  assert.equal(wf.isRunning('idle1'), false, 'idle cancel must not create a running tombstone')
  const story = { id: 'idle1', region: 'cn', status: 'ready', shots: [{ n: 1, prompt: 'a', seconds: '5', status: 'pending' }] }
  stories.save(story)
  const started = wf.start(story)
  assert.equal(started, false, 'idle cancel intent means start is refused once')
  // Second start (intent consumed) must work.
  story.status = 'ready'
  story.shots[0].status = 'pending'
  assert.equal(wf.start(story), true, 'a later start must not be blocked by stale cancel')
  wf.cancel('idle1')
})

await atest('deleted story is not resurrected by a winding-down run', async () => {
  const stories = new MemStories()
  const store = new MemJobs()
  let clock = 0
  const createJob = () => {
    const job = { id: 'jd', status: 'queued', progress: 0 }
    store.save(job)
    return { job }
  }
  const wf = new WorkflowRunner({
    stories, store, runner: {}, createJob,
    now: () => clock,
    sleep: async () => { clock += 1000 },
    log: () => {},
  })
  const story = { id: 'del1', region: 'cn', status: 'ready', shots: [{ n: 1, prompt: 'a', seconds: '5', status: 'pending' }] }
  stories.save(story)
  const p = wf._run(story)
  await new Promise((r) => setTimeout(r, 0)) // let first shot create job + enter wait
  wf.markDeleted('del1')
  stories.delete('del1')
  // Advance clock past timeout so _waitJob returns.
  clock += 1000000
  await p
  assert.equal(stories.get('del1'), null, 'deleted story must stay deleted')
})

await atest('poll timeout marks shot failed, not ready', async () => {
  const stories = new MemStories()
  const store = new MemJobs()
  let clock = 0
  const job = { id: 'jt', status: 'queued', progress: 0 }
  store.save(job)
  const wf = new WorkflowRunner({
    stories, store, runner: {}, createJob: () => ({ job }),
    now: () => clock,
    sleep: async () => { clock += 1000 },
    log: () => {},
  })
  const story = { id: 'to1', region: 'cn', status: 'ready', shots: [{ n: 1, prompt: 'a', seconds: '5', status: 'pending' }] }
  stories.save(story)
  const p = wf._run(story)
  clock += 1000000 // force timeout
  await p
  assert.equal(story.shots[0].status, 'failed')
  assert.ok(String(story.shots[0].error).includes('超时'))
  assert.equal(story.status, 'failed')
})

await atest('a job deleted mid-run fails the shot (no stuck queued)', async () => {
  const stories = new MemStories()
  const store = new MemJobs()
  const job = { id: 'gone', status: 'queued', progress: 0 }
  store.save(job)
  let ticks = 0
  const wf = new WorkflowRunner({
    stories, store, runner: {}, createJob: () => ({ job }),
    now: () => ticks,
    sleep: async () => { ticks += 1000; store.delete('gone') }, // job vanishes during wait
    log: () => {},
  })
  const story = { id: 'gone1', region: 'cn', status: 'ready', shots: [{ n: 1, prompt: 'a', seconds: '5', status: 'pending', jobId: 'gone' }] }
  stories.save(story)
  await wf._run(story)
  assert.equal(story.shots[0].status, 'failed')
  assert.ok(String(story.shots[0].error).includes('丢失'), `error=${story.shots[0].error}`)
  assert.equal(story.status, 'failed')
})

await atest('idle markDeleted does not pollute the deleted set', async () => {
  const stories = new MemStories()
  const wf = new WorkflowRunner({ stories, store: new MemJobs(), runner: {}, createJob: () => ({ error: 'x' }), sleep: async () => {}, log: () => {} })
  wf.markDeleted('never-started') // idle: must not add to `deleted`
  assert.equal(wf.deleted.has('never-started'), false, 'idle deletion must not leak into deleted set')
})

console.log(`\n${n} passed${process.exitCode ? ', some FAILED' : ', 0 failed'}`)
