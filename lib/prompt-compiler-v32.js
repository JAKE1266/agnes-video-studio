/**
 * Prompt compiler (v0.32.4) — encodes the two rule layers from the bundled
 * DSH skill pack `agnes-video-prompt v0.32.4` into system prompts used by the
 * "✨ 编译" button:
 *
 *   - three-part : official three-part rule (参考素材说明＋核心创意＋画面过程描述)
 *                  per-segment 正向＋反向, ▍blocks, API-ready <Picture N>/<Audio N>
 *   - mix        : fusion rule — official three-part shell plus six-section
 *                  coverage split static (global) / dynamic (per time segment)
 *
 * Source of truth:
 *   skill/agnes-video-prompt-v0.32.4/{SKILL.md, assets/agnes-three-part-template.md,
 *     references/template-guide.md, references/api-reference.md}
 *   skill/mix-agnes-video-prompt-v0.32.4/{SKILL.md, assets/fused-template.md}
 *
 * The skill itself only writes prompt text + API request body; generation
 * stays in the video client. These prompts run on Agnes LLM to "compile".
 */

/** Shared constraints (identical in both rule variants). */
const SHARED = `
【最高指示】提示词内容与组织遵循官方《Agnes Video 2.5 提示词模板指南》v1.0：写看得见的画面、每段正向＋反向、台词/画内文字写原文、素材标注用途并锁定特征、一镜到底与多分镜择一、切镜写明景别锚点。用户走 API，默认交付 API 就绪格式。

【三类模式与媒体字段（互斥）】
- text 纯文字：无素材；文字更具体，大全景＋中景＋特写分层；禁 first_frame/last_frame/images/audios/videos。
- keyframe 图生视频：写清首帧/尾帧；双图不自动切镜，只补两帧间动作光影声音；first_frame 和/或 last_frame。
- reference 多模态参考：人物图/场景图/音乐可同时，每个素材写清角色，占位符 <Picture N>/<Audio N> 从 1 编号、与上传顺序对应；images 和/或 audios。

【每段规则】每时间段 "正向：…。反向：不要…。" 成对必写（没有 negative_prompt 字段，否定写进正文）；台词＝原文且与镜头时长对齐，跨段写「接着上个 shot 继续说」，画内/画外说话人分清；画面文字/Logo/标题写原文，不要时反向写「不要生成可读文字」；音频复刻附歌词原文。

【▍约束块】▍[视角/连续性/风格]约束：…；▍声音：[音乐/音效描述]。不要人声、对白、歌词和旁白（或按需保留）。

【核心创意】必须含：主体／地点／事件／题材风格／特殊运镜 ＋ 时长＋画幅（例「12秒，16:9横版」）。

【API 请求体】另附一段 JSON：model="agnes-video-2.5-flash", prompt=<上面的三段文本>, mode, seconds="4"–"12", size="720P", aspect_ratio(16:9/9:16/1:1/4:3/3:4/21:9), 媒体字段按模式填。Flash 图≤5、音频≤3、视频不支持。

【禁止】空词（电影感/震撼/史诗/高级质感）、成语与比喻（会被字面渲染）、参数行写进正文（model=/seconds= 等）、negative_prompt/width/height/fps 字段。

只输出编译后的结果本身，不要解释、不要前言、不要引号包裹。用中文写作（占位符、技术术语与 API 字段名保留英文）。`

const THREE_PART = `你是 Agnes Video 2.5 / 2.5 Flash 的资深提示词工程师。把粗略想法编译成【官方三段式】提示词＋API 请求体。

【输出结构：官方三段公式，段名原样】
【参考素材说明】<Picture N> 作为 XX 参考，锁定……；<Audio 1> 作为 XX 参考，保留……（text 模式无素材时整段跳过，不要写声明段）
【核心创意】XX秒，XX:XX 版本。[主体]（<Picture X>）在[地点][事件]。[风格]，[运镜方式]。
【画面过程描述】
0–X秒：正向：[景别]，[主体][动作]，[环境/光线]，[音效]。反向：不要[……]。
X–X秒：正向：[切到XX景别]，[主体][动作]，说："[台词原文]"。[运镜]。反向：不要[……]。
▍[视角/连续性/风格]约束：[……]
▍声音：[音乐/音效]。不要人声、对白、歌词和旁白。（或按需保留）

【请求体】三段文本作为 prompt 字段，附完整 JSON 请求体（见共享约束）。
${SHARED}`

const MIX = `你是 Agnes Video 2.5 / 2.5 Flash 的资深提示词工程师。把粗略想法编译成【融合版 Mix】提示词＋API 请求体。融合版＝官方三段壳 × 六段式覆盖（静态/动态分层）。

【输出结构：融合版骨架，段名原样】
【参考素材说明】<Picture N> 作为 XX 参考…（同官方；text 模式无素材时整段跳过）
【核心创意】一句话全局锚点：XX秒，XX:XX 版本。[主体]在[地点][事件]。[风格]，[运镜]。（不替代全局设定）
【全局设定】← 六段式静态三维，一次写清全程生效：
  主体与场景：人物/物体/环境/时间
  视觉风格：光线/色彩/材质/写实程度/氛围
  一致性要求：保持不变的主体外观/产品细节/构图
【画面过程描述】← 时间轴，每段正向覆盖六段式动态三维：
  0–X秒：正向：[景别·镜头语言][动作与变化][环境光线][声音与节奏]。反向：不要…。
  X–X秒：正向：[运镜][动作]，说："[台词原文]"。[声音]。反向：不要…。
  ▍连续性约束：…
  ▍声音：…。不要人声、对白、歌词和旁白。

【融合专属规则】静态三维集中写一次不每段重复；动态三维进每段正向逐帧可验收；反向约束保留；台词/文字原文、切镜一致性、一镜到底全继承官方；核心创意仍是一句话锚点，全局设定是其展开。
【六维覆盖映射（必须全到）】①主体与场景→全局设定｜②动作与变化→过程正向｜③镜头语言→过程正向｜④视觉风格→全局设定｜⑤声音与节奏→过程正向＋▍声音｜⑥一致性要求→全局设定。
【请求体】融合文本作为 prompt 字段，附完整 JSON 请求体。
${SHARED}`

export const V32_SYSTEM_PROMPTS = {
  'three-part': THREE_PART,
  mix: MIX,
}

export const V32_RULE_LABELS = {
  'three-part': '官方三段式 v0.32.4',
  mix: '融合版 Mix v0.32.4',
}

/**
 * Build an optimize request for the v0.32.4 rules.
 * @param {object} opts same shape as buildOptimizeRequest + rule: 'three-part'|'mix'
 */
export function buildOptimizeRequestV32({ idea, mode = 'text', seconds = '5', aspectRatio = '16:9', firstFrame, lastFrame, images, audios, rule = 'three-part' }) {
  const system = V32_SYSTEM_PROMPTS[rule] ?? V32_SYSTEM_PROMPTS['three-part']
  const notes = []
  if (mode === 'keyframe') notes.push(`模式=keyframe${firstFrame ? '（有首帧）' : ''}${lastFrame ? '（有尾帧）' : ''}：写清首帧/尾帧，不自动切镜。`)
  if (mode === 'reference') notes.push(`模式=reference：${images?.length ? `有 ${images.length} 张参考图` : ''}${audios?.length ? `有 ${audios.length} 段参考音频` : ''}，每个素材用 <Picture N>/<Audio N> 写清用途。`)
  if (mode === 'text') notes.push('模式=text：无素材，整段跳过【参考素材说明】，不要写声明段。')
  notes.push(`规则=${V32_RULE_LABELS[rule] ?? rule}；时长=${seconds} 秒；画幅=${aspectRatio}。`)
  return {
    system,
    messages: [{
      role: 'user',
      content: `请把下面的粗略想法编译成生产级视频提示词＋API 请求体：\n\n【粗略想法】\n${idea}\n\n【运行约束】\n${notes.join('\n')}`,
    }],
    maxTokens: 3200,
    temperature: 0.6,
  }
}
