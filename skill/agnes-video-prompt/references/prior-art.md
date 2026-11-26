# 同行实践调研（GitHub）

> 检索日期 2026-11-14。star 数与文件内容会变，引用前先核对。
> 检索方式：GitHub 仓库搜索 `agnes video` / `agnes prompt video generation` / `agnes 提示词`，
> 代码搜索 `"agnes-video-2.5-flash"`（1194 条命中），再逐个读 README 与关键文件。
> 本文只记录读到的原文结论，推断处单独标注。

## 一、直接相关的项目

| 项目 | star | 类型 | 值得看什么 |
|---|---|---|---|
| `CAIFENG-huyue/agnes-prompt-gallery` | 0 | 实测提示词库 | **唯一「提示词 + 参数 + 成品 + 备注」四件套**的库，含 JSON schema 与模板协议 |
| `WCM-168/agnes-video-2.5-prompt-skill` | 0 | 提示词 skill（v1.0.1） | 与本技能同题；六要素拆解、三模式素材规范、11 条交付前检查 |
| `lcy362/agnes-video-generator` | 708 | 自托管生成器 | `docs/dev/agnes_video_upstream_behavior.md`：上游接口实测行为，本领域最硬的证据 |
| `lcy362/agnes-video-generator-skills` | 4 | 操作 / 排障 skill | 错误分类表：503 / 429 / 401 / 15 分钟硬闸 / 竖屏躺倒 |
| `Yacey/agnes-ai-generation-skill` | 427 | API 调用 skill | 「英文提示词对 Agnes 更稳」；v2.0 的 `num_frames` 约束 |
| `shenwang2/narration-visual-director` | 1 | 分镜导演 skill | 秒级提示词编排；四种视觉风格的风格板做法 |
| `AgnesAI-Labs/skills` | 68 | **官方** skill | 参数权威口径；**没有任何提示词方法论** |
| `fengqianiqan/Agnes-video-comparison` | 0 | 人脸评测对比站 | 42 个人脸案例，原版 vs LoRA 精修；证明 Human Fidelity 是模型短板 |
| `vvlife/FreeVideoSkill` | 18 | 全流程 skill | 剧本→分镜→资产→关键帧→视频的流水线切分 |
| `NicholasCone/agnes-ai-video-suite` | 137 | 营销型项目 | README 全是功能描述，无可验证的提示词内容，不采信 |

## 二、三个关键发现

### 发现 1：社区实践比本技能短 30–70 倍

| 来源 | 实际提示词规模 | 场景 |
|---|---|---|
| `agnes-prompt-gallery` VID-001 | **9 个英文单词** | v2.0 文生视频，航拍松林 |
| `agnes-prompt-gallery` VID-002 | **31 个英文单词** | 2.5-flash 参考图，山湖推镜 |
| `WCM-168` text-to-video 示例 | 约 400 个中文字符 | 2.5 文生视频，猫跳窗台 |
| `WCM-168` keyframe 示例 | 约 500 个中文字符 | 首尾帧，香水瓶 |
| `lcy362` 分镜 prompt | 80–150 词（其 system prompt 明确要求） | 5 秒单场景 |
| `ZJU-REAL/Easel` 通用指南 | 50–100 词，并明确警告 200+ 词会失焦 | 多 provider |
| **本技能** | **15k–23k 字符（约 2500–3800 词）** | 12 秒多事件叙事 |

**这是本次调研最重要的一条：没有任何公开项目支持「12 秒需要 15k 字符」。**

需要说清的是，两边不是同一件事：

- 社区做法是**一条视频一个画面**（航拍、推镜、产品特写），目标是让模型自由发挥出好看的镜头；
- 本技能做的是**一条视频一场戏**（多事件、有因果、有状态变化），目标是让模型按剧本执行。

前者用短提示词是对的；后者是否必须那么长，本技能没有证据。样本只有 4 条，且全部出自本项目。

### 发现 2：有些失败是上游缺陷，改提示词无用

来自 `lcy362/agnes-video-generator` 的 `docs/dev/agnes_video_upstream_behavior.md`（实测 2026-09-28 至 2026-11-12）：

| 现象 | 事实 | 对提示词技能的含义 |
|---|---|---|
| 查询 HTTP 200 也可能是失败任务 | 上游实测；官方明确要求以 body 的 `status` / `url` 为准，`internal_status` 不作数 | 判断成败不看 HTTP 码；重试前先看 `status` |
| 15 分钟推理硬闸 | `stuck_inference`，`error.message` 明写 "not finished after 15 minutes"，`url` 为 null | 这类失败再等、再改都没用 |
| 9:16 画面躺倒 | 容器 720×1280，内容顺时针躺倒 90°，产物无 rotation 元数据 | **竖屏成片横躺，提示词完全无法修正**，只能后处理 `transpose=2` |
| keyframe 输出跟随首尾帧 | 768×1152 的帧即使传 `9:16`，实际出片 720×1080（2:3） | 首帧的宽高比决定输出比例，不是 `aspect_ratio` |
| 托管帧会被重绘 | 本地图经图片接口转 URL，会被吸附到 32 倍数并轻微重绘 | 首帧与用户原图**不是像素级一致** |
| 503 队列满可持续 12 分钟 | 单 Key 连续 25 次被拒（10:40–10:52） | 「重试一次就放弃」是错的策略 |

### 发现 3：Agnes 官方没有提示词方法论（2026-11-15 复核）

`AgnesAI-Labs/skills`（官方仓库）的 `agnes-ai-models/references/` 只有三个文件：
`model_catalog.md`（参数与计费）、`troubleshooting.md`、`agent_compatibility.md`。

复核时还查了体量更大的官方主仓库 `AgnesAI-Labs/AgnesAI-Models`（5284 star）：
`docs/` = `DISCUSSIONS.md / ERROR_CODES.md / FAQ.md / TOKEN_PLAN_FAQ.md / TROUBLESHOOTING.md`，
`examples/` 只有 `curl / node / python` 三种语言的调用样例；
`org:AgnesAI-Labs "integrated_multimodal_description"` 代码检索 0 命中。

**没有 prompt guide。** 检索边界：仅覆盖 GitHub 两个官方仓库与公开网页，
不覆盖 Agnes 官网文档站、API 控制台内页、公众号与私有文档；检索时点 2026-11-15，有时滞。
按 RD-001，这是「双渠道交叉后仍无命中」，不是「证明不存在」。

注意区分两个「官方」：**Agnes 官方没有提示词方法论，但 H3 官方有**
（`MiniMax-AI/MiniMax-H3/skills/h3-prompt-writing/`，见 `methodology.md` 第零节）。
本技能的三字段写法借自 H3 官方，六段式、VBench 对齐、动作预算仍是自建方法论。

## 三、可直接采纳的具体做法

| 做法 | 出处 | 采纳方式 |
|---|---|---|
| 素材逐条说明用途（`<Picture 1>`：主角外观参考） | WCM-168 | 写进 `official-format.md` 的 reference 模式 |
| 交付前 11 条质量检查 | WCM-168 | 与 `assets/six-section-template.md` 的 9 条合并 |
| 「HTTP 状态不是判决，产物文件是唯一真相」 | lcy362 | 写进 `recovery.md` |
| 失败按「配置 / 容量 / 小缺陷 / 大问题」四分类 | lcy362 | 补进 `recovery.md` 的「不要重试」一节 |
| 英文提示词更稳 | Yacey（实测结论） | 已在 Step 6 采用 |
| 案例四件套（提示词+参数+成品+备注） | prompt-gallery | 作为将来积累实测数据的格式 |
| 秒级编排作为意图而非控制 | narration-visual-director | 见下节分歧 |

## 四、与本技能的分歧（未采纳，或待决策）

### 分歧 1：提示词长度（已部分回答）

旧状态：社区 9–500 字符，本技能 15k–23k，**没有中间地带的公开样本**。

**2026-11-14 的 A/B 测试给出了方向**：同一剧本、同样信息量，2870 字符的三字段版
明显优于 4259 字符的六段式版，控制力与抽卡次数都更好。旧表（15k–23k）建立在 4 个未经对照的
样本上，已推翻；现行 12 秒参考带为 **2.5k–5k**。

注意该测试同时改变了容器与长度（A 4259 / B 2870），所以**不能把优势单独归因于「更短」**，
容器结构的贡献更大。

**仍未验证**：① 压缩到约 1.8k 是否仍保持控制力；② 同容器、只改长度的纯长度对照。

### 分歧 2：时间轴写法

`WCM-168` 用「0–2 秒 / 2–4 秒」分段，并注明「用户未要求时不强制添加」；
`narration-visual-director` 用秒级提示词，同时承认「秒数是目标编排，实际需生成后检查」。

**已按实测修正**：本技能不再警告所有时间戳。H3 协议用严格递增的 `At 00:03.500` 标记后续镜头，
机检会检查 `[Shot N]` 编号连续与时间码递增；只禁止 `0-2s` 这类区间式时间码（协议不认）。
自然语言节拍（"four short beats, then a final held stretch"）在一镜到底里合法且有用。

### 分歧 3：负面提示词

`agnes-prompt-gallery` 的 schema 里 `negative_prompt` 字段注明「仅 v2.0 支持」；
`templates/README.md` 的 v2.0 骨架写明「支持 negative_prompt」，2.5-flash 骨架没有。

结论：**v2.0 有，2.5 系列没有。** 本技能此前写「未确认」，应改为确定表述。

## 五、没能验证的

1. 上述任何项目的提示词是否真的比本技能写得好——没有一个项目做过对照评测。
2. `agnes-prompt-gallery` 所有案例的 `rating` 均为 `null`，`status` 为「在建」，即**效果未经评分**。
3. `WCM-168` 的 skill 创建于 2026-11-12，与本技能同期，无使用反馈。
4. 社区项目普遍只跑 5 秒单场景，12 秒多事件的最佳实践在公开资料里是空白。
