# 导演思维：从意图到镜头

## 三层结构

写提示词之前，先按顺序回答三个问题。顺序不能换——先想"怎么拍"一定会拍成空镜。

```
意图（这场戏是什么）
  ↓
见证（谁在看，站在哪，为什么）
  ↓
执行（机位、光、调度、表演）
```

## 第一层：意图

用一句话说清这场戏在讲什么，再用一句话说清观众该感到什么。

| 不合格 | 合格 |
|---|---|
| 一个女孩在雨里 | 她在等一个不会来的人，但她已经知道了 |
| 两个人打架 | 他必须打倒她，但他下不了手 |
| 一个男人在收剑 | 他赢了，但他刚刚杀的是自己人 |

**意图决定镜头该停在哪里。** 如果意图是"她知道了"，镜头就该停在眼睛上，而不是停在剑上。

写进提示词时，意图不直接写（模型不理解"主题"），而是转成**镜头停留的位置 + 表演的落点**。

## 第二层：见证

"见证位置"是导演方法论里最容易被忽略的一层：**观众站在哪，决定了这场戏的道德立场。**

三个问题：
1. 机位高度：观众是俯视、平视还是仰视？
2. 距离：观众是旁观者还是参与者？
3. 是否越界：有没有一个镜头让观众看到了角色不该被看到的东西？

| 意图 | 见证位置 |
|---|---|
| 让观众同情她 | 略低于她的视线，仰视半档 |
| 让观众审视他 | 平视，稍远，不给他特写 |
| 让观众不安 | 越肩，但肩在前景占三分之一 |
| 让观众窒息 | 贴脸，浅景深，背景全糊 |

写进提示词：

```
The camera sits at floor level, the lens fifteen centimetres above the boards and almost parallel to them.
His eyeline sits just above the lens axis, so the audience is on the floor with him rather than looking down at him.
```

## 第三层：执行

### 调度（blocking）

人物在空间里的位置变化，是叙事本身。

写清楚四件事：
1. 起始位置（左/右/前/后）
2. 朝向（面向谁）
3. 距离变化（几步、几米、什么时候变）
4. 结束位置

```
S1 stands screen-left and faces right; S2 stands screen-right and faces left; five metres apart.
By the pull they are almost chest-to-chest; the distance closes once and never reopens.
```

**距离是叙事的标点。** 靠近是逗号，拉开是句号，贴身是感叹号。

### 镜头

四个参数，缺一不可：

| 参数 | 写法 | 例子 |
|---|---|---|
| 景别 | 特写/近景/中景/全景/远景 | medium-wide / close-up / ultra-wide |
| 高度 | 相对地面或视线 | 15cm above the boards / third-floor height |
| 焦段 | 毫米数 + 光圈 | 35mm at f/2 |
| 运动 | 静止/推/拉/摇/移/跟/升降 | dolly in / lateral track / crane descent |

运动必须有**触发**：

```
When the cat goes under the sofa the camera glides to a stop forty centimetres from the skirt.
```

而不是"镜头缓缓推近"——没有触发，模型会随机推。

### 光

光源清单 + 方向 + 色温 + 光比。

```
Natural light only, one source: the late-afternoon sun through the window, about 3400K at the floor.
The shade is filled only by bounce from the floor and the cream rug, two stops down and slightly cooler.
```

三条铁律：
1. 每个光源必须有来源（不能"整体明亮"）
2. 阴影必须保留细节（不能死黑）
3. 高光不能溢出（除非是刻意的冲击帧）

### 表演

情绪不可写，**情绪的可执行替代物**可以写：

| 情绪 | 可执行替代 |
|---|---|
| 轻蔑 | 下唇微收、下巴抬 5 度、眼睑半垂、鼻息一次 |
| 震惊 | 瞳孔放大、呼吸停一拍、下眼睑发红 |
| 强忍 | 咬肌绷起、喉结动一次、手指扣紧 |
| 崩溃 | 肩线塌下、呼吸变浅变快、泪从下眼睑溢出 |
| 决意 | 下颌前送、视线固定、呼吸变慢 |

再加一条**延迟**：情绪反应永远比刺激晚半拍。

```
Her contempt drains into disbelief: the pupils widen a beat after the line ends, not during it.
```

### 剪辑

切点的合法性来自三件事：
1. 有动机（因为发生了什么）
2. 有锚点（切后还是同一空间）
3. 有节奏（切点落在动作的呼吸处，不落在动作中间）

```
No cut lands in the middle of a line of dialogue; each setup holds at least as long as the line or the action it contains.
```

## 一个完整例子

**意图**：她终于明白他不是来杀她的。

**见证**：观众站在他身后半步，越肩看她——因为我们先要知道他的表情，才能理解她的表情。

**执行**：

```
3. CAMERA LANGUAGE
A medium shot over S2's right shoulder, his shoulder filling the left third of frame and going soft, S1 sharp at centre.
The camera holds absolutely still for the whole line; the only movement is his shoulder dropping as he exhales.
Focus: S1's near eye is the only sharp point; his shoulder and the street behind are both soft.
```

**为什么这样写**：越肩给了"他在看她"的信息；他的肩在前景虚化，把注意力压到她脸上；镜头不动，是因为这一刻任何运动都会削弱"她明白了"的重量。

## 常见导演错误

| 错误 | 后果 | 修正 |
|---|---|---|
| 每个镜头都是中景 | 没有节奏 | 按"宽→中→近→特"排布 |
| 机位高度不变 | 平 | 至少一次高度变化（俯/仰/贴地） |
| 运动无触发 | 随机推拉 | 每个运动写"因为 X，所以镜头 Y" |
| 光没有来源 | 平光 | 列光源清单 |
| 情绪直接写 | 面瘫或过火 | 换成可执行的肌肉动作 |
| 切点落在动作中 | 穿模 | 切在动作完成后的半拍 |
