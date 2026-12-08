import { CLIP_MAX_BYTES } from '../shared/cameras'
import { stateCode, zipCode } from '../shared/places'
import { SESSION_ELSEWHERE } from '../shared/plans'
import { clearSession, sessionToken } from './session'
import { track } from './analytics'
import type { Disposition, DispositionKind, DispositionStatus } from '../shared/disposition'
import type { LanDeviceRow, OwnedConsent, SubnetCatalog } from '../shared/ownedNetwork'
import type { WeeklyReview } from '../shared/review'
import type { OccupantAlert, OccupantRoom, OccupantSettings } from '../shared/occupancy'
import type { SiteDraft, SiteRecord } from '../shared/sites'
import type { AccountScore } from '../shared/score'
import type { TrackFix } from '../shared/replay'
import type { AccountProfile } from '../shared/profile'
import type { UnitSystem } from '../shared/units'
import type { AnchorDraft, StoredAnchor } from '../shared/anchor'
import type { BuildingFootprint } from '../shared/building'
import type { EnrichmentQueueStatus, MapState, NetworkRecord, OpenRow, PlaceInfo, RangeSnapshot } from './types'

export interface Workspace {
  id: string
  name: string
  kind: 'personal' | 'firm' | 'client'
  role: 'owner' | 'operator' | 'viewer'
}

export interface Account {
  id: string
  email: string
  staff?: boolean
  alerts: {
    status: string
    plan?: 'free' | 'pro' | 'team'
    seats?: number
    operatorQuantity?: number
    viewerAddonQuantity?: number
    includedViewers?: number
    legacy?: boolean
    currentPeriodEnd: string | null
    portal: boolean
  }
  workspaces?: Workspace[]
  consent: {
    accepted: boolean
    bornOn: string | null
    tosVersion: string | null
    privacyVersion: string | null
    currentTosVersion: string
    currentPrivacyVersion: string
  }
  profile: AccountProfile | null
  profileCompleted: boolean
  units: UnitSystem
  suspended?: boolean
  owned?: OwnedConsent
}

export interface SiteCamera {
  id: string
  siteId: string
  label: string
  device: 'mac' | 'android'
  aimBlocked: boolean
  recordMode: 'auto' | 'manual'
  createdAt: string
}

export interface CameraDesk {
  cameras: SiteCamera[]
  signConfirmedAt: string | null
  regionCode: string | null
  plate: { allowed: boolean; retainDays: number | null; reason: string } | null
}

export interface SiteClip {
  id: string
  siteId: string
  cameraId: string
  observedAt: string
  seconds: number
}

export interface SitePlate {
  id: string
  siteId: string
  cameraId: string
  text: string
  observedAt: string
  expiresAt: string
}

export interface SiteVisit {
  id: string
  siteId: string
  startedAt: string
  endedAt: string
  points: { cameraId: string; at: string }[]
}

export interface LegalDocuments {
  tosVersion: string
  privacyVersion: string
  terms: string
  privacy: string
}

export interface WifiPlace {
  bssid: string
  ssid: string
  channel: number | null
  security: string | null
  lat: number | null
  lon: number | null
  city: string | null
  state: string | null
  zip: string | null
  country?: string | null
  region?: string | null
  locality?: string | null
  postal?: string | null
  lastSeen: string
}

export class ApiFailure extends Error {
  readonly postal?: string
  readonly region?: string

  constructor(message: string, postal?: string, region?: string) {
    super(message)
    this.postal = postal
    this.region = region
  }
}

export function placeCorrection(reason: unknown): { postal?: string; region?: string } | null {
  if (!(reason instanceof ApiFailure)) return null
  if (!reason.postal && !reason.region) return null
  return { postal: reason.postal, region: reason.region }
}

async function request(path: string, init?: RequestInit): Promise<Response> {
  const headers = new Headers(init?.headers)
  const token = sessionToken()
  if (token) headers.set('Authorization', `Bearer ${token}`)
  const org = typeof localStorage !== 'undefined' ? localStorage.getItem('observer.org') : null
  if (org) headers.set('X-Observer-Org', org)
  if (init?.body) headers.set('Content-Type', 'application/json')
  const response = await fetch(path, { ...init, headers })
  if (!response.ok) {
    track('api_failed', { route: routeGroup(path), status: response.status })
    let message = response.statusText
    let postal: string | undefined
    let region: string | undefined
    try {
      const body = await response.json() as { error?: string; postal?: unknown; region?: unknown }
      if (body.error) message = body.error
      postal = zipCode(typeof body.postal === 'string' ? body.postal : null) ?? undefined
      region = stateCode(typeof body.region === 'string' ? body.region : null) ?? undefined
    } catch {
      message = response.statusText
    }
    if (response.status === 401 && token && !path.startsWith('/api/auth/')) {
      if (message === SESSION_ELSEWHERE && typeof sessionStorage !== 'undefined') {
        sessionStorage.setItem('observer.session.notice', message)
      }
      clearSession()
    }
    throw new ApiFailure(message, postal, region)
  }
  return response
}

function routeGroup(path: string): string {
  const parts = path.split('?')[0].split('/').filter(Boolean)
  const name = parts[0] === 'api' ? parts[1] : parts[0]
  return (name || 'request').slice(0, 40)
}

export const api = {
  me: async (): Promise<Account> => request('/api/me').then((response) => response.json()),
  saveProfile: async (body: AccountProfile): Promise<Account['profile']> => {
    const saved = await request('/api/profile', { method: 'POST', body: JSON.stringify(body) }).then((response) => response.json() as Promise<{ profile: Account['profile'] }>)
    return saved.profile
  },
  openAnalytics: async (): Promise<string> => {
    const body = await request('/api/analytics/open').then((response) => response.json() as Promise<{ url: string }>)
    return body.url
  },
  requestLink: (email: string, client?: 'mac' | 'linux' | 'android'): Promise<void> =>
    request('/api/auth/request', {
      method: 'POST',
      body: JSON.stringify(client ? { email, client } : { email }),
    }).then(() => undefined),
  verify: async (token: string): Promise<{ challenge: string; email: string; step: 'enroll' | 'code' }> =>
    request('/api/auth/verify', { method: 'POST', body: JSON.stringify({ token }) }).then((response) => response.json()),
  setupTotp: async (challenge: string): Promise<{ secret: string; otpauth: string }> =>
    request('/api/auth/totp/setup', { method: 'POST', body: JSON.stringify({ challenge }) }).then((response) => response.json()),
  confirmTotp: async (challenge: string, code: string, client?: 'web' | 'mac' | 'android' | 'linux'): Promise<{ token: string; email: string; backupCodes: string[] }> =>
    request('/api/auth/totp/confirm', { method: 'POST', body: JSON.stringify({ challenge, code, client }) }).then((response) => response.json()),
  finishTotp: async (challenge: string, code: string, client?: 'web' | 'mac' | 'android' | 'linux'): Promise<{ token: string; email: string }> =>
    request('/api/auth/totp', { method: 'POST', body: JSON.stringify({ challenge, code, client }) }).then((response) => response.json()),
  pingSession: (beat: number): Promise<void> =>
    request('/api/sessions/ping', { method: 'POST', body: JSON.stringify({ beat }) }).then(() => undefined),
  pauseSession(beat: number): void {
    const token = sessionToken()
    if (!token || typeof fetch === 'undefined') return
    void fetch('/api/sessions/pause', {
      method: 'POST',
      keepalive: true,
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ beat }),
    }).catch(() => undefined)
  },
  endSession: (): Promise<void> =>
    request('/api/sessions/end', { method: 'POST' }).then(() => undefined),
  replaceBackupCodes: async (code: string): Promise<string[]> => {
    const body = await request('/api/account/backup-codes', { method: 'POST', body: JSON.stringify({ code }) }).then((response) => response.json() as Promise<{ backupCodes: string[] }>)
    return body.backupCodes
  },
  checkout: async (): Promise<string> =>
    request('/api/billing/checkout', { method: 'POST', body: JSON.stringify({}) }).then(async (response) => {
      const body = await response.json() as { url: string }
      return body.url
    }),
  updateAddons: (operators: number, viewers: number): Promise<void> =>
    request('/api/billing/addons', { method: 'POST', body: JSON.stringify({ operators, viewers }) }).then(() => undefined),
  portal: async (): Promise<string> =>
    request('/api/billing/portal', { method: 'POST' }).then(async (response) => {
      const body = await response.json() as { url: string }
      return body.url
    }),
  anchor: async (siteId: string): Promise<StoredAnchor> => request(`/api/anchor?siteId=${encodeURIComponent(siteId)}`).then((response) => response.json()),
  saveAnchor: async (siteId: string, body: AnchorDraft): Promise<StoredAnchor> =>
    request('/api/anchor', { method: 'POST', body: JSON.stringify({ ...body, siteId }) }).then((response) => response.json()),
  range: async (siteId: string): Promise<RangeSnapshot> => request(`/api/range?siteId=${encodeURIComponent(siteId)}`).then((response) => response.json()),
  map: async (siteId: string): Promise<Omit<MapState, 'accessPoints' | 'advertisers'>> => request(`/api/map?siteId=${encodeURIComponent(siteId)}`).then((response) => response.json()),
  open: async (siteId: string): Promise<OpenRow[]> => request(`/api/open?siteId=${encodeURIComponent(siteId)}`).then(async (response) => {
    const body = await response.json() as { networks: OpenRow[] }
    return body.networks
  }),
  summary: async (): Promise<{ count: number; openCount: number; snapshot: RangeSnapshot }> =>
    request('/api/summary').then((response) => response.json()),
  enrichmentStatus: async (): Promise<EnrichmentQueueStatus> =>
    request('/api/enrichment/status').then((response) => response.json()),
  scan: async (body: unknown): Promise<RangeSnapshot & { applied: boolean }> =>
    request('/api/scans', { method: 'POST', body: JSON.stringify(body) }).then((response) => response.json()),
  scanBatch: async (scans: unknown[]): Promise<RangeSnapshot & { applied: number }> =>
    request('/api/scans/batch', { method: 'POST', body: JSON.stringify({ scans }) }).then((response) => response.json()),
  postal: async (body: { lat: number; lon: number }): Promise<{ postalCode: string | null }> =>
    request('/api/postal', { method: 'POST', body: JSON.stringify(body) }).then((response) => response.json()),
  place: async (body: { bssid?: string; lat: number; lon: number }): Promise<{ place: PlaceInfo | null; building: BuildingFootprint | null; network?: NetworkRecord; postalCodes?: string[] }> =>
    request('/api/place', { method: 'POST', body: JSON.stringify(body) }).then((response) => response.json()),
  csv: async (siteId: string): Promise<Blob> => request(`/api/export.csv?siteId=${encodeURIComponent(siteId)}`).then((response) => response.blob()),
  forensics: async (siteId: string): Promise<Blob> => request(`/api/export.md?siteId=${encodeURIComponent(siteId)}`).then((response) => response.blob()),
  legal: async (): Promise<LegalDocuments> => request('/api/legal').then((response) => response.json()),
  acceptLegal: (body: { bornOn: string; tosVersion: string; privacyVersion: string }): Promise<void> =>
    request('/api/legal/accept', { method: 'POST', body: JSON.stringify(body) }).then(() => undefined),
  wifiSearch: async (filter: { zip?: string; state?: string; city?: string; country?: string; region?: string; locality?: string; postal?: string }): Promise<WifiPlace[]> => {
    const params = new URLSearchParams()
    if (filter.country) params.set('country', filter.country)
    if (filter.region) params.set('region', filter.region)
    if (filter.locality) params.set('locality', filter.locality)
    if (filter.postal) params.set('postal', filter.postal)
    if (filter.zip) params.set('zip', filter.zip)
    if (filter.state) params.set('state', filter.state)
    if (filter.city) params.set('city', filter.city)
    const body = await request(`/api/wifi?${params}`).then((response) => response.json() as Promise<{ networks: WifiPlace[] }>)
    return body.networks
  },
  sites: async (): Promise<SiteRecord[]> => {
    const body = await request('/api/sites').then((response) => response.json() as Promise<{ sites: SiteRecord[] }>)
    return body.sites
  },
  createSite: async (body: SiteDraft): Promise<SiteRecord> => {
    const saved = await request('/api/sites', { method: 'POST', body: JSON.stringify(body) }).then((response) => response.json() as Promise<{ site: SiteRecord }>)
    return saved.site
  },
  updateSite: async (id: string, body: SiteDraft): Promise<SiteRecord> => {
    const saved = await request('/api/sites/update', { method: 'POST', body: JSON.stringify({ ...body, id }) }).then((response) => response.json() as Promise<{ site: SiteRecord }>)
    return saved.site
  },
  deleteSite: (id: string): Promise<void> =>
    request('/api/sites/delete', { method: 'POST', body: JSON.stringify({ id }) }).then(() => undefined),
  cameras: async (siteId: string): Promise<CameraDesk> =>
    request(`/api/cameras?siteId=${encodeURIComponent(siteId)}`).then((response) => response.json()),
  confirmRecordingSign: async (siteId: string, posted: boolean): Promise<SiteRecord> => {
    const saved = await request('/api/cameras/sign', { method: 'POST', body: JSON.stringify({ siteId, posted }) }).then((response) => response.json() as Promise<{ site: SiteRecord }>)
    return saved.site
  },
  createCamera: async (siteId: string, label: string, device: 'mac' | 'android'): Promise<SiteCamera> => {
    const saved = await request('/api/cameras', { method: 'POST', body: JSON.stringify({ siteId, label, device }) }).then((response) => response.json() as Promise<{ camera: SiteCamera }>)
    return saved.camera
  },
  uploadClip: async (body: { cameraId: string; seconds: number; observedAt: string; video: string; still: string }): Promise<{ clipId: string }> =>
    request('/api/cameras/clip', { method: 'POST', body: JSON.stringify(body) }).then((response) => response.json()),
  savePlate: async (body: { cameraId: string; text: string; observedAt: string }): Promise<void> => {
    await request('/api/cameras/plate', { method: 'POST', body: JSON.stringify(body) })
  },
  saveVisit: async (points: { cameraId: string; at: string }[]): Promise<void> => {
    await request('/api/cameras/visit', { method: 'POST', body: JSON.stringify({ points }) })
  },
  siteClips: async (siteId: string): Promise<SiteClip[]> => {
    const body = await request(`/api/cameras/clips?siteId=${encodeURIComponent(siteId)}`).then((response) => response.json() as Promise<{ clips: SiteClip[] }>)
    return body.clips
  },
  deleteClip: (clipId: string): Promise<void> =>
    request('/api/cameras/clip/delete', { method: 'POST', body: JSON.stringify({ clipId }) }).then(() => undefined),
  missingClips: async (ids: string[]): Promise<string[]> => {
    const body = await request('/api/cameras/clips/present', { method: 'POST', body: JSON.stringify({ ids }) }).then((response) => response.json() as Promise<{ missing: string[] }>)
    return body.missing
  },
  setCameraMode: async (cameraId: string, recordMode: 'auto' | 'manual'): Promise<SiteCamera> => {
    const saved = await request('/api/cameras/mode', { method: 'POST', body: JSON.stringify({ cameraId, recordMode }) }).then((response) => response.json() as Promise<{ camera: SiteCamera }>)
    return saved.camera
  },
  clipVideo: async (id: string): Promise<Blob> => {
    const response = await request(`/api/cameras/clip?id=${encodeURIComponent(id)}`, { cache: 'no-store' })
    const type = response.headers.get('content-type')?.split(';')[0]?.trim().toLowerCase()
    if (type !== 'video/mp4') throw new Error('clip could not be played')
    const blob = await response.blob()
    if (blob.size < 1 || blob.size > CLIP_MAX_BYTES) throw new Error('clip could not be played')
    return blob
  },
  sitePlates: async (siteId: string): Promise<SitePlate[]> => {
    const body = await request(`/api/cameras/plates?siteId=${encodeURIComponent(siteId)}`).then((response) => response.json() as Promise<{ plates: SitePlate[] }>)
    return body.plates
  },
  siteVisits: async (siteId: string): Promise<SiteVisit[]> => {
    const body = await request(`/api/cameras/visits?siteId=${encodeURIComponent(siteId)}`).then((response) => response.json() as Promise<{ visits: SiteVisit[] }>)
    return body.visits
  },
  cameraMoved: async (cameraId: string): Promise<SiteCamera> => {
    const saved = await request('/api/cameras/moved', { method: 'POST', body: JSON.stringify({ cameraId }) }).then((response) => response.json() as Promise<{ camera: SiteCamera }>)
    return saved.camera
  },
  occupantRooms: async (): Promise<OccupantRoom[]> => {
    const body = await request('/api/occupancy/rooms').then((response) => response.json() as Promise<{ rooms: OccupantRoom[] }>)
    return body.rooms
  },
  saveOccupantRoom: async (room: OccupantRoom): Promise<OccupantRoom> => {
    const body = await request('/api/occupancy/rooms', { method: 'POST', body: JSON.stringify(room) }).then((response) => response.json() as Promise<{ room: OccupantRoom }>)
    return body.room
  },
  deleteOccupantRoom: (id: string): Promise<void> =>
    request('/api/occupancy/rooms/delete', { method: 'POST', body: JSON.stringify({ id }) }).then(() => undefined),
  occupantSettings: async (): Promise<OccupantSettings> => {
    const body = await request('/api/occupancy/settings').then((response) => response.json() as Promise<{ settings: OccupantSettings }>)
    return body.settings
  },
  saveOccupantSettings: async (settings: OccupantSettings): Promise<OccupantSettings> => {
    const body = await request('/api/occupancy/settings', { method: 'POST', body: JSON.stringify(settings) }).then((response) => response.json() as Promise<{ settings: OccupantSettings }>)
    return body.settings
  },
  occupantAlerts: async (siteId?: string): Promise<OccupantAlert[]> => {
    const params = siteId ? `?site=${encodeURIComponent(siteId)}` : ''
    const body = await request(`/api/occupancy${params}`).then((response) => response.json() as Promise<{ alerts: OccupantAlert[] }>)
    return body.alerts
  },
  saveOccupantAlerts: async (alerts: OccupantAlert[]): Promise<number> => {
    const body = await request('/api/occupancy', { method: 'POST', body: JSON.stringify(alerts) }).then((response) => response.json() as Promise<{ inserted: number }>)
    return body.inserted
  },
  siteReport: (id: string): Promise<Blob> => request(`/api/sites/report.pdf?id=${encodeURIComponent(id)}`).then((response) => response.blob()),
  acceptInvite: async (token: string): Promise<string> => {
    const body = await request('/api/orgs/accept', { method: 'POST', body: JSON.stringify({ token }) }).then((response) => response.json() as Promise<{ orgId: string }>)
    return body.orgId
  },
  inviteMember: (email: string, role: 'operator' | 'viewer'): Promise<void> =>
    request('/api/orgs/invite', { method: 'POST', body: JSON.stringify({ email, role }) }).then(() => undefined),
  roster: (): Promise<{ members: { userId: string; email: string; role: Workspace['role'] }[]; invites: { id: string; email: string; role: 'operator' | 'viewer' }[] }> =>
    request('/api/orgs/roster').then((response) => response.json()),
  removeMember: (userId: string): Promise<void> =>
    request('/api/orgs/remove', { method: 'POST', body: JSON.stringify({ userId }) }).then(() => undefined),
  cancelInvite: (id: string): Promise<void> =>
    request('/api/orgs/invites/cancel', { method: 'POST', body: JSON.stringify({ id }) }).then(() => undefined),
  addClientWorkspace: async (name: string): Promise<Workspace> => {
    const body = await request('/api/orgs/client', { method: 'POST', body: JSON.stringify({ name }) }).then((response) => response.json() as Promise<{ workspace: Workspace }>)
    return body.workspace
  },
  destinations: async (): Promise<{ id: string; kind: string; lastError: string | null }[]> => {
    const body = await request('/api/destinations').then((response) => response.json() as Promise<{ destinations: { id: string; kind: string; lastError: string | null }[] }>)
    return body.destinations
  },
  addDestination: async (kind: string, target: string): Promise<{ id: string; secret: string | null }> =>
    request('/api/destinations', { method: 'POST', body: JSON.stringify({ kind, target }) }).then((response) => response.json()),
  removeDestination: (id: string): Promise<void> =>
    request('/api/destinations/delete', { method: 'POST', body: JSON.stringify({ id }) }).then(() => undefined),
  apiTokens: async (): Promise<{ label: string; createdAt: string; lastUsedAt: string | null }[]> => {
    const body = await request('/api/tokens').then((response) => response.json() as Promise<{ tokens: { label: string; createdAt: string; lastUsedAt: string | null }[] }>)
    return body.tokens
  },
  createApiToken: async (label: string): Promise<{ token: string; label: string }> =>
    request('/api/tokens', { method: 'POST', body: JSON.stringify({ label }) }).then((response) => response.json()),
  revokeApiToken: (label: string): Promise<void> =>
    request('/api/tokens/revoke', { method: 'POST', body: JSON.stringify({ label }) }).then(() => undefined),
  dispositions: async (): Promise<Disposition[]> => {
    const body = await request('/api/dispositions').then((response) => response.json() as Promise<{ dispositions: Disposition[] }>)
    return body.dispositions
  },
  saveDisposition: async (body: { kind: DispositionKind; id: string; status: DispositionStatus; note: string; model?: string; firmware?: string; assignee?: string; dueAt?: string | null }): Promise<Disposition> => {
    const saved = await request('/api/dispositions', { method: 'POST', body: JSON.stringify(body) }).then((response) => response.json() as Promise<{ disposition: Disposition }>)
    return saved.disposition
  },
  clearDisposition: (body: { kind: DispositionKind; id: string }): Promise<void> =>
    request('/api/dispositions/clear', { method: 'POST', body: JSON.stringify(body) }).then(() => undefined),
  review: async (id?: string): Promise<{ id?: string; builtAt: string | null; digest: WeeklyReview | null }> =>
    request(id ? `/api/review?id=${encodeURIComponent(id)}` : '/api/review').then((response) => response.json()),
  reviews: async (): Promise<{ id: string; builtAt: string }[]> => {
    const body = await request('/api/reviews').then((response) => response.json() as Promise<{ reviews: { id: string; builtAt: string }[] }>)
    return body.reviews
  },
  buildReview: async (): Promise<{ id: string; builtAt: string; digest: WeeklyReview }> =>
    request('/api/review', { method: 'POST' }).then((response) => response.json()),
  saveOwned: (consent: OwnedConsent): Promise<OwnedConsent> =>
    request('/api/owned', { method: 'POST', body: JSON.stringify(consent) }).then((response) => response.json()),
  intrusion: async (siteId: string): Promise<{ extraDecoys: string[]; connections: import('../shared/intrusion').DecoyConnection[] }> =>
    request(`/api/intrusion?siteId=${encodeURIComponent(siteId)}`).then((response) => response.json()),
  saveDecoys: (siteId: string, extraDecoys: string[]): Promise<{ extraDecoys: string[] }> =>
    request('/api/intrusion/decoys', { method: 'POST', body: JSON.stringify({ siteId, extraDecoys }) }).then((response) => response.json()),
  reportIntrusion: (body: { siteId: string; ssid?: string | null; bssid?: string | null; connections: unknown[] }): Promise<{ event: import('../shared/sites').SiteEvent | null; repeat: boolean; connections: import('../shared/intrusion').DecoyConnection[] }> =>
    request('/api/intrusion', { method: 'POST', body: JSON.stringify(body) }).then((response) => response.json()),
  saveLan: (catalog: SubnetCatalog, siteId: string): Promise<{ count: number }> =>
    request('/api/lan', { method: 'POST', body: JSON.stringify({ ...catalog, siteId }) }).then((response) => response.json()),
  lanDevices: async (siteId: string): Promise<LanDeviceRow[]> => {
    const body = await request(`/api/lan/devices?siteId=${encodeURIComponent(siteId)}`).then((response) => response.json() as Promise<{ devices: LanDeviceRow[] }>)
    return body.devices
  },
  reviewFile: (id: string, kind: 'md' | 'csv'): Promise<Blob> =>
    request(`/api/review.${kind}?id=${encodeURIComponent(id)}`).then((response) => response.blob()),
  findingsArchive: (siteId: string): Promise<Blob> => request(`/api/findings.zip?siteId=${encodeURIComponent(siteId)}`).then((response) => response.blob()),
  score: async (): Promise<AccountScore> => request('/api/score').then((response) => response.json()),
  track: async (siteId: string): Promise<TrackFix[]> => {
    const body = await request(`/api/track?siteId=${encodeURIComponent(siteId)}`).then((response) => response.json() as Promise<{ fixes: TrackFix[] }>)
    return body.fixes
  },
  replay: async (siteId: string, from: string, to: string) => {
    const params = new URLSearchParams({ from, to, siteId })
    const body = await request(`/api/replay?${params}`).then((response) => response.json() as Promise<{ scans: import('../shared/replay').CompactScan[] }>)
    return body.scans
  },
  retention: async (): Promise<{ observationDays: number; reviewDays: number }> =>
    request('/api/retention').then((response) => response.json()),
  setRetention: async (observationDays: number): Promise<{ observationDays: number; reviewDays: number }> =>
    request('/api/retention', { method: 'POST', body: JSON.stringify({ observationDays }) }).then((response) => response.json()),
  setUnits: async (system: UnitSystem): Promise<{ units: UnitSystem }> =>
    request('/api/units', { method: 'POST', body: JSON.stringify({ system }) }).then((response) => response.json()),
  deleteDrive: (driveId: string): Promise<void> =>
    request('/api/drives/delete', { method: 'POST', body: JSON.stringify({ driveId }) }).then(() => undefined),
  deleteRadio: (bssid: string): Promise<void> =>
    request('/api/radios/delete', { method: 'POST', body: JSON.stringify({ bssid }) }).then(() => undefined),
  deleteAdvertiser: (address: string): Promise<void> =>
    request('/api/advertisers/delete', { method: 'POST', body: JSON.stringify({ address }) }).then(() => undefined),
  labels: async (): Promise<{ id: string; name: string }[]> => {
    const body = await request('/api/labels').then((response) => response.json() as Promise<{ labels: { id: string; name: string }[] }>)
    return body.labels
  },
  saveLabels: async (labels: { id: string; name: string }[]): Promise<{ id: string; name: string }[]> => {
    const body = await request('/api/labels', { method: 'POST', body: JSON.stringify({ labels }) }).then((response) => response.json() as Promise<{ labels: { id: string; name: string }[] }>)
    return body.labels
  },
  questions: async (): Promise<{ id: string; askedAt: string; question: string; answer: string; excerpt: string }[]> => {
    const body = await request('/api/questions').then((response) => response.json() as Promise<{ questions: { id: string; askedAt: string; question: string; answer: string; excerpt: string }[] }>)
    return body.questions
  },
  sessions: async (): Promise<{ sessions: { id: string; client: string; label: string; createdAt: string; lastSeenAt: string }[]; current: string | null }> =>
    request('/api/sessions').then((response) => response.json()),
  revokeSession: (id: string): Promise<void> =>
    request('/api/sessions/revoke', { method: 'POST', body: JSON.stringify({ id }) }).then(() => undefined),
  revokeAllSessions: (): Promise<void> =>
    request('/api/sessions/revoke-all', { method: 'POST' }).then(() => undefined),
  walks: async (id: string) => {
    const body = await request(`/api/sites/walks?id=${encodeURIComponent(id)}`).then((response) => response.json() as Promise<{ walks: import('../shared/sites').SiteWalk[] }>)
    return body.walks
  },
  ask: async (dataset: 'wifi' | 'account', question: string): Promise<{ answer: string; excerpt: string; id: string; askedAt: string }> =>
    request('/api/ask', { method: 'POST', body: JSON.stringify({ dataset, question }) }).then((response) => response.json()),
}
