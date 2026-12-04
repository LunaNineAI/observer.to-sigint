export const CLIP_MAX_BYTES = 8 * 1024 * 1024
export const CLIP_MAX_SECONDS = 15
export const STILL_MAX_BYTES = 1_500_000
export const VISIT_GAP_MS = 2 * 60 * 1000
export const AUTO_CLIP_SECONDS = 8
export const MOTION_COOLDOWN_MS = 60_000
export const MOTION_SAMPLE_GAP_MS = 500
export const MOTION_CHANGE_LEVEL = 24
export const MOTION_CHANGE_RATIO = 0.08

export type RecordMode = 'auto' | 'manual'

export function recordModeOf(value: unknown): RecordMode {
  return value === 'manual' ? 'manual' : 'auto'
}

export function motionTriggered(previous: ArrayLike<number>, next: ArrayLike<number>, gapMs: number): boolean {
  if (!Number.isFinite(gapMs) || gapMs < MOTION_SAMPLE_GAP_MS) return false
  if (previous.length === 0 || previous.length !== next.length) return false
  let changed = 0
  for (let i = 0; i < previous.length; i++) {
    if (Math.abs(previous[i] - next[i]) > MOTION_CHANGE_LEVEL) changed += 1
  }
  return changed / previous.length > MOTION_CHANGE_RATIO
}

export function clipOwnerPath(workspaceId: string, clipId: string): string | null {
  if (!UUID.test(workspaceId) || !UUID.test(clipId)) return null
  return `${workspaceId}/${clipId}.mp4`
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
const RECENT_MS = 7 * 24 * 60 * 60 * 1000
const VIDEO_SAMPLE = new Set(['avc1', 'avc3', 'hvc1', 'hev1', 'vp08', 'vp09', 'av01', 'mp4v'])
const LEAF = new Set([
  'ftyp', 'mdat', 'free', 'skip', 'wide', 'uuid', 'mvhd', 'tkhd', 'mdhd', 'hdlr', 'stsd', 'stts', 'stsc', 'stsz', 'stz2',
  'stco', 'co64', 'stss', 'ctts', 'vmhd', 'smhd', 'nmhd', 'hmhd', 'dref', 'elst', 'iods', 'colr', 'pasp', 'btrt',
  'esds', 'avcC', 'hvcC', 'mehd', 'trex', 'mfhd', 'tfhd', 'tfdt', 'trun',
])
const SENSITIVE_KEY = /face|embedding|landmark|template|faceprint|owner|vin|dmv|registration/i

export type CameraDevice = 'mac' | 'android'

export interface VisitPoint {
  cameraId: string
  siteId: string
  at: string
}

export function recentTime(value: unknown, now = Date.now()): string {
  if (typeof value !== 'string') return new Date(now).toISOString()
  const parsed = Date.parse(value)
  if (!Number.isFinite(parsed) || Math.abs(now - parsed) > RECENT_MS) return new Date(now).toISOString()
  return new Date(parsed).toISOString()
}

export function cameraStartAllowed(input: {
  consentAccepted: boolean
  signConfirmedAt: string | null
  aimBlocked: boolean
  suspended: boolean
}): { ok: true } | { ok: false; reason: string } {
  if (!input.consentAccepted) return { ok: false, reason: 'current terms are required' }
  if (!input.signConfirmedAt) return { ok: false, reason: 'a recording notice is required' }
  if (input.aimBlocked) return { ok: false, reason: 'this camera is blocked until it is moved' }
  if (input.suspended) return { ok: false, reason: 'account is suspended' }
  return { ok: true }
}

export function rejectSensitiveFields(value: unknown): string | null {
  return walkSensitive(value, 0)
}

function walkSensitive(value: unknown, depth: number): string | null {
  if (depth > 8) return 'record is too deep'
  if (Array.isArray(value)) {
    if (value.length > 16 && value.every((item) => typeof item === 'number')) return 'appearance vector is not stored'
    for (const item of value) {
      const reason = walkSensitive(item, depth + 1)
      if (reason) return reason
    }
    return null
  }
  if (!value || typeof value !== 'object') return null
  for (const [key, item] of Object.entries(value)) {
    if (SENSITIVE_KEY.test(key)) return 'that field is not stored'
    const reason = walkSensitive(item, depth + 1)
    if (reason) return reason
  }
  return null
}

export function assessClip(bytes: Uint8Array, seconds: number): { ok: true; seconds: number } | { ok: false; reason: string } {
  if (!Number.isFinite(seconds) || seconds <= 0 || seconds > CLIP_MAX_SECONDS) return { ok: false, reason: 'clip is too long' }
  if (bytes.byteLength === 0 || bytes.byteLength > CLIP_MAX_BYTES) return { ok: false, reason: 'clip is too large' }
  const media = inspectMp4(bytes)
  if (!media.ok) return media
  if (media.audio) return { ok: false, reason: 'audio is not recorded' }
  if (media.seconds != null && (media.seconds > CLIP_MAX_SECONDS + 0.5 || Math.abs(media.seconds - seconds) > 1.5)) {
    return { ok: false, reason: 'clip duration does not match' }
  }
  return { ok: true, seconds }
}

export function assessStill(bytes: Uint8Array): { ok: true } | { ok: false; reason: string } {
  if (bytes.byteLength < 4 || bytes.byteLength > STILL_MAX_BYTES) return { ok: false, reason: 'still is too large' }
  if (bytes[0] !== 0xff || bytes[1] !== 0xd8 || bytes[2] !== 0xff) return { ok: false, reason: 'still must be a jpeg' }
  return { ok: true }
}

export function assessVisit(points: VisitPoint[]): { ok: true; siteId: string; startedAt: string; endedAt: string } | { ok: false; reason: string } {
  if (points.length < 1 || points.length > 32) return { ok: false, reason: 'visit is invalid' }
  const siteId = points[0]?.siteId
  if (!siteId || !UUID.test(siteId)) return { ok: false, reason: 'visit is invalid' }
  const times: number[] = []
  for (const point of points) {
    if (point.siteId !== siteId) return { ok: false, reason: 'a visit stays on one site' }
    if (!UUID.test(point.cameraId)) return { ok: false, reason: 'visit is invalid' }
    const at = Date.parse(point.at)
    if (!Number.isFinite(at)) return { ok: false, reason: 'visit is invalid' }
    times.push(at)
  }
  times.sort((a, b) => a - b)
  const day = new Date(times[0]).toISOString().slice(0, 10)
  for (let i = 1; i < times.length; i++) {
    if (new Date(times[i]).toISOString().slice(0, 10) !== day) return { ok: false, reason: 'a visit stays on one day' }
    if (times[i] - times[i - 1] > VISIT_GAP_MS) return { ok: false, reason: 'a visit does not continue past a gap' }
  }
  return {
    ok: true,
    siteId,
    startedAt: new Date(times[0]).toISOString(),
    endedAt: new Date(times[times.length - 1]).toISOString(),
  }
}

const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'

export function decodeBase64(value: string, maxChars: number): Uint8Array | null {
  if (!value || value.length > maxChars || value.length % 4 === 1) return null
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(value)) return null
  const clean = value.replace(/=+$/, '')
  const bytes: number[] = []
  for (let i = 0; i < clean.length; i += 4) {
    const a = B64.indexOf(clean[i] ?? '')
    const b = B64.indexOf(clean[i + 1] ?? '')
    const c = clean[i + 2] == null ? -2 : B64.indexOf(clean[i + 2] ?? '')
    const d = clean[i + 3] == null ? -2 : B64.indexOf(clean[i + 3] ?? '')
    if (a < 0 || b < 0 || c === -1 || d === -1) return null
    bytes.push((a << 2) | (b >> 4))
    if (c >= 0) bytes.push(((b & 15) << 4) | (c >> 2))
    if (d >= 0) bytes.push(((c & 3) << 6) | d)
  }
  return bytes.length ? Uint8Array.from(bytes) : null
}

interface Mp4Inspection {
  ok: true
  audio: boolean
  seconds: number | null
}

function inspectMp4(bytes: Uint8Array): Mp4Inspection | { ok: false; reason: string } {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  let audio = false
  let sawFtyp = false
  let sawVideo = false
  let seconds: number | null = null
  function walk(start: number, end: number, depth: number): boolean {
    if (depth > 32) return false
    let cursor = start
    while (cursor + 8 <= end) {
      const size32 = view.getUint32(cursor)
      const type = ascii(bytes, cursor + 4, 4)
      let header = 8
      let size = size32
      if (size32 === 1) {
        if (cursor + 16 > end) return false
        const large = view.getUint32(cursor + 8) * 2 ** 32 + view.getUint32(cursor + 12)
        if (!Number.isFinite(large) || large < 16) return false
        size = large
        header = 16
      } else if (size32 === 0) {
        size = end - cursor
      }
      if (size < header || cursor + size > end) return false
      const content = cursor + header
      const boxEnd = cursor + size
      if (type === 'ftyp') sawFtyp = true
      if (type === 'smhd') audio = true
      if (type === 'hdlr' && content + 12 <= boxEnd) {
        const handler = ascii(bytes, content + 8, 4)
        if (handler === 'soun') audio = true
      }
      if (type === 'mvhd' && seconds == null) seconds = mvhdSeconds(view, content, boxEnd)
      if (type === 'stsd') {
        const formats = stsdFormats(view, bytes, content, boxEnd)
        if (!formats) return false
        for (const format of formats) {
          if (VIDEO_SAMPLE.has(format)) sawVideo = true
          else audio = true
        }
      }
      if (!LEAF.has(type)) {
        const child = type === 'meta' && content < boxEnd && bytes[content] === 0 ? content + 4 : content
        if (child > boxEnd || !walk(child, boxEnd, depth + 1)) return false
      }
      cursor = boxEnd
    }
    return true
  }
  if (!walk(0, bytes.byteLength, 0) || !sawFtyp) return { ok: false, reason: 'clip must be a silent video file' }
  if (audio) return { ok: true, audio, seconds }
  if (!sawVideo) return { ok: false, reason: 'clip must be a silent video file' }
  return { ok: true, audio, seconds }
}

function stsdFormats(view: DataView, bytes: Uint8Array, content: number, boxEnd: number): string[] | null {
  if (content + 8 > boxEnd) return null
  let cursor = content + 8
  const formats: string[] = []
  while (cursor + 8 <= boxEnd) {
    const size = view.getUint32(cursor)
    const format = ascii(bytes, cursor + 4, 4)
    if (size < 8 || cursor + size > boxEnd) return null
    formats.push(format)
    cursor += size
  }
  if (cursor !== boxEnd) return null
  return formats
}

function mvhdSeconds(view: DataView, content: number, boxEnd: number): number | null {
  if (content >= boxEnd) return null
  const version = view.getUint8(content)
  if (version === 0) {
    if (content + 20 > boxEnd) return null
    const timescale = view.getUint32(content + 12)
    const duration = view.getUint32(content + 16)
    if (timescale === 0) return null
    return duration / timescale
  }
  if (version === 1) {
    if (content + 32 > boxEnd) return null
    const timescale = view.getUint32(content + 20)
    const duration = view.getUint32(content + 24) * 2 ** 32 + view.getUint32(content + 28)
    if (timescale === 0) return null
    return duration / timescale
  }
  return null
}

function ascii(bytes: Uint8Array, offset: number, length: number): string {
  let out = ''
  for (let i = 0; i < length; i++) out += String.fromCharCode(bytes[offset + i] ?? 0)
  return out
}
