/**
 * Frontend test 2: the "configured" path — with a key present, every action
 * button must be enabled and sending must hit the right endpoint.
 */
import fs from 'node:fs'
import path from 'node:path'
import vm from 'node:vm'
import { fileURLToPath } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const appJs = fs.readFileSync(path.join(ROOT, 'public/app.js'), 'utf8')
const html = fs.readFileSync(path.join(ROOT, 'public/index.html'), 'utf8')

const htmlIds = [...html.matchAll(/id="([^"]+)"/g)].map((m) => m[1])
let failures = 0
const check = (name, fn) => {
  try { fn(); console.log(`ok   ${name}`) }
  catch (e) { console.error(`FAIL ${name}\n     ${e.message}`); failures++ }
}

function makeEl(id, tag = 'div') {
  return {
    id, tagName: tag.toUpperCase(), style: {}, dataset: {}, children: [], _text: '', _html: '',
    value: '', checked: false, disabled: false, className: '', placeholder: '',
    scrollTop: 0, scrollHeight: 0,
    classList: { _s: new Set(), add(...c) { c.forEach((x) => this._s.add(x)) }, remove(...c) { c.forEach((x) => this._s.delete(x)) }, toggle(c, o) { o ? this._s.add(c) : this._s.delete(c) }, contains(c) { return this._s.has(c) } },
    get textContent() { return this._text },
    set textContent(v) { this._text = String(v); this._html = '' },
    get innerHTML() { return this._html },
    set innerHTML(v) { this._html = String(v) },
    appendChild(c) { this.children.push(c); return c },
    addEventListener(ev, fn) { (this._h ??= {})[ev] = fn },
    fire(ev) { this._h?.[ev]?.({ preventDefault() {} }) },
    querySelector() { return null }, querySelectorAll() { return [] },
    getAttribute() { return null }, setAttribute() {}, focus() {},
  }
}

const registry = new Map()
for (const id of htmlIds) registry.set(id, makeEl(id))
const document = {
  getElementById(id) { if (!registry.has(id)) registry.set(id, makeEl(id)); return registry.get(id) },
  createElement(tag) { return makeEl('', tag) },
  querySelector() { return null }, querySelectorAll() { return [] }, addEventListener() {},
}

const calls = []
const CONFIGURED = {
  model: 'agnes-video-2.5-flash', createIntervalMs: 4000, penaltyMs: 60000, pollIntervalMs: 20000,
  cb: { errorRateThreshold: 0.4, openMs: 180000 }, autoRetry: { enabled: true },
  llm: { defaultModel: 'agnes-3.0-flash', models: [{ id: 'agnes-3.0-flash', name: '3.0' }] },
  agent: { maxRounds: 4 },
  regions: {
    cn: { label: '国内站', baseUrl: 'https://api.agnes-ai.cn', console: 'x', note: '', configured: true },
    intl: { label: '国际站', baseUrl: 'https://apihub.agnes-ai.com', console: 'x', note: '', configured: false },
  },
}
const resp = (p) => ({ ok: true, status: 200, json: async () => JSON.parse(JSON.stringify(p)), text: async () => JSON.stringify(p) })
const routes = {
  '/api/config': CONFIGURED,
  '/api/state': { regions: { cn: { state: 'closed', openRemainingMs: 0, window429Rate: 0, windowSamples: 0, window429: 0, threshold: 0.4, createWaitMs: 0, stats: {}, keys: [], llm: { state: 'closed' } }, intl: { state: 'closed', openRemainingMs: 0, window429Rate: 0, windowSamples: 0, window429: 0, threshold: 0.4, createWaitMs: 0, stats: {}, keys: [], llm: { state: 'closed' } } }, events: [] },
  '/api/jobs': [],
  '/api/stats': { total: 0, completed: 0, failed: 0, active: 0, byRegion: {}, byStatus: {}, successRate: 0, avgDurationMs: 0, totalSeconds: 0, recent24h: 0, failureReasons: {} },
  '/api/chats': [],
  '/api/llm/optimize': { prompt: 'H3 prompt', lint: { ok: true, errors: 0, warnings: 0, chars: 900, scale: 'OK', issues: [] }, keyUsed: 'sk-a...z' },
  '/api/prompt/lint': { ok: true, errors: 0, warnings: 1, chars: 900, scale: 'OK', issues: [{ level: 'WARN', code: 'X', message: 'm' }] },
  '/api/jobs/batch': { created: 2, jobs: [] },
}
function fakeFetch(url, opts = {}) {
  calls.push({ url, method: opts.method || 'GET', body: opts.body })
  const k = url.split('?')[0]
  if (routes[k] !== undefined) return Promise.resolve(resp(routes[k]))
  return Promise.resolve(resp({ ok: true, id: 'job_new', status: 'pending' }))
}

const alerts = []
const sandbox = {
  document, fetch: fakeFetch, alert: (m) => alerts.push(String(m)), confirm: () => true,
  console, Date, JSON, Math, Number, String, Object, Array, RegExp, Error, Promise,
  TextDecoder, encodeURIComponent, decodeURIComponent,
}
sandbox.window = sandbox
sandbox.globalThis = sandbox

console.log('=== 前端（已配置 Key 路径）===\n')

const run = async () => {
  sandbox.__doc = document; sandbox.__fetch = fakeFetch
  sandbox.__alert = (m) => alerts.push(String(m)); sandbox.__confirm = () => true
  sandbox.__console = console; sandbox.__setTimeout = setTimeout
  const wrapped = `
const document = globalThis.__doc; const fetch = globalThis.__fetch;
const alert = globalThis.__alert; const confirm = globalThis.__confirm;
const console = globalThis.__console; const setInterval = () => 0;
const setTimeout = globalThis.__setTimeout;
${appJs}`
  vm.createContext(sandbox)
  await vm.runInContext(`(async () => { ${wrapped} })()`, sandbox, { filename: 'app.js' })
  await new Promise((r) => setTimeout(r, 100))
}

try { await run() }
catch (e) { console.error('FAIL 启动异常\n     ' + e.stack); failures++; }

check('配置 Key 后生成按钮启用', () => {
  if (registry.get('submitBtn').disabled !== false) throw new Error('submitBtn 应启用')
})
check('配置 Key 后聊天按钮启用', () => {
  if (registry.get('chatSendBtn').disabled !== false) throw new Error('chatSendBtn 应启用')
})
check('国内站徽章显示已配置', () => {
  const t = registry.get('cnBadge').textContent
  if (!t.includes('已配置')) throw new Error(`cnBadge: ${t}`)
})
check('未配置的国际站徽章显示未填 Key', () => {
  const t = registry.get('intlBadge').textContent
  if (!t.includes('未填')) throw new Error(`intlBadge: ${t}`)
})

// --- interaction: submit a job ---
await (async () => {
  registry.get('prompt').value = '雨夜霓虹'
  registry.get('seconds').value = '5'
  registry.get('aspect').value = '16:9'
  registry.get('mode').value = 'text'
  registry.get('seed').value = ''
  registry.get('firstFrame').value = ''; registry.get('lastFrame').value = ''
  registry.get('images').value = ''; registry.get('audios').value = ''
  await registry.get('submitBtn')._h?.click?.() ?? null
  await new Promise((r) => setTimeout(r, 30))
})()

check('点击生成会 POST /api/jobs 并带上区域与提示词', () => {
  const c = calls.find((x) => x.url === '/api/jobs' && x.method === 'POST')
  if (!c) throw new Error('未提交任务')
  const body = JSON.parse(c.body)
  if (body.region !== 'cn') throw new Error(`region 错误: ${body.region}`)
  if (body.prompt !== '雨夜霓虹') throw new Error(`prompt 错误: ${body.prompt}`)
})

// --- interaction: lint ---
await (async () => {
  registry.get('prompt').value = 'integrated_multimodal_description: x'
  await registry.get('lintBtn')._h?.click?.()
  await new Promise((r) => setTimeout(r, 30))
})()
check('点击机检会调用 /api/prompt/lint 并渲染结果', () => {
  const c = calls.find((x) => x.url === '/api/prompt/lint')
  if (!c) throw new Error('未调用机检')
  const box = registry.get('lintBox')
  const shown = (box.textContent || '') + (box.innerHTML || '')
  if (!/通过|有问题|错误/.test(shown)) throw new Error(`机检框未渲染: ${shown.slice(0, 100)}`)
})

console.log(`\n${failures ? `${failures} FAILED` : '全部通过'}`)
process.exitCode = failures ? 1 : 0
