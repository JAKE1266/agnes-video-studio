/** Tests for shared defensive JSON extraction (LLM fault tolerance). */
import assert from 'node:assert/strict'
import { extractJson, repairJson } from '../lib/json-repair.js'
import { extractJson as extractStoryboard } from '../lib/storyboard.js'

let n = 0
function test(name, fn) {
  try { fn(); console.log(`ok   ${name}`); n++ }
  catch (e) { console.error(`FAIL ${name}\n     ${e.stack}`); process.exitCode = 1 }
}

test('extractJson parses clean and fenced JSON', () => {
  assert.deepEqual(extractJson('{"title":"T","shots":[]}'), { title: 'T', shots: [] })
  assert.deepEqual(extractJson('```json\n{"title":"T","shots":[]}\n```'), { title: 'T', shots: [] })
})

test('extractJson repairs truncated JSON (max_tokens cut)', () => {
  const s = '{"title":"测试","shots":[{"n":1,"prompt":"雨夜跑车","seconds":"5"},{"n":2,"prompt":"城市夜景","seconds"'
  const r = extractJson(s)
  assert.ok(r, 'truncated JSON should be recovered')
  assert.equal(r.title, '测试')
  assert.equal(r.shots.length, 2)
})

test('extractJson repairs missing commas between members', () => {
  const r = extractJson('{"title":"测试" "shots":[{"n":1,"prompt":"雨夜","seconds":"5"}]}')
  assert.equal(r.title, '测试')
  assert.equal(r.shots.length, 1)
})

test('extractJson normalizes full-width colons outside strings', () => {
  const r = extractJson('{"title"："测试","shots":[{"n":1,"prompt":"雨夜：街","seconds":"5"}]}')
  assert.equal(r.title, '测试')
  assert.equal(r.shots[0].prompt, '雨夜：街', 'full-width colon inside a string must be preserved')
})

test('extractJson tolerates spaced colons', () => {
  const r = extractJson('{ "title" : "T", "shots" : [{"n":1,"prompt":"雨夜","seconds":"5"}] }')
  assert.equal(r.title, 'T')
})

test('storyboard extractJson shares the same repair logic', () => {
  const s = '{"title":"测试","shots":[{"n":1,"prompt":"雨夜","seconds"'
  const r = extractStoryboard(s)
  assert.ok(r, 'storyboard must recover truncated JSON')
  assert.equal(r.shots.length, 1)
})

test('repairJson does not corrupt already-valid JSON', () => {
  const s = '{"title":"T","tags":["a","b"],"shots":[{"n":1,"prompt":"雨夜","seconds":"5"}]}'
  assert.deepEqual(JSON.parse(repairJson(s)), JSON.parse(s))
})

test('extractJson repairs a missing comma after a numeric value', () => {
  const r = extractJson('{"shots":[{"n":1"prompt":"雨夜","seconds":"5"}]}')
  assert.equal(r.shots[0].n, 1)
  assert.equal(r.shots[0].prompt, '雨夜')
})

test('extractJson repairs a missing comma after a boolean/null literal', () => {
  for (const text of [
    '{"enabled":true "next":1}',
    '{"enabled":false "next":1}',
    '{"x":null "next":1}',
  ]) {
    const r = extractJson(text)
    assert.ok(r, `should parse: ${text}`)
    assert.equal(r.next, 1)
  }
  // A common real case: truncated JSON containing booleans.
  const t = extractJson('{"title":"x","ok":true,"shots":[{"n":1,"ok":false,"seconds"')
  assert.ok(t, 'truncated JSON with booleans must be recovered')
  assert.equal(t.ok, true)
})

test('repairJson never strips a comma inside a string value', () => {
  // The trailing-comma cleanup must be string-aware; a global regex corrupted
  // prompt text ending in ",]" / ",}".
  const r = extractJson('{"shots":[{"prompt":"hello,]" "seconds":"5"}]}')
  assert.equal(r.shots[0].prompt, 'hello,]')
})

console.log(`\n${n} passed`)
