export const USGS_MAX_ZOOM = 16
export const TOPO_MIN_ZOOM = 17
export const TOPO_MAX_ZOOM = 19
export const PHOTO_ZOOM = 20
export const MAP_MAX_ZOOM = 20
export const UNPINNED_TILE_CAP = 2000

export const EMPTY_TILE_BYTES = 2521
export const EMPTY_TILE_SHA256 = '9eafd300d61393184a4abc1d458564cfd1cd9b6f9c4e9c74687045c0a0e5b858'

export const USGS_CREDIT = 'U.S. Geological Survey'
export const TOPO_CREDIT = 'Sources: Esri, HERE, Garmin, Intermap, increment P Corp., GEBCO, USGS, FAO, NPS, NRCAN, GeoBase, IGN, Kadaster NL, Ordnance Survey, Esri Japan, METI, Esri China (Hong Kong), (c) OpenStreetMap contributors, and the GIS User Community'
export const PHOTO_CREDIT = 'Source: Esri, Vantor, Earthstar Geographics, and the GIS User Community'

const USGS_TILES = 'https://basemap.nationalmap.gov/arcgis/rest/services/USGSTopo/MapServer/tile'
const TOPO_TILES = 'https://services.arcgisonline.com/ArcGIS/rest/services/World_Topo_Map/MapServer/tile'
const PHOTO_TILES = 'https://services.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile'

const IMAGE_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp'])
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i

export interface TileUse {
  url: string
  siteId: string
}

export function tileUrl(zoom: number, x: number, y: number): string | null {
  if (!Number.isInteger(zoom) || !Number.isInteger(x) || !Number.isInteger(y)) return null
  if (zoom < 0 || zoom > MAP_MAX_ZOOM) return null
  const span = 2 ** zoom
  if (x < 0 || y < 0 || x >= span || y >= span) return null
  const base = zoom <= USGS_MAX_ZOOM ? USGS_TILES : zoom <= TOPO_MAX_ZOOM ? TOPO_TILES : PHOTO_TILES
  return `${base}/${zoom}/${y}/${x}`
}

export function parentTileUrl(zoom: number, x: number, y: number): string | null {
  if (zoom !== PHOTO_ZOOM) return null
  if (!Number.isInteger(x) || !Number.isInteger(y)) return null
  return tileUrl(TOPO_MAX_ZOOM, Math.floor(x / 2), Math.floor(y / 2))
}

export function allowedTileUrl(value: string): boolean {
  let url: URL
  try {
    url = new URL(value)
  } catch {
    return false
  }
  if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash) return false
  const parts = url.pathname.split('/').filter(Boolean)
  const tileAt = parts.lastIndexOf('tile')
  if (tileAt < 0 || parts.length !== tileAt + 4) return false
  const zoom = Number(parts[tileAt + 1])
  const y = Number(parts[tileAt + 2])
  const x = Number(parts[tileAt + 3])
  if (String(zoom) !== parts[tileAt + 1] || String(y) !== parts[tileAt + 2] || String(x) !== parts[tileAt + 3]) return false
  return tileUrl(zoom, x, y) === `${url.origin}${url.pathname}`
}

export function imageType(contentType: string | null): string | null {
  if (!contentType) return null
  const base = contentType.split(';', 1)[0]?.trim().toLowerCase() ?? ''
  return IMAGE_TYPES.has(base) ? base : null
}

export function isEmptyTile(byteLength: number, sha256Hex: string): boolean {
  return byteLength === EMPTY_TILE_BYTES && sha256Hex === EMPTY_TILE_SHA256
}

export function siteKey(id: string | null | undefined): string | null {
  if (!id || !UUID.test(id)) return null
  return id.toLowerCase()
}

export function mapCredit(zoom: number): string {
  if (!Number.isFinite(zoom) || zoom <= USGS_MAX_ZOOM) return USGS_CREDIT
  if (zoom < PHOTO_ZOOM) return `${USGS_CREDIT}. ${TOPO_CREDIT}`
  return `${USGS_CREDIT}. ${TOPO_CREDIT}. ${PHOTO_CREDIT}`
}

/** A null live list means the site list failed to load, so nothing is dropped. */
export function sitesToForget(storedSiteIds: readonly string[], liveSiteIds: readonly string[] | null): string[] {
  if (liveSiteIds == null) return []
  const live = new Set<string>()
  for (const id of liveSiteIds) {
    const key = siteKey(id)
    if (key) live.add(key)
  }
  const forgotten: string[] = []
  const seen = new Set<string>()
  for (const id of storedSiteIds) {
    const key = siteKey(id) ?? id
    if (live.has(key) || seen.has(key)) continue
    seen.add(key)
    forgotten.push(key)
  }
  return forgotten
}

export function urlsToDrop(uses: readonly TileUse[], forgottenSiteIds: readonly string[]): string[] {
  const forgotten = new Set(forgottenSiteIds)
  const keep = new Set<string>()
  const drop = new Set<string>()
  for (const use of uses) {
    if (forgotten.has(use.siteId)) drop.add(use.url)
    else keep.add(use.url)
  }
  return [...drop].filter((url) => !keep.has(url)).sort()
}
