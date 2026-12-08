/** Tests for the bundled agnes-video-prompt v0.32.4 rule integration. */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { buildOptimizeRequestV32, V32_SYSTEM_PROMPTS, V32_RULE_LABELS } from '../lib/prompt-compiler-v32.js'
import { lintV32 } from '../lib/prompt-lint.js'

let n = 0
function test(name, fn) {
  try { fn(); console.log(`ok   ${name}`); n++ }
  catch (e) { console.error(`FAIL ${name}\n     ${e.stack}`); process.exitCode = 1 }
}

test('v0.32.4 skill files are bundled for both rules', () => {
  const root = path.resolve('skill')
  for (const d of ['agnes-video-prompt-v0.32.4', 'mix-agnes-video-prompt-v0.32.4']) {
    assert.ok(fs.existsSync(path.join(root, d, 'SKILL.md')), `${d}/SKILL.md missing`)
    assert.ok(fs.existsSync(path.join(root, d, 'references', 'template-guide.md')), `${d} guide missing`)
    assert.ok(fs.existsSync(path.join(root, d, 'scripts', 'lint_prompt.py')), `${d} lint script missing`)
  }
  assert.ok(fs.existsSync(path.join(root, 'mix-agnes-video-prompt-v0.32.4', 'assets', 'fused-template.md')), 'mix fused-template missing')
})

test('both rule system prompts encode the v0.32.4 markers', () => {
  assert.match(V32_SYSTEM_PROMPTS['three-part'], /参考素材说明/)
  assert.match(V32_SYSTEM_PROMPTS['three-part'], /核心创意/)
  assert.match(V32_SYSTEM_PROMPTS['three-part'], /画面过程描述/)
  assert.match(V32_SYSTEM_PROMPTS['three-part'], /<Picture N>/)
  assert.match(V32_SYSTEM_PROMPTS['mix'], /全局设定/)
  assert.match(V32_SYSTEM_PROMPTS['mix'], /六维覆盖/)
  assert.match(V32_SYSTEM_PROMPTS['mix'], /正向.*反向/s)
})

test('buildOptimizeRequestV32 selects the right rule and carries mode context', () => {
  const tp = buildOptimizeRequestV32({ idea: '雨夜跑车', rule: 'three-part', mode: 'reference', seconds: '8', aspectRatio: '16:9', images: ['a.png'], audios: ['b.mp3'] })
  assert.equal(tp.system, V32_SYSTEM_PROMPTS['three-part'])
  assert.match(tp.messages[0].content, /官方三段式 v0\.32\.4/)
  assert.match(tp.messages[0].content, /2 张参考图|1 张参考图/)
  assert.match(tp.messages[0].content, /1 段参考音频/)
  const mix = buildOptimizeRequestV32({ idea: 'x', rule: 'mix' })
  assert.equal(mix.system, V32_SYSTEM_PROMPTS['mix'])
  assert.ok(V32_RULE_LABELS['mix'].includes('Mix'))
})

test('lintV32 accepts a well-formed three-part prompt', () => {
  const prompt = `【参考素材说明】<Picture 1> 作为人物参考，锁定红衣。<Audio 1> 作为音乐参考，保留副歌。
【核心创意】8秒，16:9横版。红衣女子在雨夜街道奔跑。写实风格，固定机位。
【画面过程描述】
0-4秒：正向：中景，女子奔跑，霓虹反光，雨声。反向：不要切镜。
4-8秒：正向：特写，女子停下回头。反向：不要换脸。▍连续性约束：红衣不变。▍声音：雨声。不要人声。
{"model":"agnes-video-2.5-flash","mode":"reference","seconds":"8"}`
  const r = lintV32(prompt, { rule: 'three-part', mode: 'reference' })
  assert.equal(r.errors, 0)
  assert.ok(r.issues.every((i) => i.code !== 'MISSING_SECTION'))
})

test('lintV32 flags missing sections as hard errors (not just warnings)', () => {
  const r = lintV32('随便一段文字', { rule: 'three-part' })
  assert.ok(r.issues.some((i) => i.code === 'MISSING_SECTION'))
  assert.equal(r.ok, false, 'missing core sections must fail the lint')
  assert.ok(r.errors > 0, 'missing core sections must be ERROR level')
  const mix = lintV32(`【参考素材说明】无
【核心创意】x
【画面过程描述】正向：a。反向：b。`, { rule: 'mix' })
  assert.ok(mix.issues.some((i) => i.code === 'MISSING_GLOBAL'))
})

console.log(`\n${n} passed`)
