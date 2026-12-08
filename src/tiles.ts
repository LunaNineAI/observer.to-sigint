import L from 'leaflet'
import { MAP_MAX_ZOOM, PHOTO_ZOOM, mapCredit, parentTileUrl, siteKey, tileUrl } from '../shared/mapTiles'
import { loadMapTile, migrateLegacyTiles, tagTile, type TileBody } from './tileCache'

const TILE_PX = 256

interface TileRecord {
  el?: HTMLElement
}

interface TileHost {
  _siteId: string | null
  _map?: L.Map
  _tiles?: Record<string, TileRecord>
  _onZoom?: () => void
  _sources?: MapSources
  setSite(siteId: string | null): void
}

interface MapSources {
  close(): void
  destroy(): void
  sync(zoom: number): void
}

export interface StreetTiles extends L.TileLayer {
  setSite(siteId: string | null): void
}

function paint(frame: HTMLElement, body: TileBody, quadrant: { east: boolean, south: boolean } | null, url: string): void {
  const current = frame.querySelector('img')
  const img = current ?? document.createElement('img')
  img.alt = ''
  img.draggable = false
  img.style.display = 'block'
  img.style.maxWidth = 'none'
  if (quadrant) {
    img.style.width = `${TILE_PX * 2}px`
    img.style.height = `${TILE_PX * 2}px`
    img.style.marginLeft = quadrant.east ? `-${TILE_PX}px` : '0'
    img.style.marginTop = quadrant.south ? `-${TILE_PX}px` : '0'
  } else {
    img.style.width = `${TILE_PX}px`
    img.style.height = `${TILE_PX}px`
    img.style.marginLeft = '0'
    img.style.marginTop = '0'
  }
  const previous = img.dataset.blob
  const src = URL.createObjectURL(new Blob([body.bytes], { type: body.type }))
  img.dataset.blob = src
  img.src = src
  if (!current) frame.append(img)
  if (previous?.startsWith('blob:')) URL.revokeObjectURL(previous)
  frame.dataset.tileUrl = url
}

async function fillTile(frame: HTMLElement, coords: L.Coords, siteNow: () => string | null): Promise<void> {
  const url = tileUrl(coords.z, coords.x, coords.y)
  if (!url) throw new Error('tile unavailable')
  const site = siteNow()
  const loaded = await loadMapTile(url, site)
  if (loaded && loaded !== 'empty') {
    const latest = siteNow()
    if (latest && latest !== site) await tagTile(url, latest)
    paint(frame, loaded, null, url)
    return
  }
  if (coords.z !== PHOTO_ZOOM || loaded !== 'empty') throw new Error('tile unavailable')
  const parent = parentTileUrl(coords.z, coords.x, coords.y)
  if (!parent) throw new Error('tile unavailable')
  const scaledSite = siteNow()
  const scaled = await loadMapTile(parent, scaledSite)
  if (!scaled || scaled === 'empty') throw new Error('tile unavailable')
  const latest = siteNow()
  if (latest && latest !== scaledSite) await tagTile(parent, latest)
  paint(frame, scaled, { east: coords.x % 2 === 1, south: coords.y % 2 === 1 }, parent)
}

function blobUrl(el: HTMLElement | undefined): string | null {
  const img = el instanceof HTMLImageElement ? el : el?.querySelector('img') ?? null
  const src = img?.dataset.blob
  return src?.startsWith('blob:') ? src : null
}

function mountSources(map: L.Map): MapSources {
  const attribution = map.attributionControl?.getContainer() ?? null
  const button = document.createElement('button')
  button.type = 'button'
  button.className = 'map-sources'
  button.textContent = 'Sources'
  button.setAttribute('aria-expanded', 'false')
  const popup = document.createElement('div')
  popup.className = 'map-sources-popup'
  popup.hidden = true
  popup.setAttribute('role', 'dialog')
  popup.setAttribute('aria-label', 'Map sources')
  const detail = document.createElement('p')
  popup.append(detail)
  map.getContainer().append(popup)
  if (attribution && !attribution.contains(button)) {
    attribution.append(document.createTextNode(' | '))
    attribution.append(button)
  }
  L.DomEvent.disableClickPropagation(button)
  L.DomEvent.disableClickPropagation(popup)
  L.DomEvent.disableScrollPropagation(popup)
  let open = false
  let onPointer: ((event: PointerEvent) => void) | null = null
  let onKey: ((event: KeyboardEvent) => void) | null = null
  const close = () => {
    if (!open) return
    open = false
    popup.hidden = true
    button.setAttribute('aria-expanded', 'false')
    if (onPointer) document.removeEventListener('pointerdown', onPointer, true)
    if (onKey) document.removeEventListener('keydown', onKey)
    onPointer = null
    onKey = null
  }
  const show = () => {
    if (open) return
    open = true
    popup.hidden = false
    button.setAttribute('aria-expanded', 'true')
    onPointer = (event: PointerEvent) => {
      const target = event.target
      if (!(target instanceof Node) || button.contains(target) || popup.contains(target)) return
      close()
    }
    onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      event.preventDefault()
      event.stopPropagation()
      close()
    }
    document.addEventListener('pointerdown', onPointer, true)
    document.addEventListener('keydown', onKey)
  }
  button.addEventListener('click', (event) => {
    event.preventDefault()
    event.stopPropagation()
    if (open) close()
    else show()
  })
  popup.addEventListener('click', (event) => {
    event.preventDefault()
    event.stopPropagation()
    close()
  })
  return {
    close,
    destroy() {
      close()
      button.remove()
      popup.remove()
    },
    sync(zoom: number) {
      detail.textContent = mapCredit(zoom)
      if (attribution && !attribution.contains(button)) {
        attribution.append(document.createTextNode(' | '))
        attribution.append(button)
      }
    },
  }
}

const proto = L.TileLayer.prototype as unknown as {
  initialize(url: string, options?: L.TileLayerOptions): void
  onAdd(map: L.Map): L.TileLayer
  onRemove(map: L.Map): L.TileLayer
  _removeTile(key: string): void
}

const CachingTiles = L.TileLayer.extend({
  initialize(this: TileHost, url: string, options?: L.TileLayerOptions) {
    proto.initialize.call(this, url, options)
    this._siteId = null
  },
  setSite(this: TileHost, siteId: string | null) {
    this._siteId = siteKey(siteId)
    if (!this._siteId || !this._tiles) return
    for (const entry of Object.values(this._tiles)) {
      const url = entry.el?.dataset.tileUrl
      if (url) void tagTile(url, this._siteId)
    }
  },
  onAdd(this: TileHost, map: L.Map) {
    const added = proto.onAdd.call(this, map)
    const sources = mountSources(map)
    this._sources = sources
    this._onZoom = () => sources.sync(map.getZoom())
    map.on('zoomend', this._onZoom)
    sources.sync(map.getZoom())
    return added
  },
  onRemove(this: TileHost, map: L.Map) {
    if (this._onZoom) map.off('zoomend', this._onZoom)
    this._sources?.destroy()
    this._sources = undefined
    return proto.onRemove.call(this, map)
  },
  getTileUrl(coords: L.Coords) {
    return tileUrl(coords.z, coords.x, coords.y) ?? ''
  },
  createTile(this: TileHost, coords: L.Coords, done: L.DoneCallback): HTMLElement {
    const frame = document.createElement('div')
    frame.className = 'map-tile-frame'
    frame.style.overflow = 'hidden'
    frame.style.width = `${TILE_PX}px`
    frame.style.height = `${TILE_PX}px`
    void fillTile(frame, coords, () => this._siteId).then(
      () => done(undefined as unknown as Error, frame),
      () => done(new Error('tile unavailable'), frame),
    )
    return frame
  },
  _removeTile(this: TileHost, key: string) {
    const src = blobUrl(this._tiles?.[key]?.el)
    proto._removeTile.call(this, key)
    if (src) URL.revokeObjectURL(src)
  },
}) as { new (url: string, options?: L.TileLayerOptions): StreetTiles }

export function streetTiles(): StreetTiles {
  void migrateLegacyTiles()
  return new CachingTiles('https://basemap.nationalmap.gov/arcgis/rest/services/USGSTopo/MapServer/tile/{z}/{y}/{x}', {
    maxZoom: MAP_MAX_ZOOM,
  })
}
