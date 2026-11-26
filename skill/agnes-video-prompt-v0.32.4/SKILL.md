---
name: agnes-video-prompt
description: "Writes and reviews production prompts for Agnes Video 2.5 / 2.5 Flash, delivered API-ready. THE SUPREME AUTHORITY for prompt CONTENT and organization is the official 《Agnes Video 2.5 提示词模板指南》 v1.0, inherited VERBATIM and IN FULL at references/template-guide.md (three-part formula 参考素材说明＋核心创意＋画面过程说明, per-shot 正向＋反向, ▍约束 blocks, 13 usage tags, 10 writing principles, 9 pitfalls, 5 full cases, appendix skeleton). Because the user generates via API, the DEFAULT output follows the official Flash API integration doc: the prompt field uses <Picture N>/<Audio N> placeholders and is delivered together with a ready-to-POST request body (model/mode/seconds/size=720P/aspect_ratio/images/audios/first_frame/last_frame). The guide's @图片N/@音频N is the web-platform equivalent notation, fully preserved in the inheritance. Use when the user asks for an Agnes video prompt (text/keyframe/reference), asks to rewrite a script or old prompt, or asks why a clip failed and how to retry. Writes/reviews/diagnoses prompt text and API payloads only; never calls the generation API."
description_zh: "为 Agnes Video 2.5 / 2.5 Flash 编写与审查提示词，默认交付 API 就绪格式。提示词内容与组织的最高指示＝官方《Agnes Video 2.5 提示词模板指南》v1.0，已在 references/template-guide.md 全量逐字继承（三段公式：参考素材说明＋核心创意＋画面过程说明；每段正向＋反向；▍约束块；13用途标签；10写作原则；9踩坑；5完整案例；附录骨架）。因用户走 API 生成，默认输出按官方 Flash API 集成文档：prompt 字段用 <Picture N>/<Audio N> 占位符，并附可直接 POST 的请求体（model/mode/seconds/size=720P/aspect_ratio/images/audios/first_frame/last_frame）。指南的 @图片N/@音频N 是网页端等价写法，继承中完整保留。用于文生/首尾帧/参考三模式、改写剧本或旧提示词、诊断失败并单变量重试。只写改提示词与 API 请求体，不调生成接口。"
agent_created: true
version: 0.32.4
---

# Agnes Video Prompt（v0.32.4 · API 就绪版 · 指南最高指示）

把剧本、分镜想法或旧提示词，编译成 Agnes Video 2.5 / 2.5 Flash 能稳定执行、**可直接提交 API** 的提示词＋请求体。

## 最高指示（不可违背）

**《Agnes Video 2.5 提示词模板指南》v1.0 是提示词内容与组织的最高指示，已全量逐字继承于 `references/template-guide.md`（源文件 11986 字一字未删改，含 5 完整案例＋附录骨架）。**

- 提示词的**内容与组织一律以指南为准**：三段公式、每段正向＋反向、台词原文、素材用途、切镜锚点、文字原文、音频歌词、10 写作原则、9 踩坑。
- **API 传输格式以官方 Flash 集成文档为准**（`references/api-reference.md`）：占位符 `<Picture N>/<Audio N>`、请求参数、模式互斥、Flash 限制。
- 层级：**指南（内容最高）＞ 集成文档（API 格式权威）＞ B 级本机实测（补充警告）＞ C/D/E 借用**。任何模板/机检/案例与指南冲突时指南 wins。
- 写提示词前**先读 `references/template-guide.md`**，按其公式与案例组织内容。

## 默认输出＝API 就绪（用户走 API 生成）

交付两件东西：**① prompt 字段文本**（按指南三段公式组织，素材用 `<Picture N>/<Audio N>`）＋ **② 可直接 POST 的请求体 JSON**。

### ① prompt 字段（指南三段公式 ＋ API 占位符）

```
【参考素材说明】<Picture 1> 作为 XX 参考，锁定……；<Audio 1> 作为 XX 参考，保留……（reference 模式必写每个素材用途；text 模式跳过）
【核心创意】XX秒，XX:XX 版本。[主体]（<Picture X>）在[地点]（<Picture X>）[事件]。[风格]，[运镜方式]。
【画面过程描述】
0–X秒：正向：[景别]，[主体][动作]，[环境/光线]，[音效]。反向：不要[……]。
X–X秒：正向：[切到XX景别]，[主体][动作]，说："[台词原文]"。[运镜]。反向：不要[……]。
▍[视角/连续性/风格]约束：[……]
▍声音：[音乐/音效]。不要人声、对白、歌词和旁白。（或按需保留）
```

### ② 请求体（集成文档格式，详见 `assets/api-request-template.md`）

```json
{
  "model": "agnes-video-2.5-flash",
  "prompt": "<上面三段公式文本>",
  "mode": "reference",
  "seconds": "12",
  "size": "720P",
  "aspect_ratio": "16:9",
  "images": ["https://.../1.png"],
  "audios": ["https://.../1.mp3"]
}
```

- **素材编号默认用集成文档的 `<Picture N>/<Audio N>`**（各自数组从 1 编号，与 images/audios 上传顺序对应）。指南的 `@图片N/@音频N` 是**网页端等价写法**，继承中完整保留；走 API 时用 `<Picture N>`，二者一一对应。
- **核心创意必须含**：主体／地点／事件／题材风格／特殊运镜 ＋ 时长＋画幅（指南示例「12秒，16:9横版」）。时长画幅同时落进请求体 `seconds`/`aspect_ratio`。
- **每时间段正向＋反向成对**；反向必写（无 negative_prompt 字段，否定只能写进 prompt 正面句）。
- **台词＝原文**＋与镜头时长对齐；跨 shot 写「接着上个 shot 继续说」；画内/画外说话人分清。
- **画面文字/Logo/标题＝原文**；不需要文字时反向写「不要生成可读文字」。
- **一镜到底 ≠ 多分镜**，择一不混用；切镜写明目标景别＋主体；音频复刻附歌词原文。
- 完整骨架见指南附录；5 个完整案例见 `references/template-guide.md` 第七节，照其模式写。

## 三类模式（指南第四节 ＋ 集成文档模式规则）

| 模式 | 指南要点 | API 媒体字段（互斥） |
|---|---|---|
| text 纯文字 | 无素材；文字更具体；大全景＋中景＋特写分层 | 无媒体；禁 first_frame/last_frame/images/audios/videos |
| keyframe 图生视频 | 单图说清首帧/尾帧；双图不自动切镜，只补两帧间动作光影声音 | first_frame 和/或 last_frame（至少一）；禁 images/audios/videos |
| reference 多模态参考 | 人物图+场景图+音乐可同时，每个素材写清角色（<Picture N>→人物参考锁脸 等） | images 和/或 audios（至少一类）；禁 first_frame/last_frame/videos |

## 六段式＝可选自检清单（非默认）

wiki「六项建议顺序」（主体场景/动作变化/镜头语言/视觉风格/声音节奏/一致性）只是建议，可用作画面过程内部自检（`assets/six-section-template.md`），不是默认容器。工作台机检 `--format six` 兼容六段，指南三段格式在工作台自动识别放行。

## API 集成格式（集成文档，用户默认路径）

以官方 Flash 集成文档为准（`references/api-reference.md` ＋ `assets/api-request-template.md`）：
- 模型 `agnes-video-2.5-flash`（默认）/`agnes-video-2.5`；Base `https://apihub.agnes-ai.com/v1`；创建 `POST /v1/videos`。
- Flash 仅 `size="720P"`、图≤5、音频≤3、视频不支持（400）；16:9 实测 1280×704。
- `seconds` 字符串 "4"–"12" 默认 "5"；`n`=1；`aspect_ratio` 白名单 21:9/16:9/4:3/1:1/3:4/9:16 默认 16:9，不接受 auto。
- 占位符 `<Picture N>/<Audio N>`（reference 模式，从 1 编号，须写明用途）；无 negative_prompt/width/height/fps/enhance/重写层。
- 查询 `GET /agnesapi?video_id=<ID>&model_name=agnes-video-2.5-flash`（keyframe/reference 必带 model_name）；判定只看 status+url；503 独立重试不扣额度；500 超时重新投递。
- **本技能只产出 prompt＋请求体，不实际调用 API**（调用由生成编排器 agnes-video-gen 负责）。

## B 级实测＝补充（指南未覆盖处适用，作警告不作硬闸）

本机 51 段实测（`references/writing-rules.md`）：情绪转折写情绪词（B2）／镜头预算给脸（B3）／中文 1500–3000 字（B1）／语言无关（B4）／慢动作≤3.5s（B-2）／词密度≤200 软指南不删可见判据（B-3/B-5）。指南有明确规定处从指南。单模型同题材小样本，换题材未测。

## 用户预设

固定妆造站位/黄金时刻16:9/微表情呼吸节奏；禁运镜变焦切镜换脸漂移穿模分身字幕Logo水印（`references/presets.md`）。用户禁运镜时核心创意运镜写「固定机位」、画面过程不写切镜。当轮明确指令可覆盖预设，但指南结构与 API 硬限制不可覆盖。

## 工作流

1. **读 `references/template-guide.md`（内容最高指示）** → 2. 定模式（text/keyframe/reference）→ 3. 按指南附录骨架＋对应案例填三段（`<Picture N>`、正向反向、▍约束）→ 4. 组装 API 请求体（`assets/api-request-template.md`）→ 5. 跑机检 → 6. 人工盲评关键帧。

```
python3 scripts/lint_prompt.py prompt.txt --seconds 12 --format agnes --mode reference --json
```

机检硬闸源自指南（三段齐全/核心创意要素/正向反向/台词原文/素材用途/一镜到底不混分镜/文字原文/音频歌词）＋ API 传输（无参数行/Flash720P/模式互斥）。B 级作警告。**机检过 ≠ 成片好**。

## 生成路径 ＋ 评测预算

API 直连 apihub.agnes-ai.com，Flash 限时免费 $0/秒。构建零配额（B 级 51 段为基线）；可选 3 段免费验证须用户跑批授权。详见项目目录《生成路径与评测预算.md》。

## 漫剧工作台模块

本体即工作台权威模块：软链 `~/.agents/skills/agnes-video-prompt`→本目录，`dsh-plugin-agnes-drama` 只读解析挂载，插件零改动。CLI 契约 `lint_prompt.py <file> --seconds N --format six --json`；指南三段格式在工作台自动识别放行。

## references / assets 地图

- **`references/template-guide.md` — 【最高指示】指南全量逐字继承（先读这个）**
- `references/api-reference.md` — 官方 Flash API 集成文档（API 格式权威）
- `references/writing-rules.md` — B 级 51 段实测补充
- `references/presets.md` — 用户预设
- `references/pitfalls.md` — C 级第三方（降级）
- `references/methodology.md` — 层级＋Anthropic＋冲突裁定
- `references/official-format.md` — 指向最高指示＋wiki 六项建议（可选）
- `assets/api-request-template.md` — **API 请求体模板（四模式，默认交付）**
- `assets/agnes-three-part-template.md` — 指南三段公式骨架（API/网页双写法）
- `assets/six-section-template.md` — 六段式可选自检清单
- `scripts/lint_prompt.py` — 指南规则机检（工作台契约）
- `evals/` — 红绿夹具＋B 级基线＋评测设计