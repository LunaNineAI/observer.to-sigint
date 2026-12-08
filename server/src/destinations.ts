import { createHmac, randomBytes, randomUUID } from 'node:crypto'
import type pg from 'pg'
import { decryptJson, encryptJson } from './crypto.js'
import { ApiError } from './http.js'

type Db = Pick<pg.Pool | pg.PoolClient, 'query'>
export type DestinationKind = 'slack' | 'teams' | 'pagerduty' | 'generic'

export interface StoredDestination {
  id: string
  kind: DestinationKind
  target: string
  secret: string
}

export interface FindingNotice {
  site: string
  kind: string
  detail: string
  bssid: string
  at: string
}

const KINDS = new Set<DestinationKind>(['slack', 'teams', 'pagerduty', 'generic'])

// A sealed target and secret name their own row, so one destination's
// ciphertext cannot be moved into another's record and read back.
const targetPurpose = (id: string) => `destination-target:${id}`
const secretPurpose = (id: string) => `destination-secret:${id}`

export function destinationBody(kind: DestinationKind, target: string, secret: string, notice: FindingNotice): { url: string; body: string; headers: Record<string, string> } {
  const text = `${notice.site}: ${notice.detail}`
  if (kind === 'pagerduty') {
    return {
      url: 'https://events.pagerduty.com/v2/enqueue',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        routing_key: target,
        event_action: 'trigger',
        dedup_key: `${notice.kind}:${notice.bssid}:${notice.at}`,
        payload: {
          summary: text,
          source: 'observer.to',
          severity: 'critical',
          custom_details: notice,
        },
      }),
    }
  }
  if (kind === 'generic') {
    const body = JSON.stringify({ source: 'observer.to', ...notice })
    const signature = createHmac('sha256', secret).update(body).digest('hex')
    return {
      url: target,
      headers: { 'Content-Type': 'application/json', 'X-Observer-Signature': `sha256=${signature}` },
      body,
    }
  }
  return {
    url: target,
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ text }),
  }
}

function privateHost(host: string): boolean {
  if (host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local') || host.endsWith('.internal')) return true
  if (host.includes(':')) {
    // IPv6, possibly IPv4-mapped. Only the global unicast range is public.
    if (host === '::' || host === '::1') return true
    const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(host)
    if (mapped) return privateHost(mapped[1])
    return !/^[23][0-9a-f]{0,3}:/i.test(host)
  }
  const parts = host.split('.')
  if (parts.length !== 4 || parts.some((part) => !/^\d{1,3}$/.test(part) || Number(part) > 255)) return false
  const [a, b] = parts.map(Number)
  if (a === 0 || a === 10 || a === 127) return true
  if (a === 100 && b >= 64 && b <= 127) return true
  if (a === 169 && b === 254) return true
  if (a === 172 && b >= 16 && b <= 31) return true
  if (a === 192 && b === 168) return true
  if (a === 198 && (b === 18 || b === 19)) return true
  return a >= 224
}

/**
 * An owner-configured destination is fetched by the server, so it must not be
 * a way to reach the host's own network. Only a public `https` name passes, and
 * `postDestination` refuses to follow a redirect away from it.
 */
export function publicHttpsTarget(raw: string): boolean {
  try {
    const url = new URL(raw.trim())
    if (url.protocol !== 'https:') return false
    if (url.username || url.password) return false
    const host = url.hostname.toLowerCase().replace(/^\[/, '').replace(/\]$/, '')
    if (!host) return false
    return !privateHost(host)
  } catch {
    return false
  }
}

function httpsTarget(kind: DestinationKind, target: string): boolean {
  if (kind === 'pagerduty') return target.trim().length >= 8 && target.trim().length <= 200
  return publicHttpsTarget(target)
}

export async function listDestinations(db: Db, orgId: string): Promise<{ id: string; kind: DestinationKind; lastError: string | null; lastDeliveredAt: string | null }[]> {
  const result = await db.query<{ destination_id: string; kind: DestinationKind; last_error: string | null; last_delivered_at: Date | null }>(
    `SELECT destination_id, kind, last_error, last_delivered_at
     FROM alert_destinations WHERE org_id = $1 ORDER BY created_at`,
    [orgId],
  )
  return result.rows.map((row) => ({
    id: row.destination_id,
    kind: row.kind,
    lastError: row.last_error,
    lastDeliveredAt: row.last_delivered_at ? new Date(row.last_delivered_at).toISOString() : null,
  }))
}

export async function readDestinations(db: Db, orgId: string): Promise<StoredDestination[]> {
  const result = await db.query<{
    destination_id: string
    kind: DestinationKind
    payload: Buffer
    nonce: Buffer
    secret_payload: Buffer
    secret_nonce: Buffer
  }>(
    'SELECT destination_id, kind, payload, nonce, secret_payload, secret_nonce FROM alert_destinations WHERE org_id = $1',
    [orgId],
  )
  return result.rows.flatMap((row) => {
    try {
      const target = decryptJson<string>(row.payload, row.nonce, targetPurpose(row.destination_id))
      const secret = decryptJson<string>(row.secret_payload, row.secret_nonce, secretPurpose(row.destination_id))
      if (typeof target !== 'string' || typeof secret !== 'string') return []
      return [{ id: row.destination_id, kind: row.kind, target, secret }]
    } catch {
      return []
    }
  })
}

export async function addDestination(db: Db, orgId: string, kind: string, target: string): Promise<{ id: string; secret: string | null }> {
  if (!KINDS.has(kind as DestinationKind)) throw new ApiError(400, 'destination is invalid')
  const trimmed = target.trim()
  if (!httpsTarget(kind as DestinationKind, trimmed)) throw new ApiError(400, 'destination must be an https url')
  const secret = randomBytes(24).toString('base64url')
  const id = randomUUID()
  const sealedTarget = encryptJson(trimmed, targetPurpose(id))
  const sealedSecret = encryptJson(secret, secretPurpose(id))
  await db.query(
    `INSERT INTO alert_destinations (destination_id, org_id, kind, payload, nonce, secret_payload, secret_nonce)
     VALUES ($1, $2, $3, $4, $5, $6, $7)`,
    [id, orgId, kind, sealedTarget.payload, sealedTarget.nonce, sealedSecret.payload, sealedSecret.nonce],
  )
  return { id, secret: kind === 'generic' ? secret : null }
}

export async function removeDestination(db: Db, orgId: string, id: string): Promise<boolean> {
  const result = await db.query('DELETE FROM alert_destinations WHERE org_id = $1 AND destination_id = $2', [orgId, id])
  return (result.rowCount ?? 0) > 0
}

export async function markDestination(db: Db, id: string, error: string | null): Promise<void> {
  await db.query(
    `UPDATE alert_destinations
     SET last_error = $2, last_delivered_at = CASE WHEN $2 IS NULL THEN now() ELSE last_delivered_at END
     WHERE destination_id = $1`,
    [id, error],
  )
}

export async function postDestination(destination: StoredDestination, notice: FindingNotice, fetchImpl: typeof fetch = fetch): Promise<void> {
  const message = destinationBody(destination.kind, destination.target, destination.secret, notice)
  // A destination saved before the target check still has to be public.
  if (destination.kind !== 'pagerduty' && !publicHttpsTarget(message.url)) {
    throw new Error('destination target is not public')
  }
  // A redirect would carry the request to a host the target check never saw.
  const response = await fetchImpl(message.url, { method: 'POST', headers: message.headers, body: message.body, redirect: 'manual' })
  if (!response.ok) throw new Error(`destination failed (${response.status})`)
}
