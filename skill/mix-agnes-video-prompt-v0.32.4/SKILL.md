---
name: mix-agnes-video-prompt
description: "Fusion-rule (Mix) variant of agnes-video-prompt for Agnes Video 2.5 / 2.5 Flash, delivered API-ready. ONLY the prompt-writing rule layer differs from the official three-part skill: official three-part shell (参考素材说明＋核心创意＋画面过程说明) PLUS six-section coverage split static/dynamic — static dims (主体与场景/视觉风格/一致性要求) in a 【全局设定】 block written once, dynamic dims (动作与变化/镜头语言/声音与节奏) in each time-axis segment's positive clause; all guide constraints preserved (per-shot 正向＋反向, ▍blocks, dialogue/text verbatim, 切镜一致性, 一镜到底, audio lyrics). All other components identical to agnes-video-prompt v0.32.4. Use when the user explicitly asks for the fusion/mix rule version (融合版/混合版/mix) of an Agnes video prompt; for the official three-part rule use agnes-video-prompt instead. Writes/reviews prompt text and API payloads only; never calls the generation API."
description_zh: "agnes-video-prompt 的融合版（Mix）独立技能，为 Agnes Video 2.5 / 2.5 Flash 编写与审查提示词，默认 API 就绪。与官方三段式技能唯一区别＝提示词规则层为融合版：官方三段壳（参考素材说明＋核心创意＋画面过程说明）＋六段式覆盖按静态/动态拆分——静态三维（主体与场景/视觉风格/一致性要求）进【全局设定】块写一次；动态三维（动作与变化/镜头语言/声音与节奏）进时间轴每段正向；保留指南全部约束（每段正向＋反向、▍块、台词/文字原文、切镜一致性、一镜到底、音频歌词）。其余组件与 agnes-video-prompt v0.32.4 完全一致。用户明确要融合版/混合版/mix 规则时用本技能；要官方三段式时用 agnes-video-prompt。只写改提示词与 API 请求体，不调生成接口。"
agent_created: true
version: 0.32.4-mix
---

# Agnes Video Prompt · Mix（融合版 · API 就绪）

把剧本、分镜想法或旧提示词，按**融合版规则**编译成 Agnes Video 2.5 / 2.5 Flash 能稳定执行、**可直接提交 API** 的提示词＋请求体。

> 本技能＝agnes-video-prompt v0.32.4 的副本，**仅提示词规则层换成融合版（三段壳 × 六维覆盖）**，其余组件（指南继承/API 层/预设/B 级实测/机检/夹具）逐字节一致。原技能保持官方三段式不变。
> 实验溯源：2026-11-24 用户 6 题材 ×2 规则 ×3 seed 共 36 段盲评，T≈F（T−F −3.7，p=0.62，未检出显著差异）——融合版未检出优势也未检出劣势，按需选用。

## 约束来源（与原技能一致）

- **提示词约束最高来源＝官方《Agnes Video 2.5 提示词模板指南》v1.0**，全量逐字继承于 `references/template-guide.md`。融合版继承其全部硬约束（T1–T7），只改组织方式。
- **API 传输格式以官方 Flash 集成文档为准**（`references/api-reference.md`）。
- 写提示词前**先读 `references/template-guide.md`**。

## 本技能的提示词规则＝融合版

设计原理：三段公式提供执行轴（素材绑定＋全局锚点＋时间轴正向反向）；六段式提供覆盖轴（六维零遗漏）。**继承官方三段式的全部约束，叠加六维覆盖＋静态/动态分层。**

```
【参考素材说明】  ← 同官方：<Picture N> 编号＋13用途＋锁特征＋音频歌词
【核心创意】      ← 同官方：五要素＋时长画幅（全局故事锚点）
【全局设定】      ← 六段式·静态三维，一次写清全程生效：
  主体与场景：人物/物体/环境/时间（六段①）
  视觉风格：光线/色彩/材质/写实程度/氛围（六段④）
  一致性要求：保持不变的主体外观/产品细节/构图（六段⑥）
【画面过程描述】  ← 同官方时间轴，每段正向覆盖六段式·动态三维：
  0–X秒：正向：[景别·镜头语言③][动作与变化②][环境光线][声音与节奏⑤]。反向：不要…。
  X–X秒：正向：[运镜][动作]，说："[台词原文]"。[声音]。反向：不要…。
  ▍[视角/连续性/风格]约束：…
  ▍声音：…。不要人声、对白、歌词和旁白。（或按需保留）
```
＋ 请求体 JSON（见 `assets/api-request-template.md`）。

### 融合专属规则
1. 静态三维集中写一次（全局设定），不每段重复。
2. 动态三维进时间轴每段正向（动作＋镜头＋声音），逐帧可验收。
3. 反向约束保留（每段反向＋▍声音）——融合版相对纯六段式的增量。
4. 台词原文＋时长对齐＋跨shot「接着上个shot继续说」＋画内画外、文字原文、音频歌词、切镜一致性——全继承官方。
5. 一镜到底/多分镜择一：一镜到底时全局设定写「一镜到底」，画面过程不出现「镜头N」，景别变化靠运镜而非切镜。
6. 核心创意仍是一句话全局锚点，全局设定是其展开（不替代）。
7. 时长画幅：核心创意写「XX秒，XX:XX」＋请求体 seconds/aspect_ratio。

### 六维覆盖映射（必须全到）
①主体与场景→全局设定｜②动作与变化→过程正向｜③镜头语言→过程正向｜④视觉风格→全局设定｜⑤声音与节奏→过程正向＋▍声音｜⑥一致性要求→全局设定。

## 默认输出＝API 就绪（用户走 API 生成）

交付两件东西：**① prompt 字段文本**（按融合骨架组织，素材用 `<Picture N>/<Audio N>`）＋ **② 可直接 POST 的请求体 JSON**（`assets/api-request-template.md`）。占位符编号从 1 起、与 images/audios 上传顺序对应；指南 `@图片N/@音频N` 为网页端等价写法。

## 三类模式（指南第四节＋API 互斥）

| 模式 | 要点 | API 媒体字段（互斥） |
|---|---|---|
| text 纯文字 | 无素材；文字更具体；大全景＋中景＋特写分层 | 无媒体；禁 first_frame/last_frame/images/audios/videos |
| keyframe 图生视频 | 单图说清首帧/尾帧；双图只补两帧间动作光影声音 | first_frame 和/或 last_frame（至少一）；禁 images/audios/videos |
| reference 多模态参考 | 人物图+场景图+音乐可同时，每个素材写清角色 | images 和/或 audios（至少一类）；禁 first_frame/last_frame/videos |

## API 传输层（与原技能一致，集成文档权威）

模型 agnes-video-2.5-flash（默认）/agnes-video-2.5；Base https://apihub.agnes-ai.com/v1；POST /v1/videos；Flash 仅 size="720P"、图≤5、音频≤3、视频不支持（400）；seconds 字符串"4"–"12"默认"5"；n=1；aspect_ratio 白名单 21:9/16:9/4:3/1:1/3:4/9:16 默认 16:9；查询 GET /agnesapi?video_id=<ID>&model_name=agnes-video-2.5-flash；判定只看 status+url；503 独立重试不扣额度；500 超时重新投递。详见 `references/api-reference.md`。**只产出 prompt＋请求体，不调 API**（调用由 agnes-video-gen 负责）。

## 用户预设（与原技能一致）

固定妆造站位/黄金时刻16:9/微表情呼吸节奏；禁运镜变焦切镜换脸漂移穿模分身字幕Logo水印（`references/presets.md`）。用户禁运镜时核心创意运镜写「固定机位」、画面过程不写切镜。当轮明确指令可覆盖预设，但指南约束与 API 硬限制不可覆盖。

## B 级实测＝补充警告（与原技能一致）

情绪转折写情绪词／镜头预算给脸／中文 1500–3000 字／语言无关／慢动作≤3.5s／词密度≤200 软指南（`references/writing-rules.md`）。指南有明确规定处从指南。单模型同题材小样本，换题材未测。

## 工作流

1. 读 `references/template-guide.md`（约束来源）→ 2. 定模式 → 3. 按融合骨架填（`assets/fused-template.md`：全局设定静态三维＋时间轴动态三维＋反向）→ 4. 组装 API 请求体 → 5. 机检 → 6. 人工盲评关键帧。

```
python3 scripts/lint_prompt.py prompt.txt --seconds 12 --format agnes --mode reference --json
```

机检 agnes：三段齐全（全局设定为额外块不影响）/正向反向/台词原文/素材用途/一镜到底不混/文字原文/音频歌词（硬）＋API 传输（硬）；B 级警告。**机检过≠成片好**。

## references / assets 地图

- **`references/template-guide.md` — 指南全量逐字继承（约束来源，先读）**
- `assets/fused-template.md` — **本技能默认模板（融合骨架）**
- `assets/api-request-template.md` — API 请求体（四模式，默认交付）
- `assets/agnes-three-part-template.md` / `assets/six-section-template.md` — 官方三段骨架／六段可选自检（与原技能一致）
- `references/api-reference.md` — API 格式权威
- `references/writing-rules.md` / `presets.md` / `pitfalls.md` / `methodology.md` / `official-format.md` — 与原技能一致
- `scripts/lint_prompt.py` — 机检（--format agnes，工作台契约不变）
- `evals/` — 红绿夹具