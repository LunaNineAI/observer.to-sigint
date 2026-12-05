import { readFileSync, renameSync, writeFileSync } from 'node:fs'

export interface StoredScan {
  scanId: string
  observedAt: string
  lat: number | null
  lon: number | null
  accuracy: number | null
  altitudeM: number | null
  verticalAccuracyM: number | null
  relativeM: number | null
  speedMps: number | null
  wifiOn: boolean
  bluetoothOn: boolean
  cellOn: boolean
  networks: { bssid?: string }[]
  devices: unknown[]
  cells: unknown[]
  driveId?: string | null
  scannerId?: string | null
  scannerLabel?: string | null
  interfaceNoise?: number | null
  interfaceBand?: string | null
  interfaceChannel?: number | null
  accountId?: string | null
  siteId?: string | null
  orgId?: string | null
  uploaded?: boolean
}

export interface JournalDelta {
  reset: boolean
  epoch: number
  cursor: number
  waiting: number
  scans: StoredScan[]
  catalog?: string
  journal?: string
}

export class CatalogStore {
  revision = 0
  private journalItems: StoredScan[] | null = null
  private journalDirty = false
  private catalogObject: Record<string, unknown> | null = null
  private catalogDirty = false
  private nextCursor = 0
  private cursorOf = new Map<string, number>()

  constructor(
    private readonly catalogFile: string,
    private readonly journalFile: string,
  ) {}

  clear(): void {
    this.revision += 1
    this.cursorOf.clear()
    this.nextCursor = 0
    this.journalItems = []
    this.catalogObject = {}
    this.journalDirty = false
    this.catalogDirty = false
    writeText(this.catalogFile, '')
    writeText(this.journalFile, '[]')
  }

  replace(catalog: string, journal: string): void {
    this.revision += 1
    this.cursorOf.clear()
    this.nextCursor = 0
    this.catalogObject = parseObject(catalog)
    this.journalItems = parseJournal(journal)
    this.journalDirty = false
    this.catalogDirty = false
    this.indexJournal()
    writeText(this.catalogFile, catalog.trim() ? JSON.stringify(this.catalogObject) : '')
    writeText(this.journalFile, JSON.stringify(this.journalItems))
  }

  head(): { epoch: number; cursor: number } {
    this.indexJournal()
    return { epoch: this.revision, cursor: this.nextCursor }
  }

  journalSince(epoch: number, cursor: number): JournalDelta {
    this.indexJournal()
    const waiting = this.unuploaded().length
    if (!Number.isFinite(epoch) || epoch !== this.revision) {
      return {
        reset: true,
        epoch: this.revision,
        cursor: this.nextCursor,
        waiting,
        scans: [],
        catalog: this.readCatalog(),
        journal: this.readJournal(),
      }
    }
    const scans: StoredScan[] = []
    for (const scan of this.journal()) {
      const seq = scan.scanId ? this.cursorOf.get(scan.scanId) ?? 0 : 0
      if (seq > cursor) scans.push(scan)
    }
    return { reset: false, epoch: this.revision, cursor: this.nextCursor, waiting, scans }
  }

  readCatalog(): string {
    if (this.catalogObject) {
      return Object.keys(this.catalogObject).length === 0 ? '' : JSON.stringify(this.catalogObject)
    }
    return readText(this.catalogFile)
  }

  readJournal(): string {
    if (this.journalItems) return JSON.stringify(this.journalItems)
    const text = readText(this.journalFile)
    return text.trim() ? text : '[]'
  }

  saveCatalog(text: string): void {
    const incoming = parseObject(text)
    const existing = this.catalog()
    incoming.syncedBssids = union(existing.syncedBssids, incoming.syncedBssids)
    incoming.foldedScanIds = union(existing.foldedScanIds, incoming.foldedScanIds)
    if (!textOf(incoming.accountId)) incoming.accountId = existing.accountId
    if (!textOf(incoming.recorderAccountId)) incoming.recorderAccountId = existing.recorderAccountId
    this.catalogObject = incoming
    this.catalogDirty = true
    this.compact()
    this.persist()
  }

  accountId(): string {
    return textOf(this.catalog().accountId)
  }

  recorderAccount(): string {
    return textOf(this.catalog().recorderAccountId) || this.accountId()
  }

  setAccountId(accountId: string): void {
    if (!accountId || this.accountId()) return
    this.catalog().accountId = accountId
    this.catalogDirty = true
    this.persist()
  }

  setRecorder(accountId: string): void {
    if (!accountId) return
    const json = this.catalog()
    json.recorderAccountId = accountId
    if (!textOf(json.accountId)) json.accountId = accountId
    this.catalogDirty = true
    this.persist()
  }

  markUploaded(scanIds: string[]): void {
    if (!scanIds.length) return
    const saved = new Set(scanIds)
    const queued = this.journal()
    let changed = false
    for (const item of queued) {
      if (saved.has(item.scanId) && !item.uploaded) {
        item.uploaded = true
        changed = true
      }
    }
    if (!changed) return
    this.journalDirty = true
    this.compact()
  }

  addSynced(bssids: string[]): void {
    const json = this.catalog()
    json.syncedBssids = union(json.syncedBssids, bssids)
    this.catalogDirty = true
  }

  append(scan: StoredScan): void {
    this.journal().push(scan)
    this.note(scan)
    this.journalDirty = true
    this.persist()
  }

  enqueue(scans: StoredScan[]): void {
    if (!scans.length) return
    this.journal().push(...scans)
    for (const scan of scans) this.note(scan)
    this.journalDirty = true
    this.persist()
  }

  syncedBssids(): string[] {
    return asStrings(this.catalog().syncedBssids).map((bssid) => bssid.toLowerCase())
  }

  unuploaded(): StoredScan[] {
    return this.journal().filter((item) => !item.uploaded).map((item) => ({ ...item }))
  }

  persist(): void {
    if (this.catalogDirty && this.catalogObject) {
      writeText(this.catalogFile, JSON.stringify(this.catalogObject))
      this.catalogDirty = false
    }
    if (this.journalDirty && this.journalItems) {
      writeText(this.journalFile, JSON.stringify(this.journalItems))
      this.journalDirty = false
    }
  }

  private compact(): void {
    const folded = new Set(asStrings(this.catalog().foldedScanIds))
    const queued = this.journal()
    const kept = queued.filter((item) => !(item.uploaded && item.scanId && folded.has(item.scanId)))
    if (kept.length !== queued.length) {
      this.journalItems = kept
      this.journalDirty = true
    }
    // A sweep id is only a guard against folding the same queued sweep twice.
    this.retainLiveFoldedIds()
  }

  private retainLiveFoldedIds(): void {
    const live = new Set(this.journal().map((item) => item.scanId).filter(Boolean))
    const folded = asStrings(this.catalog().foldedScanIds)
    const kept = folded.filter((id) => live.has(id))
    if (kept.length === folded.length) return
    this.catalog().foldedScanIds = kept
    this.catalogDirty = true
  }

  private journal(): StoredScan[] {
    if (!this.journalItems) this.journalItems = parseJournal(readText(this.journalFile))
    return this.journalItems
  }

  private note(scan: StoredScan): void {
    if (!scan.scanId || this.cursorOf.has(scan.scanId)) return
    this.nextCursor += 1
    this.cursorOf.set(scan.scanId, this.nextCursor)
  }

  private indexJournal(): void {
    for (const scan of this.journal()) this.note(scan)
  }

  private catalog(): Record<string, unknown> {
    if (!this.catalogObject) this.catalogObject = parseObject(readText(this.catalogFile))
    return this.catalogObject
  }
}

function parseObject(text: string): Record<string, unknown> {
  if (!text.trim()) return {}
  try {
    const value = JSON.parse(text) as unknown
    return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {}
  } catch {
    return {}
  }
}

function parseJournal(text: string): StoredScan[] {
  if (!text.trim()) return []
  try {
    const value = JSON.parse(text) as StoredScan[]
    return Array.isArray(value) ? value : []
  } catch {
    return []
  }
}

function textOf(value: unknown): string {
  return typeof value === 'string' ? value : ''
}

function asStrings(value: unknown): string[] {
  if (!Array.isArray(value)) return []
  return value.map((item) => String(item).trim()).filter(Boolean)
}

function union(left: unknown, right: unknown): string[] {
  return [...new Set([...asStrings(left), ...asStrings(right)])]
}

function readText(file: string): string {
  try {
    return readFileSync(file, 'utf8')
  } catch {
    return ''
  }
}

function writeText(file: string, text: string): void {
  const temp = `${file}.tmp`
  writeFileSync(temp, text)
  renameSync(temp, file)
}
