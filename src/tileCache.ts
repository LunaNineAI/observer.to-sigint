import {
  EMPTY_TILE_BYTES,
  UNPINNED_TILE_CAP,
  allowedTileUrl,
  imageType,
  isEmptyTile,
  siteKey,
  sitesToForget,
  urlsToDrop,
} from '../shared/mapTiles'

const DB_NAME = 'observer-map-tiles'
const DB_VERSION = 1
const LEGACY_CACHE = 'wifi-mapping-tiles'
const MIGRATED = 'observer.mapTiles.migrated'
const MAX_TILE_BYTES = 2_000_000

export interface TileBody {
  bytes: ArrayBuffer
  type: string
}

type LoadResult = TileBody | 'empty' | null

interface UseRow {
  id: string
  siteId: string
  url: string
}

interface Stores {
  tiles: IDBObjectStore
  uses: IDBObjectStore
  unpinned: IDBObjectStore
}

const inflight = new Map<string, Promise<LoadResult>>()
let opening: Promise<IDBDatabase> | null = null
let migrating: Promise<void> | null = null

function database(): Promise<IDBDatabase> {
  if (!opening) {
    opening = new Promise((resolve, reject) => {
      if (typeof indexedDB === 'undefined') {
        reject(new Error('tile store unavailable'))
        return
      }
      const request = indexedDB.open(DB_NAME, DB_VERSION)
      request.onupgradeneeded = () => {
        const db = request.result
        if (!db.objectStoreNames.contains('tiles')) db.createObjectStore('tiles', { keyPath: 'url' })
        if (!db.objectStoreNames.contains('uses')) {
          const uses = db.createObjectStore('uses', { keyPath: 'id' })
          uses.createIndex('siteId', 'siteId', { unique: false })
          uses.createIndex('url', 'url', { unique: false })
        }
        if (!db.objectStoreNames.contains('unpinned')) {
          const unpinned = db.createObjectStore('unpinned', { keyPath: 'url' })
          unpinned.createIndex('savedAt', 'savedAt', { unique: false })
        }
      }
      request.onsuccess = () => resolve(request.result)
      request.onerror = () => reject(request.error ?? new Error('tile store unavailable'))
    })
    opening.catch(() => {
      opening = null
    })
  }
  return opening
}

function change(work: (stores: Stores) => void): Promise<void> {
  return database().then((db) => new Promise((resolve, reject) => {
    const tx = db.transaction(['tiles', 'uses', 'unpinned'], 'readwrite')
    let settled = false
    const fail = (error: unknown) => {
      if (settled) return
      settled = true
      reject(error instanceof Error ? error : new Error('tile store failed'))
    }
    tx.oncomplete = () => {
      if (settled) return
      settled = true
      resolve()
    }
    tx.onerror = () => fail(tx.error ?? new Error('tile store failed'))
    tx.onabort = () => fail(tx.error ?? new Error('tile store aborted'))
    try {
      work({
        tiles: tx.objectStore('tiles'),
        uses: tx.objectStore('uses'),
        unpinned: tx.objectStore('unpinned'),
      })
    } catch (error) {
      try {
        tx.abort()
      } catch {
        // The transaction already finished.
      }
      fail(error)
    }
  }))
}

function tileBody(value: unknown): TileBody | null {
  if (!value || typeof value !== 'object') return null
  const row = value as { bytes?: unknown, type?: unknown }
  if (!(row.bytes instanceof ArrayBuffer)) return null
  const type = typeof row.type === 'string' ? imageType(row.type) : null
  if (!type) return null
  return { bytes: row.bytes, type }
}

function storedTile(value: unknown): TileBody | 'empty' | null {
  if (!value || typeof value !== 'object') return null
  const row = value as { empty?: unknown }
  if (row.empty === true) return 'empty'
  return tileBody(value)
}

async function sha256Hex(bytes: ArrayBuffer): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', bytes.slice(0))
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, '0')).join('')
}

async function emptyBody(bytes: ArrayBuffer): Promise<boolean> {
  if (bytes.byteLength !== EMPTY_TILE_BYTES) return false
  return isEmptyTile(bytes.byteLength, await sha256Hex(bytes))
}

function trimUnpinned(stores: Stores): void {
  const total = stores.unpinned.count()
  total.onerror = () => undefined
  total.onsuccess = () => {
    let left = total.result - UNPINNED_TILE_CAP
    if (left <= 0) return
    const cursorReq = stores.unpinned.index('savedAt').openCursor()
    cursorReq.onerror = () => undefined
    cursorReq.onsuccess = () => {
      const cursor = cursorReq.result
      if (!cursor || left <= 0) return
      const value = cursor.value as { url?: unknown }
      const old = typeof value.url === 'string' ? value.url : ''
      left -= 1
      if (old) stores.tiles.delete(old)
      const removed = cursor.delete()
      removed.onerror = () => undefined
      removed.onsuccess = () => cursor.continue()
    }
  }
}

async function storeTile(url: string, bytes: ArrayBuffer, type: string, siteId: string | null): Promise<boolean> {
  if (!allowedTileUrl(url) || !imageType(type) || bytes.byteLength === 0 || bytes.byteLength > MAX_TILE_BYTES) return false
  const site = siteKey(siteId)
  try {
    await change((stores) => {
      const got = stores.tiles.get(url)
      got.onerror = () => undefined
      got.onsuccess = () => {
        const existing = got.result as { savedAt?: number } | undefined
        const savedAt = typeof existing?.savedAt === 'number' ? existing.savedAt : Date.now()
        if (!existing) stores.tiles.put({ url, bytes, type, savedAt })
        if (site) {
          stores.uses.put({ id: `${site}\n${url}`, siteId: site, url })
          stores.unpinned.delete(url)
          return
        }
        const countReq = stores.uses.index('url').count(IDBKeyRange.only(url))
        countReq.onerror = () => undefined
        countReq.onsuccess = () => {
          if (countReq.result > 0) return
          const queued = stores.unpinned.get(url)
          queued.onerror = () => undefined
          queued.onsuccess = () => {
            if (!queued.result) stores.unpinned.put({ url, savedAt })
            trimUnpinned(stores)
          }
        }
      }
    })
    return true
  } catch {
    return false
  }
}

export async function readTile(url: string): Promise<TileBody | 'empty' | null> {
  if (!allowedTileUrl(url)) return null
  try {
    const db = await database()
    const row = await new Promise<unknown>((resolve, reject) => {
      const tx = db.transaction('tiles', 'readonly')
      const request = tx.objectStore('tiles').get(url)
      request.onsuccess = () => resolve(request.result)
      request.onerror = () => reject(request.error ?? new Error('tile store failed'))
    })
    return storedTile(row)
  } catch {
    return null
  }
}

export async function tagTile(url: string, siteId: string | null): Promise<void> {
  const site = siteKey(siteId)
  if (!site || !allowedTileUrl(url)) return
  try {
    await change((stores) => {
      const got = stores.tiles.get(url)
      got.onerror = () => undefined
      got.onsuccess = () => {
        if (!storedTile(got.result)) return
        stores.uses.put({ id: `${site}\n${url}`, siteId: site, url })
        stores.unpinned.delete(url)
      }
    })
  } catch {
    // The picture stays on screen when the site tag cannot be saved.
  }
}

async function storeEmpty(url: string, siteId: string | null): Promise<void> {
  if (!allowedTileUrl(url)) return
  const site = siteKey(siteId)
  try {
    await change((stores) => {
      const got = stores.tiles.get(url)
      got.onerror = () => undefined
      got.onsuccess = () => {
        const existing = storedTile(got.result)
        if (existing && existing !== 'empty') return
        const savedAt = Date.now()
        if (!existing) stores.tiles.put({ url, empty: true, savedAt })
        if (site) {
          stores.uses.put({ id: `${site}\n${url}`, siteId: site, url })
          stores.unpinned.delete(url)
          return
        }
        const countReq = stores.uses.index('url').count(IDBKeyRange.only(url))
        countReq.onerror = () => undefined
        countReq.onsuccess = () => {
          if (countReq.result > 0) return
          const queued = stores.unpinned.get(url)
          queued.onerror = () => undefined
          queued.onsuccess = () => {
            if (!queued.result) stores.unpinned.put({ url, savedAt })
            trimUnpinned(stores)
          }
        }
      }
    })
  } catch {
    // The next view of this spot can ask again.
  }
}

async function fetchAndStore(url: string, siteId: string | null): Promise<LoadResult> {
  let response: Response
  try {
    response = await fetch(url, { credentials: 'omit', referrerPolicy: 'no-referrer' })
  } catch {
    return null
  }
  if (!response.ok || !allowedTileUrl(response.url)) return null
  const type = imageType(response.headers.get('content-type'))
  if (!type) return null
  const bytes = await response.arrayBuffer()
  if (bytes.byteLength === 0 || bytes.byteLength > MAX_TILE_BYTES) return null
  if (await emptyBody(bytes)) {
    await storeEmpty(url, siteId)
    return 'empty'
  }
  await storeTile(url, bytes, type, siteId)
  return { bytes, type }
}

export async function loadMapTile(url: string, siteId: string | null): Promise<LoadResult> {
  if (!allowedTileUrl(url)) return null
  const cached = await readTile(url)
  if (cached) {
    await tagTile(url, siteId)
    return cached
  }
  let pending = inflight.get(url)
  if (!pending) {
    pending = fetchAndStore(url, siteId).finally(() => {
      if (inflight.get(url) === pending) inflight.delete(url)
    })
    inflight.set(url, pending)
  }
  const result = await pending
  if (result) await tagTile(url, siteId)
  return result
}

async function dropSites(forgotten: readonly string[] | null, liveSiteIds: readonly string[] | null): Promise<void> {
  await change((stores) => {
    const all = stores.uses.getAll()
    all.onerror = () => undefined
    all.onsuccess = () => {
      const rows = (all.result ?? []) as UseRow[]
      const uses = rows.map((row) => ({ url: row.url, siteId: row.siteId }))
      const gone = forgotten ?? sitesToForget(uses.map((use) => use.siteId), liveSiteIds)
      if (gone.length === 0) return
      const drop = new Set(urlsToDrop(uses, gone))
      const goneSet = new Set(gone)
      for (const row of rows) {
        if (goneSet.has(row.siteId)) stores.uses.delete(row.id)
      }
      for (const url of drop) {
        stores.tiles.delete(url)
        stores.unpinned.delete(url)
      }
    }
  })
}

export async function forgetSiteTiles(siteId: string): Promise<void> {
  const key = siteKey(siteId)
  if (!key) return
  try {
    await dropSites([key], null)
  } catch {
    // The next successful site list drops a site that is already gone.
  }
}

export async function retainSiteTiles(liveSiteIds: readonly string[]): Promise<void> {
  try {
    await dropSites(null, liveSiteIds)
  } catch {
    // A failed prune keeps every saved site picture.
  }
}

async function migrate(): Promise<void> {
  if (typeof localStorage === 'undefined') return
  try {
    if (localStorage.getItem(MIGRATED) === '1') return
  } catch {
    return
  }
  if (typeof caches === 'undefined') {
    try {
      localStorage.setItem(MIGRATED, '1')
    } catch {
      // There is no old cache to copy.
    }
    return
  }
  const cache = await caches.open(LEGACY_CACHE)
  const keys = await cache.keys()
  for (const request of keys) {
    const url = request.url
    if (!allowedTileUrl(url) || await readTile(url)) continue
    const response = await cache.match(request)
    if (!response) continue
    const type = imageType(response.headers.get('content-type'))
    if (!type) continue
    const bytes = await response.arrayBuffer()
    if (bytes.byteLength === 0 || bytes.byteLength > MAX_TILE_BYTES || await emptyBody(bytes)) continue
    const saved = await storeTile(url, bytes, type, null)
    if (!saved) return
  }
  await caches.delete(LEGACY_CACHE)
  try {
    localStorage.setItem(MIGRATED, '1')
  } catch {
    // The pictures were copied. The flag is skipped when storage is blocked.
  }
}

export function migrateLegacyTiles(): Promise<void> {
  if (!migrating) migrating = migrate().catch(() => undefined)
  return migrating
}
