/**
 * Dashboard API — 统计概览、Token 消耗、成功率趋势
 * 纯内存/文件存储，无需外部数据库
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

// Data dir defaults to ../data beside this module (so metrics/templates live
// beside jobs/keys even when launched from elsewhere); the server overrides it
// via initDashboardDataDir(config.dataDir) at startup so copies/config-driven
// setups stay deterministic.
const __dirname = path.dirname(fileURLToPath(import.meta.url))
let DATA_DIR = path.resolve(__dirname, '..', 'data')
let METRICS_FILE = path.join(DATA_DIR, 'metrics.json')
let TEMPLATES_FILE = path.join(DATA_DIR, 'templates.json')

/** Point the dashboard at the server's configured data dir. */
export function initDashboardDataDir(dir) {
  DATA_DIR = path.resolve(dir)
  METRICS_FILE = path.join(DATA_DIR, 'metrics.json')
  TEMPLATES_FILE = path.join(DATA_DIR, 'templates.json')
  ensureFiles()
  // No implicit template seeding — see seedTemplates() below.
}

function ensureFiles() {
  fs.mkdirSync(DATA_DIR, { recursive: true })
  if (!fs.existsSync(METRICS_FILE)) fs.writeFileSync(METRICS_FILE, '[]', 'utf8')
  if (!fs.existsSync(TEMPLATES_FILE)) fs.writeFileSync(TEMPLATES_FILE, '[]', 'utf8')
}
// NO disk I/O at import time: files/dirs are created lazily by
// initDashboardDataDir() (the server calls it with config.dataDir at startup)
// or by read* helpers below. Importing this module must be side-effect free so
// tests and alternate data dirs don't get stray files in the default location.

/* ============ Metrics API ============ */

export function recordMetric(event) {
  const metrics = readJSONFile(METRICS_FILE)
  metrics.push({
    ...event,
    id: `met_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
    timestamp: Date.now()
  })
  // 只保留最近 5000 条
  if (metrics.length > 5000) metrics.splice(0, metrics.length - 5000)
  writeJSONFile(METRICS_FILE, metrics)
}

/** 记录视频生成事件 */
export function recordVideoGeneration(data) {
  recordMetric({
    type: 'video_generation',
    storyId: data.storyId,
    region: data.region,
    model: data.model,
    status: data.status,           // 'completed' | 'failed' | 'cancelled'
    durationMs: data.durationMs,
    shotsCount: data.shotsCount,
    totalSeconds: data.totalSeconds,
    tokensUsed: data.tokensUsed,
    error: data.error?.message,
    tokensPrompt: data.tokensPrompt,
    tokensCompletion: data.tokensCompletion,
    mergeDurationMs: data.mergeDurationMs,
    ffmpegUsed: data.ffmpegUsed ?? false
  })
}

/** 记录一次合并成片事件（ffmpeg merge），与生成成功/失败率分开统计 */
export function recordVideoMerge(data) {
  recordMetric({
    type: 'video_merge',
    storyId: data.storyId,
    region: data.region,
    mergeDurationMs: data.mergeDurationMs,
    shotsCount: data.shotsCount,
  })
}

/** 记录提示词优化事件（含真实 LLM token 用量） */
export function recordPromptOptimize(data) {
  const u = data.usage ?? {}
  recordMetric({
    type: 'prompt_optimize',
    originalPrompt: data.originalPrompt,
    optimizedPrompt: data.optimizedPrompt,
    tokensSaved: data.tokensSaved,
    qualityScore: data.qualityScore,
    tokensPrompt: u.prompt_tokens ?? 0,
    tokensCompletion: u.completion_tokens ?? 0,
    tokensUsed: u.total_tokens ?? (u.prompt_tokens ?? 0) + (u.completion_tokens ?? 0),
    rule: data.rule ?? null,
  })
}

/** 记录一次 LLM 对话 token 用量（流式聊天/Agent） */
export function recordLlmUsage(data) {
  const u = data.usage ?? {}
  recordMetric({
    type: 'llm_usage',
    region: data.region ?? null,
    model: data.model ?? null,
    tokensPrompt: u.prompt_tokens ?? 0,
    tokensCompletion: u.completion_tokens ?? 0,
    tokensUsed: u.total_tokens ?? (u.prompt_tokens ?? 0) + (u.completion_tokens ?? 0),
  })
}

/* ============ 聚合查询 ============ */

export function getDashboardStats({ hours = 24 } = {}) {
  // Guard against Infinity/NaN from crafted query params: bucketMs would become
  // Infinity, idx NaN, and `timeline[NaN].total++` would throw (HTTP 500).
  const h = Number.isFinite(hours) && hours > 0 ? Math.min(hours, 8760) : 24
  hours = h
  const since = Date.now() - hours * 3600 * 1000
  const metrics = readJSONFile(METRICS_FILE).filter(m => m.timestamp >= since)

  const video = metrics.filter(m => m.type === 'video_generation')
  const success = video.filter(m => m.status === 'completed')
  const failed = video.filter(m => m.status === 'failed')

  // Token consumption comes from LLM calls (prompt compile / chat); the video
  // generation API itself reports no token usage. Count all events that carry
  // tokensUsed so the dashboard's "Tokens" reflects real LLM spend.
  const tokenEvents = metrics.filter((m) => Number(m.tokensUsed) > 0)
  const totalTokens = tokenEvents.reduce((s, m) => s + (m.tokensUsed || 0), 0)
  const avgDuration = video.length ? video.reduce((s, m) => s + (m.durationMs || 0), 0) / video.length : 0
  const avgTokens = tokenEvents.length ? totalTokens / tokenEvents.length : 0
  // Merge time comes from dedicated video_merge events (kept separate from
  // generation success/failure counts). Fall back to legacy ffmpegUsed metrics.
  const merges = metrics.filter(m => m.type === 'video_merge' || (m.type === 'video_generation' && m.ffmpegUsed))
  const avgMergeMs = merges.length
    ? merges.reduce((s, m) => s + (m.mergeDurationMs || 0), 0) / merges.length
    : 0

  const byRegion = {}
  for (const m of video) {
    byRegion[m.region] = (byRegion[m.region] || 0) + 1
  }

  // Hourly buckets for the mini trend chart (oldest → newest).
  // `since` is captured above, but recordMetric() stamps events with its own
  // Date.now(); an event can therefore carry a timestamp a millisecond past
  // the window edge. Clamp into range rather than dropping it, so the buckets
  // always sum to totalJobs (dropping made CI report 0 totals where a local
  // run reported 3).
  const bucketCount = Math.min(24, Math.max(1, Math.round(hours)))
  const bucketMs = (hours * 3600 * 1000) / bucketCount
  const now = Date.now()
  const timeline = Array.from({ length: bucketCount }, (_, i) => ({ total: 0, success: 0, failed: 0 }))
  for (const m of video) {
    const raw = Math.floor((m.timestamp - since) / bucketMs)
    const idx = raw >= bucketCount ? bucketCount - 1 : raw
    if (idx < 0 || idx >= bucketCount) continue
    timeline[idx].total++
    if (m.status === 'completed') timeline[idx].success++
    else if (m.status === 'failed') timeline[idx].failed++
  }
  // Label each bucket with the wall-clock hour it ends at (HH:00).
  const labeledTimeline = timeline.map((b, i) => {
    const end = since + (i + 1) * bucketMs
    const d = new Date(Math.min(end, now))
    return { hour: `${String(d.getHours()).padStart(2, '0')}:00`, ...b }
  })

  return {
    periodHours: hours,
    totalJobs: video.length,
    successCount: success.length,
    failedCount: failed.length,
    successRate: video.length ? (success.length / video.length) : 0,
    totalTokens,
    avgTokensPerJob: Math.round(avgTokens),
    avgDurationSec: Math.round(avgDuration / 1000),
    avgMergeSec: Math.round(avgMergeMs / 1000),
    byRegion,
    timeline: labeledTimeline,
    recentFailures: failed.slice(-5).map(m => ({
      id: m.storyId, error: m.error, region: m.region, time: new Date(m.timestamp).toISOString()
    }))
  }
}

/** 最近 N 次任务详情 */
export function getRecentJobs({ limit = 20 } = {}) {
  return readJSONFile(METRICS_FILE)
    .filter(m => m.type === 'video_generation')
    .sort((a, b) => b.timestamp - a.timestamp)
    .slice(0, limit)
    .map(m => ({
      id: m.storyId,
      status: m.status,
      region: m.region,
      durationSec: Math.round((m.durationMs || 0) / 1000),
      shots: m.shotsCount,
      seconds: m.totalSeconds,
      tokens: m.tokensUsed,
      error: m.error,
      time: new Date(m.timestamp).toLocaleString()
    })
  )
}

/* ============ 模板库 ============ */

export const PRESET_TEMPLATES = [
  {
    id: 'template_cyberpunk',
    name: '赛博朋克风',
    category: 'style',
    prompt: 'cinematic, cyberpunk, neon, neon lights, rain, wet streets, high contrast, volumetric fog, 8k, cinematic lighting',
    tags: ['cyberpunk', 'night', 'city'],
    tagsZh: ['赛博朋克', '夜景', '城市']
  },
  {
    id: 'template_warm_nostalgia',
    name: '温暖怀旧',
    category: 'style',
    prompt: 'warm, nostalgic, film grain, golden hour, soft lighting, vintage film, kodak portra 400',
    tags: ['nostalgic', 'warm', 'film'],
    tagsZh: ['怀旧', '温暖', '胶片感']
  },
  {
    id: 'template_ink_wash',
    name: '水墨国风',
    category: 'style',
    prompt: 'chinese ink wash painting, ink wash style, misty mountains, bamboo, mist, monochrome, sumi-e, zen',
    tags: ['chinese', 'ink', 'traditional'],
    tagsZh: ['水墨', '国风', '禅意']
  },
  {
    id: 'template_anime',
    name: '新海诚风格',
    category: 'style',
    prompt: 'makoto shinkai style, lens flare, comet, beautiful detailed sky, clouds, lens flare, vibrant colors, 8k, masterpiece',
    tags: ['anime', 'shinkai', 'sky'],
    tagsZh: ['新海诚', '天空', '彗星']
  },
  {
    id: 'template_mv_upbeat',
    name: '快节奏 MV',
    category: 'music_mv',
    prompt: 'beat_cut, fast_paced, sync to beat, dynamic camera, quick cuts, high energy',
    tags: ['mv', 'fast', 'energetic'],
    tagsZh: ['快节奏', 'MV', '动感']
  },
  {
    id: 'template_mv_ballad',
    name: '抒情 MV',
    category: 'music_mv',
    prompt: 'slow_paced, emotional, cinematic, soft lighting, emotional storytelling, tear-jerking',
    tags: ['mv', 'ballad', 'emotional'],
    tagsZh: ['抒情', 'MV', '催泪']
  }
]

function readTemplates() {
  try { return JSON.parse(fs.readFileSync(TEMPLATES_FILE, 'utf8')) }
  catch { return [] }
}

// One-time seed of built-in preset templates on first run.
// Runs from initDashboardDataDir() — never at import time — so that importing
// this module stays side-effect free and the seed lands in the *configured*
// data dir rather than the default one.
// Off by default: a seeded store would make `getTemplates()` non-empty before
// the user has saved anything, which breaks upsert/delete semantics. Callers
// that want the presets import PRESET_TEMPLATES and POST them explicitly.
export function seedTemplates(list = PRESET_TEMPLATES) {
  const existing = readTemplates()
  const ids = new Set(existing.map(t => t.id))
  const merged = [...existing, ...list.filter(t => !ids.has(t.id))]
  writeTemplates(merged)
  return merged
}
function writeTemplates(list) {
  writeJSONFile(TEMPLATES_FILE, list)
}

export function getTemplates({ category } = {}) {
  const all = readTemplates()
  return category ? all.filter(t => t.category === category) : all
}

export function saveTemplate(template) {
  const list = readTemplates()
  const id = template.id || `tpl_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`
  const now = Date.now()
  const tpl = { ...template, id, createdAt: now, updatedAt: now }
  const exists = list.findIndex(t => t.id === id)
  if (exists >= 0) list[exists] = tpl
  else list.push(tpl)
  writeTemplates(list)
  return tpl
}

export function deleteTemplate(id) {
  const list = readTemplates().filter(t => t.id !== id)
  writeTemplates(list)
}

function readJSONFile(file, fallback = []) {
  try {
    const data = JSON.parse(fs.readFileSync(file, 'utf8'))
    return Array.isArray(data) ? data : fallback
  } catch { return fallback }
}
function writeJSONFile(file, data) { const tmp = file + '.tmp'; fs.writeFileSync(tmp, JSON.stringify(data, null, 2), 'utf8'); fs.renameSync(tmp, file) }