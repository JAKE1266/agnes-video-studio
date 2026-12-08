/** Tests for the music-MV module: lyric parsing, normalization, request build. */
import assert from 'node:assert/strict'
import { parseLyrics, normalizeMVStoryboard, buildMVRequest } from '../lib/music-mv.js'

let n = 0
function test(name, fn) {
  try { fn(); console.log(`ok   ${name}`); n++ }
  catch (e) { console.error(`FAIL ${name}\n     ${e.stack}`); process.exitCode = 1 }
}

/* ---------------- lyric parsing ---------------- */
test('parseLyrics handles LRC bracket format', () => {
  const r = parseLyrics('[00:00.00]作词 : 某\n[00:03.00]第一句\n[00:10.50]第二句\n[01:02.25]第三句')
  assert.equal(r.timed, true)
  assert.equal(r.segments.length, 3, 'metadata line must be skipped')
  assert.equal(r.segments[0].text, '第一句')
  assert.equal(r.segments[0].start, 3)
  assert.equal(r.segments[0].end, 10.5, 'end = next start')
  assert.equal(r.segments[2].start, 62.25)
  assert.equal(r.segments[2].end, null, 'last has no end')
})

test('parseLyrics handles plain "mm:ss text" without brackets', () => {
  const r = parseLyrics('00:12 第一句\n00:20.5 第二句')
  assert.equal(r.timed, true)
  assert.equal(r.segments.length, 2)
  assert.equal(r.segments[0].start, 12)
  assert.equal(r.segments[1].start, 20.5)
})

test('parseLyrics falls back to uniform for plain text', () => {
  const r = parseLyrics('第一句\n第二句\n第三句')
  assert.equal(r.timed, false)
  assert.equal(r.segments.length, 3)
  assert.equal(r.segments[0].start, null)
})

test('parseLyrics sorts out-of-order LRC', () => {
  const r = parseLyrics('[00:20.00]第二\n[00:05.00]第一')
  assert.equal(r.segments[0].text, '第一')
  assert.equal(r.segments[0].start, 5)
  assert.equal(r.segments[0].end, 20)
})

test('parseLyrics skips empty lines', () => {
  const r = parseLyrics('[00:01.00]\n\n[00:02.00]有内容\n   \n')
  assert.equal(r.segments.length, 1)
})

/* ---------------- normalization ---------------- */
const RAW = {
  title: '测试MV',
  bpm: 128,
  sections: ['主歌', '副歌'],
  shots: [
    { n: 1, prompt: '镜头一内容', seconds: '3', transition: 'hard_cut', beat_position: '1.1', section: '主歌' },
    { n: 2, prompt: '镜头二内容', seconds: '99', transition: 'unknown_type' },
    { n: 3, prompt: '   ' },
  ],
}

test('normalizeMVStoryboard clamps seconds and keeps music fields', () => {
  const r = normalizeMVStoryboard(RAW, { maxShots: 20, duration: 60 })
  assert.equal(r.title, '测试MV')
  assert.equal(r.bpm, 128)
  assert.deepEqual(r.sections, ['主歌', '副歌'])
  assert.equal(r.shots.length, 2, 'empty prompt shot dropped')
  assert.deepEqual(r.shots.map((s) => s.n), [1, 2])
  assert.equal(r.shots[0].seconds, '4', '3 -> clamped to 4')
  assert.equal(r.shots[1].seconds, '12', '99 -> clamped to 12')
  assert.equal(r.shots[0].transition, 'hard_cut')
  assert.equal(r.shots[1].transition, 'beat_cut', 'unknown transition -> default')
  assert.equal(r.shots[0].beat_position, '1.1')
})

test('normalizeMVStoryboard fills timecodes when duration given', () => {
  const r = normalizeMVStoryboard({ shots: [{ prompt: 'a', seconds: '5' }, { prompt: 'b', seconds: '5' }] }, { duration: 60 })
  assert.equal(r.shots[0].start_time, '00:00.00')
  assert.equal(r.shots[0].end_time, '00:05.00')
  assert.equal(r.shots[1].start_time, '00:05.00')
})

test('normalizeMVStoryboard enforces shotRange on durations', () => {
  const r = normalizeMVStoryboard(
    { shots: [{ prompt: 'a', seconds: '20' }, { prompt: 'b', seconds: '1' }, { prompt: 'c' }] },
    { shotRange: [3, 6] }
  )
  assert.equal(r.shots[0].seconds, '6', 'over-range clamped to max')
  assert.equal(r.shots[1].seconds, '3', 'under-range clamped to min')
  assert.equal(r.shots[2].seconds, '5', 'missing seconds uses range midpoint')
})

test('normalizeMVStoryboard accepts a JSON string with code fence', () => {
  const json = '```json\n{"title":"x","shots":[{"prompt":"a","seconds":"5"}]}\n```'
  const r = normalizeMVStoryboard(json)
  assert.equal(r.title, 'x')
  assert.equal(r.shots.length, 1)
})

test('normalizeMVStoryboard throws on missing/empty shots', () => {
  assert.throws(() => normalizeMVStoryboard({ title: 'x' }), /shots/)
  // Empty shots array fails the same way (no valid shots at all).
  assert.throws(() => normalizeMVStoryboard({ shots: [] }), /shots/)
  assert.throws(() => normalizeMVStoryboard({ shots: [{ prompt: '  ' }] }), /有效镜头/)
})

/* ---------------- request building ---------------- */
test('buildMVRequest includes bpm/duration/style and lyrics', () => {
  const r = buildMVRequest({ lyrics: '第一句\n第二句', bpm: 128, duration: 225, style: 'neon' })
  assert.ok(r.system.includes('JSON'))
  assert.ok(r.messages[0].content.includes('第一句'))
  assert.ok(r.messages[0].content.includes('128'))
  assert.ok(r.messages[0].content.includes('225'))
  assert.ok(r.messages[0].content.includes('neon'))
  assert.ok(r.messages[0].content.includes('均分时间轴'), 'untimed note present')
})

test('buildMVRequest notes when lyrics are timed', () => {
  const r = buildMVRequest({ lyrics: '[00:01.00]a\n[00:05.00]b' })
  assert.ok(r.messages[0].content.includes('已有时间标签'))
})

/* ---------------- sound-field backfill ---------------- */
test('normalizeMVStoryboard backfills missing overall_soundscape / non_diegetic_music', () => {
  const r = normalizeMVStoryboard({
    bpm: 128,
    style: 'neon cyberpunk',
    shots: [{
      prompt: 'integrated_multimodal_description: [Shot 1] Neon.\n1) 主体与场景：S1 站在雨中\n5) 声音与节奏：雨声，远处车流\n6) 一致性：冲锋衣',
      seconds: '5',
    }],
  })
  const p = r.shots[0].prompt
  assert.ok(/overall_soundscape\s*:/.test(p), 'soundscape must be appended')
  assert.ok(/non_diegetic_music\s*:/.test(p), 'music field must be appended')
  // Derived from section 5 where available.
  assert.ok(p.includes('雨声，远处车流'), 'soundscape should reuse section 5')
  // No score was requested => N/A, never fabricate background music.
  assert.ok(/non_diegetic_music:\s*N\/A/.test(p), 'missing score must be N/A, not invented')
})

test('ensureSoundFields fixes a present-but-empty music field', () => {
  const r = normalizeMVStoryboard({
    shots: [{ prompt: 'integrated_multimodal_description: X\nnon_diegetic_music:', seconds: '5' }],
  })
  const p = r.shots[0].prompt
  assert.ok(/non_diegetic_music:\s*N\/A/.test(p), 'empty music field must become N/A')
  assert.equal((p.match(/non_diegetic_music/g) || []).length, 1, 'no duplicate music field')
})

test('soundscape backfill strips <d> dialogue', () => {
  const r = normalizeMVStoryboard({
    shots: [{ prompt: '5) 声音与节奏：雨声，她说：<d>[Chinese] 你好</d>', seconds: '5' }],
  })
  const p = r.shots[0].prompt
  const line = p.match(/overall_soundscape:\s*(.+)/)[1]
  assert.ok(!line.includes('<d>'), 'dialogue must not leak into soundscape')
  assert.ok(line.includes('雨声'))
})

test('normalizeMVStoryboard keeps existing sound fields untouched', () => {
  const r = normalizeMVStoryboard({
    shots: [{
      prompt: 'integrated_multimodal_description: [Shot 1] X\n\noverall_soundscape: 自定义环境声\n\nnon_diegetic_music: 自定义配乐',
      seconds: '5',
    }],
  })
  const p = r.shots[0].prompt
  assert.equal((p.match(/overall_soundscape/g) || []).length, 1, 'must not duplicate')
  assert.ok(p.includes('自定义环境声'))
  assert.ok(p.includes('自定义配乐'))
})

/* ---------------- full-width colon + truncation ---------------- */
test('sound fields with full-width colons are detected (no duplicate append)', () => {
  const r = normalizeMVStoryboard({
    bpm: 128,
    shots: [{
      prompt: 'integrated_multimodal_description: [Shot 1] X\n1) 主体与场景：S1\n\noverall_soundscape：雨声\n\nnon_diegetic_music：128 BPM 合成器',
      seconds: '5',
    }],
  })
  const p = r.shots[0].prompt
  // Full-width colons must count as present → nothing appended.
  assert.equal((p.match(/overall_soundscape/g) || []).length, 1, 'no duplicate soundscape')
  assert.equal((p.match(/non_diegetic_music/g) || []).length, 1, 'no duplicate music')
  assert.ok(p.includes('雨声'))
  assert.ok(p.includes('合成器'))
})

test('extractJson repairs truncated JSON (max_tokens cut)', () => {
  // Simulate a response cut mid-shot: open array + open object, no closers.
  const truncated = '{"title":"截断测试","shots":[{"n":1,"prompt":"镜头一","seconds":"5"},{"n":2,"prompt":"镜头二'
  const r = normalizeMVStoryboard(truncated)
  assert.equal(r.title, '截断测试')
  assert.ok(r.shots.length >= 1, 'at least the complete shot survives')
})

test('extractJson handles prose + fenced JSON', () => {
  const r = normalizeMVStoryboard('好的，结果如下：\n```json\n{"shots":[{"prompt":"a","seconds":"5"}]}\n```\n完成')
  assert.equal(r.shots.length, 1)
})

test('extractJson repairs missing commas between members (real LLM fault)', () => {
  // Verified against a real Agnes response where the model omitted the comma
  // after a shot's prompt value.
  const broken = '{"title":"x","shots":[{"n":1,"prompt":"镜头一"\n"seconds":"5"\n}],"bpm":128}'
  const r = normalizeMVStoryboard(broken)
  assert.equal(r.title, 'x')
  assert.equal(r.shots.length, 1)
  // Sound fields are appended by ensureSoundFields, so check the prefix.
  assert.ok(r.shots[0].prompt.startsWith('镜头一'))
  assert.equal(r.shots[0].seconds, '5')
  assert.equal(r.bpm, 128)
})

test('comma repair does not corrupt valid JSON with colons in keys', () => {
  const valid = '{"title":"a:b","shots":[{"n":1,"prompt":"x: y","seconds":"5"}],"sections":["主歌"]}'
  const r = normalizeMVStoryboard(valid)
  assert.equal(r.title, 'a:b', 'colon inside a string must be preserved')
  assert.ok(r.shots[0].prompt.startsWith('x: y'))
})

test('comma repair handles multiple missing commas', () => {
  const broken = '{"shots":[{"n":1,"prompt":"a"\n"seconds":"5"\n"transition":"hard_cut"\n}],"title":"t"}'
  const r = normalizeMVStoryboard(broken)
  assert.equal(r.shots.length, 1)
  assert.equal(r.shots[0].seconds, '5')
  assert.equal(r.shots[0].transition, 'hard_cut')
  assert.equal(r.title, 't')
})

console.log(`\n${n} passed${process.exitCode ? ', some FAILED' : ', 0 failed'}`)