/**
 * Subtitles — build an SRT track from a story's shots and burn it into the
 * merged video with the ffmpeg subtitles filter.
 *
 * Caption text, in priority order per shot:
 *   1. lyrics_segment   (music MV: the lyric line being sung)
 *   2. <d>…</d> dialogue tags inside the H3 prompt
 *   3. section name     (主歌A / 副歌 …)
 * Shots without any of those produce NO cue — burning "镜头 3" over footage
 * would be noise, and a skipped cue keeps the remaining cues' timing valid.
 */

/**
 * Pull dialogue from <d>…</d> tags, stripping language markers like
 * `[Chinese]` / `[EN]`. Returns a (possibly empty) array of lines.
 */
export function extractDialogue(prompt) {
  const out = []
  for (const m of String(prompt ?? '').matchAll(/<d>([\s\S]*?)<\/d>/g)) {
    const t = m[1]
      .replace(/^\s*\[[^\]]*\]\s*/, '')   // leading language marker
      .replace(/\s+/g, ' ')
      .trim()
    if (t) out.push(t)
  }
  return out
}

/** Strip stray tags / markers / extra whitespace, cap on-screen length. */
function sanitizeCaption(t) {
  return String(t ?? '')
    .replace(/<[^>]+>/g, '')
    .replace(/^\s*\[[^\]]*\]\s*/, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 60)
}

function fmtTs(sec) {
  // Round to whole milliseconds FIRST, then split — otherwise a fractional
  // part like 0.9996 rounds to 1000 and yields an illegal "...:04,1000" cue.
  let ms = Math.round(Math.max(0, sec) * 1000)
  const h = Math.floor(ms / 3600000); ms -= h * 3600000
  const m = Math.floor(ms / 60000); ms -= m * 60000
  const s = Math.floor(ms / 1000); ms -= s * 1000
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')},${String(ms).padStart(3, '0')}`
}

function captionFor(shot, idx) {
  const lyr = sanitizeCaption(shot.lyrics_segment)
  if (lyr) return lyr
  const dlg = extractDialogue(shot.prompt).map(sanitizeCaption).filter(Boolean).join(' ')
  if (dlg) return dlg
  const sec = sanitizeCaption(shot.section)
  if (sec) return sec
  return null // no on-screen text for this shot
}

/**
 * Build SRT for a story (or any { shots } object). Timing uses real measured
 * clip durations when provided, falling back to each shot's requested seconds.
 * @returns { text, cues } — cues.length lets callers report "nothing to burn".
 */
export function storyToSrt(story, { durations } = {}) {
  const shots = Array.isArray(story?.shots) ? story.shots : []
  const cues = []
  let t = 0
  shots.forEach((shot, i) => {
    const d = Number(durations?.[i]) > 0.3 ? Number(durations[i]) : (Number(shot.seconds) || 5)
    const start = t
    t += d
    const text = captionFor(shot, i)
    if (!text) return
    cues.push({ start, end: t, text })
  })
  const text = cues
    .map((c, i) => `${i + 1}\n${fmtTs(c.start)} --> ${fmtTs(c.end)}\n${c.text}`)
    .join('\n\n')
  return { text: text ? text + '\n' : '', cues }
}
