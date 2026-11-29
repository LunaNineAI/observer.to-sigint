import { createHmac, timingSafeEqual } from 'node:crypto'

export const ANALYTICS_HOST = 'analytics.observer.to'
export const ANALYTICS_COOKIE = 'obs_analytics'
export const ANALYTICS_MAX_AGE = 12 * 60 * 60

export function analyticsHost(value) {
  const first = String(value || '').split(',')[0].trim().toLowerCase()
  const host = first.startsWith('[') ? first.slice(1, first.indexOf(']')) : first.split(':')[0]
  return host === ANALYTICS_HOST
}

export function publicAnalyticsPath(method, pathname) {
  const verb = String(method || 'GET').toUpperCase()
  if (pathname === '/o.js' && (verb === 'GET' || verb === 'HEAD')) return true
  if (pathname === '/o' && (verb === 'POST' || verb === 'OPTIONS')) return true
  return false
}

export function signAnalyticsCookie(userId, secret, now = Date.now()) {
  const exp = Math.floor(now / 1000) + ANALYTICS_MAX_AGE
  const payload = Buffer.from(JSON.stringify({ sub: userId, exp })).toString('base64url')
  const sig = createHmac('sha256', secret).update(payload).digest('base64url')
  return `${payload}.${sig}`
}

export function verifyAnalyticsCookie(token, secret, now = Date.now()) {
  if (!token || !secret) return null
  const split = String(token).split('.')
  if (split.length !== 2) return null
  const [payload, sig] = split
  const expected = createHmac('sha256', secret).update(payload).digest('base64url')
  const left = Buffer.from(sig)
  const right = Buffer.from(expected)
  if (left.length !== right.length || !timingSafeEqual(left, right)) return null
  try {
    const body = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'))
    if (!body || typeof body.sub !== 'string' || typeof body.exp !== 'number') return null
    if (body.exp * 1000 <= now) return null
    return body.sub
  } catch {
    return null
  }
}

export function readCookie(header, name) {
  if (!header) return ''
  for (const part of String(header).split(';')) {
    const trimmed = part.trim()
    const eq = trimmed.indexOf('=')
    if (eq < 0) continue
    if (trimmed.slice(0, eq) === name) return trimmed.slice(eq + 1)
  }
  return ''
}

export function cookieWithout(header, name) {
  if (!header) return ''
  const prefix = `${name}=`
  return String(header)
    .split(';')
    .map((part) => part.trim())
    .filter((part) => part && !part.startsWith(prefix))
    .join('; ')
}
