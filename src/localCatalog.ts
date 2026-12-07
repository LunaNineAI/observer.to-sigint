import { api } from './api'
import { countBand, track } from './analytics'
import { isDemoMode } from './demo'
import { demoScans } from './demoData'
import { onDesktopApp, Wardrive } from './native/drive'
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
import { catalogPictureKey, holdPicture } from '../shared/pictureKey'
import { packScanBatches } from '../shared/scanBatch'
import { partitionSweeps, type UploadPicture } from '../shared/sweepDiff'
import { emptyAnchorOverlay, type AnchorOverlay } from '../shared/anchor'
import { pointInSite, type SiteBoundary } from '../shared/sites'
import { mergeStationaryFixes } from '../shared/stationary'
import { cleanPostalCode, postalCellKey, samePostalCell, unionPostalCodes } from '../shared/postal'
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
  const trimmed = text.trim()
  if (!trimmed) return []
  const rows = trimmed.startsWith('[') ? parseJournalArray(trimmed) : parseJournalLines(trimmed)
  return rows.filter((scan) => scan && typeof scan.scanId === 'string').map((scan) => ({
    ...scan,
    networks: Array.isArray(scan.networks) ? scan.networks : [],
    devices: Array.isArray(scan.devices) ? scan.devices : [],
    cells: Array.isArray(scan.cells) ? scan.cells : [],
    uploaded: Boolean(scan.uploaded),
  }))
}

function parseJournalArray(text: string): JournalScan[] {
  try {
    const value = JSON.parse(text) as unknown
    return Array.isArray(value) ? value as JournalScan[] : []
  } catch {
    return []
  }
}

function parseJournalLines(text: string): JournalScan[] {
  const scans: JournalScan[] = []
  for (const line of text.split('\n')) {
    const item = line.trim()
    if (!item || item.length > 8_000_000) continue
    try {
      const value = JSON.parse(item) as unknown
      if (value && typeof value === 'object' && !Array.isArray(value)) scans.push(value as JournalScan)
    } catch {
      // A torn journal line is ignored. The writer replaces the file when it compacts.
    }
  }
  return scans
}

function roomsOf(value: unknown): Room[] {
  if (!Array.isArray(value)) return []
  return value.filter((room): room is Room => Boolean(room) && typeof room.id === 'string')
}

function normalizeBssids(bssids: string[]): string[] {
  return [...new Set(bssids.map((bssid) => bssid.trim().toLowerCase()).filter(Boolean))]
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

let uploadedPicture: UploadPicture | null = null

async function uploadPending(journal: JournalScan[], journalAccountId: string): Promise<{ journal: JournalScan[]; bssids: string[]; uploadedCount: number }> {
  const next = journal.map((scan) => ({ ...scan }))
  const uploadedIds: string[] = []
  const bssids: string[] = []
  let applied = false
  let failure: Error | null = null
  const pending = scansForToken(next.filter((scan) => !scan.uploaded), accountIdFromToken(sessionToken()), journalAccountId)
  const chosen = partitionSweeps(pending, uploadedPicture)
  const skipped = new Set(chosen.skip.map((scan) => scan.scanId))
  for (const scan of next) {
    if (skipped.has(scan.scanId)) scan.uploaded = true
  }
  const skippedIds = [...skipped].filter(Boolean)
  const batches = packScanBatches(chosen.upload, uploadBody)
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
  if (!failure) uploadedPicture = chosen.picture
  const settledIds = [...skippedIds, ...uploadedIds]
  if (settledIds.length > 0) await Wardrive.markUploaded({ scanIds: JSON.stringify(settledIds) })
  if (uploadedIds.length > 0) track('scan_uploaded', { applied, count: countBand(uploadedIds.length) })
  if (failure && uploadedIds.length === 0) throw failure
  return { journal: next, bssids, uploadedCount: uploadedIds.length }
}

let stampedPostalCell: string | null = null
let stampedPostalCode: string | null = null

function heardInPostalCell(
  lat: number,
  lon: number,
  bestLat: number | null,
  bestLon: number | null,
  lastLat: number | null,
  lastLon: number | null,
): boolean {
  const best = bestLat != null && bestLon != null && samePostalCell(lat, lon, bestLat, bestLon)
  const last = lastLat != null && lastLon != null && samePostalCell(lat, lon, lastLat, lastLon)
  return best || last
}

function hasPostalCode(codes: string[] | undefined, code: string): boolean {
  const wanted = code.toLowerCase()
  return (codes ?? []).some((item) => item.toLowerCase() === wanted)
}

function postalStampMissing(catalog: LocalCatalog, lat: number, lon: number, code: string): boolean {
  if (!hasPostalCode(catalog.postalCodes, code)) return true
  for (const network of catalog.networks) {
    if (heardInPostalCell(lat, lon, network.bestLat, network.bestLon, network.lastLat, network.lastLon) && !hasPostalCode(network.postalCodes, code)) {
      return true
    }
  }
  for (const device of catalog.devices ?? []) {
    if (heardInPostalCell(lat, lon, device.bestLat, device.bestLon, device.lastLat, device.lastLon) && !hasPostalCode(device.postalCodes, code)) {
      return true
    }
  }
  return false
}

async function stampPhonePostalCode(catalog: LocalCatalog): Promise<LocalCatalog> {
  const { lat, lon } = catalog.phone
  if (lat == null || lon == null) return catalog
  const cell = postalCellKey(lat, lon)
  if (stampedPostalCell === cell) {
    if (!stampedPostalCode || !postalStampMissing(catalog, lat, lon, stampedPostalCode)) return catalog
    return stampFixPostalCode(catalog, lat, lon, stampedPostalCode)
  }
  try {
    const body = await api.postal({ lat, lon })
    const code = cleanPostalCode(body.postalCode)
    stampedPostalCell = cell
    stampedPostalCode = code
    if (!code) return catalog
    return stampFixPostalCode(catalog, lat, lon, code)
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

const CATALOG_SAVE_MS = 30_000

interface FoldMemory {
  epoch: number
  cursor: number
  accountId: string
  siteId: string | null
  boundaryKey: string
  catalog: LocalCatalog
  view: LocalView
  pictureKey: string
  savedAt: number
  dirty: boolean
}

interface CatalogSnapshot {
  catalog: LocalCatalog
  journal: JournalScan[]
  epoch: number
  cursor: number
}

interface JournalDelta {
  reset: boolean
  epoch: number
  cursor: number
  waiting: number
  scans: JournalScan[]
  catalog?: string
  journal?: string
}

let cachedOverlay = emptyAnchorOverlay()
let savedCatalog = ''
let savedScope: string | null = null
let foldMemory: FoldMemory | null = null

function boundaryKey(boundary: SiteBoundary | null): string {
  if (!boundary) return ''
  if (boundary.kind === 'radius') return `radius:${boundary.lat}:${boundary.lon}:${boundary.radiusM}`
  return `walk:${boundary.corridorM}:${boundary.points.map((point) => `${point.lat},${point.lon}`).join(';')}`
}

function memoryFits(accountId: string, siteId: string | null, boundary: SiteBoundary | null): boolean {
  if (!foldMemory) return false
  return foldMemory.accountId === accountId
    && foldMemory.siteId === siteId
    && foldMemory.boundaryKey === boundaryKey(boundary)
}

function normalizeScan(scan: JournalScan): JournalScan {
  return {
    ...scan,
    networks: Array.isArray(scan.networks) ? scan.networks : [],
    devices: Array.isArray(scan.devices) ? scan.devices : [],
    cells: Array.isArray(scan.cells) ? scan.cells : [],
    uploaded: Boolean(scan.uploaded),
  }
}

async function readDelta(epoch: number, cursor: number): Promise<JournalDelta | null> {
  if (typeof Wardrive.journalSince !== 'function') return null
  try {
    const delta = await Wardrive.journalSince({ epoch, cursor })
    if (!delta || typeof delta.epoch !== 'number' || typeof delta.cursor !== 'number') return null
    const scans = Array.isArray(delta.scans) ? delta.scans.map((scan) => normalizeScan(scan)) : []
    return {
      reset: Boolean(delta.reset),
      epoch: delta.epoch,
      cursor: delta.cursor,
      waiting: typeof delta.waiting === 'number' && Number.isFinite(delta.waiting) ? delta.waiting : 0,
      scans,
      catalog: typeof delta.catalog === 'string' ? delta.catalog : undefined,
      journal: typeof delta.journal === 'string' ? delta.journal : undefined,
    }
  } catch {
    return null
  }
}

async function readSnapshot(): Promise<CatalogSnapshot> {
  const raw = await Wardrive.getLocalCatalog()
  return {
    catalog: parseCatalog(raw.catalog ?? ''),
    journal: parseJournal(raw.journal ?? '[]'),
    epoch: typeof raw.epoch === 'number' && Number.isFinite(raw.epoch) ? raw.epoch : 0,
    cursor: typeof raw.cursor === 'number' && Number.isFinite(raw.cursor) ? raw.cursor : 0,
  }
}

export async function flushLocalCatalog(): Promise<void> {
  await persistCatalog(true)
}

async function persistCatalog(force: boolean): Promise<void> {
  const current = foldMemory
  if (!current?.dirty) return
  if (!force && Date.now() - current.savedAt < CATALOG_SAVE_MS) return
  const text = JSON.stringify(current.catalog)
  const scope = current.siteId
  if (text === savedCatalog && scope === savedScope) {
    current.dirty = false
    current.savedAt = Date.now()
    return
  }
  await Wardrive.saveLocalCatalog({ catalog: text })
  savedCatalog = text
  savedScope = scope
  current.savedAt = Date.now()
  current.dirty = false
}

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

function siteScans(journal: JournalScan[], siteId: string | null, boundary: SiteBoundary | null): JournalScan[] {
  if (!siteId) return []
  return journal.filter((scan) => scan.siteId === siteId && insideBoundary(scan, boundary))
}

async function publishView(input: {
  catalog: LocalCatalog
  waiting: number
  syncedNow: number
  siteId: string | null
  siteCenter: { lat: number; lon: number } | null
  boundary: SiteBoundary | null
  accountId: string
  epoch: number
  cursor: number
  catalogChanged: boolean
  forceSave: boolean
}): Promise<LocalView> {
  const presented = presentCatalog(input.catalog)
  const catalog = { ...input.catalog, rooms: presented.range.rooms, scopeSiteId: input.siteId ?? undefined }
  const overlay = sessionToken() && input.siteId ? cachedOverlay : emptyAnchorOverlay()
  const view = centerView(
    presentedView(catalog, input.waiting, input.syncedNow, overlay, presented),
    input.siteCenter,
  )
  const key = catalogPictureKey(catalog, view.range.radiusM, overlay.anchor, presented.circle.map((network) => network.bssid))
  const previous = memoryFits(input.accountId, input.siteId, input.boundary) ? foldMemory : null
  const published = holdPicture(previous ? { view: previous.view, key: previous.pictureKey } : null, view, key)
  foldMemory = {
    epoch: input.epoch,
    cursor: input.cursor,
    accountId: input.accountId,
    siteId: input.siteId,
    boundaryKey: boundaryKey(input.boundary),
    catalog,
    view: published,
    pictureKey: key,
    savedAt: previous?.savedAt ?? 0,
    dirty: input.catalogChanged || Boolean(previous?.dirty),
  }
  await persistCatalog(input.forceSave)
  return published
}

export async function loadView(
  mode: RefreshMode,
  siteId: string | null,
  siteCenter: { lat: number; lon: number } | null = null,
  boundary: SiteBoundary | null = null,
): Promise<LocalView> {
  if (isDemoMode()) return presentedView(foldScans(emptyCatalog(), demoScans()), 0, 0)
  if (!sessionToken() || !siteId) cachedOverlay = emptyAnchorOverlay()
  const accountId = accountIdFromToken(sessionToken())
  let nextMode = mode
  if ((nextMode === 'sync' || nextMode === 'pull') && (await Wardrive.getStatus()).running) nextMode = 'local'
  const forceSave = nextMode !== 'local'
  let snapshot: CatalogSnapshot | null = null
  if (nextMode === 'local' && memoryFits(accountId, siteId, boundary) && foldMemory) {
    const delta = await readDelta(foldMemory.epoch, foldMemory.cursor)
    if (delta && !delta.reset) {
      if (delta.scans.length === 0) {
        const waiting = delta.waiting
        const sameQueue = waiting === foldMemory.view.waiting
        foldMemory = { ...foldMemory, epoch: delta.epoch, cursor: delta.cursor }
        if (sameQueue) return foldMemory.view
        const view = { ...foldMemory.view, waiting }
        foldMemory = { ...foldMemory, view }
        return view
      }
      const folded = foldScans(foldMemory.catalog, siteScans(delta.scans, siteId, boundary))
      let catalog = folded
      if (sessionToken()) catalog = await stampPhonePostalCode(catalog)
      return publishView({
        catalog,
        waiting: delta.waiting,
        syncedNow: 0,
        siteId,
        siteCenter,
        boundary,
        accountId,
        epoch: delta.epoch,
        cursor: delta.cursor,
        catalogChanged: catalog !== foldMemory.catalog,
        forceSave,
      })
    }
    if (delta?.reset && typeof delta.catalog === 'string' && typeof delta.journal === 'string') {
      snapshot = {
        catalog: parseCatalog(delta.catalog),
        journal: parseJournal(delta.journal),
        epoch: delta.epoch,
        cursor: delta.cursor,
      }
    }
  }
  if (!snapshot) snapshot = await readSnapshot()
  const first = snapshot
  let journal = first.journal
  const saved = siteId && first.catalog.scopeSiteId === siteId ? first.catalog : emptyCatalog()
  let catalog = foldScans({ ...saved, scopeSiteId: siteId ?? undefined }, siteScans(journal, siteId, boundary))
  let syncedNow = 0
  let epoch = first.epoch
  let cursor = first.cursor
  if (sessionToken()) {
    if (nextMode === 'sync' && !onDesktopApp()) {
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
      const latest = await readSnapshot()
      catalog = reconcileCatalog(
        { ...catalog, scopeSiteId: siteId, syncedBssids: normalizeBssids([...catalog.syncedBssids, ...latest.catalog.syncedBssids]) },
        siteScans(latest.journal, siteId, boundary),
        remote,
      )
      catalog = { ...catalog, scopeSiteId: siteId }
      if (remote) cachedOverlay = remote.overlay
      journal = latest.journal
      epoch = latest.epoch
      cursor = latest.cursor
    }
    if (!siteId) {
      catalog = emptyCatalog()
      cachedOverlay = emptyAnchorOverlay()
    }
    catalog = await stampPhonePostalCode(catalog)
  }
  return publishView({
    catalog,
    waiting: journal.filter((scan) => !scan.uploaded).length,
    syncedNow,
    siteId,
    siteCenter,
    boundary,
    accountId,
    epoch,
    cursor,
    catalogChanged: true,
    forceSave,
  })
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
