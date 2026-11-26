# 方法论：三层分离 ＋ Anthropic 规范 ＋ 权威分级 lean 纪律

## 一、三层分离（本技能的骨架）

| 层 | 内容 | 文件 | 冲突优先级 |
|---|---|---|---|
| **最高指示** | **指南全量逐字继承（三段公式/@图片N/正向反向/▍约束/13标签/10原则/9踩坑/5案例/附录骨架）** | **template-guide.md** | **最高：提示词内容与组织一律以此为准** |
| API 格式权威 | 官方 Flash 集成文档：占位符 <Picture N>/<Audio N>、参数/模式/错误码 | api-reference.md ＋ assets/api-request-template.md | API 传输格式以此为准；内容仍 subordinate 于指南 |
| 增量层 | 本机实测写作补充（B 级） | writing-rules.md | 指南未覆盖处适用，作警告不作硬闸 |

跨模型借用（D）与自建推演（E）只作警告或丢弃。**用户明示：指南为最高指示，须全量完美继承。** v0.31 纠正了 v0.30 把 wiki 当最高、指南摘要化、@图片N 降级三处错误。**v0.32：用户走 API 生成，明示按官方 Flash 集成文档格式——默认输出改为 API 就绪（prompt 用 <Picture N>/<Audio N> ＋ 可 POST 请求体）。指南仍是内容最高指示、仍全量逐字继承；@图片N 保留为网页端等价写法。这是输出落地面的精化，不是对指南继承的削减。**

## 二、Anthropic 官方规范（已核读全文）

来源：
- 《Prompting best practices》https://docs.anthropic.com/en/docs/build-with-claude/prompt-engineering/overview
- 《Skill authoring best practices》https://docs.anthropic.com/en/docs/agents-and-tools/agent-skills/best-practices

落到本技能的十条：
1. **清晰直接**：提示词是施工图，每句可逐帧验收。
2. **具体胜过抽象**：用可测锚点（色温/焦段/光比）替代「电影感/高级感」。
3. **正向指令**：无 negative_prompt，否定写进正面句。
4. **结构化**：六段式/三段公式给模型稳定骨架。
5. **示例驱动**：assets 提供填空骨架＋成品案例。
6. **渐进披露**：SKILL.md 是路由（<200 行），细节进 references，按需读。
7. **concise is key**：砍掉无出处规则；机检 8 硬闸而非 29。
8. **frontmatter 触发**：description 写明何时用、何时不用（只写改不调 API）。
9. **可验证**：lint 红绿夹具＋人工盲评关键帧。
10. **出处与边界**：每条规则带 A/G/B/C/D 级＋样本量＋复查条件。

## 三、权威分级（M3）与 lean 纪律

来源：用户《技能信息权威分级.md》（WorkBuddy）。分级 A/B/C/D/E 定义见 SKILL.md 表。
**一句实话（审计结论）**：A 级就两页文档已吃透；B 级四条是增量；旧版 6000 多行大部分是自建规矩，没让成片变好，反而让写一条提示词过 29 道检查。
→ **本版纪律：指南三段公式（最高指示，全量逐字继承）＋ B 级补充。六段式只是 wiki 的可选建议顺序，非默认容器。其余降警告或丢弃。**

## 四、视频提示词通用解剖（调研结论）

调研 GitHub 他人技能（Square-Zero-Labs/video-prompting-skill 的 seedance2-5/prompting.md、lcy362/agnes-video-generator-skills、CyberJ0605）＋ Veo 官方指南：
- 通用解剖：主体/场景 → 动作/变化 → 镜头 → 风格 → 声音 → 一致性（与 Agnes 官方六项同构）。
- 三模式：text / keyframe(i2v) / reference（多模态）。
- **借用裁定**：Seedance 九段式、H3 三字段/时间码协议、VBench 探针都是 D 级跨模型借用，**不作 Agnes 硬规则**。Agnes 官方三段公式＋六段式取代九段式；单行默认输出改为多段结构化（指南）。

## 五、冲突检查裁定记录（官方 ＞ 借用）

| # | 冲突 | 裁定 |
|---|---|---|
| C1 | 占位符 @图片N（指南）vs <Picture N>（API 集成文档） | **内容从指南，编号从落地路径**：用户走 API，默认 <Picture N>/<Audio N>（集成文档，从 1 编号对应 images/audios）；@图片N 为网页端等价写法，指南继承中完整保留，二者一一对应 |
| C2 | 时长/画幅入提示词（指南核心创意）vs 参数全在外（社区） | 指南 wins，时长/画幅写进核心创意；API seconds/aspect_ratio 仍另设；lint 仍拦 API 参数行/非720P档位 |
| C3 | Seedance 九段式 / 六段式 vs 指南三段公式 | **指南三段公式为默认**；六段式降为 wiki 可选自检清单 |
| C4 | 单行默认 vs 多段结构化 | 指南三段公式多段结构化默认 |
| C5 | 约束首尾重复 vs B-7 位置无影响(p=0.37) | 降为写作习惯，不强制 |
| C6 | 慢动作（指南特殊运镜）vs B-2 0/12 | **指南允许慢动作（最高）**；B-2 ≤3.5s 降为警告（实测补充，非硬闸） |
| C7 | DENSITY≤200 HARD vs B-5 可见判据不许删 | 密度降软，判据优先 |
| C8 | 正向可观察动作 vs B2 情绪词 | 情绪转折必写情绪词 |
| C9 | face_diff 判情绪 vs D/E 组反例 | 作废，看关键帧 |
| C10 | 提示词重写层假设 vs A-3 无重写层 | 约束直接写进 prompt，元指令无效 |

## 六、出处汇总

- 官方 wiki 两页（A）：https://wiki.agnes-ai.com/llms.txt ；用户附件③④（aka.doubaocdn.com/s/WtReQ2UnBh、WNPqebgovD）
- 官方 Flash API 集成文档（A，API 格式权威）：https://aka.doubaocdn.com/s/LV8mDCSUPg（用户附件，2026-11-21 核读）
- 模板指南 v1.0（G）：用户附件① /Users/m1/Doubao/chats/2026-11-21/new-chat-1/Agnes Video 2.5 提示词模板指南.md
- AB级全量（A+B）：用户附件② /Users/m1/WorkBuddy/2026-11-19-16-48-42/AB级完整信息_全量.md
- 权威分级：/Users/m1/WorkBuddy/2026-11-19-16-48-42/技能信息权威分级.md
- Anthropic：见上两 URL
- GitHub 调研：Square-Zero-Labs/video-prompting-skill、lcy362/agnes-video-generator-skills（MIT）