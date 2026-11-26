/**
 * Agent tools — lets the Agnes LLM actually DO things in this app:
 * generate a video, decompose a story/music MV into shots, run the workflow,
 * inspect jobs and stories.
 *
 * The model returns OpenAI-style tool_calls; `executeTool` runs them and
 * returns a JSON string that goes back into the conversation. This is what
 * turns the chat panel from "advisor" into "operator".
 */
import { buildDecomposeRequest, normalizeStoryboard } from './storyboard.js'
import { buildMVRequest, normalizeMVStoryboard } from './music-mv.js'

export const AGENT_TOOLS = [
  {
    type: 'function',
    function: {
      name: 'generate_video',
      description: '提交一个 Agnes 视频生成任务。用户要求"生成/做一个视频"时调用。提示词应是完整的画面描述。',
      parameters: {
        type: 'object',
        properties: {
          prompt: { type: 'string', description: '视频提示词，描述画面、动作、镜头、光影、声音' },
          seconds: { type: 'string', description: '时长（秒），字符串，取值 "4"–"12"，默认 "5"' },
          mode: { type: 'string', enum: ['text', 'keyframe', 'reference'], description: '生成模式，默认 text' },
          aspect_ratio: { type: 'string', enum: ['16:9', '9:16', '1:1', '4:3', '3:4', '21:9'], description: '画幅，默认 16:9' },
        },
        required: ['prompt'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'decompose_story',
      description: '把一段故事或歌词用 LLM 拆成分镜（storyboard），每个镜头都是可直接生成的提示词。用户说"把这个故事做成视频/拆分镜/把歌词做成MV"时调用；歌词传 lyrics，普通故事传 story。',
      parameters: {
        type: 'object',
        properties: {
          story: { type: 'string', description: '故事/脚本原文（普通视频用这个）' },
          lyrics: { type: 'string', description: '歌词（音乐MV用这个，支持 LRC 时间标签）；传了 lyrics 就不用 story' },
          title: { type: 'string', description: '可选标题' },
          shot_count: { type: 'number', description: '普通故事的镜头数（2–6），默认 4' },
          aspect_ratio: { type: 'string', enum: ['16:9', '9:16', '1:1', '21:9'], description: '画幅，默认 16:9' },
          style: { type: 'string', description: '视觉风格，如 赛博朋克/水墨' },
          bpm: { type: 'number', description: '音乐MV的 BPM（可选）' },
          duration: { type: 'number', description: '音乐MV总时长秒（可选）' },
        },
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'run_story',
      description: '开始逐镜生成一个已拆好分镜的故事（跳过已完成镜头，支持断点续跑）。配合 decompose_story 使用。',
      parameters: {
        type: 'object',
        properties: {
          story_id: { type: 'string', description: 'decompose_story 返回的 story_id' },
        },
        required: ['story_id'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'get_story',
      description: '查看一个故事/分镜的生成进度（每个镜头状态、成片地址）。用户问"我的MV/故事好了吗"时调用。',
      parameters: {
        type: 'object',
        properties: {
          story_id: { type: 'string', description: '故事 ID' },
        },
        required: ['story_id'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'list_stories',
      description: '列出最近的故事/MV 分镜项目及状态。',
      parameters: {
        type: 'object',
        properties: {
          limit: { type: 'number', description: '最多返回几条，默认 10' },
        },
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'lint_prompt',
      description: '机检一段 Agnes 视频提示词，返回结构问题（字段缺失、时间码、对白标签、空词等）。用户问"这个提示词行不行"时调用。',
      parameters: {
        type: 'object',
        properties: {
          prompt: { type: 'string', description: '要检查的提示词全文' },
          seconds: { type: 'number', description: '目标时长，默认 5' },
        },
        required: ['prompt'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'list_jobs',
      description: '查看当前视频任务列表和状态（排队/生成中/完成/失败）。用户问"我的视频好了吗"时调用。',
      parameters: {
        type: 'object',
        properties: {
          status: { type: 'string', description: '可选筛选：pending/creating/queued/completed/failed' },
          limit: { type: 'number', description: '最多返回几条，默认 10' },
        },
      },
    },
  },
]

/**
 * Execute one tool call. Returns a string (JSON) to feed back to the model.
 * `ctx` = { regionKey, createJob, lintPrompt, store, regions, storyStore, workflows, workflowCfg }
 */
export async function executeTool(name, args, ctx) {
  try {
    switch (name) {
      case 'generate_video': {
        const regionKey = ctx.regionKey
        if (!ctx.regions?.[regionKey]?.client?.configured) {
          return JSON.stringify({ error: `${regionKey} 站点未配置 API Key` })
        }
        const seconds = String(args.seconds ?? '5')
        if (!/^\d+$/.test(seconds) || +seconds < 4 || +seconds > 12) {
          return JSON.stringify({ error: 'seconds 必须是 4–12 的整数字符串' })
        }
        const { job } = ctx.createJob(regionKey, {
          prompt: String(args.prompt ?? '').trim(),
          seconds,
          mode: args.mode ?? 'text',
          aspectRatio: args.aspect_ratio ?? args.aspectRatio ?? '16:9',
        })
        if (!job) return JSON.stringify({ error: '创建任务失败' })
        return JSON.stringify({
          ok: true,
          job_id: job.id,
          region: regionKey,
          status: job.status,
          seconds,
          message: `任务已提交（${job.id}），生成通常需要 1–3 分钟，可在任务列表查看进度。`,
        })
      }
      case 'lint_prompt': {
        const lint = ctx.lintPrompt(String(args.prompt ?? ''), { seconds: args.seconds ?? 5 })
        return JSON.stringify({
          ok: lint.ok,
          errors: lint.errors,
          warnings: lint.warnings,
          scale: lint.scale,
          chars: lint.chars,
          issues: lint.issues.slice(0, 10).map((i) => `[${i.level}] ${i.code}: ${i.message}`),
        })
      }
      case 'list_jobs': {
        const limit = Math.min(Number(args.limit) || 10, 50)
        const want = args.status ? String(args.status) : null
        const jobs = ctx.store.all()
          .filter((j) => (want ? j.status === want : true))
          .sort((a, b) => b.createdAt - a.createdAt)
          .slice(0, limit)
          .map((j) => ({
            id: j.id, region: j.region, status: j.status,
            progress: j.progress, prompt: String(j.request?.prompt ?? '').slice(0, 60),
            videoUrl: j.localVideo || j.videoUrl || null,
            error: j.error?.message ?? null,
          }))
        return JSON.stringify({ count: jobs.length, jobs })
      }
      case 'decompose_story': {
        const regionKey = ctx.regionKey
        const region = ctx.regions?.[regionKey]
        if (!region?.llm?.configured) {
          return JSON.stringify({ error: `${regionKey} 站点未配置 LLM Key，无法拆镜` })
        }
        const isMusic = args.music === true || (!String(args.story ?? '').trim() && !!String(args.lyrics ?? '').trim())
        const text = String(args.lyrics ?? args.story ?? '').trim()
        if (!text) return JSON.stringify({ error: 'story 或 lyrics 不能为空' })
        const maxShots = ctx.workflowCfg?.maxShots ?? 8
        const id = `story_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`
        const base = {
          id, story: text, region: regionKey,
          aspectRatio: String(args.aspect_ratio ?? '16:9'),
          style: String(args.style ?? '').trim(),
          title: String(args.title ?? '').trim() || text.slice(0, 20),
          shots: [], status: 'decomposing',
          createdAt: Date.now(), updatedAt: Date.now(),
          ...(isMusic ? {
            isMusic: true,
            bpm: Number(args.bpm) > 0 ? Number(args.bpm) : null,
            duration: Number(args.duration) > 0 ? Number(args.duration) : null,
          } : {}),
        }
        ctx.storyStore.save(base)
        try {
          let norm
          if (isMusic) {
            const reply = await region.llm.chat(buildMVRequest({
              lyrics: text,
              bpm: args.bpm,
              duration: args.duration,
              style: base.style,
            }))
            norm = normalizeMVStoryboard(reply.content, { maxShots, duration: args.duration })
            base.bpm = norm.bpm ?? base.bpm
            base.sections = norm.sections
          } else {
            const reply = await region.llm.chat(buildDecomposeRequest({
              story: text,
              shotCount: args.shot_count ?? ctx.workflowCfg?.defaultShotCount,
              aspectRatio: base.aspectRatio,
              style: base.style,
            }))
            norm = normalizeStoryboard(reply.content, { maxShots })
          }
          base.shots = norm.shots
          base.status = 'ready'
          ctx.storyStore.save(base)
          return JSON.stringify({
            ok: true,
            story_id: id,
            title: base.title,
            kind: isMusic ? '音乐MV' : '故事分镜',
            shots: norm.shots.length,
            total_seconds: norm.shots.reduce((a, s) => a + (+s.seconds || 0), 0),
            preview: norm.shots.map((s) => `镜头${s.n}(${s.seconds}s): ${s.prompt.slice(0, 48)}…`),
            message: '分镜已生成。如需直接开始生成，调用 run_story。',
          })
        } catch (e) {
          ctx.storyStore.save({ ...base, status: 'failed', error: e.message })
          return JSON.stringify({ error: `拆镜失败: ${e.message}`, story_id: id })
        }
      }
      case 'run_story': {
        const s = ctx.storyStore?.get(String(args.story_id ?? ''))
        if (!s) return JSON.stringify({ error: '故事不存在' })
        if (!s.shots?.length) return JSON.stringify({ error: '该故事还没有分镜' })
        if (!ctx.regions?.[s.region]?.client?.configured) return JSON.stringify({ error: '该站点未配置视频生成 Key' })
        if (ctx.workflows?.isRunning(s.id)) return JSON.stringify({ error: '这个工作流正在运行' })
        ctx.workflows.start(s)
        return JSON.stringify({
          ok: true,
          story_id: s.id,
          shots: s.shots.length,
          message: '已开始逐镜生成（自动跳过已完成镜头）。可用 get_story 查询进度。',
        })
      }
      case 'get_story': {
        const s = ctx.storyStore?.get(String(args.story_id ?? ''))
        if (!s) return JSON.stringify({ error: '故事不存在' })
        // Live per-shot state comes from the job store, not the saved snapshot.
        const shots = s.shots.map((sh) => {
          const job = sh.jobId ? ctx.store.get(sh.jobId) : null
          return {
            n: sh.n, seconds: sh.seconds,
            status: job?.status ?? sh.status ?? 'pending',
            progress: job?.progress ?? 0,
            error: job?.error?.message ?? sh.error ?? null,
          }
        })
        return JSON.stringify({
          story_id: s.id, title: s.title, status: s.status,
          kind: s.isMusic ? '音乐MV' : '故事分镜',
          done: shots.filter((x) => x.status === 'completed').length,
          total: shots.length,
          merged_video: s.mergedVideo ?? null,
          shots,
        })
      }
      case 'list_stories': {
        const limit = Math.min(Number(args.limit) || 10, 20)
        const list = (ctx.storyStore?.all() ?? [])
          .sort((a, b) => (b.updatedAt ?? 0) - (a.updatedAt ?? 0))
          .slice(0, limit)
          .map((s) => ({
            story_id: s.id, title: s.title, status: s.status,
            kind: s.isMusic ? '音乐MV' : '故事分镜',
            shots: s.shots?.length ?? 0,
            done: (s.shots ?? []).filter((x) => x.status === 'completed').length,
            has_merged: !!s.mergedVideo,
          }))
        return JSON.stringify({ count: list.length, stories: list })
      }
      default:
        return JSON.stringify({ error: `未知工具: ${name}` })
    }
  } catch (e) {
    return JSON.stringify({ error: e.message })
  }
}
