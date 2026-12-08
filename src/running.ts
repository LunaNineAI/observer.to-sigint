const FUTURE_SKEW_MS = 2_000

export const pageStartedAt = Date.now()

export function runningSince(now: number, startedAt: unknown, fallback: number): number {
  if (typeof startedAt !== 'number' || !Number.isFinite(startedAt) || startedAt <= 0) return fallback
  if (!Number.isFinite(now) || startedAt > now + FUTURE_SKEW_MS) return fallback
  return startedAt
}

export function runningLabel(elapsedMs: number): string {
  const total = Number.isFinite(elapsedMs) ? Math.max(0, Math.floor(elapsedMs / 1000)) : 0
  const hours = Math.floor(total / 3600)
  const minutes = Math.floor((total % 3600) / 60)
  const seconds = total % 60
  const ss = String(seconds).padStart(2, '0')
  if (hours > 0) return `${hours}:${String(minutes).padStart(2, '0')}:${ss}`
  return `${minutes}:${ss}`
}
