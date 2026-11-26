# Agnes Video 2.5 Flash 官方格式与参数

> **本文件是本技能的规则权威（single source of truth）。**
> 其他任何文件（`SKILL.md`、模板、样例、机检脚本）与本文件冲突时，以本文件为准；
> 修改规则只改这里，然后跑 `scripts/selfcheck.py` 让下游同步。

**规则来源分三层，不要混称「官方」**：

- **接口层** = Agnes 官方文档《Agnes Video 2.5》《Agnes Video 2.5 Flash》（`wiki.agnes-ai.com`）。
  参数、画幅、模式互斥、媒体限制、错误码、计费全部以它为准；完整事实收在 `references/api-reference.md`。
- **写法层** = `MiniMax-AI/MiniMax-H3/skills/h3-prompt-writing/` 官方指南（字段名、标签、时间码、对白语法、镜头术语）。
- **默认格式层** = 本机 2026-11-14 A/B 对照实测（为什么默认三字段而不是六段式）。

**H3 官方 ≠ Agnes 官方**：写法层是跨模型借用，A/B 只验证了「三字段这个结构」在 Agnes 上更好，
没有逐条验证每条 H3 规则都在 Agnes 生效。凡未经 Agnes 实测的规则，本文称为「协议写法」而非「Agnes 必须」。
逐条对照见 `methodology.md` 第零节。

本文的「参数表 / 画幅表 / 模式规则」章节以 Agnes 官方文档为准；文末的「上游实测」条目
**不在官方文档里**，单独标注来源与复验状态。

## 输出结构：实测结论

**2026-11-14 对照测试：H3 三字段结构全面优于六段式。**

同一剧本、同样参数、同样信息量（12 秒 / 16:9 / 720P / text 模式 / 3 镜头 / 2 句对白）：

| 版本 | 结构 | 字符数 | 结果 |
|---|---|---|---|
| A | 六段式 | 4259 | 基线 |
| **B** | **H3 三字段** | **2870** | **控制力明显更好，抽卡次数大幅减少，质量整体更高** |

所以本技能**默认输出 H3 三字段结构**。六段式保留为兼容格式与写作前检查清单（见文末）。

### 基础模式（对应 `mode=text` / `keyframe`）

```text
[对齐指令，仅 I2VA / FL2VA / L2VA 有]

integrated_multimodal_description: [Shot 1] ...

[Shot 2] At 00:03.500, ...

overall_soundscape: ...

non_diegetic_music: ...
```

- 三个字段**顺序固定**，字段名**必须原样英文**
- `[Shot 1]` 不写时间戳，代表视频开头
- 后续镜头用 `[Shot N] At 00:03.500`，时间码严格递增且落在时长内
- 每个 `[Shot N]` 内部**严格按「官方提示词建议」六条顺序**写：
  主体与场景 → 动作与变化 → 镜头语言 → 视觉风格 → 声音与节奏 → 一致性要求（见下文专节）

### 参考模式（对应 `mode=reference`）

```text
subject_definitions: ...

summary: ...

retention_analysis: ...

detailed_description: ...

overall_soundscape: ...

non_diegetic_music: ...
```

六个字段顺序不能变。`retention_analysis` 用固定值：`fully_preserved` / `partially_preserved` /
`attribute_transfer` / `weak_reference` / `fully_copy` / `partially_copy` / `reference`。

## 模型与参数

### 公共参数

| 字段 | 类型 | 必填 | 值 | 说明 |
|---|---|---|---|---|
| `model` | string | 是 | `agnes-video-2.5-flash` / `agnes-video-2.5` | Flash 仅 720P；主模型支持 720P / 1080P / 1K / 2K |
| `prompt` | string | 是 | — | 提示词正文 |
| `mode` | string | 是 | `text` / `keyframe` / `reference` | 见下方互斥表 |
| `seconds` | string | 否 | `"4"`–`"12"` | **字符串不是数字**；默认 `"5"` |
| `size` | string | 否 | Flash 仅 `"720P"` | 主模型另有 `1080P` / `1K` / `2K`；`1K` 固定 1024×1024 |
| `aspect_ratio` | string | 否 | `21:9` / `16:9` / `4:3` / `1:1` / `3:4` / `9:16` | 默认 `16:9`；不支持 `auto` |
| `seed` | integer | 否 | 任意整数 | 相同种子提高可复现性（不保证完全一致） |
| `n` | integer | 否 | 固定 `1` | 传其他值返回 400 |

### 模式专用参数

| 字段 | 类型 | 适用 | 说明 |
|---|---|---|---|
| `first_frame` | string | `keyframe` | 首帧图 URL；与 `last_frame` 至少给一个 |
| `last_frame` | string | `keyframe` | 尾帧图 URL；**可单独使用** |
| `images` | string[] | `reference` | ≤5（Flash）/ ≤8（主模型） |
| `audios` | string[] | `reference` | ≤3 |
| `videos` | **object[]** | `reference` | 主模型 ≤1；**Flash 不支持**，传有效内容返回 400 |

`videos[]` 是**对象数组，不是字符串数组**。每个对象：

```json
{"url": "https://.../input.mp4", "start_seconds": 0, "require_audio": false}
```

`start_seconds` 默认 `0`；`require_audio=true` 时片源必须带音轨，否则请求失败。

### 模式与媒体字段互斥（官方表）

| `mode` | 必需媒体 | **不允许**的字段 |
|---|---|---|
| `text` | 无 | `first_frame` `last_frame` `images` `audios` `videos` |
| `keyframe` | `first_frame` 与 `last_frame` 至少一个 | `images` `audios` `videos` |
| `reference` | `images` / `audios` / `videos` 至少一类非空 | `first_frame` `last_frame` |

`keyframe` 尽量把输入图保持为成片真实首/尾帧；`reference` 可能**重新构图或重新安排时序**——
所以空间信息交给素材，时间信息留给文字。

### 参考媒体限制（主模型 2.5）

| 媒体 | 数量 | 单文件 | 单次总计 | 其他 |
|---|---|---|---|---|
| 图片 | ≤8（Flash ≤5） | <15 MB | <50 MB | 宽高各 256–5760 像素 |
| 视频 | ≤1（Flash 不支持） | <50 MB | 总时长 2–12 秒 | 帧率 24–60 FPS |
| 音频 | ≤3 | <15 MB | 总时长 2–12 秒、<64 MB | |

单次请求参考媒体**文件总数 ≤12**。所有媒体 URL 必须公开可访问，且在任务完成前保持有效。

### 明确不支持（传了返回 400）

`width` / `height` / `fps` / `num_frames` / `quality` / `num_inference_steps`；
`video_url` / `video_path` / `video_reference` / `input_reference` / `reference_url`；
`size` 写成像素值；`aspect_ratio=auto`；`n≠1`；模式与媒体字段不匹配。

**关键：时长、分辨率、画幅不能靠文字改变。** 提示词里写"延长到 20 秒"无效，必须改 `seconds`。
端点、查询方式、响应字段、错误码与计费见 `references/api-reference.md`。

## 画幅与输出像素

### Flash（仅 720P，官方表）

| `aspect_ratio` | 输出像素 |
|---|---|
| `21:9` | 1680×720 |
| `16:9` | **1280×704** |
| `4:3` | 960×720 |
| `1:1` | 720×720 |
| `3:4` | 720×960 |
| `9:16` | 720×1280 |

官方注：`16:9` 以实际生成文件为准，2026-09 实测为 `1280×704`。

### 主模型 2.5（官方表）

| `aspect_ratio` | 720P | 1080P | 2K（720P ×2） |
|---|---|---|---|
| `21:9` | 1470×630 | 2206×946 | 2940×1260 |
| `16:9` | 1280×720 | 1920×1080 | 2560×1440 |
| `4:3` | 1112×834 | 1664×1248 | 2224×1668 |
| `1:1` | 960×960 | 1440×1440 | 1920×1920 |
| `3:4` | 834×1112 | 1248×1664 | 1668×2224 |
| `9:16` | 720×1280 | 1080×1920 | 1440×2560 |

`1K` 固定 `1024×1024`。**注意两个模型不同**：主模型 16:9 720P 是 `1280×720`，Flash 是 `1280×704`。
旧文档里「3:4 实测吸附为 834×1112」实际是**主模型 2.5 的 3:4 720P 值**，不是 Flash 异常，已更正。

`aspect_ratio` 只是比例，绝对像素不保真；校验产物只能看比例，不能对像素。

### 上游实测（**不在官方文档里**）

以下三条来自 `lcy362/agnes-video-generator` 的实测文档，官方两页均未提及，
**未经本次复验**，仅作风险提示：

1. **9:16 竖屏画面躺倒 90°**（2026-09）：容器是 720×1280，画面内容顺时针躺倒，文件内无 rotation
   元数据，ffprobe 查不出。后处理可试 `ffmpeg -i in.mp4 -vf transpose=2 out.mp4`。
2. **15 分钟推理硬闸**：`stuck_inference` 后再等也不会产出。
3. **keyframe 输出比例跟随帧图宽高比**，不是 `aspect_ratio`；帧图经托管上传会被吸附到 32 倍数
   并轻微重绘，不是像素级一致。

竖屏项目开工前先复验第 1 条。这三条不进 `api-reference.md`，因为那里只收官方事实。

> **2026-11-15 决策记录**：与官方《Agnes Video 2.5》《Agnes Video 2.5 Flash》两页逐条核对，
> 确认这三条**均未写入官方文档**。按 J管 决定保留，但仅作风险提示，
> **不得当作规则依据或参数事实使用**；若后续实测推翻，以实测结果更新本节。


## 官方提示词建议：六条描述顺序（Agnes 官方，强制）

> 来源：Agnes 官方文档《Agnes Video 2.5》「提示词建议」。
> 原文：「为了获得更稳定的结果，建议按以下顺序描述提示词」。

**这是 Agnes 官方给出的描述顺序要求，本技能按规则执行，不是可选参考。**

### 六条逐条落地

| # | 官方要求 | 本技能的可验收写法 | 落在哪 |
|---|---|---|---|
| 1 | **主体与场景**：明确人物、物体、环境和时间 | 主体写外观锚点（年龄带、服装、识别物、数量、左右、朝向）；场景写地点、尺寸、天气、时间、可数道具；开场状态用同时成立的可见指标 | `[Shot 1]` 开头，后续镜头只写最短可识别集 |
| 2 | **动作与变化**：主体如何移动、场景如何变化 | 写成「起始状态 → 方向和变化 → 接触或反应 → 结束状态」；动词可计数，因果前置，每个事件带可视判据 | 每个 `[Shot N]` |
| 3 | **镜头语言**：推、拉、摇、移、跟拍、固定镜头或景别 | 用术语表 13 类 + `with small amplitude` / `at slow speed`；写成自然句，不堆标签；切点须引入新信息 | 每个 `[Shot N]` |
| 4 | **视觉风格**：光线、色彩、材质、写实程度、氛围 | 光源清单（几个、色温、方位、光比）、主色与唯一暖源、材质怎么被光咬住、成像（颗粒/锐度/暗部/高光）、写实程度 | `[Shot 1]` 建立，切点后复述不变 |
| 5 | **声音与节奏**：环境声、动作声或引用音频素材 | 与画面同步的声音事件进主描述；整段环境声进 `overall_soundscape`；只有观众听得到的配乐进 `non_diegetic_music`；对白用 `<d>` | 三个字段共同承担 |
| 6 | **一致性要求**：主体外观、产品细节或构图保持不变 | 跨镜锚点、道具单例、光位与色温不变、破坏单向、无第三人/无重复脸、无字幕水印；切点后写锁定句 | 主描述末尾 + 每个切点 |

### 与三字段容器的关系（二者正交，必须同时满足）

- **三字段是容器**，决定「信息怎么装」——来自本机 2026-11-14 A/B 实测，控制力优于六段式。
- **六条是描述顺序**，决定「装什么、按什么先后」——来自 Agnes 官方。
- 不要以为默认三字段就可以不按六条写，也不要以为按六条写就得退回六段式。

### 与 H3「风格前置」的调和

H3 官方要求 `[Shot 1]` 第一句就定整体风格与初始构图；Agnes 官方把「视觉风格」列在第 4 位。
本技能的处理是把两者拆开，不视为冲突：

- `[Shot 1]` 第一句写**风格锚点 + 主体与场景**（第 1 条），句式
  `[Shot 1] Live-action, cinematic, a medium-wide shot frames a baker...`
  这是协议要求的开场锁定，同时也完成官方第 1 条的构图部分。
- 第 4 条指的是**完整的视觉风格清单**（光位、色温、光比、材质、成像、氛围），
  按官方顺序在动作与镜头之后写，不与第一句的风格锚点重复。

### `reference` 模式：素材占位符及用途（官方硬规则）

官方原文：「在 `reference` 模式中，应在提示词里明确写出素材占位符及其用途，
例如"以 `<Picture 1>` 为角色参考，并跟随 `<Audio 1>` 的节奏"。
**这比只上传素材但不解释用途更容易获得可控结果。**」

因此：

1. **每个上传的素材都必须在提示词里出现对应占位符**，并说明它锁什么：
   外观 / 构图 / 动作 / 音色 / 节奏 / 时序。
2. **多素材要写清彼此关系**，尤其是节奏跟随关系，例如
   `<Picture 1> is the character appearance reference; the pacing follows <Audio 1>.`
3. **禁止只上传不解释**。上传了却没在正文出现，等于白占素材额度。
4. 六字段结构里，`subject_definitions` 逐条定义，`summary` 不引入新标签，
   `retention_analysis` 逐条给保留度——这三段就是「说明用途」的落点。

### 写完怎么核对

用官方六条当**通读检查清单**，逐条问「这一类写了吗、能不能截图验收」。
六段式兼容格式（`--format six`）的六个标题**正好逐条对应官方六条**，
所以也可以拿它的六行「必须包含」反向核对三字段版有没有漏项。
机检会给出六条要素的覆盖探针（WARN 级，是探针不是判决）。

### `integrated_multimodal_description`

主描述，按播放顺序写每个可见或可听的变化。**每个 `[Shot N]` 内严格按官方六条顺序写**：

1. **主体与场景**：人物/物体（外观锚点、数量、左右、朝向）、环境（地点、尺寸、天气、时间、可数道具）、景别与机位在哪一侧
2. **动作与变化**：起始状态 → 方向和变化 → 接触或反应 → 结束状态，每个事件带可视判据
3. **镜头语言**：运动类型 + 幅度 + 速度（见术语表），或固定镜头；切点说明理由
4. **视觉风格**：光源与色温、光比、色彩关系、材质、成像质量、写实程度
5. **声音与节奏**：与画面同步的声音事件、`<d>` 台词、静默位置（整段环境声与配乐另见两个独立字段）
6. **一致性要求**：本镜内什么不能变；多镜头时补锁定句（光/身份/位置朝向/机位侧）

`[Shot 1]` 第一句可前置风格锚点（见上一节的「调和」），随后仍按 1→6 展开。

**第一个 `[Shot 1]` 要建立全部初始状态**：风格、主体身份、服装、位置、环境、关键道具、光向、整体构图。

官方原版要求在 `[Shot 1]` **开头第一句**就写整体风格与初始构图，句式：
`[Shot 1] Live-action, cinematic, a medium-wide shot frames a baker opening the shutters...`
官方风格词表：`Cinematic` / `Live-action` / `2D-animated` / `3D CG` / `claymation` / `watercolor` / `vintage film`。
写 `cinematic` 不算违规（官方案例自己用），但必须**紧接着给出可检测的细节**：景别、光源、材质、色温。
注意 Ref2VA 相反——全参考模式的风格开场要写在 `[Shot 1]` **之前**（见参考模式节）。

### `overall_soundscape`

一到四句，只概括整段视频的**环境声、动作声、非语言人声**（风、雨、脚步、衣料、碰撞、呼吸、笑声）。

不要在这里重复完整对白、演唱或配乐——那些属于主描述或 `non_diegetic_music`。

只有用户明确要求整段完全静音时才写 `N/A`。

### `non_diegetic_music`

只写**角色听不到、只有观众能听到**的背景音乐。写乐器、速度、节奏、音量变化和结束方式，不要只写"悲伤""高级"。

没有配乐时写 `N/A`。**H3 自带声音生成，不写就会自己补**——不想要配乐时，这一行必须是 `N/A`。

角色能听到的收音机、电视、手机音乐、现场演奏、人物歌唱，都属于画面内声音，写进主描述。

## 多镜头与时间码

- `[Shot 1]` **不写时间戳**，代表视频开头
- 后续镜头写 `[Shot 2] At 00:03.500`，严格递增，且落在视频时长内
- **只有引入新的主体、空间、状态、时间或观点才切镜**；只需要改变距离或轻微角度时，用镜头运动，不要无意义切镜
- 切镜表达：`the camera cuts to` / `the shot cuts to` / `the shot transitions to`
- 交叉溶解、淡入淡出、擦除只在用户明确要求时用

区间式时间码（`0-2s`）**不要写**，协议只认 `At 00:03.500`。

## 镜头运动术语表

| 术语 | 含义 |
|---|---|
| `Zoom In / Zoom Out` | 变焦推拉，机身不动 |
| `Push In / Pull Out` | 机身前后移动 |
| `Pan Left / Pan Right` | 机身不动，镜头水平转 |
| `Truck Left / Truck Right` | 机身水平平移 |
| `Tilt Up / Tilt Down` | 镜头俯仰 |
| `Pedestal Up / Pedestal Down` | 整机升降 |
| `Arc Shot` | 环绕主体 |
| `Tracking Shot` | 跟随移动主体 |
| `Static Shot` | 完全静止 |
| `Shake Slightly / Shake Strongly` | 手持抖动 |
| `POV` | 主观视角 |
| `Roll Clockwise / Roll Counterclockwise` | 绕镜头轴旋转 |

幅度写 `with small amplitude` / `with large amplitude`，速度写 `at slow speed` / `at fast speed`。
**不要把它们堆在句末**，放进自然句里。

## 对白与画面文字

**`<d>` 内只放两样东西：语言标签 + 原话逐字。** 说话人身份、动作、语气（delivery）全部写在 `<d>` 外。
原句不翻译、不扩写、不改标点。官方 `base-en.txt` §4.4 原句：

```text
The young woman with a quiet, breathy voice (S1) says: <d>[English] I get off at the next station.</d>
The two children (S1,S2) shout together, <d>[English] Wait for us!</d>
```

- 说话人用稳定编号 `(S1)` `(S2)`；**多人同说用复合编号 `(S1,S2)`**；不发声的角色不分配编号
- 第一次出现说话人时，写足以建立稳定身份的信息：角色类型、年龄、性别、是否在画面内、音高、音色、语速、口音
- **画外音用官方固定句**，且 `<d>` 后必须紧跟闭口证据：
  `The man (S1) says in an off-screen voiceover: <d>[English] I still remember that road.</d> while his lips remain completely closed.`
  只写中文「离屏、嘴唇闭合」是本机简化，不能替代这句英文
- 台词跨切点用 `<scenetrans>`，在被切的两段连接处都写；台词被视频结尾截断用 `<cutoff>`
- 跨切点必须同时写明声音连续，官方四种措辞任选：
  `continues seamlessly across the cut` / `continues uninterrupted into the next shot` /
  `carries over from the previous shot` / `remains audible across the transition`

画面里的招牌、字幕、包装、界面文字用**英文双引号**写出准确文字（原文保真，中文照写不翻译），
并说明位置与出现时机。官方例：`A red neon sign reading "营业中" glows above the doorway.`

## 三种模式与对齐指令

### `text`（T2VA）

无任何外部素材。没有对齐指令，直接从 `integrated_multimodal_description` 开始。

### `keyframe`（I2VA / FL2VA / L2VA）

三种用法：只给 `first_frame`、只给 `last_frame`、或两个都给。首帧图就是第 1 帧，不是"风格参考"。

**两条上游事实：**

1. **输出比例跟随帧图的宽高比，不是 `aspect_ratio`。** 实测：768×1152 的帧即使传 `9:16`，出片是 720×1080（2:3）。
2. **帧图会被重绘。** 本地图经图片接口转公网 URL 时会被吸附到 32 倍数并轻微重绘，首帧与用户原图不是像素级一致。

**对齐指令必须逐字写在最前面：**

只给首帧（I2VA）：
```text
For the target video, at 0.00 seconds into the target video, <Picture 1> (from [Shot 1]) is fully referenced.
```

首尾帧（FL2VA）：
```text
How the reference pictures align with the target video — Picture 1 (from Shot 1) aligns with the 0.00-second mark of the target video; Picture 2 (from Shot N) aligns with the S.SS-second mark of the target video.
```

只给尾帧（L2VA）：
```text
How the reference pictures align with the target video — <Picture 1> (from [Shot N]) aligns with the S.SS-second mark of the target video.
```

`N` 是最后一个镜头的编号，`S.SS` 是两位小数的视频时长。

**首尾帧的写法：** 不要重复描写两张静态图，要写两张图之间的路径——主体怎么移动、姿势怎么变、构图怎么改、光线怎么过渡、最后一镜怎么准确到达尾帧。

官方 `base-en.txt` §3 给三种模式各一条推荐结构（按序写）：

| 模式 | 结构 |
|---|---|
| I2VA | `first-frame anchor → action onset → continuous development → result or reaction` |
| FL2VA | `first-frame state → observable intermediate changes → progressively narrowing differences → last-frame state` |
| L2VA | `plausible preceding state → explicit action and transition path → gradual convergence in the final shot → last-frame landing` |

官方原文：`FL2VA generally favors a single shot so the model can interpolate continuously from the first frame to the last frame.`
这给本技能的「默认单镜头」补上了官方依据；只有用户明确指定才在 FL2VA 里用多镜头。

**图生视频不要重复描述外貌。** 首帧已经决定了长相、场景和画幅，文字只写"接下来发生什么"。写多了会和图打架。

### `reference`（Ref2VA）

- 图片 ≤5（Flash）/ ≤8（主模型），音频 ≤3；主模型另有视频 ≤1，Flash 不支持
- 四类标签分工（官方 `ref-en.txt` §2）：`<Subject N>` 是**可复用的可见内容单元**（人/物/场景/服装/风格/动作）；
  `<Picture N>` 是**具体帧锚**（首帧、尾帧、构图锚、分镜参考）；
  `<Video N>` 是**整片结构源**（剪辑源、续写起点、运镜/节奏参考）；
  `<Audio N>` 是**音频素材**。四类各自从 1 独立编号，`<Video 1>` 与 `<Audio 2>` 可以来自同一文件
- 若一张图只用于定义人物/场景而**不作为具体帧**，不要单列 `<Picture N>`，在该 `<Subject N>` 定义行内引用即可
- **可能重新构图或重新安排时序**——空间信息交给图片，时间信息留给文字
- 参考素材总时长 2–12s 是素材侧限制；输出时长仍由 `seconds` 决定

**素材必须逐条说明用途：**

```
<Picture 1> is the character's appearance reference: face, hair and coat only.
<Picture 2> is the location reference: the alley's width, the railing on the left, the lamp above.
<Audio 1> is the rhythm reference for the pacing of the three beats; its melody is not to be copied.
```

用途写错比不写更糟：模型会把"外观参考"当"构图参考"用。一张图只承担一件事。

**官方硬规则**：占位符 + 用途必须在提示词正文里同时出现，不能只在请求参数里传素材。
按官方示例，多素材要写清关系：

```text
<Picture 1> is the character appearance reference: face, hair and coat only.
<Audio 1> is the rhythm reference; the pacing of the three beats follows <Audio 1>,
and its melody is not copied.
```

对应官方原句「以 `<Picture 1>` 为角色参考，并跟随 `<Audio 1>` 的节奏」。
只上传素材不写用途，属于本技能的硬伤（见 `pitfalls.md`）。

**全参考模式官方细则（`ref-en.txt`）：**

- `summary` 开头必须有方括号任务类型前缀，六种取值：`keyframe completion` / `reference generation` /
  `video editing` / `video continuation` / `audio reuse` / `audio reference`；多类型用 ` + ` 连接且不重复，
  例 `[reference generation + audio reference]`。`summary` 里**不得引入新标签**
- `retention_analysis` 分两组固定英文值：画面 `fully_preserved` / `partially_preserved` /
  `attribute_transfer` / `weak_reference`；音频 `fully_copy` / `partially_copy` / `reference` / `weak_reference`。
  每个标签一行，**不要在这里写 `(Sx)`**
- `<Audio N>` 绑定到目标说话人时复用全局 `(Sx)`，例 `<Audio 1> is the voice-timbre reference for <Subject 1> (S1).`；
  编号按目标视频里实际发声顺序分配，不在音频定义里另起一套
- `detailed_description` 的**风格开场写在 `[Shot 1]` 之前**一二句，与 T2VA 写在 `[Shot 1]` 之后相反
- 官方篇幅口径（原文，`ref-en.txt` §5.2）：
  > For generation tasks, `detailed_description` is **normally** 350-500 English words.
  > Dialogue-dense content prioritizes fitting the complete spoken timeline rather than
  > mechanically reaching a word count. Video-editing descriptions scale with the complexity
  > of the source video and do not have to follow the generation-task range.
  > **A single shot does not automatically justify a shorter description; distribute detail
  > across multiple shots according to their information load.**

  四条要点：① `normally` = **常态区间，不是硬上限**；② 对白密集以说完为准，不硬凑字数；
  ③ 视频编辑任务不套这个区间；④ **单镜头不等于可以写短，按信息量分配**。
  官方自己的生产案例是 380 / 562 / 726 词（T2VA / Ref2VA / I2VA），说明这是「常见落点」而非「上限」。
  超出时该问的是「信息量是否真的需要」，不是「有没有超数字」。
  这是「词」且只针对该字段，不要和下面按「字符」计的规模基准混用

## 规模基准

| 时长 | 参考字符数 | 镜头数 |
|---|---|---|
| 4–6s | 1.2k–3k | 1–2 |
| 10–12s | **2.5k–5k** | 1–4 |
| 24–30s | 5k–9k | 4–6 |

**依据**：12 秒的对照测试里，2870 字符的三字段版明显优于 4259 字符的六段式版（n=1，但方向明确）。
旧表的数量级是万字级，建立在 4 个未经对照的样本上，已被这次测试推翻。

**镜头数 1 的依据**：2026-11-15 实测，12 秒、5 事件、单个 `[Shot 1]`、无时间码的灾难戏一镜到底通过，
事件链与物理判据完整执行。所以 1 镜是有效选项，不是「少写了切点」；没有换视角必要时不要为了凑镜头数硬切。
注意这只是可行性验证，不是「单镜头优于多镜头」的结论。

**官方旁证（2026-11-15）**：官方 README 的三个生产案例（H3-Context-IR 真实返回）提示词字符数为
**2504 / 4534 / 3554**（对应 10s / 8s / 5s），全部落在本带内或带边。说明官方生产也不是万字级。
注意官方 `ref-en.txt` 的 350–500 词只针对 `detailed_description` 一个字段，不是整份提示词上限；
README 的 I2VA 案例实际是 726 词。

**这张表是诊断信号，不是预算。** 完整纪律见 `compression.md`，三条要点：

- **低于下限** → 查是不是该写的判据没写（约束不足），**不要为凑数加空词**
- **高于上限** → 先查是不是同一件事写了两遍（机检 `REPEAT` 项），**不要从结尾往回砍句子**
- **落在区间内但生成崩** → 问题不在长度，去查动作密度与空间关系（见 `pitfalls.md`）

**压缩只允许删三类：重复、空词、元说明（保留优先级指令）。判据绝不可删。**
判据 = 能在画面上指出"哪一帧、看什么"的描述，例如"肩背放松""头部随身体起落""缝宽小于车宽"。
这类词看起来像修饰，其实是表演与物理的执行指令；删掉后句子仍通顺，画面却少一层。
**要删判据，等于改需求，必须先问用户：加时长，还是减事件。**

**口径提示**：H3 官方给的是 `detailed_description` 350–500 **英文词**（全参考模式），
本表是**字符数**（整份提示词）。两者量纲与对象都不同，不可换算、不可比较。

**参考模式带宽**：`reference` 有六个字段，其中 `subject_definitions` / `summary` /
`retention_analysis` 三个是结构字段，不是散文。本表是按三字段 T2VA 校准的，
直接套到参考模式会把结构开销算成「写多了」。所以参考模式的字符带**上下限各加 1100**：
8 秒为 2733–4766，12 秒为 3600–6100。1100 是三字段的最小可行规模（每个主体一行定义、
一两句 summary、每个主体一行保留度），不是平均值的折中——**为了凑带宽去砍结构字段不是修法**。

## 输出格式

**只返回最终提示词正文**，不要分析、解释、Markdown 围栏、标题。

基础模式就是三个字段，参考模式就是六个字段。参数单独给用户：

```
model=agnes-video-2.5-flash | mode=text | seconds="12" | size="720P" | aspect_ratio="16:9" | n=1 | seed=12345
```

`seed` 只在需要复现同一结果时给。

官方 `skills/h3-prompt-writing/SKILL.md` 三条输出纪律：避免**剧情梗概**（要写逐镜可见细节）、
避免**悬空引用标签**（每个 `<Picture N>` / `<Subject N>` 必须先定义后引用）、
描述总时长必须与请求时长匹配。

**关于 `cinematic` 的官方张力**：官方 `base-en.txt` 的案例逐字使用 `Live-action, cinematic, ...`，
而官方 skill 的 Tips 又建议用具体细节替代 `cinematic` / `beautiful`。
本技能机检把 `cinematic` 列为 WARN **是本机加码，不是官方禁令**；
已对官方示例句式 `Live-action, cinematic, ...` 豁免。写作原则仍是：风格词后面立刻跟可检测细节。

## 六段式（兼容格式与检查清单）

Agnes 官方文档「提示词建议」给的六条顺序，正是下面这六段的标题化实现——
**逐条对应**：主体与场景 / 动作与变化 / 镜头语言 / 视觉风格 / 声音与节奏 / 一致性要求。
所以六段式不是自建格式，而是官方建议的段落化写法。

**但实测不如三字段，所以默认不用它输出。** A/B 测的是「容器」，
不是「六条顺序」——按六条写依然必须遵守，只是装进三字段里。

保留两个用途：

1. **用户明确要求六段式时**，按下面的标题逐字写，顺序不变
2. **写作前的检查清单**——六段各自的"必须包含"是一份很好的自检表，用它逐项确认三字段版没漏东西

```
1. SUBJECT & SCENE
2. ACTION & CHANGE
3. CAMERA LANGUAGE
4. VISUAL STYLE
5. SOUND & PACING
6. CONSISTENCY
```

| 段 | 必须包含 |
|---|---|
| 1. SUBJECT & SCENE | 主体外观锚点、环境清单、空间基线、开场状态 |
| 2. ACTION & CHANGE | 事件序列、每事件的可视判据、因果链 |
| 3. CAMERA LANGUAGE | 机位段、切点、焦点、运镜触发 |
| 4. VISUAL STYLE | 光比、色温、材质、成像质量、防崩清单 |
| 5. SOUND & PACING | 环境/动作/人声、台词、配乐交代、静默位置 |
| 6. CONSISTENCY | 主体/背景/光色/空间/物理/整体六类 |

用 `--format six` 让机检按六段检查；默认按三字段检查。

## Negative prompt

**事实**：`negative_prompt` 存在于旧模型 `agnes-video-v2.0`（帧制），在 `agnes-video-2.5` / `2.5-flash` 的参数表里**不存在**。

所以用 2.5 系列时，否定必须写进正面句：

- ❌ `no flicker` —— 孤立否定，等于没写
- ✅ `grain and rain density hold at one constant level from first frame to last`

**如果你确实在用 `agnes-video-v2.0`（帧制）**，它支持独立 negative 字段，按六类填：
闪烁 / 成像 / 人体 / 道具 / 画面 / 风格。不要放"low quality / blurry / bad anatomy"这类泛词。
