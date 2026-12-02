import type { ReviewOccupant, ReviewOpen, ReviewRisk, ReviewWalk } from './review.js'
import type { SiteEventKind, SiteSeverity } from './sites.js'

export interface LoggedFinding {
  id: string
  siteId: string
  site: string
  kind: SiteEventKind
  severity: SiteSeverity
  at: string
  bssid: string
  ssid: string
  channel: number | null
  detail: string
  episode: string
}

export interface ReadingSummary {
  observedAt: string
  lat: number | null
  lon: number | null
  wifi: number
  bluetooth: number
  cells: number
}

export interface ChangeLog {
  findings: LoggedFinding[]
  findingsTruncated: boolean
  readings: ReadingSummary[]
  readingsTruncated: boolean
  openNetworks: ReviewOpen[]
  highRisk: ReviewRisk[]
  overdueWalks: ReviewWalk[]
  occupantAlerts: ReviewOccupant[]
  ownedChanges: { text: string }[]
}
