export const LOGIN_LIMIT = 10
export const AUTH_WINDOW_SEC = 15 * 60

export function loginDecision(count: number): 'issue' | 'silent' {
  return count <= LOGIN_LIMIT ? 'issue' : 'silent'
}

export function authBucket(route: string, ip: string, now = Date.now()): string {
  const safeRoute = route.replace(/[^a-z]/g, '').slice(0, 16) || 'auth'
  const safeIp = ip.toLowerCase().replace(/[^0-9a-f:.]/g, '').slice(0, 64) || 'unknown'
  const window = Math.floor(now / (AUTH_WINDOW_SEC * 1000))
  return `auth:${safeRoute}:${safeIp}:${window}`
}

export function authLimit(route: 'request' | 'verify' | 'totp' | 'redeem'): number {
  return route === 'verify' || route === 'totp' ? 20 : LOGIN_LIMIT
}
