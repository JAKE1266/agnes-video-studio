# 三字段填空模板

> 规则来源：`references/official-format.md`（规则权威）。写法层的官方一手源是
> `MiniMax-AI/MiniMax-H3` 仓库 `skills/h3-prompt-writing/` 下的 `base-en.txt` 与 `ref-en.txt`；
> 逐条对照见 `references/methodology.md` 第零节。默认三字段是本机 A/B 实测结论。

## 第一步：定模式

| 你有什么 | `mode` | 结构 | 首行 |
|---|---|---|---|
| 只有文字 | `text` | 三字段 | 直接 `integrated_multimodal_description:` |
| 首帧图 | `keyframe` | 三字段 | 对齐指令 I2VA |
| 首帧 + 尾帧 | `keyframe` | 三字段 | 对齐指令 FL2VA |
| 只有尾帧 | `keyframe` | 三字段 | 对齐指令 L2VA |
| 图片 / 音频参考 | `reference` | 六字段 | `subject_definitions:` |

## 第二步：填骨架

### 基础模式（text / keyframe）

> 骨架按 **Agnes 官方六条顺序** 排列（1→6），不是可随意调换的建议。

```text
[对齐指令，仅 keyframe 有]

integrated_multimodal_description:
[Shot 1] [风格锚点，如 Live-action, cinematic]
[1 主体与场景] [人物/物体：身份、年龄带、服装、外观锚点、数量、左右、朝向]. [环境：地点、尺寸、天气、时间、可数道具]. [景别 + 机位高度 + 机位在哪一侧].
[2 动作与变化] [起始状态 → 方向和变化 → 接触或反应 → 结束状态]. [每个事件的可视判据].
[3 镜头语言] [运动类型 + 幅度 + 速度，或 Static Shot]. [切点理由，若有].
[4 视觉风格] [光源与色温、光比、色彩关系、材质、成像质量、写实程度].
[5 声音与节奏] [与画面同步的声音事件]. [台词：身份与语气写在 <d> 外，例 The quiet, breathy young woman (S1) says: <d>[Chinese] 原句</d>].
[6 一致性要求] [本镜内什么不能变]. [多镜头时补锁定句：光 / 身份 / 位置朝向 / 机位侧].
[Shot 2] At 00:03.500, the camera cuts to [新信息]. [同样按 1→6 展开，可压缩但六类不可缺].

overall_soundscape: [第 5 条的整段部分：一到四句环境声 + 动作声 + 非语言人声].

non_diegetic_music: [第 5 条的配乐部分：乐器、速度、音量变化；没有就写 N/A].
```

### 参考模式（reference）

```text
subject_definitions: <Picture 1> is the character appearance reference: [脸型、发型、服装]. <Picture 2> is [具体帧锚：首帧 / 尾帧 / 构图锚]. <Audio 1> is the rhythm reference; the pacing of the three beats follows <Audio 1>, and its melody is not copied.
summary: [任务类型前缀，如 reference generation + audio reference] + [一句话概括整段视频，不引入新标签].
retention_analysis: <Subject 1> (appears in [Shot 1], [Shot 2]): fully_preserved - [保留哪些]. <Audio 1>: reference - [音色如何被参考而非复制].
detailed_description: [风格开场一二句，写在 [Shot 1] 之前] [Shot 1] ... [写清每张参考图在哪个时间点、哪个镜头起作用]
[Shot 2] At 00:03.500, ...

overall_soundscape: ...

non_diegetic_music: ...
```

## 第三步：对齐指令（keyframe 专用，逐字抄）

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

`N` 是最后一个镜头编号，`S.SS` 是两位小数的视频时长。

## 第四步：参数单独写

```
model=agnes-video-2.5-flash | mode=text | seconds="12" | size="720P" | aspect_ratio="16:9" | n=1
# keyframe：first_frame=<url> | last_frame=<url>
# reference：images=[<url>...] | audios=[<url>...]
# 可选：seed=<int>
```

## 第五步：硬规则检查

- [ ] 三个字段名原样英文，顺序为 `integrated_multimodal_description` → `overall_soundscape` → `non_diegetic_music`
- [ ] 参考模式六字段顺序：`subject_definitions` → `summary` → `retention_analysis` → `detailed_description` → `overall_soundscape` → `non_diegetic_music`
- [ ] `[Shot 1]` 不带时间码；后续 `At 00:03.500` 严格递增且落在时长内
- [ ] 每个切点都引入了新的主体 / 空间 / 状态 / 时间 / 观点之一
- [ ] 对白在 `<d>` 里：`<d>` 内只有语言标签 + 原话逐字；身份、动作、语气写在 `<d>` 外
- [ ] 说话人有 `(S1)` 编号；多人同说用 `(S1,S2)`；不发声的角色不分配编号
- [ ] 画外音用官方固定句 `says in an off-screen voiceover`，`<d>` 后紧跟 `while his lips remain completely closed`
- [ ] 台词跨切点用 `<scenetrans>` + 四种连续性措辞之一；被结尾截断用 `<cutoff>`
- [ ] 参考模式：`summary` 有任务类型前缀；`retention_analysis` 无 `(Sx)`；风格开场在 `[Shot 1]` 之前
- [ ] **官方六条顺序**：每个 `[Shot N]` 都按 主体与场景 → 动作与变化 → 镜头语言 → 视觉风格 → 声音与节奏 → 一致性要求 展开
- [ ] `reference` 模式：每个素材都在正文写了占位符 + 用途，多素材写清节奏/关系
- [ ] `non_diegetic_music` 有值或明确写 `N/A`；`overall_soundscape: N/A` 仅用于用户要求全程静音
- [ ] 正文里没有参数行（`model=` / `seconds=` 等）
- [ ] 全文无 `like` / `as if` / `similar to`；无"电影感""高级感"这类空词
      （例外：官方示例句式 `Live-action, cinematic, ...` 合法，但后面必须紧跟可检测细节）
- [ ] 字符数落在 2.5k–5k（12 秒）

## 第六步：写法检查

- [ ] `[Shot 1]` 建立了全部初始状态（风格、身份、服装、位置、环境、光向、构图）
- [ ] 动作写成过程，不是结论
- [ ] 每个反应是"平实情绪 + 一个物理锚点"，不是成语，也不是纯肌肉列表
- [ ] 其他人有闲事，不是集体定格
- [ ] 道具动作写的是手，不是"翻转""倒"这种结果词
- [ ] 切点后有锁定句：光源与颜色 / 位置朝向 / 机位侧 / 最短身份锚点
- [ ] 结尾画面在镜头能看见的范围内
