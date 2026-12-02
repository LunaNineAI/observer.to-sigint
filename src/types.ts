import type { AccessPoint, AdvertiserGroup } from '../shared/accessPoints'
import type { PlacedAnchor, RadioFix } from '../shared/anchor'
import type { CellRecord, DeviceRecord, MotionTrack, NetworkRecord, RangeSnapshot, Room, SecurityLabel } from '../shared/types'

export type { AccessPoint, AdvertiserGroup } from '../shared/accessPoints'
export type {
  AffiliatedLink,
  CellRecord,
  DeviceCategory,
  DeviceEnrichment,
  DeviceRecord,
  EnrichmentQueueStatus,
  EnrichmentTag,
  EvidenceSource,
  Fix,
  Mobility,
  MotionTrack,
  NetworkRecord,
  OpenRow,
  PlaceInfo,
  RangeSnapshot,
  Room,
  ScanAp,
  ScanCell,
  ScanDevice,
  ScenePing,
  SecurityLabel,
  VulnerabilityArtifact,
} from '../shared/types'

export interface MapState {
  phone: RangeSnapshot['phone']
  postalCodes?: string[]
  radiusM: number
  dwellSeconds: number
  scanPeriodSeconds: number
  circle: NetworkRecord[]
  networks: NetworkRecord[]
  accessPoints: AccessPoint[]
  devices: DeviceRecord[]
  advertisers: AdvertiserGroup[]
  cells: CellRecord[]
  rooms: Room[]
  movers: MotionTrack[]
  anchor?: PlacedAnchor | null
  fixes?: Record<string, RadioFix>
  distances?: Record<string, number>
}

export const SECURITY_COLORS: Record<SecurityLabel, string> = {
  open: '#e85d4c',
  owe: '#e6a23c',
  wep: '#c47b2b',
  wpa: '#d4a017',
  wpa2: '#3d8bfd',
  wpa3: '#3cbf8f',
  enterprise: '#8b6cf0',
}
