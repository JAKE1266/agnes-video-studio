---
name: agnes-video-prompt
description: "Write production-grade prompts for Agnes Video 2.5 / 2.5 Flash using the H3 three-field structure (integrated_multimodal_description / overall_soundscape / non_diegetic_music), aligned to VBench 1.0 and VBench-2.0, with protocol timecodes, dialogue tags and two-layer sound. Use when the user asks for an Agnes video prompt, a text-to-video / keyframe / reference prompt, asks to rewrite a script or an existing prompt into a 4-12 second cinematic prompt, or asks why a generated clip failed and how to retry. This skill writes, reviews and diagnoses prompt text only; it does not call the generation API."
description_zh: "用 H3 三字段结构为 Agnes Video 2.5 / 2.5 Flash 编写生产级提示词，对齐 VBench 1.0 与 VBench-2.0，含协议时间码、对白标签与声音分层。用于文生视频、首帧、参考三种模式，也用于诊断生成失败并给出单变量重试方案。只写与改提示词，不调用生成接口。"
agent_created: true
version: 0.10.1
---

# Agnes Video Prompt

把剧本、分镜想法或旧提示词，编译成 Agnes Video 2.5 / 2.5 Flash 能稳定执行的提示词。

**核心信念：提示词不是文学，是一份可被逐帧验收的施工图。** 每一条写进去的话，都要能在成片里指出"哪一帧、看什么、算不算做到"。

## 实测依据（决定默认格式）

2026-11-14 做过一次对照测试：同一剧本、同样参数、同样信息量，只改组织方式。

| 版本 | 结构 | 字符数 | 结果 |
|---|---|---|---|
| A | 六段式 | 4259 | 基线 |
| **B** | **H3 三字段** | **2870** | **控制力明显更好，抽卡次数大幅减少，质量整体更高** |

所以本技能**默认输出 H3 三字段**。六段式保留为兼容格式与写作前检查清单。

这条结论同时推翻了旧的长度假设：12 秒不需要万字级提示词，2.5k–5k 就够。

写法层的**官方一手源**是 `MiniMax-AI/MiniMax-H3/skills/h3-prompt-writing/`（`SKILL.md` +
`skills/h3-prompt-writing/` 下的 `base-en.txt` / `ref-en.txt`），不是第三方 ComfyUI 节点的改编版。
2026-11-15 已按官方原版逐条核对，对照表见 `references/methodology.md` 第零节。
注意 **H3 官方 ≠ Agnes 官方**：写法是跨模型借用，接口参数以 Agnes 文档为准。

2026-11-15 补测：**单镜头一镜到底可行。** 一条 12 秒、5 事件、单个 `[Shot 1]`、无时间码的灾难戏实测通过，
事件因果链与物理判据完整执行。这为 Step 1 的「默认单镜头」提供了实测依据。

**边界**：该测试只验证「单镜头可行」，没有与多镜头做同剧本对照，不能据此断言单镜头更稳，
也不能把多镜头降级为错误写法。

## 何时使用

- 用户要写 / 改 Agnes 视频提示词，或提到文生视频、首帧、参考、多镜头
- 用户给一段剧本、动作描述、对话，要求转成 4–12 秒的视频提示词
- 用户要求"对齐 VBench""发挥模型全部实力""还原剧情"
- 用户已有提示词，但出现人物崩坏、动作穿模、剧情缺失、镜头乱跳

## 规则层级

`references/official-format.md` 是本技能的**唯一规则权威**。输出结构、参数取值、模式约束、画幅与规模基准，全部以它为准。

本文件只回答"什么时候做什么"，不重新定义规则。模板、样例、机检脚本都是它的下游——**任何一处与 official-format 冲突，改下游，不改上游**。

改完规则跑 `scripts/selfcheck.py`。

## 四条铁律

1. **先定模式和镜头数，再动笔。** 模式决定要不要对齐指令，镜头数决定要不要时间码。顺序反了，后面全是返工。
2. **每个形容词都必须落到可截图验收的细节。** "悲伤"不合格，"下眼睑发红、泪从下眼睑溢出而非混入雨"合格。情绪写成**平实词 + 一个物理锚点**：`embarrassed, the polite smile fades and he swallows`。成语会被字面渲染（"脸沉下来"→脸变灰），纯肌肉列表会被渲染成赌气。
3. **写完必须两轮校验：机检 + 通读。** 机检查结构，通读查自相矛盾。只做一轮必翻车。
4. **写满优先，压缩只删重复。** 字数带是诊断信号，不是预算。判据（能截图验收的表演、物理、光位）
   绝不为了卡数字而删——那是改需求，不是改文风。压缩只删重复、空词、元说明，规则见 `references/compression.md`。

## 工作流

### Step 0 判模式

| 用户有什么 | `mode` | H3 模式 | 要不要对齐指令 |
|---|---|---|---|
| 只有文字 | `text` | T2VA | 不要 |
| 首帧图 | `keyframe` | I2VA | 要 |
| 首帧 + 尾帧 | `keyframe` | FL2VA | 要 |
| 只有尾帧 | `keyframe` | L2VA | 要 |
| 图片 / 音频参考 | `reference` | Ref2VA | 用六字段结构 |

模式互斥，不可混用。`reference` 不能同时给 `first_frame` / `last_frame`。

### Step 1 判镜头数

**默认单镜头。** 只有引入新的主体、空间、状态、时间或观点时才切镜；只需要改变距离或轻微角度时，用运镜。

- 单镜头：`[Shot 1]` 一个，全程运镜
- 多镜头：`[Shot 1]` 不写时间码，后续 `[Shot 2] At 00:03.500` 严格递增

事件在同一空间连续发生、且没有换视角的必要时，优先一镜到底（已实测可行）。
若确需切镜，12 秒通常 2–4 个镜头；超过 4 个先问自己：每个切点是不是真的引入了新信息。

**默认值只是写作起点，不是优劣判定**——「单镜头 vs 多镜头」尚无同剧本对照测试。

### Step 2 写 `integrated_multimodal_description`

**Agnes 官方要求按固定六条顺序描述。** 按播放顺序写，每个 `[Shot N]` 内部严格照此展开：

1. **主体与场景**：人物/物体（外观锚点、数量、左右、朝向）、环境（地点、尺寸、天气、时间、可数道具）、景别与机位在哪一侧
2. **动作与变化**：起始状态 → 方向和变化 → 接触或反应 → 结束状态，每个事件带可视判据
3. **镜头语言**：运动类型 + 幅度 + 速度（用协议术语表），或固定镜头；切点说明理由
4. **视觉风格**：光源与色温、光比、色彩关系、材质、成像质量、写实程度
5. **声音与节奏**：与画面同步的声音事件、`<d>` 台词、静默位置（整段环境声与配乐见 Step 3/4）
6. **一致性要求**：本镜内什么不能变；多镜头时补锁定句（光/身份/位置朝向/机位侧）

**三字段是容器，六条是描述顺序，二者正交，必须同时满足**：容器来自本机 A/B 实测，
顺序来自 Agnes 官方。`[Shot 1]` 第一句可前置风格锚点（H3 协议要求），随后仍按 1→6 展开。
逐条落地与例外见 `references/official-format.md`「官方提示词建议」节。

第一个 `[Shot 1]` 要建立全部初始状态：风格、身份、服装、位置、环境、关键道具、光向、构图。

### Step 3 写 `overall_soundscape`

一到四句，只写环境声、动作声、非语言人声。不重复对白，不写配乐。

### Step 4 写 `non_diegetic_music`

只写角色听不到、观众能听到的配乐。**没有配乐必须写 `N/A`**——模型自带声音生成，留空它会自己补。

### Step 5 机检

```bash
python3 <skill-dir>/scripts/lint_prompt.py <prompt.txt> --seconds 12 --type action
```

`<skill-dir>` 换成本机实际安装目录。

默认按三字段检查；六段式加 `--format six`。检查项：字段齐全与顺序、模式声明、参数是否混入正文、`[Shot N]` 编号与时间码、对白归属、VBench 探针覆盖、字符规模。

**机检是探针，不是判决。** 未命中只说明"没有它认识的写法"，必须回读原文确认。

`SCALE` 与 `REPEAT` 要分开读：`SCALE` 只说明偏离常态区间，`REPEAT` 才指出真正的冗余。
**看到 SCALE 报警时，先看 REPEAT 有没有东西**——有就删重复，没有就保留，接受 WARN。

### Step 6 通读

机检查不出的只有一类问题：**自相矛盾**。十类硬伤见 `references/pitfalls.md`。

通读时**再拿官方六条过一遍**：主体与场景 / 动作与变化 / 镜头语言 / 视觉风格 /
声音与节奏 / 一致性要求，逐条问「写了吗、能不能截图验收」。
`reference` 模式额外核对：每个上传的素材是否在正文里写了占位符与用途。

### Step 7 崩了怎么改

不要重写，先定位层级。十类症状对应十个改法，见 `references/recovery.md`。

三条硬规则：

1. **单变量重试。** 一次只改一处。
2. **两轮无效就降级，不要继续改措辞。** 删事件 → 删机位 → 删人物。
3. **连续两次崩在同一帧 = 模型能力边界。** 换方案。

## 最小示例

```text
integrated_multimodal_description: [Shot 1] Live action, a four-metre alley at night in steady rain. S1, a woman in her early thirties, stands screen-left facing right, one open black umbrella above her, wet hair stuck to her left cheek. She is still; the ripples at her feet come from rain, not from her. Static Shot, wide, chest height, camera on the alley-mouth side. [Shot 2] At 00:03.500, the camera cuts to a medium shot over S2's shoulder. He walks toward her, each shoe entering the water before his body arrives, and stops three paces away. Push In with small amplitude at slow speed. She says, low and level (S1): <d>[Chinese] 你迟到了。</d>

overall_soundscape: Rain on stone, rain on the umbrella canopy, a distant downpipe. His footsteps enter the water before he does.

non_diegetic_music: N/A
```

## 模式差异

| 模式 | 关键约束 | 写法差异 |
|---|---|---|
| `text` | 无任何外部素材 | 无对齐指令，直接从 `integrated_multimodal_description` 开始 |
| `keyframe` | 首帧 / 尾帧 / 首尾帧 | 第一行写对齐指令；**不要重复描述外貌**，首帧已经决定了长相，写多了会和图打架 |
| `reference` | 图片/音频参考，可能重构图 | 用六字段结构；素材逐条说明用途 |

## 与相邻技能的边界

| 技能 | 管什么 | 不管什么 |
|---|---|---|
| `agnes-video-prompt`（本技能） | 写、改、诊断、验收提示词文本 | 不调接口、不生成视频、不选素材 |
| `agnes-video-gen` | 调接口、传参、取回视频文件 | 不判断提示词写得好不好 |
| `pitfall-expert` | 审查产出物的系统性风险 | 不写提示词 |

## 参考文件

| 文件 | 什么时候读 |
|---|---|
| `references/official-format.md` | 每次动笔前：三字段结构、参数、模式、时间码、术语表、规模基准 |
| `references/api-reference.md` | 查 Agnes 官方接口事实：端点、`video_id` 轮询、模式互斥、画幅像素、错误码、计费 |
| `references/vbench-map.md` | 判权重：34 个维度 → 可执行判据 |
| `references/prompt-method.md` | 写法共识（Sora/Veo/可灵/Seedance） |
| `references/director-method.md` | 导演思维：意图、见证、调度、光、表演 |
| `references/narrative.md` | 需要完整叙事时：状态对照、因果链、反转 |
| `references/compression.md` | 压缩前必读：什么能删、什么绝不可删 |
| `references/pitfalls.md` | Step 6：十类硬伤与真实案例 |
| `references/recovery.md` | Step 7：症状→层级→单变量重试→三档降级 |
| `references/methodology.md` | 追方法论源头：H3 官方一手源与逐条对照、Seedance 八条、镜头表 |
| `references/prior-art.md` | 想知道别人怎么写、本技能为何这样定 |
| `references/examples.md` | 六个样例骨架 |
| `assets/three-field-template.md` | 可直接填的三字段模板 |
| `assets/six-section-template.md` | 需要六段式时用（兼容格式） |
| `scripts/lint_prompt.py` | Step 5：机检 |
| `scripts/selfcheck.py` | 改动本技能自身之后：校验引用与规则一致性 |

## 常见失败与对策

| 症状 | 根因 | 对策 |
|---|---|---|
| 人物脸崩 | 身份锚点缺失 | `[Shot 1]` 写全，后续只写最短可识别集；有参考图时写"保持图1的脸型发型服装" |
| 动作穿模 | 一镜动作过多 | 一个镜头一个主动作，其他人保持闲事 |
| 剧情缺失 | 只写画面没写事件 | 动作写成"起始 → 方向 → 接触/反应 → 结束" |
| 镜头乱跳 | 切点没理由 | 只在新主体/空间/状态/时间/观点时切；否则用运镜 |
| 前后不像同一场 | 切点后没重复 | 锁定句：光源与颜色 / 位置朝向 / 机位侧 / 最短身份锚点 |
| 台词对不上口型 | 没写音节节奏 | 写"下颌按音节开合，唇形可近似，节奏必须准" |
| 莫名多了配乐 | `non_diegetic_music` 留空 | 不想要就写 `N/A` |
