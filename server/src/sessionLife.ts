export const SESSION_STALE_MS = 3 * 60 * 1000
export const SESSION_PAUSE_GRACE_MS = 15 * 1000
export const DEVICE_SESSION_STALE_HOURS = 12
export const DEVICE_SESSION_STALE_MS = DEVICE_SESSION_STALE_HOURS * 60 * 60 * 1000

const DEVICE_REFRESH_PATHS = new Set([
  '/api/scans',
  '/api/scans/batch',
  '/api/sessions/ping',
  '/api/cameras/clip',
  '/api/cameras/plate',
  '/api/cameras/visit',
])

export interface SessionLiveness {
  revokedAt: Date | null
  lastSeenAt: Date
  pausedAt: Date | null
  client?: string | null
}

const DEVICE_CLIENTS = `'mac', 'android', 'linux'`

export function deviceSession(client: string | null | undefined): boolean {
  return client === 'mac' || client === 'android' || client === 'linux'
}

export function sessionIsLive(row: SessionLiveness, now = Date.now()): boolean {
  if (row.revokedAt) return false
  if (deviceSession(row.client)) return now - row.lastSeenAt.getTime() <= DEVICE_SESSION_STALE_MS
  if (now - row.lastSeenAt.getTime() > SESSION_STALE_MS) return false
  if (row.pausedAt && now - row.pausedAt.getTime() > SESSION_PAUSE_GRACE_MS) return false
  return true
}

export function deviceAddressRefresh(method: string, pathname: string): boolean {
  return method === 'POST' && DEVICE_REFRESH_PATHS.has(pathname)
}

export function deviceFreshSql(clientColumn: string, seenColumn: string): string {
  return `${clientColumn} IN (${DEVICE_CLIENTS}) AND ${seenColumn} >= now() - make_interval(hours => ${DEVICE_SESSION_STALE_HOURS})`
}

export function deviceStaleSql(clientColumn: string, seenColumn: string): string {
  return `${clientColumn} IN (${DEVICE_CLIENTS}) AND ${seenColumn} < now() - make_interval(hours => ${DEVICE_SESSION_STALE_HOURS})`
}

export function browserFreshSql(seenColumn: string, pausedColumn: string): string {
  return `${seenColumn} >= now() - interval '3 minutes' AND (${pausedColumn} IS NULL OR ${pausedColumn} >= now() - interval '15 seconds')`
}

export function browserStaleSql(clientColumn: string, seenColumn: string, pausedColumn: string): string {
  return `${clientColumn} NOT IN (${DEVICE_CLIENTS}) AND (${seenColumn} < now() - interval '3 minutes' OR (${pausedColumn} IS NOT NULL AND ${pausedColumn} < now() - interval '15 seconds'))`
}
