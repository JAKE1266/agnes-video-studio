/**
 * Defensive JSON extraction for LLM output.
 *
 * Agnes models occasionally emit JSON with:
 *   - surrounding prose / ```json code fences
 *   - truncated tails (max_tokens cut mid-string)
 *   - missing commas between object members
 *   - full-width colons ("：") instead of ASCII ":"
 *
 * This module extracts and repairs the first JSON object. It is shared by the
 * storyboard and music-MV decomposers so both paths tolerate the same real-world
 * model faults. Commas/colons inside strings are never touched.
 */

/** Return substring from `start` through its matching brace, or the tail if unterminated. */
function balancedSlice(s, start) {
  let depth = 0, inStr = false, esc = false
  for (let i = start; i < s.length; i++) {
    const c = s[i]
    if (inStr) {
      if (esc) esc = false
      else if (c === '\\') esc = true
      else if (c === '"') inStr = false
      continue
    }
    if (c === '"') inStr = true
    else if (c === '{') depth++
    else if (c === '}') {
      depth--
      if (depth === 0) return s.slice(start, i + 1)
    }
  }
  return s.slice(start) // unterminated: let repair close it
}

/** Normalize full-width colons that appear OUTSIDE strings to ASCII ":". */
function normalizeFullwidthColons(s) {
  let out = ''
  let inStr = false, esc = false
  for (const c of s) {
    if (inStr) {
      out += c
      if (esc) esc = false
      else if (c === '\\') esc = true
      else if (c === '"') inStr = false
      continue
    }
    if (c === '"') { inStr = true; out += c; continue }
    out += c === '：' ? ':' : c
  }
  return out
}

/** Insert a comma where the LLM omitted one between object members. */
function insertMissingCommas(s) {
  let out = ''
  let inStr = false, esc = false
  let closedAt = -1      // output index where a value/container just ended
  let afterColon = false // last significant char was ':' (value expected)
  let inNumber = false   // continuing a numeric literal
  const isNumChar = (c) => /[-+0-9.eE]/.test(c)
  for (let i = 0; i < s.length; i++) {
    const c = s[i]
    if (inStr) {
      out += c
      if (esc) esc = false
      else if (c === '\\') esc = true
      else if (c === '"') { inStr = false; closedAt = out.length - 1 }
      continue
    }
    if (c === '"' && closedAt >= 0) {
      // A new string starts while a previous value just closed with no comma.
      out = out.slice(0, closedAt + 1) + ',' + out.slice(closedAt + 1)
      closedAt = -1
      out += c
      inStr = true
      afterColon = false
      continue
    }
    if (inNumber) {
      if (isNumChar(c)) { out += c; closedAt = out.length - 1; continue }
      inNumber = false
    }
    out += c
    if (/\s/.test(c)) continue
    if (c === '"') { inStr = true; afterColon = false; continue }
    if (c === ':') { closedAt = -1; afterColon = true; continue }
    if (c === '}' || c === ']') { closedAt = out.length - 1; afterColon = false; continue }
    if (c === ',') { closedAt = -1; afterColon = false; continue }
    if (afterColon) {
      afterColon = false
      // Consume a complete literal token as ONE value, so the letters of
      // true/false/null aren't mistaken for separate members needing commas.
      const kw = ['true', 'false', 'null'].find((k) => s.startsWith(k, i))
      if (kw) {
        out += s.slice(i + 1, i + kw.length)
        i += kw.length - 1
        closedAt = out.length - 1
        continue
      }
      if (isNumChar(c)) { inNumber = true; closedAt = out.length - 1; continue }
    }
    // Any other significant char after a closed value -> missing comma.
    if (closedAt >= 0) {
      out = out.slice(0, closedAt + 1) + ',' + out.slice(closedAt + 1)
      closedAt = -1
    }
  }
  return out
}

/** Close an unterminated string / arrays / objects and drop trailing commas. */
function closeStructures(s) {
  let out = s
  let inStr = false, esc = false
  for (const c of out) {
    if (inStr) {
      if (esc) esc = false
      else if (c === '\\') esc = true
      else if (c === '"') inStr = false
    } else if (c === '"') inStr = true
  }
  if (inStr) out += '"'

  const stack = []
  inStr = false; esc = false
  for (const c of out) {
    if (inStr) {
      if (esc) esc = false
      else if (c === '\\') esc = true
      else if (c === '"') inStr = false
      continue
    }
    if (c === '"') inStr = true
    else if (c === '{') stack.push('}')
    else if (c === '[') stack.push(']')
    else if (c === '}' || c === ']') stack.pop()
  }
  while (stack.length) out += stack.pop()

  // A truncation can leave a dangling key string: `..."seconds"}` — the string
  // closed but no `:` value followed. Insert `:null` ONLY for strings that are
  // keys (preceded by `{`/`,`) and are immediately followed by a closer. A
  // legitimate value string (preceded by `:`) must be left alone.
  let fixed = ''
  inStr = false; esc = false
  const ctx = []           // container stack: '{' or '['
  let prevSig = ''         // last non-whitespace char before the string
  let stringIsKey = false  // whether current string is an object key
  for (let i = 0; i < out.length; i++) {
    const c = out[i]
    if (inStr) {
      fixed += c
      if (esc) esc = false
      else if (c === '\\') esc = true
      else if (c === '"') {
        inStr = false
        let j = i + 1
        while (j < out.length && /\s/.test(out[j])) j++
        const followedByCloser = j < out.length && (out[j] === '}' || out[j] === ']')
        // A dangling KEY only happens inside an object; an array element
        // followed by ']' is a perfectly valid value.
        if (followedByCloser && stringIsKey) fixed += ':null'
      }
      continue
    }
    if (c === '"') {
      inStr = true
      // A string is a key when the current container is an object and the prior
      // significant char is '{' or ','.
      stringIsKey = ctx[ctx.length - 1] === '{' && (prevSig === '{' || prevSig === ',')
    } else if (!/\s/.test(c)) {
      if (c === '{' || c === '[') ctx.push(c)
      else if (c === '}' || c === ']') ctx.pop()
      prevSig = c
    }
    fixed += c
  }
  out = fixed

  // Drop trailing commas before a closer, but ONLY outside strings — a global
  // regex would corrupt a prompt value ending in ",]" or ",}".
  let cleaned = ''
  inStr = false; esc = false
  for (let i = 0; i < out.length; i++) {
    const c = out[i]
    if (inStr) {
      cleaned += c
      if (esc) esc = false
      else if (c === '\\') esc = true
      else if (c === '"') inStr = false
      continue
    }
    if (c === '"') { inStr = true; cleaned += c; continue }
    if (c === ',') {
      let j = i + 1
      while (j < out.length && /\s/.test(out[j])) j++
      if (j < out.length && (out[j] === '}' || out[j] === ']')) continue // skip trailing comma
    }
    cleaned += c
  }
  return cleaned
}

/** Best-effort repair of malformed LLM JSON. */
export function repairJson(s) {
  return closeStructures(insertMissingCommas(normalizeFullwidthColons(s)))
}

/**
 * Extract the first JSON object from LLM output, tolerating prose, code fences,
 * truncation, missing commas, and full-width colons. Returns null if unparseable.
 */
export function extractJson(text) {
  if (!text) return null
  let s = String(text).trim()
  const fence = s.match(/```(?:json)?\s*([\s\S]*?)```/i)
  if (fence) s = fence[1].trim()
  try { return JSON.parse(s) } catch {}
  const start = s.indexOf('{')
  if (start < 0) return null
  const candidate = balancedSlice(s, start)
  try { return JSON.parse(candidate) } catch {}
  const repaired = repairJson(candidate)
  if (repaired) {
    try { return JSON.parse(repaired) } catch {}
  }
  return null
}
