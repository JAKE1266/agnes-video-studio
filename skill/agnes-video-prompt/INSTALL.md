# agnes-video-prompt · 安装与使用

Agnes Video 2.5 / 2.5 Flash 专用提示词技能。v0.10.1。

**它只写、改、诊断提示词，不调用生成接口。** 要真出片请另配 `agnes-video-gen`。

---

## 一、安装（一条命令）

解压后，在包根目录执行：

```bash
./install.sh
```

脚本做四件事：找到本机所有 WorkBuddy 技能目录 → 逐个安装 → 已存在则先备份 → 打印结果。
加 `--dry-run` 只看不改。

**装完必须新开一个对话。** 技能列表在会话启动时建立，旧对话里不会出现新技能。

### 手动安装（不想跑脚本时）

WorkBuddy 的数据目录可能有两个，各有一套 `skills/`：

| 数据目录 | 技能目录 |
|---|---|
| `~/.workbuddy-ai/` | `~/.workbuddy-ai/skills/` |
| `~/.workbuddy/` | `~/.workbuddy/skills/` |

把 `agnes-video-prompt/` 整个文件夹复制进去，**存在的都装一份**：

```bash
cp -R agnes-video-prompt ~/.workbuddy-ai/skills/
cp -R agnes-video-prompt ~/.workbuddy/skills/     # 目录不存在就跳过
```

不需要 lock 文件、不需要注册，放进去就会被扫描到。

> **为什么不写「国际版装这里、国内版装那里」**：这两个目录的版本归属在不同机器上实测出来是**相反**的。
> 本包不押这个映射——两个都装，零成本，且不可能装错。

### Windows

`install.sh` 是 POSIX 脚本，Windows 上直接手动复制文件夹到
`%USERPROFILE%\.workbuddy-ai\skills\`（或 `%USERPROFILE%\.workbuddy\skills\`）。
脚本本身跨平台，Windows 上把 `python3` 换成 `python` 即可。

---

## 二、验证装好了没

```bash
python3 ~/.workbuddy-ai/skills/agnes-video-prompt/scripts/selfcheck.py
```

期望输出最后一行 `RESULT    PASS`、退出码 0。若报引用缺失类错误，说明文件没拷全。

再新开一个对话，输入 `@skill:agnes-video-prompt`，能补全就是装上了。

---

## 三、调用

| 方式 | 写法 |
|---|---|
| 自动触发 | "帮我写一个 Agnes 视频提示词，12 秒，对齐 VBench" |
| 显式点名 | `@skill:agnes-video-prompt 写一个雨夜追逐的 12s 提示词` |
| 斜杠命令 | `/agnes-video-prompt`（需技能面板已索引） |

---

## 四、机检

```bash
python3 <skill-dir>/scripts/lint_prompt.py <prompt.txt> --seconds 12 --type action
```

- `--type` 可选 `dialogue` / `action` / `disaster` / `atmosphere` / `product`，混合用逗号：`--type action,dialogue`
- `--format` 可选 `h3`（默认，三字段）/ `six`（六段式）/ `auto`
- `--mode` 可选 `text` / `keyframe` / `reference`，检查模式声明
- `--explain` 打印每个维度命中了几条探针
- `--json` 输出机器可读报告
- 退出码：0 通过，1 有警告，2 硬性失败

**机检是探针，不是判决。** 未命中只说明"没有它认识的写法"，必须回读原文确认。

---

## 五、自检（改技能自身之后跑）

```bash
python3 <skill-dir>/scripts/selfcheck.py
```

校验**十五项**：frontmatter 合规且 `name` 与目录名一致、引用闭合（无死链、无孤儿文件）、
跨文件规模数字一致、`--type` 权重是权重表 ★ 的子集、维度数恰为 34、正文计数与实际条目一致、
**六段标题与 official-format 逐字一致**、**模板覆盖三种模式且三字段为默认**、
**SKILL.md 声明了规则权威**、样例覆盖三种模式、脚本与目录存在、
H3 官方来源未回退、Agnes 官方接口事实未回退、官方六条顺序在场且旧顺序不回流。

改完文档跑一次，能挡掉最容易出现的那类错：两处说法不一致。

---

## 六、文件结构

```
agnes-video-prompt/
├── SKILL.md                      入口：四条铁律 + 六步工作流 + 边界 + 失败对策
├── INSTALL.md                    本文件
├── references/
│   ├── official-format.md        ★规则权威：三字段结构、官方六条顺序、参数、模式、画幅、规模基准
│   ├── api-reference.md          Agnes 官方接口事实：端点、轮询、媒体限制、错误码、计费
│   ├── compression.md            压缩纪律：什么能删、判据为什么不能删
│   ├── vbench-map.md             34 维 → 可执行判据，按类型配权重（启发式）
│   ├── prompt-method.md          面向内置 LLM 的七条共识
│   ├── director-method.md        意图 → 见证 → 执行
│   ├── narrative.md              状态对照 / 因果链 / 结果状态
│   ├── pitfalls.md               十类硬伤 + 真实案例
│   ├── recovery.md               失败恢复：症状分层、单变量重试、三档降级
│   ├── prior-art.md              GitHub 同行实践调研：项目清单、分歧、可借鉴点
│   ├── methodology.md            H3 官方一手源逐条对照、Seedance 八条、镜头表、重拍协议
│   └── examples.md               六个样例骨架
├── assets/
│   ├── three-field-template.md   三字段模板（默认）
│   └── six-section-template.md   六段式模板（兼容格式）
└── scripts/
    ├── lint_prompt.py            机检
    └── selfcheck.py              技能自检
```

样例在 `references/examples.md` 的六个骨架里，没有单独的 `samples/` 目录
（旧版本文档提过，实际从未发布，这里更正）。

---

## 七、兼容性与安全

- **零第三方依赖**：只用 `argparse` / `json` / `re` / `sys` / `importlib` / `pathlib`，Python 3.8+ 可跑。
- **不联网**：两个脚本里没有 `urllib` / `requests` / `socket` / `http` 任何一项。
- **不起子进程、不删文件**：没有 `subprocess` / `os.system` / `shutil.rmtree` / `os.remove`。
- **只读文本、只打印报告**：`lint_prompt.py` 读你给的提示词文件；`selfcheck.py` 读技能自身文件。
- `install.sh` 只做复制，覆盖前先备份到 `agnes-video-prompt.bak-<时间戳>`。

自己复核一遍（在技能目录里跑）：

```bash
grep -rnE "subprocess|os\.system|urllib|requests|socket|shutil\.rmtree|os\.remove|unlink" scripts/ || echo "无命中"
```

---

## 八、这个包不含什么

- 不含生成好的视频、不含 API Key、不含任何账号信息。
- 不含 `MiniMax-AI/MiniMax-H3` 官方仓库原文，只在 `references/methodology.md` 里引用并给出逐条对照表。
  引用是**说明来源**，不是运行依赖——技能不读那个仓库也能跑。
- 不含 Agnes 官方文档原文，事实已提炼进 `references/api-reference.md`，并标注了哪些是官方、哪些是本机实测。

---

## 九、版本

| 版本 | 日期 | 变更 |
|---|---|---|
| 0.10.1 | 2026-11-17 | **打包发布修正**：SKILL.md「三条铁律」标题与实际四条不符 → 改为四条；INSTALL.md 重写安装章节（改为按目录探测安装，不再断言国际版/国内版的目录归属——两处实测互相矛盾）；删掉从未存在的 `samples/` 目录声明；自检项数 9 → 15；补零依赖/不联网/不起子进程的安全声明；新增 `install.sh` 一键安装（带备份与 `--dry-run`） |
| 0.1.0 | 2026-11-14 | 雏形：六段工作流、34 维映射、机检脚本、4 个样例骨架 |
| 0.2.0 | 2026-11-14 | 探针改多组正则（同义写法不再漏检）；事件计数去行首依赖；补 keyframe 模板、negative 策略、失败恢复流程；权重表与规模带标注为经验值；新增自检脚本与相邻技能边界 |
| 0.3.0 | 2026-11-14 | 参数表补 `seed`、`first_frame`/`last_frame`、六种画幅与像素表、`seconds` 默认值；negative 改为确定表述（v2.0 有 / 2.5 无）；补 9:16 竖屏躺倒缺陷与「失败是 HTTP 200」；新增 `prior-art.md` 同行实践调研 |
| 0.4.0 | 2026-11-14 | 确立 `official-format.md` 为唯一规则权威：六段标题逐字化、修掉该文件内部两处自相矛盾；模板按三模式重写；样例补 keyframe / reference 骨架；机检加 `--mode` 声明检查与参数混入检查；自检加四项规则继承校验 |
| 0.5.0 | 2026-11-14 | 新增 `methodology.md`（Seedance 八条规则 / 镜头表 / 导演引擎 / 重拍协议）；六段第 6 段引入**锁定句**（每个切点复述光/身份/位置朝向/机位侧）；铁律第 2 条改为「平实情绪 + 一个物理锚点」；机检加空词检测（带可检测词豁免） |
| 0.6.0 | 2026-11-14 | 找到 H3 官方提示词协议并吸收：多镜头 `[Shot N]` 时间码、镜头运动术语表、对白 `<d>` 标签、声音分两层（`Non-diegetic music:`）；修正「全文禁时间戳」为「禁区间式、用协议式」；锁定句改为「最小必要锚点」；机检加 `[Shot N]` 编号与时间码递增检查 |
| 0.7.0 | 2026-11-14 | **A/B 实测后重构**：三字段（`integrated_multimodal_description` / `overall_soundscape` / `non_diegetic_music`）升为默认格式，六段式降为兼容格式与检查清单；规模基准从万字级下调到 2.5k–5k（12 秒）；新增 `assets/three-field-template.md`；机检默认按三字段检查，`--format six` 切回六段；SKILL 工作流按三字段重排 |
| 0.7.1 | 2026-11-14 | 修 `--mode text` 与三字段结构冲突：T2VA 由字段结构本身隐含，不再强制「纯文生视频」声明句；改为检查有无误带的 `<Picture N>` 占位符。keyframe 检查对齐指令，reference 检查六字段 |
| 0.7.2 | 2026-11-15 | **单镜头实测通过**：Step 1「默认单镜头」补上实测依据，规模基准表镜头数改为 1–4；明确「可行 ≠ 更优，尚无镜头数对照」。同时清掉 A/B 之后遗留的四处过时结论（`methodology.md` 的「容器未验证 / 多镜头存疑 / 按镜头数选容器」、`prior-art.md` 的「15k–23k 基准 / 警告所有时间戳」） |
| 0.8.0 | 2026-11-15 | **按 H3 官方一手源修方法论**：来源从第三方改编版改为 `MiniMax-AI/MiniMax-H3/skills/h3-prompt-writing/`，`methodology.md` 新增官方原版逐条对照表与三层来源（接口/写法/默认格式）；补 `(S1,S2)` 复合说话人、画外音官方固定句、跨切点四种连续性措辞、`<d>` 内只放语言标签+原话、风格开场与官方风格词表、I2VA/FL2VA/L2VA 推荐结构、`<Subject N>` 分工、`summary` 任务类型前缀、`retention_analysis` 分类与禁写 `(Sx)`、`detailed_description` 350–500 词口径；机检对官方句式 `Live-action, cinematic` 豁免并声明「cinematic WARN 是本机加码」；自检加第 13 项来源防回退。**纠正 0.7.2 报告的两条误报**（`<scenetrans>`/`<cutoff>` 与 `N/A` 语义其实早已存在） |
| 0.8.1 | 2026-11-15 | 补官方旁证：README 三个生产案例提示词为 2504 / 4534 / 3554 字符，全部落在 2.5k–5k 参考带内；注明官方 350–500 词只针对 `detailed_description` 单字段（README 的 I2VA 实际 726 词）。同步新增 `~/Downloads/minimax-h3-official-cases/` 案例包（8 个官方 mp4 + 8 个案例提示词） |
| 0.10.0 | 2026-11-16 | **修正压缩策略（根因级）**：此前把字数带当预算，压缩时删的是判据而非冗余，导致字数达标但表现力下降。新增 `references/compression.md`（三类文本判别、压缩顺序、六条检查清单、真实反例）；SKILL.md 加第四条铁律「写满优先，压缩只删重复」；`official-format.md` 规模基准改为诊断信号并写明「判据绝不可删，删判据等于改需求」；机检新增 `REPEAT`（正文逐字重复的 7 词片段）与 `SCALE` 分离，SCALE 报警文案改为「先删重复、不要删判据」 |
| 0.9.6 | 2026-11-16 | 修正官方篇幅口径的表述：`ref-en.txt` §5.2 原文是 `normally 350-500 English words`（常态区间，非硬上限），同段还有「单镜头不自动等于可以写短，按信息量分配细节」。原文档只记了数字，漏了 `normally` 与信息量原则，已补原文引用与四条要点，并附官方生产案例的 380 / 562 / 726 词作为实际落点 |
| 0.9.5 | 2026-11-16 | 机检新增「悬空 Subject 定义」检查：`<Subject N>` 在 `subject_definitions` 里定义、在 `summary` / `retention_analysis` 里出现，但`detailed_description` 里从未引用——素材被上传、被描述，却没在真正驱动生成的正文里拿到角色。按官方「每个素材必须写明占位符与用途」判为 WARN。双向验证：正本无警告，删掉引用后准确报出 |
| 0.9.4 | 2026-11-16 | 修机检两处参考模式（Ref2VA）缺陷：① `retention_analysis` 每行的「(appears in [Shot 1])」被当成镜头标记，六字段提示词一律报「编号不连续 [1,1,1,1,1]」——改为只在 `integrated_multimodal_description` / `detailed_description` 字段内计数；② 字符带按三字段 T2VA 校准，没算 `subject_definitions` / `summary` / `retention_analysis` 三个结构字段的开销——参考模式上下限各加 `REF_OVERHEAD = 1100`，规则写入 `official-format.md` |
| 0.9.3 | 2026-11-16 | 修规则权威自身一处内部矛盾：`official-format.md` 第 51 行仍写着旧的自建顺序「构图 → 主体 → 环境 → 动作 → 镜头 → 声音」，与同文件新增的官方六条顺序冲突；已改为指向官方六条。`selfcheck.py` 第 15 项加一条防回退：该文件不得再出现旧顺序表述 |
| 0.9.2 | 2026-11-16 | 修机检与官方规则冲突的一处误报：官方要求画内文字（招牌/标签/霓虹）用英文双引号，但 `DIALOGUE` 把它当对白，导致含 `"山城不夜天"` 一类招牌的提示词一律报「没有说话人归属」。新增 `SCENE_TEXT` 跳过引号前 60 字符内含 reading/sign/label/neon/banner/lettering 的匹配；双向验证：真无归属对白仍报 WARN、纯画内文字不再报 |
| 0.9.1 | 2026-11-16 | **把 Agnes 官方「提示词建议六条顺序」从「已记录的事实」升级为「强制写作规则」**：`official-format.md` 新增强制章节（逐条可验收写法、与三字段容器正交、与 H3 风格前置的调和、`reference` 模式占位符+用途官方硬规则）；`[Shot N]` 内部自建六件事替换为官方六条；`SKILL.md` Step 2 / Step 6、`three-field-template.md` 骨架与检查项、`six-section-template.md` 顶部说明全部接入；机检新增 `OFFICIAL x/6` 覆盖探针（WARN 级、探针非判决）；`selfcheck.py` 加第 15 项防回退 |
| 0.9.0 | 2026-11-15 | **完整继承 Agnes Video 2.5 / 2.5 Flash 官方文档**：新增 `references/api-reference.md`（端点、参数、模式互斥、参考媒体限制、两模型画幅像素表、响应字段、轮询方式、错误码、计费、官方提示词建议六条）；修正 `videos` 类型 `string[]` → `object[]` 并补 `start_seconds` / `require_audio`；补主模型 1080P/2K 像素表、媒体大小与帧率限制、不支持参数清单；更正 3:4 的 834×1112 归属（是主模型值不是 Flash 异常）；把上游实测三条单独标注为「非官方文档」；两个实验脚本的查询端点改为官方 `GET /agnesapi?video_id=...&model_name=...`，只用 `video_id`、只读顶层 `status` |
| 0.8.2 | 2026-11-15 | 修机检两处误判：① keyframe 对齐指令里的 `(from [Shot 1])` 被当成镜头标记，导致所有 keyframe 提示词报 `[1, 1]` 重复——统计前先剔除以 `For the target video` / `How the reference pictures align` 开头的行；② 8 秒字符带原向上取到 12 秒的 2500–5000，改为按 6/12/30 三锚点线性插值（8 秒为 1633–3666）。同时新增面包店/火车窗边两案例的 A-B 实验包 |

