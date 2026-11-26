# 硬伤清单（真实案例）

机检查不出的问题只有一类：**自相矛盾**。以下十类按出现频率排序，全部来自实际项目。

## 一、道具凭空出现

**症状**：后文用到的东西，前文从未出现。

**真实案例**：写"他被气浪推回石栏，踩栏跃上屋顶"，但第 1 段的场景清单里没有石栏。模型只能在半途生成一个栏杆，或者让他踩空。

**修法**：所有后文会用到的道具，在第 1 段提前放置，并给一个识别特征。

```
Behind the swordsman, three paces back, a low stone railing with an old chipped corner.
```

识别特征（旧缺口、榫接、裂纹）在后文复用时，就是"同一个"的证明。

## 二、持械手同时做别的事

**症状**：角色右手持剑，却写"他挥出右拳"。

**真实案例**：打斗段落写 "throws a straight punch"，未指定哪只手；模型会让剑消失，或把剑换到左手。

**修法**：明确非持械手，并加一句"武器不换手"。

```
He throws a straight punch with his left hand, the sword still in his right, held back and low.
```

## 三、状态前后不一致

**症状**：中段状态变了，首尾还按旧状态写。

**真实案例**：中段"两人拉到几乎胸贴胸"，首尾却写"距离始终不变，仍隔一臂"。

**修法**：把状态变化写成单向函数。

```
The distance closes once, at the pull, and never reopens.
```

## 四、同一件事两种定性

**症状**：一句话说它是什么，另一句话说它不是。

**真实案例**：第 1 段写"伞横在两人之间，是屏障不是武器"，第 2 段却用伞格挡、用伞扫腿。

**修法**：删掉定性，只写状态。

```
the umbrella already hangs between them, held across her body.
```

## 五、数量对不上

**症状**：声明了一个数，正文是另一个数。

**真实案例**：写"六个机位，每拍一个"，但只有五个节拍；写"五次接触"，正文列了七次。

**修法**：数字写进正文前，先数一遍；或者干脆不写数字，用"a fixed sequence"。

## 六、因果倒置

**症状**：结果比原因先出现。

**真实案例**：写"水花溅起，然后他蹬地"，实际应该是脚先落、水后起。

**修法**：给每个动作加时间锚点。

```
the standing water bursts outward under his foot first, then his body leaves the ground.
```

## 七、动作密度过高

**症状**：一个 4 秒的段落写了 16 个动作。

**真实案例**：4 秒内写"踢地、水花、升空、旋身、聚气、劈下、她后仰、格挡、火花、压低、错身、落地、粉焰、残影、接近、扇掠、侧身、擦袍"。

**修法**：按每秒 1 个节点砍。16 个动作压到 9 个，删掉"旋身""压低""错身"这类过程动作。

## 八、定格滥用

**症状**：写"每次接触都定格"，或者"轻击给 1 帧冲击帧"与"每次接触都定格"并存。

**后果**：Motion Smoothness 与 Temporal Flickering 双降，动作碎成幻灯片。

**修法**：分层。

```
A light contact gets one black-and-white impact frame of exactly one frame, with no freeze.
A heavy collision gets a radial impact frame held for two frames.
```

## 九、物理不可能

**症状**：违反常识，但文字上很顺。

**真实案例**：
- 12 秒内阳光光斑移动"一指宽"（太阳位移肉眼不可见）
- 环形冲击波"从一条对角线扩散"（环是点源）
- 碎瓦"向外炸开"却不下落（重力）
- 收剑入鞘后，又出现巨型剑幕（等于二次出剑）

**修法**：每条物理现象问一句"现实里它怎么动"，然后照写。

```
the ring expands outward from the point of contact and never contracts.
each piece thrown up and out first, then falling back down.
```

## 十、台词归属错误

**症状**：四句台词，没有一句写明谁说的。

**修法**：每句前加说话者，并在第 5 段复述一遍归属。

```
"把东西交出来!" from S2, hard and loud;
"就凭你?" from S1, quiet and level.
```

## 检查流程

1. **画状态表**：把每个角色的位置、朝向、武器、伤势列成表，逐段填，填不出的就是矛盾
2. **数三样**：事件数、动作数、台词数，与声明对比
3. **逐句问"现实里怎么动"**：物理段落一句一句过
4. **找"不是/从不/永远"**：所有绝对化表述，检查后文是否违背
