# 六段式填空模板

> 规则来源：`references/official-format.md`。本模板只提供骨架，规则冲突时以 official-format 为准。
> 用法：先定模式 → 复制对应骨架 → 逐项填 → 跑两步检查。
>
> **这六段不是自建格式，是 Agnes 官方「提示词建议」六条的标题化实现，逐条对应**：
> 1 主体与场景 / 2 动作与变化 / 3 镜头语言 / 4 视觉风格 / 5 声音与节奏 / 6 一致性要求。
> 三字段是默认输出容器（实测更优），但六条描述顺序仍强制适用；本模板也用作三字段版的自检清单。

## 第一步：定模式（三选一，不可混用）

| 模式 | 必须提供 | 第 1 段开头必须写 |
|---|---|---|
| `text` | 无 | `This is a pure text-to-video generation: no reference image, no first frame and no style asset is supplied.` |
| `keyframe` | `first_frame` 和/或 `last_frame` | `The supplied image is the first frame and must be held exactly as given.` |
| `reference` | `images` 和/或 `audios` | 素材用途清单（每张图一行，见下） |

## 第二步：填骨架

### A. `text` 模式

```
1. SUBJECT & SCENE
This is a pure text-to-video generation: no reference image, no first frame and no style asset is supplied.
[风格锚点：一句话定媒介与质感]. [主体 A：位置 + 朝向 + 可验证的左右 + 材质状态 + 数量]. [主体 B：同上]. [环境清单：地点、尺寸、天气、光源、可数道具]. [空间基线：机位高度、距离、构图分区]. [开场状态：N 项同时成立的可见指标].

2. ACTION & CHANGE
[总述：N 个连续事件，顺序不可变，节奏权重不均].
Event one, [事件名]. [动作，动词可计数，因果前置]. What must be visible: [判据 1]; [判据 2]; [判据 3].
Event two, [事件名]. [...] What must be visible: [...].
[收尾状态：N 项与开场一一对照，写清"变成了什么"而不是"结束了"].

3. CAMERA LANGUAGE
[Shot 1] [景别 + 高度 + 焦段 + 运动 + 幅度/速度 + 稳定度], [这一镜的触发]. [焦点：谁是锐的].
[Shot 2] At 00:03.500, the camera cuts to [景别 + 角度 + 运动], [触发].
[切点契约：几次切、切在哪、切后哪些锚点不变]. [禁止项：无畸变、无曝光跳变、无黑场].

4. VISUAL STYLE
[光源清单：几个、什么色温、从哪来、光比几档]. [色彩关系：主色 + 唯一暖源 + 不混色]. [材质：每种材料怎么被光咬住]. [成像：颗粒、锐度、暗部、高光]. [物理判据：重力、流体、破坏方向、单调性]. [防崩清单：具体到"什么不许发生"].

5. SOUND & PACING
[角色能听见的：环境底噪 + 动作声 + 非语言人声 + 现场音乐]. [台词：说话人编号 + `<d>[Chinese] 原句</d>`]. [空间化：每个声音从哪来、多远、什么材质]. [静默：几次、多长、被什么打断].
Non-diegetic music: [只有观众能听到的配乐：乐器、速度、音量变化；没有就写 N/A].

6. CONSISTENCY
Subject continuity: [外观锚点到左右、数量、武器手]. Background continuity: [环境元素清单 + 不变项]. Light continuity: [光源方位与色温不变]. Spatial continuity: [左右关系、距离轨迹、切点锚点]. Physical continuity: [破坏单向、道具单例、速度变化全帧同步]. Overall continuity: [事件顺序、无插入镜头、无字幕水印].

[每个切点一句锁定句，四项齐全，用与首镜相同的词]
Same light: [光源与颜色]. [S1 年龄带+发型+服装+识别物]. [S2 同上]. [各自位置与朝向]. Camera on [哪一侧].
```

### B. `keyframe` 模式（只首帧 / 只尾帧 / 首尾帧）

第 1 段按有没有尾帧二选一，其余五段同 A。

```
1. SUBJECT & SCENE
The supplied image is the first frame and must be held exactly as given.
In that frame [S1] stands [位置] facing [朝向], [外观锚点到左右], holding [道具, 数量], with [环境元素] behind and [光源] from [方向].
What the image fixes and the video must not change: [1]; [2]; [3]; [4].
Outside the frame: [画面四条边之外有什么].
```

有尾帧时，把上面第 2–4 行换成：

```
The supplied first frame shows [state A]. The supplied last frame shows [state B].
The transition from A to B is the only allowed change; everything else holds.
What the image fixes and the video must not change: [1]; [2]; [3]; [4].
```

第 2 段第一个动作必须**直接接续首帧姿态**：

```
2. ACTION & CHANGE
From the exact pose in the first frame, [首个动作，与姿态连续].
Event one, [...] What must be visible: [...].
```

### C. `reference` 模式

第 1 段开头先交代素材用途，再写主体与环境：

```
1. SUBJECT & SCENE
<Picture 1> is the character's appearance reference: face, hair and coat only.
<Picture 2> is the location reference: [场景要素].
<Audio 1> is the rhythm reference for [用途]; its melody is not to be copied.
[主体 A]. [环境清单]. [空间基线].
```

规则：**一张图只承担一件事**，多重任务拆成多张；用途写错比不写更糟。

## 第三步：参数单独写，不进正文

```
model=agnes-video-2.5-flash | mode=text | seconds="12" | size="720P" | aspect_ratio="16:9" | n=1

# keyframe：first_frame=<url> | last_frame=<url>     （至少一个）
# reference：images=[<url>...] | audios=[<url>...]    （Flash ≤5 图 / ≤3 音频）
# 可选：seed=<int>
```

## 第四步：官方规则检查（硬性）

- [ ] 六个段标题逐字一致：`1. SUBJECT & SCENE` … `6. CONSISTENCY`，含句点、全大写、`&`，顺序不变
- [ ] 正文里没有任何参数行（`model=` / `seconds=` / `aspect_ratio=` / `first_frame=` 等）
- [ ] 模式与媒体字段匹配：`text` 不带任何媒体；`keyframe` 不带 `images`/`audios`/`videos`；`reference` 不带 `first_frame`/`last_frame`
- [ ] 第 1 段开头有对应模式的声明句
- [ ] 事件用 `Event one` / `Event two` 编号，每个都有 `What must be visible`
- [ ] 字符规模落在 official-format 的区间（10–12s 为 15k–23k）
- [ ] 若用 `9:16`，已确认竖屏躺倒缺陷是否仍在
- [ ] 若用 `keyframe`，帧图宽高比与目标画幅一致
- [ ] 全文无时间戳（除非有证据表明模型支持）
- [ ] 全文无 `like` / `as if` / `similar to`
- [ ] 每个切点都引入了新的主体 / 空间 / 状态 / 时间 / 观点之一，不是单纯换角度
- [ ] 有切镜时：`[Shot 1]` 不带时间码，后续 `At 00:03.500` 严格递增且落在时长内
- [ ] 对白在 `<d>` 里，说话人有 `(S1)` 编号；旁白写了"离屏"与嘴唇闭合
- [ ] 声音分两层：能听见的写进正文，配乐单独一句 `Non-diegetic music:`（没有写 `N/A`）

## 第五步：写法检查（质量）

- [ ] 第 1 段有至少 5 个可数名词（尺寸、数量、颜色、材质、位置）
- [ ] 第 2 段事件数与总述一致，每个事件至少 3 条判据
- [ ] 第 2 段收尾有对照，不是"然后结束"
- [ ] 第 3 段每个机位都有触发
- [ ] 第 4 段没有"电影感""高级感"这类空词
- [ ] 第 5 段每个声音都有来源
- [ ] 第 6 段六类齐全，不是一句"保持一致"
- [ ] 每个切点都有锁定句，且四项齐全（光 / 身份 / 位置朝向 / 机位侧），用词与首镜一致
