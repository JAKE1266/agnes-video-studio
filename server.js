/**
 * Agnes Video Studio — local web server (zero dependencies).
 * Two independent regions (cn / intl), multi-key pools, batch submit,
 * resume/retry, local downloads, 429-aware rate limiting + circuit breaker.
 * Run: node server.js   then open http://127.0.0.1:8791
 */
import http from 'node:http'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { RateGovernor } from './lib/breaker.js'
import { AgnesClient } from './lib/agnes-client.js'
import { AgnesLlmClient } from './lib/llm-client.js'
import { buildOptimizeRequest } from './lib/prompt-compiler.js'
import { buildOptimizeRequestV32, V32_RULE_LABELS } from './lib/prompt-compiler-v32.js'
import { lintPrompt, lintV32 } from './lib/prompt-lint.js'
import { computeStats } from './lib/stats.js'
import { AGENT_TOOLS, executeTool } from './lib/agent-tools.js'
import { runAgent } from './lib/agent-loop.js'
import { ChatStore } from './lib/chat-store.js'
import { StoryStore } from './lib/story-store.js'
import { buildDecomposeRequest, normalizeStoryboard } from './lib/storyboard.js'
import { WorkflowRunner } from './lib/workflow.js'
import { zipStoryVideos } from './lib/zip.js'
import { findFfmpeg, ffmpegAvailable, mergeVideos, probeDuration, postProcess } from './lib/merge.js'
import { storyToSrt } from './lib/subtitles.js'
import { resolveMediaRef, validateUploadName, mediaFileName, mediaMime } from './lib/media.js'
import { recordVideoGeneration, recordVideoMerge, recordPromptOptimize, recordLlmUsage, getDashboardStats, getRecentJobs, getTemplates, saveTemplate, deleteTemplate, initDashboardDataDir } from './lib/dashboard.js'
import { buildMVRequest, normalizeMVStoryboard, parseLyrics } from './lib/music-mv.js'
import { KeyPool } from './lib/keypool.js'
import { JobStore } from './lib/store.js'
import { JobRunner } from './lib/runner.js'
import { Downloader } from './lib/downloader.js'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const config = JSON.parse(fs.readFileSync(path.join(__dirname, 'config.json'), 'utf8'))
const dataDir = path.resolve(__dirname, config.dataDir ?? './data')
const videoDir = path.join(dataDir, 'videos')
const mediaDir = path.join(dataDir, 'media') // uploaded images / music tracks
const store = new JobStore(dataDir)
const chatStore = new ChatStore(dataDir)
const storyStore = new StoryStore(dataDir)
fs.mkdirSync(videoDir, { recursive: true })
fs.mkdirSync(mediaDir, { recursive: true })
// Dashboard metrics/templates follow the configured data dir (the lib's
// module-relative default is only a fallback for direct lib usage).
initDashboardDataDir(dataDir)

// ---- Keys: data/keys.json stores { cn: [key,...], intl: [key,...] }.
// Legacy string values are accepted and normalized to arrays. ----
const keysFile = path.join(dataDir, 'keys.json')
function normalizeKeyMap(raw) {
  const out = {}
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out
  for (const [k, v] of Object.entries(raw)) {
    if (Array.isArray(v)) out[k] = v.map(String).filter((s) => s.trim())
    else if (typeof v === 'string' && v.trim()) out[k] = [v.trim()]
    else out[k] = []
  }
  return out
}
function loadKeys() {
  try { return normalizeKeyMap(JSON.parse(fs.readFileSync(keysFile, 'utf8'))) }
  catch { return {} }
}
function saveKeys(keys) {
  const tmp = keysFile + '.tmp'
  fs.writeFileSync(tmp, JSON.stringify(keys, null, 2), 'utf8')
  fs.renameSync(tmp, keysFile)
}
const runtimeKeys = loadKeys()

// ---- Events feed (tagged with region) ----
const events = []
function pushEvent(e) {
  events.push(e)
  if (events.length > 300) events.shift()
}

// Null-prototype so `regions['__proto__']` / `constructor` / `toString` return
// undefined instead of Object.prototype (which passed `if (!r)` checks and
// caused 500s on crafted region values).
const regions = Object.create(null)
function keyListFor(regionKey, def) {
  const fromUi = runtimeKeys[regionKey] ?? []
  if (fromUi.length) return fromUi
  // Fallback to config.json single key
  return def.apiKey ? [def.apiKey] : []
}
for (const [key, def] of Object.entries(config.regions ?? {})) {
  const governor = new RateGovernor({
    createIntervalMs: config.createIntervalMs,
    penaltyMs: config.penaltyMs,
    pollIntervalMs: config.pollIntervalMs,
    cb: config.cb,
    emit: (e) => {
      pushEvent({ ...e, region: key, t: Date.now() })
      console.log(`[${key}][breaker]`, e)
    },
  })
  const keyPool = new KeyPool({ keys: keyListFor(key, def), cooldownMs: config.penaltyMs })
  const client = new AgnesClient({ keyPool, baseUrl: def.baseUrl, model: config.model, governor })
  // LLM has its OWN governor (video breaker must not block chat) but shares
  // the same key pool / base URL / account.
  const llmGovernor = new RateGovernor({
    createIntervalMs: config.llm?.createIntervalMs ?? 1000,
    penaltyMs: config.penaltyMs,
    pollIntervalMs: config.pollIntervalMs,
    cb: { ...config.cb, enabled: config.llm?.breaker !== false },
    emit: (e) => { pushEvent({ ...e, region: key, scope: 'llm', t: Date.now() }); console.log(`[${key}][llm-breaker]`, e) },
  })
  const llm = new AgnesLlmClient({
    keyPool, baseUrl: def.baseUrl, governor: llmGovernor,
    defaultModel: config.llm?.defaultModel ?? 'agnes-3.0-flash',
  })
  regions[key] = { def, governor, keyPool, client, llm, llmGovernor }
}

const downloader = new Downloader({ dir: videoDir })
const runner = new JobRunner({
  regions, store, downloader,
  autoRetry: config.autoRetry,
  log: (m) => console.log(m),
  // Uploaded media is stored as /media/… references (kept small on disk and
  // in jobs.json); inline them as base64 data URLs only at create time.
  resolveRequest: (request) => ({
    ...request,
    firstFrame: resolveMediaRef(request.firstFrame, mediaDir),
    lastFrame: resolveMediaRef(request.lastFrame, mediaDir),
    ...(Array.isArray(request.images) ? { images: request.images.map((x) => resolveMediaRef(x, mediaDir)) } : {}),
    ...(Array.isArray(request.audios) ? { audios: request.audios.map((x) => resolveMediaRef(x, mediaDir)) } : {}),
  }),
  onFinish: (info) => {
    try {
      recordVideoGeneration({
        storyId: info.storyId,
        jobId: info.jobId,
        region: info.region,
        model: info.model,
        status: info.status,
        durationMs: info.durationMs,
        totalSeconds: info.totalSeconds,
        error: info.error,
      })
    } catch (e) {
      console.error('[metrics] record failed:', e.message)
    }
  },
})
const workflows = new WorkflowRunner({
  stories: storyStore,
  store,
  runner,
  createJob: (regionKey, body) => createJob(regionKey, body),
  log: (m) => console.log(m),
})

// ffmpeg for merging a story's shots into one file.
const ffmpegBin = findFfmpeg(config.ffmpegPath)
let ffmpegOk = false
ffmpegAvailable(ffmpegBin).then((ok) => {
  ffmpegOk = ok
  console.log(ok ? `[ffmpeg] 可用: ${ffmpegBin}` : '[ffmpeg] 不可用，合并功能将不可用（可用 config.ffmpegPath 指定）')
})

function publicConfig() {
  const out = {
    model: config.model,
    createIntervalMs: config.createIntervalMs,
    penaltyMs: config.penaltyMs,
    pollIntervalMs: config.pollIntervalMs,
    cb: config.cb,
    autoRetry: config.autoRetry,
    llm: { defaultModel: config.llm?.defaultModel, models: config.llm?.models ?? [] },
    promptSkill: 'agnes-video-prompt v0.10.1 (H3)',
    agent: { maxRounds: config.agent?.maxRounds ?? 4 },
    workflow: {
      maxShots: config.workflow?.maxShots ?? 8,
      defaultShotCount: config.workflow?.defaultShotCount ?? 4,
      merge: config.workflow?.merge !== false,
      ffmpeg: ffmpegOk,
    },
    regions: {},
  }
  for (const [key, r] of Object.entries(regions)) {
    out.regions[key] = {
      label: r.def.label ?? key,
      baseUrl: r.def.baseUrl,
      console: r.def.console ?? null,
      note: r.def.note ?? '',
      configured: r.client.configured,
    }
  }
  return out
}

// ---- Auto-resume unfinished jobs on startup (断点续传) ----
function autoResume() {
  let resumed = 0
  for (const job of store.all()) {
    if (job.status === 'completed') continue
    // Only resume jobs that have a videoId (can safely continue polling).
    // Failed jobs keep their status; the user retries them explicitly.
    if (job.videoId && job.status !== 'failed') {
      runner.prepareResume(job)
      runner.start(job)
      resumed++
    } else if (['creating', 'queued'].includes(job.status)) {
      // Interrupted before creation: reset to pending so user can retry.
      runner.prepareRetry(job)
    }
  }
  if (resumed) console.log(`[resume] auto-resumed ${resumed} unfinished job(s)`)
}

function json(res, code, data) {
  // No Access-Control-Allow-Origin: this app is localhost-only and unauthenticated.
  // A wildcard would let any webpage the user visits read local jobs/chats/stories.
  res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8' })
  res.end(JSON.stringify(data))
}
function readBody(req) {
  return new Promise((resolve, reject) => {
    // Collect raw Buffer chunks and decode ONCE at the end. `buf += c` decoded
    // each chunk separately, so a multi-byte UTF-8 char (Chinese) split across
    // a TCP packet boundary became U+FFFD — silently corrupting every prompt.
    const chunks = []
    let size = 0
    let done = false
    const fail = (msg, code) => {
      if (done) return
      done = true
      const e = new Error(msg); e.code = code; reject(e)
    }
    req.on('data', (c) => {
      if (done) return
      size += c.length
      if (size > 2e6) { fail('请求体过大（上限 2MB）', 'TOO_LARGE'); return }
      chunks.push(c)
    })
    req.on('end', () => {
      if (done) return
      const buf = Buffer.concat(chunks).toString('utf8')
      try { resolve(buf ? JSON.parse(buf) : {}) } catch { fail('请求体不是合法 JSON', 'BAD_JSON') }
    })
    req.on('error', (e) => fail(e.message, 'BAD_BODY'))
  })
}

/** Raw binary body (uploads). Rejects with code TOO_LARGE over maxBytes. */
function readRawBody(req, maxBytes) {
  return new Promise((resolve, reject) => {
    const chunks = []
    let size = 0
    let done = false
    const fail = (e) => {
      if (done) return
      done = true
      reject(e)
    }
    req.on('data', (c) => {
      if (done) return
      size += c.length
      if (size > maxBytes) {
        const e = new Error(`文件超过 ${Math.floor(maxBytes / 1048576)}MB 上限`)
        e.code = 'TOO_LARGE'
        fail(e)
        // Drain remaining data instead of destroying the socket — destroying
        // it here prevents the caller's 413 response from ever reaching the
        // client ("fetch failed / other side closed").
        req.resume()
        return
      }
      chunks.push(c)
    })
    req.on('end', () => { if (!done) resolve(Buffer.concat(chunks)) })
    req.on('error', (e) => fail(e))
  })
}

/**
 * Serve a local file (video / media) with Range support so audio seeking and
 * video scrubbing work. Shared by /videos/ and /media/.
 */
function serveLocalFile(req, res, file, ct) {
  const stat = fs.statSync(file)
  const streamFile = (start, end, code, headers) => {
    res.writeHead(code, headers)
    const stream = fs.createReadStream(file, start !== undefined ? { start, end } : {})
    // A stream error after headers are sent cannot use json(); just end
    // the response so the process survives (bug fix: no unhandled error).
    stream.on('error', (e) => {
      console.error('[file-stream]', file, e.message)
      if (!res.headersSent) res.writeHead(500)
      res.end()
    })
    return stream.pipe(res)
  }
  const range = req.headers.range
  if (range) {
    const m = /^bytes=(\d+)-(\d*)$/.exec(range)
    if (m) {
      let start = +m[1]
      let end = m[2] ? +m[2] : stat.size - 1
      // Validate/clamp: 0 <= start <= end <= size-1, else HTTP 416.
      if (!Number.isFinite(start) || !Number.isFinite(end) || start > end || start >= stat.size || stat.size === 0) {
        res.writeHead(416, { 'Content-Range': `bytes */${stat.size}` })
        return res.end()
      }
      end = Math.min(end, stat.size - 1)
      return streamFile(start, end, 206, {
        'Content-Type': ct,
        'Content-Range': `bytes ${start}-${end}/${stat.size}`,
        'Accept-Ranges': 'bytes',
        'Content-Length': end - start + 1,
      })
    }
    // Malformed Range header: ignore and serve full file.
  }
  return streamFile(undefined, undefined, 200, {
    'Content-Type': ct, 'Content-Length': stat.size, 'Accept-Ranges': 'bytes',
  })
}

/** Shared handler for POST /api/upload/{image,audio}?name=<filename>. */
const UPLOAD_LIMITS = { image: 10 * 1048576, audio: 40 * 1048576 }
async function handleUpload(req, res, url, kind) {
  const ext = validateUploadName(url.searchParams.get('name'), kind)
  if (!ext) {
    const kinds = kind === 'image' ? 'png/jpg/webp/gif' : 'mp3/wav/m4a/aac/ogg/flac'
    return json(res, 400, { error: `不支持的文件类型（${kind === 'image' ? '图片' : '音频'}需 ${kinds}）` })
  }
  let buf
  try {
    buf = await readRawBody(req, UPLOAD_LIMITS[kind])
  } catch (e) {
    return json(res, e.code === 'TOO_LARGE' ? 413 : 400, { error: e.message })
  }
  if (!buf.length) return json(res, 400, { error: '空文件' })
  const fname = mediaFileName(ext)
  fs.writeFileSync(path.join(mediaDir, fname), buf)
  pushEvent({ type: 'upload', region: 'system', media: kind, t: Date.now() })
  // Audio uploads report their duration so the UI can hint at storyboard fit.
  let duration = null
  if (kind === 'audio' && ffmpegOk) {
    try { duration = await probeDuration(ffmpegBin, path.join(mediaDir, fname)) } catch {}
  }
  return json(res, 200, { url: `/media/${fname}`, bytes: buf.length, duration })
}

function validateRequest(body) {
  const prompt = String(body.prompt ?? '').trim()
  if (!prompt) return { error: '提示词不能为空' }
  const seconds = String(body.seconds ?? '5')
  if (!/^\d+$/.test(seconds) || +seconds < 4 || +seconds > 12) return { error: 'seconds 必须是 4–12 的整数' }
  const mode = ['text', 'keyframe', 'reference'].includes(body.mode) ? body.mode : 'text'
  return {
    request: {
      prompt, seconds, mode,
      // Record the model on the job so onFinish/dashboard can report it
      // (previously metrics.model was always null).
      model: config.model ?? body.model ?? null,
      aspectRatio: body.aspectRatio ?? '16:9',
      ...(body.firstFrame ? { firstFrame: body.firstFrame } : {}),
      ...(body.lastFrame ? { lastFrame: body.lastFrame } : {}),
      ...(Array.isArray(body.images) ? { images: body.images } : {}),
      ...(Array.isArray(body.audios) ? { audios: body.audios } : {}),
      ...(Number.isInteger(body.seed) ? { seed: body.seed } : {}),
    },
  }
}

function createJob(regionKey, body) {
  const v = validateRequest(body)
  if (v.error) return { error: v.error }
  const job = {
    id: `job_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    region: regionKey, status: 'pending', phase: '排队中…', progress: 0,
    request: v.request, pollTimeoutMs: config.pollTimeoutMs,
    createdAt: Date.now(), updatedAt: Date.now(),
    // Link back to the owning story/shot when created by the workflow runner.
    ...(body.storyId ? { storyId: body.storyId, shotN: body.shotN } : {}),
  }
  store.save(job)
  runner.start(job)
  return { job }
}

const server = http.createServer(async (req, res) => {
  // URL construction can throw on a malformed Host header or absolute-form
  // request target. It MUST be inside try/catch: an uncaught throw in an async
  // handler becomes an unhandled rejection (Node 24 exits) and leaves the
  // client hanging.
  let url, file
  try {
    url = new URL(req.url, `http://${req.headers.host ?? 'localhost'}`)
    file = url.pathname.slice(1) // for static file serving
  } catch (e) {
    return json(res, 400, { error: 'Invalid request URL' })
  }
  try {
    // ---- Config / state ----
    if (url.pathname === '/api/config' && req.method === 'GET') return json(res, 200, publicConfig())
    if (url.pathname === '/api/state' && req.method === 'GET') {
      const state = { regions: {}, events: events.slice(-50) }
      for (const [key, r] of Object.entries(regions)) {
        state.regions[key] = {
          ...r.governor.snapshot(),
          keys: r.keyPool.snapshot(),
          llm: r.llmGovernor.snapshot(),
        }
      }
      return json(res, 200, state)
    }

    // ---- LLM: non-streaming chat ----
    if (url.pathname === '/api/llm/chat' && req.method === 'POST') {
      const body = await readBody(req)
      const regionKey = String(body.region ?? 'cn')
      const r = regions[regionKey]
      if (!r) return json(res, 400, { error: `未知站点: ${regionKey}` })
      if (!r.llm.configured) return json(res, 400, { error: `${r.def.label ?? regionKey} 未配置 API Key` })
      const messages = Array.isArray(body.messages) ? body.messages : []
      const prompt = String(body.prompt ?? '').trim()
      if (!messages.length && !prompt) return json(res, 400, { error: '消息或提示词不能为空' })
      const msgs = messages.length ? messages : [{ role: 'user', content: prompt }]
      try {
        const reply = await r.llm.chat({
          messages: msgs,
          model: body.model,
          system: body.system,
          temperature: body.temperature,
          maxTokens: body.maxTokens,
          topP: body.topP,
          thinking: body.thinking,
          tools: body.tools,
          toolChoice: body.toolChoice,
        })
        pushEvent({ type: 'llm-chat', region: regionKey, model: reply.model, t: Date.now() })
        return json(res, 200, reply)
      } catch (e) {
        return json(res, e.status ?? 500, { error: e.message, code: e.code })
      }
    }

    // ---- LLM: streaming chat (SSE to browser) ----
    if (url.pathname === '/api/llm/stream' && req.method === 'POST') {
      const body = await readBody(req)
      const regionKey = String(body.region ?? 'cn')
      const r = regions[regionKey]
      if (!r) return json(res, 400, { error: `未知站点: ${regionKey}` })
      if (!r.llm.configured) return json(res, 400, { error: `${r.def.label ?? regionKey} 未配置 API Key` })
      const messages = Array.isArray(body.messages) ? body.messages : []
      const prompt = String(body.prompt ?? '').trim()
      if (!messages.length && !prompt) return json(res, 400, { error: '消息或提示词不能为空' })
      const msgs = messages.length ? messages : [{ role: 'user', content: prompt }]
      res.writeHead(200, {
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-cache',
        'Connection': 'keep-alive',
      })
      const send = (obj) => res.write(`data: ${JSON.stringify(obj)}\n\n`)
      let lastUsage = null
      try {
        for await (const ev of r.llm.chatStream({
          messages: msgs, model: body.model, system: body.system,
          temperature: body.temperature, maxTokens: body.maxTokens,
          topP: body.topP, thinking: body.thinking,
        })) {
          if (ev?.usage) lastUsage = ev.usage
          send(ev)
        }
        send({ done: true })
      } catch (e) {
        send({ error: e.message, code: e.code })
      }
      // Record real LLM token usage for the dashboard (best-effort).
      if (lastUsage) {
        try { recordLlmUsage({ usage: lastUsage, region: regionKey, model: body.model }) } catch {}
      }
      return res.end()
    }

    // ---- LLM: optimize a video prompt (one-click from the video form) ----
    if (url.pathname === '/api/llm/optimize' && req.method === 'POST') {
      const body = await readBody(req)
      const regionKey = String(body.region ?? 'cn')
      const r = regions[regionKey]
      if (!r) return json(res, 400, { error: `未知站点: ${regionKey}` })
      if (!r.llm.configured) return json(res, 400, { error: `${r.def.label ?? regionKey} 未配置 API Key` })
      const idea = String(body.prompt ?? '').trim()
      if (!idea) return json(res, 400, { error: '先写一句粗略想法' })
      // Choose the compile rule. Default 'h3' keeps the original v0.10.1
      // three-field structure; 'three-part' / 'mix' use the bundled v0.32.4
      // skill pack (official three-part / fusion rule, API-ready).
      const rule = String(body.rule ?? 'h3')
      const isV32 = rule === 'three-part' || rule === 'mix'
      const compileReq = isV32
        ? buildOptimizeRequestV32({
            idea, mode: body.mode, seconds: body.seconds, aspectRatio: body.aspectRatio,
            firstFrame: body.firstFrame, lastFrame: body.lastFrame,
            images: body.images, audios: body.audios, rule,
          })
        : buildOptimizeRequest({
            idea, mode: body.mode, seconds: body.seconds, aspectRatio: body.aspectRatio,
            firstFrame: body.firstFrame, lastFrame: body.lastFrame,
            images: body.images, audios: body.audios,
          })
      const reply = await r.llm.chat(compileReq)
      const compiled = reply.content.trim()
      const lint = isV32
        ? lintV32(compiled, { seconds: body.seconds ?? 5, mode: body.mode ?? 'text', rule })
        : lintPrompt(compiled, { seconds: body.seconds ?? 5, mode: body.mode ?? 'text' })
      pushEvent({ type: 'llm-optimize', region: regionKey, rule, lint: lint.ok, t: Date.now() })
      try {
        recordPromptOptimize({
          originalPrompt: idea,
          optimizedPrompt: compiled,
          tokensSaved: Math.max(0, idea.length - compiled.length),
          qualityScore: lint.ok ? 1 : 0,
          usage: reply.usage,
          rule,
        })
      } catch (e) { console.error('[metrics] optimize record failed:', e.message) }
      return json(res, 200, {
        prompt: compiled,
        lint,
        keyUsed: reply.keyUsed,
        usage: reply.usage,
      })
    }

    // ---- Prompt linter (standalone: lint any pasted prompt) ----
    if (url.pathname === '/api/prompt/lint' && req.method === 'POST') {
      const body = await readBody(req)
      const text = String(body.prompt ?? '')
      if (!text.trim()) return json(res, 400, { error: '提示词不能为空' })
      const rule = String(body.rule ?? body.format ?? 'h3')
      if (rule === 'three-part' || rule === 'mix') {
        return json(res, 200, lintV32(text, { seconds: body.seconds ?? 5, mode: body.mode ?? 'text', rule }))
      }
      return json(res, 200, lintPrompt(text, {
        seconds: body.seconds ?? 5,
        mode: body.mode ?? 'text',
        format: body.format ?? 'h3',
      }))
    }

    // ---- Agent: LLM with tools (can submit videos itself) ----
    if (url.pathname === '/api/llm/agent' && req.method === 'POST') {
      const body = await readBody(req)
      const regionKey = String(body.region ?? 'cn')
      const r = regions[regionKey]
      if (!r) return json(res, 400, { error: `未知站点: ${regionKey}` })
      if (!r.llm.configured) return json(res, 400, { error: `${r.def.label ?? regionKey} 未配置 API Key` })
      const messages = Array.isArray(body.messages) ? body.messages : []
      if (!messages.length) return json(res, 400, { error: '消息不能为空' })

      // Stream progress as SSE so the UI shows tool calls live.
      res.writeHead(200, {
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-cache',
        'Connection': 'keep-alive',
      })
      const send = (o) => res.write(`data: ${JSON.stringify(o)}\n\n`)
      // Client disconnect must stop the agent BEFORE side-effecting tools
      // (generate_video / run_story) run — otherwise closing the tab still
      // submits real video jobs and burns tokens.
      const ac = new AbortController()
      const onClientGone = () => { if (!res.writableEnded) ac.abort() }
      res.on('close', onClientGone)
      res.on('error', onClientGone)
      try {
        const out = await runAgent({
          llmClient: r.llm,
          messages,
          tools: AGENT_TOOLS,
          maxRounds: config.agent?.maxRounds ?? 4,
          signal: ac.signal,
          executeTool: (name, args) => executeTool(name, args, {
            regionKey,
            regions,
            createJob,
            lintPrompt,
            store,
            storyStore,
            workflows,
            workflowCfg: { maxShots: config.workflow?.maxShots ?? 8, defaultShotCount: config.workflow?.defaultShotCount ?? 4 },
          }),
          onEvent: (ev) => {
            send(ev)
            if (ev.type === 'tool_call') pushEvent({ type: 'agent-tool', region: regionKey, tool: ev.name, t: Date.now() })
          },
        })
        send({ type: 'final', content: out.content, rounds: out.rounds, capped: !!out.capped })
        if (out.usage) {
          try { recordLlmUsage({ usage: out.usage, region: regionKey, model: body.model }) } catch {}
        }
      } catch (e) {
        send({ type: 'error', message: e.message })
      } finally {
        res.off('close', onClientGone)
        res.off('error', onClientGone)
      }
      return res.end()
    }

    // ---- Chat sessions (persistence) ----
    if (url.pathname === '/api/chats' && req.method === 'GET') {
      return json(res, 200, chatStore.all().map((c) => ({
        id: c.id, title: c.title, updatedAt: c.updatedAt, count: c.messages?.length ?? 0,
      })))
    }
    if (url.pathname === '/api/chats' && req.method === 'POST') {
      const body = await readBody(req)
      const session = {
        id: body.id || `chat_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
        title: String(body.title ?? '新对话').slice(0, 60),
        messages: Array.isArray(body.messages) ? body.messages : [],
        updatedAt: Date.now(),
      }
      return json(res, 200, chatStore.save(session))
    }
    if (url.pathname.startsWith('/api/chats/') && req.method === 'GET') {
      const s = chatStore.get(url.pathname.split('/').pop())
      if (!s) return json(res, 404, { error: '会话不存在' })
      return json(res, 200, s)
    }
    if (url.pathname.startsWith('/api/chats/') && req.method === 'DELETE') {
      chatStore.delete(url.pathname.split('/').pop())
      return json(res, 200, { ok: true })
    }

    // ================= Workflow: story -> shots -> videos =================

    // List stories (lightweight).
    if (url.pathname === '/api/stories' && req.method === 'GET') {
      return json(res, 200, storyStore.all().map((s) => ({
        id: s.id, title: s.title, status: s.status, region: s.region,
        aspectRatio: s.aspectRatio, shotCount: s.shots?.length ?? 0,
        doneCount: (s.shots ?? []).filter((x) => x.status === 'completed').length,
        hasMerged: !!s.mergedVideo,
        createdAt: s.createdAt, updatedAt: s.updatedAt,
      })))
    }

    // Create a story: either with an explicit shot list, or decompose via LLM.
    if (url.pathname === '/api/stories' && req.method === 'POST') {
      const body = await readBody(req)
      const regionKey = String(body.region ?? 'cn')
      const r = regions[regionKey]
      if (!r) return json(res, 400, { error: `未知站点: ${regionKey}` })
      const story = String(body.story ?? '').trim()
      if (!story) return json(res, 400, { error: '故事内容不能为空' })

      const id = `story_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`
      const base = {
        id, story, region: regionKey,
        aspectRatio: String(body.aspectRatio ?? '16:9'),
        style: String(body.style ?? '').trim(),
        title: String(body.title ?? '').trim() || story.slice(0, 20),
        shots: [], status: 'draft',
        createdAt: Date.now(), updatedAt: Date.now(),
      }

      // Path A: caller already supplies shots (edit-in-place after decompose).
      if (Array.isArray(body.shots) && body.shots.length) {
        try {
          const norm = normalizeStoryboard({ title: base.title, shots: body.shots }, { maxShots: config.workflow?.maxShots ?? 8 })
          base.title = norm.title
          base.shots = norm.shots
          base.status = 'ready'
        } catch (e) {
          return json(res, 400, { error: e.message })
        }
        storyStore.save(base)
        return json(res, 200, base)
      }

      // Path B: decompose with the LLM.
      if (!r.llm.configured) return json(res, 400, { error: `${r.def.label ?? regionKey} 未配置 Key，无法拆解分镜` })
      storyStore.save({ ...base, status: 'decomposing' })
      try {
        const reply = await r.llm.chat(buildDecomposeRequest({
          story,
          shotCount: body.shotCount ?? config.workflow?.defaultShotCount,
          aspectRatio: base.aspectRatio,
          style: base.style,
        }))
        const norm = normalizeStoryboard(reply.content, { maxShots: config.workflow?.maxShots ?? 8 })
        base.title = String(body.title ?? '').trim() || norm.title
        base.shots = norm.shots
        base.status = 'ready'
        storyStore.save(base)
        pushEvent({ type: 'story-decomposed', region: regionKey, story: id, shots: norm.shots.length, t: Date.now() })
        return json(res, 200, base)
      } catch (e) {
        storyStore.save({ ...base, status: 'failed', error: e.message })
        const hint = /shots|BAD_STORYBOARD|JSON/i.test(e.message)
          ? '（模型输出可能不完整，可尝试减少镜头数后重试）' : ''
        return json(res, 400, { error: `分镜拆解失败: ${e.message}${hint}` })
      }
    }

    // Story detail.
    if (/^\/api\/stories\/[^/]+$/.test(url.pathname) && req.method === 'GET') {
      const s = storyStore.get(url.pathname.split('/').pop())
      if (!s) return json(res, 404, { error: '故事不存在' })
      return json(res, 200, s)
    }

    // Update a story (edit shots / title / aspect).
    if (/^\/api\/stories\/[^/]+$/.test(url.pathname) && req.method === 'PATCH') {
      const s = storyStore.get(url.pathname.split('/').pop())
      if (!s) return json(res, 404, { error: '故事不存在' })
      const body = await readBody(req)
      if (body.title !== undefined) s.title = String(body.title).slice(0, 60)
      if (body.aspectRatio) s.aspectRatio = String(body.aspectRatio)
      if (body.audio !== undefined) s.audio = body.audio ? String(body.audio) : null
      if (body.audioTitle !== undefined) s.audioTitle = body.audioTitle ? String(body.audioTitle).slice(0, 80) : null
      if (body.audioDuration !== undefined) s.audioDuration = Number(body.audioDuration) > 0 ? Number(body.audioDuration) : null
      if (Array.isArray(body.shots)) {
        try {
          const norm = normalizeStoryboard({ title: s.title, shots: body.shots }, { maxShots: config.workflow?.maxShots ?? 8 })
          // Preserve existing per-shot job links when the prompt is unchanged,
          // but let edited seconds/transition WIN (the old spread-over made
          // every seconds edit silently revert to the previous value).
          s.shots = norm.shots.map((ns, i) => {
            const old = s.shots[i]
            if (!old || old.prompt !== ns.prompt) return ns
            return { ...old, seconds: ns.seconds, transition: ns.transition, n: ns.n }
          })
        } catch (e) { return json(res, 400, { error: e.message }) }
      }
      return json(res, 200, storyStore.save(s))
    }

    // Start generating all pending shots.
    if (/^\/api\/stories\/[^/]+\/run$/.test(url.pathname) && req.method === 'POST') {
      const s = storyStore.get(url.pathname.split('/')[3])
      if (!s) return json(res, 404, { error: '故事不存在' })
      if (!s.shots?.length) return json(res, 400, { error: '还没有分镜，请先拆解' })
      if (!regions[s.region]?.client.configured) return json(res, 400, { error: '该站点未配置 Key' })
      if (workflows.isRunning(s.id)) return json(res, 409, { error: '这个工作流正在运行' })
      workflows.start(s)
      pushEvent({ type: 'story-run', region: s.region, story: s.id, t: Date.now() })
      return json(res, 200, { ok: true, started: true })
    }

    // Stop a running workflow.
    if (/^\/api\/stories\/[^/]+\/cancel$/.test(url.pathname) && req.method === 'POST') {
      const s = storyStore.get(url.pathname.split('/')[3])
      if (!s) return json(res, 404, { error: '故事不存在' })
      workflows.cancel(s.id)
      return json(res, 200, { ok: true })
    }

    // Merge all completed shots into one MP4 via ffmpeg. Optional body:
    // { audio, audioMode, audioVolume, fadeOut, burnSubtitles } — music comes
    // from the body or falls back to the story's saved audio track.
    if (/^\/api\/stories\/[^/]+\/merge$/.test(url.pathname) && req.method === 'POST') {
      const s = storyStore.get(url.pathname.split('/')[3])
      if (!s) return json(res, 404, { error: '故事不存在' })
      if (config.workflow?.merge === false) return json(res, 400, { error: '合并已在配置中关闭' })
      if (!ffmpegOk) return json(res, 400, { error: 'ffmpeg 不可用，请在 config.json 设置 ffmpegPath' })
      const body = await readBody(req).catch(() => ({}))
      const shotFiles = (s.shots ?? []).filter((x) => x.localVideo)
      const files = shotFiles.map((x) => path.join(videoDir, path.basename(x.localVideo)))
      if (!files.length) return json(res, 400, { error: '没有已下载的镜头视频可合并' })
      // A missing file would be silently skipped by mergeVideos, shifting every
      // downstream duration/subtitle/timeline cue. Fail early with a clear hint.
      const missing = files.filter((f) => !fs.existsSync(f))
      if (missing.length) {
        return json(res, 400, { error: `${missing.length} 个镜头视频文件丢失，请重新生成对应镜头后再合并` })
      }
      const outName = `${s.id}.mp4`
      const outPath = path.join(videoDir, outName)
      const mergeStart = Date.now()
      const r = await mergeVideos(ffmpegBin, files, outPath, {
        width: config.workflow?.width ?? 1280,
        height: config.workflow?.height ?? 720,
        fps: config.workflow?.fps ?? 30,
      })
      const mergeMs = Date.now() - mergeStart
      if (!r.ok) return json(res, 500, { error: `合并失败: ${r.error}` })

      // Real per-clip durations power the timeline UI and subtitle timing.
      // Keep millisecond precision: rounding to 2 decimals turned a measured
      // 3.999s into a suspiciously exact 4.00s, so SRTs ended on whole seconds
      // and were indistinguishable from the *requested* length.
      const durations = []
      for (const f of files) durations.push(await probeDuration(ffmpegBin, f))
      s.shotDurations = durations.map((d) => (d && d > 0.3 ? Math.round(d * 1000) / 1000 : null))

      // ---- post pass: music mix + fade-out + subtitle burn ----
      const audioRef = body.audio !== undefined ? body.audio : (s.audio ?? null)
      let audioPath = null
      if (audioRef && typeof audioRef === 'string' && audioRef.startsWith('/media/')) {
        const f = path.join(mediaDir, path.basename(audioRef))
        if (fs.existsSync(f)) audioPath = f
      }
      const burnSubs = body.burnSubtitles === true
      let srtPath = null
      let cues = 0
      if (burnSubs) {
        const srt = storyToSrt({ shots: shotFiles }, { durations })
        cues = srt.cues.length
        if (cues) {
          srtPath = path.join(videoDir, `${s.id}.srt`)
          fs.writeFileSync(srtPath, srt.text, 'utf8')
        }
      }
      let note = r.note
      const audioMode = body.audioMode === 'replace' ? 'replace' : 'mix'
      if (audioPath || srtPath) {
        const durationSec = await probeDuration(ffmpegBin, outPath) ?? 0
        const tmpOut = path.join(videoDir, `${s.id}.tmp.mp4`)
        let pp = await postProcess(ffmpegBin, outPath, tmpOut, {
          audioPath,
          audioMode,
          audioVolume: Number(body.audioVolume) > 0 ? Math.min(2, Number(body.audioVolume)) : 1,
          fadeOutSec: body.fadeOut !== false ? 2.5 : 0,
          durationSec,
          subtitlePath: srtPath,
          subtitleFontSize: Number(body.subtitleFontSize) || 16,
        })
        // Very old/lean ffmpeg builds lack libass: retry without subtitles
        // rather than losing the whole merge over a filter.
        if (!pp.ok && srtPath && /no such filter|unknown filter|error initializing filter/i.test(pp.error ?? '')) {
          srtPath = null
          pp = await postProcess(ffmpegBin, outPath, tmpOut, {
            audioPath,
            audioMode,
            audioVolume: Number(body.audioVolume) > 0 ? Math.min(2, Number(body.audioVolume)) : 1,
            fadeOutSec: body.fadeOut !== false ? 2.5 : 0,
            durationSec,
          })
          if (pp.ok) note += ' · 字幕烧录不可用（此 ffmpeg 缺 subtitles 滤镜）'
        }
        if (!pp.ok) {
          try { fs.rmSync(tmpOut, { force: true }) } catch {}
          return json(res, 500, { error: `合并成功但后期处理失败: ${pp.error}` })
        }
        fs.renameSync(tmpOut, outPath)
        if (audioPath) note += audioMode === 'replace' ? ' · 已替换为伴奏' : ' · 配乐已混入'
        if (srtPath) note += ` · 已烧录 ${cues} 条字幕`
      } else if (burnSubs) {
        note += ' · 无可烧录字幕（镜头缺对白/歌词段落）'
      }

      s.mergedVideo = `/videos/${outName}`
      s.mergedAt = Date.now()
      s.mergedNote = note
      storyStore.save(s)
      pushEvent({ type: 'story-merged', region: s.region, story: s.id, t: Date.now() })
      try {
        recordVideoMerge({
          storyId: s.id,
          region: s.region,
          mergeDurationMs: mergeMs,
          shotsCount: (s.shots ?? []).length,
        })
      } catch (e) { console.error('[metrics] merge record failed:', e.message) }
      return json(res, 200, { ok: true, url: s.mergedVideo, note, mergeMs, mergedAt: s.mergedAt, shotDurations: s.shotDurations })
    }

    // Download the story's subtitle track (useful even without burning).
    if (/^\/api\/stories\/[^/]+\/srt$/.test(url.pathname) && req.method === 'GET') {
      const s = storyStore.get(url.pathname.split('/')[3])
      if (!s) return json(res, 404, { error: '故事不存在' })
      const shotFiles = (s.shots ?? []).filter((x) => x.localVideo)
      const srt = storyToSrt({ shots: shotFiles }, { durations: s.shotDurations ?? undefined })
      if (!srt.cues.length) return json(res, 400, { error: '没有可生成的字幕（镜头缺少对白/歌词段落）' })
      res.writeHead(200, {
        'Content-Type': 'text/plain; charset=utf-8',
        'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent(`${s.title || s.id}.srt`)}`,
      })
      return res.end(srt.text)
    }

    // Download the whole story as a ZIP (videos + storyboard text).
    if (/^\/api\/stories\/[^/]+\/zip$/.test(url.pathname) && req.method === 'GET') {
      const s = storyStore.get(url.pathname.split('/')[3])
      if (!s) return json(res, 404, { error: '故事不存在' })
      const z = zipStoryVideos(s, videoDir, mediaDir)
      if (!z) return json(res, 400, { error: '还没有已下载的镜头视频' })
      res.writeHead(200, {
        'Content-Type': 'application/zip',
        'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent(z.filename)}`,
        'Content-Length': z.buffer.length,
      })
      return res.end(z.buffer)
    }

    // Delete a story (keeps its jobs unless ?purgeJobs=1).
    if (/^\/api\/stories\/[^/]+$/.test(url.pathname) && req.method === 'DELETE') {
      const id = url.pathname.split('/').pop()
      const s = storyStore.get(id)
      if (!s) return json(res, 404, { error: '故事不存在' })
      // Mark deleted so an in-flight workflow cannot resurrect it via _save()
      // when its current shot finishes and it pauses.
      workflows.markDeleted(id)
      if (url.searchParams.get('purgeJobs') === '1') {
        for (const shot of s.shots ?? []) {
          if (shot.jobId) runner.cancel(shot.jobId)
        }
      }
      storyStore.delete(id)
      if (s.mergedVideo) {
        const f = path.join(videoDir, path.basename(s.mergedVideo))
        if (fs.existsSync(f)) { try { fs.unlinkSync(f) } catch {} }
      }
      return json(res, 200, { ok: true })
    }

    // ================= Music MV: lyrics -> storyboard =================

    // Decompose lyrics into a music-MV storyboard. Returns a ready story that
    // the existing /api/stories/:id/run pipeline can generate.
    if (url.pathname === '/api/music/decompose' && req.method === 'POST') {
      const body = await readBody(req)
      const regionKey = String(body.region ?? 'cn')
      const r = regions[regionKey]
      if (!r) return json(res, 400, { error: `未知站点: ${regionKey}` })
      if (!r.llm.configured) return json(res, 400, { error: `${r.def.label ?? regionKey} 未配置 Key` })
      const lyrics = String(body.lyrics ?? '').trim()
      if (!lyrics) return json(res, 400, { error: '歌词不能为空' })

      const shotRange = Array.isArray(body.shotRange) && body.shotRange.length === 2
        ? body.shotRange.map(Number) : [4, 12]

      // If the caller already has a story, attach to it; else create one.
      const id = `story_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`
      const base = {
        id, story: lyrics, region: regionKey,
        aspectRatio: String(body.aspectRatio ?? '16:9'),
        style: String(body.style ?? '').trim(),
        title: String(body.title ?? '').trim() || '未命名 MV',
        shots: [], status: 'decomposing',
        isMusic: true,
        bpm: Number(body.bpm) > 0 ? Number(body.bpm) : null,
        duration: Number(body.duration) > 0 ? Number(body.duration) : null,
        createdAt: Date.now(), updatedAt: Date.now(),
      }
      storyStore.save(base)

      try {
        const reply = await r.llm.chat(buildMVRequest({
          lyrics,
          bpm: body.bpm,
          duration: body.duration,
          style: base.style,
          shotRange,
          timeSignature: body.timeSignature,
        }))
        const norm = normalizeMVStoryboard(reply.content, {
          maxShots: config.workflow?.maxShots ?? 8,
          duration: body.duration,
          shotRange,
        })
        base.title = String(body.title ?? '').trim() || norm.title
        base.shots = norm.shots
        base.bpm = norm.bpm ?? base.bpm
        base.sections = norm.sections
        base.status = 'ready'
        storyStore.save(base)
        pushEvent({ type: 'music-decomposed', region: regionKey, story: id, shots: norm.shots.length, t: Date.now() })
        return json(res, 200, base)
      } catch (e) {
        storyStore.save({ ...base, status: 'failed', error: e.message })
        const hint = /shots|BAD_STORYBOARD|JSON/i.test(e.message)
          ? '（模型输出可能不完整，可尝试缩短歌词/减少镜头后重试）' : ''
        return json(res, 400, { error: `音乐MV分镜拆解失败: ${e.message}${hint}` })
      }
    }

    // Validate a lyrics file client-side (parse preview without LLM cost).
    if (url.pathname === '/api/music/parse' && req.method === 'POST') {
      const body = await readBody(req)
      const parsed = parseLyrics(String(body.lyrics ?? ''))
      return json(res, 200, {
        timed: parsed.timed,
        count: parsed.segments.length,
        first: parsed.segments.slice(0, 5).map((s) => ({ start: s.start, text: s.text.slice(0, 40) })),
        untimed_lines: parsed.untimed.length,
      })
    }

    // ---- Multi-key management ----
    if (url.pathname === '/api/keys' && req.method === 'POST') {
      const body = await readBody(req)
      // body: { cn: { add?: [keys], remove?: [masked], clear?: true }, intl: {...} }
      for (const key of Object.keys(regions)) {
        const op = body[key]
        if (!op || typeof op !== 'object') continue
        const pool = regions[key].keyPool
        if (op.clear === true) pool.set([])
        if (Array.isArray(op.remove)) for (const m of op.remove) pool.remove(m)
        if (Array.isArray(op.add)) for (const k of op.add) pool.add(k)
        runtimeKeys[key] = pool.keys.map((e) => e.key)
      }
      saveKeys(runtimeKeys)
      pushEvent({ type: 'keys-updated', region: 'system', t: Date.now() })
      console.log('[keys] updated pools')
      return json(res, 200, { ok: true, configured: Object.fromEntries(Object.entries(regions).map(([k, r]) => [k, r.client.configured])) })
    }

    // ---- Jobs: list / create / batch ----
    if (url.pathname === '/api/jobs' && req.method === 'GET') {
      return json(res, 200, store.all().sort((a, b) => b.createdAt - a.createdAt))
    }
    if (url.pathname === '/api/stats' && req.method === 'GET') {
      return json(res, 200, computeStats(store.all()))
    }
    // ---- Export jobs as JSON or CSV (for backup / spreadsheets) ----
    if (url.pathname === '/api/jobs/export' && req.method === 'GET') {
      const fmt = (url.searchParams.get('format') || 'json').toLowerCase()
      const jobs = store.all().sort((a, b) => b.createdAt - a.createdAt)
      if (fmt === 'csv') {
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
        // BOM so Excel opens Chinese text correctly.
        res.writeHead(200, {
          'Content-Type': 'text/csv; charset=utf-8',
          'Content-Disposition': `attachment; filename="agnes-jobs-${Date.now()}.csv"`,
        })
        return res.end('\ufeff' + [head.join(','), ...rows].join('\r\n'))
      }
      res.writeHead(200, {
        'Content-Type': 'application/json; charset=utf-8',
        'Content-Disposition': `attachment; filename="agnes-jobs-${Date.now()}.json"`,
      })
      return res.end(JSON.stringify({ exportedAt: new Date().toISOString(), count: jobs.length, jobs }, null, 2))
    }
    if (url.pathname === '/api/jobs' && req.method === 'POST') {
      const body = await readBody(req)
      const regionKey = String(body.region ?? 'cn')
      if (!regions[regionKey]) return json(res, 400, { error: `未知站点: ${regionKey}` })
      if (!regions[regionKey].client.configured) return json(res, 400, { error: `${regions[regionKey].def.label ?? regionKey} 未配置任何 API Key` })
      const { job, error } = createJob(regionKey, body)
      if (error) return json(res, 400, { error })
      return json(res, 200, job)
    }
    if (url.pathname === '/api/jobs/batch' && req.method === 'POST') {
      const body = await readBody(req)
      const regionKey = String(body.region ?? 'cn')
      if (!regions[regionKey]) return json(res, 400, { error: `未知站点: ${regionKey}` })
      if (!regions[regionKey].client.configured) return json(res, 400, { error: `${regions[regionKey].def.label ?? regionKey} 未配置任何 API Key` })
      const prompts = Array.isArray(body.prompts) ? body.prompts.map((p) => String(p).trim()).filter(Boolean) : []
      if (!prompts.length) return json(res, 400, { error: '提示词列表为空' })
      if (prompts.length > 50) return json(res, 400, { error: '一次最多 50 条' })
      const base = { ...body }
      delete base.prompts
      const created = []
      for (const prompt of prompts) {
        const { job, error } = createJob(regionKey, { ...base, prompt })
        if (job) created.push(job)
        if (error) return json(res, 400, { error })
      }
      return json(res, 200, { created: created.length, jobs: created })
    }

    // ---- Job actions: retry / resume / delete ----
    const actionMatch = url.pathname.match(/^\/api\/jobs\/([^/]+)\/(retry|resume)$/)
    if (actionMatch && req.method === 'POST') {
      const [, id, action] = actionMatch
      const job = store.get(id)
      if (!job) return json(res, 404, { error: '任务不存在' })
      if (!regions[job.region]?.client.configured) return json(res, 400, { error: '该站点未配置 Key' })
      // restart() cancels any in-flight run first, so a retry/resume on a
      // running job can't be silently ignored or clobbered by stale state.
      runner.restart(job, action)
      pushEvent({ type: action, region: job.region, job: id, t: Date.now() })
      return json(res, 200, job)
    }
    if (url.pathname.startsWith('/api/jobs/') && req.method === 'DELETE') {
      const id = url.pathname.split('/').pop()
      const wasRunning = runner.running.has(id)
      // runner.cancel removes the job from the store AND stops future writes,
      // so an in-flight task cannot resurrect itself after deletion.
      runner.cancel(id)
      const vp = path.join(videoDir, `${id}.mp4`)
      if (fs.existsSync(vp)) fs.unlinkSync(vp)
      pushEvent({ type: wasRunning ? 'cancel-running' : 'delete', region: 'system', job: id, t: Date.now() })
      return json(res, 200, { ok: true, cancelled: wasRunning })
    }

    // ---- Uploads: local images (first/last frame, reference) & music ----
    // Raw binary body via fetch(file); type is validated by extension.
    if (url.pathname === '/api/upload/image' && req.method === 'POST') {
      return handleUpload(req, res, url, 'image')
    }
    if (url.pathname === '/api/upload/audio' && req.method === 'POST') {
      return handleUpload(req, res, url, 'audio')
    }

    // ---- Serve uploaded media (images / music) with Range support ----
    if (url.pathname.startsWith('/media/') && req.method === 'GET') {
      const name = path.basename(url.pathname)
      const file = path.join(mediaDir, name)
      if (!fs.existsSync(file)) return json(res, 404, { error: '文件不存在' })
      return serveLocalFile(req, res, file, mediaMime(name))
    }

    // ---- Serve local videos ----
    if (url.pathname.startsWith('/videos/') && req.method === 'GET') {
      const name = path.basename(url.pathname)
      const file = path.join(videoDir, name)
      if (!fs.existsSync(file)) return json(res, 404, { error: '视频文件不存在' })
      return serveLocalFile(req, res, file, 'video/mp4')
    }

    // ================= Dashboard & Templates API =================

    // Dashboard stats
    if (url.pathname === '/api/dashboard/stats' && req.method === 'GET') {
      const hours = Number(url.searchParams.get('hours')) || 24
      return json(res, 200, getDashboardStats({ hours }))
    }
    if (url.pathname === '/api/dashboard/jobs' && req.method === 'GET') {
      const limit = Number(url.searchParams.get('limit')) || 20
      return json(res, 200, getRecentJobs({ limit }))
    }
    if (url.pathname === '/api/templates' && req.method === 'GET') {
      const cat = url.searchParams.get('category')
      return json(res, 200, getTemplates({ category: cat }))
    }
    if (url.pathname === '/api/templates' && req.method === 'POST') {
      const body = await readBody(req)
      const tpl = saveTemplate(body)
      return json(res, 200, { ok: true, template: tpl })
    }
    if (url.pathname.startsWith('/api/templates/') && req.method === 'DELETE') {
      const id = url.pathname.split('/').pop()
      deleteTemplate(id)
      return json(res, 200, { ok: true })
    }

    // ================= Static UI =================
    let staticFile = file || 'index.html'
    const filePath = path.join(__dirname, 'public', staticFile)
    // Prevent path traversal outside the public directory.
    if (!filePath.startsWith(path.join(__dirname, 'public') + path.sep) && filePath !== path.join(__dirname, 'public', 'index.html')) {
      return json(res, 403, { error: 'Forbidden' })
    }
    if (fs.existsSync(filePath) && fs.statSync(filePath).isFile()) {
      const ext = path.extname(filePath)
      const ct = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8' }[ext] ?? 'application/octet-stream'
      res.writeHead(200, { 'Content-Type': ct })
      return res.end(fs.readFileSync(filePath))
    }
    return json(res, 404, { error: 'Not found' })
  } catch (e) {
    // Map client-input errors to 4xx instead of misleading 500s.
    const status = e.status ?? (e.code === 'TOO_LARGE' ? 413 : e.code === 'BAD_JSON' ? 400 : 500)
    if (status >= 500) console.error(e)
    return json(res, status, { error: e.message })
  }
})

const port = config.port ?? 8791
// Friendly errors for common startup failures (port in use / bad ffmpeg path)
// instead of an uncaught 'error' event with a cryptic stack trace.
server.on('error', (e) => {
  if (e.code === 'EADDRINUSE') {
    console.error(`\n✗ 端口 ${port} 已被占用。请先关闭占用该端口的程序，或修改 config.json 的 port。\n`)
  } else {
    console.error('[server] 启动失败:', e.message)
  }
  process.exit(1)
})
server.listen(port, '127.0.0.1', () => {
  console.log(`Agnes Video Studio → http://127.0.0.1:${port}`)
  for (const [key, r] of Object.entries(regions)) {
    console.log(`  [${key}] ${r.def.label ?? key}: ${r.keyPool.size} key(s) — ${r.def.baseUrl}`)
  }
  console.log(`调参: 创建 ${config.createIntervalMs}ms | 罚时 ${config.penaltyMs}ms | 轮询 ${config.pollIntervalMs}ms | 熔断 ${config.cb?.openMs}ms@>${(config.cb?.errorRateThreshold * 100).toFixed(0)}%（两站独立）`)
  autoResume()
})
