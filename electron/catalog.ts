import { readFileSync } from 'node:fs'
import { appendFile, chmod, mkdir, rename, rm, writeFile } from 'node:fs/promises'
import { dirname } from 'node:path'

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

type JournalMode = 'empty' | 'array' | 'lines'

export class CatalogStore {
  revision = 0
  private journalItems: StoredScan[] | null = null
  private journalDirty = false
  private journalRewrite = false
  private journalMode: JournalMode = 'empty'
  private journalEpoch = 0
  private catalogObject: Record<string, unknown> | null = null
  private catalogDirty = false
  private catalogEpoch = 0
  private nextCursor = 0
  private writtenCursor = 0
  private cursorOf = new Map<string, number>()
  private chain: Promise<void> = Promise.resolve()
  private kicked = false
  private diskFailed = false

  constructor(
    private readonly catalogFile: string,
    private readonly journalFile: string,
  ) {}

  clear(): void {
    this.revision += 1
    this.cursorOf.clear()
    this.nextCursor = 0
    this.writtenCursor = 0
    this.journalItems = []
    this.catalogObject = {}
    this.journalMode = 'empty'
    this.journalRewrite = true
    this.touchJournal()
    this.markCatalog()
    this.kick()
  }

  replace(catalog: string, journal: string): void {
    this.revision += 1
    this.cursorOf.clear()
    this.nextCursor = 0
    this.writtenCursor = 0
    this.catalogObject = parseObject(catalog)
    this.journalItems = parseJournal(journal)
    this.journalMode = 'array'
    this.journalRewrite = true
    this.indexJournal()
    this.touchJournal()
    this.markCatalog()
    this.kick()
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
    return JSON.stringify(this.journal())
  }

  saveCatalog(text: string): void {
    const incoming = parseObject(text)
    const existing = this.catalog()
    incoming.syncedBssids = union(existing.syncedBssids, incoming.syncedBssids)
    incoming.foldedScanIds = union(existing.foldedScanIds, incoming.foldedScanIds)
    if (!textOf(incoming.accountId)) incoming.accountId = existing.accountId
    if (!textOf(incoming.recorderAccountId)) incoming.recorderAccountId = existing.recorderAccountId
    this.catalogObject = incoming
    this.markCatalog()
    this.compact()
    this.kick()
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
    this.markCatalog()
    this.kick()
  }

  setRecorder(accountId: string): void {
    if (!accountId) return
    const json = this.catalog()
    json.recorderAccountId = accountId
    if (!textOf(json.accountId)) json.accountId = accountId
    this.markCatalog()
    this.kick()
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
    this.journalRewrite = true
    this.touchJournal()
    this.compact()
    this.kick()
  }

  addSynced(bssids: string[]): void {
    const json = this.catalog()
    json.syncedBssids = union(json.syncedBssids, bssids)
    this.markCatalog()
    this.kick()
  }

  append(scan: StoredScan): void {
    this.remember(scan)
    this.kick()
  }

  enqueue(scans: StoredScan[]): void {
    if (!scans.length) return
    for (const scan of scans) this.remember(scan)
    this.kick()
  }

  syncedBssids(): string[] {
    return asStrings(this.catalog().syncedBssids).map((bssid) => bssid.toLowerCase())
  }

  unuploaded(): StoredScan[] {
    return this.journal().filter((item) => !item.uploaded).map((item) => ({ ...item }))
  }

  async persist(): Promise<void> {
    if (!this.needsWrite() && !this.kicked) {
      await this.chain
    } else {
      this.diskFailed = false
      this.kick()
      await this.chain
      if (this.needsWrite()) {
        this.diskFailed = false
        this.kick()
        await this.chain
      }
    }
    if (this.needsWrite()) throw new Error('journal write failed')
  }

  private remember(scan: StoredScan): void {
    this.journal().push(scan)
    this.note(scan)
    if (!scan.scanId || this.journalMode === 'array') this.journalRewrite = true
    this.touchJournal()
  }

  private touchJournal(): void {
    this.journalEpoch += 1
    this.journalDirty = true
  }

  private markCatalog(): void {
    this.catalogEpoch += 1
    this.catalogDirty = true
  }

  private needsWrite(): boolean {
    if (this.catalogDirty || this.journalRewrite || this.journalDirty) return true
    if (this.journalMode === 'array' && (this.journalItems?.length ?? 0) > 0) return true
    for (const scan of this.journalItems ?? []) {
      const cursor = scan.scanId ? this.cursorOf.get(scan.scanId) ?? 0 : 0
      if (cursor > this.writtenCursor) return true
    }
    return false
  }

  private kick(): void {
    if (this.kicked) return
    this.kicked = true
    this.chain = this.chain.then(async () => {
      this.kicked = false
      try {
        await this.flushDisk()
        this.diskFailed = false
      } catch (error: unknown) {
        this.diskFailed = true
        console.error(error instanceof Error ? error.message : 'journal write failed')
      }
      if (this.needsWrite() && !this.diskFailed) this.kick()
    })
  }

  private async flushDisk(): Promise<void> {
    await this.flushCatalog()
    if (!this.journalItems) this.journal()
    if (this.journalRewrite || this.journalMode === 'array') {
      await this.writeJournalSnapshot()
      return
    }
    const items = [...(this.journalItems ?? [])]
    for (const scan of items) {
      if (this.journalRewrite || this.revisionChangedDuring(items)) {
        await this.writeJournalSnapshot()
        return
      }
      if (!scan.scanId) {
        this.journalRewrite = true
        await this.writeJournalSnapshot()
        return
      }
      const cursor = this.cursorOf.get(scan.scanId) ?? 0
      if (cursor <= this.writtenCursor) continue
      if (cursor !== this.writtenCursor + 1) {
        this.journalRewrite = true
        await this.writeJournalSnapshot()
        return
      }
      const revision = this.revision
      await appendSecure(this.journalFile, `${JSON.stringify(scan)}\n`)
      if (this.revision !== revision) return
      this.writtenCursor = cursor
      this.journalMode = 'lines'
    }
    if (!this.journalRewrite && this.writtenCursor >= this.nextCursor) this.journalDirty = false
  }

  private revisionChangedDuring(items: StoredScan[]): boolean {
    if ((this.journalItems?.length ?? 0) < items.length) return true
    return false
  }

  private async writeJournalSnapshot(): Promise<void> {
    const revision = this.revision
    const epoch = this.journalEpoch
    const cursor = this.nextCursor
    const text = journalLines(this.journalItems ?? [])
    await writeAtomic(this.journalFile, text)
    if (this.revision !== revision) return
    if (this.journalEpoch !== epoch) {
      this.journalRewrite = true
      return
    }
    this.writtenCursor = cursor
    this.journalMode = text.length === 0 ? 'empty' : 'lines'
    this.journalRewrite = false
    this.journalDirty = false
  }

  private async flushCatalog(): Promise<void> {
    if (!this.catalogDirty || !this.catalogObject) return
    const epoch = this.catalogEpoch
    const text = Object.keys(this.catalogObject).length === 0 ? '' : JSON.stringify(this.catalogObject)
    await writeAtomic(this.catalogFile, text)
    if (this.catalogEpoch === epoch) this.catalogDirty = false
  }

  private compact(): void {
    const folded = new Set(asStrings(this.catalog().foldedScanIds))
    const queued = this.journal()
    const kept = queued.filter((item) => !(item.uploaded && item.scanId && folded.has(item.scanId)))
    if (kept.length !== queued.length) {
      this.journalItems = kept
      this.journalRewrite = true
      this.touchJournal()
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
    this.markCatalog()
  }

  private journal(): StoredScan[] {
    if (!this.journalItems) {
      const text = readText(this.journalFile)
      this.journalMode = journalModeOf(text)
      this.journalItems = parseJournal(text)
      this.writtenCursor = 0
      this.nextCursor = 0
      this.indexJournal()
      this.writtenCursor = this.nextCursor
    }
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

function journalModeOf(text: string): JournalMode {
  const trimmed = text.trim()
  if (!trimmed) return 'empty'
  return trimmed.startsWith('[') ? 'array' : 'lines'
}

function parseJournal(text: string): StoredScan[] {
  const trimmed = text.trim()
  if (!trimmed) return []
  if (trimmed.startsWith('[')) {
    try {
      const value = JSON.parse(trimmed) as unknown
      if (!Array.isArray(value)) return []
      return value.flatMap((item) => isScan(item) ? [item] : [])
    } catch {
      return []
    }
  }
  const lines = text.endsWith('\n') ? text.split('\n') : text.split('\n').slice(0, -1)
  const scans: StoredScan[] = []
  for (const line of lines) {
    const item = line.trim()
    if (!item) continue
    try {
      const value = JSON.parse(item) as unknown
      if (isScan(value)) scans.push(value)
    } catch {
      // A torn line is ignored. The writer replaces the file on the next compaction.
    }
  }
  return scans
}

function isScan(value: unknown): value is StoredScan {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value)
}

function journalLines(items: StoredScan[]): string {
  if (!items.length) return ''
  return `${items.map((scan) => JSON.stringify(scan)).join('\n')}\n`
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

async function appendSecure(file: string, line: string): Promise<void> {
  await mkdir(dirname(file), { recursive: true })
  await appendFile(file, line, { encoding: 'utf8', mode: 0o600 })
  await chmod(file, 0o600)
}

async function writeAtomic(file: string, text: string): Promise<void> {
  await mkdir(dirname(file), { recursive: true })
  const temp = `${file}.${process.pid}.tmp`
  try {
    await writeFile(temp, text, { encoding: 'utf8', mode: 0o600 })
    await chmod(temp, 0o600)
    await rename(temp, file)
    await chmod(file, 0o600)
  } catch (error) {
    await rm(temp, { force: true }).catch(() => undefined)
    throw error
  }
}
