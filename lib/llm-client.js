/**
 * Agnes LLM client — OpenAI-compatible Chat Completions.
 *
 * Models: agnes-3.0-flash (agentic/coding, 512K) and agnes-2.5-flash (GA).
 *   POST {baseUrl}/v1/chat/completions
 *
 * Reuses the region's KeyPool (same account as video) but has its OWN
 * RateGovernor, so a video breaker trip does not block chat and vice versa.
 * Supports non-streaming chat, SSE streaming (async generator), tools and
 * Thinking mode. 429 is reported to the governor and cools the used key.
 */

const mask = (key) => {
  const s = String(key ?? '')
  if (s.length <= 10) return s ? s.slice(0, 2) + '***' : ''
  return `${s.slice(0, 6)}...${s.slice(-4)}`
}

export class AgnesLlmClient {
  constructor({ keyPool, baseUrl, governor, defaultModel = 'agnes-3.0-flash', fetchImpl = globalThis.fetch }) {
    this.keyPool = keyPool
    this.baseUrl = baseUrl.replace(/\/+$/, '')
    this.governor = governor
    this.defaultModel = defaultModel
    this.fetch = fetchImpl
  }

  get configured() { return !!(this.keyPool && this.keyPool.configured) }

  _pickKey() { return this.keyPool && this.keyPool.configured ? this.keyPool.pick() : null }

  _headers(key) {
    return { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' }
  }

  _body({ messages, model, system, temperature, maxTokens, topP, thinking, tools, toolChoice, stream }) {
    const msgs = []
    if (system) msgs.push({ role: 'system', content: system })
    for (const m of messages || []) {
      // Preserve the full message shape: agent multi-round tool calls require
      // `tool_calls` on assistant turns and `tool_call_id` on tool turns.
      // Stripping them made round 2 fail with "tool_call_id required".
      const msg = { role: m.role, content: m.content }
      if (m.tool_calls) msg.tool_calls = m.tool_calls
      if (m.tool_call_id) msg.tool_call_id = m.tool_call_id
      if (m.name) msg.name = m.name
      msgs.push(msg)
    }
    const body = {
      model: model || this.defaultModel,
      messages: msgs,
      stream: !!stream,
    }
    // OpenAI-compatible endpoints omit usage in streaming mode unless asked.
    // Request it so the dashboard can record real token consumption.
    if (stream) body.stream_options = { include_usage: true }
    if (Number.isFinite(temperature)) body.temperature = temperature
    if (Number.isFinite(topP)) body.top_p = topP
    if (Number.isFinite(maxTokens)) body.max_tokens = maxTokens
    if (thinking) body.chat_template_kwargs = { enable_thinking: true }
    if (Array.isArray(tools) && tools.length) {
      body.tools = tools
      if (toolChoice !== undefined) body.tool_choice = toolChoice
    }
    return body
  }

  _handle429(key) {
    this.governor.recordRateLimit()
    if (this.keyPool && key) this.keyPool.cool(key)
    const e = new Error('HTTP 429 请求过于频繁')
    e.code = 'RATE_LIMIT'; e.status = 429
    throw e
  }

  /** Non-streaming chat completion. */
  async chat(opts) {
    if (!this.configured) {
      const e = new Error('未配置 API Key'); e.code = 'NO_KEY'; throw e
    }
    const key = this._pickKey()
    await this.governor.acquireCreateSlot() // reuse the create-slot pacing for LLM calls
    let res
    try {
      res = await this.fetch(`${this.baseUrl}/v1/chat/completions`, {
        method: 'POST', headers: this._headers(key),
        body: JSON.stringify(this._body({ ...opts, stream: false })),
        signal: AbortSignal.timeout(120000),
      })
    } catch (e) {
      const err = new Error(`网络错误: ${e.message}`); err.code = 'TRANSPORT'; throw err
    }
    const text = await res.text()
    let body
    try { body = text ? JSON.parse(text) : {} } catch { body = { raw: text.slice(0, 500) } }
    if (res.status === 429) this._handle429(key)
    if (!res.ok) {
      const detail = body?.error?.message ?? body?.detail ?? body?.message ?? text.slice(0, 200)
      if ((res.status === 401 || res.status === 403) && this.keyPool && key) {
        this.keyPool.markInvalid(key, res.status)
      }
      const e = new Error(`HTTP ${res.status}: ${detail}`); e.code = 'HTTP'; e.status = res.status; throw e
    }
    this.governor.recordOutcome()
    if (this.keyPool && key) this.keyPool.ok(key)
    const choice = body.choices?.[0] ?? {}
    const msg = choice.message ?? {}
    return {
      content: typeof msg.content === 'string' ? msg.content : '',
      reasoning: msg.reasoning_content ?? msg.reasoning ?? '',
      toolCalls: Array.isArray(msg.tool_calls) ? msg.tool_calls : [],
      finishReason: choice.finish_reason ?? null,
      usage: body.usage ?? null,
      model: body.model ?? null,
      keyUsed: mask(key),
      raw: body,
    }
  }

  /**
   * Streaming chat. Async generator yielding:
   *   { content: string } | { reasoning: string } | { usage: object } | { done: true }
   */
  async *chatStream(opts) {
    if (!this.configured) {
      const e = new Error('未配置 API Key'); e.code = 'NO_KEY'; throw e
    }
    const key = this._pickKey()
    await this.governor.acquireCreateSlot()
    let res
    try {
      res = await this.fetch(`${this.baseUrl}/v1/chat/completions`, {
        method: 'POST', headers: this._headers(key),
        body: JSON.stringify(this._body({ ...opts, stream: true })),
        signal: AbortSignal.timeout(180000),
      })
    } catch (e) {
      const err = new Error(`网络错误: ${e.message}`); err.code = 'TRANSPORT'; throw err
    }
    if (res.status === 429) this._handle429(key)
    if (!res.ok) {
      const t = await res.text()
      const detail = t.slice(0, 300)
      // Match chat(): a 401/403 means this key is invalid, not merely cooling.
      // Without this, the chat UI keeps picking a dead key on every stream call.
      if ((res.status === 401 || res.status === 403) && this.keyPool && key) {
        this.keyPool.markInvalid(key, res.status)
      }
      const e = new Error(`HTTP ${res.status}: ${detail}`); e.code = 'HTTP'; e.status = res.status; throw e
    }
    this.governor.recordOutcome()
    if (this.keyPool && key) this.keyPool.ok(key)

    const reader = res.body?.getReader?.()
    if (!reader) throw new Error('响应不支持流式读取')
    const decoder = new TextDecoder()
    let buf = ''
    // Streamed tool calls arrive as fragments keyed by index; accumulate them
    // so the agent loop gets complete function calls at the end.
    const toolDeltas = new Map()
    const absorbTools = (d) => {
      if (!Array.isArray(d.tool_calls)) return
      for (const tc of d.tool_calls) {
        const i = Number.isInteger(tc.index) ? tc.index : 0
        const slot = toolDeltas.get(i) ?? { index: i, id: '', type: 'function', function: { name: '', arguments: '' } }
        if (typeof tc.id === 'string' && tc.id) slot.id = tc.id
        if (tc.function?.name) slot.function.name += tc.function.name
        if (typeof tc.function?.arguments === 'string') slot.function.arguments += tc.function.arguments
        toolDeltas.set(i, slot)
      }
    }
    const processLine = (line) => {
      const t = line.trim()
      if (!t.startsWith('data:')) return null
      const data = t.slice(5).trim()
      if (!data || data === '[DONE]') return data === '[DONE]' ? { done: true } : null
      let j
      try { j = JSON.parse(data) } catch { return null }
      const d = j.choices?.[0]?.delta ?? {}
      absorbTools(d)
      const out = {}
      if (j.usage) out.usage = j.usage // keep content/reasoning if the same event carries both
      if (typeof d.content === 'string' && d.content) out.content = d.content
      const r = d.reasoning_content ?? d.reasoning
      if (typeof r === 'string' && r) out.reasoning = r
      return Object.keys(out).length ? out : null
    }
    try {
      while (true) {
        const { value, done } = await reader.read()
        if (done) break
        buf += decoder.decode(value, { stream: true })
        let nl
        while ((nl = buf.indexOf('\n')) >= 0) {
          const line = buf.slice(0, nl)
          buf = buf.slice(nl + 1)
          const ev = processLine(line)
          if (ev) yield ev
          if (ev?.done) {
            if (toolDeltas.size) yield { toolCalls: [...toolDeltas.values()].sort((a, b) => a.index - b.index) }
            return
          }
        }
      }
      // flush remaining buffer
      if (buf.trim()) {
        const ev = processLine(buf)
        if (ev) yield ev
      }
    } finally {
      // If the consumer breaks early (client disconnect), cancel the underlying
      // stream so the upstream fetch is released promptly instead of lingering
      // until the 180s timeout. Normal completion closes it too (no-op).
      try { await reader.cancel?.() } catch {}
      reader.releaseLock?.()
    }
    // Emit assembled tool calls before the final done (SSE [DONE] returns early
    // above, so this runs only when the stream ends without [DONE]).
    if (toolDeltas.size) {
      yield { toolCalls: [...toolDeltas.values()].sort((a, b) => a.index - b.index) }
    }
  }
}
