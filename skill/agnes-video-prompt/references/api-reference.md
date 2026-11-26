# Agnes Video 2.5 / 2.5 Flash 官方 API 事实

> 来源：Agnes 官方文档 `wiki.agnes-ai.com` 的《Agnes Video 2.5》与《Agnes Video 2.5 Flash》两页。
> 收录日期 2026-11-15。本文只记**官方文档写明的事实**，不含推测、不含本技能自建规则。
> 上游实测、社区做法、本机 A/B 结论一律不进本文，见 `official-format.md` 的标注与 `prior-art.md`。

## 一、两个模型

| | 主模型 | Flash |
|---|---|---|
| 模型 ID | `agnes-video-2.5` | `agnes-video-2.5-flash` |
| `size` 可选 | `720P` / `1080P` / `1K` / `2K` | **仅 `720P`** |
| `reference` 图片 | ≤8 张 | ≤5 张 |
| `reference` 音频 | ≤3 段 | ≤3 段 |
| `reference` 视频 | ≤1 个 | **不支持**（传有效内容返回 400） |
| 刊例价 | 720P $0.025/秒、1080P 与 1K $0.040/秒、2K $0.055/秒 | $0.025/秒 |
| 当前价格 | 按刊例价 | **限时免费**（天使用户体验价 $0/秒） |

Flash 复用主模型的模型能力与异步任务接口，除上表专属限制外，请求参数、响应字段、查询方式一致。

## 二、端点与鉴权

```text
Base URL         https://apihub.agnes-ai.com/v1
创建任务          POST {BASE}/videos
查询任务（推荐）   GET  https://apihub.agnes-ai.com/agnesapi?video_id=<VIDEO_ID>&model_name=<MODEL_ID>
查询任务（仅 text）GET  https://apihub.agnes-ai.com/agnesapi?video_id=<VIDEO_ID>
请求头            Authorization: Bearer <API_KEY>
                  Content-Type: application/json
```

**查询端点不是 `/v1/videos/{id}`。** 必须用 `video_id`，且 `keyframe` / `reference` 模式**必须**带 `model_name`；不带 `model_name` 的纯 `video_id` 查询只适用于 `mode=text`。

`model_name` 取值：`agnes-video-2.5` 或 `agnes-video-2.5-flash`。

## 三、创建任务参数

### 公共参数

| 参数 | 类型 | 必填 | 说明 |
|---|---|---|---|
| `model` | string | 是 | 模型 ID |
| `prompt` | string | 是 | 视频内容描述；`reference` 可用 `<Picture N>` / `<Audio N>` / `<Video N>` |
| `mode` | string | 是 | `text` / `keyframe` / `reference` |
| `seconds` | string | 否 | `"4"`–`"12"`，**字符串**，默认 `"5"` |
| `size` | string | 否 | 见上表 |
| `aspect_ratio` | string | 否 | 默认 `16:9` |
| `seed` | integer | 否 | 相同种子可提高可复现性 |
| `n` | integer | 否 | 当前仅支持 `1`，默认 `1` |

### 模式专用参数

| 参数 | 类型 | 适用 | 说明 |
|---|---|---|---|
| `first_frame` | string | `keyframe` | 首帧图片 URL；与 `last_frame` 至少给一个 |
| `last_frame` | string | `keyframe` | 尾帧图片 URL；与 `first_frame` 至少给一个 |
| `images` | string[] | `reference` | 参考图片 URL 列表 |
| `audios` | string[] | `reference` | 参考音频 URL 列表 |
| `videos` | **object[]** | `reference` | 参考视频对象列表，字段见下 |

`videos[]` 对象字段：

| 字段 | 类型 | 必填 | 说明 |
|---|---|---|---|
| `url` | string | 是 | 可公开访问的视频 URL |
| `start_seconds` | number | 否 | 从参考视频第几秒开始读，默认 `0` |
| `require_audio` | boolean | 否 | 为 `true` 时片源必须带音轨，否则请求失败；默认 `false` |

`require_audio=false` 时片源可无音轨；若有音轨，音轨也可参与参考。

### 模式与媒体字段互斥（官方表）

| `mode` | 用途 | 必需媒体 | **不允许**的字段 |
|---|---|---|---|
| `text` | 纯文本生成 | 无 | `first_frame`、`last_frame`、`images`、`audios`、`videos` |
| `keyframe` | 首帧 / 尾帧 / 首尾帧控制 | `first_frame` 与 `last_frame` 至少一个 | `images`、`audios`、`videos` |
| `reference` | 图片、音频、视频参考 | 至少一类参考媒体非空 | `first_frame`、`last_frame` |

`keyframe` 会尽量把输入图保持为成片真实首帧或尾帧，适合控制起止构图；`reference` 把素材当作内容/风格/动作/节奏参考，**生成结果可能重新构图或重新安排时序**。

`<Picture N>` / `<Audio N>` / `<Video N>` 各自在所属数组里从 `1` 编号，互不影响。例：`images` 第二张写 `<Picture 2>`。

所有媒体 URL 必须可由 Agnes 服务公开访问，且在任务完成前保持有效；避免需登录、内网地址、即将过期的链接。

### 参考媒体限制（主模型 2.5）

| 媒体 | 限制 |
|---|---|
| 图片 | 最多 8 张；单张 <15 MB；单次请求总 <50 MB；宽高各 256–5760 像素 |
| 视频 | 最多 1 个；总时长 2–12 秒；单个 <50 MB；帧率 24–60 FPS |
| 音频 | 最多 3 段；总时长 2–12 秒；单个 <15 MB；单次请求总 <64 MB |
| 合计 | 单次请求参考媒体文件总数 ≤12 |

Flash 另有：图片 ≤5、音频 ≤3、视频不支持。Flash 专属校验在**创建、排队、计费、推理之前**执行，校验失败不创建任务、不产生费用。多个错误同时存在时按 `size` → `images` → `audios` → `videos` 顺序返回首个。

### 明确不支持的参数（传入返回 400）

- `video_url` / `video_path` / `video_reference`（改用 `videos[].url`）
- `input_reference` / `reference_url`（改用对应模式的媒体字段）
- `width` / `height` / `fps` / `num_frames` / `quality` / `num_inference_steps` 等不可配置字段
- `size` 写成 `1280x720` 这类像素，或传四档以外的值
- `aspect_ratio` 设为 `auto` 或白名单以外比例
- `n` 设为 `1` 以外的值
- `mode` 与媒体字段不匹配，或 `reference` 未提供任何参考媒体

## 四、创建任务响应

```json
{
  "id": "task_...",
  "task_id": "task_...",
  "video_id": "video_...",
  "object": "video",
  "model": "agnes-video-2.5",
  "status": "queued",
  "progress": 0,
  "created_at": 1786900000,
  "seconds": "5",
  "size": "720P"
}
```

| 字段 | 说明 |
|---|---|
| `id` / `task_id` | 任务 ID，二者表示同一任务 |
| **`video_id`** | **视频 ID，后续查询必须用这个** |
| `status` | `queued` / `in_progress` / `completed` / `failed` |
| `progress` | 0–100 |

## 五、查询任务

建议每隔 **1–2 秒**轮询一次，直到 `status` 为 `completed` 或 `failed`；生产环境应设置最大轮询时长，并对网络超时与 `429` 做退避。

完成响应（示例）：

```json
{
  "status": "completed",
  "progress": 100,
  "url": "https://example.com/generated/video.mp4",
  "internal_status": "pending",
  "internal_progress": 0,
  "error": null,
  "seconds": "4",
  "size": "720P",
  "quality": "standard",
  "remixed_from_video_id": null,
  "created_at": 1790062812,
  "started_at": 1790062812,
  "completed_at": 1790062857,
  "expires_at": null
}
```

判定纪律：

1. **只看 `status` 和 `url`**；`status=completed` 时顶层 `url` 才是可交付地址。
2. `internal_status` / `internal_progress` 是内部字段，即使仍为 `pending` / `0` 也不能据此判断未完成。
3. 失败时 `status=failed`，`error` 形如 `{"message": "Invalid reference media"}`。
4. 查询接口返回 HTTP 200 时 body 里也可能是失败任务——**必须读 body 的 `status`，不能只看 HTTP 码**。

## 六、视频尺寸与画幅

`size` 选分辨率档位，`aspect_ratio` 选画幅；不支持直接传 `WIDTHxHEIGHT` 或 `auto`。

### 主模型 2.5

| `aspect_ratio` | 720P | 1080P | 2K（720P 的 2 倍） | 推荐场景 |
|---|---|---|---|---|
| `21:9` | 1470×630 | 2206×946 | 2940×1260 | 超宽银幕、电影感 |
| `16:9` | 1280×720 | 1920×1080 | 2560×1440 | 横版、产品展示，默认 |
| `4:3` | 1112×834 | 1664×1248 | 2224×1668 | 通用横版 |
| `1:1` | 960×960 | 1440×1440 | 1920×1920 | 社交流、方形 |
| `3:4` | 834×1112 | 1248×1664 | 1668×2224 | 竖版、人物 |
| `9:16` | 720×1280 | 1080×1920 | 1440×2560 | 移动端竖屏 |

`1K` 是固定 `1024×1024`，与 `aspect_ratio` 无关。实际宽高以 API 响应为准。

### Flash（仅 720P）

| `aspect_ratio` | 输出像素 |
|---|---|
| `21:9` | 1680×720 |
| `16:9` | **1280×704** |
| `4:3` | 960×720 |
| `1:1` | 720×720 |
| `3:4` | 720×960 |
| `9:16` | 720×1280 |

官方注：`16:9` 以实际生成文件为准，2026 年 9 月实测 Flash 的 720P 输出为 `1280×704`。

**注意区分**：主模型 2.5 的 16:9 720P 是 `1280×720`，Flash 是 `1280×704`；两者不同。

## 七、错误码

| HTTP | 常见原因 | 处理 |
|---|---|---|
| 400 | 参数缺失、模式与媒体不匹配、时长或画幅非法 | 检查字段与模式校验规则 |
| 401 / 403 | Key 无效、过期、无权限 | 检查请求头、密钥状态、模型权限 |
| 404 | 视频 ID 不存在 | 确认用的是创建响应里的 `video_id` |
| 429 | 频率超限 | 指数退避、降低轮询频率 |
| 500 | 服务端内部错误 | 稍后重试，持续失败联系技术支持 |

## 八、计费

```text
视频总金额 = 输出秒数 × 输出分辨率单价
           + 输入视频秒数 × 输出分辨率单价
           + max(0, 图片数 - 5) × 图片超额单价
```

| 输出分辨率 | 单价 | 图片超额 |
|---|---|---|
| 720P | $0.025 / 秒 | $0.005 / 张 |
| 1080P / 1K | $0.040 / 秒 | 同上 |
| 2K | $0.055 / 秒 | 同上 |

- 输入视频秒数与输出秒数**相加**计入总计费时长。
- 前 5 张输入图片免费；第 6 张起计费。
- 官方示例：8 秒 720P 输出 + 3 秒输入视频 + 7 张图片 = (8+3)×0.025 + (7−5)×0.005 = **$0.285**。
- Flash 当前限时免费，输出秒数、输入视频秒数、参考图片均按 $0 计费；免费政策以平台最新公告为准。
- 积分计费与美元采用相同计量结构，各档积分单价以平台展示为准。

## 九、官方的提示词建议顺序

官方给出六条建议顺序（**建议，不是强制字段或固定标题**）：

1. 主体与场景：人物、物体、环境、时间
2. 动作与变化：主体如何移动、场景如何变化
3. 镜头语言：推拉摇移跟拍、固定镜头、景别
4. 视觉风格：光线、色彩、材质、写实程度、氛围
5. 声音与节奏：环境声、动作声、引用音频素材
6. 一致性要求：需保持不变的主体外观、产品细节、构图

**这是强制写作规则，不只是背景信息。** 落地方式（每个 `[Shot N]` 内部按 1→6 展开、
三字段容器与六条顺序正交、`reference` 模式占位符用途）见 `references/official-format.md`
「官方提示词建议：六条描述顺序」节与 `SKILL.md` Step 2 / Step 6。

与本技能六段式兼容标题一一对应：

| 官方建议 | 本技能兼容标题 |
|---|---|
| 主体与场景 | `1. SUBJECT & SCENE` |
| 动作与变化 | `2. ACTION & CHANGE` |
| 镜头语言 | `3. CAMERA LANGUAGE` |
| 视觉风格 | `4. VISUAL STYLE` |
| 声音与节奏 | `5. SOUND & PACING` |
| 一致性要求 | `6. CONSISTENCY` |

官方建议里还有一条：`reference` 模式应在提示词中明确写出素材占位符及其用途（例如「以 `<Picture 1>` 为角色参考，并跟随 `<Audio 1>` 的节奏」），比只上传素材不解释用途更可控。

## 十、接入检查清单

- 模型 ID 用 `agnes-video-2.5` 或 `agnes-video-2.5-flash`
- Base URL 用 `https://apihub.agnes-ai.com/v1`
- 创建后保存 **`video_id`**；`id` / `task_id` 只用于标识任务
- 所有模式推荐 `GET /agnesapi?video_id=<ID>&model_name=<MODEL>`，轮询到 `completed` / `failed`
- `seconds` 用字符串 `"4"`–`"12"`，`n` 固定 `1`
- `size` 用档位名，`aspect_ratio` 用白名单值
- 媒体链接公开可访问、任务完成前保持有效
- 不要把 API Key 写进前端、日志或公开仓库
