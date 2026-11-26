# VBench 34 维 → 提示词判据

## 基准来源

| 基准 | 版本 | 结构 |
|---|---|---|
| VBench | CVPR 2024 Highlight | 16 维：时序质量 5 + 单帧质量 2 + 文视对齐 9 |
| VBench-2.0 | arXiv:2503.21755 v2（2025-08） | 5 大类 / 18 细粒度 |
| VBench++ | TPAMI 2025 | 扩展 I2V、长视频、可信度，**未新增 T2V 维度** |

合计 34 个可对齐维度。不要只对齐 16 维——VBench-2.0 的 Physics 与 Commonsense 才是当前模型最容易翻车的地方。

## 完整映射表

### VBench 1.0 · 时序质量

| 维度 | 定义 | 提示词里怎么写 | 怎么验收 |
|---|---|---|---|
| Subject Consistency | 主体跨帧一致 | 外观锚点写死到左右（"发贴左颊"）、数量、比例 | 首帧与末帧截屏对比 |
| Background Consistency | 背景跨帧一致 | 环境清单 + "stay the same from first frame to last" | 每个切点比对背景元素 |
| Temporal Flickering | 无逐帧闪烁 | "No temporal flicker anywhere: grain / rain density / neon glow stay at one level" | 逐帧看纹理是否跳 |
| Motion Smoothness | 运动连贯 | 运镜有触发、切点有锚点、"one camera move per setup" | 看切点是否突兀 |
| Dynamic Degree | 动态幅度 | 保证有持续运动源（雨、风、呼吸、衣摆），避免全静止 | 抽帧看是否有变化 |

### VBench 1.0 · 单帧质量

| 维度 | 定义 | 提示词里怎么写 | 怎么验收 |
|---|---|---|---|
| Aesthetic Quality | 美学质量 | 构图层次、色彩关系、光影结构 | 单帧是否像剧照 |
| Imaging Quality | 成像质量 | "no compression blocks, no edge ringing, no tearing, no chroma fringing" | 放大看边缘与暗部 |

### VBench 1.0 · 文视对齐

| 维度 | 定义 | 提示词里怎么写 | 怎么验收 |
|---|---|---|---|
| Object Class | 物体类别正确 | 逐件点名（"一把合拢的米色油纸伞"） | 物体是否是该物体 |
| Multiple Objects | 多物体数量正确 | "only two people are ever on screen" | 数人头、数道具 |
| Human Action | 动作可辨识 | 动词具体到可计数（"四步走至窗边"） | 能否说出这是什么动作 |
| Color | 色彩符合描述 | 3–5 个主色 + 唯一暖源 | 取色比对 |
| Spatial Relationship | 空间关系 | 左右、前后、距离写死 | 画平面图核对 |
| Scene | 场景正确 | 地点 + 时代 + 天气 | 是否像该地点 |
| Appearance Style | 外观风格 | "live-action cinematic drama with a realistic large-format digital texture" | 是否像该媒介 |
| Temporal Style | 时间风格 | 帧率感、运动模糊、慢镜与否 | 是否统一 |
| Overall Consistency | 整体一致 | 六类锚点汇总 | 通看一遍 |

### VBench-2.0 · Human Fidelity

| 维度 | 定义 | 提示词里怎么写 | 怎么验收 |
|---|---|---|---|
| Human Anatomy | 人体结构 | 手指数、四肢数、关节角度、无融合 | 看手、看极限姿态 |
| Human Clothes | 服装 | 材质、湿重感、缝线、衣摆行为 | 看布料是否像布 |
| Human Identity | 身份一致 | 脸、发型、体型、标记（疤/痣）写死 | 切镜后是否同一人 |

### VBench-2.0 · Controllability

| 维度 | 定义 | 提示词里怎么写 | 怎么验收 |
|---|---|---|---|
| Dynamic Spatial Relationship | 动态空间关系 | 两人距离的连续变化（五米→半米→分开） | 画轨迹图 |
| Dynamic Attribute | 动态属性 | 湿发、湿衣、飘带、光的移动 | 属性是否随动作变化 |
| Motion Order Understanding | 动作顺序 | "One / Two / Three / Four" 编号 | 顺序是否可复述 |
| Human Interaction | 人际互动 | 接触点、力度、反作用 | 接触是否真实 |
| Complex Landscape | 复杂景观 | 多层纵深（前景/中景/远景） | 是否有纵深 |
| Complex Plot | 复杂情节 | 事件因果链，一环扣一环 | 能否复述故事 |
| Camera Motion | 运镜 | 每个机位的运动、触发、停止 | 运镜是否有因 |

### VBench-2.0 · Creativity

| 维度 | 定义 | 提示词里怎么写 | 怎么验收 |
|---|---|---|---|
| Composition | 构图 | 每个机位构图不同（宽/中/近/俯/仰） | 连续两镜是否重复 |
| Diversity | 多样性 | "no two consecutive passages repeat the same framing" | 是否有视觉变化 |

### VBench-2.0 · Physics

| 维度 | 定义 | 提示词里怎么写 | 怎么验收 |
|---|---|---|---|
| Mechanics | 力学 | 重力方向、反作用、抛物线、冲击波外扩 | 是否违反直觉 |
| Material | 材质 | 木纹、石裂、布纤维、水膜 | 破坏是否符合材质 |
| Thermotics | 热学 | 火焰上升、蒸汽扩散、热源影响 | 无热源场景可跳过 |
| Multi-View Consistency | 多视角一致 | 切点后同一空间、同一物件 | 切点前后比对 |

### VBench-2.0 · Commonsense

| 维度 | 定义 | 提示词里怎么写 | 怎么验收 |
|---|---|---|---|
| Motion Rationality | 运动合理 | 不悬空、不逆重力、不无故加速 | 逐段看是否合理 |
| Instance Preservation | 实例保持 | 破碎不重生、道具不复制、武器不换手 | 数实例、看连续性 |

## 按类型配权重

**先说清这张表是什么。** 它不是实测结果，是**启发式判断**：按"该类型最常见的翻车点落在哪个维度"排出的篇幅优先级。依据三条——VBench 各维度的官方定义、4 条已验收提示词的实际分布、失败复盘时"改哪个维度最有效"。没有对照组，没有 A/B，样本量 4。

因此：

- **用它分配篇幅，不要用它打分。** 权重高的维度写在前面、写得更细；权重低的一句话带过。
- **有实测就覆盖它。** 同一剧本写两版（按权重 / 平均分配），各生成 3 次盲评，你的数据比这张表可信。
- **空白不等于"不用管"**，等于"一句话带过就够"。
- **★ 多不等于重要。** 动作/打斗有 11 个 ★，是因为它同时压着物理、顺序、多视角三类，删任何一类都崩，不是因为这一类型更"高级"。

篇幅有限，按类型分配。★ 为最高权重，○ 为次要，空白为一句带过。

| 维度 | 对话/情绪 | 动作/打斗 | 灾难/特效 | 氛围/空镜 | 产品/展示 |
|---|---|---|---|---|---|
| Human Anatomy | ★ | ★ | ○ | | |
| Human Clothes | ★ | ○ | | | ○ |
| Human Identity | ★ | ★ | | | |
| Subject Consistency | ○ | ★ | ○ | ○ | ★ |
| Background Consistency | ○ | ○ | ★ | ★ | ○ |
| Temporal Flickering | ○ | ○ | ○ | ★ | ★ |
| Motion Smoothness | ○ | ★ | ○ | ○ | ○ |
| Dynamic Degree | | ★ | ★ | ○ | |
| Aesthetic Quality | ○ | ○ | ○ | ★ | ★ |
| Imaging Quality | ★ | ○ | ○ | ★ | ★ |
| Object Class | ○ | ○ | ○ | | ★ |
| Multiple Objects | ○ | ★ | ○ | | |
| Human Action | ○ | ★ | | | |
| Color | ○ | ★ | ★ | ★ | ★ |
| Spatial Relationship | ★ | ○ | ○ | ○ | ○ |
| Scene | ○ | ○ | ★ | ★ | ○ |
| Appearance Style | ○ | ○ | ○ | ★ | ★ |
| Temporal Style | ○ | ○ | ○ | ○ | ○ |
| Overall Consistency | ○ | ★ | ★ | ○ | ★ |
| Dynamic Spatial Relationship | ★ | ★ | | | |
| Dynamic Attribute | ○ | ○ | ★ | ○ | ○ |
| Motion Order | ★ | ★ | ○ | | |
| Human Interaction | ★ | ★ | | | |
| Complex Landscape | | ○ | ★ | ★ | |
| Complex Plot | ★ | ★ | ○ | | |
| Camera Motion | ○ | ★ | ○ | ★ | ○ |
| Composition | ○ | ○ | ○ | ★ | ★ |
| Diversity | | ○ | ○ | ★ | ○ |
| Mechanics | | ★ | ★ | | |
| Material | | ★ | ★ | ○ | ★ |
| Thermotics | | | ○ | | |
| Multi-View Consistency | ★ | ★ | ○ | ○ | ○ |
| Motion Rationality | ★ | ★ | ★ | | ○ |
| Instance Preservation | ★ | ★ | ★ | ○ | ★ |

## 常见误用

1. **把维度名当判据写进提示词。** "保持 subject consistency" 是废话；要写 "her wet black hair stays stuck to her left cheek in every shot"。
2. **34 项平均用力。** 对话戏花 3000 字写 Mechanics 是浪费。
3. **强凑 Thermotics。** 没有热源就不要写，硬加会引入不必要的蒸汽/火光。
4. **忽略 Dynamic Degree。** 全静止的镜头会被判低动态，至少给雨、风、呼吸、衣摆之一。
5. **以为切点必然扣分。** 有锚点的切点不扣分，无锚点的才扣。每个切点列 5 项对照即可。
6. **把权重表当评分卡。** 它是篇幅分配器。按它写，不按它算分——34 维里没有哪一维能单独决定成败。
7. **靠堆维度名骗机检。** 写 "subject consistency, motion smoothness, aesthetic quality" 会让脚本报覆盖，但成片不会因此变好。脚本数的是写法，不是效果。

## 探针与这张表的关系

`scripts/lint_prompt.py` 里每个维度带 2–5 条正则探针，用来粗查"这句话写了没有"。它有两个已知限制，写在这里免得被当成结论：

1. **探针只认它见过的写法。** 同一个意思换个句式可能不命中。未命中 ≠ 未覆盖，必须回读原文确认。
2. **命中不等于写对。** 写 `no flicker` 也会命中 temporal_flickering，但那是一句废话（孤立否定，等于没写）。

要扩写法，直接改脚本 `VBENCH` 字典里对应维度的正则列表。加一条探针的成本，远低于误判一次的成本。
