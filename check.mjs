/**
 * 一键体检脚本 —— 检查平台各项是否正常工作。
 * 用法: node check.mjs   (可加 --base http://127.0.0.1:8791)
 *
 * 只做只读检查，不会提交任何生成任务、不会消耗你的额度。
 */
const BASE = (() => {
  const i = process.argv.indexOf('--base')
  return i >= 0 ? process.argv[i + 1] : 'http://127.0.0.1:8791'
})()

const C = { g: '\x1b[32m', r: '\x1b[31m', y: '\x1b[33m', d: '\x1b[90m', b: '\x1b[36m', x: '\x1b[0m' }
let problems = 0
let warns = 0
const ok = (m) => console.log(`  ${C.g}✓${C.x} ${m}`)
const bad = (m) => { problems++; console.log(`  ${C.r}✗${C.x} ${m}`) }
const warn = (m) => { warns++; console.log(`  ${C.y}!${C.x} ${m}`) }
const info = (m) => console.log(`  ${C.d}${m}${C.x}`)

async function get(path) {
  const res = await fetch(BASE + path, { signal: AbortSignal.timeout(8000) })
  const text = await res.text()
  let body
  try { body = JSON.parse(text) } catch { body = text }
  return { status: res.status, body }
}

console.log(`\n${C.b}=== Agnes Video Studio 体检 ===${C.x}`)
console.log(`${C.d}目标: ${BASE}${C.x}\n`)

/* ---- 1. 服务是否活着 ---- */
console.log(`${C.b}[1/6] 服务进程${C.x}`)
try {
  const r = await get('/')
  if (r.status === 200) ok(`服务运行中 (HTTP 200)`)
  else bad(`根页面返回 HTTP ${r.status}`)
} catch (e) {
  bad(`连不上服务: ${e.message}`)
  console.log(`\n${C.r}服务没启动。先在项目目录运行: node server.js${C.x}\n`)
  process.exit(1)
}

/* ---- 2. 静态资源 ---- */
console.log(`\n${C.b}[2/6] 前端资源${C.x}`)
for (const f of ['/app.js', '/index.html']) {
  try {
    const r = await get(f)
    if (r.status === 200) ok(`${f} 可加载`)
    else bad(`${f} 返回 HTTP ${r.status}`)
  } catch (e) { bad(`${f} 加载失败: ${e.message}`) }
}

/* ---- 3. API Key 配置 ---- */
console.log(`\n${C.b}[3/6] API Key${C.x}`)
let cfg
try {
  const r = await get('/api/config')
  cfg = r.body
  for (const [key, region] of Object.entries(cfg.regions ?? {})) {
    if (region.configured) ok(`${region.label}: 已配置 Key`)
    else warn(`${region.label}: 未配置 Key（只能用一个站就在那个站填，要两个站都用就得各填一个）`)
  }
  const st = await get('/api/state')
  for (const [key, s] of Object.entries(st.body.regions ?? {})) {
    const keys = s.keys ?? []
    if (!keys.length) continue
    const invalid = keys.filter((k) => k.invalid)
    const cooling = keys.filter((k) => k.cooling)
    info(`${key}: ${keys.length} 个 Key, 冷却 ${cooling.length}, 失效 ${invalid.length}`)
    for (const k of invalid) bad(`${key} 的 Key ${k.masked} 已失效: ${k.lastError ?? '认证失败'} → 请到网页 Key 池替换`)
  }
} catch (e) { bad(`读取配置失败: ${e.message}`) }

/* ---- 4. 流控与熔断 ---- */
console.log(`\n${C.b}[4/6] 流控 / 熔断${C.x}`)
try {
  const r = await get('/api/state')
  for (const [key, s] of Object.entries(r.body.regions ?? {})) {
    const st = s.state ?? 'closed'
    if (st === 'open') warn(`${key} 熔断中，还需 ${Math.ceil((s.openRemainingMs ?? 0) / 1000)}s 恢复`)
    else if (st === 'half-open') warn(`${key} 半开探测中`)
    else ok(`${key} 熔断器 closed（正常）`)
    if (s.stats?.rateLimited) info(`${key}: 累计 429 ${s.stats.rateLimited} 次，熔断 ${s.stats.tripped} 次`)
  }
} catch (e) { bad(`读取流控状态失败: ${e.message}`) }

/* ---- 5. 任务与统计 ---- */
console.log(`\n${C.b}[5/6] 任务${C.x}`)
try {
  const jobs = (await get('/api/jobs')).body
  const stats = (await get('/api/stats')).body
  info(`共 ${stats.total} 个任务：完成 ${stats.completed} / 失败 ${stats.failed} / 进行中 ${stats.active}`)
  if (stats.total > 0) info(`成功率 ${(stats.successRate * 100).toFixed(0)}%`)
  const active = jobs.filter((j) => ['pending', 'creating', 'queued'].includes(j.status))
  if (active.length) ok(`${active.length} 个任务正在生成`)
  const failed = jobs.filter((j) => j.status === 'failed').slice(0, 3)
  for (const j of failed) info(`失败示例: ${j.error?.message?.slice(0, 60) ?? '未知'}`)
  const reasons = Object.entries(stats.failureReasons ?? {})
  if (reasons.length) info(`失败归因: ${reasons.map(([k, v]) => `${k}×${v}`).join(', ')}`)
} catch (e) { bad(`读取任务失败: ${e.message}`) }

/* ---- 6. 真实连通性（不发任务，只验端点）---- */
console.log(`\n${C.b}[6/6] Agnes 端点连通性${C.x}`)
for (const [key, region] of Object.entries(cfg?.regions ?? {})) {
  try {
    const t0 = Date.now()
    // 只发一个不带鉴权的 OPTIONS/GET 探测，确认 DNS + TLS + 路由通
    const res = await fetch(region.baseUrl + '/v1/models', {
      method: 'GET',
      headers: region.configured ? {} : {}, // 故意不带 key，只看是否可达
      signal: AbortSignal.timeout(8000),
    })
    const ms = Date.now() - t0
    if (res.status === 401 || res.status === 403) ok(`${key} 端点可达 (HTTP ${res.status} = 正常要求鉴权, ${ms}ms)`)
    else if (res.status === 200) ok(`${key} 端点可达 (HTTP 200, ${ms}ms)`)
    else info(`${key} 端点响应 HTTP ${res.status} (${ms}ms)`)
  } catch (e) {
    bad(`${key} 端点不可达: ${e.message}（检查网络/代理）`)
  }
}

/* ---- 结论 ---- */
console.log(`\n${C.b}=== 结论 ===${C.x}`)
if (problems === 0 && warns === 0) console.log(`${C.g}全部正常，可以生成视频了。${C.x}`)
else if (problems === 0) console.log(`${C.y}可用，但有 ${warns} 项提醒（见上方 ! 标记）。${C.x}`)
else console.log(`${C.r}发现 ${problems} 个问题，需要处理（见上方 ✗）。${C.x}`)
console.log(`${C.d}提示：网页 http://127.0.0.1:8791 上可实时看流控、Key 池与任务进度。${C.x}\n`)
process.exitCode = problems ? 1 : 0
