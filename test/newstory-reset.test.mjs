/**
 * Regression: starting a new story must clear the previous story's selected
 * accompaniment (mergeAudio) and reset the merge-audio button UI. Otherwise a
 * stale background track silently carries into the next story's merge.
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
  catch (e) { console.error(`FAIL ${name}\n     ${e.stack}`); failures++ }
}
const acheck = async (name, fn) => {
  try { await fn(); console.log(`ok   ${name}`) }
  catch (e) { console.error(`FAIL ${name}\n     ${e.stack}`); failures++ }
}

function makeEl(id, tag = 'div') {
  return {
    id, tagName: tag.toUpperCase(), style: {}, dataset: {}, children: [], _text: '', _html: '',
    value: '', checked: false, disabled: false, className: '', placeholder: '',
    classList: { _s: new Set(), add() {}, remove() {}, toggle() {}, contains() { return false } },
    get textContent() { return this._text }, set textContent(v) { this._text = String(v); this._html = '' },
    get innerHTML() { return this._html }, set innerHTML(v) { this._html = String(v); this.children = [] },
    appendChild(c) { this.children.push(c); return c },
    addEventListener() {}, removeEventListener() {},
    querySelector() { return null }, querySelectorAll() { return [] },
    getAttribute() { return null }, setAttribute() {}, focus() {}, scrollIntoView() {},
  }
}

const registry = new Map()
for (const id of htmlIds) registry.set(id, makeEl(id))
const document = {
  getElementById(id) { if (!registry.has(id)) registry.set(id, makeEl(id)); return registry.get(id) },
  createElement(tag) { return makeEl('', tag) },
  querySelector() { return null }, querySelectorAll() { return [] }, addEventListener() {},
}

const CONFIG = {
  regions: {
    cn: { label: '国内站', configured: true, baseUrl: 'https://x', console: 'x', note: '' },
    intl: { label: '国际站', configured: false, baseUrl: 'https://y', console: 'y', note: '' },
  },
}
const resp = (p) => ({ ok: true, status: 200, json: async () => JSON.parse(JSON.stringify(p)), text: async () => '' })
const routes = {
  '/api/config': CONFIG,
  '/api/state': { regions: {}, events: [] },
  '/api/jobs': [],
  '/api/stats': { total: 0, completed: 0, failed: 0, active: 0, successRate: 0, failureReasons: {} },
  '/api/chats': [],
  '/api/templates': [],
}
const fetchStub = (url) => {
  const key = url.split('?')[0]
  return key in routes ? Promise.resolve(resp(routes[key])) : Promise.resolve({ ok: false, status: 404, json: async () => ({}) })
}

const sandbox = {
  document,
  window: { addEventListener() {}, location: { href: '' } },
  fetch: fetchStub,
  alert() {}, confirm: () => true, console,
  setInterval: () => 0, setTimeout: () => 0, clearInterval() {},
  Date, JSON, Math, Number, String, Object, Array, RegExp, Error, Promise,
  TextDecoder, encodeURIComponent, decodeURIComponent,
}
sandbox.globalThis = sandbox

const wrapped = `
const document = globalThis.__doc;
const fetch = globalThis.__fetch;
const alert = globalThis.__alert;
const confirm = globalThis.__confirm;
const console = globalThis.__console;
const setInterval = () => 0;
const setTimeout = () => 0;
${appJs}
globalThis.__newStory = newStory;
globalThis.__setMergeAudio = (v) => { mergeAudio = v; updateMergeAudioUI() };
globalThis.__getMergeAudio = () => mergeAudio;
`

console.log('=== newStory 重置伴奏状态回归测试 ===\n')
try {
  sandbox.__doc = document
  sandbox.__fetch = fetchStub
  sandbox.__alert = () => {}
  sandbox.__confirm = () => true
  sandbox.__console = console
  vm.createContext(sandbox)
  await vm.runInContext(`(async () => { ${wrapped} })()`, sandbox, { filename: 'app.js' })
} catch (e) {
  console.error(`FAIL 启动 app.js 抛出异常\n     ${e.stack}`)
  process.exit(1)
}

check('初始无伴奏', () => {
  if (sandbox.__getMergeAudio() !== null) throw new Error('初始 mergeAudio 应为 null')
})

await acheck('newStory 清空已选伴奏', async () => {
  sandbox.__setMergeAudio({ url: '/media/old.mp3', name: 'old.mp3' })
  if (!sandbox.__getMergeAudio()) throw new Error('前置：伴奏未设置成功')
  await sandbox.__newStory()
  if (sandbox.__getMergeAudio() !== null) throw new Error('newStory 后 mergeAudio 未清空')
})

await acheck('newStory 还原伴奏按钮文案', async () => {
  sandbox.__setMergeAudio({ url: '/media/old.mp3', name: 'old.mp3' })
  await sandbox.__newStory()
  const txt = registry.get('mvAudioBtn').textContent
  if (!txt.includes('选择伴奏')) throw new Error(`按钮文案未重置: ${txt}`)
})

console.log(`\n${failures ? `${failures} FAILED` : '全部通过'}`)
process.exitCode = failures ? 1 : 0
