# API 集成格式权威：Agnes 官方 API 契约（硬规则，写错直接 400）

> 来源：官方 Flash API 集成文档（https://aka.doubaocdn.com/s/LV8mDCSUPg）＋ wiki.agnes-ai.com《Agnes Video 2.5》《Agnes Video 2.5 Flash》＋ 本机《AB级完整信息_全量.md》A-1…A-9。
> 收录日期：2026-11-21（集成文档核读）。**复查条件：官方文档改版、模型 ID 变更、Flash 免费期结束、计费调整时重新核读。**
> 官方 wiki 索引：https://wiki.agnes-ai.com/llms.txt
> **权威定位：提示词内容与组织以指南为最高指示（template-guide.md）；本文件是 API 传输格式的权威（占位符/参数/模式/限制）。用户走 API，默认输出按本文件＋`assets/api-request-template.md`。与借用结构冲突时本文件 wins；与指南内容冲突时指南 wins。**

## 模型与端点

| 项 | 值 |
|---|---|
| 模型 ID | `agnes-video-2.5`（主）/ `agnes-video-2.5-flash`（默认） |
| 已下架 | `agnes-video-v2.0`（2026-09-25 retired，写死返回 `model_not_found`） |
| Base | `https://apihub.agnes-ai.com/v1` |
| 创建 | `POST /v1/videos` |
| 查询 | `GET https://apihub.agnes-ai.com/agnesapi?video_id=<ID>&model_name=<MODEL>` |
| 查询纪律 | keyframe/reference **必须带 model_name**；纯 video_id 仅 text 可用 |

## 请求参数

| 参数 | 约束 |
|---|---|
| `model` | 见上 |
| `prompt` | 直达模型，**不存在增强/重写层**（无 enhanced_prompt/rewrite/enhance）；元指令无效，约束直接写进 prompt |
| `mode` | `text` / `keyframe` / `reference`，**互斥** |
| `seconds` | **字符串** "4"–"12"，默认 "5" |
| `size` | Flash **仅 "720P"**；主模型 720P/1080P/1K/2K |
| `aspect_ratio` | 白名单 21:9 / 16:9 / 4:3 / 1:1 / 3:4 / 9:16，默认 16:9；**不接受 auto** |
| `seed` | 整数，可选 |
| `n` | **仅 1** |

### 模式互斥表（A-3）

| 模式 | 必带 | 禁带 |
|---|---|---|
| text | 无媒体 | images/audios/videos/first_frame/last_frame 全禁 |
| keyframe | first_frame 和/或 last_frame（至少一） | images/audios/videos |
| reference | images 和/或 audios（至少一类） | first_frame/last_frame |

### 占位符（A-3/A-9）

`<Picture N>` / `<Audio N>` / `<Video N>`，各自数组**从 1 编号**（Flash 不支持 videos，`<Video N>` 仅主模型）。reference 模式**须在提示词写明每个素材用途**（「以 `<Picture 1>` 为角色参考，并跟随 `<Audio 1>` 的节奏」），比只上传不解释更可控。
> 路径裁定（集成文档）：API 路径默认用 `<Picture N>/<Audio N>`；模板指南的 `@图片N/@音频N` 是网页端等价写法，一一对应，继承中完整保留。用户走 API，本技能默认 `<Picture N>`。完整请求体见 `assets/api-request-template.md`。

### 媒体限制

| | 主模型 | Flash |
|---|---|---|
| 图片 | ≤8，单<15MB，总<50MB，宽高 256–5760 | **≤5** |
| 音频 | ≤3，总 2–12s，单<15MB，总<64MB | **≤3** |
| 视频 | ≤1，总 2–12s，单<50MB，24–60FPS | **不支持**（400 "videos is not supported"） |
| 合计 | ≤12 | — |

`videos[]` 对象：`url` / `start_seconds` / `require_audio`。

## 分辨率与画幅（A-6 ＋ 集成文档）

| 档位 | 主模型 16:9 | Flash 16:9 |
|---|---|---|
| 720P | 1280×720 | **1280×704** |
| 1K | 1024×1024（固定，无视 aspect_ratio，竖屏禁用） | 不支持 |

Flash 720P 各画幅输出像素（集成文档）：

| aspect_ratio | 输出像素 |
|---|---|
| 21:9 | 1680×720 |
| 16:9 | 1280×704（实测，以当次产物为准） |
| 4:3 | 960×720 |
| 1:1 | 720×720 |
| 3:4 | 720×960 |
| 9:16 | 720×1280 |

**画幅先 ffprobe 当次产物再下结论**（B-9），不要拿别的成片的尺寸推断本次。

## 明确不支持的参数（A-3，写了 400）

`video_url` / `video_path` / `video_reference` / `input_reference` / `reference_url` / `width` / `height` / `fps` / `num_frames` / `quality` / `num_inference_steps` / `negative_prompt` / `enhance` / `enhanced_prompt` / `rewrite`；`size` 像素写法（如 "1280x720"）；`aspect_ratio=auto`；`n≠1`。
**否定只能写进正面句**（无 negative_prompt 字段）。

## 判定纪律（A-5）

- **只看 `status` + `url`**：`completed` 时顶层 `url` 才可交付。
- `internal_status` / `internal_progress` **不可信**。
- HTTP 200 可能 body 失败；`error={message}`。

## 错误码与重试（A-7）

| 码 | 含义 | 处置 |
|---|---|---|
| 503 | 队列满 | **独立重试轨道**：30–60s 退避，最长 15min，**不扣额度** |
| 500 含 "inference not finished after 15 minutes" | 推理超时 | **不重试同任务**，须重新投递 |
| 429 | 限流 | 退避 |
| 400 | 参数错 | 校验在创建/排队/计费/推理前，**失败不创建不计费** |

Flash 多错误按 `size→images→audios→videos` 返回首个。错误 detail 文案：`size must be 720P` / `images length must not exceed 5` / `audios length must not exceed 3`。

## 计费（A-8）

`输出秒数×单价 ＋ 输入视频秒数×单价 ＋ max(0, 图片数−5)×$0.005`
单价：720P $0.025/秒、1080P/1K $0.040、2K $0.055。
**Flash 限时免费 $0/秒**（刊例 $0.025/秒）。免费期结束须复查。

## 官方提示词建议（A-9，建议非强制）

按以下顺序描述（六段式即其标题化）：
1. 主体与场景：人物、物体、环境、时间
2. 动作与变化：主体如何移动、场景如何变化
3. 镜头语言：推拉摇移跟拍、固定镜头、景别
4. 视觉风格：光线、色彩、材质、写实程度、氛围
5. 声音与节奏：环境声、动作声、引用音频素材
6. 一致性要求：需保持不变的主体外观、产品细节、构图

**这就是官方文档关于提示词的全部内容，没有别的。** 离散时长档位 4/5/6/8/10/12 是社区 C 级，非官方（中间值 7/9/11 是否接受未验证）。