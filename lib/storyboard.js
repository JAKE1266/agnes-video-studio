/**
 * Storyboard decomposer — turns a story into ordered shots using the LLM,
 * applying the agnes-video-prompt methodology (each shot is a H3-grade prompt
 * that can be sent straight to Agnes Video).
 *
 * The model must return strict JSON; we parse defensively because LLMs love to
 * wrap JSON in prose or code fences.
 */

export const DECOMPOSE_SYSTEM = `你是专业分镜师，把用户的故事拆成可直接用于 Agnes Video 2.5 Flash 生成的镜头列表。

【输出格式】只输出一个 JSON 对象，不要任何解释、不要代码围栏：
{
  "title": "给这个故事起个短标题（12字以内）",
  "shots": [
    {
      "n": 1,
      "prompt": "这个镜头的完整视频提示词",
      "seconds": "5",
      "transition": "与下一个镜头的转场方式（如：硬切 / 淡入淡出 / 推近）"
    }
  ]
}

【拆镜规则】
1. 每个镜头 4–12 秒（seconds 用字符串）。总镜头数控制在 2–6 个，够讲清故事即可。
2. 只有引入新主体、新空间、新状态、新时间或新视角时才切镜；仅改变距离或轻微角度时，用运镜而不是切镜。
3. 相邻镜头必须保持视觉连续性：同一人物的外观（发型/服装/体型）在每个镜头里都要用最简短的方式重复锚定，不要因为"前面说过"就省略。
4. 每个镜头的 prompt 必须包含：主体与场景（身份/服装/环境/时间）→ 动作与变化（起始→方向→结束）→ 镜头语言（运动类型+幅度+速度，或固定镜头）→ 视觉风格（光源/色温/光比/材质）→ 声音（环境声/动作声，对白用 <d> 标签）。写成连贯的一段话，不要分点、不要加字段名。
5. 所有镜头共享同一套视觉风格与色调，保证成片像同一部片子。
6. 禁止空词：电影感、震撼、史诗、高级感。禁止比喻词 like / as if / similar to。
7. 情绪写成"平实词 + 一个物理锚点"，例如：尴尬，客套的笑容消失，他咽了口口水。

用中文写 prompt（专业术语和 <d> 内的语言标签可保留英文）。`

/**
 * Extract the first balanced JSON object from a string (handles code fences
 * and surrounding prose). Returns null when nothing parses.
 */
export function extractJson(text) {
  if (!text) return null
  let s = String(text).trim()
  // Strip code fences if present.
  const fence = s.match(/```(?:json)?\s*([\s\S]*?)```/i)
  if (fence) s = fence[1].trim()
  // Fast path.
  try { return JSON.parse(s) } catch {}
  // Balanced-brace scan for the first complete object.
  const start = s.indexOf('{')
  if (start < 0) return null
  let depth = 0
  let inStr = false
  let esc = false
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
      if (depth === 0) {
        try { return JSON.parse(s.slice(start, i + 1)) } catch { return null }
      }
    }
  }
  return null
}

/**
 * Validate + normalize the model's storyboard into our canonical shape.
 * Clamps seconds to 4–12, renumbers shots, drops empty prompts.
 */
export function normalizeStoryboard(raw, { maxShots = 8 } = {}) {
  const obj = typeof raw === 'string' ? extractJson(raw) : raw
  if (!obj || !Array.isArray(obj.shots) || !obj.shots.length) {
    const e = new Error('模型没有返回有效的分镜 JSON（缺少 shots 数组）')
    e.code = 'BAD_STORYBOARD'
    throw e
  }
  const shots = []
  for (const s of obj.shots.slice(0, maxShots)) {
    const prompt = String(s?.prompt ?? '').trim()
    if (!prompt) continue
    let sec = parseInt(String(s?.seconds ?? '5'), 10)
    if (!Number.isFinite(sec)) sec = 5
    sec = Math.min(12, Math.max(4, sec))
    shots.push({
      n: shots.length + 1,
      prompt,
      seconds: String(sec),
      transition: String(s?.transition ?? '').trim(),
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
    title: String(obj.title ?? '').trim().slice(0, 40) || '未命名故事',
    shots,
  }
}

/** Build the decompose request for the LLM client. */
export function buildDecomposeRequest({ story, shotCount, aspectRatio, style }) {
  const notes = []
  if (shotCount) notes.push(`镜头数量：大约 ${shotCount} 个`)
  if (aspectRatio) notes.push(`画幅：${aspectRatio}`)
  if (style) notes.push(`视觉风格：${style}`)
  return {
    system: DECOMPOSE_SYSTEM,
    messages: [{
      role: 'user',
      content: `请把下面的故事拆成分镜：\n\n【故事】\n${story}${notes.length ? `\n\n【要求】\n${notes.join('\n')}` : ''}`,
    }],
    maxTokens: 3000,
    temperature: 0.7,
  }
}
