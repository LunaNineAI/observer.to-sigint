import { readFileSync, existsSync } from 'node:fs'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { PRIVACY_VERSION, TOS_VERSION, isAdult, routeNeedsConsent } from '../../shared/legal.js'
import { TRACK_WINDOW_MS } from '../../shared/replay.js'
import { createServer as createHttpServer, type IncomingMessage, type ServerResponse } from 'node:http'
import { createServer as createHttpsServer } from 'node:https'
import { reviewCsv, reviewMarkdown } from '../../shared/reviewExport.js'
import { isDispositionKind } from '../../shared/disposition.js'
import { catalogBundleCsv } from '../../shared/csv.js'
import { catalogForensicsMarkdown } from '../../shared/forensics.js'
import { AlertWorker, deliverCriticalAlerts, digestFor } from './alerts.js'
import { appOrigin, completeTotp, confirmTotp, normalizeEmail, readSession, replaceBackupCodes, requestLogin, setupTotp, verifyLogin } from './auth.js'
import { askAccount } from './ask.js'
import { acceptedMacChecks, writePlaceRecords } from './placeRecordJob.js'
import { acceptWebhook, startCheckout, startPortal, updateAddons } from './billing.js'
import { asOwnedDevice, asOwnedLan, asPlaceFilter } from './intake.js'
import { DeepSeekEnrichmentClient } from './enrichment/deepseek.js'
import { enrichmentIdentityHmac } from './enrichment/input.js'
import { EnrichmentWorker } from './enrichment/worker.js'
import { asSiteDraft, bssidMayTakePlace, pointInSite } from '../../shared/sites.js'
import { refreshSiteBusinesses } from './businessRefresh.js'
import { lookupBuilding, lookupPlace, lookupPlaceParts } from './geocode.js'
import { assertSitePostal } from './sitePostal.js'
import { ApiError } from './http.js'
import { INCLUDED_VIEWERS, isPaidPlan, SESSION_ELSEWHERE } from '../../shared/plans.js'
import { clientIp } from './clientIp.js'
import { AUTH_WINDOW_SEC, authBucket, authLimit } from './rateLimit.js'
import { deviceAddressRefresh } from './sessionLife.js'
import { asAccountProfile } from '../../shared/profile.js'
import { unitSystemFromBody } from '../../shared/units.js'
import { anchorDraft, emptyAnchorOverlay, placedAnchor, rotatingBluetoothAddresses, solveAnchor, unsetAnchor } from '../../shared/anchor.js'
import { mergeStationaryFixes } from '../../shared/stationary.js'
import { requireOperatingAccount } from './access.js'
import { handleAccountCamera, handleStaffCamera, stampSiteRegion } from './cameraRoutes.js'
import { createApiToken, handleReadApi } from './readApi.js'
import { changesFor } from './changes.js'
import { findingsArchiveFor } from './findingsArchiveData.js'
import { siteReportFor, siteReportPdfFor } from './siteReportData.js'
import { SessionSweeper } from './sessionSweep.js'
import { SCAN_BATCH_COUNT } from '../../shared/scanBatch.js'
import { Store, type ScanInput } from './store.js'
import type { PlaceInfo, ScanAp, ScanCell, ScanDevice } from './types.js'

function loadEnv(path: string): void {
  if (!existsSync(path)) return
  for (const line of readFileSync(path, 'utf8').split('\n')) {
    const trimmed = line.trim()
    if (!trimmed || trimmed.startsWith('#')) continue
    const split = trimmed.indexOf('=')
    if (split < 0) continue
    const key = trimmed.slice(0, split)
    if (process.env[key] == null) process.env[key] = trimmed.slice(split + 1)
  }
}

const repoRoot = fileURLToPath(new URL('../..', import.meta.url))
loadEnv(resolve(repoRoot, '.env'))
for (const key of ['PGSSLROOTCERT', 'REDIS_CA', 'TLS_CERT', 'TLS_KEY']) {
  const value = process.env[key]
  if (value && !value.startsWith('/')) process.env[key] = resolve(repoRoot, value)
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
const MAC = /^[0-9a-f]{2}(:[0-9a-f]{2}){5}$/i
const ORIGINS = new Set([
  'http://localhost:5173',
  'http://127.0.0.1:5173',
  'https://localhost',
  'capacitor://localhost',
  appOrigin(),
])

async function readBody(req: IncomingMessage, maxBytes = 2_000_000): Promise<string> {
  const chunks: Buffer[] = []
  let size = 0
  for await (const chunk of req) {
    const buffer = chunk as Buffer
    size += buffer.length
    if (size > maxBytes) throw new ApiError(413, 'body too large')
    chunks.push(buffer)
  }
  return Buffer.concat(chunks).toString('utf8')
}

function beatOf(value: unknown): number {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 1 || value > 1_000_000_000) {
    throw new ApiError(400, 'beat is invalid')
  }
  return value
}

function numberOrNull(value: unknown): number | null {
  if (value == null || value === '') return null
  const parsed = Number(value)
  return Number.isFinite(parsed) ? parsed : null
}

function asScan(body: unknown): ScanInput {
  if (!body || typeof body !== 'object') throw new ApiError(400, 'scan body is required')
  const scan = body as Partial<ScanInput>
  if (!scan.scanId || !UUID.test(scan.scanId)) throw new ApiError(400, 'scanId must be a uuid')
  if (!scan.observedAt || Number.isNaN(Date.parse(scan.observedAt))) throw new ApiError(400, 'observedAt is invalid')
  if (!Array.isArray(scan.networks)) throw new ApiError(400, 'networks must be a list')
  return {
    scanId: scan.scanId,
    observedAt: new Date(scan.observedAt).toISOString(),
    lat: numberOrNull(scan.lat),
    lon: numberOrNull(scan.lon),
    accuracy: numberOrNull(scan.accuracy),
    altitudeM: numberOrNull(scan.altitudeM),
    verticalAccuracyM: numberOrNull(scan.verticalAccuracyM),
    relativeM: numberOrNull(scan.relativeM),
    speedMps: numberOrNull(scan.speedMps),
    wifiOn: Boolean(scan.wifiOn),
    bluetoothOn: Boolean(scan.bluetoothOn),
    cellOn: Boolean(scan.cellOn),
    driveId: typeof scan.driveId === 'string' ? scan.driveId : null,
    scannerId: typeof scan.scannerId === 'string' ? scan.scannerId : null,
    scannerLabel: typeof scan.scannerLabel === 'string' ? scan.scannerLabel : null,
    networks: scan.networks.map(asAp),
    devices: asDevices(scan.devices),
    cells: asCells(scan.cells),
    interfaceNoiseDbm: numberOrNull(scan.interfaceNoiseDbm ?? (scan as { interfaceNoise?: unknown }).interfaceNoise),
    interfaceBand: scan.interfaceBand === '2.4' || scan.interfaceBand === '5' ? scan.interfaceBand : null,
    interfaceChannel: numberOrNull(scan.interfaceChannel),
    siteId: optionalSiteId(scan.siteId),
    orgId: optionalOrgId(scan.orgId),
  }
}

function optionalSiteId(value: unknown): string | null {
  if (value == null || value === '') return null
  return typeof value === 'string' && UUID.test(value) ? value : null
}

function optionalOrgId(value: unknown): string | null {
  if (value == null || value === '') return null
  if (typeof value !== 'string' || !UUID.test(value)) throw new ApiError(400, 'scan workspace is invalid')
  return value
}

async function ownedSiteId(store: Store, userId: string, raw: string | null): Promise<string> {
  const siteId = (raw ?? '').trim()
  if (!UUID.test(siteId)) throw new ApiError(400, 'site is invalid')
  const owned = (await store.sites(userId)).some((site) => site.id === siteId)
  if (!owned) throw new ApiError(404, 'site not found')
  return siteId
}

function assertScanWorkspace(scan: ScanInput, dataUser: string): void {
  if (scan.orgId && scan.orgId !== dataUser) throw new ApiError(400, 'scan workspace does not match')
}

function asDevices(value: unknown): ScanDevice[] {
  if (!Array.isArray(value)) return []
  const devices: ScanDevice[] = []
  for (const entry of value) {
    const device = asDevice(entry)
    if (device) devices.push(device)
  }
  return devices
}

function asDevice(value: unknown): ScanDevice | null {
  if (!value || typeof value !== 'object') return null
  const device = value as Partial<ScanDevice>
  if (typeof device.address !== 'string' || !Number.isFinite(device.rssi)) return null
  const addressType = device.addressType === 'public' ? 'public' : 'random'
  return {
    address: device.address,
    addressType,
    name: typeof device.name === 'string' ? device.name : null,
    rssi: Number(device.rssi),
    txPower: numberOrNull(device.txPower),
    serviceUuids: Array.isArray(device.serviceUuids) ? device.serviceUuids.map(String) : [],
    broadcastLat: numberOrNull(device.broadcastLat),
    broadcastLon: numberOrNull(device.broadcastLon),
  }
}

function asCells(value: unknown): ScanCell[] {
  if (!Array.isArray(value)) return []
  const cells: ScanCell[] = []
  for (const entry of value) {
    const cell = asCell(entry)
    if (cell) cells.push(cell)
  }
  return cells
}

function asCell(value: unknown): ScanCell | null {
  if (!value || typeof value !== 'object') return null
  const cell = value as Partial<ScanCell>
  if (cell.radio !== 'lte' && cell.radio !== 'nr' && cell.radio !== 'wcdma' && cell.radio !== 'gsm') return null
  if (typeof cell.mcc !== 'string' || typeof cell.mnc !== 'string') return null
  if (typeof cell.area !== 'string' || typeof cell.cellId !== 'string') return null
  if (!Number.isFinite(cell.rssi)) return null
  return {
    radio: cell.radio,
    registered: Boolean(cell.registered),
    mcc: cell.mcc,
    mnc: cell.mnc,
    area: cell.area,
    cellId: cell.cellId,
    pci: numberOrNull(cell.pci),
    rssi: Number(cell.rssi),
    timingAdvanceM: numberOrNull(cell.timingAdvanceM),
  }
}

function asAp(value: unknown): ScanAp {
  if (!value || typeof value !== 'object') throw new ApiError(400, 'network entry is invalid')
  const ap = value as Partial<ScanAp>
  if (typeof ap.bssid !== 'string' || typeof ap.ssid !== 'string') throw new ApiError(400, 'ssid and bssid are required')
  if (!Number.isFinite(ap.rssi)) throw new ApiError(400, 'rssi is required')
  return {
    ssid: ap.ssid,
    bssid: ap.bssid,
    rssi: Number(ap.rssi),
    frequencyMhz: Number(ap.frequencyMhz ?? 0),
    channel: Number(ap.channel ?? 0),
    band: String(ap.band ?? 'unknown'),
    channelWidthMhz: Number(ap.channelWidthMhz ?? 20),
    centerFreq0: Number(ap.centerFreq0 ?? 0),
    centerFreq1: Number(ap.centerFreq1 ?? 0),
    wifiStandard: String(ap.wifiStandard ?? 'unknown'),
    capabilities: String(ap.capabilities ?? ''),
    securityTypes: Array.isArray(ap.securityTypes) ? ap.securityTypes.map(String) : [],
    passpoint: Boolean(ap.passpoint),
    responder80211mc: Boolean(ap.responder80211mc),
    responder80211az: Boolean(ap.responder80211az),
    twtResponder: Boolean(ap.twtResponder),
    secureHeLtf: Boolean(ap.secureHeLtf),
    rangingFrameProtection: Boolean(ap.rangingFrameProtection),
    apMldMac: ap.apMldMac ?? null,
    apMloLinkId: numberOrNull(ap.apMloLinkId),
    affiliatedLinks: Array.isArray(ap.affiliatedLinks) ? ap.affiliatedLinks : [],
    operatorName: ap.operatorName ?? null,
    venueName: ap.venueName ?? null,
    countryCode: ap.countryCode ?? null,
    maxRateMbps: numberOrNull(ap.maxRateMbps),
    stationCount: numberOrNull(ap.stationCount),
    channelUtilization: numberOrNull(ap.channelUtilization),
    admissionCapacity: numberOrNull(ap.admissionCapacity),
    vendorOuis: Array.isArray(ap.vendorOuis) ? ap.vendorOuis.map(String) : [],
  }
}

function queueIngestFollowup(store: Store, dataUser: string, result: Awaited<ReturnType<Store['ingestMany']>>): void {
  if (result.applied <= 0) return
  const pending = result.pendingEnrichment
  void store.enqueueEnrichmentRecords(pending.networks, pending.devices).catch((error: unknown) => {
    console.error('failed to queue device enrichment', error)
  })
  if (!result.alertCritical) return
  void deliverCriticalAlerts(store, undefined, dataUser).catch((error: unknown) => {
    console.error('critical alert failed', error)
  })
}

function send(res: ServerResponse, status: number, body: unknown, type = 'application/json'): void {
  const payload = Buffer.isBuffer(body)
    ? body
    : type === 'application/json' ? JSON.stringify(body) : String(body)
  res.writeHead(status, { 'Content-Type': type })
  res.end(payload)
}

function viewerBlocked(pathname: string): boolean {
  return [
    '/api/scans',
    '/api/scans/batch',
    '/api/postal',
    '/api/place',
    '/api/anchor',
    '/api/sites',
    '/api/sites/update',
    '/api/sites/delete',
    '/api/cameras',
    '/api/cameras/sign',
    '/api/cameras/clip',
    '/api/cameras/clip/delete',
    '/api/cameras/clips/present',
    '/api/cameras/mode',
    '/api/cameras/plate',
    '/api/cameras/visit',
    '/api/cameras/moved',
    '/api/occupancy',
    '/api/occupancy/rooms',
    '/api/occupancy/rooms/delete',
    '/api/occupancy/settings',
    '/api/dispositions',
    '/api/dispositions/clear',
    '/api/review',
    '/api/labels',
    '/api/lan',
    '/api/place-records',
    '/api/drives/delete',
    '/api/radios/delete',
    '/api/advertisers/delete',
    '/api/retention',
    '/api/destinations',
    '/api/destinations/delete',
    '/api/tokens',
    '/api/tokens/revoke',
    '/api/orgs/client',
    '/api/orgs/invite',
  ].includes(pathname)
}

async function authGate(
  store: Store,
  req: IncomingMessage,
  route: 'request' | 'verify' | 'totp' | 'redeem',
): Promise<'allow' | 'silent' | 'limited'> {
  const allowed = await store.claimRate(authBucket(route, clientIp(req) ?? 'unknown'), authLimit(route), AUTH_WINDOW_SEC)
  if (allowed) return 'allow'
  return route === 'request' ? 'silent' : 'limited'
}

async function handle(store: Store, enrichmentEnabled: boolean, req: IncomingMessage, res: ServerResponse): Promise<void> {
  const origin = req.headers.origin
  if (origin && ORIGINS.has(origin)) {
    res.setHeader('Access-Control-Allow-Origin', origin)
    res.setHeader('Vary', 'Origin')
  }
  res.setHeader('Access-Control-Allow-Headers', 'Authorization, Content-Type, X-Observer-Org')
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS')
  res.setHeader('Strict-Transport-Security', 'max-age=15552000; includeSubDomains')
  res.setHeader('X-Content-Type-Options', 'nosniff')
  res.setHeader('Referrer-Policy', 'no-referrer')
  if (req.method === 'OPTIONS') {
    res.writeHead(204)
    res.end()
    return
  }
  const url = new URL(req.url ?? '/', 'https://localhost')
  if (req.method === 'GET' && url.pathname === '/health') {
    send(res, 200, { ok: true })
    return
  }
  if (req.method === 'POST' && url.pathname === '/api/billing/webhook') {
    const signature = req.headers['stripe-signature']
    await acceptWebhook(await readBody(req), Array.isArray(signature) ? signature[0] : signature, store)
    send(res, 200, { received: true })
    return
  }
  if (req.method === 'POST' && url.pathname === '/api/auth/request') {
    if (await authGate(store, req, 'request') === 'silent') {
      await readBody(req).catch(() => '')
      send(res, 200, { ok: true })
      return
    }
    let email: string | null = null
    let client: unknown
    try {
      const body = JSON.parse(await readBody(req)) as { email?: unknown; client?: unknown }
      email = normalizeEmail(body.email)
      client = body.client
    } catch {
      email = null
    }
    if (email) {
      try {
        await requestLogin(store, email, client)
      } catch (error) {
        if (error instanceof ApiError) throw error
        console.error('sign-in email failed', error instanceof Error ? error.message : error)
        throw new ApiError(500, 'email could not be sent')
      }
    }
    send(res, 200, { ok: true })
    return
  }
  if (req.method === 'POST' && url.pathname === '/api/auth/verify') {
    if (await authGate(store, req, 'verify') === 'limited') throw new ApiError(429, 'too many requests')
    const body = JSON.parse(await readBody(req)) as { token?: unknown }
    send(res, 200, await verifyLogin(store, body.token))
    return
  }
  if (req.method === 'POST' && url.pathname === '/api/auth/totp/setup') {
    if (await authGate(store, req, 'totp') === 'limited') throw new ApiError(429, 'too many requests')
    const body = JSON.parse(await readBody(req)) as { challenge?: unknown }
    send(res, 200, await setupTotp(store, body.challenge))
    return
  }
  if (req.method === 'POST' && url.pathname === '/api/auth/totp/confirm') {
    if (await authGate(store, req, 'totp') === 'limited') throw new ApiError(429, 'too many requests')
    const body = JSON.parse(await readBody(req)) as { challenge?: unknown; code?: unknown; client?: unknown }
    send(res, 200, await confirmTotp(store, body.challenge, body.code, body.client, clientIp(req)))
    return
  }
  if (req.method === 'POST' && url.pathname === '/api/auth/totp') {
    if (await authGate(store, req, 'totp') === 'limited') throw new ApiError(429, 'too many requests')
    const body = JSON.parse(await readBody(req)) as { challenge?: unknown; code?: unknown; client?: unknown }
    send(res, 200, await completeTotp(store, body.challenge, body.code, body.client, clientIp(req)))
    return
  }
  if (req.method === 'POST' && url.pathname === '/api/analytics/redeem') {
    if (await authGate(store, req, 'redeem') === 'limited') throw new ApiError(429, 'too many requests')
    const body = JSON.parse(await readBody(req)) as { code?: unknown }
    const userId = typeof body.code === 'string' ? await store.redeemAnalyticsCode(body.code) : null
    if (!userId) throw new ApiError(403, 'analytics sign-in was refused')
    send(res, 200, { userId })
    return
  }
  if (req.method === 'GET' && url.pathname === '/api/legal') {
    send(res, 200, legalDocuments())
    return
  }
  if (url.pathname.startsWith('/api/v1/')) {
    await handleReadApi(store, req, res, url)
    return
  }
  const header = typeof req.headers.authorization === 'string' ? req.headers.authorization : undefined
  const session = await readSession(header)
  if (!session || !UUID.test(session.id)) throw new ApiError(401, 'unauthorized')
  if (!await store.sessionAllowed(session.id, session.sid, session.iat)) throw new ApiError(401, 'unauthorized')
  const user = await store.userById(session.id)
  if (!user) throw new ApiError(401, 'unauthorized')
  if (await store.sessionLockRequired(user.id, user.email)) {
    if (!session.sid || await store.holdSession(user.id, session.sid, clientIp(req), deviceAddressRefresh(req.method ?? 'GET', url.pathname)) !== 'ok') {
      throw new ApiError(401, SESSION_ELSEWHERE)
    }
  }
  await store.touchSession(session.sid)
  if (req.method === 'POST' && url.pathname === '/api/sessions/ping') {
    const body = JSON.parse(await readBody(req)) as { beat?: unknown }
    if (session.sid) await store.pingSession(session.sid, beatOf(body.beat))
    send(res, 200, { ok: true })
    return
  }
  if (req.method === 'POST' && url.pathname === '/api/sessions/pause') {
    const body = JSON.parse(await readBody(req)) as { beat?: unknown }
    if (session.sid) await store.pauseSession(session.sid, beatOf(body.beat))
    send(res, 200, { ok: true })
    return
  }
  if (req.method === 'POST' && url.pathname === '/api/sessions/end') {
    if (session.sid) await store.revokeSession(user.id, session.sid)
    send(res, 200, { ok: true })
    return
  }
  if (req.method === 'POST' && url.pathname === '/api/legal/accept') {
    const body = JSON.parse(await readBody(req)) as { bornOn?: unknown; tosVersion?: unknown; privacyVersion?: unknown }
    const bornOn = typeof body.bornOn === 'string' ? body.bornOn : ''
    if (!isAdult(bornOn)) {
      await store.deleteAccount(user.id)
      throw new ApiError(403, 'age restricted')
    }
    if (body.tosVersion !== TOS_VERSION || body.privacyVersion !== PRIVACY_VERSION) {
      throw new ApiError(409, 'terms have changed')
    }
    await store.acceptLegal(user.id, bornOn, TOS_VERSION, PRIVACY_VERSION)
    send(res, 200, { ok: true })
    return
  }
  if (routeNeedsConsent(req.method ?? 'GET', url.pathname)) {
    const consent = await store.consentFor(user.id)
    if (!consent.accepted) throw new ApiError(403, 'consent required')
  }
  const staffCamera = url.pathname.startsWith('/api/admin/') || url.pathname === '/api/cameras/aim'
  const accountStatus = req.method === 'GET' && (url.pathname === '/api/me' || url.pathname === '/api/billing')
  if (!staffCamera && !accountStatus && await store.isSuspended(user.id)) throw new ApiError(403, 'account is suspended')
  if (await handleStaffCamera(store, user, req, res, url, readBody, send)) return
  if (req.method === 'GET' && (url.pathname === '/api/me' || url.pathname === '/api/billing')) {
    const consent = await store.consentFor(user.id)
    const alerts = await store.subscriptionFor(user.id)
    const profile = await store.profileFor(user.id)
    send(res, 200, {
      id: user.id,
      email: user.email,
      alerts: {
        status: alerts.status,
        plan: alerts.plan,
        seats: alerts.seats,
        operatorQuantity: alerts.operatorQuantity,
        viewerAddonQuantity: alerts.viewerAddonQuantity,
        includedViewers: INCLUDED_VIEWERS,
        legacy: alerts.legacy,
        currentPeriodEnd: alerts.currentPeriodEnd,
        portal: Boolean(alerts.stripeCustomerId),
      },
      workspaces: await store.orgsFor(user.id),
      consent: {
        accepted: consent.accepted,
        bornOn: consent.bornOn,
        tosVersion: consent.tosVersion,
        privacyVersion: consent.privacyVersion,
        currentTosVersion: TOS_VERSION,
        currentPrivacyVersion: PRIVACY_VERSION,
      },
      owned: await store.ownedConsentFor(user.id),
      profile: profile.profile,
      profileCompleted: profile.completed,
      units: await store.units(user.id),
      suspended: await store.isSuspended(user.id),
    })
    return
  }
  if (req.method === 'POST' && url.pathname === '/api/profile') {
    const profile = asAccountProfile(JSON.parse(await readBody(req)))
    if (!profile) throw new ApiError(400, 'profile is invalid')
    send(res, 200, await store.saveProfile(user.id, profile))
    return
  }
  if (req.method === 'GET' && url.pathname === '/api/analytics/open') {
    requireOperatingAccount(user.email, 'analytics is limited to operating accounts')
    const code = await store.issueAnalyticsCode(user.id)
    send(res, 200, { url: `https://analytics.observer.to/enter?code=${encodeURIComponent(code)}` })
    return
  }
  if (req.method === 'POST' && url.pathname === '/api/billing/checkout') {
    send(res, 200, { url: await startCheckout(store, user) })
    return
  }
  if (req.method === 'POST' && url.pathname === '/api/billing/addons') {
    const body = JSON.parse(await readBody(req)) as { operators?: unknown; viewers?: unknown }
    const operators = typeof body.operators === 'number' ? body.operators : Number.NaN
    const viewers = typeof body.viewers === 'number' ? body.viewers : Number.NaN
    if (!Number.isInteger(operators) || !Number.isInteger(viewers) || operators < 0 || viewers < 0 || operators > 100 || viewers > 100) {
      throw new ApiError(400, 'quantity is invalid')
    }
    await updateAddons(store, user, { operators, viewers })
    send(res, 200, { ok: true })
    return
  }
  if (req.method === 'POST' && url.pathname === '/api/billing/portal') {
    send(res, 200, { url: await startPortal(store, user.id) })
    return
  }
  const requestedOrg = typeof req.headers['x-observer-org'] === 'string' ? req.headers['x-observer-org'] : null
  const scope = await store.resolveScope(user.id, requestedOrg)
  const dataUser = scope.dataUserId
  const billing = await store.subscriptionFor(scope.billingUserId)
  const plan = billing.plan
  const paid = isPaidPlan(plan) && billing.status === 'active'
  if (!(req.method === 'POST' && url.pathname === '/api/orgs/accept') && !await store.membershipCovered(scope, billing)) {
    throw new ApiError(402, 'this seat is not on the subscription')
  }
  if (req.method === 'POST' && scope.role === 'viewer' && viewerBlocked(url.pathname)) {
    throw new ApiError(403, 'viewers can read this workspace')
  }
  if (req.method === 'GET' && url.pathname === '/api/anchor') {
    const siteId = await ownedSiteId(store, dataUser, url.searchParams.get('siteId'))
    send(res, 200, await store.anchorFor(dataUser, siteId))
    return
  }
  if (req.method === 'POST' && url.pathname === '/api/anchor') {
    const raw = JSON.parse(await readBody(req)) as { siteId?: unknown }
    const siteId = await ownedSiteId(store, dataUser, typeof raw.siteId === 'string' ? raw.siteId : null)
    const draft = anchorDraft(raw)
    if (!draft) throw new ApiError(400, 'anchor is invalid')
    const saved = await store.saveAnchor(dataUser, siteId, draft)
    if (!saved) throw new ApiError(404, 'site not found')
    send(res, 200, saved)
    return
  }
  if (req.method === 'POST' && url.pathname === '/api/orgs/accept') {
    const body = JSON.parse(await readBody(req)) as { token?: unknown }
    const token = typeof body.token === 'string' ? body.token : ''
    const orgId = await store.acceptWorkspaceInvite(user.id, user.email, token)
    if (!orgId) throw new ApiError(400, 'invite is invalid')
    send(res, 200, { orgId })
    return
  }
  if (req.method === 'POST' && url.pathname === '/api/orgs/client') {
    if (!paid) throw new ApiError(402, 'subscription required')
    const body = JSON.parse(await readBody(req)) as { name?: unknown }
    const site = await store.addClientWorkspace(scope, typeof body.name === 'string' ? body.name : '')
    send(res, 200, { workspace: site })
    return
  }
  if (req.method === 'GET' && url.pathname === '/api/orgs/roster') {
    send(res, 200, await store.workspaceRoster(scope))
    return
  }
  if (req.method === 'POST' && url.pathname === '/api/orgs/remove') {
    const body = JSON.parse(await readBody(req)) as { userId?: unknown }
    if (typeof body.userId !== 'string' || !await store.removeWorkspaceMember(scope, body.userId)) {
      throw new ApiError(404, 'member not found')
    }
    send(res, 200, { ok: true })
    return
  }
  if (req.method === 'POST' && url.pathname === '/api/orgs/invites/cancel') {
    const body = JSON.parse(await readBody(req)) as { id?: unknown }
    if (typeof body.id !== 'string' || !await store.cancelWorkspaceInvite(scope, body.id)) {
      throw new ApiError(404, 'invite not found')
    }
    send(res, 200, { ok: true })
    return
  }
  if (req.method === 'POST' && url.pathname === '/api/orgs/invite') {
    if (!paid) throw new ApiError(402, 'subscription required')
    const body = JSON.parse(await readBody(req)) as { email?: unknown; role?: unknown }
    const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : ''
    const role = body.role === 'operator' ? 'operator' : 'viewer'
    if (!email.includes('@')) throw new ApiError(400, 'email is invalid')
    await store.inviteToWorkspace(scope, email, role)
    send(res, 200, { ok: true })
    return
  }
  if (req.method === 'GET' && url.pathname === '/api/destinations') {
    if (!paid) throw new ApiError(402, 'subscription required')
    send(res, 200, { destinations: await store.destinationSummary(dataUser) })
    return
  }
  if (req.method === 'POST' && url.pathname === '/api/destinations') {
    if (!paid) throw new ApiError(402, 'subscription required')
    if (scope.role === 'viewer') throw new ApiError(403, 'viewers can read this workspace')
    const body = JSON.parse(await readBody(req)) as { kind?: unknown; target?: unknown }
    const saved = await store.addAlertDestination(
      dataUser,
      typeof body.kind === 'string' ? body.kind : '',
      typeof body.target === 'string' ? body.target : '',
    )
    send(res, 200, saved)
    return
  }
  if (req.method === 'POST' && url.pathname === '/api/destinations/delete') {
    if (scope.role === 'viewer') throw new ApiError(403, 'viewers can read this workspace')
    const body = JSON.parse(await readBody(req)) as { id?: unknown }
    if (typeof body.id !== 'string' || !UUID.test(body.id)) throw new ApiError(400, 'destination is invalid')
    if (!await store.removeAlertDestination(dataUser, body.id)) throw new ApiError(404, 'destination not found')
    send(res, 200, { ok: true })
    return
  }
  if (req.method === 'GET' && url.pathname === '/api/tokens') {
    if (!paid) throw new ApiError(402, 'subscription required')
    if (scope.role !== 'owner') throw new ApiError(403, 'only the owner can manage tokens')
    send(res, 200, { tokens: await store.apiTokens(dataUser) })
    return
  }
  if (req.method === 'POST' && url.pathname === '/api/tokens') {
    if (!paid) throw new ApiError(402, 'subscription required')
    if (scope.role !== 'owner') throw new ApiError(403, 'only the owner can manage tokens')
    const body = JSON.parse(await readBody(req)) as { label?: unknown }
    send(res, 200, await createApiToken(store, dataUser, typeof body.label === 'string' ? body.label : ''))
    return
  }
  if (req.method === 'POST' && url.pathname === '/api/tokens/revoke') {
    if (scope.role !== 'owner') throw new ApiError(403, 'only the owner can manage tokens')
    const body = JSON.parse(await readBody(req)) as { label?: unknown }
    if (typeof body.label !== 'string' || !body.label.trim()) throw new ApiError(400, 'token label is invalid')
    if (!await store.revokeApiToken(dataUser, body.label.trim())) throw new ApiError(404, 'token not found')
    send(res, 200, { ok: true })
    return
  }
  if (req.method === 'POST' && url.pathname === '/api/scans/batch') {
    const body = JSON.parse(await readBody(req, 8_000_000)) as { scans?: unknown }
    if (!Array.isArray(body.scans) || body.scans.length < 1 || body.scans.length > SCAN_BATCH_COUNT) {
      throw new ApiError(400, `send 1 to ${SCAN_BATCH_COUNT} scans`)
    }
    const scans = body.scans.map((entry) => asScan(entry))
    for (const scan of scans) assertScanWorkspace(scan, dataUser)
    const result = await store.ingestMany(dataUser, scans, user.id)
    send(res, 200, { applied: result.applied, ...result.snapshot, evilTwins: result.evilTwins, newAdvertisers: result.newAdvertisers })
    queueIngestFollowup(store, dataUser, result)
    return
  }
  if (req.method === 'POST' && url.pathname === '/api/scans') {
    const scan = asScan(JSON.parse(await readBody(req)) as unknown)
    assertScanWorkspace(scan, dataUser)
    const result = await store.ingestMany(dataUser, [scan], user.id)
    send(res, 200, { applied: result.applied > 0, ...result.snapshot, evilTwins: result.evilTwins, newAdvertisers: result.newAdvertisers })
    queueIngestFollowup(store, dataUser, result)
    return
  }
  if (req.method === 'POST' && url.pathname === '/api/postal') {
    const body = JSON.parse(await readBody(req)) as { lat?: number; lon?: number }
    const lat = numberOrNull(body.lat)
    const lon = numberOrNull(body.lon)
    if (lat == null || lon == null) throw new ApiError(400, 'lat and lon are required')
    send(res, 200, { postalCode: await store.postalCodeFor(dataUser, lat, lon) })
    return
  }
  if (req.method === 'POST' && url.pathname === '/api/place') {
    const body = JSON.parse(await readBody(req)) as { bssid?: string; lat?: number; lon?: number }
    const lat = numberOrNull(body.lat)
    const lon = numberOrNull(body.lon)
    if (lat == null || lon == null) throw new ApiError(400, 'lat and lon are required')
    if (typeof body.bssid === 'string' && body.bssid.trim()) {
      const sites = await store.sites(dataUser)
      const here = sites.filter((site) => pointInSite(lat, lon, site.boundary))
      const anchor = here.length === 1 ? await store.anchorFor(dataUser, here[0].id) : unsetAnchor()
      const anchorBssid = anchor.status === 'placed' ? anchor.bssid : null
      if (!bssidMayTakePlace(body.bssid, sites.flatMap((site) => site.claims), anchorBssid)) {
        send(res, 200, { place: null, building: null, postalCodes: [] })
        return
      }
    }
    const [lookedUp, building] = await Promise.all([
      lookupPlace(lat, lon),
      lookupBuilding(lat, lon),
    ])
    await store.rememberPostalCode(dataUser, lat, lon, lookedUp.postalCode)
    const place: PlaceInfo = {
      address: lookedUp.address,
      crossStreets: lookedUp.crossStreets,
      elevationM: lookedUp.elevationM,
      fetchedAt: new Date().toISOString(),
      lat,
      lon,
      country: lookedUp.country,
      region: lookedUp.region,
      locality: lookedUp.locality,
      postal: lookedUp.postalCode,
    }
    if (body.bssid) {
      const codes = await store.appearanceCodes(dataUser, body.bssid, lat, lon, lookedUp.postalCode)
      const record = await store.saveNetworkPlace(dataUser, body.bssid, place, codes)
      send(res, 200, { place, building, network: record, postalCodes: record.postalCodes ?? [] })
      return
    }
    const postalCodes = await store.savePhonePlace(dataUser, place, lookedUp.postalCode)
    send(res, 200, { place, building, postalCodes })
    return
  }
  if (req.method === 'GET' && url.pathname === '/api/range') {
    const siteId = await ownedSiteId(store, dataUser, url.searchParams.get('siteId'))
    send(res, 200, await store.range(dataUser, siteId))
    return
  }
  if (req.method === 'GET' && url.pathname === '/api/map') {
    const siteId = await ownedSiteId(store, dataUser, url.searchParams.get('siteId'))
    const map = await store.map(dataUser, siteId)
    const overlay = emptyAnchorOverlay()
    const placed = placedAnchor(await store.anchorFor(dataUser, siteId))
    if (placed) {
      overlay.anchor = placed
      try {
        const scans = await store.anchorScans(dataUser, siteId)
        const rotating = rotatingBluetoothAddresses(scans)
        for (const device of map.devices) {
          if (device.addressType === 'public') rotating.delete(device.address.trim().toLowerCase())
        }
        const solution = solveAnchor(placed, scans, rotating, placed.deviceLat != null && placed.deviceLon != null && placed.deviceObservedAt
          ? { lat: placed.deviceLat, lon: placed.deviceLon, observedAt: placed.deviceObservedAt }
          : null)
        overlay.fixes = solution.fixes
        overlay.distances = solution.distances
      } catch (error) {
        console.error('anchor fix failed', error)
      }
    }
    send(res, 200, {
      phone: map.snapshot.phone,
      postalCodes: map.snapshot.postalCodes ?? [],
      radiusM: map.snapshot.radiusM,
      dwellSeconds: map.snapshot.dwellSeconds,
      scanPeriodSeconds: map.snapshot.scanPeriodSeconds,
      circle: map.circle,
      networks: map.networks,
      devices: map.devices,
      cells: map.cells,
      rooms: map.snapshot.rooms,
      movers: map.snapshot.movers,
      anchor: overlay.anchor,
      fixes: mergeStationaryFixes(overlay.fixes, map.snapshot.history ?? []),
      distances: overlay.distances,
    })
    return
  }
  if (req.method === 'GET' && url.pathname === '/api/open') {
    const siteId = await ownedSiteId(store, dataUser, url.searchParams.get('siteId'))
    send(res, 200, { networks: await store.siteOpen(dataUser, siteId) })
    return
  }
  if (req.method === 'GET' && url.pathname === '/api/summary') {
    const siteId = await ownedSiteId(store, dataUser, url.searchParams.get('siteId'))
    send(res, 200, await store.summary(dataUser, siteId))
    return
  }
  if (req.method === 'GET' && url.pathname === '/api/enrichment/status') {
    send(res, 200, await store.enrichmentStatus(enrichmentEnabled))
    return
  }
  if (req.method === 'GET' && url.pathname === '/api/wifi') {
    send(res, 200, { networks: await store.searchWifi(dataUser, asPlaceFilter(url)) })
    return
  }
  if (req.method === 'POST' && url.pathname === '/api/owned') {
    const body = JSON.parse(await readBody(req)) as { addresses?: unknown; details?: unknown; intrusion?: unknown }
    const saved = await store.saveOwnedConsent(user.id, {
      addresses: body.addresses === true,
      details: body.details === true,
      intrusion: body.intrusion === true,
    })
    send(res, 200, saved)
    return
  }
  if (req.method === 'GET' && url.pathname === '/api/intrusion') {
    const siteId = await ownedSiteId(store, dataUser, url.searchParams.get('siteId'))
    const site = (await store.sites(dataUser)).find((item) => item.id === siteId) ?? null
    send(res, 200, {
      extraDecoys: site?.extraDecoys ?? [],
      connections: await store.decoyConnections(dataUser, siteId),
    })
    return
  }
  if (req.method === 'POST' && url.pathname === '/api/intrusion/decoys') {
    const body = JSON.parse(await readBody(req)) as { siteId?: unknown; extraDecoys?: unknown }
    const siteId = await ownedSiteId(store, dataUser, typeof body.siteId === 'string' ? body.siteId : null)
    const savedDecoys = await store.saveExtraDecoys(dataUser, siteId, body.extraDecoys)
    if (!savedDecoys) throw new ApiError(404, 'site not found')
    send(res, 200, savedDecoys)
    return
  }
  if (req.method === 'POST' && url.pathname === '/api/intrusion') {
    const consent = await store.ownedConsentFor(user.id)
    if (!consent.intrusion) throw new ApiError(403, 'intrusion watch consent is required')
    const body = JSON.parse(await readBody(req)) as { siteId?: unknown; ssid?: unknown; bssid?: unknown; connections?: unknown }
    const siteId = await ownedSiteId(store, dataUser, typeof body.siteId === 'string' ? body.siteId : null)
    const filed = await store.fileIntrusion(dataUser, siteId, body.ssid, body.bssid, body.connections)
    if (!filed) throw new ApiError(404, 'site not found')
    if (filed === 'claim') throw new ApiError(403, 'join a network claimed on this site')
    if (filed.event) {
      void deliverCriticalAlerts(store, undefined, dataUser).catch(() => {
        console.error('intrusion alert failed')
      })
    }
    send(res, 200, filed)
    return
  }
  if (req.method === 'POST' && url.pathname === '/api/device') {
    await store.saveDeviceProfile(user.id, asOwnedDevice(JSON.parse(await readBody(req)) as unknown))
    send(res, 200, { ok: true })
    return
  }
  if (req.method === 'POST' && url.pathname === '/api/lan') {
    const consent = await store.ownedConsentFor(user.id)
    if (!consent.addresses) throw new ApiError(403, 'owned-network consent is required')
    const raw = JSON.parse(await readBody(req)) as { siteId?: unknown }
    const catalog = asOwnedLan(raw)
    const siteId = typeof raw.siteId === 'string' ? raw.siteId : null
    const changes = await store.replaceLanInventory(dataUser, catalog.hosts, siteId)
    if (!changes) throw new ApiError(404, 'site not found')
    send(res, 200, { count: catalog.hosts.length, changes })
    return
  }
  if (req.method === 'GET' && url.pathname === '/api/lan/devices') {
    const consent = await store.ownedConsentFor(user.id)
    if (!consent.addresses) throw new ApiError(403, 'owned-network consent is required')
    const siteId = await ownedSiteId(store, dataUser, url.searchParams.get('siteId'))
    send(res, 200, { devices: await store.lanDevices(dataUser, siteId) })
    return
  }
  if (req.method === 'GET' && url.pathname === '/api/lan/inventories') {
    const siteId = url.searchParams.get('siteId')
    if (siteId && !UUID.test(siteId)) throw new ApiError(400, 'site id is invalid')
    send(res, 200, { inventories: await store.lanInventories(dataUser, siteId) })
    return
  }
  if (req.method === 'GET' && url.pathname === '/api/lan/changes') {
    send(res, 200, { changes: await store.lanChanges(dataUser) })
    return
  }
  if (req.method === 'GET' && url.pathname === '/api/sites') {
    send(res, 200, { sites: await store.sites(dataUser) })
    return
  }
  if (req.method === 'POST' && url.pathname === '/api/sites') {
    const body = JSON.parse(await readBody(req)) as unknown
    const draft = asSiteDraft(body)
    if (!draft) throw new ApiError(400, 'site is invalid')
    await assertSitePostal(draft, null, lookupPlaceParts)
    const created = await store.createSite(dataUser, draft)
    if (!created) throw new ApiError(400, 'site is invalid')
    const site = await stampSiteRegion(store, dataUser, created.id)
    if (site) {
      void refreshSiteBusinesses(store, dataUser, site.id).catch(() => {
        console.error('business lookup failed')
      })
    }
    send(res, 200, { site })
    return
  }
  if (req.method === 'POST' && url.pathname === '/api/sites/update') {
    const body = JSON.parse(await readBody(req)) as { id?: unknown }
    if (typeof body.id !== 'string' || !UUID.test(body.id)) throw new ApiError(400, 'site id is invalid')
    const draft = asSiteDraft(body)
    if (!draft) throw new ApiError(400, 'site is invalid')
    const existing = (await store.sites(dataUser)).find((site) => site.id === body.id) ?? null
    if (!existing) throw new ApiError(404, 'site not found')
    await assertSitePostal(draft, existing, lookupPlaceParts)
    const updated = await store.updateSite(dataUser, body.id, draft)
    if (!updated) throw new ApiError(404, 'site not found')
    const site = await stampSiteRegion(store, dataUser, updated.id)
    if (site) {
      void refreshSiteBusinesses(store, dataUser, site.id).catch(() => {
        console.error('business lookup failed')
      })
    }
    send(res, 200, { site })
    return
  }
  if (req.method === 'POST' && url.pathname === '/api/sites/delete') {
    const body = JSON.parse(await readBody(req)) as { id?: unknown }
    if (typeof body.id !== 'string' || !UUID.test(body.id)) throw new ApiError(400, 'site id is invalid')
    if (!await store.deleteSite(dataUser, body.id)) throw new ApiError(404, 'site not found')
    send(res, 200, { ok: true })
    return
  }
  if (await handleAccountCamera(store, user.id, dataUser, req, res, url, readBody, send)) return
  if (req.method === 'GET' && url.pathname === '/api/occupancy/rooms') {
    send(res, 200, { rooms: await store.occupantRooms(dataUser) })
    return
  }
  if (req.method === 'POST' && url.pathname === '/api/occupancy/rooms') {
    const room = await store.saveOccupantRoom(dataUser, JSON.parse(await readBody(req)) as unknown)
    if (!room) throw new ApiError(400, 'room is invalid')
    send(res, 200, { room })
    return
  }
  if (req.method === 'POST' && url.pathname === '/api/occupancy/rooms/delete') {
    const body = JSON.parse(await readBody(req)) as { id?: unknown }
    if (typeof body.id !== 'string' || !UUID.test(body.id)) throw new ApiError(400, 'room id is invalid')
    if (!await store.deleteOccupantRoom(dataUser, body.id)) throw new ApiError(404, 'room not found')
    send(res, 200, { ok: true })
    return
  }
  if (req.method === 'GET' && url.pathname === '/api/occupancy/settings') {
    send(res, 200, { settings: await store.occupantSettings(dataUser) })
    return
  }
  if (req.method === 'POST' && url.pathname === '/api/occupancy/settings') {
    send(res, 200, { settings: await store.saveOccupantSettings(dataUser, JSON.parse(await readBody(req)) as unknown) })
    return
  }
  if (req.method === 'GET' && url.pathname === '/api/occupancy') {
    const siteId = url.searchParams.get('site')
    if (siteId && !UUID.test(siteId)) throw new ApiError(400, 'site id is invalid')
    send(res, 200, { alerts: await store.occupantAlerts(dataUser, siteId, null) })
    return
  }
  if (req.method === 'POST' && url.pathname === '/api/occupancy') {
    const inserted = await store.saveOccupantAlerts(dataUser, JSON.parse(await readBody(req)) as unknown)
    if (inserted > 0) {
      try {
        await deliverCriticalAlerts(store, undefined, dataUser)
      } catch (error) {
        console.error('critical alert failed', error)
      }
    }
    send(res, 200, { inserted })
    return
  }
  if (req.method === 'GET' && (url.pathname === '/api/sites/report.md' || url.pathname === '/api/sites/report.pdf')) {
    if (!paid) throw new ApiError(402, 'subscription required')
    const siteId = url.searchParams.get('id') ?? ''
    if (!UUID.test(siteId)) throw new ApiError(400, 'site id is invalid')
    const units = await store.units(user.id)
    if (url.pathname === '/api/sites/report.pdf') {
      const pdf = await siteReportPdfFor(store, dataUser, siteId, units)
      if (!pdf) throw new ApiError(404, 'site not found')
      res.setHeader('Content-Disposition', 'attachment; filename="pci-dss-11-2-1.pdf"')
      send(res, 200, pdf, 'application/pdf')
      return
    }
    const markdown = await siteReportFor(store, dataUser, siteId, units)
    if (!markdown) throw new ApiError(404, 'site not found')
    res.setHeader('Content-Disposition', 'attachment; filename="site-report.md"')
    send(res, 200, markdown, 'text/markdown; charset=utf-8')
    return
  }
  if (req.method === 'GET' && url.pathname === '/api/dispositions') {
    send(res, 200, { dispositions: await store.dispositions(dataUser) })
    return
  }
  if (req.method === 'POST' && url.pathname === '/api/dispositions') {
    const saved = await store.saveDisposition(dataUser, JSON.parse(await readBody(req)) as unknown)
    if (!saved) throw new ApiError(400, 'disposition is invalid')
    send(res, 200, { disposition: saved })
    return
  }
  if (req.method === 'POST' && url.pathname === '/api/dispositions/clear') {
    const body = JSON.parse(await readBody(req)) as { kind?: unknown; id?: unknown }
    if (!isDispositionKind(body.kind) || typeof body.id !== 'string') throw new ApiError(400, 'disposition is invalid')
    await store.deleteDisposition(dataUser, body.kind, body.id)
    send(res, 200, { ok: true })
    return
  }
  if (req.method === 'GET' && url.pathname === '/api/changes') {
    const siteId = await ownedSiteId(store, dataUser, url.searchParams.get('siteId'))
    send(res, 200, await changesFor(store, dataUser, siteId))
    return
  }
  if (req.method === 'GET' && url.pathname === '/api/review') {
    const id = url.searchParams.get('id')
    if (id && !UUID.test(id)) throw new ApiError(400, 'review id is invalid')
    const review = id ? await store.reviewById(dataUser, id) : await store.reviewFor(dataUser)
    send(res, 200, review ?? { builtAt: null, digest: null })
    return
  }
  if (req.method === 'GET' && url.pathname === '/api/reviews') {
    send(res, 200, { reviews: await store.reviews(dataUser) })
    return
  }
  if (req.method === 'POST' && url.pathname === '/api/review') {
    const digest = await digestFor(store, dataUser, (await store.reviewFor(dataUser))?.builtAt ?? null)
    send(res, 200, await store.saveReview(dataUser, digest))
    return
  }
  if (req.method === 'GET' && (url.pathname === '/api/review.md' || url.pathname === '/api/review.csv')) {
    if (!paid) throw new ApiError(402, 'subscription required')
    const id = url.searchParams.get('id')
    if (id && !UUID.test(id)) throw new ApiError(400, 'review id is invalid')
    const review = id ? await store.reviewById(dataUser, id) : await store.reviewFor(dataUser)
    if (!review?.digest || !review.builtAt) throw new ApiError(404, 'review not found')
    if (url.pathname === '/api/review.csv') {
      res.setHeader('Content-Disposition', 'attachment; filename="review.csv"')
      send(res, 200, reviewCsv(review.digest), 'text/csv; charset=utf-8')
      return
    }
    res.setHeader('Content-Disposition', 'attachment; filename="review.md"')
    send(res, 200, reviewMarkdown({
      email: user.email,
      builtAt: review.builtAt,
      reviewId: review.id,
      digest: review.digest,
    }), 'text/markdown; charset=utf-8')
    return
  }
  if (req.method === 'GET' && url.pathname === '/api/score') {
    send(res, 200, await store.score(dataUser))
    return
  }
  if (req.method === 'GET' && url.pathname === '/api/track') {
    const siteId = await ownedSiteId(store, dataUser, url.searchParams.get('siteId'))
    const to = Date.now()
    send(res, 200, { fixes: await store.track(dataUser, new Date(to - TRACK_WINDOW_MS).toISOString(), new Date(to).toISOString(), siteId) })
    return
  }
  if (req.method === 'GET' && url.pathname === '/api/replay') {
    const siteId = await ownedSiteId(store, dataUser, url.searchParams.get('siteId'))
    const from = Date.parse(url.searchParams.get('from') ?? '')
    const to = Date.parse(url.searchParams.get('to') ?? '')
    if (!Number.isFinite(from) || !Number.isFinite(to) || to < from) throw new ApiError(400, 'time range is invalid')
    if (to - from > 90 * 24 * 60 * 60 * 1000) throw new ApiError(400, 'time range is too long')
    send(res, 200, { scans: await store.replay(dataUser, new Date(from).toISOString(), new Date(to).toISOString(), siteId) })
    return
  }
  if (req.method === 'GET' && url.pathname === '/api/retention') {
    send(res, 200, await store.retention(dataUser))
    return
  }
  if (req.method === 'POST' && url.pathname === '/api/retention') {
    const body = JSON.parse(await readBody(req)) as { observationDays?: unknown }
    const saved = await store.setRetention(dataUser, body.observationDays)
    if (!saved) throw new ApiError(400, 'observation window is invalid')
    send(res, 200, saved)
    return
  }
  if (req.method === 'POST' && url.pathname === '/api/units') {
    const saved = await store.setUnits(user.id, unitSystemFromBody(JSON.parse(await readBody(req)) as unknown))
    if (!saved) throw new ApiError(400, 'units are invalid')
    send(res, 200, { units: saved })
    return
  }
  if (req.method === 'POST' && url.pathname === '/api/drives/delete') {
    const body = JSON.parse(await readBody(req)) as { driveId?: unknown }
    if (typeof body.driveId !== 'string' || !UUID.test(body.driveId)) throw new ApiError(400, 'drive id is invalid')
    send(res, 200, { deleted: await store.removeDrive(dataUser, body.driveId) })
    return
  }
  if (req.method === 'POST' && url.pathname === '/api/radios/delete') {
    const body = JSON.parse(await readBody(req)) as { bssid?: unknown }
    if (typeof body.bssid !== 'string' || !MAC.test(body.bssid)) throw new ApiError(400, 'radio is invalid')
    await store.removeRadio(dataUser, body.bssid)
    send(res, 200, { ok: true })
    return
  }
  if (req.method === 'POST' && url.pathname === '/api/advertisers/delete') {
    const body = JSON.parse(await readBody(req)) as { address?: unknown }
    if (typeof body.address !== 'string' || !MAC.test(body.address)) throw new ApiError(400, 'advertiser is invalid')
    await store.removeAdvertiser(dataUser, body.address)
    send(res, 200, { ok: true })
    return
  }
  if (req.method === 'GET' && url.pathname === '/api/labels') {
    send(res, 200, { labels: await store.labels(dataUser) })
    return
  }
  if (req.method === 'POST' && url.pathname === '/api/labels') {
    const body = JSON.parse(await readBody(req)) as { labels?: unknown }
    if (!Array.isArray(body.labels)) throw new ApiError(400, 'labels are invalid')
    const labels = body.labels.flatMap((row) => {
      if (!row || typeof row !== 'object') return []
      const item = row as { id?: unknown; name?: unknown }
      if (typeof item.id !== 'string' || typeof item.name !== 'string') return []
      return [{ id: item.id, name: item.name }]
    })
    send(res, 200, { labels: await store.saveLabels(dataUser, labels) })
    return
  }
  if (req.method === 'GET' && url.pathname === '/api/questions') {
    if (!paid) throw new ApiError(402, 'subscription required')
    send(res, 200, { questions: await store.questions(dataUser) })
    return
  }
  if (req.method === 'GET' && url.pathname === '/api/sessions') {
    send(res, 200, { sessions: await store.sessions(user.id), current: session.sid })
    return
  }
  if (req.method === 'POST' && url.pathname === '/api/sessions/revoke') {
    const body = JSON.parse(await readBody(req)) as { id?: unknown }
    if (typeof body.id !== 'string' || !UUID.test(body.id)) throw new ApiError(400, 'session id is invalid')
    if (!await store.revokeSession(user.id, body.id)) throw new ApiError(404, 'session not found')
    send(res, 200, { ok: true })
    return
  }
  if (req.method === 'POST' && url.pathname === '/api/sessions/revoke-all') {
    await store.revokeAllSessions(user.id)
    send(res, 200, { ok: true })
    return
  }
  if (req.method === 'POST' && url.pathname === '/api/account/backup-codes') {
    const body = JSON.parse(await readBody(req)) as { code?: unknown }
    send(res, 200, { backupCodes: await replaceBackupCodes(store, user.id, body.code) })
    return
  }
  if (req.method === 'GET' && url.pathname === '/api/sites/walks') {
    const siteId = url.searchParams.get('id') ?? ''
    if (!UUID.test(siteId)) throw new ApiError(400, 'site id is invalid')
    send(res, 200, { walks: await store.walks(dataUser, siteId) })
    return
  }
  if (req.method === 'GET' && url.pathname === '/api/place-records') {
    const siteId = await ownedSiteId(store, dataUser, url.searchParams.get('siteId'))
    send(res, 200, { records: await store.placeRecords(dataUser, siteId) })
    return
  }
  if (req.method === 'POST' && url.pathname === '/api/place-records') {
    if (!paid) throw new ApiError(402, 'subscription required')
    const body = JSON.parse(await readBody(req)) as { macChecks?: unknown }
    const macChecks = acceptedMacChecks(body.macChecks)
    if (body.macChecks != null && !macChecks) throw new ApiError(400, 'mac checks are invalid')
    send(res, 200, { records: await writePlaceRecords(store, { userId: dataUser, macChecks, manual: true }) })
    return
  }
  if (req.method === 'POST' && url.pathname === '/api/ask') {
    if (!paid) throw new ApiError(402, 'subscription required')
    send(res, 200, await askAccount(store, dataUser, JSON.parse(await readBody(req)) as unknown, undefined, scope.billingUserId))
    return
  }
  if (req.method === 'GET' && url.pathname === '/api/findings.zip') {
    if (!paid) throw new ApiError(402, 'subscription required')
    const siteId = await ownedSiteId(store, dataUser, url.searchParams.get('siteId'))
    const zip = await findingsArchiveFor(store, dataUser, user.email, siteId, await store.units(user.id))
    res.setHeader('Content-Disposition', 'attachment; filename="findings.zip"')
    send(res, 200, Buffer.from(zip), 'application/zip')
    return
  }
  if (req.method === 'GET' && url.pathname === '/api/export.csv') {
    const siteId = await ownedSiteId(store, dataUser, url.searchParams.get('siteId'))
    const snapshot = await store.range(dataUser, siteId)
    send(res, 200, catalogBundleCsv(await store.siteNetworks(dataUser, siteId), {
      devices: await store.siteDevices(dataUser, siteId),
      cells: await store.siteCells(dataUser, siteId),
      rooms: snapshot.rooms,
    }), 'text/csv; charset=utf-8')
    return
  }
  if (req.method === 'GET' && url.pathname === '/api/export.md') {
    if (!paid) throw new ApiError(402, 'subscription required')
    const siteId = await ownedSiteId(store, dataUser, url.searchParams.get('siteId'))
    const snapshot = await store.range(dataUser, siteId)
    const markdown = await catalogForensicsMarkdown(await store.siteNetworks(dataUser, siteId), {
      devices: await store.siteDevices(dataUser, siteId),
      cells: await store.siteCells(dataUser, siteId),
      rooms: snapshot.rooms,
    }, new Date().toISOString(), await store.units(user.id))
    res.setHeader('Content-Disposition', 'attachment; filename="digital-forensics.md"')
    send(res, 200, markdown, 'text/markdown; charset=utf-8')
    return
  }
  send(res, 404, { error: 'not found' })
}

function legalDocuments(): {
  tosVersion: string
  privacyVersion: string
  terms: string
  privacy: string
} {
  return {
    tosVersion: TOS_VERSION,
    privacyVersion: PRIVACY_VERSION,
    terms: readFileSync(resolve(repoRoot, 'legal/terms.md'), 'utf8'),
    privacy: readFileSync(resolve(repoRoot, 'legal/privacy.md'), 'utf8'),
  }
}

async function main(): Promise<void> {
  console.log('api starting')
  const cert = process.env.TLS_CERT
  const key = process.env.TLS_KEY
  if (Boolean(cert) !== Boolean(key)) throw new Error('TLS_CERT and TLS_KEY must be set together')
  if (!process.env.JWT_SECRET) throw new Error('JWT_SECRET is required')
  const store = await Store.connect()
  await store.migrate()
  console.log('api schema ready')
  const deepSeekKey = process.env.DEEPSEEK_API_KEY?.trim()
  const enrichmentWorker = deepSeekKey
    ? new EnrichmentWorker(
      store,
      new DeepSeekEnrichmentClient({
        apiKey: deepSeekKey,
        model: process.env.DEEPSEEK_MODEL,
        cache: {
          get: (kind, request) => store.readDeepSeekCall(kind, request),
          put: (kind, request, response) => store.writeDeepSeekCall(kind, request, response),
        },
        recordLookup: (record) => store.saveEnrichmentLookup(enrichmentIdentityHmac(record.input), record),
      }),
      {
        refreshDays: Number(process.env.ENRICHMENT_REFRESH_DAYS ?? 30),
      },
    )
    : null
  const alertWorker = new AlertWorker(store)
  const sessionSweeper = new SessionSweeper(store)
  const runAlertsHere = process.env.RENDER !== 'true'
  const port = Number(process.env.PORT ?? 8443)
  const onRequest = (req: IncomingMessage, res: ServerResponse) => {
    handle(store, Boolean(enrichmentWorker), req, res).catch((error: unknown) => {
      const status = error instanceof ApiError ? error.status : 500
      const message = error instanceof Error ? error.message : 'request failed'
      if (status === 500) console.error(error)
      if (!res.headersSent) send(res, status, { error: message })
      else res.end()
    })
  }
  const server = cert && key
    ? createHttpsServer({ cert: readFileSync(cert), key: readFileSync(key), minVersion: 'TLSv1.2' }, onRequest)
    : createHttpServer(onRequest)
  server.listen(port, process.env.BIND_HOST || '0.0.0.0', () => {
    console.log(`listening on ${port}`)
    void store.backfillSites().catch((error: unknown) => {
      console.error('site backfill failed', error instanceof Error ? error.message : error)
    })
    enrichmentWorker?.start()
    if (runAlertsHere) alertWorker.start()
    sessionSweeper.start()
  })
  let closing = false
  const close = async () => {
    if (closing) return
    closing = true
    await enrichmentWorker?.stop()
    if (runAlertsHere) alertWorker.stop()
    sessionSweeper.stop()
    await new Promise<void>((resolveClose) => server.close(() => resolveClose()))
    await store.close()
  }
  process.once('SIGINT', () => void close())
  process.once('SIGTERM', () => void close())
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : 'startup failed')
  process.exit(1)
})
