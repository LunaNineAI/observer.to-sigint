import { api } from './api'
import { countBand, track } from './analytics'
import { isDemoMode } from './demo'
import { demoScans } from './demoData'
import { onMacApp, Wardrive } from './native/drive'
import { sessionToken } from './session'
import {
  emptyCatalog,
  foldScans,
  presentCatalog,
  reconcileCatalog,
  stampFixPostalCode,
  type JournalScan,
  type LocalCatalog,
} from '../shared/catalog'
import { accountIdFromToken, scansForToken } from '../shared/driveSync'
import { packScanBatches } from '../shared/scanBatch'
import { emptyAnchorOverlay, type AnchorOverlay } from '../shared/anchor'
import { pointInSite, type SiteBoundary } from '../shared/sites'
import { mergeStationaryFixes } from '../shared/stationary'
import { unionPostalCodes } from '../shared/postal'
import type { MapState, OpenRow, RangeSnapshot } from './types'
import type { Room } from '../shared/types'

export type RefreshMode = 'local' | 'sync' | 'pull'

export interface LocalView {
  range: RangeSnapshot
  map: MapState
  openRows: OpenRow[]
  count: number
  waiting: number
  syncedNow: number
}

function numberOrNull(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null
}

export function parseCatalog(text: string): LocalCatalog {
  if (!text.trim()) return emptyCatalog()
  const value = JSON.parse(text) as Partial<LocalCatalog>
  const empty = emptyCatalog()
  return {
    networks: Array.isArray(value.networks) ? value.networks : [],
    devices: Array.isArray(value.devices) ? value.devices : [],
    cells: Array.isArray(value.cells) ? value.cells : [],
    history: Array.isArray(value.history) ? value.history : [],
    heardBssids: Array.isArray(value.heardBssids) ? value.heardBssids : [],
    phone: value.phone ?? empty.phone,
    postalCodes: unionPostalCodes([Array.isArray(value.postalCodes) ? value.postalCodes : []]),
    foldedScanIds: Array.isArray(value.foldedScanIds) ? value.foldedScanIds : [],
    syncedBssids: normalizeBssids(value.syncedBssids ?? []),
    speedMps: numberOrNull(value.speedMps),
    rooms: roomsOf(value.rooms),
    accountId: typeof value.accountId === 'string' ? value.accountId : undefined,
    recorderAccountId: typeof value.recorderAccountId === 'string' ? value.recorderAccountId : undefined,
    scopeSiteId: typeof value.scopeSiteId === 'string' ? value.scopeSiteId : undefined,
  }
}

export function parseJournal(text: string): JournalScan[] {
  if (!text.trim()) return []
  const value = JSON.parse(text) as JournalScan[]
  if (!Array.isArray(value)) return []
  return value.filter((scan) => scan && typeof scan.scanId === 'string').map((scan) => ({
    ...scan,
    networks: Array.isArray(scan.networks) ? scan.networks : [],
    devices: Array.isArray(scan.devices) ? scan.devices : [],
    cells: Array.isArray(scan.cells) ? scan.cells : [],
    uploaded: Boolean(scan.uploaded),
  }))
}

function roomsOf(value: unknown): Room[] {
  if (!Array.isArray(value)) return []
  return value.filter((room): room is Room => Boolean(room) && typeof room.id === 'string')
}

function normalizeBssids(bssids: string[]): string[] {
  return [...new Set(bssids.map((bssid) => bssid.trim().toLowerCase()).filter(Boolean))]
}

async function readState(): Promise<{ catalog: LocalCatalog; journal: JournalScan[] }> {
  const raw = await Wardrive.getLocalCatalog()
  return {
    catalog: parseCatalog(raw.catalog ?? ''),
    journal: parseJournal(raw.journal ?? '[]'),
  }
}

function uploadScan(scan: JournalScan): JournalScan {
  const { uploaded, accountId, ...body } = scan
  void uploaded
  void accountId
  return body
}

function uploadBody(batch: JournalScan[]): string {
  return JSON.stringify({ scans: batch.map(uploadScan) })
}

async function uploadPending(journal: JournalScan[], journalAccountId: string): Promise<{ journal: JournalScan[]; bssids: string[]; uploadedCount: number }> {
  const next = journal.map((scan) => ({ ...scan }))
  const uploadedIds: string[] = []
  const bssids: string[] = []
  let applied = false
  let failure: Error | null = null
  const pending = scansForToken(next.filter((scan) => !scan.uploaded), accountIdFromToken(sessionToken()), journalAccountId)
  const batches = packScanBatches(pending, uploadBody)
  for (const batch of batches) {
    try {
      const saved = await api.scanBatch(batch.map(uploadScan))
      if (saved.applied > 0) applied = true
      const ids = new Set(batch.map((scan) => scan.scanId))
      for (const scan of next) {
        if (ids.has(scan.scanId)) scan.uploaded = true
      }
      uploadedIds.push(...batch.map((scan) => scan.scanId))
      for (const scan of batch) {
        for (const network of scan.networks) {
          if (network.bssid) bssids.push(network.bssid.toLowerCase())
        }
      }
    } catch (error) {
      failure = error instanceof Error ? error : new Error('The scans could not sync')
      break
    }
  }
  if (uploadedIds.length > 0) {
    await Wardrive.markUploaded({ scanIds: JSON.stringify(uploadedIds) })
    track('scan_uploaded', { applied, count: countBand(uploadedIds.length) })
  }
  if (failure && uploadedIds.length === 0) throw failure
  return { journal: next, bssids, uploadedCount: uploadedIds.length }
}

async function stampPhonePostalCode(catalog: LocalCatalog): Promise<LocalCatalog> {
  const { lat, lon } = catalog.phone
  if (lat == null || lon == null) return catalog
  try {
    const body = await api.postal({ lat, lon })
    return stampFixPostalCode(catalog, lat, lon, body.postalCode)
  } catch {
    return catalog
  }
}

async function fetchServer(siteId: string): Promise<{
  networks: LocalCatalog['networks']
  devices: LocalCatalog['devices']
  cells: LocalCatalog['cells']
  snapshot: RangeSnapshot
  overlay: AnchorOverlay
} | null> {
  try {
    const [snapshot, map] = await Promise.all([api.range(siteId), api.map(siteId)])
    return {
      networks: map.networks,
      devices: map.devices ?? [],
      cells: map.cells ?? [],
      snapshot,
      overlay: {
        anchor: map.anchor ?? null,
        fixes: map.fixes ?? {},
        distances: map.distances ?? {},
      },
    }
  } catch {
    return null
  }
}

let cachedOverlay = emptyAnchorOverlay()
let savedCatalog = ''
let savedScope: string | null = null

function presentedView(
  catalog: LocalCatalog,
  waiting: number,
  syncedNow: number,
  overlay: AnchorOverlay = emptyAnchorOverlay(),
  presented = presentCatalog(catalog),
): LocalView {
  return {
    range: presented.range,
    map: {
      phone: presented.range.phone,
      postalCodes: presented.range.postalCodes,
      radiusM: presented.range.radiusM,
      dwellSeconds: presented.range.dwellSeconds,
      scanPeriodSeconds: presented.range.scanPeriodSeconds,
      circle: presented.circle,
      networks: presented.networks,
      accessPoints: presented.accessPoints,
      devices: catalog.devices,
      advertisers: presented.advertisers,
      cells: catalog.cells,
      rooms: presented.range.rooms,
      movers: presented.range.movers,
      anchor: overlay.anchor,
      fixes: mergeStationaryFixes(overlay.fixes, presented.range.history ?? []),
      distances: overlay.distances,
    },
    openRows: presented.openRows,
    count: presented.count,
    waiting,
    syncedNow,
  }
}

export async function loadView(
  mode: RefreshMode,
  siteId: string | null,
  siteCenter: { lat: number; lon: number } | null = null,
  boundary: SiteBoundary | null = null,
): Promise<LocalView> {
  if (isDemoMode()) return presentedView(foldScans(emptyCatalog(), demoScans()), 0, 0)
  if (!sessionToken() || !siteId) cachedOverlay = emptyAnchorOverlay()
  const first = await readState()
  let journal = first.journal
  const siteJournal = siteId ? journal.filter((scan) => scan.siteId === siteId && insideBoundary(scan, boundary)) : []
  const saved = siteId && first.catalog.scopeSiteId === siteId ? first.catalog : emptyCatalog()
  let catalog = foldScans({ ...saved, scopeSiteId: siteId ?? undefined }, siteJournal)
  let syncedNow = 0
  let nextMode = mode
  if (nextMode === 'sync' && (await Wardrive.getStatus()).running) nextMode = 'local'
  if (sessionToken()) {
    if (nextMode === 'sync' && !onMacApp()) {
      const uploaded = await uploadPending(journal, first.catalog.accountId || '')
      journal = uploaded.journal
      syncedNow = uploaded.uploadedCount
      catalog = {
        ...catalog,
        syncedBssids: normalizeBssids([...catalog.syncedBssids, ...uploaded.bssids]),
      }
    }
    if (siteId && (nextMode === 'sync' || nextMode === 'pull')) {
      const remote = await fetchServer(siteId)
      const latest = await readState()
      const latestSite = latest.journal.filter((scan) => scan.siteId === siteId && insideBoundary(scan, boundary))
      catalog = reconcileCatalog(
        { ...catalog, scopeSiteId: siteId, syncedBssids: normalizeBssids([...catalog.syncedBssids, ...latest.catalog.syncedBssids]) },
        latestSite,
        remote,
      )
      catalog = { ...catalog, scopeSiteId: siteId }
      if (remote) cachedOverlay = remote.overlay
      journal = latest.journal
    }
    if (!siteId) {
      catalog = emptyCatalog()
      cachedOverlay = emptyAnchorOverlay()
    }
    catalog = await stampPhonePostalCode(catalog)
  }
  const presented = presentCatalog(catalog)
  catalog = { ...catalog, rooms: presented.range.rooms, scopeSiteId: siteId ?? undefined }
  const catalogText = JSON.stringify(catalog)
  const scope = siteId ?? null
  if (catalogText !== savedCatalog || scope !== savedScope) {
    await Wardrive.saveLocalCatalog({ catalog: catalogText })
    savedCatalog = catalogText
    savedScope = scope
  }
  return centerView(
    presentedView(
      catalog,
      journal.filter((scan) => !scan.uploaded).length,
      syncedNow,
      sessionToken() && siteId ? cachedOverlay : emptyAnchorOverlay(),
      presented,
    ),
    siteCenter,
  )
}

function insideBoundary(scan: { lat?: number | null; lon?: number | null }, boundary: SiteBoundary | null): boolean {
  if (!boundary || scan.lat == null || scan.lon == null) return false
  return pointInSite(scan.lat, scan.lon, boundary)
}

function centerView(view: LocalView, center: { lat: number; lon: number } | null): LocalView {
  if (!center || view.range.phone.lat != null || view.range.phone.lon != null) return view
  const phone = { ...view.range.phone, lat: center.lat, lon: center.lon }
  return {
    ...view,
    range: { ...view.range, phone },
    map: { ...view.map, phone },
  }
}
