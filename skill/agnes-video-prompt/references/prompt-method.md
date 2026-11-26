# 面向内置语言模型的提示词写法

## 前提

现在的视频模型（Sora、Veo、可灵、Seedance、Agnes）内部都有一层语言模型负责理解与改写提示词。它读得懂完整句子、从句、条件关系，也能识别结构。

这意味着两件事：
1. **关键词堆砌不再有效。** "4k, cinematic, masterpiece, best quality" 这类词对 LLM 层几乎是噪声。
2. **结构比辞藻有用。** 同样的信息，分段、分条、给因果，执行率明显更高。

## 七条共识

以下七条来自 OpenAI Sora 2 官方提示词指南、Google Veo 提示词指南、可灵官方公式、Seedance 结构化框架的共同部分。

### 1. 风格前置

Sora 官方明确建议"在提示起始就确立风格"，让模型保持一致的视觉表达。

- ❌ 先写场景，最后补一句"电影感"
- ✅ 第一句就定："Live-action cinematic drama with a realistic large-format digital texture"

### 2. 分层表述，不要一段到底

Sora 官方模板的分层：**散文场景 → 摄影（机位 + 氛围）→ 动作（按节奏单元）→ 台词**。

Agnes 的六段式本质是同一件事，只是切得更细。

### 3. 只写可见的动词和名词

Sora 官方原话："指向可见结果的动词和名词，总能带来更清晰、更稳定的输出效果。"

| 抽象 | 可见 |
|---|---|
| 她很难过 | 下眼睑发红，泪从下眼睑溢出 |
| 他快速移动 | 四步走至窗边，第三步开始加速 |
| 光线明亮 | 柔和窗光 + 暖调台灯补光，走廊冷调轮廓光 |
| 气氛紧张 | 两人相距半米，谁都不先眨眼 |

### 4. 一镜一机位、一动作、一光影配方

Sora 官方："每个镜头应包含一个明确的摄像机运动和一个清晰的主体动作。"

多镜头可以写在一条提示词里，但**每个镜头单元必须独立**：一个机位、一个动作、一种光。混着写，模型会把三个机位的特征糊成一个。

### 5. 禁用类比与隐喻

Veo 指南明确要求避免 "like / as if / similar to" 这类表达。模型会去画那个喻体，而不是你要的本体。

- ❌ "像水墨一样散开"
- ✅ "蓝黑色液体以干笔刷的边缘向外扩散，边缘有纤维状拉丝"

### 6. 否定要成对，不要单摆

模型对 "no X" 的处理很弱，对 "A 而不是 B" 的处理强得多。

- ❌ "不要塑料感皮肤"
- ✅ "皮肤有毛孔与细纹，不是塑料感的平滑表面"

一个否定词单独出现，等于没写；配上正面描述才生效。

### 7. 长度是权衡，不是越多越好

Sora 官方两条几乎对仗的话：
- "Shorter prompts give the model more creative freedom."
- "Longer, more detailed prompts restrict the model's creativity. It will try to follow your guidance, but might not always do so reliably."

实操结论：**12 秒落在 15k–23k 字符区间比较稳**。这是经验值（4 个样本、同一模型同一作者），不是实测最优解。低于 10k 约束不足，高于 30k 重点被稀释。区间表见 `official-format.md`。

## 句式模板

### 主体锚点

```
S1, a young woman, stands screen-left and faces right. Her wet black hair is stuck to her left cheek in separate strands, not to the right; she wears a rain-soaked deep-red qipao whose silk has gone dark and heavy with water.
```

要点：位置 + 朝向 + 可验证的左右 + 材质状态。

### 事件 + 判据

```
Beat one, the punch. S2 steps forward and throws one straight punch toward S1's face, his hips driving the arm. [...] What must be visible: the fist travels before the dodge begins; her torso turns while her feet stay planted; the shaft meets the forearm, not the fist.
```

要点：事件名 + 动作 + "What must be visible" 三条以上。

### 机位 + 触发

```
A medium-wide handheld tracking shot that keeps both figures, the neon sign and the wet street in frame, with restrained micro-shake.
```

要点：景别 + 运动 + 画面里必须有什么 + 稳定度。

### 切点锚点

```
Across that cut the anchors carry over one for one: the same hall with the same column count, the same cliff on the same side, the same rain angle and density, the same two fighters with the same left-right relationship.
```

要点：至少 4 项对照，覆盖主体/背景/光/方向。

### 物理判据

```
The ring expands outward from the point of contact and never contracts.
```

要点：方向 + 单调性（只增不减/只降不升）。

## 六段的语言策略

| 段 | 语言策略 |
|---|---|
| 1 | 名词密度最高：材质、颜色、尺寸、位置。少用动词 |
| 2 | 动词密度最高：每个动词可计数。每条事件后跟判据 |
| 3 | 参数化：焦段、高度、距离、速度。用数字，不用"缓慢" |
| 4 | 形容词必须带物理依据："冷蓝灰"要说明光源色温 |
| 5 | 空间化：每个声音写清"从哪来、多远、什么材质" |
| 6 | 清单化：A 永远是 A，B 永远是 B，用 "always / never" |

## 反面例子

```
一个女孩在雨夜街道上很伤心地走着，电影感，4k，超写实，大师作品
```

问题：无主体锚点、无动作、无空间、无判据、堆砌无效词。

## 正面例子

```
S1 walks four steps along the wet stone and stops at the drain line. Her shoulders drop on the fourth step, not before. Rain runs from her hairline to her jaw in one continuous line; the tear that follows starts at the lower lid and takes a slower, brighter path.
```

差异：可计数动作、因果前置、雨与泪分离、无一个空词。
