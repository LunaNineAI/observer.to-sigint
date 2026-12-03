import type { IncomingMessage } from 'node:http'

export interface IpSource {
  headers: IncomingMessage['headers']
  socket: { remoteAddress?: string | null }
}

export function clientIp(req: IpSource, env: NodeJS.ProcessEnv = process.env): string | null {
  const trust = env.TRUST_PROXY === '1' || env.TRUST_PROXY === 'true'
  if (!trust) return normalizeIp(req.socket.remoteAddress ?? null)
  const header = req.headers['x-forwarded-for']
  const raw = Array.isArray(header) ? header.join(',') : header
  if (!raw || typeof raw !== 'string') return null
  const parts = raw.split(',').map((part) => part.trim()).filter(Boolean)
  return normalizeIp(parts[parts.length - 1] ?? null)
}

export function normalizeIp(value: string | null | undefined): string | null {
  if (!value) return null
  let ip = value.trim().toLowerCase()
  if (!ip || ip.length > 128) return null
  if (ip.startsWith('[') && ip.includes(']')) ip = ip.slice(1, ip.indexOf(']'))
  const zone = ip.indexOf('%')
  if (zone >= 0) ip = ip.slice(0, zone)
  if (ip.startsWith('::ffff:')) return normalizeIp(ip.slice('::ffff:'.length))
  if (!/^[\da-f:.]+$/.test(ip)) return null
  const v4 = /^(?:\d{1,3}\.){3}\d{1,3}$/
  const v6 = /^[\da-f:]+$/
  if (v4.test(ip)) {
    const parts = ip.split('.').map((part) => Number(part))
    if (parts.some((part) => part > 255)) return null
    return parts.join('.')
  }
  if (!v6.test(ip) || !ip.includes(':')) return null
  return ip
}
