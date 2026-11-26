# Agnes Video Studio

本地网页平台，调用 **Agnes Video 2.5 Flash**（视频）和 **Agnes 3.0 / 2.5 Flash**（大语言模型，均限时免费），**国内 / 国际双站**，内置 429 流控熔断，支持 **多 Key 轮询 / 批量提交 / 断点续传 / 手动重试 / 本地下载 / AI 助手 / 一键优化提示词**。LLM 与视频共用 Key，各自独立的流控。

> ⚠️ 老模型 `agnes-video-v2.0` 已于 2026-09-25 下线，本平台用现行 `agnes-video-2.5-flash`（720P，文生视频 / 首尾帧 / 素材参考）。

## 核心功能

| 功能 | 说明 |
|---|---|
| 🇨🇳/🌍 双站独立 | 国内站 `api.agnes-ai.cn` / 国际站 `apihub.agnes-ai.com`,Key 不通用,流控熔断状态各自独立 |
| 🔑 多 Key 轮询 | 每站可加多个 Key,轮转使用;某 Key 触发 429 自动冷却 60 秒并切下一个 |
| 📦 批量提交 | 一次贴多行提示词(最多 50 条),按 4 秒间隔依次创建 |
| ▶ 断点续传 | 服务重启后自动恢复未完成任务(从 videoId 继续轮询,不重复创建);也可手动续传 |
| 🔄 手动重试 | 失败/完成任务一键重试；运行中的任务重试会原子取消旧的再启动 |
| ⏹ 取消任务 | 运行中可取消，立即从任务表移除且不会"僵尸复活"或继续写状态 |
| 🔑 Key 归属固定 | 视频任务用创建它的 Key 轮询(避免多 Key 轮转导致查不到任务);真 Key 只在内存,落盘只有脱敏值 |
| 🔁 故障自动重试 | 网络错误/HTTP 5xx 自动重试(默认 2 次,间隔 5 秒);401/403/400 等永久错误不重试 |
| 🤖 Agnes LLM 助手 | 接入 `agnes-3.0-flash`(Agentic/编程)和 `agnes-2.5-flash`(通用/看图),流式聊天、Thinking 模式、工具调用;与视频共用 Key,独立流控 |
| 🛠 Agent 模式 | LLM 可**直接调用工具**:`generate_video`(提交视频)、`decompose_story`(故事/歌词→分镜)、`run_story`(开始逐镜生成)、`get_story`/`list_stories`(查进度)、`lint_prompt`(机检)、`list_jobs`(查任务)。说"把这段歌词做成MV"它就真的拆镜并开始生成,最多 4 轮工具循环 |
| 💬 对话持久化 | 对话自动保存到 `data/chats.json`,可多会话切换、一键新对话、删除 |
| 🔎 任务筛选 | 按状态(进行中/已完成/失败)、站点、提示词关键词筛选任务列表 |
| 🔑 Key 健康标记 | 401/403 自动把该 Key 标记为**失效**(不是冷却),之后不再浪费请求;界面红色 ✗ 标识,替换后自动恢复 |
| 📊 统计看板 | 总任务/完成/失败/进行中、成功率、平均耗时、累计视频时长、近 24 小时、失败原因分布(按 HTTP 状态码归桶) |
| 📊 仪表盘 | 近 24h 总任务/成功/失败/成功率、Token 消耗、平均生成/合并耗时、最近失败归因;指标随每个任务与提示词编译自动落盘 |
| 📚 模板库 | 内置 6 个预设(赛博朋克/怀旧/水墨/新海诚/快节奏MV/抒情MV),可按分类/关键词筛选,一键填入提示词,支持保存当前提示词为新模板 |
| ⏱ 实时已用时长 | 进行中任务每 20 秒才轮询一次上游,卡片上**每秒**走秒(已用 1m35s),不会看起来像卡死 |
| 📋 再生成 | 完成的任务一键把提示词/时长/画幅回填到表单,方便微调重跑 |
| 📤 导出 | 任务记录导出 CSV(BOM,Excel 中文不乱码)或 JSON,支持备份/分析 |
| ⌨️ 快捷键 | `Ctrl/Cmd+Enter` 提交(聊天框内为发送)、`Ctrl/Cmd+K` 聚焦提示词 |
| 🎬 **分镜工作流** | 输入故事 → LLM 自动拆成 3–6 个镜头(每个都是 H3 级提示词)→ 逐镜生成 → **ffmpeg 合并成一条完整视频**。分镜可编辑，支持中途停止/断点续传 |
| 🎵 **音乐MV** | 贴歌词(LRC/纯文本) → LLM 自动拆成音乐MV分镜(按段落/节拍切镜，每个镜头带 beat_position)→ 生成 → 合并。支持 BPM/时长/画幅/风格 |
| 🎶 **MV 配乐合成** | 上传本地伴奏(mp3/wav/m4a/ogg/flac,最大 40MB)合并时与镜头原声**混音**或**替换原声**(可调伴奏音量)，结尾 2.5s 自动淡出；伴奏随故事持久化,上传后显示时长与分镜总长匹配提示、可直接试听 |
| 🖼 **本地素材上传** | 首尾帧/参考图/参考音频支持**本地上传**(图片最大 10MB),落盘 `data/media/`,提交任务时自动内联为 base64;也支持直接贴 URL;已填图片显示缩略图,点击 ✕ 移除 |
| 🔥 **字幕烧录** | 合并时可把字幕烧进成片:文本取歌词段落 / 提示词 `<d>` 对白标签 / 段落名,无对白镜头自动跳过,可选字号;也可单独下载 SRT |
| 🎞 **成片时间轴** | 成片下方按镜头显示时间轴 chips(用合并时实测的每镜时长),点击跳转到对应镜头 |
| 📚 **我的分镜** | 已保存故事列表(状态/进度/有成片标记),一键切换载入、删除;音乐MV/普通故事自动识别 |
| 📈 **仪表盘趋势图** | 近 24h 成功/失败分时柱状图(纯 CSS 无依赖),随统计自动刷新 |
| ↻ **批量重试** | 任务列表一键重试全部失败任务(带确认与计数) |
| 📦 打包下载 | 故事的全部镜头 + **合并成片** + **字幕 SRT** + **伴奏** + 分镜脚本打包成 ZIP |
| ✨ 一键编译提示词 | 内置三套规则可切换:① **H3 三字段 v0.10.1**(官方六条顺序/VBench 对齐/协议时间码/对白标签/声音分层);② **官方三段式 v0.32.4**(参考素材说明＋核心创意＋画面过程描述,每段正向＋反向,▍约束,`<Picture N>/<Audio N>`+API 请求体);③ **融合版 Mix v0.32.4**(三段壳×六维覆盖,静态三维进【全局设定】、动态三维进时间轴)。新规则技能包完整收录于 `skill/agnes-video-prompt-v0.32.4/` 与 `skill/mix-agnes-video-prompt-v0.32.4/` |
| 🔍 提示词机检 | JS 版 lint(字段齐全与顺序、参数行、镜头编号/时间码、对白标签、空词/比喻、配乐 N/A、字数规模),编译后自动跑,也可对任意提示词单独机检 |
| 💾 本地下载 | 完成后自动下载视频到 `data/videos/`,网页直接播放/下载本地文件,支持 Range 请求 |
| 🛡 流控熔断 | 4s 创建间隔 / 60s 罚时 / 20s 轮询 / 429>40% 熔断 3 分钟 |

## 快速开始

1. `node server.js`(或双击 `start.bat`),打开 `http://127.0.0.1:8791`
2. 顶部选站点,在「API Key 池」粘贴 Key 点「添加」——**立即生效,无需重启**,可加多个
   - 国内站注册:[platform.agnes-ai.cn](https://platform.agnes-ai.cn) · 国际站:[platform.agnes-ai.com](https://platform.agnes-ai.com)
3. 填提示词 → 「生成视频」;或点「批量模式」贴多行提示词 → 「批量生成」
4. 任务列表看进度;完成后自动本地下载,可播放/下载/重试/续传

Key 只存本机 `data/keys.json`,界面只显示脱敏(前6后4位)。也可用 `config.json` 的 `regions.*.apiKey` 预置。

## 流控 / 熔断参数(两站共用配置,状态各自独立)

| 参数 | 值 | 含义 |
|---|---|---|
| `createIntervalMs` | `4000` | 创建任务最小间隔 4 秒(并发任务用同步预约票据严格错峰) |
| `penaltyMs` | `60000` | 遇 429 → 罚时 60 秒后自动重试(最多 5 次);同时冷却该 Key |
| `pollIntervalMs` | `20000` | 状态查询间隔 20 秒 |
| `cb.windowMs` | `120000` | 熔断统计滑动窗口 2 分钟 |
| `cb.minSamples` | `5` | 至少 5 个样本才判定 |
| `cb.errorRateThreshold` | `0.4` | 429 占比 **> 40%** 触发熔断 |
| `cb.openMs` | `180000` | 熔断断开 3 分钟,放探针:成功恢复,再 429 重熔断 |

## API

- `GET  /api/config` — 配置(含两站 configured 状态)
- `GET  /api/state` — 两站流控/熔断状态(含 `keys` 脱敏列表)+ 事件
- `POST /api/keys` — `{ cn: { add?:[keys], remove?:[masked], clear?:true }, intl: {...} }`,管理 Key 池
- `GET  /api/jobs` — 任务列表(含 `region`/`videoId`/`localVideo`)
- `GET  /api/stats` — 统计(成功率/平均耗时/失败原因分布/分站点)
- `GET  /api/jobs/export?format=csv|json` — 导出任务记录(CSV 带 BOM,Excel 可直接打开)
- `GET  /api/dashboard/stats?hours=24` — 仪表盘聚合指标(任务数/成功率/Token/耗时/失败归因/24h 分时 `timeline`)
- `GET  /api/dashboard/jobs?limit=20` — 最近的生成任务明细
- `GET|POST /api/templates` · `DELETE /api/templates/:id` — 模板库(筛选用 `?category=style|music_mv`)

### 分镜工作流

- `GET    /api/stories` — 故事列表(含进度统计)
- `POST   /api/stories` — 创建故事 `{ region, story, shotCount?, aspectRatio?, style? }` → LLM 自动拆镜;传 `shots[]` 则直接使用(编辑后保存)
- `GET    /api/stories/:id` — 故事详情(含每个镜头状态/视频)
- `PATCH  /api/stories/:id` — 编辑标题/画幅/镜头提示词/伴奏 `{ audio?, audioTitle? }`
- `POST   /api/stories/:id/run` — 开始逐镜生成
- `POST   /api/stories/:id/cancel` — 停止(当前镜头完成后)
- `POST   /api/stories/:id/merge` — **ffmpeg 合并成片**;可选 body `{ audio?, audioMode?: mix|replace, audioVolume?, fadeOut?, burnSubtitles? }`(audio 缺省用故事保存的伴奏),返回实测 `shotDurations`
- `GET    /api/stories/:id/srt` — 下载字幕 SRT(歌词段落/对白标签生成)
- `GET    /api/stories/:id/zip` — 打包 ZIP(镜头视频 + 成片 + SRT + 伴奏 + storyboard.txt)
- `DELETE /api/stories/:id?purgeJobs=1` — 删除故事(可选连带任务)

### 上传 / 媒体

- `POST /api/upload/image?name=x.png` — 上传本地图片(raw body,最大 10MB,支持 png/jpg/webp/gif)→ `{ url: "/media/…" }`
- `POST /api/upload/audio?name=x.mp3` — 上传本地音频(raw body,最大 40MB,支持 mp3/wav/m4a/aac/ogg/flac)→ `{ url, bytes, duration }`(duration 为实测秒数,供 UI 做分镜匹配提示)
- `GET  /media/:file` — 访问已上传媒体(支持 Range)

### 音乐MV

- `POST /api/music/decompose` — 歌词 → MV 分镜 `{ region, lyrics, bpm?, duration?, aspectRatio?, shotRange?, style? }`，返回可直接 `/run` 的故事
- `POST /api/music/parse` — 仅解析歌词(不花 LLM 额度)，返回时间标签识别结果
- `POST /api/jobs` — `{ region, prompt, seconds, mode, aspectRatio, ... }`
- `POST /api/jobs/batch` — `{ region, prompts:[...], ...base }`,最多 50 条
- `POST /api/jobs/:id/retry` — 重试(清空状态从头来)
- `POST /api/jobs/:id/resume` — 续传(从 videoId 继续轮询)
- `DELETE /api/jobs/:id` — 删除任务及本地视频
- `GET  /videos/:file` — 本地视频(支持 Range 断点播放)
- `POST /api/llm/chat` — LLM 非流式聊天 `{ region, messages | prompt, model?, system?, thinking?, tools?, ... }`
- `POST /api/llm/stream` — LLM 流式聊天(SSE:`content`/`reasoning`/`usage`/`done`/`error`)
- `POST /api/llm/optimize` — 用 skill 方法论编译视频提示词 `{ region, prompt, rule?, mode?, seconds?, aspectRatio?, ... }` → `{ prompt, lint, keyUsed, usage }`；`rule`: `h3`(默认,v0.10.1 三字段) / `three-part`(v0.32.4 官方三段式) / `mix`(v0.32.4 融合版)
- `POST /api/prompt/lint` — 单独机检任意提示词 `{ prompt, seconds?, mode?, format?, rule? }` → lint 结果（`rule` 同上，`three-part`/`mix` 走对应的段落结构机检）
- `POST /api/llm/agent` — **Agent 模式**(SSE):LLM 自主调用工具(视频/分镜/工作流/查询,共 7 个)。事件 `assistant` / `tool_call` / `tool_result` / `error` / `final`
- `GET  /api/chats` / `POST /api/chats` / `GET|DELETE /api/chats/:id` — 对话会话持久化

## 测试(228 项全通过)

```bash
node test/syntax.test.mjs              # 25 项:全部后端文件按 ESM 解析守护(--check 需 package.json type=module)
node test/breaker.test.mjs             # 13 项:流控/熔断状态机 + 并发错峰
node test/e2e-mock.mjs                 #  3 项:双站路由、429罚时、熔断隔离
node test/http-e2e.test.mjs            # 12 项:真实服务器 HTTP E2E(上传/媒体/合并/SRT/ZIP/PATCH/删除/数据隔离)
node test/features.test.mjs            # 18 项:Key池/归属固定、续传/取消/自动重试、下载、原子删除等
node test/llm.test.mjs                 #  6 项:LLM 非流式/流式/思考/工具/429冷却/错误处理
node test/prompt-skill.test.mjs        # 10 项:技能编译器 + JS机检(字段/顺序/时间码/对白/空词等)
node test/prompt-v32.test.mjs          #  5 项:v0.32.4 三段式/Mix 技能包完整性 + 编译器 + 机检
node test/agent.test.mjs               # 19 项:7个工具定义/执行(含故事拆镜/工作流)、Agent 循环、对话持久化
node test/health-stats.test.mjs        #  8 项:Key 失效跳过、统计聚合(成功率/耗时/失败归因)
node test/polish.test.mjs              #  6 项:CSV/JSON 导出转义、时长格式化、持久化完整性
node test/workflow.test.mjs            # 21 项:分镜JSON解析、镜头规范化、ZIP(含成片/SRT/伴奏)、编排状态机/取消/失败
node test/merge.test.mjs               #  5 项:真实 ffmpeg 合并(含不同分辨率归一化、时长校验)
node test/music-mv.test.mjs            # 20 项:歌词解析(LRC/纯文本)、H3字段补全、LLM脏JSON修复、shotRange 约束
node test/frontend.test.mjs            # 23 项:前端运行时冒烟(DOM 渲染/数据绑定/按钮状态)
node test/frontend-configured.test.mjs #  6 项:前端已配置路径(按钮启用/提交/机检交互)
node test/dashboard.test.mjs           #  5 项:任务状态聚合、runner 回调、24h 分时桶(隔离 data 目录)
node test/subtitles.test.mjs           # 12 项:SRT 生成(对白提取/歌词优先/实测时长/跳过无对白镜头/时间格式)
node test/media-mix.test.mjs           # 15 项:上传校验、media→base64 内联、音频时长探测、真实 ffmpeg 配乐混音/淡出/字幕烧录
node test/newstory-reset.test.mjs      #  3 项:重来时清空所选伴奏(回归)
```

`music-mv.test.mjs` 里的「缺逗号修复」用例来自**真实的 Agnes 模型输出**（模型在 prompt 值后漏了逗号），是实测踩坑后固化的回归测试。

前端测试用自建 DOM shim + 真实结构的 API 响应在 Node 里执行 `app.js`,能捕获语法检查发现不了的运行时错误(未定义引用、渲染分支错误、接口路径写错)。

稳定性(代码审查后修复):删除运行中任务的僵尸复活、非原子删除导致的数据丢失、运行中重试的状态覆盖、轮询超时被创建阶段吞掉、熔断开启时轮询仍打接口、Range 请求未校验/流错误崩溃、视频元素每 3 秒被重建、任务/Key 的 XSS 转义、`apad` 无限音频流与 `-shortest` 组合在部分 ffmpeg 构建下不终止(显式 `-t` 截断)。

## 文件结构

```
agnes-video-studio/
├── package.json         # type:module(--check 走 ESM 解析,syntax.test 依赖)
├── config.json          # 配置:调参 + 两站 baseUrl
├── server.js            # HTTP 服务 + 所有接口 + 启动自动续传
├── lib/
│   ├── breaker.js       # 流控+熔断(票据预约,并发安全)
│   ├── keypool.js       # 多Key轮转 + 429冷却 + 脱敏
│   ├── agnes-client.js  # Agnes Video API 封装(单Key/KeyPool均可)
│   ├── llm-client.js    # Agnes LLM 封装(非流式/流式SSE/工具/思考,独立流控)
│   ├── agent-tools.js   # Agent 工具定义与执行(7个:视频/故事拆镜/工作流/查询/机检)
│   ├── agent-loop.js    # Agent 循环(LLM→工具→LLM,带轮次上限)
│   ├── runner.js        # 任务编排:创建→轮询→下载→完成,含续传/重试
│   ├── downloader.js    # 视频本地下载
│   ├── prompt-compiler.js  # agnes-video-prompt 技能 → H3 编译系统提示词
│   ├── prompt-lint.js      # 技能机检逻辑的 JS 移植
│   ├── chat-store.js       # 对话会话持久化
│   ├── stats.js            # 任务统计聚合(成功率/耗时/失败归因)
│   ├── storyboard.js       # 故事→分镜拆解(LLM + 健壮JSON解析 + 校验)
│   ├── story-store.js      # 故事持久化
│   ├── workflow.js         # 分镜编排器(逐镜提交/跟踪/取消/续传)
│   ├── merge.js            # ffmpeg 合并(归一化 + concat + 配乐混音/淡出/字幕烧录后期处理)
│   ├── media.js            # 本地上传素材(/media 引用 → base64 内联、类型校验)
│   ├── subtitles.js        # 故事→SRT 字轨(歌词段落 / <d>对白 / 段落名)
│   ├── zip.js              # 零依赖 ZIP 写入器
│   ├── dashboard.js        # 仪表盘指标采集/聚合 + 模板库
│   ├── store.js            # JSON 持久化
│   └── music-mv.js         # 歌词→MV 分镜拆解(H3 + 声音字段 + shotRange 约束)
├── skill/agnes-video-prompt/  # 完整技能包(v0.10.1 H3,方法论资产/可追溯来源)
├── skill/agnes-video-prompt-v0.32.4/  # 官方三段式 v0.32.4 完整技能包(指南全量继承+API 模板+机检脚本+夹具)
├── skill/mix-agnes-video-prompt-v0.32.4/  # 融合版 Mix 完整技能包(三段壳×六维覆盖+fused-template)
├── public/index.html + app.js   # 网页 UI(含模板库/仪表盘趋势图/我的分镜/合并选项/成片时间轴/缩略图/编译规则切换)
└── test/                # 20 个测试文件,228 项断言
```
