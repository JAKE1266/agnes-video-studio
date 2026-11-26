#!/usr/bin/env python3
"""Lint an Agnes video prompt (H3 three-field default, six-section compatible).

Usage:
    python3 lint_prompt.py prompt.txt --seconds 12 --type action
    python3 lint_prompt.py prompt.txt --seconds 12 --type action,dialogue --mode text --json
    python3 lint_prompt.py prompt.txt --seconds 12 --type dialogue --format six --explain

Formats (--format, default h3)
------------------------------
h3    three field names in fixed order: integrated_multimodal_description,
      overall_soundscape, non_diegetic_music. The skill's default output.
six   the six numbered headers, verbatim and in order. Compatibility format.
auto  detect from the text.

Checks
------
Hard:  required fields/headers present and in order; no API parameter line
       inside the prompt body; [Shot N] numbering contiguous and protocol
       timecodes strictly increasing; mode declaration (when --mode given);
       every numbered event has a visible-evidence block (six format only).
Warn:  Agnes official six-item coverage (probe only), interval timecodes
       (0-2s), scale outside the reference band, event
       density, unattributed dialogue, forbidden analogies, empty
       descriptors, uncovered high-weight VBench dimensions, near-miss
       section titles.

Mode declarations (--mode)
--------------------------
six format   text/keyframe/reference require a section-1 declaration.
h3 format    text rejects stray <Picture N> placeholders; keyframe requires
             an alignment instruction; reference requires the six-field
             structure with subject_definitions. T2VA itself is implied by
             the three fields, so no declaration sentence is required.

Rules come from references/official-format.md. That file wins on any conflict.

About VBench coverage
---------------------
Coverage is PROBE-BASED and therefore indicative, not authoritative. Each
dimension carries several independent probe patterns. A dimension counts as
"covered" when at least one pattern matches and "strong" when at least two do.
A miss means "no phrasing this script knows how to look for" -- not "the
prompt is silent on this dimension". Read the text before rewriting it.

Exit code 0 = pass, 1 = warnings only, 2 = hard fail.
"""

import argparse
import json
import re
import sys

SECTIONS = [
    "1. SUBJECT & SCENE",
    "2. ACTION & CHANGE",
    "3. CAMERA LANGUAGE",
    "4. VISUAL STYLE",
    "5. SOUND & PACING",
    "6. CONSISTENCY",
]

# H3 output structures. Base modes use three fields, reference mode six.
H3_BASE = ["integrated_multimodal_description", "overall_soundscape", "non_diegetic_music"]
H3_REF = [
    "subject_definitions", "summary", "retention_analysis",
    "detailed_description", "overall_soundscape", "non_diegetic_music",
]

# ---------------------------------------------------------------------------
# VBench probes.
#
# One dimension = a list of independent probe patterns. Patterns inside a
# dimension describe different legitimate ways to satisfy it, so they are
# OR-ed for "covered" and counted for "strong". They are regexes, applied to
# lower-cased text. Add synonyms here rather than editing prose elsewhere.
#
# Deliberately not exhaustive: these are tripwires, not a parser.
# ---------------------------------------------------------------------------
VBENCH = {
    # --- VBench 1.0 · temporal quality -----------------------------------
    "subject_consistency": [
        r"stay(s|ed)?\s+(unchanged|the same|identical)",
        r"(remain|remains|remained)\s+(identical|unchanged|the same)",
        r"never\s+(changes?|alters?|shifts?)",
        r"same\s+(face|hair|coat|robe|qipao|dress|silhouette|build|body|outfit)",
        r"identical\s+in\s+(every|all)\s+(shot|setup|passage|frame|camera)",
    ],
    "background_consistency": [
        r"background\s+(stays?|remains?|never|does not)",
        r"(walls?|street|room|hall|alley|sky|horizon|roofline)\s+(stay|stays|remain|remains)\s+(the same|unchanged|fixed|identical)",
        r"same\s+(street|room|hall|alley|building|layout|skyline)",
        r"environment\s+(never|does not)\s+changes?",
    ],
    "temporal_flickering": [
        r"flicker",
        r"frame[- ]to[- ]frame\s+(stability|stable|consistent|consistency)",
        r"(grain|density|glow|exposure|brightness)\s+(stays?|remains?|holds?)\s+(at\s+)?(one|a single|constant|the same|a steady)",
        r"no\s+(brightness|exposure|colour|color)\s+(puls|jump|shift|drift)",
    ],
    "motion_smoothness": [
        r"(one|a single)\s+camera\s+(move|movement)",
        r"camera\s+(motion|move|movement)\s+(always\s+)?(follows?|is\s+motivated|is\s+triggered|begins?\s+only)",
        r"no\s+(cut|edit)\s+(inside|within)",
        r"(continuous|unbroken)\s+(take|shot|passage)",
        r"smooth(ly)?\s+(continuous|motion|movement)",
    ],
    "dynamic_degree": [
        r"\b(rain|wind|snow|smoke|steam|dust|spray|mist)\b",
        r"\b(breath|breathing|sway|swaying|drift|drifting|flutter|fluttering|tremble)\b",
        r"(cloth|hem|hair|sleeve|curtain|ribbon|sash)\s+(moves?|swings?|drifts?|lifts?|trails?)",
        r"(keeps?|maintains?)\s+(constant\s+)?motion",
    ],
    # --- VBench 1.0 · frame quality --------------------------------------
    "aesthetic_quality": [
        r"\b(contrast|chiaroscuro|key light|fill light|rim light|backlight)\b",
        r"\b(composition|framing|layering|negative space|leading line)\b",
        r"\b(palette|color scheme|colour scheme|tonal range|color harmony)\b",
    ],
    "imaging_quality": [
        r"\b(compression|macroblock|blocking artifact)\b",
        r"\b(ringing|fringing|chromatic aberration|tearing|banding)\b",
        r"no\s+(banding|noise|artifacts?|artefacts?|smearing)",
        r"\b(sharpness|resolved detail|micro[- ]detail|edge definition)\b",
    ],
    # --- VBench 1.0 · text-video alignment -------------------------------
    "object_class": [
        r"\b(one|a single|exactly one|two|three|four|five)\b[^.]{0,60}\b(umbrella|sword|blade|hilt|fan|bell|lantern|railing|column|pole|beam|door|window|table|chair|cup|bowl|rope|chain|bag|hat|coat|car|boat|ship|gun|knife)\b",
        r"\b(closed|folded|open|sheathed|drawn|unfolded|loaded)\b[^.]{0,40}\b(umbrella|sword|fan|knife|gun|door)\b",
        r"\b(umbrella|sword|fan|lantern|railing|column)\b[^.]{0,40}\b(closed|folded|open|sheathed|drawn)\b",
    ],
    "multiple_objects": [
        r"only\s+(one|two|three|four)",
        r"no\s+(third|fourth|other|additional|extra)\s+(person|figure|object|hand|body)",
        r"exactly\s+(one|two|three|four)",
        r"(never|no)\s+more\s+than\s+(one|two|three|four)",
    ],
    "human_action": [
        r"\b(punch(es|ed)?|block(s|ed)?|strike(s|d)?|kick(s|ed)?|grab(s|bed)?|grip(s|ped)?|pull(s|ed)?|push(es|ed)?|shove(s|d)?)\b",
        r"\b(turn(s|ed)?|walk(s|ed)?|run(s|ning)?|reach(es|ed)?|step(s|ped)?|stride(s|d)?|crouch(es|ed)?)\b",
        r"\b(raise(s|d)?|lower(s|ed)?|throw(s|n)?|catch(es|t)?|draw(s|n)?|sheathe(s|d)?|slip(s|ped)?|duck(s|ed)?|lean(s|ed)?)\b",
    ],
    "color": [
        r"\b(palette|colour|color|grade|grading|hue|saturation|color temperature|colour temperature)\b",
        r"\b(warm|cool|amber|teal|blue|red|green|grey|gray|black|white|gold)\b[^.]{0,50}\b(only|single|sole|one)\b",
    ],
    "spatial_relationship": [
        r"(screen|frame)[- ](left|right)",
        r"\b(left|right)[- ]to[- ](left|right)\b",
        r"\b(left|right)\s+(third|half|side|edge|of frame)\b",
        r"\b(faces?|facing)\s+(left|right|each other|away)\b",
        r"\b(\d+|one|two|three|four|five|six)\s*(metres?|meters?|m|paces?|steps?)\s+(apart|away|between|behind|in front)\b",
    ],
    "scene": [
        r"\b(street|alley|hall|room|roof|rooftop|bridge|deck|forest|desert|shore|beach|market|temple|courtyard|corridor|stairwell|warehouse|station)\b",
        r"\b(night|dusk|dawn|daylight|rain|snow|fog|mist|haze)\b",
        r"\b(century|dynasty|era|period|1920s|1930s|1940s|modern|contemporary|republic|victorian|edo)\b",
    ],
    "appearance_style": [
        r"\b(live[- ]action|photorealistic|photoreal|documentary|anime|illustration|3d render|stop[- ]motion|claymation)\b",
        r"\b(film stock|kodak|fuji|vision3|5219|5207|digital texture|large[- ]format|anamorphic)\b",
        r"\b(texture|grain structure|tonal response|latitude)\b",
    ],
    "temporal_style": [
        r"\b(real[- ]time|slow[- ]motion|time[- ]lapse|frame rate|24\s*fps|48\s*fps|60\s*fps)\b",
        r"\b(shutter|motion blur|strobe|strobing|180[- ]degree shutter)\b",
        r"no\s+(slow[- ]motion|speed ramp|time stretch|frame blending)",
    ],
    "overall_consistency": [
        r"overall\s+(continuity|consistency)",
        r"no\s+(edit point|insert|cutaway|jump cut|montage)",
        r"one\s+(continuous|unbroken)\s+(take|shot|passage)",
        r"(first|opening)\s+frame[^.]{0,60}(last|final)\s+frame",
    ],
    # --- VBench-2.0 · human fidelity -------------------------------------
    "human_anatomy": [
        r"\b(fingers?|thumb|knuckles?|wrist|forearm|elbow|shoulder|knee|ankle|spine|jaw|neck|collarbone)\b",
        r"\b(anatomy|proportion|joint|ligament|tendon|silhouette of the body)\b",
        r"(five|four)\s+fingers",
        r"no\s+(extra|sixth|merged|fused|missing)\s+(finger|limb|arm|hand)",
    ],
    "human_clothes": [
        r"\b(robe|coat|qipao|cheongsam|jacket|shirt|dress|trousers|skirt|cloak|armour|armor|uniform|greatcoat)\b",
        r"\b(fabric|silk|wool|linen|cotton|leather|hem|seam|stitch|lapel|cuff|collar|weave)\b",
        r"(soaked|wet|heavy|clinging|drapes|hangs)\b[^.]{0,40}\b(cloth|fabric|silk|coat|robe|dress)\b",
    ],
    "human_identity": [
        r"same\s+(face|person|man|woman|identity|features)",
        r"(identity|identities)\s+(never|does not|do not)\s+(change|drift|swap|shift)",
        r"\b(scar|mole|birthmark|tattoo|beard|stubble|freckle|broken nose)\b",
        r"(face|features)\s+(stays?|remains?|unchanged|identical)",
    ],
    # --- VBench-2.0 · controllability ------------------------------------
    "dynamic_spatial": [
        r"(distance|gap)\s+(closes|narrows|widens|opens|shrinks|grows|collapses)",
        r"\b(closer|further apart|apart|toward each other|away from each other)\b",
        r"(\d+|one|two|three|four|five)\s*(metres?|meters?|paces?)\s*(to|into|down to|from|apart)",
    ],
    "dynamic_attribute": [
        r"\b(wet|soaked|dripping|damp|drying|steaming)\b",
        r"(hair|sleeve|ribbon|sash|cloth|hem|coat tail)\s+(swings?|lifts?|settles?|clings?|trails?|whips?)",
        r"(light|glow|shadow)\s+(moves?|sweeps?|slides?|crosses?|creeps?)",
    ],
    "motion_order": [
        r"\b(first|then|after that|before|finally|last)\b",
        r"\b(one|two|three|four|five)[:.]\s",
        r"(in this order|in that order|sequence is fixed|order never changes)",
        r"\b(event|beat)\s+(one|two|three|four|five)",
    ],
    "human_interaction": [
        r"\b(catches?|grips?|grabs?|holds?|releases?|pushes?|pulls?|shoves?|embraces?|slaps?|blocks?)\b",
        r"\b(contact|impact|collision|force|recoil|reaction|resistance)\b",
        r"(his|her|their)\s+(hand|palm|fist|arm|shoulder)\s+(meets?|hits?|lands?|presses?|closes?)",
    ],
    "complex_landscape": [
        r"\b(foreground|midground|middle ground|background|depth)\b",
        r"(recedes|layers?|layered|vanishing point|horizon line)",
        r"\b(distant|far|near|beyond)\b[^.]{0,40}\b(hills?|mountains?|sea|sky|city|roofs?|shore)\b",
    ],
    "complex_plot": [
        r"\b(event|beat|turn|reversal|reveal|payoff)\b",
        r"(because|so that|which makes|as a result|causes|forces|drives)",
        r"(setup|escalat|climax|resolution|consequence)",
    ],
    "camera_motion": [
        r"\b(camera|lens|dolly|track|truck|crane|pan|tilt|zoom|handheld|gimbal|steadicam)\b",
        r"\b(wide|medium|close[- ]up|extreme close|over[- ]the[- ]shoulder|low angle|high angle|aerial|profile)\b",
        r"(push(es)? in|pull(s)? back|follows?|orbits?|arcs?|tracks?)",
    ],
    "composition": [
        r"\b(framing|composition|rule of thirds|centre|center|symmetr|negative space)\b",
        r"\b(two[- ]shot|single|close[- ]up|wide shot|medium shot|profile|silhouette)\b",
        r"(occupies|fills|sits in|placed in|anchored in)\s+(the\s+)?(left|right|centre|center|upper|lower)\s+(third|half|frame)",
    ],
    "diversity": [
        r"(no two|never two)\s+(consecutive|adjacent)",
        r"\b(varied|varying|different framing|changes? framing|alternates?)\b",
        r"(each|every)\s+(shot|setup|passage)\s+(uses|has|gets)\s+a\s+(different|distinct)",
    ],
    # --- VBench-2.0 · physics --------------------------------------------
    "mechanics": [
        r"\b(gravity|weight|inertia|momentum|recoil|reaction force|trajectory|parabol)\b",
        r"(falls?|drops?|descends?|lands?|settles?)\b[^.]{0,40}\b(down|ground|floor|deck)\b",
        r"(expands?|bursts?|blows?)\s+(outward|out|away)",
        r"(up and out|upward then down|rises? then falls?)",
    ],
    "material": [
        r"\b(grain|fibre|fiber|wood|timber|stone|metal|glass|water|silk|leather|plaster|canvas)\b",
        r"(splits?|shatters?|cracks?|buckles?|tears?|bends?|dents?|splinters?)\b",
        r"(along|against)\s+(the\s+)?(grain|seam|joint|edge|weave)",
    ],
    "thermotics": [
        r"\b(heat|flame|fire|steam|vapour|vapor|smoke|ember|spark)\b",
        r"(rises?|curls?|billows?|dissipates?|spreads?)\b[^.]{0,40}\b(up|upward|outward)\b",
        r"(glow|warmth|temperature)\s+(spreads?|bleeds?|falls?|drops?|blooms?)",
    ],
    "multi_view": [
        r"multi[- ]view",
        r"(every|each)\s+(cut|setup|angle)\s+(keeps|holds|preserves|carries)",
        r"(anchor|anchors)\s+(carry|hold|persist|survive)",
        r"(same|identical)\s+(space|layout|geometry|room)\s+(from|in)\s+(every|all)",
    ],
    # --- VBench-2.0 · commonsense ----------------------------------------
    "motion_rationality": [
        r"(never|does not|no|nothing)\s+(floats?|floating|hovers?|hovering|slides?|drifts?)",
        r"(physically|plausible|believable|realistic)\s+(possible|consistent|motion)",
        r"(obeys?|respects?|follows?)\s+(gravity|physics|weight)",
        r"(cannot|does not)\s+(accelerate|change direction)\s+(without|unless)",
    ],
    "instance_preservation": [
        r"(never|does not|no)\s+(duplicates?|duplicating|clones?|cloning|multiplies|multiplying)",
        r"(one|single|same)\s+(umbrella|sword|blade|object|instance|prop|knife|gun)\b[^.]{0,60}\b(throughout|for the whole|in every|never changes hand)",
        r"(stays?|remains?)\s+(broken|shattered|whole|intact|single)",
        r"stays?\s+the\s+same\s+(size|shape|colour|color|count|number)",
        r"(does not|never)\s+(respawn|regrow|reappear|reset|heal|reassemble)",
    ],
}

# High-weight dimensions per type. A miss here is a warning, a miss elsewhere
# is only reported. Weights are heuristics -- see references/vbench-map.md.
TYPE_WEIGHTS = {
    "dialogue": ["human_anatomy", "human_clothes", "human_identity", "spatial_relationship",
                 "dynamic_spatial", "motion_order", "human_interaction", "complex_plot",
                 "multi_view", "instance_preservation"],
    "action": ["subject_consistency", "motion_smoothness", "dynamic_degree", "multiple_objects",
               "human_action", "motion_order", "mechanics", "material", "multi_view",
               "motion_rationality", "instance_preservation"],
    "disaster": ["background_consistency", "dynamic_degree", "scene", "mechanics", "material",
                 "instance_preservation", "motion_rationality"],
    "atmosphere": ["aesthetic_quality", "imaging_quality", "temporal_flickering", "composition",
                   "color", "appearance_style"],
    "product": ["subject_consistency", "object_class", "color", "imaging_quality",
                "instance_preservation"],
}

FORBIDDEN = [
    (r"\blike\s+(a|an|the|it)\b", "analogy 'like' - confirm it is not a visual metaphor"),
    (r"\bas\s+if\b", "analogy 'as if'"),
    (r"\bsimilar\s+to\b", "analogy 'similar to'"),
]

# Descriptors no camera, microphone or light meter can detect. A warning, not a
# ban: "cinematic" as a style anchor is fine once something measurable backs it
# within the same sentence.
#
# Provenance note (2026-11-15): flagging "cinematic" is OUR stricter rule, not
# an official one. The official base-en.txt opens its own cases with
# "Live-action, cinematic, ...", while the official SKILL.md tips advise
# replacing such words with concrete detail. The two official files disagree,
# so we keep the warning but exempt the official phrasing (see 6b below).
DETECTABLE = re.compile(
    r"\b(\d+\s*mm|f/\d(\.\d)?|large[- ]format|anamorphic|film stock|kodak|vision3|"
    r"5219|5207|grain|ratio|kelvin|\d{4}\s*k\b|colou?r temperature|key light|"
    r"texture|tonal|shutter|fps)\b",
    re.IGNORECASE,
)
EMPTY = [
    (r"\bcinematic\b", "cinematic"),
    (r"\bepic\b", "epic"),
    (r"\bmasterpiece\b", "masterpiece"),
    (r"\bbest quality\b", "best quality"),
    (r"\b8k\b", "8K"),
    (r"\bultra[- ]detailed\b", "ultra-detailed"),
    (r"\bhigh quality\b", "high quality"),
    (r"电影感", "电影感"),
    (r"高级感", "高级感"),
    (r"氛围感", "氛围感"),
    (r"史诗感", "史诗感"),
    (r"大片感", "大片感"),
]

# Agnes official "prompt suggestions": six description categories, in this
# order. These are COVERAGE PROBES, not an order parser -- a miss means "no
# phrasing this script knows", not "the category is absent". See the NOTE line
# in the output and references/official-format.md for the actual rule.
OFFICIAL_SIX = [
    ("subject_scene", [
        r"\b(?:woman|man|girl|boy|baker|captain|cat|ship|bowl|bottle|character|subject)\b",
        r"\b(?:alley|street|room|bridge|shop|bakery|field|forest|table|window|counter|deck)\b",
        r"\[shot 1\]",
    ]),
    ("action_change", [
        r"\b(?:moves?|turns?|lifts?|falls?|pushes?|pulls?|walks?|rises?|opens?|steps?|slides?|places?|sets?|strikes?|lands?|rolls?|folds?|leans?|staggers?|explodes?|bursts?|collapses?|cuts?)\b",
        r"\b(?:then|after that|finally|begins?|starts?)\b",
    ]),
    ("camera_language", [
        r"\b(?:static shot|push(?:es)? in|pull(?:s)? out|tracking shot|pan(?:s)? (?:left|right)|tilt|truck|zoom|arc shot|pov|medium[- ]wide|medium shot|close[- ]up|wide shot|camera cuts|shot cuts)\b",
        r"\b(?:with (?:small|large) amplitude|at (?:slow|fast) speed)\b",
    ]),
    ("visual_style", [
        r"\b(?:light|lighting|lightsource|kelvin|\d{4}k|colour|color|palette|texture|grain|halation|film stock|kodak|5219|warm|cold blue|shadow|highlight|teal|cinematic|live-action|photoreal)\b",
    ]),
    ("sound_rhythm", [
        r"\b(?:sound|sounds|hum|rain|footstep|clink|voice|says|audio|music|hiss|rustle|scrape|boom|crackle|silence|beat|tempo)\b",
        r"overall_soundscape\s*:", r"non_diegetic_music\s*:", r"<d>",
    ]),
    ("consistency", [
        r"\b(?:stays?|remains?|unchanged|holds? (?:the|at one|constant)|never (?:changes|leaves|duplicates|shrinks)|same|consistent|constant|exactly one|one continuous take)\b",
        r"\bno (?:third|duplicate|insert|subtitle|watermark|compression)\b",
        r"\bwithout (?:a break|stopping|flicker)\b",
    ]),
]

TIMESTAMP = re.compile(r"\b\d{1,2}\s*[-–—]\s*\d{1,2}\s*(s|sec|seconds)\b|\b0\.\d+\s*[-–—]\s*\d+\.\d+\b")
# Protocol form: [Shot 2] At 00:03.500
SHOT = re.compile(r"\[Shot (\d+)\](?:\s*At\s+(\d{2}):(\d{2})\.(\d{3}))?")
DIALOGUE = re.compile(r"[\"“]([^\"”]{1,80})[\"”]")
# Official format REQUIRES English double quotes for visible on-screen text
# (signs, labels, neon). Those are not dialogue, so skip them instead of
# reporting a missing speaker.
SCENE_TEXT = re.compile(r"\b(?:reading|sign|label|neon|banner|lettering|inscription|caption|written)\b",
                        re.IGNORECASE)
CJK = re.compile(r"[\u4e00-\u9fff]")
# Numbered events. No line-start anchor: "Event one, ..." mid-paragraph counts.
EVENT = re.compile(
    r"\b(event|beat)\s+(one|two|three|four|five|six|seven|eight|nine|ten|\d+)\b",
    re.IGNORECASE,
)
CRITERIA = re.compile(
    r"(what must be visible|what the frame must show|visible evidence|must be visible)",
    re.IGNORECASE,
)
# official-format: the prompt body holds the six sections and nothing else.
PARAM_LINE = re.compile(
    r"(?m)^\s*(model|mode|seconds|size|aspect_ratio|seed|first_frame|last_frame|"
    r"images|audios|videos|n)\s*=",
    re.IGNORECASE,
)
MODE_MARKERS = {
    "text": [r"pure text[- ]to[- ]video", r"no reference image", r"no first frame",
             r"no (external|style) asset"],
    # Affirmative phrasings only: "no first frame" belongs to the text-mode
    # declaration and must not satisfy the keyframe check.
    "keyframe": [r"is the first frame", r"supplied (first|last) frame",
                 r"the supplied (image|frame)", r"held exactly as given",
                 r"first frame shows", r"last frame shows"],
    "reference": [r"<picture\s*\d+>", r"<audio\s*\d+>", r"<video\s*\d+>"],
}

# Reference scale bands, in characters. Calibrated on a 2026-11-14 A/B test:
# 2870 chars of H3 fields beat 4259 chars of six sections at 12 s, so the old
# 15k-23k band was wrong. n=1, but the direction is unambiguous.
BANDS = ((6, 1200, 3000), (12, 2500, 5000), (30, 5000, 9000))

# Repeated-word detector. Length alone says nothing about redundancy, so the
# lint separates the two: SCALE reports "outside the usual range", REPEAT
# reports actual duplicated wording. Only REPEAT justifies cutting text.
REPEAT_N = 7


def repeated_phrases(text: str, n: int = REPEAT_N):
    """Verbatim n-word shingles that occur more than once, prose only."""
    words = re.findall(r"[a-z0-9']+", text.lower())
    counts = {}
    for i in range(len(words) - n + 1):
        g = " ".join(words[i:i + n])
        counts[g] = counts.get(g, 0) + 1
    return sorted(((g, c) for g, c in counts.items() if c > 1),
                  key=lambda x: (-x[1], x[0]))


# Extra room for the three structural fields only reference mode has:
# subject_definitions (one line per subject), summary (1-2 sentences) and
# retention_analysis (one line per subject). Measured on a four-subject
# prompt, those three come to ~1.7k chars; 1.1k is the floor for a prompt
# that defines even one subject properly, so allow the floor rather than the
# average -- trimming structural fields to hit a prose band is not a fix.
REF_OVERHEAD = 1100


def band_for(seconds: float) -> tuple:
    """Interpolate between the calibrated bands instead of rounding up.

    Anchors were measured at 6s / 12s / 30s. Rounding a 8s prompt up to the
    12s band made every mid-length prompt look under-written, so interpolate.
    """
    pts = sorted(BANDS)
    if seconds <= pts[0][0]:
        return pts[0][1], pts[0][2]
    if seconds >= pts[-1][0]:
        return pts[-1][1], pts[-1][2]
    for (s1, lo1, hi1), (s2, lo2, hi2) in zip(pts, pts[1:]):
        if s1 <= seconds <= s2:
            f = (seconds - s1) / (s2 - s1)
            return int(lo1 + f * (lo2 - lo1)), int(hi1 + f * (hi2 - hi1))
    return pts[-1][1], pts[-1][2]


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("path")
    ap.add_argument("--seconds", type=float, default=12)
    ap.add_argument("--type", default="action",
                    help="one type or a comma-separated mix, e.g. action,dialogue")
    ap.add_argument("--mode", default=None, choices=["text", "keyframe", "reference"],
                    help="also check the declaration this mode requires")
    ap.add_argument("--format", default="h3", choices=["h3", "six", "auto"],
                    help="structure to check: h3 fields (default), six sections, or auto-detect")
    ap.add_argument("--json", action="store_true")
    ap.add_argument("--explain", action="store_true",
                    help="print per-dimension probe hit counts")
    args = ap.parse_args()

    types = [t.strip() for t in args.type.split(",") if t.strip()]
    unknown = [t for t in types if t not in TYPE_WEIGHTS]
    if unknown:
        ap.error(f"unknown type(s) {unknown}; choose from {list(TYPE_WEIGHTS)}")

    text = open(args.path, encoding="utf-8").read()
    low = text.lower()
    hard, warn = [], []

    # 1 structure ----------------------------------------------------------
    fmt = args.format
    if fmt == "auto":
        fmt = "six" if re.search(r"(?m)^1\. SUBJECT & SCENE\s*$", text) else "h3"

    if fmt == "six":
        found = [s for s in SECTIONS if re.search(r"(?m)^" + re.escape(s) + r"\s*$", text)]
        missing = [s for s in SECTIONS if s not in found]
        if missing:
            hard.append(f"missing sections: {missing}")
            for s in missing:
                core = s.split(". ", 1)[1]
                if re.search(r"(?i)\b" + re.escape(core) + r"\b", text):
                    warn.append(f"'{core}' appears but not as the exact header '{s}' "
                                "(check the period, capitalisation and '&')")
        order = [SECTIONS.index(s) for s in found]
        if order != sorted(order):
            hard.append("sections out of order")
    else:
        positions = []
        for name in dict.fromkeys(H3_BASE + H3_REF):
            m = re.search(r"(?m)^" + name + r"\s*:", text)
            if m:
                positions.append((m.start(), name))
        positions.sort()
        names = [n for _, n in positions]
        required = H3_REF if "subject_definitions" in names else H3_BASE
        missing = [n for n in required if n not in names]
        if missing:
            hard.append(f"missing H3 field(s): {missing}")
        present = [n for n in required if n in names]
        if names != present:
            hard.append(f"H3 fields out of order: found {names}, expected {present}")
        m = re.search(r"(?m)^non_diegetic_music\s*:\s*(.*)$", text)
        if m and not m.group(1).strip():
            warn.append("non_diegetic_music is empty; write N/A when you want no score")

    # 1a2 dangling subject definitions (reference mode) --------------------
    # A <Subject N> that is defined but never used in the description is a
    # dead reference: the material is uploaded, described in the metadata
    # fields, and then never given a role in the text that actually drives
    # the generation. The official rule requires every material to appear
    # with its purpose in the prompt body.
    if "subject_definitions" in text:
        defined = sorted(set(re.findall(r"(?m)^<(Subject \d+)>", text)))
        m_desc = re.search(
            r"(?ms)^detailed_description\s*:(.*?)(?=^(?:overall_soundscape|non_diegetic_music)\s*:|\Z)",
            text,
        )
        scope_desc = m_desc.group(1).lower() if m_desc else text.lower()
        dangling = [s for s in defined if s.lower() not in scope_desc]
        if dangling:
            warn.append("subject(s) defined but never referenced in detailed_description: "
                        + ", ".join(dangling)
                        + " (the material has no role in the generated text)")

    # 1b parameter lines inside the body ----------------------------------
    params = sorted({p.lower() for p in PARAM_LINE.findall(text)})
    if params:
        hard.append(f"parameter line(s) inside the prompt body: {params}; "
                    "the body holds only the six sections, params go beside it")

    # 1c mode declaration --------------------------------------------------
    if args.mode:
        if fmt == "six":
            sec1 = re.search(
                r"(?ms)^" + re.escape(SECTIONS[0]) + r"\s*$(.*?)(?=^" + re.escape(SECTIONS[1]) + r"|\Z)",
                text,
            )
            scope = sec1.group(1) if sec1 else text
            markers = MODE_MARKERS[args.mode]
            if not any(re.search(p, scope, re.IGNORECASE) for p in markers):
                hard.append(f"mode '{args.mode}' but section 1 lacks its declaration "
                            f"(expected one of: {', '.join(markers)})")
        elif args.mode == "text":
            # T2VA is implied by the three fields themselves. A pure-text
            # prompt must NOT contain media placeholders, though.
            if re.search(r"<(?:Picture|Video|Audio)\s*\d+>", text, re.IGNORECASE):
                hard.append("mode 'text' but media placeholders found; use keyframe or reference")
        elif args.mode == "keyframe":
            if not re.search(r"aligns with the|is fully referenced", text, re.IGNORECASE):
                hard.append("mode 'keyframe' but no alignment instruction found")
        else:  # reference
            if "subject_definitions" not in text:
                hard.append("mode 'reference' requires the six-field structure")

    # 2 timestamps --------------------------------------------------------
    ts = TIMESTAMP.findall(text)
    if ts:
        warn.append(f"range-style timestamps found ({len(ts)}); use the protocol form "
                    "'[Shot 2] At 00:03.500' instead of '0-2s'")

    # 2b shot numbering ---------------------------------------------------
    # Shot markers live in the description field. Two other places quote the
    # same token without being markers: the keyframe alignment instruction
    # ("(from [Shot 1])") and retention_analysis ("(appears in [Shot 1])").
    # Counting them made every keyframe prompt report "[1, 1]" and every
    # reference prompt report "[1, 1, 1, 1, 1]".
    scan = re.sub(r"(?m)^(?:For the target video|How the reference pictures align).*$", "", text)
    m_desc = re.search(
        r"(?ms)^(?:integrated_multimodal_description|detailed_description)\s*:(.*?)"
        r"(?=^(?:overall_soundscape|non_diegetic_music)\s*:|\Z)",
        scan,
    )
    if m_desc:
        scan = m_desc.group(1)
    shots = SHOT.findall(scan)
    if shots:
        nums = [int(n) for n, *_ in shots]
        if nums != list(range(1, len(nums) + 1)):
            warn.append(f"shot numbers are not 1..N in order: {nums}")
        if shots[0][1]:
            warn.append("[Shot 1] must not carry a timestamp; it is the start of the video")
        stamps = [
            int(mm) * 60 + int(ss) + int(ms) / 1000
            for _, mm, ss, ms in shots
            if mm
        ]
        if len(stamps) >= 2 and stamps != sorted(stamps):
            hard.append("shot timestamps are not strictly increasing")

    # 2c repeated wording (prose field only) --------------------------------
    # Structural fields legitimately repeat labels; prose should not repeat
    # itself. Scan only the description field so "(appears in [Shot 1])" does
    # not count as redundancy.
    prose = m_desc.group(1) if m_desc else text
    repeats = repeated_phrases(prose)

    # 3 scale -------------------------------------------------------------
    chars = len(text)
    words = len(text.split())
    paras = len([p for p in text.split("\n\n") if p.strip()])
    lo, hi = band_for(args.seconds)
    # Reference mode (Ref2VA) carries three structural fields the T2VA band
    # never counted: subject_definitions, summary and retention_analysis.
    # The band was calibrated on three-field prompts, so add a fixed allowance
    # rather than treating those fields as prose to be trimmed.
    if "subject_definitions" in text:
        lo += REF_OVERHEAD
        hi += REF_OVERHEAD
    if chars < lo:
        warn.append(f"{chars} chars is below the {lo}-{hi} band for {args.seconds:g}s: "
                    "check whether a criterion is missing, not whether to pad")
    elif chars > hi:
        warn.append(f"{chars} chars exceeds the {lo}-{hi} band for {args.seconds:g}s. "
                    "The band is a diagnostic, not a budget: cut duplicated wording "
                    "(see REPEAT), never visible criteria (references/compression.md)")
    cjk_ratio = len(CJK.findall(text)) / max(chars, 1)
    if cjk_ratio > 0.05:
        warn.append(f"{cjk_ratio:.0%} CJK characters: the char band was calibrated on English, "
                    "so it will read low for a Chinese prompt")

    # 4 numbered-event density (six-section format only) ------------------
    events = len(EVENT.findall(text)) if fmt == "six" else 0
    criteria = len(CRITERIA.findall(text)) if fmt == "six" else 0
    per_sec = events / args.seconds if args.seconds else 0
    if fmt == "six" and events and per_sec > 0.9:
        warn.append(f"{events} numbered events in {args.seconds:g}s ({per_sec:.2f}/s); "
                    "12s usually holds 3-5 numbered events")
    if fmt == "six" and events and criteria < events:
        hard.append(f"{events} numbered events but only {criteria} visible-evidence blocks")

    # 5 dialogue attribution ---------------------------------------------
    quotes = list(DIALOGUE.finditer(text))
    unattributed = []
    checked = 0
    for m in quotes:
        before = text[max(0, m.start() - 60): m.start()]
        if SCENE_TEXT.search(before):
            continue
        checked += 1
        window = text[max(0, m.start() - 140): m.end() + 140].lower()
        if not re.search(r"\bs\d\b|\bhe\b|\bshe\b|\bman\b|\bwoman\b|\bboy\b|\bgirl\b", window):
            unattributed.append(m.group(1))
    if checked and len(unattributed) == checked:
        warn.append("quoted lines found but no speaker attribution within 140 chars")

    # 6 forbidden analogies ----------------------------------------------
    # "sounds like a room" is an audio description, not a visual metaphor,
    # so skip 'like' when a hearing verb sits just before it.
    AUDIBLE = re.compile(r"\b(sound|sounds|sounding|audio|hear|hears|heard|acoustic|voice)\b")
    for pat, label in FORBIDDEN:
        for m in re.finditer(pat, low):
            if AUDIBLE.search(low[max(0, m.start() - 50):m.start()]):
                continue
            warn.append(f"forbidden {label}")
            break

    # 6b empty descriptors ------------------------------------------------
    empty_hits = set()
    for pat, label in EMPTY:
        for m in re.finditer(pat, low):
            window = low[max(0, m.start() - 120): m.end() + 120]
            if DETECTABLE.search(window):
                continue
            # Official base-en.txt case phrasing; not a bare style word.
            if label == "cinematic" and re.search(r"live-action,\s*cinematic", window):
                continue
            empty_hits.add(label)
            break
    empty_hits = sorted(empty_hits)
    if empty_hits:
        warn.append(f"empty descriptors {empty_hits}: back each one with something a camera, "
                    "mic or light meter can detect (lens, ratio, colour temperature, film stock)")

    # 6c official six-item coverage (Agnes docs) -------------------------
    official_missing = [label for label, pats in OFFICIAL_SIX
                        if not any(re.search(pat, low) for pat in pats)]
    official_covered = len(OFFICIAL_SIX) - len(official_missing)
    if official_missing:
        warn.append("official six-item order missing " + ", ".join(official_missing)
                    + " (probe only; read the text before rewriting)")

    # 7 VBench coverage ---------------------------------------------------
    covered, strong, missing_dims, detail = [], [], [], {}
    for dim, probes in VBENCH.items():
        hits = sum(1 for p in probes if re.search(p, low))
        detail[dim] = (hits, len(probes))
        if hits >= 1:
            covered.append(dim)
        else:
            missing_dims.append(dim)
        if hits >= 2:
            strong.append(dim)

    weighted = []
    for t in types:
        for d in TYPE_WEIGHTS[t]:
            if d not in weighted:
                weighted.append(d)
    weighted_missing = [d for d in weighted if d in missing_dims]
    if weighted_missing:
        warn.append(f"high-weight VBench dims uncovered for type '{args.type}': {weighted_missing}")

    other_missing = [d for d in missing_dims if d not in weighted]

    report = {
        "path": args.path,
        "seconds": args.seconds,
        "type": args.type,
        "mode": args.mode,
        "chars": chars,
        "words": words,
        "paragraphs": paras,
        "cjk_ratio": round(cjk_ratio, 3),
        "sections_found": len(found) if fmt == "six" else None,
        "format": fmt,
        "events": events,
        "criteria_blocks": criteria,
        "shots": len(shots),
        "vbench_covered": f"{len(covered)}/{len(VBENCH)}",
        "vbench_strong": f"{len(strong)}/{len(VBENCH)}",
        "vbench_missing_weighted": weighted_missing,
        "vbench_missing_other": other_missing,
        "hard_failures": hard,
        "warnings": warn,
        "empty_descriptors": empty_hits,
        "repeated_phrases": [g for g, _ in repeats[:5]],
        "official_six_covered": f"{official_covered}/{len(OFFICIAL_SIX)}",
        "official_six_missing": official_missing,
    }

    if args.json:
        if args.explain:
            report["probe_detail"] = {k: f"{v[0]}/{v[1]}" for k, v in detail.items()}
        print(json.dumps(report, ensure_ascii=False, indent=2))
    else:
        print(f"FILE      {args.path}")
        print(f"SCALE     {chars} chars / {words} words / {paras} paras")
        if fmt == "six":
            print(f"FORMAT    six sections ({len(found)}/6)")
            print(f"EVENTS    {events} numbered in {args.seconds:g}s  ({per_sec:.2f}/s)")
            print(f"CRITERIA  {criteria} visible-evidence blocks")
        else:
            print(f"FORMAT    h3 fields ({len(present)}/{len(required)})")
        if args.mode:
            print(f"MODE      {args.mode} (declaration checked)")
        if shots:
            print(f"SHOTS     {len(shots)} [Shot N] markers")
        if repeats:
            print(f"REPEAT    {len(repeats)} repeated phrase(s); delete these first: "
                  + " | ".join(g for g, _ in repeats[:3]))
        else:
            print("REPEAT    none")
        print(f"OFFICIAL  {official_covered}/{len(OFFICIAL_SIX)} official items"
              + (f" | missing: {', '.join(official_missing)}" if official_missing else ""))
        print(f"VBENCH    {len(covered)}/{len(VBENCH)} covered, {len(strong)}/{len(VBENCH)} strong")
        if weighted_missing:
            print(f"WEIGHTED  missing: {', '.join(weighted_missing)}")
        if other_missing:
            print(f"OTHER     missing: {', '.join(other_missing)}")
        if args.explain:
            print("PROBES    " + "  ".join(f"{k}={v[0]}/{v[1]}" for k, v in detail.items()))
        for h in hard:
            print(f"FAIL      {h}")
        for w in warn:
            print(f"WARN      {w}")
        print("NOTE      probe coverage is indicative: a miss means no known phrasing, "
              "not an unwritten dimension")
        print("RESULT    " + ("FAIL" if hard else ("WARN" if warn else "PASS")))

    return 2 if hard else (1 if warn else 0)


if __name__ == "__main__":
    sys.exit(main())
