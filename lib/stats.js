/**
 * Job statistics — aggregate counters for the dashboard.
 * Pure function over the job list so it is trivially testable.
 */

// All in-flight states: queued at submit, creating, and the raw Agnes poll
// statuses copied verbatim onto jobs by the runner. Keep in sync with the
// frontend ACTIVE set in public/app.js.
const ACTIVE = new Set(['pending', 'creating', 'queued', 'processing', 'in_progress', 'running'])

export function computeStats(jobs = [], now = Date.now()) {
  const s = {
    total: jobs.length,
    completed: 0,
    failed: 0,
    active: 0,
    byRegion: {},
    byStatus: {},
    successRate: 0,
    avgDurationMs: 0,
    totalSeconds: 0,
    recent24h: 0,
    failureReasons: {},
  }
  let finished = 0
  let durationSum = 0
  let durationCount = 0

  for (const j of jobs) {
    s.byStatus[j.status] = (s.byStatus[j.status] ?? 0) + 1
    const region = j.region ?? 'cn'
    s.byRegion[region] = s.byRegion[region] ?? { total: 0, completed: 0, failed: 0, active: 0 }
    s.byRegion[region].total++

    if (j.status === 'completed') {
      s.completed++; s.byRegion[region].completed++
      finished++
      s.totalSeconds += Number(j.request?.seconds) || 0
    } else if (j.status === 'failed') {
      s.failed++; s.byRegion[region].failed++
      finished++
      const msg = j.error?.message ?? '未知错误'
      // Bucket by the leading HTTP code / category so reasons stay readable.
      const code = j.error?.code ?? 'ERROR'
      const key = j.error?.status ? `HTTP ${j.error.status}` : code
      s.failureReasons[key] = (s.failureReasons[key] ?? 0) + 1
      void msg
    } else if (ACTIVE.has(j.status)) {
      s.active++; s.byRegion[region].active++
    }

    if (j.finishedAt && j.createdAt && j.finishedAt > j.createdAt) {
      durationSum += j.finishedAt - j.createdAt
      durationCount++
    }
    const age = now - (j.createdAt ?? 0)
    if (age >= 0 && age < 24 * 3600 * 1000) s.recent24h++ // ignore future timestamps
  }

  s.successRate = finished ? s.completed / finished : 0
  s.avgDurationMs = durationCount ? durationSum / durationCount : 0
  return s
}
