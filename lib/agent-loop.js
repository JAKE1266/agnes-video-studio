/**
 * Agent loop — runs the LLM with tools until it stops calling them.
 *
 *   messages -> chat(tools) -> [tool_calls?] -> execute -> append -> chat -> ...
 *
 * Guards: maxRounds, per-round tool cap, and the model's own stop.
 * Every step is reported through `onEvent` so the UI can stream progress:
 *   { type:'assistant', content }
 *   { type:'tool_call', name, args }
 *   { type:'tool_result', name, result }
 *   { type:'error', message } | { type:'done' }
 */

export const AGENT_SYSTEM_PROMPT = `你是 Agnes Video Studio 的操作助手，可以直接帮用户干活。

能力:
- generate_video: 提交单条视频生成任务。用户说"生成/做一个/来一个视频"且不需要分镜时调用。
- decompose_story: 把故事拆成分镜（story），把歌词拆成音乐MV分镜（lyrics）。用户说"把XX做成完整视频/拆分镜/做成MV"时调用。
- run_story: 开始逐镜生成一个分镜项目（配合 decompose_story 的 story_id）。
- get_story / list_stories: 查询分镜项目进度 / 列出项目。
- lint_prompt: 机检提示词结构,指出字段缺失、时间码错误、空词等问题。
- list_jobs: 查询任务进度。用户问"好了吗/进度"时调用。

原则:
1. 完整成片诉求走 decompose_story → run_story 两步;单镜头诉求直接 generate_video。
2. 提示词写完整具体(主体、动作、环境、镜头、光影、声音);提示词含糊时先用你的专业知识补全再提交,不要反问一堆。
3. 工具返回后,用一句话告诉用户结果(ID、状态、下一步),不要复述JSON。
4. 回答简洁,用中文。`

export async function runAgent({
  llmClient, messages, tools, executeTool, system = AGENT_SYSTEM_PROMPT,
  maxRounds = 4, maxTokens = 2048, onEvent = () => {}, signal = null,
}) {
  // A client disconnect must stop the loop BEFORE any side-effecting tool runs
  // (generate_video / run_story). Checked at each round and before each tool.
  const aborted = () => !!signal?.aborted
  const convo = []
  if (system) convo.push({ role: 'system', content: system })
  for (const m of messages) convo.push(m)
  // Sum token usage across every LLM round so the caller can bill/record it.
  const usageTotals = { prompt_tokens: 0, completion_tokens: 0, total_tokens: 0 }
  const collectUsage = (u) => {
    if (!u) return
    usageTotals.prompt_tokens += u.prompt_tokens || 0
    usageTotals.completion_tokens += u.completion_tokens || 0
    usageTotals.total_tokens += u.total_tokens || (u.prompt_tokens || 0) + (u.completion_tokens || 0)
  }

  for (let round = 1; round <= maxRounds; round++) {
    if (aborted()) return { content: '', messages: convo, rounds: round - 1, aborted: true, usage: usageTotals }
    let reply
    try {
      reply = await llmClient.chat({
        system: null,            // system already inside convo
        messages: convo,
        tools,
        toolChoice: 'auto',
        maxTokens,
      })
    } catch (e) {
      onEvent({ type: 'error', message: e.message })
      throw e
    }

    collectUsage(reply.usage)
    if (reply.content) onEvent({ type: 'assistant', content: reply.content })

    // No tool calls -> finished.
    if (!reply.toolCalls?.length) {
      onEvent({ type: 'done', content: reply.content })
      return { content: reply.content, messages: convo, rounds: round, usage: usageTotals }
    }

    // Echo the assistant turn (with tool_calls) back into the conversation.
    convo.push({
      role: 'assistant',
      content: reply.content || '',
      tool_calls: reply.toolCalls.map((tc) => ({
        id: tc.id,
        type: 'function',
        function: { name: tc.function?.name, arguments: tc.function?.arguments ?? '{}' },
      })),
    })

    for (const tc of reply.toolCalls) {
      if (aborted()) return { content: '', messages: convo, rounds: round, aborted: true, usage: usageTotals }
      const name = tc.function?.name ?? ''
      let args = {}
      try { args = JSON.parse(tc.function?.arguments || '{}') } catch { args = {} }
      onEvent({ type: 'tool_call', name, args })
      const result = await executeTool(name, args)
      onEvent({ type: 'tool_result', name, result })
      convo.push({ role: 'tool', tool_call_id: tc.id, content: result })
    }
  }

  // Hit the round cap: ask for a final summary without tools.
  let final
  try {
    final = await llmClient.chat({ system: null, messages: convo, maxTokens })
  } catch (e) {
    onEvent({ type: 'error', message: e.message })
    throw e
  }
  collectUsage(final.usage)
  if (final.content) onEvent({ type: 'assistant', content: final.content })
  onEvent({ type: 'done', content: final.content, capped: true })
  return { content: final.content, messages: convo, rounds: maxRounds, capped: true, usage: usageTotals }
}
