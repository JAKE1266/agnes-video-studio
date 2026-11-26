/**
 * Local media (uploaded images / music) helpers.
 *
 * Uploads land in data/media/ and are referenced as `/media/<file>` URLs.
 * A local URL means nothing to the remote Agnes API, so before a job is
 * created the runner resolves any /media/ reference into a base64 data URL
 * (resolveMediaRef). Remote http(s) URLs pass through untouched.
 */
import fs from 'node:fs'
import path from 'node:path'

export const IMAGE_EXTS = ['.png', '.jpg', '.jpeg', '.webp', '.gif']
export const AUDIO_EXTS = ['.mp3', '.wav', '.m4a', '.aac', '.ogg', '.flac']

const MIME = {
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg',
  '.webp': 'image/webp', '.gif': 'image/gif',
  '.mp3': 'audio/mpeg', '.wav': 'audio/wav', '.m4a': 'audio/mp4',
  '.aac': 'audio/aac', '.ogg': 'audio/ogg', '.flac': 'audio/flac',
}

export function mediaMime(name) {
  return MIME[path.extname(name).toLowerCase()] ?? 'application/octet-stream'
}

/** Is the extension allowed for this upload kind? Returns the ext or null. */
export function validateUploadName(name, kind) {
  const ext = path.extname(String(name ?? '')).toLowerCase()
  const allowed = kind === 'image' ? IMAGE_EXTS : AUDIO_EXTS
  return allowed.includes(ext) ? ext : null
}

/** Collision-free local filename, keeps the original extension. */
export function mediaFileName(ext) {
  return `m_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}${ext}`
}

export function isLocalMediaRef(ref) {
  return typeof ref === 'string' && ref.startsWith('/media/')
}

/**
 * Turn a /media/… reference into a data URL the Agnes API can consume.
 * Anything else (https URLs, already-inline data URLs, null) passes through.
 * A missing local file also passes through so the API can report the error.
 */
export function resolveMediaRef(ref, mediaDir) {
  if (!isLocalMediaRef(ref)) return ref
  const file = path.join(mediaDir, path.basename(ref))
  try {
    const b64 = fs.readFileSync(file).toString('base64')
    return `data:${mediaMime(file)};base64,${b64}`
  } catch {
    return ref
  }
}
