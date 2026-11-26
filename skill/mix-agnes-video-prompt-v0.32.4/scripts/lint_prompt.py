#!/usr/bin/env python3
"""Lint for Agnes Video 2.5 / 2.5 Flash prompts (v0.31.0 · guide-supreme).

SUPREME AUTHORITY = references/template-guide.md (official 《Agnes Video 2.5
提示词模板指南》 v1.0, inherited verbatim). Hard checks below are derived from
that guide (G) plus wiki API transport facts (A). B-level local measurements
are WARNINGS only (the guide outranks them). Cross-model borrowings are dropped.

Default format = agnes (the guide three-part formula). The workbench calls
--format six; if a guide three-part prompt is passed with --format six, it is
auto-detected as agnes so guide-format prompts still pass in the workbench.

Workbench contract (dsh-plugin-agnes-drama runLint) — DO NOT BREAK:
    python3 lint_prompt.py /dev/stdin --seconds 12 --format six --json
stdout JSON keys: format, sections_found, events, criteria_blocks,
    official_six_covered[], official_six_missing[], hard_failures[], warnings[]
Exit: 0 pass / 1 warnings only / 2 hard fail. JSON always printed with --json.

Material numbering follows the GUIDE: @图片1/@音频2/@视频3 (upload order).
<Picture N>/<Audio N>/<Video N> are accepted as API-transport variants.
"""

import argparse
import json
import re
import sys

# --- guide three-part formula (G, supreme) ----------------------------------
AGNES_PARTS = [
    ("material", r"参考素材说明|素材说明"),
    ("core", r"核心创意"),
    ("process", r"画面过程(?:说明|描述)|画面过程"),
]
AGNES_RE = [(k, re.compile(p)) for k, p in AGNES_PARTS]

# --- six-section headers (wiki suggestion, optional / workbench compat) ------
SIX = [
    ("subject_scene", r"1\.?\s*SUBJECT\s*&\s*SCENE|主体与场景"),
    ("action_change", r"2\.?\s*ACTION\s*&\s*CHANGE|动作与变化"),
    ("camera_language", r"3\.?\s*CAMERA\s*LANGUAGE|镜头语言"),
    ("visual_style", r"4\.?\s*VISUAL\s*STYLE|视觉风格"),
    ("sound_rhythm", r"5\.?\s*SOUND\s*&\s*PACING|声音与节奏"),
    ("consistency", r"6\.?\s*CONSISTENCY|一致性要求"),
]
SIX_RE = [(k, re.compile(p, re.IGNORECASE)) for k, p in SIX]

# --- placeholders: GUIDE @图片N primary; API <Picture N> transport variant ---
PLACEHOLDER = re.compile(r"@\s*(图片|音频|视频)\s*(\d+)|<\s*(picture|audio|video)\s*(\d+)\s*>", re.IGNORECASE)
USAGE = re.compile(r"参考|用途|作为|饰演|扮演|场景|风格|构图|音色|节奏|动作|运镜|首帧|尾帧|关键帧|故事版|复用|锁定|锁脸|形象|提供|reference|is the|as the|for the|appearance|location|rhythm|style", re.IGNORECASE)

# --- parsing probes ----------------------------------------------------------
EVENT = re.compile(r"\b(?:event|beat)\s+(?:one|two|three|four|five|six|seven|eight|nine|ten|\d+)\b|事件\s*[一二三四五六七八九十\d]+", re.IGNORECASE)
CRITERIA = re.compile(r"what must be visible|visible evidence|must be visible|必须可见|可见判据|画面必须|正向", re.IGNORECASE)
# [A] transport: API parameters must not be written into the prompt body.
PARAM_LINE = re.compile(r"(?m)^\s*(model|mode|seconds|size|aspect_ratio|seed|first_frame|last_frame|images|audios|videos|n|width|height|fps|num_frames|negative_prompt|enhance|enhanced_prompt|rewrite)\s*[=:]", re.IGNORECASE)
# [G] principle 2: dialogue must quote the original line.
DIALOGUE_VERB = re.compile(r"说道|说：|说:|台词|对白|喊道|问道|答道|继续说|旁白|says|speaks|dialogue|voice[- ]?over", re.IGNORECASE)
DIALOGUE_NEG = re.compile(r"(?:无|没有|不|禁|无需|不要|不添加|不出现|不保留)\s*(?:(?:人声|对白|台词|旁白|说话|歌词|演唱|says|dialogue|voice[- ]?over)\s*[、，,和与及]?\s*)+", re.IGNORECASE)
QUOTED = re.compile(r"[\"“]([^\"”]{1,160})[\"”]")
# [G] principle 6 / §3.3: one-take vs multi-shot must not mix.
ONESHOT = re.compile(r"一镜到底|one\s*continuous\s*take|single\s*unbroken\s*shot", re.IGNORECASE)
# 负向先行排除「镜头一镜到底」：否则「一镜到底」里的「镜头一」被误读成分镜标记「镜头1」。
SHOTMARK = re.compile(r"镜头\s*[一二三四五六七八九十\d]+(?!\s*镜到底)|切到|切至|切入|cuts?\s*to|下一个镜头|\[Shot\s*\d+\]", re.IGNORECASE)
# [G] principle 4: reverse clause is mandatory.
REVERSE = re.compile(r"反向|不要|不得|不能|禁止|避免|不添加|不出现|不生成|不额外|不保留|不继承|N/A|non_diegetic_music|no\s|without|never|do not", re.IGNORECASE)
# [G] principle 7: on-screen text must be quoted verbatim.
TEXT_AFFIRM = re.compile(r"显示标题|出现英文|出现文字|海报上|招牌|字幕显示|标题为|写着|显示：“|出现可读文字", re.IGNORECASE)
# [G] principle 10: audio replication / lip-sync must attach lyrics.
AUDIO_REPL = re.compile(r"音频复刻|对口型|嘴型与歌词|演唱|歌词同步|复刻素材|音色与旋律", re.IGNORECASE)
LYRICS = re.compile(r"歌词[为是：:]|具体歌词|歌词原文|歌词[“\"]", re.IGNORECASE)
# [G] pitfall: wanting music yet saying "no BGM" is a contradiction.
WANT_MUSIC = re.compile(r"使用.{0,12}音乐|背景音乐[：:]|配乐[：:]|BGM[：:]|电子音乐|爵士节拍|时尚电子", re.IGNORECASE)
NO_BGM = re.compile(r"不要.{0,6}背景音乐|不要额外添加背景音乐|不要\s*BGM|非叙事性音乐[：:]\s*N/A", re.IGNORECASE)
# [G] core idea: duration + aspect are written into 核心创意 (official examples).
DURATION_IN_TEXT = re.compile(r"\d+\s*秒|\d+\s*s\b|\d+\s*seconds", re.IGNORECASE)
ASPECT_IN_TEXT = re.compile(r"\d+\s*:\s*\d+|横版|竖版|横屏|竖屏", re.IGNORECASE)
# [A] transport: Flash only 720P.
NON720 = re.compile(r"\b1080P\b|\b2K\b|\b1K\b|\b4K\b", re.IGNORECASE)
SLOWMO = re.compile(r"慢动作|slow[- ]?motion|升格", re.IGNORECASE)
# [B] supplements (warnings only).
TURN = re.compile(r"转为|变得|情绪|表情从|由.*变|turns?|shifts?|becomes?", re.IGNORECASE)
EMOTION = re.compile(r"震惊|惊讶|愤怒|恐惧|喜悦|悲伤|绝望|温柔|厌恶|焦虑|释然|错愕|欣喜|悲痛|惊恐|平静|shock|angry|fear|joy|sad|despair|gentle|surprised", re.IGNORECASE)
EMPTY_WORDS = re.compile(r"电影感|高级感|氛围感|史诗感|大片感|\bcinematic\b|\bepic\b|\bmasterpiece\b|\bbest quality\b|\b8k\b", re.IGNORECASE)
DETECTABLE = re.compile(r"\d+\s*mm|f/\d|film stock|kodak|grain|kelvin|\d{4}\s*k\b|色温|光比|颗粒|焦段|逆光|轮廓光|胶片", re.IGNORECASE)
CJK = re.compile(r"[一-鿿]")
KEYFRAME = re.compile(r"首帧|尾帧|first frame|last frame|held exactly|supplied", re.IGNORECASE)

OFFICIAL_SIX_PROBES = [
    ("subject_scene", r"少年|女子|男子|人物|角色|猫|船|巷|街|房间|桥|店|森林|窗|woman|man|girl|boy|cat|alley|street|room|character|subject"),
    ("action_change", r"回头|转身|抬|落|推|拉|走|跑|开|步|滑|放|击|moves?|turns?|lifts?|walks?|rises?|opens?|steps?|then|finally"),
    ("camera_language", r"固定|推近|拉远|横移|环绕|跟拍|景别|特写|全景|中景|远景|static|push in|tracking|pan|tilt|zoom|close[- ]up|wide shot"),
    ("visual_style", r"冷调|暖调|光|色|颗粒|质感|写实|light|kelvin|colour|color|palette|texture|grain|warm|cold|shadow|photoreal"),
    ("sound_rhythm", r"雨声|脚步|环境声|台词|配乐|节奏|音效|sound|rain|footstep|voice|says|audio|music|silence|beat|tempo"),
    ("consistency", r"不变|保持|同一|一致|锁定|stays?|remains?|unchanged|same|consistent|constant|exactly one"),
]


def word_count(text):
    return len(CJK.findall(text)) + len(re.findall(r"[A-Za-z0-9]+", text))


def has_six(text):
    return sum(1 for _, r in SIX_RE if r.search(text))


def has_agnes(text):
    return sum(1 for _, r in AGNES_RE if r.search(text))


def resolve_format(text, fmt):
    """Guide supreme: a three-part prompt is agnes even if --format six was passed."""
    s, a = has_six(text), has_agnes(text)
    if fmt == "auto":
        return "agnes" if a >= 2 else ("six" if s >= 4 else "agnes")
    if fmt == "six":
        return "six" if s >= 4 else ("agnes" if a >= 2 else "six")
    if fmt == "agnes":
        return "agnes" if a >= 2 else ("six" if s >= 4 else "agnes")
    return fmt  # h3 legacy


def lint(text, seconds, fmt, mode, model):
    fmt = resolve_format(text, fmt)
    hard, warn = [], []
    covered, missing = [], []
    sections_found = 0
    events = len(EVENT.findall(text))
    criteria = len(CRITERIA.findall(text))
    has_ph = bool(PLACEHOLDER.search(text))

    # ---- structure ----------------------------------------------------------
    if fmt == "agnes":
        for key, rx in AGNES_RE:
            if rx.search(text):
                covered.append(key); sections_found += 1
            else:
                missing.append(key)
        # [G] §一: 核心创意 + 画面过程必须；参考素材说明有素材时必须。
        if "core" in missing:
            hard.append("[G] 缺【核心创意】；指南三段公式必须含核心创意（主体/地点/事件/风格/运镜＋时长画幅）")
        if "process" in missing:
            hard.append("[G] 缺【画面过程描述】；指南要求按时间轴分段写正向＋反向")
        if has_ph and "material" in missing:
            hard.append("[G] 有素材但缺【参考素材说明】；指南：有素材时必须写明每个素材用途")
        for key, probe in OFFICIAL_SIX_PROBES:
            (covered if re.search(probe, text, re.IGNORECASE) else missing).append(key)
    elif fmt == "six":
        positions = []
        for key, rx in SIX_RE:
            m = rx.search(text)
            if m:
                covered.append(key); sections_found += 1; positions.append((m.start(), key))
            else:
                missing.append(key)
        if missing:
            hard.append("[wiki] 六段标题缺失：" + ", ".join(missing) + "（可选自检容器；默认请用指南三段公式）")
        ordered = [k for _, k in sorted(positions)]
        expect = [k for k, _ in SIX if k in ordered]
        if ordered != expect:
            hard.append("[wiki] 六段顺序错乱，须按 1→6")
        if events > criteria:
            warn.append("[G] 有 %d 事件但 %d 处可见判据；每事件宜配正向判据" % (events, criteria))
    else:  # h3 legacy
        for f in ["integrated_multimodal_description", "overall_soundscape", "non_diegetic_music"]:
            (covered if f in text else missing).append(f)
            sections_found += f in text
        if missing:
            hard.append("[D] H3 三字段缺失（跨模型借用，仅兼容）：" + ", ".join(missing))

    # ---- [G] guide content gates: hard for agnes(T/F); advisory for six(S) ----
    # 公平性：官方六段式(S)不强制反向块/台词原文/一镜到底/歌词，这些是 T/F 特征，
    # 对 six 仅作建议，避免把 T 的规则强加给 S 污染对比。素材用途 S 官方也要求，保持硬。
    gsink = hard if fmt == "agnes" else warn
    gtag = "" if fmt == "agnes" else "（六段式非强制，指南补充建议）"

    # principle 4: reverse clause
    if not REVERSE.search(text):
        gsink.append("[G] 全文无反向句；指南原则4：不想要的元素（BGM/切镜/多余手指等）必须明确排除" + gtag)

    # principle 2: dialogue must quote original
    dialogue_text = DIALOGUE_NEG.sub("", text)
    if DIALOGUE_VERB.search(dialogue_text) and not QUOTED.search(text):
        gsink.append("[G] 有说话/台词但无引号原文；指南原则2：台词必须写具体内容并与镜头时长对齐" + gtag)

    # principle 3: every material needs a stated usage (hard for ALL formats).
    # 按素材身份(类型+编号)分组，任一处声明用途即通过：核心创意/画面过程行内重提占位符时，
    # 用途已在【参考素材说明】声明，不应因当前行向后窗口无用途词而误判「未标注用途」。
    if has_ph:
        declared, token_of = {}, {}
        for m in PLACEHOLDER.finditer(text):
            key = ((m.group(1) or m.group(3) or "").lower(), m.group(2) or m.group(4) or "")
            token_of.setdefault(key, m.group(0))
            if declared.get(key):
                continue
            window = text[max(0, m.start() - 60): m.end() + 160]
            declared[key] = bool(USAGE.search(window))
        undeclared = [k for k, v in declared.items() if not v]
        if undeclared:
            hard.append("[G] 素材 %s 未标注用途；指南原则3：每个上传素材都要写清角色和锁定特征" % token_of[undeclared[0]])

    # principle 6: one-take vs multi-shot. 只在视觉正向文本上判分镜标记：剥离反向句、
    # ▍声音/六段式「声音与节奏」音频行与否定短语——否则音频「切入城市」、反向「不要切到/不要镜头N」被误判为分镜。
    visual = re.sub(r"反向[:：][^\n]*", "", text)
    visual = re.sub(r"▍声音[:：][^\n]*", "", visual)
    visual = re.sub(r"声音与节奏[:：][^\n]*", "", visual)
    visual = re.sub(r"(?:不要|不得|不能|禁止|避免|不出现|不添加|不生成|不额外|不保留|不继承)[^，。；\n]*", "", visual)
    if ONESHOT.search(text) and SHOTMARK.search(visual):
        gsink.append("[G] 一镜到底与分镜混用；指南原则6/§3.3：择一，一镜到底不出现「镜头N」结构" + gtag)

    # principle 10: audio replication attaches lyrics
    if AUDIO_REPL.search(text) and not LYRICS.search(text):
        gsink.append("[G] 音频复刻/对口型但未附歌词原文；指南原则10：对人声/歌词保持要求高时补充完整歌词" + gtag)

    # ---- [G] principle 7: on-screen text verbatim (warning) -----------------
    if TEXT_AFFIRM.search(text) and not QUOTED.search(text):
        warn.append("[G] 提到画面文字/标题但未写原文；指南原则7：文字/Logo/标题必须写出原文")

    # ---- [G] pitfall: music contradiction (warning) -------------------------
    if WANT_MUSIC.search(text) and NO_BGM.search(text):
        warn.append("[G] 既想用音乐又说不要BGM，矛盾；指南踩坑：删一个或分场景写（前段BGM后段环境音）")

    # ---- [G] core idea duration + aspect (warning) --------------------------
    if not DURATION_IN_TEXT.search(text):
        warn.append("[G] 核心创意未写时长；指南示例把「X秒」写进核心创意")
    if not ASPECT_IN_TEXT.search(text):
        warn.append("[G] 核心创意未写画幅；指南示例把「X:X 横/竖版」写进核心创意")

    # ---- [A] transport: no API parameter line in body -----------------------
    pm = PARAM_LINE.search(text)
    if pm:
        hard.append("[A] 正文混入 API 参数行『%s』；参数走请求体（wiki，不存在重写层）" % pm.group(0).strip())

    # ---- [A] transport: mode mutual exclusion -------------------------------
    if mode == "text" and has_ph:
        hard.append("[A] text 模式不得带素材占位符（wiki 模式互斥）")
    if mode == "reference" and not has_ph:
        hard.append("[A] reference 模式须用 @图片N/<Picture N> 占位符并写用途")
    if mode == "keyframe" and not KEYFRAME.search(text):
        hard.append("[G] keyframe 须写明首/尾帧（指南4.2：单图说清首帧或尾帧）")

    # ---- [A] transport: Flash only 720P -------------------------------------
    if model == "flash" and NON720.search(text):
        hard.append("[A] Flash 仅 720P；正文出现 1080P/2K/1K/4K（wiki，写错 400）")

    # ---- [B] supplements (warnings only; guide outranks) --------------------
    if TURN.search(text) and not EMOTION.search(text):
        warn.append("[B] 情绪转折无明确情绪词；B2 补充：加「转为震惊」类情绪词（指南未覆盖处适用）")
    if SLOWMO.search(text):
        durs = [float(x) for x in re.findall(r"(\d+(?:\.\d+)?)\s*秒", text)]
        if durs and max(durs) > 3.5:
            warn.append("[B] 慢动作镜 >3.5s；B-2 实测 0/12，建议 ≤3.5s（指南允许慢动作，此为实测补充警告）")
    wc = word_count(text)
    if seconds > 0 and wc / seconds > 200:
        warn.append("[B] 词密度约 %d 词/秒 >200；B-3 软指南，挪词而非加秒，不删可见判据（B-5）" % round(wc / seconds))
    if EMPTY_WORDS.search(text) and not DETECTABLE.search(text):
        warn.append("[G] 空泛美学词（电影感/高级感等）无可测锚点；指南原则1：具体>抽象，写看得见的光线/材质")

    return {
        "format": fmt, "sections_found": sections_found, "events": events,
        "criteria_blocks": criteria, "official_six_covered": covered,
        "official_six_missing": missing, "hard_failures": hard, "warnings": warn,
        "word_count": wc, "seconds": seconds,
        "note": "最高指示＝template-guide.md（指南全量继承）。机检只是下限，过≠成片好。B 级为单模型同题材小样本补充。",
    }


def main():
    ap = argparse.ArgumentParser(description="Agnes prompt lint (v0.31.0, guide-supreme)")
    ap.add_argument("file")
    ap.add_argument("--seconds", type=float, default=12)
    ap.add_argument("--format", choices=["agnes", "six", "h3", "auto"], default="agnes")
    ap.add_argument("--mode", choices=["text", "keyframe", "reference"], default=None)
    ap.add_argument("--model", choices=["flash", "main"], default="flash")
    ap.add_argument("--json", action="store_true")
    ap.add_argument("--explain", action="store_true")
    args = ap.parse_args()
    text = sys.stdin.read() if args.file == "/dev/stdin" else open(args.file, encoding="utf-8").read()
    sec = args.seconds if args.seconds > 0 else 12
    r = lint(text, sec, args.format, args.mode, args.model)
    if args.json:
        print(json.dumps(r, ensure_ascii=False))
    else:
        print("format=%s sections=%d events=%d criteria=%d words=%d" % (r["format"], r["sections_found"], r["events"], r["criteria_blocks"], r["word_count"]))
        if r["hard_failures"]:
            print("阻断 %d：" % len(r["hard_failures"]))
            for h in r["hard_failures"]:
                print("  ✗ " + h)
        if r["warnings"]:
            print("警告 %d：" % len(r["warnings"]))
            for w in r["warnings"]:
                print("  ! " + w)
        if not r["hard_failures"] and not r["warnings"]:
            print("全过（机检只是下限）")
        if args.explain:
            print(r["note"])
    sys.exit(2 if r["hard_failures"] else (1 if r["warnings"] else 0))


if __name__ == "__main__":
    main()