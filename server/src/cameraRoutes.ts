import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { fileURLToPath } from 'node:url'
import {
  CLIP_MAX_BYTES,
  assessClip,
  assessStill,
  assessVisit,
  cameraStartAllowed,
  decodeBase64,
  recentTime,
  rejectSensitiveFields,
} from '../../shared/cameras.js'
import { normalizePlate, plateDecision, plateExpiresAt } from '../../shared/plates.js'
import { boundaryCenter } from '../../shared/sites.js'
import { requireOperatingAccount } from './access.js'
import { aimPayload, regionFromPlace, type HoldCategory, HOLD_CATEGORIES } from './cameraStore.js'
import { lookupPlaceParts } from './geocode.js'
import { ApiError } from './http.js'
import type { Store } from './store.js'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
const privacyText = readFileSync(fileURLToPath(new URL('../../legal/privacy.md', import.meta.url)), 'utf8')

type Send = (res: ServerResponse, status: number, body: unknown, type?: string) => void
type ReadBody = (req: IncomingMessage, maxBytes?: number) => Promise<string>

export async function stampSiteRegion(store: Store, userId: string, siteId: string) {
  const site = (await store.sites(userId)).find((item) => item.id === siteId)
  if (!site) return null
  if (site.countryCode && site.regionCode) return site
  const center = boundaryCenter(site.boundary)
  if (!center) return site
  try {
    const parts = await lookupPlaceParts(center.lat, center.lon)
    const region = regionFromPlace(parts?.countryCode ?? null, parts?.state ?? null)
    return (await store.applySiteRegion(userId, site.id, region.countryCode, region.regionCode)) ?? site
  } catch {
    return (await store.applySiteRegion(userId, site.id, null, null)) ?? site
  }
}

export async function handleStaffCamera(
  store: Store,
  user: { id: string; email: string },
  req: IncomingMessage,
  res: ServerResponse,
  url: URL,
  readBody: ReadBody,
  send: Send,
): Promise<boolean> {
  if (req.method === 'POST' && url.pathname === '/api/admin/suspend') {
    requireOperatingAccount(user.email, 'suspension is limited to operating accounts')
    const body = JSON.parse(await readBody(req)) as { userId?: unknown; reason?: unknown }
    if (typeof body.userId !== 'string' || !UUID.test(body.userId)) throw new ApiError(400, 'account is invalid')
    if (typeof body.reason !== 'string' || body.reason.trim().length < 3) throw new ApiError(400, 'reason is required')
    await store.suspendAccount(body.userId, user.id, body.reason.trim())
    send(res, 200, { ok: true })
    return true
  }
  if (req.method === 'POST' && url.pathname === '/api/admin/hold') {
    requireOperatingAccount(user.email, 'holds are limited to operating accounts')
    const body = JSON.parse(await readBody(req)) as { userId?: unknown; categories?: unknown; open?: unknown }
    if (typeof body.userId !== 'string' || !UUID.test(body.userId)) throw new ApiError(400, 'account is invalid')
    if (body.open === false) {
      send(res, 200, { closed: await store.closeHolds(body.userId) })
      return true
    }
    if (!Array.isArray(body.categories) || body.categories.length === 0) throw new ApiError(400, 'categories are required')
    const categories = body.categories.filter((item): item is HoldCategory => (
      typeof item === 'string' && HOLD_CATEGORIES.includes(item as HoldCategory)
    ))
    if (categories.length !== body.categories.length) throw new ApiError(400, 'category is invalid')
    send(res, 200, await store.openHold(body.userId, categories))
    return true
  }
  if (url.pathname === '/api/cameras/aim') {
    requireOperatingAccount(user.email, 'aim audit is limited to operating accounts')
    if (req.method === 'GET') {
      const cameraId = url.searchParams.get('cameraId') ?? ''
      const userId = url.searchParams.get('userId') ?? ''
      if (!UUID.test(cameraId) || !UUID.test(userId)) throw new ApiError(400, 'camera is invalid')
      // A still is another household's camera. Staff may look at one only while
      // an operator-visible preservation hold for video is open on that account,
      // and only for an account that accepted the camera terms.
      const held = await store.openHoldCategories(userId)
      if (!held.includes('video')) throw new ApiError(403, 'a video hold is required to read a still')
      if (!(await store.consentFor(userId)).accepted) throw new ApiError(403, 'the account has not accepted the camera terms')
      const camera = (await store.cameras(userId, null)).find((item) => item.id === cameraId)
      if (!camera) throw new ApiError(404, 'camera not found')
      const still = await store.stillBytes(userId, cameraId)
      if (!still) throw new ApiError(404, 'still not found')
      await store.writeAimAudit({
        operatorUserId: user.id,
        userId,
        siteId: camera.siteId,
        cameraId,
        outcome: 'look',
      })
      send(res, 200, aimPayload({
        cameraId,
        siteId: camera.siteId,
        at: still.at,
        jpegBase64: still.bytes.toString('base64'),
      }))
      return true
    }
    if (req.method === 'POST') {
      const body = JSON.parse(await readBody(req)) as { userId?: unknown; cameraId?: unknown; outcome?: unknown }
      if (typeof body.userId !== 'string' || typeof body.cameraId !== 'string' || !UUID.test(body.userId) || !UUID.test(body.cameraId)) {
        throw new ApiError(400, 'camera is invalid')
      }
      if (body.outcome !== 'ok' && body.outcome !== 'block') throw new ApiError(400, 'outcome is invalid')
      const camera = await store.setAimBlocked(body.userId, body.cameraId, body.outcome === 'block')
      if (!camera) throw new ApiError(404, 'camera not found')
      await store.writeAimAudit({
        operatorUserId: user.id,
        userId: body.userId,
        siteId: camera.siteId,
        cameraId: camera.id,
        outcome: body.outcome,
      })
      send(res, 200, { ok: true, aimBlocked: camera.aimBlocked })
      return true
    }
  }
  return false
}

export async function handleAccountCamera(
  store: Store,
  actorId: string,
  dataUser: string,
  req: IncomingMessage,
  res: ServerResponse,
  url: URL,
  readBody: ReadBody,
  send: Send,
): Promise<boolean> {
  if (!url.pathname.startsWith('/api/cameras')) return false
  const consentAccepted = (await store.consentFor(actorId)).accepted
  if (await store.isSuspended(dataUser)) throw new ApiError(403, 'account is suspended')
  if (req.method === 'POST' && url.pathname === '/api/cameras/sign') {
    const body = JSON.parse(await readBody(req)) as { siteId?: unknown; posted?: unknown }
    if (typeof body.siteId !== 'string' || !UUID.test(body.siteId) || typeof body.posted !== 'boolean') {
      throw new ApiError(400, 'site is invalid')
    }
    const site = await store.setRecordingSign(dataUser, body.siteId, body.posted)
    if (!site) throw new ApiError(404, 'site not found')
    send(res, 200, { site })
    return true
  }
  if (req.method === 'GET' && url.pathname === '/api/cameras') {
    const siteId = url.searchParams.get('siteId')
    if (siteId && !UUID.test(siteId)) throw new ApiError(400, 'site is invalid')
    const cameras = await store.cameras(dataUser, siteId)
    const site = siteId ? (await store.sites(dataUser)).find((item) => item.id === siteId) : null
    const plate = site ? plateDecision(site.regionCode, site.countryCode, privacyText) : null
    send(res, 200, {
      cameras,
      signConfirmedAt: site?.recordingSignConfirmedAt ?? null,
      regionCode: site?.regionCode ?? null,
      plate,
    })
    return true
  }
  if (req.method === 'POST' && url.pathname === '/api/cameras') {
    const body = JSON.parse(await readBody(req)) as { siteId?: unknown; label?: unknown; device?: unknown }
    if (typeof body.siteId !== 'string' || !UUID.test(body.siteId)) throw new ApiError(400, 'site is invalid')
    if (typeof body.label !== 'string' || body.label.trim().length < 1 || body.label.trim().length > 40) {
      throw new ApiError(400, 'camera name is invalid')
    }
    if (body.device !== 'mac' && body.device !== 'android') throw new ApiError(400, 'camera device is invalid')
    const site = (await store.sites(dataUser)).find((item) => item.id === body.siteId)
    if (!site) throw new ApiError(404, 'site not found')
    const gate = cameraStartAllowed({
      consentAccepted,
      signConfirmedAt: site.recordingSignConfirmedAt ?? null,
      aimBlocked: false,
      suspended: await store.isSuspended(dataUser),
    })
    if (!gate.ok) throw new ApiError(403, gate.reason)
    if (await store.countSiteRows('cameras', dataUser, site.id) >= 20) throw new ApiError(429, 'this site has enough cameras')
    send(res, 200, { camera: await store.createCamera(dataUser, site.id, body.label.trim(), body.device) })
    return true
  }
  if (req.method === 'POST' && url.pathname === '/api/cameras/clip') {
    const body = JSON.parse(await readBody(req, 12_000_000)) as Record<string, unknown>
    assertAllowedKeys(body, ['cameraId', 'seconds', 'observedAt', 'video', 'still'])
    if (typeof body.cameraId !== 'string' || !UUID.test(body.cameraId)) throw new ApiError(400, 'camera is invalid')
    if (typeof body.seconds !== 'number' || typeof body.video !== 'string' || typeof body.still !== 'string') {
      throw new ApiError(400, 'clip is invalid')
    }
    const camera = await readyCamera(store, dataUser, body.cameraId, consentAccepted)
    const video = decodeBase64(body.video, CLIP_MAX_BYTES * 2)
    if (!video) throw new ApiError(400, 'clip is invalid')
    const clip = assessClip(video, body.seconds)
    if (!clip.ok) throw new ApiError(400, clip.reason)
    if (await store.countSiteRows('camera_clips', dataUser, camera.siteId) >= 200) throw new ApiError(429, 'this site has enough clips')
    const clipId = randomUUID()
    const observedAt = recentTime(body.observedAt)
    await store.saveClip(dataUser, {
      id: clipId,
      siteId: camera.siteId,
      cameraId: camera.id,
      observedAt,
      seconds: clip.seconds,
    }, video)
    if (body.still !== '') {
      const still = decodeBase64(body.still, 2_000_000)
      if (!still) throw new ApiError(400, 'still is invalid')
      const frame = assessStill(still)
      if (!frame.ok) throw new ApiError(400, frame.reason)
      await store.saveStill(dataUser, camera.id, still)
    }
    send(res, 200, { clipId })
    return true
  }
  if (req.method === 'GET' && url.pathname === '/api/cameras/clips') {
    const siteId = url.searchParams.get('siteId') ?? ''
    if (!UUID.test(siteId)) throw new ApiError(400, 'site is invalid')
    send(res, 200, { clips: await store.clips(dataUser, siteId) })
    return true
  }
  if (req.method === 'GET' && url.pathname === '/api/cameras/clip') {
    const clipId = url.searchParams.get('id') ?? ''
    if (!UUID.test(clipId)) throw new ApiError(400, 'clip is invalid')
    const bytes = await store.clipBytes(dataUser, clipId)
    if (!bytes) throw new ApiError(404, 'clip not found')
    res.setHeader('Cache-Control', 'private, no-store')
    res.setHeader('X-Content-Type-Options', 'nosniff')
    send(res, 200, bytes, 'video/mp4')
    return true
  }
  if (req.method === 'POST' && url.pathname === '/api/cameras/clip/delete') {
    const body = JSON.parse(await readBody(req)) as Record<string, unknown>
    assertAllowedKeys(body, ['clipId'])
    if (typeof body.clipId !== 'string' || !UUID.test(body.clipId)) throw new ApiError(400, 'clip is invalid')
    const result = await store.deleteClip(dataUser, body.clipId)
    if (result === 'missing') throw new ApiError(404, 'clip not found')
    if (result === 'held') throw new ApiError(403, 'a preservation hold keeps this clip')
    send(res, 200, { ok: true })
    return true
  }
  if (req.method === 'POST' && url.pathname === '/api/cameras/clips/present') {
    const body = JSON.parse(await readBody(req)) as Record<string, unknown>
    assertAllowedKeys(body, ['ids'])
    if (!Array.isArray(body.ids) || body.ids.length > 500) throw new ApiError(400, 'clips are invalid')
    const ids: string[] = []
    for (const item of body.ids) {
      if (typeof item !== 'string' || !UUID.test(item)) throw new ApiError(400, 'clip is invalid')
      ids.push(item)
    }
    const present = new Set(await store.presentClipIds(dataUser, ids))
    send(res, 200, { missing: ids.filter((id) => !present.has(id)) })
    return true
  }
  if (req.method === 'POST' && url.pathname === '/api/cameras/mode') {
    const body = JSON.parse(await readBody(req)) as Record<string, unknown>
    assertAllowedKeys(body, ['cameraId', 'recordMode'])
    if (typeof body.cameraId !== 'string' || !UUID.test(body.cameraId)) throw new ApiError(400, 'camera is invalid')
    if (body.recordMode !== 'auto' && body.recordMode !== 'manual') throw new ApiError(400, 'mode is invalid')
    const camera = await store.setRecordMode(dataUser, body.cameraId, body.recordMode)
    if (!camera) throw new ApiError(404, 'camera not found')
    send(res, 200, { camera })
    return true
  }
  if (req.method === 'POST' && url.pathname === '/api/cameras/plate') {
    const body = JSON.parse(await readBody(req)) as Record<string, unknown>
    assertAllowedKeys(body, ['cameraId', 'text', 'observedAt'])
    if (typeof body.cameraId !== 'string' || !UUID.test(body.cameraId) || typeof body.text !== 'string') {
      throw new ApiError(400, 'plate is invalid')
    }
    const camera = await readyCamera(store, dataUser, body.cameraId, consentAccepted)
    const site = (await store.sites(dataUser)).find((item) => item.id === camera.siteId)
    if (!site) throw new ApiError(404, 'site not found')
    const decision = plateDecision(site.regionCode, site.countryCode, privacyText)
    if (!decision.allowed || decision.retainDays == null) throw new ApiError(403, decision.reason)
    const text = normalizePlate(body.text)
    if (!text) throw new ApiError(400, 'plate text is invalid')
    if (await store.countSiteRows('plate_reads', dataUser, camera.siteId) >= 500) throw new ApiError(429, 'this site has enough plate reads')
    const observedAt = recentTime(body.observedAt)
    const plate = {
      id: randomUUID(),
      siteId: camera.siteId,
      cameraId: camera.id,
      text,
      observedAt,
      expiresAt: plateExpiresAt(new Date(observedAt), decision.retainDays).toISOString(),
    }
    await store.savePlate(dataUser, plate)
    await store.logPlateAccess(dataUser, actorId, camera.siteId, 'store')
    send(res, 200, { plate })
    return true
  }
  if (req.method === 'GET' && url.pathname === '/api/cameras/plates') {
    const siteId = url.searchParams.get('siteId') ?? ''
    if (!UUID.test(siteId)) throw new ApiError(400, 'site is invalid')
    send(res, 200, { plates: await store.plates(dataUser, siteId, actorId) })
    return true
  }
  if (req.method === 'POST' && url.pathname === '/api/cameras/visit') {
    const body = JSON.parse(await readBody(req)) as { points?: unknown }
    if (rejectSensitiveFields(body)) throw new ApiError(400, 'that field is not stored')
    if (!Array.isArray(body.points)) throw new ApiError(400, 'visit is invalid')
    const cameras = await store.cameras(dataUser, null)
    const points = body.points.flatMap((item) => {
      if (!item || typeof item !== 'object') return []
      const point = item as { cameraId?: unknown; at?: unknown }
      if (typeof point.cameraId !== 'string' || typeof point.at !== 'string') return []
      const camera = cameras.find((entry) => entry.id === point.cameraId)
      if (!camera) return []
      return [{ cameraId: camera.id, siteId: camera.siteId, at: recentTime(point.at) }]
    })
    if (points.length !== body.points.length) throw new ApiError(400, 'visit is invalid')
    const site = (await store.sites(dataUser)).find((item) => item.id === points[0]?.siteId)
    const gate = cameraStartAllowed({
      consentAccepted,
      signConfirmedAt: site?.recordingSignConfirmedAt ?? null,
      aimBlocked: cameras.some((camera) => points.some((point) => point.cameraId === camera.id && camera.aimBlocked)),
      suspended: await store.isSuspended(dataUser),
    })
    if (!gate.ok) throw new ApiError(403, gate.reason)
    const visit = assessVisit(points)
    if (!visit.ok) throw new ApiError(400, visit.reason)
    if (await store.countSiteRows('person_visits', dataUser, visit.siteId) >= 500) throw new ApiError(429, 'this site has enough visits')
    const saved = {
      id: randomUUID(),
      siteId: visit.siteId,
      startedAt: visit.startedAt,
      endedAt: visit.endedAt,
      points: points.map((point) => ({ cameraId: point.cameraId, at: point.at })),
    }
    await store.saveVisit(dataUser, saved)
    send(res, 200, { visit: saved })
    return true
  }
  if (req.method === 'GET' && url.pathname === '/api/cameras/visits') {
    const siteId = url.searchParams.get('siteId') ?? ''
    if (!UUID.test(siteId)) throw new ApiError(400, 'site is invalid')
    send(res, 200, { visits: await store.visits(dataUser, siteId) })
    return true
  }
  if (req.method === 'POST' && url.pathname === '/api/cameras/moved') {
    const body = JSON.parse(await readBody(req)) as { cameraId?: unknown }
    if (typeof body.cameraId !== 'string' || !UUID.test(body.cameraId)) throw new ApiError(400, 'camera is invalid')
    const camera = await store.setAimBlocked(dataUser, body.cameraId, false)
    if (!camera) throw new ApiError(404, 'camera not found')
    send(res, 200, { camera })
    return true
  }
  return false
}

async function readyCamera(store: Store, userId: string, cameraId: string, consentAccepted: boolean) {
  const camera = (await store.cameras(userId, null)).find((item) => item.id === cameraId)
  if (!camera) throw new ApiError(404, 'camera not found')
  const site = (await store.sites(userId)).find((item) => item.id === camera.siteId)
  if (!site) throw new ApiError(404, 'site not found')
  const gate = cameraStartAllowed({
    consentAccepted,
    signConfirmedAt: site.recordingSignConfirmedAt ?? null,
    aimBlocked: camera.aimBlocked,
    suspended: await store.isSuspended(userId),
  })
  if (!gate.ok) throw new ApiError(403, gate.reason)
  return camera
}

function assertAllowedKeys(body: Record<string, unknown>, allowed: string[]): void {
  if (rejectSensitiveFields(body)) throw new ApiError(400, 'that field is not stored')
  for (const key of Object.keys(body)) {
    if (!allowed.includes(key)) throw new ApiError(400, 'that field is not stored')
  }
}

