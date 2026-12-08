/** Tests for the agnes-video-prompt skill integration: compiler + linter. */
import assert from 'node:assert/strict'
import { H3_SYSTEM_PROMPT, buildOptimizeRequest } from '../lib/prompt-compiler.js'
import { lintPrompt } from '../lib/prompt-lint.js'

let n = 0
function test(name, fn) {
  try { fn(); console.log(`ok   ${name}`); n++ }
  catch (e) { console.error(`FAIL ${name}\n     ${e.stack}`); process.exitCode = 1 }
}

const GOOD = `integrated_multimodal_description: [Shot 1] Live action, a narrow alley at night in steady rain. S1, a woman in her early thirties in a black coat, stands screen-left facing right, shoulders loose, holding an open umbrella. The rain ripples at her feet come from the rain, not from her. Static Shot, wide, chest height, camera on the alley-mouth side. Warm sodium light from a single streetlamp, high contrast, wet stone reflecting amber. She waits patiently, gaze fixed down the alley, breath visible in the cold air. The umbrella stays open and level throughout.
overall_soundscape: Rain on stone and on the umbrella canopy, a distant downpipe, her quiet breathing.
non_diegetic_music: N/A`

test('system prompt encodes the H3 skill methodology', () => {
  assert.ok(H3_SYSTEM_PROMPT.includes('integrated_multimodal_description'))
  assert.ok(H3_SYSTEM_PROMPT.includes('overall_soundscape'))
  assert.ok(H3_SYSTEM_PROMPT.includes('non_diegetic_music'))
  assert.ok(H3_SYSTEM_PROMPT.includes('六条顺序'))
  assert.ok(H3_SYSTEM_PROMPT.includes('N/A'))
  assert.ok(H3_SYSTEM_PROMPT.includes('<d>'))
})

test('buildOptimizeRequest includes mode context and full body', () => {
  const req = buildOptimizeRequest({
    idea: '雨夜等车', mode: 'keyframe', seconds: '8', aspectRatio: '9:16',
    firstFrame: 'http://x/f.png', images: ['http://x/a.png'],
  })
  assert.equal(req.system, H3_SYSTEM_PROMPT)
  assert.ok(req.messages[0].content.includes('雨夜等车'))
  assert.ok(req.messages[0].content.includes('keyframe'))
  assert.ok(req.messages[0].content.includes('有首帧'))
  assert.ok(req.messages[0].content.includes('9:16'))
  assert.ok(req.maxTokens >= 2000)
})

test('lint accepts a well-formed H3 prompt', () => {
  const r = lintPrompt(GOOD, { seconds: 5 })
  assert.equal(r.errors, 0, JSON.stringify(r.issues))
  assert.equal(r.ok, true)
})

test('lint flags missing fields', () => {
  const r = lintPrompt('[Shot 1] something happens')
  assert.ok(r.issues.some((i) => i.code === 'MISSING_FIELD'))
  assert.ok(r.errors + r.warnings >= 3)
})

test('lint flags wrong field order', () => {
  const bad = GOOD.replace(
    /integrated_multimodal_description: ([\s\S]*?)overall_soundscape:/,
    'overall_soundscape: $1integrated_multimodal_description:'
  )
  const r = lintPrompt(bad, { seconds: 5 })
  assert.ok(r.issues.some((i) => i.code === 'FIELD_ORDER'))
})

test('lint flags parameter line in body', () => {
  const r = lintPrompt(GOOD + '\nmodel=agnes-video-2.5-flash | seconds="5"', { seconds: 5 })
  assert.ok(r.issues.some((i) => i.code === 'PARAM_IN_BODY'))
})

test('lint flags non-monotonic timecodes and bad shot sequence', () => {
  const bad = GOOD.replace('[Shot 1]', '[Shot 2] At 00:05.000, [Shot 3]')
  const r = lintPrompt(bad, { seconds: 5 })
  assert.ok(r.issues.some((i) => i.code === 'SHOT_START'))
  assert.ok(r.issues.some((i) => i.code === 'TIMECODE_RANGE'))
})

test('lint flags unpaired dialogue tags', () => {
  const bad = GOOD.replace('overall_soundscape:', 'She says <d>[Chinese] 你好 overall_soundscape:')
  const r = lintPrompt(bad, { seconds: 5 })
  assert.ok(r.issues.some((i) => i.code === 'DIALOG_TAG'))
})

test('lint flags empty words and similes', () => {
  const bad = GOOD.replace('Live action,', '电影感, like a dream,')
  const r = lintPrompt(bad, { seconds: 5 })
  assert.ok(r.issues.some((i) => i.code === 'EMPTY_WORD'))
  assert.ok(r.issues.some((i) => i.code === 'SIMILE'))
})

test('lint flags empty music field', () => {
  const bad = GOOD.replace('non_diegetic_music: N/A', 'non_diegetic_music:')
  const r = lintPrompt(bad, { seconds: 5 })
  assert.ok(r.issues.some((i) => i.code === 'EMPTY_MUSIC'))
})

test('lint is linear on whitespace-heavy input (no ReDoS) + length cap', () => {
  const t0 = Date.now()
  // Param line on the FIRST line (within scan cap), huge whitespace after it.
  const r = lintPrompt('model=bad\n' + ' '.repeat(200000), { seconds: 5 })
  const elapsed = Date.now() - t0
  assert.ok(elapsed < 1500, `lint took ${elapsed}ms — likely ReDoS`)
  assert.ok(r.issues.some((i) => i.code === 'PARAM_IN_BODY'), 'param line still detected')
  assert.ok(r.issues.some((i) => i.code === 'TRUNCATED'), 'oversized input flagged')
})

console.log(`\n${n} passed${process.exitCode ? ', some FAILED' : ', 0 failed'}`)
