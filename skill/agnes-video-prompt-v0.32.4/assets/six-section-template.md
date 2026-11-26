# 六段式填空模板（可选自检清单，非默认）

> ⚠️ **默认输出请用指南三段公式**（`agnes-three-part-template.md` ＋ 最高指示 `references/template-guide.md`）。
> 六段式只是 wiki「六项建议顺序」的标题化，是**可选**的画面过程内部自检清单，不是默认容器（用户明示指南为最高指示）。
> 工作台机检 `--format six` 兼容此格式；指南三段格式在工作台同样自动放行。
> 用法（仅当选用六段自检时）：定模式 → 复制骨架 → 逐项填 → 参数另写一行 → 跑 lint → 人工盲评关键帧。

## 第一步：定模式（三选一，不可混用）

| 模式 | 必须提供 | 第 1 段开头 |
|---|---|---|
| text | 无 | 声明纯文生视频，无参考图/首帧/风格素材 |
| keyframe | first_frame 和/或 last_frame | 声明首帧须原样保持（或首尾帧 A→B） |
| reference | images 和/或 audios | 素材用途清单（每个 `<Picture N>` 一行） |

## 第二步：填骨架

```
1. SUBJECT & SCENE
[模式声明句]. [风格锚点：一句话定媒介与质感]. [主体A：位置＋朝向＋可验证左右＋材质状态＋数量]. [主体B：同上]. [环境：地点/天气/光源/可数道具]. [空间基线：机位高度/距离/构图分区]. [开场状态：N项同时成立的可见指标].

2. ACTION & CHANGE
[总述：N个连续事件，顺序不可变，节奏权重不均].
Event one, [事件名]. [动作，动词可计数，因果前置]. What must be visible: [判据1]; [判据2]; [判据3].
Event two, [事件名]. [...] What must be visible: [...].
[情绪转折处必写情绪词（B2）：如「由平静转为震惊」].
[收尾状态：与开场一一对照，写清「变成了什么」].

3. CAMERA LANGUAGE
[景别＋高度＋焦段＋运动＋幅度/速度＋稳定度], [触发]. [焦点：谁是锐的（B3 给脸不给道具）].
[用户禁运镜时写：固定机位，无推拉摇移].
[切镜写明目标景别＋主体指代；一镜到底则不写切镜].

4. VISUAL STYLE
[光源：几个/色温/方向/光比]. [色彩：主色＋唯一暖源＋不混色]. [材质：每种材料怎么被光咬住]. [成像：颗粒/锐度/暗部/高光]. [物理判据：重力/流体/破坏方向]. [防崩清单：具体到什么不许发生].

5. SOUND & PACING
[角色能听见的：环境底噪＋动作声＋非语言人声]. [台词：说话人＋引号原文＋时长对齐；跨shot写「接着上个shot继续说」]. [空间化：声音从哪来/多远].
Non-diegetic music: [只有观众听到的配乐：乐器/速度/音量；没有写 N/A].

6. CONSISTENCY
Subject continuity: [外观锚点到左右/数量/武器手]. Background continuity: [环境不变项]. Light continuity: [光源方位色温不变]. Spatial continuity: [左右关系/距离/切点锚点]. Physical continuity: [破坏单向/道具单例]. Overall continuity: [事件顺序/无插入镜头].
[禁止清单≤10条：禁换脸/禁五官漂移/禁肢体穿模/禁分身/禁字幕/禁Logo/禁水印/禁运镜/禁变焦/禁切镜].
```

## 第三步：参数单独写，不进正文

```
model=agnes-video-2.5-flash | mode=text | seconds="12" | size="720P" | aspect_ratio="16:9" | n=1
# keyframe：first_frame=<url> | last_frame=<url>
# reference：images=[<url>...]（Flash≤5）| audios=[<url>...]（≤3）
```

## 第四步：机检

```
python3 scripts/lint_prompt.py prompt.txt --seconds 12 --format six --mode text --json
```

8 硬闸：六段齐全有序 / 无参数行 / 模式互斥 / reference 占位符用途 / 台词引号原文 / 一镜到底不混分镜 / 慢动作≤3.5s / Flash 仅720P。
软警告：情绪词 / 词密度（不删判据）/ 反向段 / 空词 / 时长画幅 / 官方六项探针。

## 第五步：人工盲评

看关键帧判情绪方向与一致性（face_diff 不可判情绪）。机检过 ≠ 成片好。