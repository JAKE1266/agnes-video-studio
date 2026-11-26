# API 请求体模板（默认交付 · 照官方 Flash 集成文档）

> 用户走 API 生成。本模板＝可直接 POST 的请求体＋prompt 字段写法。
> **prompt 内容组织从指南三段公式（最高指示，`references/template-guide.md`）；占位符与参数从本集成文档。**
> 素材编号：API 用 `<Picture N>/<Audio N>`（各自数组从 1 编号，对应 images/audios 上传顺序）；指南网页端等价写法 `@图片N/@音频N`。
> 本技能只产出 prompt＋请求体，不实际调用 API。

## 公共参数

| 参数 | 类型 | 必填 | 约束 |
|---|---|---|---|
| model | string | 是 | `agnes-video-2.5-flash`（默认）/`agnes-video-2.5` |
| prompt | string | 是 | 指南三段公式文本；reference 用 `<Picture N>/<Audio N>` 指代素材并写明用途 |
| mode | string | 是 | `text` / `keyframe` / `reference`（互斥） |
| seconds | string | 否 | 字符串 "4"–"12"，默认 "5" |
| size | string | 否 | Flash 固定 `"720P"`，其他值 400 |
| aspect_ratio | string | 否 | 21:9/16:9/4:3/1:1/3:4/9:16，默认 16:9，不接受 auto |
| seed | integer | 否 | 随机种子 |
| n | integer | 否 | 仅 1，默认 1 |

## 模式媒体字段（互斥）

| mode | 必带 | 禁带 |
|---|---|---|
| text | 无媒体 | first_frame/last_frame/images/audios/videos |
| keyframe | first_frame 和/或 last_frame（至少一） | images/audios/videos |
| reference | images 和/或 audios（至少一类非空） | first_frame/last_frame/videos |

Flash：images≤5、audios≤3、videos 不支持（400）。媒体 URL 须公开可访问且任务完成前有效。

## ① 文生视频（text）

```json
{
  "model": "agnes-video-2.5-flash",
  "prompt": "【核心创意】5秒，16:9横版。雨后的未来城市街道，霓虹灯倒映在地面，一辆银色跑车缓慢驶过。电影级运镜，写实风格。\n【画面过程描述】\n0–5秒：正向：大全景，银色跑车沿湿滑街道缓慢驶过，霓虹倒影在地面流动，镜头平稳侧跟，自然环境声与远处车流声。反向：不要字幕；不要切镜；不要额外添加背景音乐。\n▍连续性约束：跑车外观与街道光线全程一致。\n▍声音：环境声铺满画面。不要人声、对白、歌词和旁白。",
  "mode": "text",
  "seconds": "5",
  "size": "720P",
  "aspect_ratio": "16:9"
}
```

## ② 首尾帧控制（keyframe）

```json
{
  "model": "agnes-video-2.5-flash",
  "prompt": "【核心创意】5秒，16:9横版。人物从首帧姿态自然转身走向窗边，镜头缓慢推进并平滑过渡到尾帧。写实电影质感，一镜到底。\n【画面过程描述】\n0–5秒：正向：中景，人物从首帧姿态自然转身走向窗边，光线由暗转亮，镜头缓慢推进，平滑过渡到尾帧姿态，环境声渐弱。反向：不要切镜；不要换脸；不要额外添加背景音乐。\n▍连续性约束：人物外貌服装与首尾帧一致，动作光影自然衔接。\n▍声音：环境声。不要人声、对白、歌词和旁白。",
  "mode": "keyframe",
  "seconds": "5",
  "size": "720P",
  "first_frame": "https://example.com/first.png",
  "last_frame": "https://example.com/last.png"
}
```
> 指南：双图不自动切镜，只补两帧间动作/光影/声音。单图时说清是首帧还是尾帧。

## ③ 图片参考（reference）

```json
{
  "model": "agnes-video-2.5-flash",
  "prompt": "【参考素材说明】<Picture 1> 作为角色参考，锁定面部特征、发型与服装；<Picture 2> 作为花田场景参考。\n【核心创意】5秒，16:9横版。角色（<Picture 1>）在花田（<Picture 2>）中自然奔跑。写实电影质感，跟拍。\n【画面过程描述】\n0–5秒：正向：中景，角色在花田中自然奔跑，保持外观一致，阳光穿过花瓣，镜头侧向跟拍，风声与脚步声。反向：不要换脸；不要多余手指；不要额外添加背景音乐。\n▍连续性约束：角色外貌服装与场景全程一致。\n▍声音：自然环境声。不要人声、对白、歌词和旁白。",
  "mode": "reference",
  "seconds": "5",
  "size": "720P",
  "aspect_ratio": "16:9",
  "images": ["https://example.com/character.png", "https://example.com/field.png"]
}
```

## ④ 音频参考（reference）

```json
{
  "model": "agnes-video-2.5-flash",
  "prompt": "【参考素材说明】<Audio 1> 作为节奏与环境氛围参考，保留其旋律与节奏。\n【核心创意】5秒，16:9横版。电影感夜间驾驶画面，跟随 <Audio 1> 的节奏。写实风格，平稳运镜。\n【画面过程描述】\n0–5秒：正向：中景，夜间车内驾驶视角，窗外霓虹流动，画面节奏跟随 <Audio 1>，引擎低鸣与环境声。反向：不要切镜；不要额外添加背景音乐。\n▍连续性约束：车内光线与色调前后一致。\n▍声音：跟随 <Audio 1>。不要人声、对白、歌词和旁白。",
  "mode": "reference",
  "seconds": "5",
  "size": "720P",
  "aspect_ratio": "16:9",
  "audios": ["https://example.com/reference-audio.mp3"]
}
```
> 指南：音频复刻须附歌词原文（若有人声）；图片+音频可同时（images＋audios），每个素材写清用途。

## 画幅输出像素（Flash 720P）

| aspect_ratio | 输出像素 |
|---|---|
| 21:9 | 1680×720 |
| 16:9 | 1280×704（实测，以当次产物 ffprobe 为准） |
| 4:3 | 960×720 |
| 1:1 | 720×720 |
| 3:4 | 720×960 |
| 9:16 | 720×1280 |

## 创建与查询

```bash
export AGNES_API_KEY="YOUR_API_KEY"
export AGNES_BASE_URL="https://apihub.agnes-ai.com/v1"
# 创建（保存响应 video_id；id/task_id 是任务ID，video_id 用于查询）
curl -sS -X POST "$AGNES_BASE_URL/videos" -H "Authorization: Bearer $AGNES_API_KEY" -H "Content-Type: application/json" -d @request.json
# 查询（推荐 video_id＋model_name，适用全部模式；每 1–2 秒一次至 completed/failed）
curl -sS "https://apihub.agnes-ai.com/agnesapi?video_id=VIDEO_ID&model_name=agnes-video-2.5-flash" -H "Authorization: Bearer $AGNES_API_KEY"
```
判定只看 `status`＋顶层 `url`；`internal_status/internal_progress` 不可信。纯 video_id 查询仅 text 模式可用。

## 接入检查清单

- model=`agnes-video-2.5-flash`；size 固定字符串 `"720P"`。
- reference：images≤5、audios≤3、不传有效 videos。
- seconds 字符串 "4"–"12"；n=1。
- 模式媒体字段互斥（见上表）；否定写进 prompt 正面句（无 negative_prompt）。
- 查询带 model_name（keyframe/reference 必须）；判定只看 status+url。
- 不在前端/日志/公开仓库暴露 API Key。

## 机检

```
python3 scripts/lint_prompt.py prompt.txt --seconds 12 --format agnes --mode reference --json
```