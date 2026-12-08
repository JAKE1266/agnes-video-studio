/**
 * Prompt linter — JS port of the `agnes-video-prompt` skill's lint_prompt.py,
 * covering the structural checks that matter for the web UI. It is a PROBE,
 * not a verdict: a miss means "no recognized pattern", so always read the text.
 *
 * Checks: H3 three fields + order, parameter lines, [Shot N] numbering and
 * timecodes, dialogue tags/speaker ids, empty words, simile words, soundscape
 * N/A handling, and character scale (diagnostic signal, not budget).
 */

const FIELD_ORDER = ['integrated_multimodal_description', 'overall_soundscape', 'non_diegetic_music']
const SIX_FIELDS = ['subject_definitions', 'summary', 'retention_analysis', 'detailed_description', 'overall_soundscape', 'non_diegetic_music']
const EMPTY_WORDS = ['电影感', '震撼', '史诗', '高级感', '高级质感', '大片感', 'cinematic master', 'epic', 'stunning', 'photorealistic masterpiece']
const SIMILES = ['like a', 'as if', 'similar to', '像是', '如同', '仿佛']

// `^\s*...` with the `m` flag backtracks across newlines and is O(n²) on
// whitespace-heavy input (ReDoS). Restrict to horizontal whitespace and test
// per-line, which is linear. Guard the whole linter with a length cap too.
const PARAM_LINE_RE = /^[ \t]*(model|seconds|size|aspect_ratio|mode|seed|n)[ \t]*=/im
function hasParamLine(text) {
  // Only scan the first 128KB; a parameter line is at the start of some line,
  // so this is both safe and sufficient for any realistic prompt.
  return PARAM_LINE_RE.test(String(text ?? '').slice(0, 128 * 1024))
}
const MAX_LINT_CHARS = 128 * 1024

export function lintPrompt(text, { seconds = 12, mode = 'text', format = 'h3' } = {}) {
  const rawText = String(text ?? '')
  const truncated = rawText.length > MAX_LINT_CHARS
  text = truncated ? rawText.slice(0, MAX_LINT_CHARS) : rawText
  const lines = text.split(/\r?\n/)
  const issues = []
  const add = (level, code, msg) => issues.push({ level, code, message: msg })
  if (truncated) add('WARN', 'TRUNCATED', `提示词超过 ${MAX_LINT_CHARS / 1024}KB，仅机检前 ${MAX_LINT_CHARS / 1024}KB`)

  // 1. Field presence + order
  const fields = format === 'six' ? SIX_FIELDS : FIELD_ORDER
  const found = []
  for (const f of fields) {
    const idx = lines.findIndex((l) => new RegExp(`^\\s*${f}\\s*:`, 'i').test(l))
    if (idx < 0) add('WARN', 'MISSING_FIELD', `缺少字段 ${f}:`)
    else found.push({ f, idx })
  }
  // Verify order of the fields that exist
  let last = -1
  let outOfOrder = false
  for (const { idx } of found) {
    if (idx < last) outOfOrder = true
    last = idx
  }
  if (outOfOrder) add('ERROR', 'FIELD_ORDER', `字段顺序错误，应为: ${fields.join(' → ')}`)

  // 2. Parameter lines must not be in the body
  if (hasParamLine(text)) add('WARN', 'PARAM_IN_BODY', '正文里出现参数行（model=/seconds= 等），应单独写')

  // 3. Shot numbering + timecodes
  const shots = [...text.matchAll(/\[Shot\s+(\d+)\]/gi)].map((m) => +m[1])
  if (!shots.length) add('WARN', 'NO_SHOT', '没有 [Shot N] 镜头标记')
  if (shots.length && shots[0] !== 1) add('ERROR', 'SHOT_START', '第一个镜头必须是 [Shot 1]')
  for (let i = 1; i < shots.length; i++) {
    if (shots[i] !== shots[i - 1] + 1) {
      add('ERROR', 'SHOT_SEQ', `镜头编号不连续: [Shot ${shots[i - 1]}] → [Shot ${shots[i]}]`)
      break
    }
  }
  const tc = [...text.matchAll(/At\s+(\d+):(\d{2})\.(\d{3})/gi)].map((m) => +m[1] * 60 + +m[2] + +m[3] / 1000)
  if (tc.length) {
    if (tc[0] <= 0) add('ERROR', 'TIMECODE', '第一个时间码必须 > 0')
    for (let i = 1; i < tc.length; i++) {
      if (tc[i] <= tc[i - 1]) { add('ERROR', 'TIMECODE', `时间码未严格递增: ${tc[i - 1]} → ${tc[i]}`); break }
    }
    const s = Number(seconds) || 12
    if (tc.some((t) => t >= s)) add('WARN', 'TIMECODE_RANGE', `有时间码超出视频时长 ${s} 秒`)
  }

  // 4. Dialogue tags + speaker ids
  const openD = (text.match(/<d>/g) || []).length
  const closeD = (text.match(/<\/d>/g) || []).length
  if (openD !== closeD) add('ERROR', 'DIALOG_TAG', `<d> 标签不配对（开 ${openD} / 闭 ${closeD}）`)
  if (openD) {
    const speakers = (text.match(/\(S\d+(?:,S\d+)*\)/g) || []).length
    if (!speakers) add('WARN', 'SPEAKER_ID', '有对白但没有 (S1) 说话人编号')
  }

  // 5. Empty words / similes
  for (const w of EMPTY_WORDS) {
    if (text.toLowerCase().includes(w.toLowerCase())) add('WARN', 'EMPTY_WORD', `空词「${w}」无法截图验收，应补物理锚点或删除`)
  }
  for (const w of SIMILES) {
    if (text.toLowerCase().includes(w.toLowerCase())) add('WARN', 'SIMILE', `比喻词「${w}」可能被字面渲染`)
  }

  // 6. Soundscape / music
  const musicLine = lines.find((l) => /^\s*non_diegetic_music\s*:/i.test(l))
  if (musicLine && !/\bN\/A\b/i.test(musicLine) && musicLine.split(':').slice(1).join(':').trim().length === 0) {
    add('WARN', 'EMPTY_MUSIC', 'non_diegetic_music 留空会导致模型自己补配乐；不要就写 N/A')
  }

  // 7. Character scale (diagnostic, not budget)
  const len = text.length
  const s = Number(seconds) || 12
  const [lo, hi] = s <= 6 ? [1200, 3000] : [2500, 5000]
  let scale = 'OK'
  if (len < lo) scale = 'SHORT'
  else if (len > hi) scale = 'LONG'
  if (scale !== 'OK') add('INFO', 'SCALE', `字符数 ${len}（${s}s 常态区间 ${lo}-${hi}）${scale === 'SHORT' ? '，检查是否约束不足' : '，先查重复再考虑压缩'}`)

  const errors = issues.filter((i) => i.level === 'ERROR').length
  const warnings = issues.filter((i) => i.level === 'WARN').length
  return {
    ok: errors === 0,
    errors,
    warnings,
    scale,
    chars: len,
    issues,
  }
}

/**
 * Lint for the v0.32.4 three-part / Mix rules. This is a PROBE, not a verdict.
 * Checks the official three-part shell (参考素材说明/核心创意/画面过程描述),
 * per-segment 正向＋反向 pairs, ▍ constraint blocks, <Picture N>/<Audio N>
 * placeholders, and the attached API request body — plus the shared empty-word
 * and parameter-line checks. Mix additionally requires the 【全局设定】 block.
 */
export function lintV32(text, { seconds = 12, mode = 'text', rule = 'three-part' } = {}) {
  const raw = String(text ?? '')
  const s = raw.length > MAX_LINT_CHARS ? raw.slice(0, MAX_LINT_CHARS) : raw
  const issues = []
  const add = (level, code, msg) => issues.push({ level, code, message: msg })
  if (raw.length > MAX_LINT_CHARS) add('WARN', 'TRUNCATED', `提示词超过 ${MAX_LINT_CHARS / 1024}KB，仅机检前 ${MAX_LINT_CHARS / 1024}KB`)

  // 1. Official three-part shell. Core sections are hard gates (ERROR);
  // 参考素材说明 is optional for text mode (the guide says skip it).
  const shellAlias = {
    参考素材说明: /【(?:参考素材说明|素材说明)】/,
    核心创意: /【核心创意】/,
    画面过程描述: /【(?:画面过程描述|画面过程)】/,
  }
  for (const [sec, re] of Object.entries(shellAlias)) {
    if (!re.test(s)) {
      const isCore = sec !== '参考素材说明'
      add(isCore ? 'ERROR' : 'WARN', 'MISSING_SECTION', `缺少官方段落【${sec}】`)
    }
  }
  // Mix rule additionally needs the global-settings block.
  if (rule === 'mix' && !/【全局设定】/.test(s)) {
    add('ERROR', 'MISSING_GLOBAL', '融合版缺少【全局设定】块（静态三维：主体与场景/视觉风格/一致性要求）')
  }

  // 2. Per-segment 正向＋反向 pairs: count per time segment, not just globally.
  //    Each time-segment line should carry BOTH 正向 and 反向.
  const pos = (s.match(/正向\s*[:：]/g) || []).length
  const neg = (s.match(/反向\s*[:：]/g) || []).length
  if (!pos) add('ERROR', 'NO_POSITIVE', '画面过程里没有「正向：」段')
  if (neg < pos) add('ERROR', 'NEG_PAIR', `正向 ${pos} 段但反向仅 ${neg} 段，每段都应有反向`)
  // Detect segments that start a time slice (e.g. "0-4秒：") but omit 反向
  // anywhere before the next slice.
  const segLines = s.split(/\n/).filter((l) => /^\s*\d+\s*[–\-~至]\s*\d+\s*秒\s*[:：]/.test(l))
  const unpaired = segLines.filter((l) => /正向\s*[:：]/.test(l) && !/反向\s*[:：]/.test(l))
  if (unpaired.length) add('WARN', 'SEGMENT_UNPAIRED', `${unpaired.length} 个时间段只有正向没有反向`)

  // 3. ▍ constraint blocks: the guide requires BOTH a 声音 block and a
  //    连续性/风格 (视角) block — a lone ▍ marker is not enough.
  if (!/▍/.test(s)) {
    add('ERROR', 'NO_CONSTRAINT', '缺少 ▍ 约束块（视角/连续性/风格、声音）')
  } else {
    if (!/▍\s*声音/.test(s)) add('WARN', 'NO_SOUND_CONSTRAINT', '缺少 ▍声音 约束块')
    if (!/▍[^\n]*(?:连续性|风格|视角)/.test(s)) add('WARN', 'NO_STYLE_CONSTRAINT', '缺少 ▍连续性/风格/视角 约束块')
  }

  // 4. Placeholder usage for reference mode
  if (mode === 'reference') {
    const pics = (s.match(/<Picture\s+\d+>/gi) || []).length
    const auds = (s.match(/<Audio\s+\d+>/gi) || []).length
    if (!pics && !auds) add('WARN', 'NO_PLACEHOLDER', 'reference 模式未见 <Picture N>/<Audio N> 占位符')
    if (!/作为.{0,12}参考|保留|锁定/.test(s)) add('WARN', 'MATERIAL_USE', '素材未写清用途（作为…参考/锁定…/保留…）')
  }

  // 5. Shared checks: parameter lines, empty words, similes
  if (hasParamLine(s)) {
    add('WARN', 'PARAM_IN_BODY', '正文里出现参数行，应放进独立的 API 请求体 JSON')
  }
  for (const w of EMPTY_WORDS) {
    if (s.toLowerCase().includes(w.toLowerCase())) add('WARN', 'EMPTY_WORD', `空词「${w}」无法截图验收`)
  }
  for (const w of SIMILES) {
    if (s.toLowerCase().includes(w.toLowerCase())) add('WARN', 'SIMILE', `比喻词「${w}」可能被字面渲染`)
  }

  // 6. API request body present (API-ready default)
  if (!/"model"\s*:/.test(s) && !/API\s*请求体|请求体\s*JSON/.test(s)) {
    add('INFO', 'NO_API_BODY', '未见 API 请求体 JSON（用户走 API 时建议附上）')
  }

  // 7. Character scale (diagnostic)
  const len = s.length
  const sec = Number(seconds) || 12
  const [lo, hi] = sec <= 6 ? [1200, 3200] : [2500, 6000]
  let scale = 'OK'
  if (len < lo) scale = 'SHORT'
  else if (len > hi) scale = 'LONG'
  if (scale !== 'OK') {
    add('INFO', 'SCALE', `字符数 ${len}（${sec}s 常态区间 ${lo}-${hi}）`)
  }

  const errors = issues.filter((i) => i.level === 'ERROR').length
  const warnings = issues.filter((i) => i.level === 'WARN').length
  return {
    ok: errors === 0,
    errors,
    warnings,
    scale,
    chars: len,
    issues,
    rule,
  }
}
