import { clearSession, sessionToken } from './session'
import { track } from './analytics'
import type { Disposition, DispositionKind, DispositionStatus } from '../shared/disposition'
import type { OwnedChange } from '../shared/ownedDiff'
import type { WeeklyReview } from '../shared/review'
import type { OccupantAlert, OccupantRoom, OccupantSettings } from '../shared/occupancy'
import type { SiteDraft, SiteRecord } from '../shared/sites'
import type { AccountScore } from '../shared/score'
import type { TrackFix } from '../shared/replay'
import type { AccountProfile } from '../shared/profile'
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
  alerts: {
    status: string
    plan?: 'free' | 'pro' | 'team'
    seats?: number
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
  owned: {
    addresses: boolean
    details: boolean
  }
  profile: AccountProfile | null
  profileCompleted: boolean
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

async function request(path: string, init?: RequestInit): Promise<Response> {
  const headers = new Headers(init?.headers)
  const token = sessionToken()
  if (token) headers.set('Authorization', `Bearer ${token}`)
  const org = typeof localStorage !== 'undefined' ? localStorage.getItem('observer.org') : null
  if (org) headers.set('X-Observer-Org', org)
  if (init?.body) headers.set('Content-Type', 'application/json')
  const response = await fetch(path, { ...init, headers })
  if (response.status === 401 && token && !path.startsWith('/api/auth/')) {
    clearSession()
  }
  if (!response.ok) {
    track('api_failed', { route: routeGroup(path), status: response.status })
    let message = response.statusText
    try {
      const body = await response.json() as { error?: string }
      if (body.error) message = body.error
    } catch {
      message = response.statusText
    }
    throw new Error(message)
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
  adminProfiles: async (): Promise<{ id: string; email: string; createdAt: string; plan: string; status: string; profile: Account['profile'] }[]> => {
    const body = await request('/api/admin/profiles').then((response) => response.json() as Promise<{ profiles: { id: string; email: string; createdAt: string; plan: string; status: string; profile: Account['profile'] }[] }>)
    return body.profiles
  },
  requestLink: (email: string, client?: 'mac'): Promise<void> =>
    request('/api/auth/request', {
      method: 'POST',
      body: JSON.stringify(client ? { email, client } : { email }),
    }).then(() => undefined),
  verify: async (token: string): Promise<{ challenge: string; email: string; step: 'enroll' | 'code' }> =>
    request('/api/auth/verify', { method: 'POST', body: JSON.stringify({ token }) }).then((response) => response.json()),
  setupTotp: async (challenge: string): Promise<{ secret: string; otpauth: string }> =>
    request('/api/auth/totp/setup', { method: 'POST', body: JSON.stringify({ challenge }) }).then((response) => response.json()),
  confirmTotp: async (challenge: string, code: string, client?: 'web' | 'mac' | 'android'): Promise<{ token: string; email: string; backupCodes: string[] }> =>
    request('/api/auth/totp/confirm', { method: 'POST', body: JSON.stringify({ challenge, code, client }) }).then((response) => response.json()),
  finishTotp: async (challenge: string, code: string, client?: 'web' | 'mac' | 'android'): Promise<{ token: string; email: string }> =>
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
  checkout: async (plan: 'pro' | 'team' = 'pro', quantity = 1): Promise<string> =>
    request('/api/billing/checkout', { method: 'POST', body: JSON.stringify({ plan, quantity }) }).then(async (response) => {
      const body = await response.json() as { url: string }
      return body.url
    }),
  portal: async (): Promise<string> =>
    request('/api/billing/portal', { method: 'POST' }).then(async (response) => {
      const body = await response.json() as { url: string }
      return body.url
    }),
  anchor: async (): Promise<StoredAnchor> => request('/api/anchor').then((response) => response.json()),
  saveAnchor: async (body: AnchorDraft): Promise<StoredAnchor> =>
    request('/api/anchor', { method: 'POST', body: JSON.stringify(body) }).then((response) => response.json()),
  range: async (): Promise<RangeSnapshot> => request('/api/range').then((response) => response.json()),
  map: async (): Promise<Omit<MapState, 'accessPoints' | 'advertisers'>> => request('/api/map').then((response) => response.json()),
  open: async (): Promise<OpenRow[]> => request('/api/open').then(async (response) => {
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
  place: async (body: { bssid?: string; lat: number; lon: number }): Promise<{ place: PlaceInfo; building: BuildingFootprint | null; network?: NetworkRecord; postalCodes?: string[] }> =>
    request('/api/place', { method: 'POST', body: JSON.stringify(body) }).then((response) => response.json()),
  csv: async (): Promise<Blob> => request('/api/export.csv').then((response) => response.blob()),
  forensics: async (): Promise<Blob> => request('/api/export.md').then((response) => response.blob()),
  reset: (): Promise<void> => request('/api/reset', { method: 'POST' }).then(() => undefined),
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
  saveDevice: (body: unknown): Promise<void> =>
    request('/api/device', { method: 'POST', body: JSON.stringify(body) }).then(() => undefined),
  saveOwned: (body: { addresses: boolean; details: boolean }): Promise<{ addresses: boolean; details: boolean }> =>
    request('/api/owned', { method: 'POST', body: JSON.stringify(body) }).then((response) => response.json()),
  saveLan: async (body: unknown): Promise<{ count: number; changes: OwnedChange[] }> =>
    request('/api/lan', { method: 'POST', body: JSON.stringify(body) }).then((response) => response.json()),
  lanInventories: async (siteId?: string | null): Promise<{ id: string; siteId: string | null; observedAt: string; count: number; changes: OwnedChange[] }[]> => {
    const params = siteId ? `?siteId=${encodeURIComponent(siteId)}` : ''
    const body = await request(`/api/lan/inventories${params}`).then((response) => response.json() as Promise<{ inventories: { id: string; siteId: string | null; observedAt: string; count: number; changes: OwnedChange[] }[] }>)
    return body.inventories
  },
  lanChanges: async (): Promise<OwnedChange[]> => {
    const body = await request('/api/lan/changes').then((response) => response.json() as Promise<{ changes: OwnedChange[] }>)
    return body.changes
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
  reviewFile: (id: string, kind: 'md' | 'csv'): Promise<Blob> =>
    request(`/api/review.${kind}?id=${encodeURIComponent(id)}`).then((response) => response.blob()),
  findingsArchive: (): Promise<Blob> => request('/api/findings.zip').then((response) => response.blob()),
  score: async (): Promise<AccountScore> => request('/api/score').then((response) => response.json()),
  track: async (): Promise<TrackFix[]> => {
    const body = await request('/api/track').then((response) => response.json() as Promise<{ fixes: TrackFix[] }>)
    return body.fixes
  },
  replay: async (from: string, to: string) => {
    const params = new URLSearchParams({ from, to })
    const body = await request(`/api/replay?${params}`).then((response) => response.json() as Promise<{ scans: import('../shared/replay').CompactScan[] }>)
    return body.scans
  },
  retention: async (): Promise<{ observationDays: number; reviewDays: number }> =>
    request('/api/retention').then((response) => response.json()),
  setRetention: async (observationDays: number): Promise<{ observationDays: number; reviewDays: number }> =>
    request('/api/retention', { method: 'POST', body: JSON.stringify({ observationDays }) }).then((response) => response.json()),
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
