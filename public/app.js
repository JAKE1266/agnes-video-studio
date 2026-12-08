/* Agnes Video Studio — frontend */

const $ = (id) => document.getElementById(id)
let config = null
let activeRegion = 'cn'
let chatHistory = []
let chatBusy = false
let currentSessionId = null
let keyState = null
let lastJobsSig = ''
let lastJobs = []

/* ============ utils ============ */
// Translate a structured server error into a short, actionable Chinese hint.
// The raw server message is kept appended for diagnosis.
function friendlyError(data, status) {
  const code = data?.code ?? ''
  const raw = data?.error || `HTTP ${status}`
  const hints = {
    NO_KEY: '未配置 API Key，请先在「API Key 池」添加',
    RATE_LIMIT: '触发限流，请稍等片刻再试',
    BAD_JSON: '请求格式有误，请检查输入',
    TOO_LARGE: '文件过大，请压缩后重试',
    BAD_REGION: '未知站点，请重新选择',
  }
  let hint = hints[code]
  if (!hint) {
    if (status === 401 || status === 403) hint = 'Key 无效或已过期，请删除后重新添加'
    else if (status === 429) hint = '请求过于频繁，请稍候'
    else if (status >= 500) hint = '服务暂时不可用，请稍后重试'
  }
  return hint ? `${hint}（${raw}）` : raw
}
async function api(path, opts) {
  const res = await fetch(path, opts)
  // Parse defensively: a gateway 502 may return HTML, not JSON.
  let data
  try { data = await res.json() } catch { data = {} }
  if (!res.ok) {
    const err = new Error(friendlyError(data, res.status))
    err.code = data?.code ?? ''
    err.status = res.status
    throw err
  }
  return data
}
/** Upload a local file (raw body) and return its /media/… URL. */
async function uploadFile(file, kind) {
  const r = await api(`/api/upload/${kind}?name=${encodeURIComponent(file.name)}`, { method: 'POST', body: file })
  return r.url
}
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]))
const jsArg = (s) => String(s ?? '')
  .replace(/&/g, '&amp;')   // FIRST: so later entities (&#39;) cannot be decoded by the HTML parser
  .replace(/\\/g, '\\\\')
  .replace(/'/g, "\\'")
  .replace(/"/g, '&quot;')
  .replace(/</g, '&lt;')
  .replace(/>/g, '&gt;')
const fmtMs = (ms) => (!ms || ms <= 0 ? '—' : ms >= 1000 ? `${(ms / 1000).toFixed(0)}s` : `${ms}ms`)
const fmtTime = (ts) => (ts ? new Date(ts).toLocaleString('zh-CN', { hour12: false, month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }) : '')
const fmtElapsed = (ms) => {
  const s = Math.max(0, Math.floor(ms / 1000))
  if (s < 60) return `${s}s`
  const m = Math.floor(s / 60)
  return `${m}m${String(s % 60).padStart(2, '0')}s`
}
const fmtBytes = (n) => (!n ? '' : n > 1048576 ? `${(n / 1048576).toFixed(1)}MB` : `${(n / 1024).toFixed(0)}KB`)

/* ============ config ============ */
async function loadConfig() {
  config = await api('/api/config')
  for (const k of ['cn', 'intl']) {
    const r = config.regions?.[k]
    const el = $(`${k}Badge`)
    if (!r || !el) continue
    el.textContent = `${r.label} ${r.configured ? '✓ 已配置' : '⚠ 未填 Key'}`
    el.className = `badge ${r.configured ? 'ok' : 'no'}`
  }
  updateRegionUI()
}
function updateRegionUI() {
  const r = config?.regions?.[activeRegion]
  $('btnCn').classList.toggle('on', activeRegion === 'cn')
  $('btnIntl').classList.toggle('on', activeRegion === 'intl')
  if (!r) return
  const ready = !!r.configured
  $('submitBtn').disabled = !ready
  $('batchBtn').disabled = !ready
  $('optimizeBtn').disabled = !ready
  $('lintBtn').disabled = false
  $('chatSendBtn').disabled = !ready || chatBusy
  $('regionHint').innerHTML = ready
    ? `${esc(r.label)} · ${esc(r.baseUrl)}${r.console ? ` · <a href="${esc(r.console)}" target="_blank" style="color:var(--accent)">控制台 ↗</a>` : ''}`
    : `${esc(r.label)} 未配置 Key：${r.console ? `<a href="${esc(r.console)}" target="_blank" style="color:var(--accent)">免费注册 ↗</a> 后在上方填入` : '请在上方填入'}`
}
function setRegion(r) { activeRegion = r; updateRegionUI(); renderKeys() }

/* ============ keys ============ */
function renderKeys() {
  const keys = keyState?.regions?.[activeRegion]?.keys ?? []
  const el = $('keyList')
  if (!el) return
  $('keyCount').textContent = keys.length ? `${keys.length} 个` : ''
  if (!keys.length) { el.innerHTML = '<span style="font-size:12px;color:var(--dimmer)">还没有 Key</span>'; return }
  el.innerHTML = keys.map((k) => {
    const cls = k.invalid ? 'bad' : k.cooling ? 'cool' : ''
    const icon = k.invalid ? '✗' : k.cooling ? '❄' : '✓'
    const tip = k.invalid ? (k.lastError || '已失效') : `使用 ${k.uses} 次 · 错误 ${k.errors} 次${k.cooling ? ` · 冷却 ${fmtMs(k.cooldownRemainingMs)}` : ''}`
    return `<span class="chip ${cls}" title="${esc(tip)}">${esc(k.masked)} ${icon}<a href="#" onclick="removeKey('${jsArg(k.masked)}',event)">×</a></span>`
  }).join('')
}
async function addKey() {
  const val = $('newKey').value.trim()
  if (!val) return alert('先填 Key')
  const keys = val.split(/[,;\s]+/).filter(Boolean)
  await api('/api/keys', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ [activeRegion]: { add: keys } }) })
  $('newKey').value = ''
  await loadConfig(); await refresh()
  alert(`已添加 ${keys.length} 个 Key`)
}
async function removeKey(masked, ev) {
  ev?.preventDefault()
  await api('/api/keys', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ [activeRegion]: { remove: [masked] } }) })
  await loadConfig(); await refresh()
}
async function clearKeys() {
  if (!confirm(`清除${config.regions[activeRegion].label}的所有 Key？`)) return
  await api('/api/keys', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ [activeRegion]: { clear: true } }) })
  await loadConfig(); await refresh()
}

/* ============ state / stats ============ */
function govHtml(g) {
  const keys = g.keys ?? []
  const bad = keys.filter((k) => k.invalid).length
  const cool = keys.filter((k) => k.cooling).length
  const row = (k, v, cls = '') => `<div><span class="k">${k}</span><span class="v ${cls}">${v}</span></div>`
  return [
    row('状态', `${g.state}${g.openRemainingMs > 0 ? ` ${fmtMs(g.openRemainingMs)}` : ''}`, `st-${g.state}`),
    row('429 占比', `${(g.window429Rate * 100).toFixed(0)}% / ${(g.threshold * 100).toFixed(0)}%`),
    row('窗口样本', `${g.window429}/${g.windowSamples}`),
    row('创建等待', fmtMs(g.createWaitMs)),
    row('已创建', g.stats.created),
    row('累计 429', g.stats.rateLimited),
    row('熔断次数', g.stats.tripped),
    row('Key', `${keys.length}${cool ? ` · 冷却 ${cool}` : ''}${bad ? ` · 失效 ${bad}` : ''}`),
  ].join('')
}
async function loadState() {
  const st = await api('/api/state')
  keyState = st
  for (const k of ['cn', 'intl']) {
    const g = st.regions?.[k]
    if (!g) continue
    $(`gov${k === 'cn' ? 'Cn' : 'Intl'}`).innerHTML = govHtml(g)
    const badge = $(`${k}State`)
    badge.textContent = g.state
    badge.className = `st-${g.state}`
    badge.style.float = 'right'
    badge.style.color = ''
  }
  renderKeys()
  $('events').innerHTML = (st.events ?? []).slice(-40).reverse().map((e) =>
    `<div><span class="r-${e.region}">${esc(e.region)}</span> ${esc(e.type)}${e.rate ? ` ${esc(e.rate)}` : ''}${e.reason ? ` ${esc(e.reason)}` : ''}</div>`
  ).join('') || '<div>暂无事件</div>'
}
async function loadStats() {
  try {
    const s = await api('/api/stats')
    const pct = (s.successRate * 100).toFixed(0)
    const cell = (k, v, cls = '') => `<div class="stat"><div class="k">${k}</div><div class="v ${cls}">${v}</div></div>`
    $('statsBox').innerHTML = [
      cell('总任务', s.total),
      cell('完成', s.completed, 'ok'),
      cell('失败', s.failed, s.failed ? 'bad' : ''),
      cell('进行中', s.active, s.active ? 'warn' : ''),
    ].join('')
    const reasons = Object.entries(s.failureReasons ?? {})
    $('statsFailures').innerHTML = reasons.length
      ? `失败原因：${reasons.map(([k, v]) => `${esc(k)} ×${v}`).join(' · ')}`
      : (s.total ? `成功率 ${pct}% · 平均耗时 ${s.avgDurationMs ? fmtMs(s.avgDurationMs) : '—'} · 累计视频 ${s.totalSeconds}s` : '')
    $('statsRange').textContent = s.total ? `国内 ${s.byRegion?.cn?.total ?? 0} · 国际 ${s.byRegion?.intl?.total ?? 0} · 近24h ${s.recent24h}` : ''
  } catch {}
}

/* ============ jobs ============ */
const ACTIVE = new Set(['pending', 'creating', 'queued', 'processing', 'in_progress', 'running'])
const isActive = (j) => ACTIVE.has(j.status)
const JOBS_RENDER_CAP = 60   // DOM cap: <video preload=metadata> is heavy
let jobsRenderAll = false
function jobSig(j) {
  return [j.id, j.status, j.progress, j.phase, j.videoId, j.videoUrl, j.localVideo, j.localBytes, j.downloadError, j.error?.message, j.keyUsed].join('|')
}
function statusPill(j) {
  if (j.status === 'completed') return '<span class="pill s-completed">已完成</span>'
  if (j.status === 'failed') return '<span class="pill s-failed">失败</span>'
  const map = { pending: '排队中', creating: '创建中', queued: '排队中', processing: '生成中', in_progress: '生成中', running: '生成中' }
  return `<span class="pill s-active">${esc(map[j.status] ?? j.status)}</span>`
}
async function loadJobs() {
  const all = await api('/api/jobs')
  lastJobs = all
  // Batch-retry affordance is computed from ALL jobs, independent of filters,
  // and updated even when the filtered render early-returns.
  const failedCount = all.filter((j) => j.status === 'failed').length
  const rbtn = $('retryFailedBtn')
  rbtn.style.display = failedCount ? 'inline-block' : 'none'
  rbtn.textContent = `↻ 重试全部失败 (${failedCount})`
  const fS = $('filterStatus').value
  const fR = $('filterRegion').value
  const fQ = $('filterSearch').value.trim().toLowerCase()
  const jobs = all.filter((j) => {
    if (fR && j.region !== fR) return false
    if (fS === 'active' && !isActive(j)) return false
    if (fS && fS !== 'active' && j.status !== fS) return false
    if (fQ && !String(j.request?.prompt ?? '').toLowerCase().includes(fQ)) return false
    return true
  })
  $('jobCount').textContent = jobs.length === all.length ? `共 ${all.length} 个` : `${jobs.length} / ${all.length} 个`
  if (!jobs.length) {
    lastJobsSig = ''
    $('jobs').innerHTML = `<div class="empty"><div class="ico">🎬</div>${all.length ? '没有符合筛选条件的任务' : '还没有任务，在左侧填提示词开始生成'}</div>`
    return
  }
  const sig = jobs.slice(0, jobsRenderAll ? undefined : JOBS_RENDER_CAP).map(jobSig).join('\n') + `|${jobs.length}|${jobsRenderAll ? 'all' : 'cap'}`
  if (sig === lastJobsSig) return
  // A <video>'s paused state is a DOM PROPERTY, not an HTML attribute — the
  // old `video:not([paused])` attribute selector matched EVERY video, so once
  // any job had a video the list froze forever (no new jobs / status updates
  // until a full refresh). Only skip while a video is genuinely playing.
  const videoEls = [...document.querySelectorAll('#jobs video')]
  if (videoEls.some((v) => !v.paused && !v.ended)) return
  const savedPos = videoEls.map((v) => [v.src, v.currentTime])
  lastJobsSig = sig

  // Render at most JOBS_RENDER_CAP cards; hundreds of <video preload=metadata>
  // elements make the tab crawl. "显示全部" expands for the session.
  const shown = jobsRenderAll ? jobs : jobs.slice(0, JOBS_RENDER_CAP)

  $('jobs').innerHTML = shown.map((j) => {
    const active = isActive(j)
    const region = j.region === 'cn' ? 'cn' : 'intl'
    const regionLabel = j.region === 'cn' ? '国内' : '国际'
    const p = Math.max(0, Math.min(100, Number(j.progress) || 0))
    // Agnes reports no intermediate %, so when a job is active but progress is
    // 0 we show an indeterminate striped bar instead of an invisible 0-width one.
    const indeterminate = active && p === 0
    const elapsed = active && j.createdAt ? `<span class="elapsed" data-since="${j.createdAt}">${fmtElapsed(Date.now() - j.createdAt)}</span>` : ''

    const links = []
    if (j.localVideo) {
      links.push(`<a href="${esc(j.localVideo)}" download>下载到本地</a>`)
      if (j.localBytes) links.push(fmtBytes(j.localBytes))
    }
    if (j.videoUrl) links.push(`<a href="${esc(j.videoUrl)}" target="_blank">${j.localVideo ? '在线原片' : '在线视频'} ↗</a>`)
    if (j.downloadError) links.push(`<span style="color:var(--warn)">本地下载失败: ${esc(j.downloadError)}</span>`)
    const playSrc = j.localVideo || j.videoUrl

    return `<div class="job">
      <div class="job-top">
        <span class="pill ${region}">${regionLabel}</span>
        ${statusPill(j)}
        <span class="job-meta">${j.request?.seconds ?? '?'}s · ${esc(j.request?.aspectRatio ?? '')}${j.keyUsed ? ` · ${esc(j.keyUsed)}` : ''} · ${fmtTime(j.createdAt)}</span>
      </div>
      <div class="job-prompt" onclick="this.classList.toggle('open')">${esc(j.request?.prompt ?? '')}</div>
      ${active ? `<div class="prog">
        <div class="prog-bar"><div class="prog-fill ${indeterminate ? 'indet' : ''}" style="${indeterminate ? '' : `width:${p}%`}"></div></div>
        <div class="prog-txt"><span>${esc(j.phase || '处理中…')}</span><span>${indeterminate ? elapsed : `<span class="pct">${p}%</span> · ${elapsed}`}</span></div>
      </div>` : ''}
      ${!active && j.phase ? `<div class="job-msg">${esc(j.phase)}</div>` : ''}
      ${j.status === 'failed' ? `<div class="job-msg err">${esc(j.error?.message ?? '')}</div>` : ''}
      ${playSrc ? `<video src="${esc(playSrc)}" controls preload="metadata"></video><div class="dl-row">${links.join('<span>·</span>')}</div>` : ''}
      <div class="job-actions">
        ${active ? `<button class="btn-mini danger" onclick="cancelJob('${jsArg(j.id)}')">取消</button>` : ''}
        ${(j.status === 'failed' || j.status === 'completed') ? `<button class="btn-mini" onclick="actJob('${jsArg(j.id)}','retry')">重试</button>` : ''}
        ${j.videoId && j.status !== 'completed' ? `<button class="btn-mini" onclick="actJob('${jsArg(j.id)}','resume')">续传</button>` : ''}
        ${j.status === 'completed' ? `<button class="btn-mini" onclick="reusePrompt('${jsArg(j.id)}')">再生成</button>` : ''}
        <button class="btn-mini" style="margin-left:auto" onclick="delJob('${jsArg(j.id)}')">删除</button>
      </div>
    </div>`
  }).join('') + (jobs.length > shown.length
    ? `<button id="jobsMoreBtn" class="btn-ghost" style="width:100%;margin-top:6px">显示全部 ${jobs.length} 个任务（当前仅渲染前 ${shown.length} 个）</button>`
    : '')
  const moreBtn = document.getElementById('jobsMoreBtn')
  if (moreBtn) moreBtn.addEventListener('click', () => { jobsRenderAll = true; lastJobsSig = ''; loadJobs() })
  // Restore paused videos' playback position after the re-render.
  if (savedPos.length) {
    for (const v of document.querySelectorAll('#jobs video')) {
      const hit = savedPos.find(([src]) => src === v.src)
      if (hit && hit[1] > 0) { try { v.currentTime = hit[1] } catch {} }
    }
  }
}
function reusePrompt(id) {
  const j = lastJobs.find((x) => x.id === id)
  if (!j) return
  $('prompt').value = j.request.prompt
  if (j.request.seconds) $('seconds').value = j.request.seconds
  if (j.request.aspectRatio) $('aspect').value = j.request.aspectRatio
  $('prompt').focus()
  $('prompt').scrollIntoView({ behavior: 'smooth', block: 'center' })
}
async function delJob(id) {
  if (!confirm('删除这个任务？本地视频也会删除。')) return
  await api(`/api/jobs/${id}`, { method: 'DELETE' })
  lastJobsSig = ''; refresh()
}
async function cancelJob(id) {
  if (!confirm('取消这个任务？')) return
  await api(`/api/jobs/${id}`, { method: 'DELETE' })
  lastJobsSig = ''; refresh()
}
async function actJob(id, action) {
  try { await api(`/api/jobs/${id}/${action}`, { method: 'POST' }); lastJobsSig = ''; refresh() }
  catch (e) { alert('操作失败: ' + e.message) }
}

/** Retry every failed job (sequentially — creation is globally paced anyway). */
async function retryFailedJobs() {
  const failed = lastJobs.filter((j) => j.status === 'failed')
  if (!failed.length) return
  if (!confirm(`重试全部 ${failed.length} 个失败任务？`)) return
  const btn = $('retryFailedBtn')
  btn.disabled = true
  for (const j of failed) {
    try { await api(`/api/jobs/${j.id}/retry`, { method: 'POST' }) } catch {}
  }
  btn.disabled = false
  lastJobsSig = ''
  refresh()
}

/* ============ submit ============ */
function buildBody() {
  const body = {
    region: activeRegion,
    prompt: $('prompt').value.trim(),
    seconds: Number($('seconds').value) || 5,
    aspectRatio: $('aspect').value,
    mode: $('mode').value,
  }
  const seed = $('seed').value.trim()
  if (seed) body.seed = Number(seed)
  if (body.mode === 'keyframe') {
    if ($('firstFrame').value.trim()) body.firstFrame = $('firstFrame').value.trim()
    if ($('lastFrame').value.trim()) body.lastFrame = $('lastFrame').value.trim()
  } else if (body.mode === 'reference') {
    const imgs = $('images').value.split(',').map((s) => s.trim()).filter(Boolean)
    const auds = $('audios').value.split(',').map((s) => s.trim()).filter(Boolean)
    if (imgs.length) body.images = imgs
    if (auds.length) body.audios = auds
  }
  return body
}
async function submit() {
  // Guard BEFORE building the body: Ctrl/Cmd+Enter calls this directly,
  // bypassing the button's disabled state. Slow networks otherwise allow
  // repeated keydowns -> duplicate jobs -> double billing.
  if ($('submitBtn').disabled) return
  const body = buildBody()
  if (!body.prompt) return alert('请先填提示词')
  const btn = $('submitBtn')
  btn.disabled = true; btn.textContent = '提交中…'
  try {
    await api('/api/jobs', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
    $('prompt').value = ''
    lastJobsSig = ''; refresh()
  } catch (e) { alert('提交失败: ' + e.message) }
  finally { btn.textContent = '生成视频'; btn.disabled = !config?.regions?.[activeRegion]?.configured }
}
async function batchSubmit() {
  if ($('batchBtn').disabled) return // Ctrl/Cmd+Enter guard (see submit())
  const prompts = $('batchPrompts').value.split('\n').map((s) => s.trim()).filter(Boolean)
  if (!prompts.length) return alert('请填批量提示词')
  if (prompts.length > 50) return alert('一次最多 50 条')
  const body = buildBody(); delete body.prompt; body.prompts = prompts
  const btn = $('batchBtn')
  btn.disabled = true; btn.textContent = '提交中…'
  try {
    const r = await api('/api/jobs/batch', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
    $('batchPrompts').value = ''
    lastJobsSig = ''; refresh()
    alert(`已提交 ${r.created} 个任务`)
  } catch (e) { alert('批量失败: ' + e.message) }
  finally { btn.textContent = '批量生成'; btn.disabled = !config?.regions?.[activeRegion]?.configured }
}
function toggleMedia() { $('mediaFields').style.display = $('mode').value === 'text' ? 'none' : 'block' }

/* ============ media uploads (first/last frame, reference images/audio) ============ */
/** Wire one 📁 button + hidden file input; fills `inputId` with /media/ URLs. */
function wireUpload(btnId, fileId, inputId, { kind = 'image', multiple = false, maxMb = 10 } = {}) {
  $(btnId).addEventListener('click', () => $(fileId).click())
  $(fileId).addEventListener('change', async () => {
    const files = [...$(fileId).files]
    if (!files.length) return
    const btn = $(btnId)
    btn.disabled = true; btn.textContent = '上传中…'
    try {
      const urls = []
      for (const f of files.slice(0, 5)) {
        if (f.size > maxMb * 1048576) throw new Error(`${f.name} 超过 ${maxMb}MB`)
        urls.push(await uploadFile(f, kind))
      }
      const input = $(inputId)
      if (multiple) {
        const cur = input.value.split(',').map((s) => s.trim()).filter(Boolean)
        input.value = [...cur, ...urls].join(', ')
      } else {
        input.value = urls[0] ?? input.value
      }
      renderMediaPreview()
    } catch (e) { alert('上传失败: ' + e.message) }
    finally { btn.disabled = false; btn.textContent = '📁 上传'; $(fileId).value = '' }
  })
}

/* ---- thumbnail preview strip for the image fields ---- */
function mediaUrls() {
  const out = []
  const ff = $('firstFrame').value.trim(); if (ff) out.push(ff)
  const lf = $('lastFrame').value.trim(); if (lf) out.push(lf)
  for (const u of $('images').value.split(',').map((s) => s.trim()).filter(Boolean)) out.push(u)
  return out
}

function renderMediaPreview() {
  const el = $('mediaPreview')
  if (!el) return
  const urls = mediaUrls()
  if (!urls.length) { el.style.display = 'none'; el.innerHTML = ''; return }
  el.style.display = 'flex'
  el.innerHTML = urls.map((u) => `<span class="thumbbox"><img class="thumb" src="${esc(u)}" alt=""><a class="thumb-x" data-url="${esc(u)}" title="移除这张图">✕</a></span>`).join('')
  for (const x of el.querySelectorAll('.thumb-x')) {
    x.addEventListener('click', () => removeMediaUrl(x.dataset.url))
  }
}

function removeMediaUrl(url) {
  for (const id of ['firstFrame', 'lastFrame', 'images']) {
    const parts = $(id).value.split(',').map((s) => s.trim()).filter(Boolean)
    if (parts.includes(url)) $(id).value = parts.filter((p) => p !== url).join(', ')
  }
  renderMediaPreview()
}
wireUpload('ffUpBtn', 'ffUp', 'firstFrame')
wireUpload('lfUpBtn', 'lfUp', 'lastFrame')
wireUpload('imgsUpBtn', 'imgsUp', 'images', { multiple: true })
wireUpload('audsUpBtn', 'audsUp', 'audios', { kind: 'audio', multiple: true, maxMb: 40 })
for (const id of ['firstFrame', 'lastFrame', 'images']) {
  $(id).addEventListener('change', renderMediaPreview)
}
function toggleBatch() {
  const on = $('batchBox').style.display === 'none'
  $('batchBox').style.display = on ? 'block' : 'none'
  $('batchBtn').style.display = on ? 'block' : 'none'
  $('submitBtn').style.display = on ? 'none' : 'block'
  $('batchToggle').textContent = on ? '单条 ◂' : '批量 ▸'
}

/* ============ lint / compile ============ */
function renderLint(lint) {
  const el = $('lintBox')
  if (!lint) return
  el.style.display = 'block'
  el.style.color = lint.ok ? 'var(--ok)' : 'var(--warn)'
  const head = `${lint.ok ? '✓ 通过' : '⚠ 有问题'} · ${lint.errors} 错误 / ${lint.warnings} 警告 · ${lint.chars} 字 · ${lint.scale}`
  el.textContent = [head, ...lint.issues.slice(0, 8).map((i) => `  [${i.level}] ${i.code}: ${i.message}`)].join('\n')
}
async function lintCurrent() {
  const t = $('prompt').value.trim()
  if (!t) return alert('先填提示词')
  try {
    const rule = $('compileRule')?.value || 'h3'
    renderLint(await api('/api/prompt/lint', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ prompt: t, seconds: Number($('seconds').value) || 5, mode: $('mode').value, rule }) }))
  } catch (e) { alert('机检失败: ' + e.message) }
}
async function optimizePrompt() {
  const idea = $('prompt').value.trim()
  if (!idea) return alert('先写一句粗略想法')
  const btn = $('optimizeBtn')
  btn.disabled = true; btn.textContent = '编译中…'
  const rule = $('compileRule')?.value || 'h3'
  try {
    const r = await api('/api/llm/optimize', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        region: activeRegion, prompt: idea, rule,
        mode: $('mode').value, seconds: Number($('seconds').value) || 5, aspectRatio: $('aspect').value,
        firstFrame: $('firstFrame').value.trim() || undefined,
        lastFrame: $('lastFrame').value.trim() || undefined,
        images: $('images').value.split(',').map((s) => s.trim()).filter(Boolean),
        audios: $('audios').value.split(',').map((s) => s.trim()).filter(Boolean),
      }),
    })
    $('prompt').value = r.prompt
    renderLint(r.lint)
  } catch (e) { alert('编译失败: ' + e.message) }
  finally { btn.textContent = '✨ 编译'; btn.disabled = !config?.regions?.[activeRegion]?.configured }
}

/* ============ chat ============ */
/**
 * Minimal, XSS-safe markdown for assistant replies: the input is HTML-escaped
 * FIRST, then a small whitelist of transforms runs on escaped text — so no
 * raw markup from the model can ever reach innerHTML.
 */
function mdLite(text) {
  let s = String(text ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]))
  const blocks = []
  s = s.replace(/```([\s\S]*?)```/g, (_, code) => {
    blocks.push(code.replace(/^[a-zA-Z0-9_-]+\n/, ''))   // drop language tag line
    return `\u0000${blocks.length - 1}\u0000`
  })
  s = s.replace(/`([^`\n]+)`/g, '<code style="background:var(--card2);padding:1px 5px;border-radius:4px;font-size:12px">$1</code>')
  s = s.replace(/\*\*([^*\n]+)\*\*/g, '<strong>$1</strong>')
  s = s.replace(/\n/g, '<br>')
  s = s.replace(/\u0000(\d+)\u0000/g, (_, i) =>
    `<pre style="background:var(--bg2);border:1px solid var(--line);border-radius:8px;padding:9px 11px;font:12px/1.55 ui-monospace,monospace;overflow-x:auto;margin:5px 0;white-space:pre-wrap">${blocks[Number(i)] ?? ''}</pre>`)
  return s
}

function appendChat(text, who = 'a', label = '') {
  const box = $('chatBox')
  const el = document.createElement('div')
  el.className = `msg ${who}`
  const names = { u: '你', a: 'Agnes', e: '错误', t: '工具' }
  el.innerHTML = `<span class="who">${esc(label || names[who] || '')}</span>`
  const body = document.createElement('span')
  if (who === 'a') body.innerHTML = mdLite(text)
  else body.textContent = text
  el.appendChild(body)
  box.appendChild(el)
  box.scrollTop = box.scrollHeight
  return body
}
function initModels() {
  const models = config?.llm?.models ?? []
  $('llmModel').innerHTML = models.map((m) => `<option value="${esc(m.id)}">${esc(m.name)}</option>`).join('')
  if (config?.llm?.defaultModel) $('llmModel').value = config.llm.defaultModel
}
async function loadSessions() {
  try {
    const list = await api('/api/chats')
    $('chatSessions').innerHTML = list.slice(0, 10).map((s) =>
      `<span class="sess ${s.id === currentSessionId ? 'on' : ''}" onclick="openSession('${jsArg(s.id)}')">${esc(s.title)}<button class="sess-del" onclick="deleteSession('${jsArg(s.id)}',event)" title="删除会话">×</button></span>`
    ).join('')
  } catch {}
}
let sessionLoadSeq = 0
async function openSession(id) {
  if (chatBusy) return alert('请等当前回复完成后再切换会话')
  const seq = ++sessionLoadSeq
  const s = await api(`/api/chats/${id}`)
  // A reply may have started (or another session opened) during the await.
  // Discard the stale response so we don't wipe freshly-typed messages.
  if (seq !== sessionLoadSeq || chatBusy) return
  currentSessionId = s.id
  chatHistory = (s.messages ?? []).filter((m) => m.role === 'user' || m.role === 'assistant')
  $('chatBox').innerHTML = ''
  for (const m of chatHistory) appendChat(m.content, m.role === 'user' ? 'u' : 'a')
  loadSessions()
}
async function saveSession() {
  if (!chatHistory.length) return
  const title = chatHistory.find((m) => m.role === 'user')?.content.slice(0, 28) ?? '新对话'
  try {
    const s = await api('/api/chats', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id: currentSessionId, title, messages: chatHistory }) })
    currentSessionId = s.id
    loadSessions()
  } catch {}
}
async function deleteSession(id, ev) {
  ev?.stopPropagation?.()
  if (chatBusy) return alert('请等当前回复完成后再删除会话')
  if (!confirm('删除这个会话？')) return
  sessionLoadSeq++ // invalidate any in-flight openSession
  try {
    await api(`/api/chats/${encodeURIComponent(id)}`, { method: 'DELETE' })
    if (chatBusy) return // don't clobber an active conversation
    if (currentSessionId === id) newChat() // clears + reloads sessions
    else loadSessions()
  } catch (e) { alert('删除失败: ' + e.message) }
}
function newChat() {
  if (chatBusy) return alert('请等当前回复完成后再新建会话')
  currentSessionId = null
  chatHistory = []
  $('chatBox').innerHTML = ''
  appendChat('新对话。可以直接说「生成一个 XX 的视频」，我会帮你提交。', 'a')
  loadSessions()
}
async function readSse(res, onEvent) {
  const reader = res.body.getReader()
  const dec = new TextDecoder()
  let buf = ''
  const emitBlock = (block) => {
    const line = block.split(/\r?\n/).find((l) => l.startsWith('data:'))
    if (!line) return
    try { onEvent(JSON.parse(line.slice(5).trim())) } catch {}
  }
  while (true) {
    const { value, done } = await reader.read()
    if (done) break
    buf += dec.decode(value, { stream: true })
    // Normalize the WHOLE buffer, not just the new chunk: a `\r` at the end of
    // one chunk and `\n` at the start of the next must still be paired.
    buf = buf.replace(/\r\n/g, '\n')
    let i
    while ((i = buf.indexOf('\n\n')) >= 0) {
      emitBlock(buf.slice(0, i))
      buf = buf.slice(i + 2)
    }
  }
  // Flush a trailing event that wasn't terminated with a blank line.
  if (buf.trim()) emitBlock(buf)
}
async function sendChat() {
  if (chatBusy) return
  const text = $('chatInput').value.trim()
  if (!text) return
  $('chatInput').value = ''
  chatBusy = true
  $('chatSendBtn').disabled = true
  chatHistory.push({ role: 'user', content: text })
  appendChat(text, 'u')
  try {
    if ($('agentMode').checked) await agentChat()
    else await plainChat()
    await saveSession()
  } catch (e) { appendChat(e.message, 'e') }
  finally { chatBusy = false; $('chatSendBtn').disabled = !config?.regions?.[activeRegion]?.configured }
}
async function plainChat() {
  // Don't create the assistant bubble until content actually arrives, so a
  // failed fetch doesn't leave an empty ghost bubble behind.
  let body = null
  let acc = ''
  const res = await fetch('/api/llm/stream', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ region: activeRegion, messages: chatHistory, model: $('llmModel').value, thinking: $('llmThinking').checked, maxTokens: 2048 }),
  })
  if (!res.ok) throw new Error((await res.json()).error || `HTTP ${res.status}`)
  let streamErr = ''
  await readSse(res, (ev) => {
    if (ev.error) streamErr = ev.error // shown once via the thrown error below
    if (ev.content) {
      if (!body) body = appendChat('', 'a')
      acc += ev.content; body.textContent = acc; $('chatBox').scrollTop = $('chatBox').scrollHeight
    }
  })
  if (streamErr) throw new Error(streamErr) // don't persist a half/errored conversation
  if (acc) {
    // Final render with markdown (stream stays plain text while in flight).
    body.innerHTML = mdLite(acc)
    chatHistory.push({ role: 'assistant', content: acc })
  }
}
async function agentChat() {
  const res = await fetch('/api/llm/agent', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ region: activeRegion, messages: chatHistory }),
  })
  if (!res.ok) throw new Error((await res.json()).error || `HTTP ${res.status}`)
  let final = ''
  let usedTool = false
  let streamErr = ''
  await readSse(res, (ev) => {
    if (ev.type === 'assistant') { appendChat(ev.content, 'a'); final = ev.content }
    else if (ev.type === 'tool_call') {
      usedTool = true
      const labels = { generate_video: '生成视频', decompose_story: '拆解分镜', run_story: '开始生成', get_story: '查故事进度', list_stories: '列出故事', lint_prompt: '机检提示词', list_jobs: '查任务' }
      const args = Object.entries(ev.args ?? {}).map(([k, v]) => `${k}=${String(v).slice(0, 36)}`).join(', ')
      appendChat(`🔧 ${labels[ev.name] ?? ev.name}(${args})`, 't')
    } else if (ev.type === 'tool_result') appendChat(String(ev.result).slice(0, 150), 't')
    else if (ev.type === 'error') streamErr = ev.message // shown once via the thrown error below
    else if (ev.type === 'final' && ev.content && ev.content !== final) { appendChat(ev.content, 'a'); final = ev.content }
  })
  if (streamErr) throw new Error(streamErr) // don't persist a half/errored conversation
  if (final) chatHistory.push({ role: 'assistant', content: final })
  if (usedTool) { lastJobsSig = ''; refresh() }
}

/* ============ workflow: story -> shots -> videos ============ */
let currentStory = null
let wfPolling = null
let wfMode = 'story'   // 'story' | 'music'

function setWfMode(mode) {
  wfMode = mode
  // Header tabs (story / music / dashboard) and the in-card workflow tabs
  // (story / music) are separate elements — keep both in sync.
  $('tabStory').classList.toggle('on', mode === 'story')
  $('tabMusic').classList.toggle('on', mode === 'music')
  $('tabDashboard').classList.toggle('on', mode === 'dashboard')
  $('wfTabStory').classList.toggle('on', mode === 'story')
  $('wfTabMusic').classList.toggle('on', mode === 'music')
  // The workflow card only has story/music panes. The dashboard is a separate
  // card that is always visible, so just refresh it.
  $('paneStory').style.display = mode === 'story' ? 'block' : 'none'
  $('paneMusic').style.display = mode === 'music' ? 'block' : 'none'
  if (mode === 'dashboard') loadDashboardStats()
  if (mode === 'music' && !$('mvParsed').textContent) {
    $('mvParsed').textContent = '贴入歌词后可点「解析歌词预览」检查时间标签'
  }
}

/* ---- music MV: lyrics -> storyboard ---- */
async function parseLyricsPreview() {
  const lyrics = $('mvLyrics').value.trim()
  if (!lyrics) return alert('请先贴歌词')
  try {
    const r = await api('/api/music/parse', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ lyrics }),
    })
    const head = r.timed ? `✓ 识别到 ${r.count} 句带时间标签` : `⚠ 无时间标签，将按 ${r.count} 句均分时间轴`
    const lines = r.first.map((f) => `  ${f.start != null ? clockStr(f.start) : '—'}  ${f.text}`).join('\n')
    $('mvParsed').textContent = `${head}\n${lines}`
    $('mvParsed').style.color = r.timed ? 'var(--ok)' : 'var(--warn)'
  } catch (e) { $('mvParsed').textContent = '解析失败: ' + e.message }
}

function clockStr(sec) {
  const m = Math.floor(sec / 60), s = Math.floor(sec % 60)
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`
}

async function decomposeMusic() {
  const lyrics = $('mvLyrics').value.trim()
  if (!lyrics) return alert('请先贴歌词')
  const btn = $('mvDecomposeBtn')
  const range = $('mvShotRange').value.split(',').map(Number)
  btn.disabled = true; btn.textContent = '生成中…'
  $('wfStatus').textContent = '正在分析歌词结构并生成分镜，约 10-30 秒…'
  try {
    const s = await api('/api/music/decompose', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        region: activeRegion, lyrics,
        bpm: Number($('mvBpm').value) || undefined,
        duration: Number($('mvDuration').value) || undefined,
        aspectRatio: $('mvAspect').value,
        shotRange: range,
        style: $('mvStyle').value.trim(),
      }),
    })
    showStory(s)
    $('wfStatus').textContent = `已拆出 ${s.shots.length} 个镜头（${s.bpm ? s.bpm + ' BPM · ' : ''}${s.shots.reduce((a, x) => a + (+x.seconds || 0), 0)}s）`
  } catch (e) {
    $('wfStatus').textContent = ''
    alert('生成失败: ' + e.message)
  } finally {
    btn.disabled = false; btn.textContent = '生成MV分镜'
  }
}

function renderShots({ skipIfEditing = false } = {}) {
  if (!currentStory) return
  // A 4s poll must not destroy an in-progress textarea edit (change fires on
  // blur, so the draft isn't in currentStory yet). Defer this rebuild.
  if (skipIfEditing && $('wfShotList')?.contains(document.activeElement) &&
      /^(TEXTAREA|INPUT)$/.test(document.activeElement?.tagName ?? '')) return
  const shots = currentStory.shots ?? []
  $('wfShotCount').textContent = `${shots.length} 个镜头 · 共 ${shots.reduce((a, s) => a + (+s.seconds || 0), 0)}s`
  $('wfShotList').innerHTML = shots.map((s, i) => {
    const st = s.status || 'pending'
    const pill = st === 'completed' ? '<span class="pill s-completed">完成</span>'
      : st === 'failed' ? '<span class="pill s-failed">失败</span>'
        : (st === 'pending' ? '' : '<span class="pill s-active">生成中</span>')
    const video = s.localVideo || s.videoUrl
    return `<div class="job" style="padding:12px">
      <div class="job-top">
        <span class="pill cn" style="background:var(--card2);color:var(--dim)">镜头 ${s.n}</span>
        ${pill}
        <span class="job-meta">
          <input data-shotsec="${i}" type="number" min="4" max="12" value="${+s.seconds || 5}"
            style="width:54px;padding:3px 6px;font-size:11.5px" title="时长(秒),4–12">s
          ${s.transition ? ` · ${esc(s.transition)}` : ''}
        </span>
        ${st === 'failed' ? `<button class="btn-mini" onclick="retryShot(${i})" style="margin-left:8px">重试此镜</button>` : ''}
      </div>
      <textarea data-shot="${i}" style="min-height:64px;font-size:12.5px;margin-top:8px">${esc(s.prompt)}</textarea>
      ${s.error ? `<div class="job-msg err">${esc(s.error)}</div>` : ''}
      ${video ? `<video src="${esc(video)}" controls preload="metadata" style="max-height:200px"></video>` : ''}
    </div>`
  }).join('')
  // Persist prompt/seconds edits on change.
  const saveShotEdits = async () => {
    await api(`/api/stories/${currentStory.id}`, {
      method: 'PATCH', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ shots: currentStory.shots.map((x) => ({ prompt: x.prompt, seconds: x.seconds, transition: x.transition })) }),
    })
    $('wfShotCount').textContent = `${shots.length} 个镜头 · 共 ${shots.reduce((a, s) => a + (+s.seconds || 0), 0)}s`
  }
  for (const ta of $('wfShotList').querySelectorAll('textarea[data-shot]')) {
    ta.addEventListener('change', async () => {
      currentStory.shots[Number(ta.dataset.shot)].prompt = ta.value
      await saveShotEdits()
    })
  }
  for (const inp of $('wfShotList').querySelectorAll('input[data-shotsec]')) {
    inp.addEventListener('change', async () => {
      const idx = Number(inp.dataset.shotsec)
      const sec = Math.min(12, Math.max(4, Math.round(Number(inp.value) || 5)))
      inp.value = sec
      currentStory.shots[idx].seconds = String(sec)
      await saveShotEdits()
    })
  }
  const done = shots.filter((s) => s.status === 'completed' && (s.localVideo || s.videoUrl)).length
  // Merge needs BOTH the feature enabled and a working ffmpeg binary — otherwise
  // clicking just yields a 400 "ffmpeg 不可用".
  const mergeOk = config?.workflow?.merge && config?.workflow?.ffmpeg
  $('wfMergeBtn').disabled = done < 1 || !mergeOk
  $('wfZipBtn').disabled = shots.filter((s) => s.localVideo).length < 1
  $('wfMergeBtn').textContent = !config?.workflow?.merge ? '合并已在配置关闭'
    : !config?.workflow?.ffmpeg ? '合并不可用(无ffmpeg)'
    : `合并成片 (${done})`
}

/** Retry ONE failed shot: run_story skips completed shots, so this only
 *  (re)creates the failed one. Poll keeps the UI live. */
async function retryShot(idx) {
  if (!currentStory) return
  try {
    await api(`/api/stories/${currentStory.id}/run`, { method: 'POST' })
    $('wfCancelBtn').style.display = 'block'
    $('wfStatus').textContent = `已开始重试镜头 ${currentStory.shots[idx]?.n ?? idx + 1}（自动跳过已完成镜头）…`
    startWfPoll()
  } catch (e) { alert('重试失败: ' + e.message) }
}

function showStory(story) {
  currentStory = story
  $('wfStory').value = story.story ?? ''
  $('wfAspect').value = story.aspectRatio ?? '16:9'
  $('wfStyle').value = story.style ?? ''
  $('wfShotsBox').style.display = story.shots?.length ? 'block' : 'none'
  $('wfDecomposeBtn').textContent = story.shots?.length ? '重新拆解' : '拆解分镜'
  $('wfNewBtn').style.display = story.shots?.length ? 'block' : 'none'
  $('wfStatus').textContent = story.shots?.length
    ? `${story.title} · ${story.status}${story.status === 'generating' ? '（生成中，自动刷新）' : ''}`
    : ''
  mergeAudio = story.audio ? { url: story.audio, name: story.audioTitle || story.audio.split('/').pop(), duration: story.audioDuration ?? null } : null
  updateMergeAudioUI()
  renderShots()
  renderMerged(story)
  if (story.status === 'generating' && !wfPolling) startWfPoll()
}

function renderMerged(story) {
  const el = $('wfMerged')
  if (!story?.mergedVideo) { el.style.display = 'none'; mergedSig = ''; return }
  el.style.display = 'block'
  // Rebuilding innerHTML recreates the <video> and resets playback — only
  // re-render when the video or the timeline data actually changed. mergedAt
  // in the URL also cache-busts re-merges (same path, new file).
  const sig = `${story.mergedVideo}|${story.mergedAt ?? 0}|${(story.shotDurations ?? []).join(',')}`
  if (sig === mergedSig) return
  mergedSig = sig
  const videoSrc = `${story.mergedVideo}?t=${story.mergedAt ?? 0}`
  // Timeline chips use the measured clip durations (fallback: requested
  // seconds); only shots that made it into the merge appear.
  const shots = (story.shots ?? []).filter((x) => x.localVideo)
  const durs = shots.map((s, i) => {
    const d = story.shotDurations?.[i]
    return d && d > 0.3 ? d : (+s.seconds || 0)
  })
  let acc = 0
  const chips = shots.map((s, i) => {
    const start = acc; acc += durs[i]
    return `<span class="tl-chip" data-start="${start.toFixed(2)}">镜头 ${s.n} · ${clockStr(start)}</span>`
  }).join('')
  el.innerHTML = `<div class="card-h" style="margin-bottom:8px">成片</div>
    <video src="${esc(videoSrc)}" controls preload="metadata"></video>
    ${chips ? `<div class="tl" id="mergedTimeline">${chips}</div><div class="hint">点时间戳跳到对应镜头</div>` : ''}
    <div class="dl-row"><a href="${esc(story.mergedVideo)}" download>下载成片</a>${story.id ? `<a href="/api/stories/${story.id}/srt">字幕 SRT</a>` : ''}${story.mergedNote ? `<span>·</span><span>${esc(story.mergedNote)}</span>` : ''}</div>`
  for (const chip of el.querySelectorAll('.tl-chip')) {
    chip.addEventListener('click', () => {
      const v = el.querySelector('video')
      if (!v) return
      v.currentTime = Number(chip.dataset.start)
      v.play().catch(() => {})
    })
  }
}

async function decompose() {
  const story = $('wfStory').value.trim()
  if (!story) return alert('请先写故事')
  const btn = $('wfDecomposeBtn')
  btn.disabled = true; btn.textContent = '拆解中…'
  $('wfStatus').textContent = '正在用 LLM 拆解分镜，约 10-30 秒…'
  try {
    const s = await api('/api/stories', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        region: activeRegion, story,
        shotCount: Number($('wfShots').value),
        aspectRatio: $('wfAspect').value,
        style: $('wfStyle').value.trim(),
      }),
    })
    showStory(s)
    $('wfStatus').textContent = `已拆出 ${s.shots.length} 个镜头，可编辑提示词后开始生成`
  } catch (e) {
    $('wfStatus').textContent = ''
    alert('拆解失败: ' + e.message)
  } finally {
    btn.disabled = false; btn.textContent = '拆解分镜'
  }
}

async function runStory() {
  if (!currentStory) return
  const btn = $('wfRunBtn')
  btn.disabled = true
  try {
    await api(`/api/stories/${currentStory.id}/run`, { method: 'POST' })
    $('wfCancelBtn').style.display = 'block'
    $('wfStatus').textContent = '已开始生成，逐镜头执行中…'
    startWfPoll()
  } catch (e) { alert('启动失败: ' + e.message); btn.disabled = false }
}

async function cancelStory() {
  if (!currentStory) return
  await api(`/api/stories/${currentStory.id}/cancel`, { method: 'POST' })
  $('wfStatus').textContent = '正在停止（当前镜头完成后停止）…'
}

async function mergeStory() {
  if (!currentStory) return
  const btn = $('wfMergeBtn')
  btn.disabled = true; btn.textContent = '合并中…'
  try {
    const r = await api(`/api/stories/${currentStory.id}/merge`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        audio: mergeAudio?.url,   // undefined → server falls back to story.audio
        audioMode: $('audioMode').value,
        audioVolume: Number($('audioVol').value) || 1,
        fadeOut: $('audioFade').checked,
        burnSubtitles: $('burnSubs').checked,
        subtitleFontSize: Number($('subFontSize').value) || 16,
      }),
    })
    currentStory.mergedVideo = r.url
    currentStory.mergedNote = r.note
    currentStory.mergedAt = r.mergedAt
    currentStory.shotDurations = r.shotDurations
    renderMerged(currentStory)
  } catch (e) { alert('合并失败: ' + e.message) }
  finally { btn.disabled = false; renderShots() }
}

/* ---- merge options: music track (mix-in) ---- */
let mergeAudio = null      // { url, name, duration } — current background track
let mergedSig = ''         // renderMerged re-render guard

function updateMergeAudioUI() {
  $('mvAudioBtn').textContent = mergeAudio ? `🎵 ${mergeAudio.name}` : '🎵 选择伴奏'
  $('mvAudioClear').style.display = mergeAudio ? 'inline-block' : 'none'
  const meta = $('mvAudioMeta')
  if (!mergeAudio) { meta.style.display = 'none'; meta.innerHTML = ''; return }
  meta.style.display = 'block'
  const total = currentStory ? currentStory.shots.reduce((a, s) => a + (+s.seconds || 0), 0) : 0
  const dur = mergeAudio.duration ? ` · 时长 ${clockStr(Math.round(mergeAudio.duration))}` : ''
  const fit = mergeAudio.duration && total
    ? ` · 分镜总长 ${clockStr(total)}${Math.abs(mergeAudio.duration - total) > 15 ? '（相差较大，可考虑调整镜头时长）' : ' ✓'}`
    : ''
  meta.innerHTML = `<audio controls src="${esc(mergeAudio.url)}" style="width:100%;max-width:340px;height:32px;display:block"></audio>
    <span>${esc(mergeAudio.name)}${dur}${fit}</span>`
}

function wireMergeAudio() {
  $('mvAudioBtn').addEventListener('click', () => $('mvAudioFile').click())
  $('mvAudioFile').addEventListener('change', async () => {
    const file = $('mvAudioFile').files[0]
    if (!file) return
    const btn = $('mvAudioBtn')
    btn.disabled = true; btn.textContent = '上传中…'
    try {
      if (file.size > 40 * 1048576) throw new Error('音频超过 40MB')
      const r = await api(`/api/upload/audio?name=${encodeURIComponent(file.name)}`, { method: 'POST', body: file })
      mergeAudio = { url: r.url, name: file.name, duration: r.duration ?? null }
      updateMergeAudioUI()
      // Persist onto the story so re-merges (even later sessions) keep it.
      if (currentStory) {
        await api(`/api/stories/${currentStory.id}`, {
          method: 'PATCH', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ audio: r.url, audioTitle: file.name, audioDuration: r.duration ?? null }),
        })
      }
    } catch (e) { alert('伴奏上传失败: ' + e.message) }
    finally { btn.disabled = false; updateMergeAudioUI(); $('mvAudioFile').value = '' }
  })
  $('mvAudioClear').addEventListener('click', async () => {
    mergeAudio = null
    updateMergeAudioUI()
    if (currentStory) {
      try {
        await api(`/api/stories/${currentStory.id}`, {
          method: 'PATCH', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ audio: null, audioTitle: null, audioDuration: null }),
        })
      } catch {}
    }
  })
}
wireMergeAudio()

function zipStory() {
  if (!currentStory) return
  window.location.href = `/api/stories/${currentStory.id}/zip`
}

function startWfPoll() {
  if (wfPolling) return
  wfPolling = setInterval(async () => {
    if (!currentStory) return stopWfPoll()
    try {
      const s = await api(`/api/stories/${currentStory.id}`)
      const wasGenerating = currentStory.status === 'generating'
      currentStory = s
      renderShots({ skipIfEditing: true }) // don't wipe an in-progress edit
      renderMerged(s)
      $('wfStatus').textContent = `${s.title} · ${s.status}`
      if (s.status !== 'generating') {
        stopWfPoll()
        $('wfRunBtn').disabled = false
        $('wfCancelBtn').style.display = 'none'
        if (wasGenerating) {
          $('wfStatus').textContent = `${s.title} · ${s.status} · 完成 ${s.shots.filter((x) => x.status === 'completed').length}/${s.shots.length}`
        }
      }
    } catch (e) {
      stopWfPoll()
      // Don't leave the UI stuck on "生成中…" with no further updates.
      $('wfStatus').textContent = `进度刷新中断：${e.message}。请刷新页面或重新打开该故事。`
    }
  }, 4000)
}
function stopWfPoll() { if (wfPolling) { clearInterval(wfPolling); wfPolling = null } }

async function newStory() {
  stopWfPoll()
  currentStory = null
  mergedSig = ''
  // Reset the accompaniment selection too: a fresh story should not inherit
  // the previous story's music track (showStory() rehydrates it from the new
  // story's own saved audio, if any).
  mergeAudio = null
  updateMergeAudioUI()
  $('wfShotsBox').style.display = 'none'
  $('wfNewBtn').style.display = 'none'
  $('wfMerged').style.display = 'none'
  $('wfStatus').textContent = ''
  $('wfStory').value = ''
  $('wfDecomposeBtn').textContent = '拆解分镜'
  renderStoryList()
}

/* ---- story library: switch between saved stories ---- */
let storyList = []
let storyListSig = ''

async function loadStoryList() {
  try {
    storyList = await api('/api/stories')
    renderStoryList()
  } catch {}
}

function renderStoryList() {
  const el = $('wfList')
  if (!storyList.length) {
    el.style.display = 'none'; el.innerHTML = ''; storyListSig = ''
    return
  }
  // Chips re-render on real changes only (they hold no video state, but a
  // 3s rebuild still flickers hover styles).
  const sig = JSON.stringify(storyList.map((s) => [s.id, s.status, s.doneCount, s.hasMerged, s.updatedAt, currentStory?.id === s.id]))
  if (sig === storyListSig) return
  storyListSig = sig
  el.style.display = 'block'
  el.innerHTML = `<div class="card-h" style="margin-bottom:8px">📚 我的分镜 <span class="grow">${storyList.length} 个</span></div>
    <div class="sessions">${storyList.map((s) => {
      const mark = s.status === 'completed' ? ' ✓' : s.status === 'generating' ? ' ⏳' : s.status === 'failed' ? ' ✗' : ''
      return `<span class="sess${currentStory?.id === s.id ? ' on' : ''}" data-id="${esc(s.id)}" title="${esc(s.title)} · ${esc(s.status)}">${esc(s.title)}${mark} · ${s.shotCount}镜${s.hasMerged ? ' · 有成片' : ''}<a data-del="${esc(s.id)}" title="删除这个故事">✕</a></span>`
    }).join('')}</div>`
  for (const chip of el.querySelectorAll('.sess[data-id]')) {
    chip.addEventListener('click', (ev) => {
      if (ev.target?.dataset?.del) return
      openStory(chip.dataset.id)
    })
  }
  for (const x of el.querySelectorAll('a[data-del]')) {
    x.addEventListener('click', async (ev) => {
      ev.stopPropagation()
      if (!confirm('删除这个故事？（成片与分镜记录一并删除；任务保留在任务列表）')) return
      try { await api(`/api/stories/${x.dataset.del}`, { method: 'DELETE' }) }
      catch (e) { alert('删除失败: ' + e.message) }
      if (currentStory?.id === x.dataset.del) await newStory()
      storyListSig = ''
      loadStoryList()
    })
  }
}

async function openStory(id) {
  try {
    const s = await api(`/api/stories/${id}`)
    setWfMode(s.isMusic ? 'music' : 'story')
    showStory(s)
  } catch (e) { alert('载入失败: ' + e.message) }
}

/* ============ refresh ============ */
async function refresh() {
  // Both stats functions write statsBox/statsFailures/statsRange. Pick exactly
  // one based on the active tab so they don't clobber each other every 3s.
  const stats = wfMode === 'dashboard' ? loadDashboardStats() : loadStats()
  try { await Promise.all([loadState(), loadJobs(), stats, loadStoryList()]) } catch (e) { console.error(e) }
}

/* ============ dashboard ============ */
async function loadDashboardStats() {
  try {
    const s = await api('/api/dashboard/stats')
    const cell = (k, v, cls = '') => `<div class="stat"><div class="k">${k}</div><div class="v ${cls}">${v}</div></div>`
    $('statsBox').innerHTML = [
      cell('总任务', s.totalJobs),
      cell('已完成', s.successCount, 'ok'),
      cell('失败', s.failedCount, s.failedCount ? 'bad' : ''),
      cell('成功率', s.totalJobs ? (s.successRate * 100).toFixed(1) + '%' : '—'),
      cell('Tokens', s.totalTokens ?? 0),
      cell('平均耗时', s.avgDurationSec ? s.avgDurationSec + 's' : '—'),
      cell('平均合并', s.avgMergeSec ? s.avgMergeSec + 's' : '—'),
    ].join('')
    renderTrend(s)
    const fails = s.recentFailures ?? []
    $('statsFailures').innerHTML = fails.length
      ? '最近失败：' + fails.map((f) => `${esc(f.region ?? '')} ${esc(f.error ?? '')}`).join(' · ')
      : ''
    $('statsRange').textContent = `近 ${s.periodHours ?? 24}h`
  } catch {}
}

/** 24h 成功/失败迷你柱状趋势（纯 CSS，无图表库）。 */
function renderTrend(s) {
  const el = $('statsTimeline')
  const tl = s.timeline ?? []
  if (!s.totalJobs || !tl.length) { el.style.display = 'none'; el.innerHTML = ''; return }
  const max = Math.max(...tl.map((b) => b.total), 1)
  const H = 40 // inner pixel height for scaling
  el.style.display = 'block'
  el.innerHTML = `<div class="trend">${tl.map((b) => {
    const ok = b.success ? Math.max(2, Math.round((b.success / max) * H)) : 0
    const bad = b.failed ? Math.max(2, Math.round((b.failed / max) * H)) : 0
    const tip = `${b.hour} · 成功 ${b.success} / 失败 ${b.failed}`
    return `<div class="col" title="${esc(tip)}">${bad ? `<div class="bad" style="height:${bad}px"></div>` : ''}${ok ? `<div class="ok" style="height:${ok}px"></div>` : ''}</div>`
  }).join('')}</div>
  <div class="hint" style="margin-top:5px"><span style="color:var(--ok)">■</span> 成功 <span style="color:var(--err)">■</span> 失败 · 每小时一桶 · ${esc(tl[0].hour)} → ${esc(tl[tl.length - 1].hour)}</div>`
}

/* ============ template library ============ */
let templates = []
async function loadTemplates() {
  try {
    const cat = $('tplCategory').value
    const q = ($('tplSearch').value || '').trim().toLowerCase()
    let all = await api('/api/templates' + (cat ? `?category=${encodeURIComponent(cat)}` : ''))
    if (q) all = all.filter((t) =>
      (t.name || '').toLowerCase().includes(q) ||
      (t.prompt || '').toLowerCase().includes(q) ||
      (t.tagsZh || []).join(' ').includes(q) ||
      (t.tags || []).join(' ').toLowerCase().includes(q))
    templates = all
    $('tplCount').textContent = `${all.length} 个`
    $('tplList').innerHTML = all.length ? all.map((t) => {
      const tags = (t.tagsZh?.length ? t.tagsZh : t.tags || []).slice(0, 4).map((x) => `<span class="pill">${esc(x)}</span>`).join(' ')
      const meta = [
        t.seconds ? `${t.seconds}s` : '',
        t.aspectRatio ?? '',
        { text: '文生视频', keyframe: '首尾帧', reference: '素材参考' }[t.mode] ?? '',
      ].filter(Boolean).map((x) => `<span class="pill" style="background:var(--card2);color:var(--dim)">${esc(x)}</span>`).join(' ')
      return `<div style="border:1px solid var(--line);border-radius:8px;padding:9px 10px;background:rgba(255,255,255,.02)">
        <div style="display:flex;align-items:center;gap:8px;margin-bottom:5px">
          <strong style="font-size:12.5px">${esc(t.name)}</strong>
          <span class="grow"></span>
          <button class="link" onclick="applyTemplate('${jsArg(t.id)}')">应用</button>
          <button class="link dim" onclick="deleteTemplate('${jsArg(t.id)}')" title="删除">✕</button>
        </div>
        <div style="font-size:11px;color:var(--dim);line-height:1.5;max-height:32px;overflow:hidden">${esc(t.prompt)}</div>
        ${meta ? `<div style="margin-top:5px;display:flex;gap:4px;flex-wrap:wrap">${meta}</div>` : ''}
        <div style="margin-top:5px;display:flex;gap:4px;flex-wrap:wrap">${tags}</div>
      </div>`
    }).join('') : '<div class="hint">没有匹配的模板</div>'
  } catch (e) { $('tplHint').textContent = `加载失败: ${e.message}` }
}
function applyTemplate(id) {
  const t = templates.find((x) => x.id === id)
  if (!t) return
  $('prompt').value = t.prompt
  // Templates can carry the form settings captured at save time.
  const applied = []
  if (t.seconds) { $('seconds').value = t.seconds; applied.push(`${t.seconds}s`) }
  if (t.aspectRatio) { $('aspect').value = t.aspectRatio; applied.push(t.aspectRatio) }
  if (t.mode) { $('mode').value = t.mode; toggleMedia(); applied.push({ text: '文生视频', keyframe: '首尾帧', reference: '素材参考' }[t.mode] ?? t.mode) }
  $('tplHint').textContent = `已应用「${t.name}」到提示词框${applied.length ? `（${applied.join(' · ')}）` : ''}`
  $('prompt').focus()
  $('prompt').scrollIntoView({ block: 'center' })
}
async function deleteTemplate(id) {
  if (!confirm('删除这个模板？')) return
  await api('/api/templates/' + encodeURIComponent(id), { method: 'DELETE' })
  await loadTemplates()
}
async function saveCurrentAsTemplate() {
  const name = ($('tplNewName').value || '').trim()
  const prompt = ($('prompt').value || '').trim()
  if (!name) { alert('请填写模板名称'); return }
  if (!prompt) { alert('提示词框为空'); return }
  // Capture the current form settings along with the prompt so applying the
  // template restores the whole setup, not just the text.
  await api('/api/templates', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      name, prompt, category: 'style',
      seconds: String(Number($('seconds').value) || ''),
      aspectRatio: $('aspect').value,
      mode: $('mode').value,
    }),
  })
  $('tplNewName').value = ''
  $('tplHint').textContent = `已保存模板「${name}」（含时长/画幅/模式）`
  await loadTemplates()
}

$('btnCn').addEventListener('click', () => setRegion('cn'))
$('btnIntl').addEventListener('click', () => setRegion('intl'))
$('addKeyBtn').addEventListener('click', addKey)
$('clearKeysBtn').addEventListener('click', clearKeys)
$('newKey').addEventListener('keydown', (e) => { if (e.key === 'Enter') addKey() })
$('submitBtn').addEventListener('click', submit)
$('batchBtn').addEventListener('click', batchSubmit)
$('batchToggle').addEventListener('click', toggleBatch)
$('retryFailedBtn').addEventListener('click', retryFailedJobs)
$('mode').addEventListener('change', toggleMedia)
$('lintBtn').addEventListener('click', lintCurrent)
$('optimizeBtn').addEventListener('click', optimizePrompt)
$('chatSendBtn').addEventListener('click', sendChat)
$('chatInput').addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); sendChat() } })
$('newChatBtn').addEventListener('click', newChat)
$('wfDecomposeBtn').addEventListener('click', decompose)
$('wfRunBtn').addEventListener('click', runStory)
$('wfMergeBtn').addEventListener('click', mergeStory)
$('wfZipBtn').addEventListener('click', zipStory)
$('wfCancelBtn').addEventListener('click', cancelStory)
$('wfNewBtn').addEventListener('click', newStory)
$('tabStory').addEventListener('click', () => setWfMode('story'))
$('tabMusic').addEventListener('click', () => setWfMode('music'))
$('tabDashboard').addEventListener('click', () => setWfMode('dashboard'))
$('wfTabStory').addEventListener('click', () => setWfMode('story'))
$('wfTabMusic').addEventListener('click', () => setWfMode('music'))
$('mvParseBtn').addEventListener('click', parseLyricsPreview)
$('mvDecomposeBtn').addEventListener('click', decomposeMusic)
$('tplRefresh').addEventListener('click', loadTemplates)
$('tplSave').addEventListener('click', saveCurrentAsTemplate)
$('tplCategory').addEventListener('change', loadTemplates)
$('tplSearch').addEventListener('input', loadTemplates)
for (const id of ['filterStatus', 'filterRegion', 'filterSearch']) {
  $(id).addEventListener('input', () => { lastJobsSig = ''; jobsRenderAll = false; loadJobs() })
  $(id).addEventListener('change', () => { lastJobsSig = ''; jobsRenderAll = false; loadJobs() })
}
document.addEventListener('keydown', (e) => {
  if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
    e.preventDefault()
    if (document.activeElement === $('chatInput')) sendChat()
    else if ($('batchBox').style.display !== 'none') batchSubmit()
    else submit()
  }
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); $('prompt').focus() }
})

// 1s ticker keeps the elapsed counters moving between the 20s upstream polls
setInterval(() => {
  for (const el of document.querySelectorAll('.elapsed')) {
    const since = Number(el.dataset.since)
    if (since) el.textContent = fmtElapsed(Date.now() - since)
  }
}, 1000)

await loadConfig()
initModels()
await refresh()
await loadSessions()
await loadTemplates()
setInterval(refresh, 3000)

Object.assign(window, { delJob, actJob, cancelJob, removeKey, openSession, deleteSession, reusePrompt, applyTemplate, deleteTemplate, retryShot })