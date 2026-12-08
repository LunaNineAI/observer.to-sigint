import type { IncomingMessage } from 'node:http'

export interface IpSource {
  headers: IncomingMessage['headers']
  socket: { remoteAddress?: string | null }
}

function loopback(ip: string): boolean {
  return ip === '::1' || ip.startsWith('127.')
}

function listedPeers(env: NodeJS.ProcessEnv): string[] {
  return (env.TRUST_PROXY_PEERS ?? '')
    .split(',')
    .map((value) => normalizeIp(value))
    .filter((value): value is string => Boolean(value))
}

/**
 * The address a rate limit, a sign-in, and a session lock are keyed on.
 *
 * If `TRUST_PROXY` is set but the request did not arrive from a proxy the
 * deployment named, the forwarding header is ignored and the socket address is
 * used. A client can always write the header itself, and this is the only way
 * to keep that from becoming a fresh identity per request.
 */
export function clientIp(req: IpSource, env: NodeJS.ProcessEnv = process.env): string | null {
  const peer = normalizeIp(req.socket.remoteAddress ?? null)
  const trusting = env.TRUST_PROXY === '1' || env.TRUST_PROXY === 'true'
  if (!trusting || !peer) return peer
  if (!loopback(peer) && !listedPeers(env).includes(peer)) return peer
  const header = req.headers['x-forwarded-for']
  const raw = Array.isArray(header) ? header.join(',') : header
  if (!raw || typeof raw !== 'string') return peer
  // The hop closest to this process is written by the proxy, so it is read from
  // the right. Anything to its left came from the client.
  const parts = raw.split(',').map((part) => part.trim()).filter(Boolean)
  return normalizeIp(parts[parts.length - 1] ?? null) ?? peer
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
