# 评测设计 ＋ B 级 51 段基线（v0.31.0 · 指南最高指示）

> 最高指示＝`references/template-guide.md`（指南全量逐字继承）。默认格式＝指南三段公式（agnes）；六段式（six）为工作台兼容/可选。

## 一、现成基线：本机 51 段成片（不新烧配额）

来源：《AB级完整信息_全量.md》B 级＋ WorkBuddy experiment_final / experiment_ab_six。
构建与校验以这 51 段实测为基线，不提交新生成任务。B 级四条（B1 长度/B2 情绪词/B3 镜头预算/B4 语言无关）＋ B-2/B-3/B-5 作指南补充警告（指南有明确规定处从指南）。

## 二、机检红绿夹具（结构验证，零配额）

`evals/lint-fixtures/`：
- `good_guide.txt` — 指南三段公式＋@图片N＋正向反向＋▍约束＋台词原文，预期 hard=0（默认）。
- `bad_guide.txt` — 缺核心创意/画面过程/反向/素材用途，预期 hard≥3。
- `good_agnes.txt` — 三段＋占位符用途＋反向，预期 hard=0。
- `good_six.txt` — 六段齐全（工作台兼容），预期 hard=0。
- `bad_six.txt` — 缺段＋参数行＋慢动作5s，预期 hard≥3。

跑法：
```
python3 scripts/lint_prompt.py evals/lint-fixtures/good_guide.txt --seconds 12 --format agnes --json
python3 scripts/lint_prompt.py evals/lint-fixtures/good_guide.txt --seconds 12 --format six --json   # 工作台自动识别 agnes
python3 scripts/lint_prompt.py evals/lint-fixtures/bad_guide.txt --seconds 12 --format agnes --json
python3 scripts/lint_prompt.py evals/lint-fixtures/good_six.txt --seconds 12 --format six --json
```

## 三、工作台契约验证（零配额）

`dsh-plugin-agnes-drama` smoke（156 项）：挂载本权威后 authority.mounted=true、writing.ran=true、夹具 writing.status=pass。指南三段格式经 --format six 传入时自动识别放行。
```
cd ~/AgnesStudio/Agnes\ 漫剧工作台/dsh-plugin-agnes-drama && node test/smoke.mjs
node eval/工作台模块挂载探针.mjs   # 项目目录 eval/ 下
```

## 四、可选真生成验证（须用户跑批授权）

路径 API Flash 限时免费 $0/秒；3 场景×1 seed（S1 仙侠固定机位/S2 漫剧情绪转折/S3 i2v 首帧接续）；须用户明确授权后提交（三重门：授权＋预算＋金丝雀）。判定人工盲评关键帧，AI 不打分、face_diff 不判情绪。熔断：503 独立重试不扣额度；500 超时重新投递。

## 五、评测纪律

机检过≠成片好；B 级单模型同题材小样本换题材须复验；单变量三 seed 对照；检查都在文字阶段做（分镜改一镜近乎免费，成片后数十倍成本）。