import assert from 'node:assert/strict'
import { emptyCatalog, foldScans } from '../../shared/catalog.js'
import { mergeSiteRecord } from '../../shared/merge.js'
import { filedSiteId, locationIsFresh, soleSiteAt } from '../../shared/siteScope.js'
import type { Fix, ScanAp } from '../../shared/types.js'

const fix: Fix = {
  lat: 39.65,
  lon: -104.98,
  accuracy: 5,
  altitudeM: null,
  verticalAccuracyM: null,
  relativeM: null,
}

function ap(rssi: number): ScanAp {
  return {
    ssid: 'Desk',
    bssid: 'aa:bb:cc:dd:ee:10',
    rssi,
    capabilities: '[WPA2-PSK-CCMP][ESS]',
    frequencyMhz: 2412,
    channel: 1,
    band: '2.4',
    channelWidthMhz: 20,
    centerFreq0: 0,
    centerFreq1: 0,
    wifiStandard: 'legacy',
    securityTypes: ['wpa2'],
    passpoint: false,
    responder80211mc: false,
    responder80211az: false,
    twtResponder: false,
    secureHeLtf: false,
    rangingFrameProtection: false,
    apMldMac: null,
    apMloLinkId: null,
    affiliatedLinks: [],
    operatorName: null,
    venueName: null,
    countryCode: null,
    maxRateMbps: null,
    stationCount: null,
    channelUtilization: null,
    admissionCapacity: null,
    vendorOuis: [],
  }
}

assert.equal(locationIsFresh({ ageMs: 1_000, accuracyM: 8 }), true)
assert.equal(locationIsFresh({ ageMs: 5_001, accuracyM: 8 }), false)
assert.equal(locationIsFresh({ ageMs: 1_000, accuracyM: 51 }), false)
assert.equal(locationIsFresh({ ageMs: null, accuracyM: 8 }), false)

const west = { id: 'west', boundary: { kind: 'radius' as const, lat: 47.62, lon: -122.35, radiusM: 100 } }
const east = { id: 'east', boundary: { kind: 'radius' as const, lat: 40, lon: -105, radiusM: 100 } }
assert.equal(filedSiteId([west, east], { lat: 47.62, lon: -122.35, siteId: west.id }), west.id)
assert.equal(filedSiteId([west, east], { lat: 40, lon: -105, siteId: west.id }), null)
assert.equal(soleSiteAt([west, east], 47.62, -122.35), west.id)
assert.equal(soleSiteAt([west, east], 0, 0), null)

const first = mergeSiteRecord(null, ap(-40), fix, '2026-01-01T00:00:00.000Z')
const soon = mergeSiteRecord(first, ap(-44), { ...fix, lat: 39.7 }, '2026-01-01T00:05:00.000Z')
assert.equal(soon.bestLat, fix.lat)
assert.equal(soon.bestRssi, -40)
const later = mergeSiteRecord(first, ap(-44), { ...fix, lat: 39.651 }, '2026-01-01T00:20:00.000Z')
assert.equal(later.bestLat, 39.651)
assert.equal(later.bestRssi, -40)

const siteA = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
const siteB = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'
function scan(id: string, siteId: string, lat: number) {
  return {
    scanId: id,
    observedAt: '2026-01-01T00:00:00.000Z',
    lat,
    lon: -122.35,
    accuracy: 5,
    altitudeM: null,
    verticalAccuracyM: null,
    relativeM: null,
    speedMps: 0,
    siteId,
    networks: [ap(-40)],
  }
}
const folded = foldScans(emptyCatalog(), [
  scan('11111111-1111-4111-8111-111111111111', siteA, 47.62),
  scan('22222222-2222-4222-8222-222222222222', siteB, 40),
])
assert.equal(folded.phone.lat, 40)
assert.notEqual(folded.phone.lat, 47.62)

console.log('site scope checks passed')
