export const SESSION_STALE_MS = 3 * 60 * 1000
export const SESSION_PAUSE_GRACE_MS = 15 * 1000

export interface SessionLiveness {
  revokedAt: Date | null
  lastSeenAt: Date
  pausedAt: Date | null
  client?: string | null
}

export function deviceSession(client: string | null | undefined): boolean {
  return client === 'mac' || client === 'android'
}

export function sessionIsLive(row: SessionLiveness, now = Date.now()): boolean {
  if (row.revokedAt) return false
  if (deviceSession(row.client)) return true
  if (now - row.lastSeenAt.getTime() > SESSION_STALE_MS) return false
  if (row.pausedAt && now - row.pausedAt.getTime() > SESSION_PAUSE_GRACE_MS) return false
  return true
}
