import assert from 'node:assert/strict'
import {
  EMPTY_TILE_BYTES,
  EMPTY_TILE_SHA256,
  PHOTO_CREDIT,
  allowedTileUrl,
  imageType,
  isEmptyTile,
  mapCredit,
  parentTileUrl,
  siteKey,
  sitesToForget,
  tileUrl,
  urlsToDrop,
} from '../../shared/mapTiles.js'

const siteA = '550e8400-e29b-41d4-a716-446655440000'
const siteB = '6ba7b810-9dad-11d1-80b4-00c04fd430c8'

const zoom16 = tileUrl(16, 1, 2)
assert.equal(zoom16, 'https://basemap.nationalmap.gov/arcgis/rest/services/USGSTopo/MapServer/tile/16/2/1')
assert.equal(allowedTileUrl(zoom16 ?? ''), true)

const zoom17 = tileUrl(17, 0, 0)
const zoom19 = tileUrl(19, 4, 5)
assert.match(zoom17 ?? '', /\/World_Topo_Map\/MapServer\/tile\/17\/0\/0$/)
assert.match(zoom19 ?? '', /\/World_Topo_Map\/MapServer\/tile\/19\/5\/4$/)
assert.equal(allowedTileUrl(zoom17 ?? ''), true)
assert.equal(allowedTileUrl(zoom19 ?? ''), true)

const zoom20 = tileUrl(20, 5, 7)
assert.match(zoom20 ?? '', /\/World_Imagery\/MapServer\/tile\/20\/7\/5$/)
assert.equal(parentTileUrl(20, 5, 7), tileUrl(19, 2, 3))
assert.match(parentTileUrl(20, 5, 7) ?? '', /\/World_Topo_Map\/MapServer\/tile\/19\/3\/2$/)

assert.equal(tileUrl(21, 0, 0), null)
assert.equal(tileUrl(16, -1, 0), null)
assert.equal(tileUrl(16, 1.5, 0), null)
assert.equal(tileUrl(20, 0, 2 ** 20), null)
assert.equal(parentTileUrl(19, 5, 7), null)
assert.equal(allowedTileUrl('https://basemap.nationalmap.gov/arcgis/rest/services/USGSTopo/MapServer/tile/20/0/0'), false)
assert.equal(allowedTileUrl('https://evil.example/arcgis/rest/services/USGSTopo/MapServer/tile/16/2/1'), false)
assert.equal(allowedTileUrl(`${zoom16}?x=1`), false)

assert.equal(imageType('image/jpeg; charset=binary'), 'image/jpeg')
assert.equal(imageType('image/png'), 'image/png')
assert.equal(imageType('image/webp'), 'image/webp')
assert.equal(imageType('text/html'), null)
assert.equal(imageType(null), null)

assert.equal(isEmptyTile(EMPTY_TILE_BYTES, EMPTY_TILE_SHA256), true)
assert.equal(isEmptyTile(EMPTY_TILE_BYTES - 1, EMPTY_TILE_SHA256), false)
assert.equal(isEmptyTile(EMPTY_TILE_BYTES, 'abc'), false)

assert.equal(siteKey(siteA.toUpperCase()), siteA)
assert.equal(siteKey('not-a-site'), null)
assert.equal(siteKey(null), null)

assert.equal(mapCredit(16).includes('Geological Survey'), true)
assert.equal(mapCredit(16).includes('Esri'), false)
assert.equal(mapCredit(19).includes('World') || mapCredit(19).includes('Esri'), true)
assert.equal(mapCredit(20).includes(PHOTO_CREDIT), true)

assert.deepEqual(sitesToForget([siteA, siteB], null), [])
assert.deepEqual(sitesToForget([siteA, siteB], []), [siteA, siteB])
assert.deepEqual(sitesToForget([siteA, siteB], [siteB.toUpperCase()]), [siteA])

const shared = 'https://basemap.nationalmap.gov/arcgis/rest/services/USGSTopo/MapServer/tile/16/2/1'
const onlyA = 'https://services.arcgisonline.com/ArcGIS/rest/services/World_Topo_Map/MapServer/tile/17/0/0'
assert.deepEqual(urlsToDrop([
  { url: shared, siteId: siteA },
  { url: shared, siteId: siteB },
  { url: onlyA, siteId: siteA },
], [siteA]), [onlyA])
