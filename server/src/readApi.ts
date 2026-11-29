import { createHmac, randomBytes } from 'node:crypto'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { siteDiff } from '../../shared/sites.js'
import { isPaidPlan } from '../../shared/plans.js'
import { hmacKey } from './crypto.js'
import { ApiError } from './http.js'
import type { Store } from './store.js'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i

function tokenHmac(raw: string): Buffer {
  return createHmac('sha256', hmacKey()).update(`api:${raw}`).digest()
}

export async function createApiToken(store: Store, orgId: string, label: string): Promise<{ token: string; label: string }> {
  const trimmed = label.trim()
  if (!trimmed || trimmed.length > 80) throw new ApiError(400, 'token label is invalid')
  const raw = `obs_${randomBytes(32).toString('base64url')}`
  await store.saveApiToken(tokenHmac(raw), orgId, trimmed)
  return { token: raw, label: trimmed }
}

export async function handleReadApi(store: Store, req: IncomingMessage, res: ServerResponse, url: URL): Promise<void> {
  if (req.method !== 'GET') throw new ApiError(405, 'method not allowed')
  const header = typeof req.headers.authorization === 'string' ? req.headers.authorization : ''
  const raw = header.startsWith('Bearer ') ? header.slice(7).trim() : ''
  if (!raw.startsWith('obs_')) throw new ApiError(401, 'api token required')
  const token = await store.apiTokenFor(tokenHmac(raw))
  if (!token) throw new ApiError(401, 'api token required')
  const subscription = await store.subscriptionFor(token.billingUserId)
  if (!isPaidPlan(subscription.plan)) throw new ApiError(402, 'subscription required')
  const consent = await store.consentFor(token.billingUserId)
  if (!consent.accepted) throw new ApiError(403, 'consent required')
  await store.touchApiToken(token.hmac)
  const parts = url.pathname.split('/').filter(Boolean)
  if (parts.length === 3 && parts[2] === 'sites') {
    const sites = await store.sites(token.orgId)
    sendJson(res, 200, { sites: sites.map(publicSite) })
    return
  }
  if (parts.length === 4 && parts[2] === 'sites' && UUID.test(parts[3])) {
    const site = (await store.sites(token.orgId)).find((item) => item.id === parts[3])
    if (!site) throw new ApiError(404, 'site not found')
    sendJson(res, 200, { site: publicSite(site) })
    return
  }
  if (parts.length === 5 && parts[2] === 'sites' && parts[4] === 'findings' && UUID.test(parts[3])) {
    const site = (await store.sites(token.orgId)).find((item) => item.id === parts[3])
    if (!site) throw new ApiError(404, 'site not found')
    const diff = siteDiff(site)
    sendJson(res, 200, {
      site: site.name,
      heardNotListed: diff.heardNotListed,
      expectedMissing: diff.expectedMissing,
      securityChanges: diff.securityChanges,
      events: (site.events ?? []).map((event) => ({
        kind: event.kind,
        severity: event.severity,
        at: event.at,
        bssid: event.bssid,
        ssid: event.ssid,
        channel: event.channel,
        detail: event.detail,
      })),
    })
    return
  }
  if (parts.length === 4 && parts[2] === 'reviews' && parts[3] === 'latest') {
    const review = await store.reviewFor(token.orgId)
    sendJson(res, 200, review ?? { builtAt: null, digest: null })
    return
  }
  throw new ApiError(404, 'not found')
}

function publicSite(site: { id: string; name: string; lastWalk: { walkedAt: string } | null; claims: unknown[]; radios?: unknown[] }) {
  return {
    id: site.id,
    name: site.name,
    lastWalked: site.lastWalk?.walkedAt ?? null,
    claims: site.claims.length,
    radios: site.radios?.length ?? 0,
  }
}

function sendJson(res: ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, { 'Content-Type': 'application/json' })
  res.end(JSON.stringify(body))
}
