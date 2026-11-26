#!/usr/bin/env python3
"""Self-check the agnes-video-prompt skill.

Verifies the invariants that are easy to break while editing prose:

  1.  SKILL.md frontmatter parses, and `name` matches the folder name
  2.  every file referenced from SKILL.md exists (no dead links)
  3.  every shipped file is referenced from SKILL.md (no orphans)
  4.  scale bands agree across SKILL.md, official-format.md and lint_prompt.py
  5.  lint TYPE_WEIGHTS is a subset of the star columns in vbench-map.md
  6.  VBENCH holds exactly 34 dimensions
  7.  counted claims ("ten kinds", "six examples") match the real counts
  8.  six-section headers are verbatim across official-format, lint, template
  9.  templates cover all three modes; the three-field one is the default
  10. SKILL.md names official-format.md as the rule authority
  11. examples cover all three modes
  12. scripts and directories exist
  13. official H3 provenance and its hard rules have not regressed
  14. Agnes official API facts have not regressed
  15. Agnes official six-item order is present, and the retired order stays out

Run this after editing the skill itself. For a prompt, use lint_prompt.py.

Usage:
    python3 scripts/selfcheck.py            # human readable
    python3 scripts/selfcheck.py --json

Exit code 0 = all checks pass, 1 = problems found.
"""

import importlib.util
import json
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
SKILL = ROOT / "SKILL.md"
LINT = ROOT / "scripts" / "lint_prompt.py"
VBENCH_DOC = ROOT / "references" / "vbench-map.md"
FORMAT_DOC = ROOT / "references" / "official-format.md"
PITFALLS = ROOT / "references" / "pitfalls.md"
EXAMPLES = ROOT / "references" / "examples.md"

# vbench-map.md row label -> lint key
DIM_KEYS = {
    "human anatomy": "human_anatomy",
    "human clothes": "human_clothes",
    "human identity": "human_identity",
    "subject consistency": "subject_consistency",
    "background consistency": "background_consistency",
    "temporal flickering": "temporal_flickering",
    "motion smoothness": "motion_smoothness",
    "dynamic degree": "dynamic_degree",
    "aesthetic quality": "aesthetic_quality",
    "imaging quality": "imaging_quality",
    "object class": "object_class",
    "multiple objects": "multiple_objects",
    "human action": "human_action",
    "color": "color",
    "spatial relationship": "spatial_relationship",
    "scene": "scene",
    "appearance style": "appearance_style",
    "temporal style": "temporal_style",
    "overall consistency": "overall_consistency",
    "dynamic spatial relationship": "dynamic_spatial",
    "dynamic attribute": "dynamic_attribute",
    "motion order": "motion_order",
    "motion order understanding": "motion_order",
    "human interaction": "human_interaction",
    "complex landscape": "complex_landscape",
    "complex plot": "complex_plot",
    "camera motion": "camera_motion",
    "composition": "composition",
    "diversity": "diversity",
    "mechanics": "mechanics",
    "material": "material",
    "thermotics": "thermotics",
    "multi-view consistency": "multi_view",
    "motion rationality": "motion_rationality",
    "instance preservation": "instance_preservation",
}

TYPE_COLS = {
    "对话/情绪": "dialogue",
    "动作/打斗": "action",
    "灾难/特效": "disaster",
    "氛围/空镜": "atmosphere",
    "产品/展示": "product",
}


def load_lint():
    spec = importlib.util.spec_from_file_location("lint_prompt", LINT)
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


def frontmatter(text: str) -> dict:
    m = re.match(r"^---\n(.*?)\n---\n", text, re.S)
    if not m:
        return {}
    out = {}
    for line in m.group(1).splitlines():
        if ":" in line and not line.startswith(" "):
            k, v = line.split(":", 1)
            out[k.strip()] = v.strip().strip('"')
    return out


def bands_from_text(text: str):
    """Find (lo, hi) in characters, e.g. '15k–23k' or '2.5k–5k'."""
    pairs = set()
    for lo, hi in re.findall(r"(\d+(?:\.\d+)?)\s*k\s*[–\-—]\s*(\d+(?:\.\d+)?)\s*k", text):
        pairs.add((int(float(lo) * 1000), int(float(hi) * 1000)))
    return pairs


def parse_weight_table(text: str):
    """Return {type: set(dim_keys)} for rows marked with a star."""
    stars = {t: set() for t in TYPE_COLS.values()}
    header = None
    for line in text.splitlines():
        if not line.strip().startswith("|"):
            continue
        cells = [c.strip() for c in line.strip().strip("|").split("|")]
        if header is None:
            # The weight table is the only one whose header names two or more
            # production types; the 34 per-dimension tables do not.
            if cells and cells[0] == "维度" and sum(1 for c in cells if c in TYPE_COLS) >= 2:
                header = cells
            continue
        if len(cells) < len(header) or set("".join(cells)) <= set("-: "):
            continue
        label = cells[0].lower()
        key = DIM_KEYS.get(label)
        if not key:
            continue
        for col, cell in zip(header[1:], cells[1:]):
            t = TYPE_COLS.get(col)
            if t and "★" in cell:
                stars[t].add(key)
    return stars


def main() -> int:
    problems, notes = [], []
    lint = load_lint()
    skill_text = SKILL.read_text(encoding="utf-8")
    fmt_text = FORMAT_DOC.read_text(encoding="utf-8")
    vb_text = VBENCH_DOC.read_text(encoding="utf-8")

    # 1 frontmatter --------------------------------------------------------
    fm = frontmatter(skill_text)
    for field in ("name", "description", "version"):
        if not fm.get(field):
            problems.append(f"frontmatter missing '{field}'")
    if fm.get("name") and fm["name"] != ROOT.name:
        problems.append(f"frontmatter name '{fm['name']}' != folder '{ROOT.name}'")

    # 2 + 3 reference closure ---------------------------------------------
    refs = set(re.findall(r"`((?:references|assets|scripts)/[^`]+)`", skill_text))
    for rel in sorted(refs):
        if not (ROOT / rel).exists():
            problems.append(f"referenced but missing: {rel}")
    shipped = {
        str(p.relative_to(ROOT))
        for d in ("references", "assets", "scripts")
        for p in (ROOT / d).glob("*")
        if p.is_file()
    }
    for rel in sorted(shipped - refs):
        problems.append(f"shipped but never referenced from SKILL.md: {rel}")

    # 4 scale bands --------------------------------------------------------
    lint_bands = {(lo, hi) for _, lo, hi in lint.BANDS}
    skill_bands = bands_from_text(skill_text)
    fmt_bands = bands_from_text(fmt_text)
    if not skill_bands:
        problems.append("no scale band found in SKILL.md")
    elif not skill_bands <= lint_bands:
        problems.append(f"SKILL.md bands {sorted(skill_bands)} not a subset of lint BANDS {sorted(lint_bands)}")
    if fmt_bands != lint_bands:
        problems.append(f"official-format.md bands {sorted(fmt_bands)} != lint BANDS {sorted(lint_bands)}")

    # 5 weights subset -----------------------------------------------------
    stars = parse_weight_table(vb_text)
    if not any(stars.values()):
        problems.append("could not parse the weight table in vbench-map.md")
    for t, dims in lint.TYPE_WEIGHTS.items():
        extra = set(dims) - stars.get(t, set())
        if extra:
            problems.append(f"TYPE_WEIGHTS['{t}'] warns on dims not starred in vbench-map: {sorted(extra)}")

    # 6 dimension count ----------------------------------------------------
    if len(lint.VBENCH) != 34:
        problems.append(f"VBENCH has {len(lint.VBENCH)} dimensions, expected 34")
    if "34" not in vb_text:
        problems.append("vbench-map.md no longer mentions 34 dimensions")
    for dim, probes in lint.VBENCH.items():
        if len(probes) < 2:
            problems.append(f"dimension '{dim}' has only {len(probes)} probe pattern(s)")

    # 7 counted claims -----------------------------------------------------
    pit_text = PITFALLS.read_text(encoding="utf-8")
    pit_count = len(re.findall(r"(?m)^## [一二三四五六七八九十]+、", pit_text))
    m = re.search(r"以下(十|九|八|七)类", pit_text)
    if m:
        words = {"十": 10, "九": 9, "八": 8, "七": 7}
        if words[m.group(1)] != pit_count:
            problems.append(f"pitfalls.md says {words[m.group(1)]} kinds but has {pit_count} sections")
    else:
        notes.append("pitfalls.md no longer states a kind count")

    ex_text = EXAMPLES.read_text(encoding="utf-8")
    ex_count = len(re.findall(r"(?m)^## 样例", ex_text))
    m = re.search(r"(四|三|五|六)个样例", ex_text)
    if m:
        words = {"三": 3, "四": 4, "五": 5, "六": 6}
        if words[m.group(1)] != ex_count:
            problems.append(f"examples.md says {words[m.group(1)]} samples but has {ex_count}")
    else:
        notes.append("examples.md no longer states a sample count")

    # 8 rule inheritance: section headers ---------------------------------
    seen = []
    for h in re.findall(r"(?m)^(\d\. [A-Z][A-Z &]+)$", fmt_text):
        h = h.strip()
        if h not in seen:
            seen.append(h)
    fmt_headers = seen[:6]
    if fmt_headers != lint.SECTIONS:
        problems.append(f"official-format headers {fmt_headers} != lint SECTIONS {lint.SECTIONS}")

    # 9 template covers all three modes -----------------------------------
    tpl = (ROOT / "assets" / "six-section-template.md").read_text(encoding="utf-8")
    tpl_low = tpl.lower()
    for heading in ("### A. `text` 模式", "### B. `keyframe` 模式", "### C. `reference` 模式"):
        if heading not in tpl:
            problems.append(f"template lacks section '{heading}'")
    for label, marker in [
        ("text", "pure text-to-video generation"),
        ("keyframe", "is the first frame"),
        ("reference", "<picture 1>"),
    ]:
        if marker not in tpl_low:
            problems.append(f"template lacks the {label}-mode declaration ('{marker}')")

    # 9b three-field template is the default ------------------------------
    tpl3 = ROOT / "assets" / "three-field-template.md"
    if not tpl3.exists():
        problems.append("assets/three-field-template.md missing")
    else:
        t3 = tpl3.read_text(encoding="utf-8")
        for f in ("integrated_multimodal_description", "overall_soundscape", "non_diegetic_music"):
            if f not in t3:
                problems.append(f"three-field template lacks '{f}'")
    if "integrated_multimodal_description" not in skill_text:
        problems.append("SKILL.md must show the three-field structure")

    # 10 SKILL.md names the rule authority --------------------------------
    if "official-format.md" not in skill_text or "规则权威" not in skill_text:
        problems.append("SKILL.md must name references/official-format.md as the rule authority")

    # 11 examples cover all three modes -----------------------------------
    for mode in ("text", "keyframe", "reference"):
        if f"`{mode}`" not in ex_text:
            problems.append(f"examples.md has no {mode}-mode sample")

    # 15 Agnes official six-item order (mandatory writing rule) ---------
    fmt_text = FORMAT_DOC.read_text(encoding="utf-8")
    for marker in ["官方提示词建议：六条描述顺序", "主体与场景", "动作与变化",
                   "镜头语言", "视觉风格", "声音与节奏", "一致性要求"]:
        if marker not in fmt_text:
            problems.append("official-format.md lost the official six-item rule: %r" % marker)
    comp = ROOT / "references" / "compression.md"
    if not comp.exists():
        problems.append("references/compression.md missing (compression discipline)")
    elif "判据" not in comp.read_text(encoding="utf-8"):
        problems.append("compression.md lost the criterion/duplication distinction")
    if "REPEAT" not in (ROOT / "scripts" / "lint_prompt.py").read_text(encoding="utf-8"):
        problems.append("lint_prompt.py lost the REPEAT redundancy detector")
    if "REF_OVERHEAD" not in (ROOT / "scripts" / "lint_prompt.py").read_text(encoding="utf-8"):
        problems.append("lint_prompt.py lost the reference-mode band allowance")
    if "参考模式带宽" not in fmt_text:
        problems.append("official-format.md lost the reference-mode band rule")
    if "构图 → 主体" in fmt_text:
        problems.append("official-format.md still states the retired self-invented shot order")
    if "Agnes 官方要求按固定六条顺序描述" not in SKILL.read_text(encoding="utf-8"):
        problems.append("SKILL.md Step 2 no longer states the official six-item order")
    tpl = ROOT / "assets" / "three-field-template.md"
    if "官方六条顺序" not in tpl.read_text(encoding="utf-8"):
        problems.append("three-field-template.md lost the official six-item skeleton")

    # 14 Agnes official API facts ----------------------------------------
    api_doc = ROOT / "references" / "api-reference.md"
    if not api_doc.exists():
        problems.append("references/api-reference.md missing (official Agnes API facts)")
    else:
        api_text = api_doc.read_text(encoding="utf-8")
        for marker in ["agnesapi", "video_id", "object[]", "model_name"]:
            if marker not in api_text:
                problems.append("api-reference.md lost an official fact: %r" % marker)

    # 13 official provenance + hard rules ---------------------------------
    meth = (ROOT / "references" / "methodology.md").read_text(encoding="utf-8")
    if "MiniMax-AI/MiniMax-H3" not in meth:
        problems.append("methodology.md no longer cites MiniMax-AI/MiniMax-H3 (official one-hand source)")
    if "nkxx188" in meth and "第三方节点改编版" not in meth:
        problems.append("methodology.md mentions nkxx188 without marking it as an adapted third-party copy")
    for marker in ["(S1,S2)", "says in an off-screen voiceover", "<scenetrans>"]:
        if marker not in FORMAT_DOC.read_text(encoding="utf-8"):
            problems.append("official-format.md lost an official H3 rule: %r" % marker)

    # 12 skill dir sanity ---------------------------------------------------
    if not LINT.exists():
        problems.append("scripts/lint_prompt.py missing")

    report = {
        "root": str(ROOT),
        "version": fm.get("version", "?"),
        "dimensions": len(lint.VBENCH),
        "references": len(refs),
        "shipped_files": len(shipped),
        "pitfall_kinds": pit_count,
        "examples": ex_count,
        "problems": problems,
        "notes": notes,
    }

    if "--json" in sys.argv:
        print(json.dumps(report, ensure_ascii=False, indent=2))
    else:
        print(f"ROOT      {ROOT}")
        print(f"VERSION   {report['version']}")
        print(f"REFS      {len(refs)} referenced / {len(shipped)} shipped")
        print(f"VBENCH    {len(lint.VBENCH)} dimensions")
        print(f"PITFALLS  {pit_count} kinds   EXAMPLES {ex_count} samples")
        for p in problems:
            print(f"FAIL      {p}")
        for n in notes:
            print(f"NOTE      {n}")
        print("RESULT    " + ("FAIL" if problems else "PASS"))

    return 1 if problems else 0


if __name__ == "__main__":
    sys.exit(main())
