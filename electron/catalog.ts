import { closeSync, existsSync, openSync, readFileSync, readSync, statSync, writeSync } from 'node:fs'
import { reportAppError } from './appLog'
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

/** Newest sweep bodies kept in the main process. Older bodies stay in the journal file. */
export const RESIDENT_SWEEPS = 32
const LARGE_JOURNAL_BYTES = 1_000_000
const MAX_JOURNAL_LINE = 8_000_000
const SCAN_ID_IN_LINE = /"scanId":"([A-Za-z0-9._:-]{1,80})"/

let interruptNextDiskWrite: (() => void) | null = null

export function testInterruptNextDiskWrite(hook: () => void): void {
  interruptNextDiskWrite = hook
}

function consumeDiskInterrupt(): void {
  const hook = interruptNextDiskWrite
  interruptNextDiskWrite = null
  hook?.()
}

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
  private syncedDirty = false
  private uploadedSidecar = new Set<string>()
  private sidecarDirtyIds: string[] = []
  private sidecarLoaded = false
  private sidecarReset = false
  private spilled = new Set<string>()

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
    this.spilled.clear()
    this.journalMode = 'empty'
    this.journalRewrite = true
    this.touchJournal()
    this.markCatalog()
    this.resetSidecarMemory()
    this.kick()
  }

  replace(catalog: string, journal: string): void {
    this.revision += 1
    this.cursorOf.clear()
    this.nextCursor = 0
    this.writtenCursor = 0
    this.catalogObject = parseObject(catalog)
    this.journalItems = parseJournal(journal)
    this.spilled.clear()
    this.journalMode = 'array'
    this.journalRewrite = true
    this.indexJournal()
    this.touchJournal()
    this.markCatalog()
    this.resetSidecarMemory()
    this.kick()
  }

  head(): { epoch: number; cursor: number } {
    this.indexJournal()
    return { epoch: this.revision, cursor: this.nextCursor }
  }

  journalSince(epoch: number, cursor: number): JournalDelta {
    this.indexJournal()
    const knownEpoch = Number.isFinite(epoch) && epoch === this.revision
    const waiting = this.pendingCount()
    if (!knownEpoch) {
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
    let end = this.nextCursor
    let truncated = false
    for (const scan of this.journal()) {
      const seq = scan.scanId ? this.cursorOf.get(scan.scanId) ?? 0 : 0
      if (!Number.isFinite(cursor) || seq <= cursor) continue
      scans.push(scan)
      end = seq
      if (scans.length >= RESIDENT_SWEEPS) {
        truncated = true
        break
      }
    }
    if (!truncated) end = this.nextCursor
    return { reset: false, epoch: this.revision, cursor: end, waiting, scans: this.withBodies(scans) }
  }

  readCatalog(): string {
    if (this.catalogObject) {
      return Object.keys(this.catalogObject).length === 0 ? '' : JSON.stringify(this.catalogObject)
    }
    return readText(this.catalogFile)
  }

  readJournal(): string {
    // A long journal is already one file. Copying it through JSON.stringify builds a second
    // two-byte string in the main process and is what ran the process out of memory.
    if (!this.journalItems && journalFileIsLarge(this.journalFile)) return readText(this.journalFile)
    const items = this.journal()
    if (this.journalFileIsCurrent()) return readText(this.journalFile)
    return JSON.stringify(items)
  }

  saveCatalog(text: string): void {
    const incoming = parseObject(text)
    const existing = this.catalog()
    incoming.syncedBssids = union(existing.syncedBssids, incoming.syncedBssids)
    incoming.foldedScanIds = union(existing.foldedScanIds, incoming.foldedScanIds)
    if (!textOf(incoming.accountId)) incoming.accountId = existing.accountId
    if (!textOf(incoming.recorderAccountId)) incoming.recorderAccountId = existing.recorderAccountId
    this.catalogObject = incoming
    this.syncedDirty = false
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
    const saved = new Set(scanIds.flatMap((id) => {
      const clean = cleanSidecarId(id)
      return clean ? [clean] : []
    }))
    const queued = this.journal()
    let changed = false
    for (const item of queued) {
      const id = cleanSidecarId(item.scanId)
      if (!id || !saved.has(id) || item.uploaded) continue
      item.uploaded = true
      changed = true
      if (this.uploadedSidecar.has(id)) continue
      this.uploadedSidecar.add(id)
      this.sidecarDirtyIds.push(id)
    }
    if (!changed) return
    this.compact()
    this.kick()
  }

  addSynced(bssids: string[]): void {
    if (!bssids.length) return
    const json = this.catalog()
    const current = asStrings(json.syncedBssids)
    const next = union(current, bssids)
    if (next.length === current.length) return
    json.syncedBssids = next
    this.syncedDirty = true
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

  pendingCount(): number {
    let count = 0
    for (const item of this.journal()) if (!item.uploaded) count += 1
    return count
  }

  unuploaded(): StoredScan[] {
    return this.journal().filter((item) => !item.uploaded).map((item) => ({ ...item }))
  }

  uploadBodies(limit: number): StoredScan[] {
    const picked: StoredScan[] = []
    const cap = Number.isFinite(limit) && limit > 0 ? Math.floor(limit) : 0
    if (cap === 0) return picked
    for (const item of this.journal()) {
      if (item.uploaded) continue
      picked.push(item)
      if (picked.length >= cap) break
    }
    return this.withBodies(picked)
  }

  async persist(): Promise<void> {
    this.promoteSynced()
    await this.finishDisk()
  }

  async durableJournal(): Promise<void> {
    await this.finishDisk()
  }

  private promoteSynced(): void {
    if (!this.syncedDirty) return
    this.syncedDirty = false
    this.markCatalog()
  }

  private async finishDisk(): Promise<void> {
    let failures = 0
    for (let attempt = 0; attempt < 40; attempt += 1) {
      if (!this.needsWrite() && !this.kicked) {
        await this.chain
        if (this.diskFailed) throw new Error('The journal could not be written.')
        if (!this.needsWrite() && !this.kicked) return
      }
      this.diskFailed = false
      this.kick()
      await this.chain
      if (this.diskFailed) {
        failures += 1
        if (failures >= 2) throw new Error('The journal could not be written.')
        continue
      }
      if (!this.needsWrite() && !this.kicked) return
    }
    if (this.needsWrite()) throw new Error('The journal could not be written.')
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
    if (this.sidecarDirtyIds.length > 0 || this.sidecarReset) return true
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
      } catch {
        this.diskFailed = true
        reportAppError('The journal could not be written.')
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
    this.spillOverflow()
    await this.flushSidecar()
  }

  private revisionChangedDuring(items: StoredScan[]): boolean {
    if ((this.journalItems?.length ?? 0) < items.length) return true
    return false
  }

  private async writeJournalSnapshot(): Promise<void> {
    const revision = this.revision
    const epoch = this.journalEpoch
    const cursor = this.nextCursor
    const dirtyAtStart = new Set(this.sidecarDirtyIds)
    const items = this.journalItems ?? []
    const spilled = items.some((item) => item.scanId && this.spilled.has(item.scanId))
    const bytes = spilled ? await this.rewriteFromFile(items) : await writeMemoryJournal(this.journalFile, items)
    if (this.revision !== revision) return
    const arrived = this.sidecarDirtyIds.filter((id) => !dirtyAtStart.has(id))
    if (this.journalEpoch !== epoch) {
      this.journalRewrite = true
      this.sidecarDirtyIds = arrived
      return
    }
    this.writtenCursor = cursor
    this.journalMode = bytes === 0 ? 'empty' : 'lines'
    this.journalRewrite = false
    this.journalDirty = false
    this.sidecarDirtyIds = arrived
    this.uploadedSidecar = new Set(arrived)
    await this.writeSidecar(arrived)
    this.sidecarReset = false
    this.spillOverflow()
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
      const stay = new Set(kept.flatMap((item) => item.scanId ? [item.scanId] : []))
      for (const item of queued) {
        if (item.scanId && !stay.has(item.scanId)) this.spilled.delete(item.scanId)
      }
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
      this.applySidecar(this.journalItems)
      this.spillOverflow()
    }
    return this.journalItems
  }

  private journalFileIsCurrent(): boolean {
    return this.spilled.size > 0
      && this.journalMode === 'lines'
      && !this.journalDirty
      && !this.journalRewrite
      && this.writtenCursor >= this.nextCursor
  }

  private spillOverflow(): void {
    if (this.journalRewrite || this.journalMode === 'array') return
    const items = this.journalItems
    if (!items || items.length <= RESIDENT_SWEEPS) return
    const limit = items.length - RESIDENT_SWEEPS
    for (let index = 0; index < limit; index += 1) {
      const scan = items[index]
      if (!scan?.scanId || this.spilled.has(scan.scanId)) continue
      const seq = this.cursorOf.get(scan.scanId) ?? 0
      if (seq <= 0 || seq > this.writtenCursor) continue
      this.spilled.add(scan.scanId)
      scan.networks = []
      scan.devices = []
      scan.cells = []
    }
  }

  private withBodies(scans: StoredScan[]): StoredScan[] {
    const need = new Set<string>()
    for (const scan of scans) {
      if (scan.scanId && this.spilled.has(scan.scanId)) need.add(scan.scanId)
    }
    const loaded = need.size > 0 ? loadJournalBodies(this.journalFile, need) : null
    return scans.map((scan) => {
      const full = scan.scanId && loaded ? loaded.get(scan.scanId) : undefined
      if (!full) return { ...scan, networks: [...(scan.networks ?? [])], devices: [...(scan.devices ?? [])], cells: [...(scan.cells ?? [])] }
      return { ...full, uploaded: Boolean(scan.uploaded), accountId: scan.accountId ?? full.accountId }
    })
  }

  private async rewriteFromFile(items: StoredScan[]): Promise<number> {
    consumeDiskInterrupt()
    const keep = new Set<string>()
    const fresh: StoredScan[] = []
    for (const item of items) {
      if (!item.scanId) {
        fresh.push(item)
        continue
      }
      keep.add(item.scanId)
      const seq = this.cursorOf.get(item.scanId) ?? 0
      if (seq > this.writtenCursor && !this.spilled.has(item.scanId)) fresh.push(item)
    }
    const temp = `${this.journalFile}.${process.pid}.tmp`
    let out = -1
    let written = 0
    try {
      out = openSync(temp, 'w', 0o600)
      if (existsSync(this.journalFile)) {
        readJournalLines(this.journalFile, (line) => {
          const id = scanIdFromLine(line)
          if (!id || !keep.has(id)) return true
          written += writeSync(out, `${line}\n`)
          return true
        })
      }
      for (const scan of fresh) written += writeSync(out, `${JSON.stringify(scan)}\n`)
      closeSync(out)
      out = -1
      await chmod(temp, 0o600)
      await rename(temp, this.journalFile)
      await chmod(this.journalFile, 0o600)
      return written
    } catch (error) {
      if (out >= 0) closeSync(out)
      await rm(temp, { force: true }).catch(() => undefined)
      throw error
    }
  }

  private sidecarFile(): string {
    return `${this.journalFile}.uploaded`
  }

  private resetSidecarMemory(): void {
    this.uploadedSidecar.clear()
    this.sidecarDirtyIds = []
    this.sidecarLoaded = true
    this.sidecarReset = true
  }

  private loadSidecar(): void {
    if (this.sidecarLoaded) return
    this.sidecarLoaded = true
    const text = readText(this.sidecarFile())
    for (const line of text.split('\n')) {
      const id = cleanSidecarId(line)
      if (id) this.uploadedSidecar.add(id)
    }
  }

  private applySidecar(items: StoredScan[]): void {
    this.loadSidecar()
    if (this.uploadedSidecar.size === 0) return
    const live = new Set<string>()
    for (const item of items) {
      const id = cleanSidecarId(item.scanId)
      if (!id || !this.uploadedSidecar.has(id)) continue
      item.uploaded = true
      live.add(id)
    }
    if (live.size !== this.uploadedSidecar.size) this.uploadedSidecar = live
  }

  private async flushSidecar(): Promise<void> {
    if (this.sidecarDirtyIds.length === 0 && !this.sidecarReset) return
    if (this.sidecarDirtyIds.length === 0) {
      await writeAtomic(this.sidecarFile(), '')
      this.sidecarReset = false
      return
    }
    const ids = this.sidecarDirtyIds
    this.sidecarDirtyIds = []
    await appendSecure(this.sidecarFile(), ids.map((id) => `${id}\n`).join(''))
  }

  private async writeSidecar(ids: string[]): Promise<void> {
    await writeAtomic(this.sidecarFile(), ids.length === 0 ? '' : `${ids.join('\n')}\n`)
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

async function writeMemoryJournal(file: string, items: StoredScan[]): Promise<number> {
  const text = journalLines(items)
  await writeAtomic(file, text)
  return text.length
}

function journalFileIsLarge(file: string): boolean {
  try {
    return statSync(file).size > LARGE_JOURNAL_BYTES
  } catch {
    return false
  }
}

function scanIdFromLine(line: string): string | null {
  if (!line || line.length > MAX_JOURNAL_LINE) return null
  const match = SCAN_ID_IN_LINE.exec(line)
  return match?.[1] ?? null
}

function readJournalLines(file: string, onLine: (line: string) => boolean): void {
  let fd = -1
  try {
    fd = openSync(file, 'r')
    const buffer = Buffer.alloc(64 * 1024)
    let pending = Buffer.alloc(0)
    while (true) {
      const count = readSync(fd, buffer, 0, buffer.length, null)
      if (count <= 0) break
      pending = Buffer.concat([pending, buffer.subarray(0, count)])
      let start = 0
      for (let index = 0; index < pending.length; index += 1) {
        if (pending[index] !== 10) continue
        const line = pending.toString('utf8', start, index).trim()
        start = index + 1
        if (line && !onLine(line)) return
      }
      pending = Buffer.from(pending.subarray(start))
    }
    const tail = pending.toString('utf8').trim()
    if (tail) onLine(tail)
  } finally {
    if (fd >= 0) closeSync(fd)
  }
}

function loadJournalBodies(file: string, need: Set<string>): Map<string, StoredScan> {
  const found = new Map<string, StoredScan>()
  if (need.size === 0 || !existsSync(file)) return found
  try {
    readJournalLines(file, (line) => {
      const id = scanIdFromLine(line)
      if (!id || !need.has(id) || line.length > MAX_JOURNAL_LINE) return found.size < need.size
      try {
        const value = JSON.parse(line) as unknown
        if (isScan(value) && value.scanId === id) found.set(id, value)
      } catch {
        // A torn line stays a stub until the next rewrite.
      }
      return found.size < need.size
    })
  } catch {
    return found
  }
  return found
}

function cleanSidecarId(value: string): string | null {
  const id = value.trim()
  if (!/^[A-Za-z0-9._:-]{1,80}$/.test(id)) return null
  return id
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
  consumeDiskInterrupt()
  await mkdir(dirname(file), { recursive: true })
  await appendFile(file, line, { encoding: 'utf8', mode: 0o600 })
  await chmod(file, 0o600)
}

async function writeAtomic(file: string, text: string): Promise<void> {
  consumeDiskInterrupt()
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
