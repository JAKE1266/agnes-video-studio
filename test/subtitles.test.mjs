/** Subtitle builder tests: dialogue extraction, SRT timing/format/escaping. */
import assert from 'node:assert/strict'
import { extractDialogue, storyToSrt } from '../lib/subtitles.js'

let n = 0
async function test(name, fn) {
  try { await fn(); console.log(`ok   ${name}`); n++ }
  catch (e) { console.error(`FAIL ${name}\n     ${e.stack}`); process.exitCode = 1 }
}

await test('extractDialogue pulls <d> tag text', () => {
  const d = extractDialogue('... says: <d>[Chinese] 你好呀</d> ...')
  assert.deepEqual(d, ['你好呀'])
})

await test('extractDialogue joins multiple tags in order', () => {
  const d = extractDialogue('<d>第一句</d> action <d>第二句</d>')
  assert.deepEqual(d, ['第一句', '第二句'])
})

await test('extractDialogue strips language markers inside the tag', () => {
  const d = extractDialogue('<d>[EN] hello there</d>')
  assert.deepEqual(d, ['hello there'])
})

await test('extractDialogue returns empty for prompts without dialogue', () => {
  assert.deepEqual(extractDialogue('纯画面描述，没有对白'), [])
})

await test('storyToSrt builds sequential cues from shot seconds', () => {
  const srt = storyToSrt({
    shots: [
      { n: 1, seconds: '5', prompt: '<d>你好</d>' },
      { n: 2, seconds: '4', prompt: '<d>再见</d>' },
    ],
  })
  assert.match(srt.text, /1\n00:00:00,000 --> 00:00:05,000\n你好/)
  assert.match(srt.text, /2\n00:00:05,000 --> 00:00:09,000\n再见/)
  assert.equal(srt.cues.length, 2)
})

await test('storyToSrt prefers measured shotDurations over seconds', () => {
  const srt = storyToSrt({
    shots: [
      { n: 1, seconds: '5', prompt: '<d>第一句</d>' },
      { n: 2, seconds: '5', prompt: '<d>第二句</d>' },
    ],
  }, { durations: [4.2, null] })
  assert.match(srt.text, /00:00:00,000 --> 00:00:04,200\n第一句/)
  assert.match(srt.text, /00:00:04,200 --> 00:00:09,200\n第二句/)
})

await test('storyToSrt keeps sub-10ms measured durations distinct from the request', () => {
  // Regression: server.js used to store shotDurations rounded to 2 decimals, so
  // a measured 3.999s became 4.00s and two shots summed to exactly 8,000ms —
  // making the SRT look like it used the requested 4s instead of the probe.
  const srt = storyToSrt({
    shots: [
      { n: 1, seconds: '4', prompt: '<d>你好呀</d>' },
      { n: 2, seconds: '4', prompt: '<d>再见啦</d>' },
    ],
  }, { durations: [3.999, 3.999] })
  assert.match(srt.text, /00:00:00,000 --> 00:00:03,999\n你好呀/)
  assert.match(srt.text, /00:00:03,999 --> 00:00:07,998\n再见啦/)
  assert.ok(!srt.text.includes('00:00:08,000'), '必须保留实测精度,不能塌成请求的整数 4s')
})

await test('storyToSrt rounds milliseconds with carry (no ,1000)', () => {
  // A duration whose fractional part rounds to 1 second must carry into the
  // seconds field, never emit an illegal ",1000" millisecond value.
  const srt = storyToSrt({
    shots: [
      { n: 1, seconds: '5', prompt: '<d>第一句</d>' },
      { n: 2, seconds: '5', prompt: '<d>第二句</d>' },
    ],
  }, { durations: [4.9996, null] })
  assert.match(srt.text, /00:00:00,000 --> 00:00:05,000\n第一句/)
  assert.doesNotMatch(srt.text, /,1000/)
})

await test('music shots: lyrics_segment wins over dialogue and section', () => {
  const srt = storyToSrt({
    shots: [{
      n: 1, seconds: '5', lyrics_segment: '爱在西元前', section: '主歌A',
      prompt: '<d>不应出现</d>',
    }],
  })
  assert.equal(srt.cues.length, 1)
  assert.equal(srt.cues[0].text, '爱在西元前')
})

await test('section name is used when there is no lyric or dialogue', () => {
  const srt = storyToSrt({ shots: [{ n: 1, seconds: '5', prompt: '纯画面', section: '副歌' }] })
  assert.equal(srt.cues[0].text, '副歌')
})

await test('shots without any caption text are skipped (no cue)', () => {
  const srt = storyToSrt({
    shots: [
      { n: 1, seconds: '5', prompt: '纯画面' },
      { n: 2, seconds: '5', prompt: '<d>有台词</d>' },
    ],
  })
  // Skipping must NOT shift the second cue's timing.
  assert.equal(srt.cues.length, 1)
  assert.match(srt.text, /00:00:05,000 --> 00:00:10,000\n有台词/)
})

await test('captions are sanitized (tags stripped, length capped)', () => {
  const srt = storyToSrt({
    shots: [{ n: 1, seconds: '5', lyrics_segment: `<d>标签</d>   多    空格 ${'x'.repeat(100)}` }],
  })
  const c = srt.cues[0].text
  assert.ok(!c.includes('<d>'))
  assert.ok(!/\s{2,}/.test(c))
  assert.ok(c.length <= 60, `caption too long: ${c.length}`)
})

await test('timestamps roll over minutes and hours correctly', () => {
  const srt = storyToSrt({
    shots: [
      { n: 1, seconds: '12', prompt: '<d>a</d>' },
      { n: 2, seconds: '12', prompt: '<d>b</d>' },
      { n: 3, seconds: '12', prompt: '<d>c</d>' },
      { n: 4, seconds: '12', prompt: '<d>d</d>' },
      { n: 5, seconds: '12', prompt: '<d>e</d>' },
      { n: 6, seconds: '12', prompt: '<d>f</d>' }, // cumulative 366s
    ],
  }, { durations: [61, 61, 61, 61, 61, 61] }) // shot 2 starts at 1:01
  assert.match(srt.text, /00:01:01,000 --> 00:02:02,000\nb/)
})

await test('empty story produces empty SRT text', () => {
  const srt = storyToSrt({ shots: [] })
  assert.equal(srt.text, '')
  assert.equal(srt.cues.length, 0)
})

console.log(`\n${n} passed${process.exitCode ? ', some FAILED' : ', 0 failed'}`)
