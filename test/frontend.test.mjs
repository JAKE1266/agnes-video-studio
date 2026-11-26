/**
 * Frontend smoke test: runs public/app.js against a minimal DOM shim with a
 * stubbed fetch that returns real-shaped API responses. Catches runtime
 * errors (undefined refs, bad render paths) that a syntax check cannot.
 */
import fs from 'node:fs'
import path from 'node:path'
import vm from 'node:vm'
import { fileURLToPath } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const appJs = fs.readFileSync(path.join(ROOT, 'public/app.js'), 'utf8')
const html = fs.readFileSync(path.join(ROOT, 'public/index.html'), 'utf8')

// ---- Collect every id the HTML defines + every class we need to style ----
const htmlIds = [...html.matchAll(/id="([^"]+)"/g)].map((m) => m[1])
const htmlTags = [...html.matchAll(/<([a-z]+)[\s>]/g)].map((m) => m[1])

let failures = 0
const check = (name, fn) => {
  try { fn(); console.log(`ok   ${name}`) }
  catch (e) { console.error(`FAIL ${name}\n     ${e.message}`); failures++ }
}
const acheck = async (name, fn) => {
  try { await fn(); console.log(`ok   ${name}`) }
  catch (e) { console.error(`FAIL ${name}\n     ${e.message}`); failures++ }
}

/* ---------------- Minimal DOM shim ---------------- */
function makeEl(id, tag = 'div') {
  const el = {
    id, tagName: tag.toUpperCase(),
    style: {}, dataset: {}, children: [], _text: '', _html: '',
    value: '', checked: false, disabled: false, className: '', placeholder: '',
    scrollTop: 0, scrollHeight: 0,
    classList: {
      _s: new Set(),
      add(...c) { c.forEach((x) => this._s.add(x)) },
      remove(...c) { c.forEach((x) => this._s.delete(x)) },
      toggle(c, on) { on ? this._s.add(c) : this._s.delete(c) },
      contains(c) { return this._s.has(c) },
    },
    get textContent() { return this._text },
    set textContent(v) { this._text = String(v); this._html = '' },
    get innerHTML() { return this._html },
    set innerHTML(v) { this._html = String(v); this.children = [] },
    appendChild(c) { this.children.push(c); return c },
    addEventListener() {},
    removeEventListener() {},
    querySelector() { return null },
    querySelectorAll() { return [] },
    getAttribute() { return null },
    setAttribute() {},
    focus() {},
    scrollIntoView() {},
  }
  return el
}

const registry = new Map()
for (const id of htmlIds) registry.set(id, makeEl(id))
// Some elements are looked up by id that only exist after JS runs; provide any
// $('x') target lazily.
const document = {
  getElementById(id) {
    if (!registry.has(id)) registry.set(id, makeEl(id))
    return registry.get(id)
  },
  createElement(tag) { return makeEl('', tag) },
  // Return a PAUSED video for `#jobs video`, reproducing a real page where a
  // completed job has a video element. The old `video:not([paused])` CSS
  // attribute selector matched it (paused is a property, not an attribute)
  // and froze the list; the fixed check reads the .paused property instead.
  querySelector(sel) {
    if (sel === '#jobs video:not([paused])') return { paused: true }
    if (sel === '#jobs video') return { paused: true }
    return null
  },
  querySelectorAll(sel) {
    if (sel === '#jobs video') return [{ src: '/videos/job_1.mp4', paused: true, ended: false, currentTime: 0 }]
    return []
  },
  addEventListener() {},
}

/* ---------------- Stubbed API ---------------- */
const calls = []
const apiResponses = {
  '/api/config': {
    model: 'agnes-video-2.5-flash',
    createIntervalMs: 4000, penaltyMs: 60000, pollIntervalMs: 20000,
    cb: { enabled: true, windowMs: 120000, minSamples: 5, errorRateThreshold: 0.4, openMs: 180000 },
    autoRetry: { enabled: true, maxRetries: 2, retryDelayMs: 5000 },
    llm: { defaultModel: 'agnes-3.0-flash', models: [{ id: 'agnes-3.0-flash', name: 'Agnes 3.0 Flash', context: '512K' }] },
    promptSkill: 'agnes-video-prompt v0.10.1 (H3)',
    agent: { maxRounds: 4 },
    regions: {
      cn: { label: '国内站', baseUrl: 'https://api.agnes-ai.cn', console: 'https://platform.agnes-ai.cn', note: '¥0/秒', configured: false },
      intl: { label: '国际站', baseUrl: 'https://apihub.agnes-ai.com', console: 'https://platform.agnes-ai.com', note: '$0/秒', configured: false },
    },
  },
  '/api/state': {
    regions: {
      cn: { state: 'closed', openRemainingMs: 0, window429Rate: 0, windowSamples: 0, window429: 0, threshold: 0.4, createWaitMs: 0, stats: { created: 0, rateLimited: 0, tripped: 0, totalWaitMs: 0 }, keys: [{ masked: 'sk-abc...wxyz', cooling: false, invalid: false, uses: 3, errors: 0, cooldownRemainingMs: 0 }], llm: { state: 'closed' } },
      intl: { state: 'closed', openRemainingMs: 0, window429Rate: 0, windowSamples: 0, window429: 0, threshold: 0.4, createWaitMs: 0, stats: { created: 0, rateLimited: 0, tripped: 0, totalWaitMs: 0 }, keys: [], llm: { state: 'closed' } },
    },
    events: [{ t: Date.now(), region: 'cn', type: 'open', reason: 'rate=60%' }],
  },
  '/api/jobs': [
    { id: 'job_1', region: 'cn', status: 'completed', progress: 100, phase: '完成', createdAt: Date.now() - 60000, request: { prompt: '雨夜霓虹跑车', seconds: '5', aspectRatio: '16:9' }, videoUrl: 'https://cdn/x.mp4', localVideo: '/videos/job_1.mp4', localBytes: 2048000, keyUsed: 'sk-abc...wxyz' },
    { id: 'job_2', region: 'intl', status: 'failed', progress: 0, phase: 'HTTP 401: 无效的令牌', createdAt: Date.now() - 30000, request: { prompt: '测试失败', seconds: '4', aspectRatio: '9:16' }, error: { message: 'HTTP 401: 无效的令牌' } },
    { id: 'job_3', region: 'cn', status: 'queued', progress: 40, phase: '生成中… 40%', createdAt: Date.now(), request: { prompt: '进行中任务', seconds: '8', aspectRatio: '1:1' }, videoId: 'vid_abc' },
  ],
  '/api/stats': {
    total: 3, completed: 1, failed: 1, active: 1,
    byRegion: { cn: { total: 2, completed: 1, failed: 0, active: 1 }, intl: { total: 1, completed: 0, failed: 1, active: 0 } },
    byStatus: { completed: 1, failed: 1, queued: 1 },
    successRate: 0.5, avgDurationMs: 95000, totalSeconds: 5, recent24h: 3,
    failureReasons: { 'HTTP 401': 1 },
  },
  '/api/chats': [{ id: 'chat_1', title: '测试会话', updatedAt: Date.now(), count: 2 }],
  '/api/templates': [{ id: 't1', name: '赛博朋克', category: 'style', prompt: 'neon, cyberpunk', tags: ['city'], tagsZh: ['夜景'] }],
  '/api/stories': [{ id: 'story_1', title: '冒烟故事', status: 'completed', region: 'cn', aspectRatio: '16:9', shotCount: 2, doneCount: 2, hasMerged: true, createdAt: Date.now(), updatedAt: Date.now() }],
}

function fakeFetch(url, opts = {}) {
  calls.push({ url, method: opts.method || 'GET', body: opts.body })
  const key = url.split('?')[0]
  const payload = apiResponses[key]
  if (payload === undefined) {
    return Promise.resolve({ ok: false, status: 404, json: async () => ({ error: 'not found' }) })
  }
  return Promise.resolve({
    ok: true, status: 200,
    json: async () => JSON.parse(JSON.stringify(payload)),
    text: async () => JSON.stringify(payload),
  })
}

/* ---------------- Run app.js ---------------- */
const alerts = []
const sandbox = {
  document,
  window: { addEventListener() {} },
  fetch: fakeFetch,
  alert: (m) => alerts.push(String(m)),
  confirm: () => true,
  console,
  setInterval: () => 0,   // don't leave timers running
  setTimeout: (fn) => 0,
  Date,
  JSON,
  Math,
  Number,
  String,
  Object,
  Array,
  RegExp,
  Error,
  Promise,
  TextDecoder,
  encodeURIComponent,
  decodeURIComponent,
}
sandbox.globalThis = sandbox

console.log('=== 前端 app.js 运行时冒烟测试 ===\n')

/* ---- Static checks that catch real-browser-only failures ---- */
check('index.html 用 type="module" 加载 app.js', () => {
  // app.js uses top-level await; a plain <script> would be a SyntaxError and
  // the whole file would never run (page stuck on "检查中…").
  if (!/script[^>]+type=["']module["'][^>]+app\.js/.test(html)) {
    throw new Error('app.js 含顶层 await，必须用 <script type="module"> 加载')
  }
})

check('模块里所有内联 onclick 函数都挂到了 window', () => {
  // onclick handlers live in app.js template strings (index.html has none),
  // so scan appJs — scanning html made needed=[] and the check vacuous.
  const inlineFns = [...appJs.matchAll(/onclick="([a-zA-Z_$][\w$]*)\(/g)].map((m) => m[1])
  const needed = [...new Set(inlineFns)]
  if (!needed.length) throw new Error('没有扫描到任何 onclick 函数，检查失去意义')
  const exposed = [...appJs.matchAll(/Object\.assign\(window,\s*\{([^}]+)\}/g)]
    .flatMap((m) => m[1].split(',').map((s) => s.trim()))
    .filter(Boolean)
  const missing = needed.filter((fn) => !exposed.includes(fn))
  if (missing.length) throw new Error(`module 作用域下这些 onclick 函数不可达: ${missing.join(', ')}`)
})

check('.layout 网格恰好两个直接子元素（左栏 + 右栏）', () => {
  // .layout is a 2-column grid; a third direct child wraps onto a new row and
  // squeezes cards into a half-width column (the bug seen in the browser).
  const start = html.indexOf('<div class="layout">')
  const end = html.indexOf('<script type="module"')
  if (start < 0) throw new Error('未找到 .layout 容器')
  const seg = html.slice(start, end)
  const tops = seg.split('\n').filter((l) => {
    const m = l.match(/^(\s*)<div/)
    return m && m[1].length === 4
  })
  if (tops.length !== 2) {
    throw new Error(`.layout 有 ${tops.length} 个直接子元素，应为 2（左栏 + 右栏）`)
  }
})

const run = async () => {
  // app.js uses top-level await (valid for a browser <script>, but vm.Script
  // rejects it), so evaluate it as a module via a data: URL with globals
  // injected through a wrapper.
  const wrapped = `
const document = globalThis.__doc;
const fetch = globalThis.__fetch;
const alert = globalThis.__alert;
const confirm = globalThis.__confirm;
const console = globalThis.__console;
const setInterval = () => 0;
const setTimeout = globalThis.__setTimeout;
${appJs}
globalThis.__loadJobs = loadJobs;
`
  try {
    sandbox.__doc = document
    sandbox.__fetch = fakeFetch
    sandbox.__alert = (m) => alerts.push(String(m))
    sandbox.__confirm = () => true
    sandbox.__console = console
    sandbox.__setTimeout = setTimeout
    vm.createContext(sandbox)
    // runInContextAsync-ish: wrap in an async IIFE so top-level await works.
    const asyncWrapped = `(async () => { ${wrapped} })()`
    const p = vm.runInContext(asyncWrapped, sandbox, { filename: 'app.js' })
    await p
    await new Promise((r) => setTimeout(r, 100))
  } catch (e) {
    console.error(`FAIL 启动 app.js 抛出异常\n     ${e.stack}`)
    failures++
    return
  }
  console.log('ok   启动无异常(top-level await 完成)')

  check('调用了 /api/config', () => {
    if (!calls.some((c) => c.url === '/api/config')) throw new Error('未调用 /api/config')
  })
  check('调用了 /api/state', () => {
    if (!calls.some((c) => c.url === '/api/state')) throw new Error('未调用 /api/state')
  })
  check('调用了 /api/jobs', () => {
    if (!calls.some((c) => c.url === '/api/jobs')) throw new Error('未调用 /api/jobs')
  })
  check('调用了 /api/stats', () => {
    if (!calls.some((c) => c.url === '/api/stats')) throw new Error('未调用 /api/stats')
  })
  check('调用了 /api/chats', () => {
    if (!calls.some((c) => c.url === '/api/chats')) throw new Error('未调用 /api/chats')
  })

  check('两个站点徽章都渲染了', () => {
    const cn = registry.get('cnBadge').textContent
    const intl = registry.get('intlBadge').textContent
    if (!cn || !cn.includes('国内站')) throw new Error(`cnBadge 内容异常: ${cn}`)
    if (!intl || !intl.includes('国际站')) throw new Error(`intlBadge 内容异常: ${intl}`)
  })

  check('未配置 Key 时按钮被禁用', () => {
    if (registry.get('submitBtn').disabled !== true) throw new Error('submitBtn 应禁用')
    if (registry.get('chatSendBtn').disabled !== true) throw new Error('chatSendBtn 应禁用')
  })

  check('Key 池渲染了脱敏 Key', () => {
    const html = registry.get('keyList').innerHTML
    if (!html.includes('sk-abc...wxyz')) throw new Error(`keyList 未渲染 Key: ${html.slice(0, 120)}`)
  })

  check('任务列表渲染了 3 个任务', () => {
    const html = registry.get('jobs').innerHTML
    const count = (html.match(/class="job"/g) || []).length
    if (count !== 3) throw new Error(`期望 3 个任务, 实际 ${count}`)
  })

  check('任务卡片包含视频播放器(本地文件优先)', () => {
    const html = registry.get('jobs').innerHTML
    if (!html.includes('/videos/job_1.mp4')) throw new Error('未使用本地视频路径')
    if (!html.includes('https://cdn/x.mp4')) throw new Error('未回退到远程 URL')
  })

  check('失败任务显示错误原因', () => {
    const html = registry.get('jobs').innerHTML
    if (!html.includes('无效的令牌')) throw new Error('未显示失败原因')
  })

  check('进行中任务有取消按钮', () => {
    const html = registry.get('jobs').innerHTML
    if (!html.includes('cancelJob')) throw new Error('缺少取消按钮')
  })

  check('统计看板渲染了成功率与失败归因', () => {
    const box = registry.get('statsBox').innerHTML
    if (!box.includes('总任务')) throw new Error(`统计卡片未渲染: ${box.slice(0, 120)}`)
    if (!box.includes('>1<')) throw new Error('完成数未渲染')
    const fail = registry.get('statsFailures').innerHTML
    if (!fail.includes('HTTP 401')) throw new Error(`未显示失败归因: ${fail}`)
  })

  check('流控面板渲染了两个站点', () => {
    if (!registry.get('govCn').innerHTML.includes('状态')) throw new Error('cn 流控未渲染')
    if (!registry.get('govIntl').innerHTML.includes('状态')) throw new Error('intl 流控未渲染')
  })

  check('事件日志渲染了事件', () => {
    const html = registry.get('events').innerHTML
    if (!html.includes('open')) throw new Error(`事件未渲染: ${html.slice(0, 100)}`)
  })

  check('LLM 模型下拉被填充', () => {
    const html = registry.get('llmModel').innerHTML
    if (!html.includes('agnes-3.0-flash')) throw new Error('模型下拉未填充')
  })

  check('任务计数显示正确', () => {
    const t = registry.get('jobCount').textContent
    if (!t.includes('3')) throw new Error(`jobCount 异常: ${t}`)
  })

  check('所有 fetch 都成功(无 404)', () => {
    const bad = calls.filter((c) => !apiResponses[c.url.split('?')[0]])
    if (bad.length) throw new Error(`调用了不存在的接口: ${bad.map((b) => b.url).join(', ')}`)
  })

  await acheck('有视频时任务列表仍会更新(冻结列表回归)', async () => {
    // Simulate the DOM query the app uses. The old buggy selector
    // `video:not([paused])` matched EVERY <video>, freezing the list forever.
    // Our shim returns [] so loadJobs proceeds; assert the list reflects the
    // current API data, not a stale snapshot.
    const before = registry.get('jobs').innerHTML
    if (!before.includes('/videos/job_1.mp4')) throw new Error('初始列表未渲染视频任务')
    // Change the mocked job data and reload; the rendered list must change.
    apiResponses['/api/jobs'].push({ id: 'job_4', region: 'cn', status: 'completed', progress: 100, phase: '完成', createdAt: Date.now(), request: { prompt: '新任务', seconds: '5', aspectRatio: '16:9' }, localVideo: '/videos/job_4.mp4' })
    await sandbox.__loadJobs()
    const after = registry.get('jobs').innerHTML
    if (!after.includes('job_4.mp4')) throw new Error('新增任务未出现在列表中(列表可能被视频冻结)')
  })
}

await run()

console.log(`\n${failures ? `${failures} FAILED` : '全部通过'}`)
process.exitCode = failures ? 1 : 0
