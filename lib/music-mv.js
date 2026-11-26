/**
 * Music MV decomposition — turns lyrics (+ optional audio cues) into a
 * storyboard of H3-grade shots using the Agnes LLM.
 *
 * This is the Node bridge for the `agnes-music-video-prompt` skill: the skill
 * documents the methodology, this implements it against the live LLM client.
 *
 * Design: no audio decoding in Node (browsers handle audio better). The caller
 * may pass bpm/duration analysed client-side via Web Audio API; when absent we
 * let the model estimate a tempo and pace the shots from lyric density.
 */

export const MV_SYSTEM_PROMPT = `你是专业的音乐MV分镜导演。把用户给的歌词（可带BPM/时长等元信息）拆成可直接用于 Agnes Video 2.5 Flash 的镜头列表。

【输出格式】只输出一个 JSON 对象，不要任何解释、不要代码围栏：
{
  "title": "MV标题（12字以内）",
  "bpm": 128,
  "sections": ["主歌A", "副歌"],
  "shots": [
    {
      "n": 1,
      "prompt": "完整视频提示词",
      "seconds": "5",
      "transition": "hard_cut",
      "beat_position": "1.1",
      "section": "主歌A"
    }
  ]
}

【分镜原则】
1. 镜头切点必须落在音乐的节拍/段落边界上，不要随机切。
2. 段落（主歌/副歌/桥段）边界处必须用 hard_cut 硬切。
3. 每个镜头 4–12 秒（seconds 用字符串）。副歌可短(3-5s)，主歌可长(6-12s)。
4. 全片保持视觉统一：同一主角的外观(发型/服装/体型)在每个镜头用最简短方式重复锚定，色调和风格一致。
5. 情绪随歌曲走：主歌铺垫→副歌高潮→桥段转折→末段释放。

【每个 prompt 的内部结构（H3 三字段，英文为主，可含中文台词）】
每个镜头的 prompt 必须以 integrated_multimodal_description: 开头，并在末尾另起两行写声音字段。
严格照抄这个骨架（把 <> 换成内容），字段名和英文冒号不能改：

integrated_multimodal_description: [Shot N] <风格锚点>
1) 主体与场景：<身份、外观、服装、环境、时间、景别、机位在哪侧>
2) 动作与变化：<起始→方向→接触/反应→结束，每个事件带可视判据>
3) 镜头语言：<运动类型+幅度+速度，或 Static Shot；切点理由>
4) 视觉风格：<光源与色温、光比、色彩关系、材质、成像质量>
5) 声音与节奏：<与画面同步的声音事件；台词用 <d> 标签，如 The woman (S1) says: <d>[Chinese] 原句</d>>
6) 一致性要求：<本镜内什么不能变；多镜头补锁定句>

overall_soundscape: <环境声/动作声/非语言人声，1-4 句>
non_diegetic_music: <配乐描述（乐器+速度+情绪），没有配乐就写 N/A>

⚠️ overall_soundscape 和 non_diegetic_music 这两行是**必填**，缺一行都算失败。non_diegetic_music 不要留空，没有配乐必须写 N/A。

【硬性禁令】
- 正文不要出现参数行（model=/seconds= 等）
- 禁止空词：电影感、震撼、史诗、高级感、大片感
- 禁止比喻词：like / as if / similar to
- 情绪写成"平实词 + 一个物理锚点"，不要成语

用中文写作（术语和 <d> 标签可保留英文）。`

/**
 * Parse lyrics into timestamped segments. Supports LRC `[mm:ss.xx]`, plain
 * text, and simple `00:12 歌词` lines.
 */
const META_RE = /^(作词|作曲|编曲|制作|制作人|词|曲|原唱|翻唱|混音|母带|时长|专辑|演唱|和声)\s*[:：]/

function isMeta(text) {
  const t = text.trim()
  if (META_RE.test(t)) return true
  // Bracketed credit lines like [作词:某] left over after timestamp stripping.
  if (/^[[【(（]\s*(作词|作曲|编曲|制作|时长|专辑|演唱)/.test(t)) return true
  return false
}

export function parseLyrics(text) {
  const lines = String(text ?? '').split(/\r?\n/)
  const segs = []
  const noTime = []
  for (const line of lines) {
    const t = line.trim()
    if (!t) continue
    // [mm:ss.xx] or [mm:ss.xxx]
    const m = t.match(/^\[(\d{1,2}):(\d{2})(?:[.:](\d{1,3}))?\]\s*(.*)$/)
    if (m) {
      const mm = +m[1], ss = +m[2]
      const frac = m[3] ? +(`0.${m[3]}`) : 0
      const start = mm * 60 + ss + frac
      const content = m[4].trim()
      if (content && !isMeta(content)) segs.push({ start, text: content })
      continue
    }
    // "00:12.34 歌词" (no brackets)
    const m2 = t.match(/^(\d{1,2}):(\d{2})(?:\.(\d{1,2}))?\s+(.+)$/)
    if (m2) {
      const start = +m2[1] * 60 + +m2[2] + (m2[3] ? +(`0.${m2[3]}`) : 0)
      const content = m2[4].trim()
      if (!isMeta(content)) segs.push({ start, text: content })
      continue
    }
    // Metadata lines like "作词 : xxx" → skip
    if (isMeta(t)) continue
    noTime.push(t)
  }

  if (segs.length) {
    // Fill in end times from the next segment's start.
    segs.sort((a, b) => a.start - b.start)
    for (let i = 0; i < segs.length; i++) {
      segs[i].end = i + 1 < segs.length ? segs[i + 1].start : null
    }
    return { segments: segs, timed: true, untimed: noTime }
  }
  return { segments: noTime.map((t) => ({ text: t, start: null, end: null })), timed: false, untimed: noTime }
}

/** Build the decomposition request for the LLM client. */
export function buildMVRequest({ lyrics, bpm, duration, style, shotRange = [4, 12], timeSignature = '4/4' }) {
  const parsed = parseLyrics(lyrics)
  const notes = []
  if (bpm) notes.push(`BPM：${bpm}`)
  if (duration) notes.push(`总时长：${duration} 秒`)
  notes.push(`拍号：${timeSignature}`)
  if (style) notes.push(`视觉风格：${style}`)
  notes.push(`单镜头时长：${shotRange[0]}–${shotRange[1]} 秒`)
  if (!parsed.timed) notes.push('歌词没有时间标签，请按句数均分时间轴')
  else notes.push(`歌词已有时间标签，共 ${parsed.segments.length} 句，请以这些时间点为切分参考`)

  return {
    system: MV_SYSTEM_PROMPT,
    messages: [{
      role: 'user',
      content: `请把下面这首歌词拆成音乐MV分镜：\n\n【歌词】\n${lyrics}${notes.length ? `\n\n【约束】\n${notes.join('\n')}` : ''}`,
    }],
    maxTokens: 8000,
    temperature: 0.7,
  }
}

/**
 * Validate + normalize the model's output into our canonical storyboard.
 * Mirrors storyboard.js but adds music-specific fields (beat_position,
 * section, bpm) and clamps them.
 */
export function normalizeMVStoryboard(raw, { maxShots = 20, duration, shotRange = [4, 12] } = {}) {
  const obj = typeof raw === 'string' ? extractJson(raw) : raw
  if (!obj || !Array.isArray(obj.shots) || !obj.shots.length) {
    const e = new Error('模型没有返回有效的分镜 JSON（缺少 shots 数组）')
    e.code = 'BAD_STORYBOARD'
    throw e
  }
  // Clamp every shot to the user-selected per-shot duration range.
  const [minSec, maxSec] = Array.isArray(shotRange) && shotRange.length === 2
    ? [Number(shotRange[0]) || 4, Number(shotRange[1]) || 12]
    : [4, 12]
  const lo = Math.min(minSec, maxSec)
  const hi = Math.max(minSec, maxSec)
  const shots = []
  const total = duration ? Number(duration) : null
  let cursor = 0
  for (const s of obj.shots.slice(0, maxShots)) {
    let prompt = String(s?.prompt ?? '').trim()
    if (!prompt) continue
    prompt = ensureSoundFields(prompt, obj, s)
    let sec = parseInt(String(s?.seconds ?? '5'), 10)
    if (!Number.isFinite(sec)) sec = Math.round((lo + hi) / 2)
    sec = Math.min(hi, Math.max(lo, sec))
    const start = s?.start_time ? String(s.start_time) : (total ? fmtClock(cursor) : null)
    cursor += sec
    shots.push({
      n: shots.length + 1,
      prompt,
      seconds: String(sec),
      transition: ['hard_cut', 'crossfade', 'beat_cut', 'fade'].includes(String(s?.transition)) ? String(s.transition) : 'beat_cut',
      beat_position: String(s?.beat_position ?? '').trim() || null,
      section: String(s?.section ?? '').trim() || null,
      lyrics_segment: String(s?.lyrics_segment ?? '').trim() || null,
      start_time: start,
      end_time: s?.end_time ? String(s.end_time) : (total ? fmtClock(cursor) : null),
      jobId: null,
      status: 'pending',
      videoUrl: null,
      localVideo: null,
      error: null,
    })
  }
  if (!shots.length) {
    const e = new Error('分镜里没有任何有效镜头')
    e.code = 'BAD_STORYBOARD'
    throw e
  }
  return {
    title: String(obj.title ?? '').trim().slice(0, 40) || '未命名 MV',
    bpm: Number(obj.bpm) > 0 ? Number(obj.bpm) : null,
    sections: Array.isArray(obj.sections) ? obj.sections.map(String).slice(0, 20) : [],
    shots,
  }
}

function fmtClock(totalSec) {
  const s = Math.max(0, Math.round(totalSec))
  const m = Math.floor(s / 60)
  const rest = s % 60
  return `${String(m).padStart(2, '0')}:${String(rest).padStart(2, '0')}.00`
}

/**
 * Guarantee the H3 sound fields exist. The model sometimes emits only the six
 * numbered sections and drops the two top-level fields; deriving them keeps
 * every shot structurally complete without a second LLM round-trip.
 */
function ensureSoundFields(prompt, obj, shot) {
  let out = String(prompt ?? '').trim()
  if (!out) return out

  // Accept both half-width ':' and full-width '：' — Agnes models commonly
  // emit full-width colons in Chinese output.
  const hasSoundscape = /^\s*overall_soundscape\s*[:：]/im.test(out)
  const hasMusic = /^\s*non_diegetic_music\s*[:：]/im.test(out)

  if (!hasSoundscape || !hasMusic) {
    // Extract section 5 (声音与节奏) as the soundscape basis if present.
    const s5 = out.match(/^\s*5\)\s*声音与节奏\s*[:：]\s*(.+)$/m)
    const style = String(obj.style ?? '').trim()

    if (!hasSoundscape) {
      const base = s5 ? s5[1].trim() : '环境声与动作声'
      out += `\n\noverall_soundscape: ${base}`
    }
    if (!hasMusic) {
      // Infer a musical direction from bpm/style rather than leaving it blank.
      const bpm = Number(obj.bpm) > 0 ? `${obj.bpm} BPM` : '中等速度'
      const vibe = style ? `，${style}` : ''
      out += `\n\nnon_diegetic_music: ${bpm}配乐${vibe}，情绪随段落起伏`
    }
  }
  return out
}

function extractJson(text) {
  if (!text) return null
  let s = String(text).trim()
  const fence = s.match(/```(?:json)?\s*([\s\S]*?)```/i)
  if (fence) s = fence[1].trim()
  try { return JSON.parse(s) } catch {}
  const start = s.indexOf('{')
  if (start < 0) return null
  const candidate = balancedSlice(s, start)
  if (candidate === null) return null
  try { return JSON.parse(candidate) } catch {}
  // Common LLM formatting faults: missing commas between members, trailing
  // commas, truncated tails. Repair and retry.
  const repaired = repairJson(candidate)
  if (repaired) {
    try { return JSON.parse(repaired) } catch {}
  }
  return null
}

/** Return the substring from `start` through its matching brace, or null. */
function balancedSlice(s, start) {
  let depth = 0, inStr = false, esc = false
  for (let i = start; i < s.length; i++) {
    const c = s[i]
    if (inStr) {
      if (esc) esc = false
      else if (c === '\\') esc = true
      else if (c === '"') inStr = false
      continue
    }
    if (c === '"') inStr = true
    else if (c === '{') depth++
    else if (c === '}') {
      depth--
      if (depth === 0) return s.slice(start, i + 1)
    }
  }
  // Unterminated: return what we have so repairJson can close it.
  return s.slice(start)
}

/** Best-effort repair of malformed LLM JSON (truncated or missing commas). */
function repairJson(s) {
  let out = s
  // Close an open string first.
  let inStr = false, esc = false
  for (const c of out) {
    if (inStr) {
      if (esc) esc = false
      else if (c === '\\') esc = true
      else if (c === '"') inStr = false
    } else if (c === '"') inStr = true
  }
  if (inStr) out += '"'

  // Insert missing commas between members: `"` or `}` or `]` (value end)
  // followed by whitespace and a new `"` key, with no comma between.
  // e.g. `"prompt": "..." \n "seconds": "10"` → insert a comma.
  out = insertMissingCommas(out)

  // Track unclosed arrays/objects (ignoring those inside strings).
  const stack = []
  inStr = false; esc = false
  for (const c of out) {
    if (inStr) {
      if (esc) esc = false
      else if (c === '\\') esc = true
      else if (c === '"') inStr = false
      continue
    }
    if (c === '"') inStr = true
    else if (c === '{') stack.push('}')
    else if (c === '[') stack.push(']')
    else if (c === '}' || c === ']') stack.pop()
  }
  while (stack.length) out += stack.pop()
  // Drop a trailing comma before a closer.
  out = out.replace(/,\s*([}\]])/g, '$1')
  return out
}

/**
 * Insert a comma where an LLM omitted one between object members.
 * Scans char-by-char so commas inside strings are never touched.
 */
function insertMissingCommas(s) {
  let out = ''
  let inStr = false, esc = false
  let closedAt = -1   // index (in out) where a string/object/array just closed
  for (let i = 0; i < s.length; i++) {
    const c = s[i]
    if (inStr) {
      out += c
      if (esc) esc = false
      else if (c === '\\') esc = true
      else if (c === '"') { inStr = false; closedAt = out.length - 1 }
      continue
    }
    out += c
    if (c === '"') { inStr = true; continue }
    if (c === '}' || c === ']') { closedAt = out.length - 1; continue }
    if (closedAt >= 0) {
      // We are past a closed value and hit a non-space char that is not a
      // comma or a closer → a comma may be missing.
      if (c === ',') { closedAt = -1; continue }
      if (c === '}' || c === ']') { closedAt = -1; continue }
      if (c === ':') { closedAt = -1; continue } // this was a KEY, not a value
      // Insert the missing comma at the closure point.
      out = out.slice(0, closedAt + 1) + ',' + out.slice(closedAt + 1)
      closedAt = -1
    }
  }
  return out
}