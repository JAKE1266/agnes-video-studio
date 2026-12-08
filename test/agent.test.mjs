/** Tests for agent tools, the agent loop, and the chat store. */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { AGENT_TOOLS, executeTool } from '../lib/agent-tools.js'
import { runAgent } from '../lib/agent-loop.js'
import { ChatStore } from '../lib/chat-store.js'
import { lintPrompt } from '../lib/prompt-lint.js'

let n = 0
async function atest(name, fn) {
  try { await fn(); console.log(`ok   ${name}`); n++ }
  catch (e) { console.error(`FAIL ${name}\n     ${e.stack}`); process.exitCode = 1 }
}

const mkCtx = (over = {}) => ({
  regionKey: 'cn',
  regions: { cn: { client: { configured: true } } },
  createJob: () => ({ job: { id: 'job_1', status: 'pending' } }),
  lintPrompt,
  store: { all: () => [] },
  ...over,
})

await atest('tools are well-formed function schemas', () => {
  assert.equal(AGENT_TOOLS.length, 7)
  for (const t of AGENT_TOOLS) {
    assert.equal(t.type, 'function')
    assert.ok(t.function.name)
    assert.equal(typeof t.function.description, 'string')
    assert.equal(t.function.parameters.type, 'object')
  }
  const names = AGENT_TOOLS.map((t) => t.function.name)
  for (const need of ['generate_video', 'decompose_story', 'run_story', 'get_story', 'list_stories', 'lint_prompt', 'list_jobs']) {
    assert.ok(names.includes(need), `缺少工具 ${need}`)
  }
})

await atest('generate_video creates a job', async () => {
  const r = JSON.parse(await executeTool('generate_video', { prompt: '一只猫', seconds: '5' }, mkCtx()))
  assert.equal(r.ok, true)
  assert.equal(r.job_id, 'job_1')
})

await atest('generate_video validates seconds and missing key', async () => {
  const bad = JSON.parse(await executeTool('generate_video', { prompt: 'x', seconds: '99' }, mkCtx()))
  assert.ok(bad.error.includes('4–12'))
  const noKey = JSON.parse(await executeTool('generate_video', { prompt: 'x' }, mkCtx({
    regions: { cn: { client: { configured: false } } },
  })))
  assert.ok(noKey.error.includes('未配置'))
})

await atest('lint_prompt returns structural issues', async () => {
  const r = JSON.parse(await executeTool('lint_prompt', { prompt: '[Shot 1] hi' }, mkCtx()))
  // Missing fields are WARN-level, so ok stays true but issues are reported.
  assert.ok(r.issues.length > 0)
  assert.ok(r.issues.some((s) => s.includes('MISSING_FIELD')))
  assert.ok(r.warnings >= 3)
})

await atest('list_jobs filters and limits', async () => {
  const jobs = [
    { id: 'a', region: 'cn', status: 'completed', progress: 100, createdAt: 3, request: { prompt: 'p1' } },
    { id: 'b', region: 'cn', status: 'failed', progress: 0, createdAt: 2, request: { prompt: 'p2' } },
    { id: 'c', region: 'cn', status: 'completed', progress: 100, createdAt: 1, request: { prompt: 'p3' } },
  ]
  const ctx = mkCtx({ store: { all: () => jobs } })
  const all = JSON.parse(await executeTool('list_jobs', {}, ctx))
  assert.equal(all.count, 3)
  assert.equal(all.jobs[0].id, 'a', 'sorted newest first')
  const failed = JSON.parse(await executeTool('list_jobs', { status: 'failed' }, ctx))
  assert.equal(failed.count, 1)
  assert.equal(failed.jobs[0].id, 'b')
  const limited = JSON.parse(await executeTool('list_jobs', { limit: 1 }, ctx))
  assert.equal(limited.count, 1)
})

await atest('unknown tool returns an error string, not a throw', async () => {
  const r = JSON.parse(await executeTool('nope', {}, mkCtx()))
  assert.ok(r.error.includes('未知工具'))
})

/* ---------------- Agent loop ---------------- */
function fakeLlm(responses) {
  let i = 0
  return {
    chat: async () => responses[Math.min(i++, responses.length - 1)],
  }
}

await atest('agent loop stops when no tool calls', async () => {
  const events = []
  const out = await runAgent({
    llmClient: fakeLlm([{ content: '你好', toolCalls: [] }]),
    messages: [{ role: 'user', content: 'hi' }],
    tools: AGENT_TOOLS,
    executeTool: async () => '{}',
    onEvent: (e) => events.push(e),
  })
  assert.equal(out.content, '你好')
  assert.equal(out.rounds, 1)
  assert.ok(events.some((e) => e.type === 'done'))
})

await atest('agent loop executes a tool then answers', async () => {
  const calls = []
  const events = []
  const llm = fakeLlm([
    { content: '', toolCalls: [{ id: 'call_1', function: { name: 'generate_video', arguments: '{"prompt":"猫"}' } }] },
    { content: '已提交任务 job_1', toolCalls: [] },
  ])
  const out = await runAgent({
    llmClient: llm,
    messages: [{ role: 'user', content: '生成一个猫的视频' }],
    tools: AGENT_TOOLS,
    executeTool: async (name, args) => { calls.push({ name, args }); return '{"ok":true,"job_id":"job_1"}' },
    onEvent: (e) => events.push(e),
  })
  assert.equal(calls.length, 1)
  assert.equal(calls[0].name, 'generate_video')
  assert.equal(calls[0].args.prompt, '猫')
  assert.equal(out.content, '已提交任务 job_1')
  assert.ok(events.some((e) => e.type === 'tool_call' && e.name === 'generate_video'))
  assert.ok(events.some((e) => e.type === 'tool_result'))
})

await atest('aborted signal stops the loop before side-effecting tools run', async () => {
  const calls = []
  const ac = new AbortController()
  ac.abort() // client disconnected before the agent loop even starts
  const out = await runAgent({
    llmClient: fakeLlm([]),
    messages: [{ role: 'user', content: 'generate a video' }],
    tools: AGENT_TOOLS,
    executeTool: async (name) => { calls.push(name); return '{}' },
    signal: ac.signal,
  })
  assert.equal(out.aborted, true, 'pre-aborted signal must short-circuit')
  assert.equal(calls.length, 0, 'NO tool may run when the client has disconnected')
})

await atest('agent loop caps rounds and summarizes', async () => {
  const toolOnly = { content: '', toolCalls: [{ id: 'c', function: { name: 'list_jobs', arguments: '{}' } }] }
  const summary = { content: '总结完毕', toolCalls: [] }
  let calls = 0
  const llm = {
    // Always answer with a tool call while inside the loop; the final
    // summary call (outside the loop) gets a plain text reply.
    chat: async () => {
      calls++
      return calls <= 2 ? toolOnly : summary
    },
  }
  const events = []
  const out = await runAgent({
    llmClient: llm,
    messages: [{ role: 'user', content: 'x' }],
    tools: AGENT_TOOLS,
    maxRounds: 2,
    executeTool: async () => '{}',
    onEvent: (e) => events.push(e),
  })
  assert.equal(out.capped, true)
  assert.equal(out.rounds, 2)
  assert.equal(out.content, '总结完毕')
  assert.equal(calls, 3, '2 loop rounds + 1 summary call')
})

await atest('agent loop reports llm errors as events', async () => {
  const events = []
  await assert.rejects(() => runAgent({
    llmClient: { chat: async () => { throw new Error('boom') } },
    messages: [{ role: 'user', content: 'x' }],
    tools: AGENT_TOOLS,
    executeTool: async () => '{}',
    onEvent: (e) => events.push(e),
  }))
  assert.ok(events.some((e) => e.type === 'error' && e.message === 'boom'))
})

/* ---------------- Chat store ---------------- */
await atest('chat store saves, lists, loads and deletes', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'agnes-chat-'))
  const cs = new ChatStore(dir)
  const s = cs.save({ id: 'c1', title: '测试', messages: [{ role: 'user', content: 'hi' }], updatedAt: 1 })
  assert.equal(cs.get('c1').title, '测试')
  cs.save({ id: 'c2', title: 'second', messages: [], updatedAt: 2 })
  assert.equal(cs.all().length, 2)
  assert.equal(cs.all()[0].id, 'c2', 'newest first')
  cs.delete('c1')
  assert.equal(cs.get('c1'), null)
  fs.rmSync(dir, { recursive: true, force: true })
})

await atest('chat store survives a corrupt file', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'agnes-chat-'))
  fs.writeFileSync(path.join(dir, 'chats.json'), '{not json', 'utf8')
  const cs = new ChatStore(dir)
  assert.deepEqual(cs.all(), [])
  assert.ok(fs.readdirSync(dir).some((f) => f.includes('corrupt')), 'corrupt file backed up')
  fs.rmSync(dir, { recursive: true, force: true })
})

/* ---------------- Story workflow tools ---------------- */
import { StoryStore } from '../lib/story-store.js'

const mkStoryCtx = (over = {}) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'agnes-agent-story-'))
  const storyStore = new StoryStore(dir)
  const ctx = {
    regionKey: 'cn',
    regions: { cn: { client: { configured: true }, llm: { configured: true, chat: async () => ({ content: '' }) } } },
    createJob: () => ({ job: { id: 'job_1', status: 'pending' } }),
    lintPrompt,
    store: { all: () => [], get: () => null },
    storyStore,
    workflows: { isRunning: () => false, start: () => true },
    workflowCfg: { maxShots: 8, defaultShotCount: 4 },
    ...over,
  }
  ctx._dir = dir
  return ctx
}

const STORY_JSON = JSON.stringify({
  title: '橘猫回家',
  shots: [
    { n: 1, prompt: '雨夜屋顶 橘猫眺望', seconds: '4' },
    { n: 2, prompt: '跳过水洼', seconds: '5' },
    { n: 3, prompt: '窗前停下', seconds: '4' },
  ],
})

await atest('decompose_story calls LLM and saves a ready story', async () => {
  const ctx = mkStoryCtx({
    regions: { cn: { client: { configured: true }, llm: { configured: true, chat: async () => ({ content: STORY_JSON }) } } },
  })
  const r = JSON.parse(await executeTool('decompose_story', { story: '一只橘猫在雨夜找回家的路' }, ctx))
  assert.equal(r.ok, true)
  assert.equal(r.shots, 3)
  assert.equal(r.kind, '故事分镜')
  const saved = ctx.storyStore.get(r.story_id)
  assert.equal(saved.status, 'ready')
  assert.equal(saved.shots.length, 3)
  assert.equal(saved.shots[0].seconds, '4')
  fs.rmSync(ctx._dir, { recursive: true, force: true })
})

await atest('decompose_story music mode stores isMusic/bpm', async () => {
  const mvJson = JSON.stringify({
    title: '测试MV', bpm: 120,
    shots: [{ n: 1, prompt: 'x', seconds: '4', beat_position: '1.1', section: '主歌' }],
  })
  const ctx = mkStoryCtx({
    regions: { cn: { client: { configured: true }, llm: { configured: true, chat: async () => ({ content: mvJson }) } } },
  })
  const r = JSON.parse(await executeTool('decompose_story', { lyrics: '[00:12.34]爱在西元前', bpm: 120 }, ctx))
  assert.equal(r.ok, true)
  assert.equal(r.kind, '音乐MV')
  const saved = ctx.storyStore.get(r.story_id)
  assert.equal(saved.isMusic, true)
  assert.equal(saved.bpm, 120)
  assert.ok(saved.shots[0].beat_position)
  fs.rmSync(ctx._dir, { recursive: true, force: true })
})

await atest('decompose_story without LLM key fails cleanly', async () => {
  const ctx = mkStoryCtx({ regions: { cn: { client: { configured: true }, llm: { configured: false } } } })
  const r = JSON.parse(await executeTool('decompose_story', { story: 'x' }, ctx))
  assert.ok(r.error.includes('未配置'))
  fs.rmSync(ctx._dir, { recursive: true, force: true })
})

await atest('decompose_story with a bad model reply marks story failed', async () => {
  const ctx = mkStoryCtx({
    regions: { cn: { client: { configured: true }, llm: { configured: true, chat: async () => ({ content: '不是JSON' }) } } },
  })
  const r = JSON.parse(await executeTool('decompose_story', { story: 'x' }, ctx))
  assert.ok(r.error.includes('拆镜失败'))
  assert.equal(ctx.storyStore.get(r.story_id).status, 'failed')
  fs.rmSync(ctx._dir, { recursive: true, force: true })
})

await atest('run_story validates and starts the workflow', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'agnes-agent-run-'))
  const storyStore = new StoryStore(dir)
  storyStore.save({
    id: 'story_a', region: 'cn', status: 'ready',
    shots: [{ n: 1, prompt: 'p', seconds: '4', status: 'pending' }],
  })
  storyStore.save({
    id: 'story_running', region: 'cn', status: 'generating',
    shots: [{ n: 1, prompt: 'p', seconds: '4', status: 'processing' }],
  })
  let started = null
  const ctx = mkStoryCtx({
    storyStore,
    workflows: { isRunning: (id) => id === 'story_running', start: (s) => { started = s } },
  })
  const missing = JSON.parse(await executeTool('run_story', { story_id: 'story_x' }, ctx))
  assert.ok(missing.error.includes('不存在'))
  const busy = JSON.parse(await executeTool('run_story', { story_id: 'story_running' }, ctx))
  assert.ok(busy.error.includes('正在运行'))
  const ok = JSON.parse(await executeTool('run_story', { story_id: 'story_a' }, ctx))
  assert.equal(ok.ok, true)
  assert.equal(started.id, 'story_a')
  fs.rmSync(dir, { recursive: true, force: true })
  fs.rmSync(ctx._dir, { recursive: true, force: true })
})

await atest('get_story reports LIVE job status and merged video', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'agnes-agent-get-'))
  const storyStore = new StoryStore(dir)
  storyStore.save({
    id: 'story_g', title: 'G', region: 'cn', status: 'generating', isMusic: true, mergedVideo: '/videos/story_g.mp4',
    shots: [
      { n: 1, prompt: 'p1', seconds: '4', jobId: 'job_1' },
      { n: 2, prompt: 'p2', seconds: '5', jobId: 'job_2' },
    ],
  })
  const jobs = [
    { id: 'job_1', status: 'completed', progress: 100 },
    { id: 'job_2', status: 'processing', progress: 40 },
  ]
  const ctx = mkStoryCtx({ storyStore, store: { all: () => jobs, get: (id) => jobs.find((j) => j.id === id) ?? null } })
  const r = JSON.parse(await executeTool('get_story', { story_id: 'story_g' }, ctx))
  assert.equal(r.done, 1)
  assert.equal(r.total, 2)
  assert.equal(r.kind, '音乐MV')
  assert.equal(r.merged_video, '/videos/story_g.mp4')
  assert.equal(r.shots[0].status, 'completed')
  assert.equal(r.shots[1].status, 'processing', '必须读 live job 状态而非快照')
  fs.rmSync(dir, { recursive: true, force: true })
  fs.rmSync(ctx._dir, { recursive: true, force: true })
})

await atest('list_stories sorts newest first', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'agnes-agent-list-'))
  const storyStore = new StoryStore(dir)
  storyStore.save({ id: 's1', title: '旧', status: 'completed', updatedAt: 1, shots: [] })
  storyStore.save({ id: 's2', title: '新', status: 'ready', updatedAt: 2, shots: [{ n: 1, status: 'completed' }] })
  const ctx = mkStoryCtx({ storyStore })
  const r = JSON.parse(await executeTool('list_stories', {}, ctx))
  assert.equal(r.count, 2)
  assert.equal(r.stories[0].story_id, 's2')
  assert.equal(r.stories[0].done, 1)
  fs.rmSync(dir, { recursive: true, force: true })
  fs.rmSync(ctx._dir, { recursive: true, force: true })
})

console.log(`\n${n} passed${process.exitCode ? ', some FAILED' : ', 0 failed'}`)
