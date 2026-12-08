/** Tests for the Agnes LLM client (non-stream, SSE streaming, 429, tools, thinking). */
import assert from 'node:assert/strict'
import { AgnesLlmClient } from '../lib/llm-client.js'
import { RateGovernor } from '../lib/breaker.js'
import { KeyPool } from '../lib/keypool.js'

let n = 0
async function atest(name, fn) {
  try { await fn(); console.log(`ok   ${name}`); n++ }
  catch (e) { console.error(`FAIL ${name}\n     ${e.stack}`); process.exitCode = 1 }
}

function makeClient(fetchImpl, model = 'agnes-3.0-flash') {
  let t = 0
  const gov = new RateGovernor({ createIntervalMs: 0, penaltyMs: 60000, pollIntervalMs: 20000, now: () => t, sleep: async () => {}, cb: { enabled: false } })
  const pool = new KeyPool({ keys: ['sk-llm-key-1'], now: () => t })
  const client = new AgnesLlmClient({ keyPool: pool, baseUrl: 'https://api.test', governor: gov, defaultModel: model, fetchImpl })
  return { client, gov, pool }
}
const resp = (body, status = 200) => ({ ok: status >= 200 && status < 300, status, text: async () => JSON.stringify(body) })

await atest('non-streaming chat returns content + usage', async () => {
  let seenBody
  const fetchImpl = async (url, opts) => {
    seenBody = JSON.parse(opts.body)
    return resp({
      choices: [{ message: { role: 'assistant', content: '你好' }, finish_reason: 'stop' }],
      usage: { prompt_tokens: 5, completion_tokens: 3, total_tokens: 8 },
      model: 'agnes-3.0-flash',
    })
  }
  const { client } = makeClient(fetchImpl)
  const r = await client.chat({ messages: [{ role: 'user', content: 'hi' }] })
  assert.equal(r.content, '你好')
  assert.equal(r.usage.total_tokens, 8)
  assert.equal(seenBody.model, 'agnes-3.0-flash')
  assert.equal(seenBody.stream, false)
  assert.equal(r.keyUsed, 'sk-llm...ey-1')
})

await atest('chat preserves tool_calls and tool_call_id across rounds', async () => {
  let seenBody
  const fetchImpl = async (url, opts) => {
    seenBody = JSON.parse(opts.body)
    return resp({ choices: [{ message: { content: 'ok' } }] })
  }
  const { client } = makeClient(fetchImpl)
  const toolCalls = [{ id: 'call_1', type: 'function', function: { name: 'gen', arguments: '{"prompt":"x"}' } }]
  await client.chat({
    messages: [
      { role: 'user', content: 'hi' },
      { role: 'assistant', content: '', tool_calls: toolCalls },
      { role: 'tool', tool_call_id: 'call_1', content: '{"ok":true}' },
    ],
  })
  assert.deepEqual(seenBody.messages[1].tool_calls, toolCalls, 'assistant tool_calls must survive')
  assert.equal(seenBody.messages[2].tool_call_id, 'call_1', 'tool_call_id must survive')
})

await atest('chat sends system / thinking / tools correctly', async () => {
  let seenBody
  const fetchImpl = async (url, opts) => {
    seenBody = JSON.parse(opts.body)
    return resp({ choices: [{ message: { content: 'ok' } }] })
  }
  const { client } = makeClient(fetchImpl, 'agnes-2.5-flash')
  await client.chat({
    system: '你是助手', messages: [{ role: 'user', content: 'hi' }],
    thinking: true, temperature: 0.5, maxTokens: 100,
    tools: [{ type: 'function', function: { name: 'f' } }], toolChoice: 'auto',
  })
  assert.equal(seenBody.messages[0].role, 'system')
  assert.equal(seenBody.chat_template_kwargs.enable_thinking, true)
  assert.equal(seenBody.tools.length, 1)
  assert.equal(seenBody.tool_choice, 'auto')
  assert.equal(seenBody.max_tokens, 100)
})

await atest('streaming yields content chunks then done', async () => {
  const sse = [
    'data: ' + JSON.stringify({ choices: [{ delta: { content: '你' } }] }),
    'data: ' + JSON.stringify({ choices: [{ delta: { content: '好' } }] }),
    'data: ' + JSON.stringify({ choices: [{ delta: { reasoning_content: '思考' } }] }),
    'data: [DONE]',
  ].join('\n\n') + '\n\n'
  const fetchImpl = async () => ({
    ok: true, status: 200,
    body: {
      getReader() {
        const chunks = [new TextEncoder().encode(sse)]
        let i = 0
        return {
          read: async () => i < chunks.length ? { value: chunks[i++], done: false } : { done: true },
          releaseLock() {},
        }
      },
    },
  })
  const { client } = makeClient(fetchImpl)
  const events = []
  for await (const ev of client.chatStream({ messages: [{ role: 'user', content: 'hi' }] })) events.push(ev)
  assert.deepEqual(events, [{ content: '你' }, { content: '好' }, { reasoning: '思考' }, { done: true }])
})

await atest('429 cools key and throws RATE_LIMIT', async () => {
  const fetchImpl = async () => resp({ detail: 'rate limited' }, 429)
  const { client, gov, pool } = makeClient(fetchImpl)
  try {
    await client.chat({ messages: [{ role: 'user', content: 'hi' }] })
    assert.fail('should throw')
  } catch (e) {
    assert.equal(e.code, 'RATE_LIMIT')
    assert.equal(gov.stats.rateLimited, 1)
    assert.equal(pool.snapshot()[0].cooling, true)
  }
})

await atest('HTTP 401 surfaces as HTTP error with status', async () => {
  const fetchImpl = async () => resp({ error: { message: 'bad key' } }, 401)
  const { client, pool } = makeClient(fetchImpl)
  try {
    await client.chat({ messages: [{ role: 'user', content: 'hi' }] })
    assert.fail('should throw')
  } catch (e) {
    assert.equal(e.code, 'HTTP')
    assert.equal(e.status, 401)
    assert.ok(e.message.includes('bad key'))
    assert.equal(pool.snapshot()[0].invalid, true, '401 key must be marked invalid')
  }
})

await atest('chatStream marks 401 key invalid (same as chat)', async () => {
  const fetchImpl = async () => ({ ok: false, status: 401, text: async () => '{"error":{"message":"bad key"}}' })
  const { client, pool } = makeClient(fetchImpl)
  try {
    for await (const _ of client.chatStream({ messages: [{ role: 'user', content: 'hi' }] })) { /* drain */ }
    assert.fail('should throw')
  } catch (e) {
    assert.equal(e.code, 'HTTP')
    assert.equal(e.status, 401)
    assert.equal(pool.snapshot()[0].invalid, true, 'stream 401 key must be marked invalid')
  }
})

await atest('no key -> NO_KEY error', async () => {
  let t = 0
  const gov = new RateGovernor({ now: () => t })
  const pool = new KeyPool({ keys: [], now: () => t })
  const client = new AgnesLlmClient({ keyPool: pool, baseUrl: 'https://x', governor: gov, fetchImpl: async () => {} })
  try {
    await client.chat({ messages: [] })
    assert.fail('should throw')
  } catch (e) { assert.equal(e.code, 'NO_KEY') }
})

console.log(`\n${n} passed${process.exitCode ? ', some FAILED' : ', 0 failed'}`)
