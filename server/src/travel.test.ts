import assert from 'node:assert/strict'
import { emptyCatalog, foldScans, type JournalScan } from '../../shared/catalog.js'
import { latLonFromEastNorth } from '../../shared/height.js'
import { adoptFix, lastAdopted, type TravelSample } from '../../shared/travel.js'
import type { ScanAp } from '../../shared/types.js'

const home = { lat: 47.62, lon: -122.35 }
const away = { lat: 40.71, lon: -74 }

function at(seconds: number): string {
  return new Date(Date.parse('2026-01-01T00:00:00.000Z') + seconds * 1000).toISOString()
}

function sample(seconds: number, east: number, speedMps: number | null = null): TravelSample {
  const point = latLonFromEastNorth(home.lat, home.lon, east, 0)
  return {
    observedAt: at(seconds),
    lat: point.lat,
    lon: point.lon,
    altitudeM: 30,
    verticalAccuracyM: 3,
    relativeM: 0,
    speedMps,
  }
}

function ap(partial: Partial<ScanAp> & Pick<ScanAp, 'ssid' | 'bssid' | 'rssi'>): ScanAp {
  return {
    frequencyMhz: 2412,
    channel: 1,
    band: '2.4',
    channelWidthMhz: 20,
    centerFreq0: 0,
    centerFreq1: 0,
    wifiStandard: 'legacy',
    securityTypes: [],
    capabilities: '[ESS]',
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
    countryCode: 'US',
    maxRateMbps: 54,
    stationCount: null,
    channelUtilization: null,
    admissionCapacity: null,
    vendorOuis: [],
    ...partial,
  }
}

function scan(id: string, seconds: number, lat: number, lon: number, rssi: number, bssid = 'aa:bb:cc:dd:ee:01'): JournalScan {
  return {
    scanId: id,
    observedAt: at(seconds),
    lat,
    lon,
    accuracy: 5,
    altitudeM: 30,
    verticalAccuracyM: 3,
    relativeM: 0,
    speedMps: 1,
    networks: [ap({ ssid: 'Cafe', bssid, rssi })],
  }
}

const origin = sample(0, 0, 1)
assert.equal(adoptFix(null, origin), true)
assert.equal(adoptFix(null, { ...origin, lat: 91 }), false)
assert.equal(adoptFix(origin, sample(40, 80, 2)), true)
assert.equal(adoptFix(origin, sample(5, 1250, 250)), true)
assert.equal(adoptFix(origin, sample(5, 3000, 1)), false)
assert.equal(adoptFix(origin, sample(5, 2000, 1)), false)

const loud = [{ rssi: -40, lat: home.lat, lon: home.lon, mobility: 'static' as const }]
const later = { ...sample(6 * 60 * 60, 0), lat: away.lat, lon: away.lon }
assert.equal(adoptFix(origin, later, loud), false)
assert.equal(adoptFix(origin, later, [{ ...loud[0], rssi: -90 }]), true)
assert.equal(adoptFix(origin, later, [{ ...loud[0], mobility: 'moving' }]), true)
assert.equal(adoptFix(origin, later, []), true)

const kept = lastAdopted([origin, sample(5, 2000, 1), sample(40, 20, 1)])
assert.equal(kept?.lat, sample(40, 20, 1).lat)

const homeScan = scan('11111111-1111-4111-8111-111111111111', 0, home.lat, home.lon, -50)
const parked = foldScans(emptyCatalog(), [homeScan])
assert.equal(parked.phone.lat, home.lat)
assert.equal(parked.networks[0]?.mobility, 'static')

const jumped = foldScans(parked, [
  scan('22222222-2222-4222-8222-222222222222', 5, away.lat, away.lon, -20),
])
assert.equal(jumped.phone.lat, home.lat)
assert.equal(jumped.phone.lon, home.lon)
assert.equal(jumped.speedMps, 1)
assert.equal(jumped.networks[0]?.bestLat, home.lat)
assert.equal(jumped.networks[0]?.bestLon, home.lon)
assert.equal(jumped.networks[0]?.lastLat, home.lat)
assert.equal(jumped.networks[0]?.lastLon, home.lon)
assert.equal(jumped.networks[0]?.bestRssi, -20)
assert.equal(jumped.networks[0]?.lastRssi, -20)
assert.equal(jumped.networks[0]?.seenCount, 2)
assert.equal(jumped.history.at(-1)?.lat, home.lat)
assert.equal(jumped.history.at(-1)?.lon, home.lon)

const stillHere = foldScans(parked, [
  scan('66666666-6666-4666-8666-666666666666', 6 * 60 * 60, away.lat, away.lon, -40),
])
assert.equal(stillHere.phone.lat, home.lat)
assert.equal(stillHere.phone.lon, home.lon)
assert.equal(stillHere.networks[0]?.bestLat, home.lat)
assert.equal(stillHere.networks[0]?.lastLat, home.lat)

const arrived = foldScans(parked, [
  scan('33333333-3333-4333-8333-333333333333', 6 * 60 * 60, away.lat, away.lon, -45, 'aa:bb:cc:dd:ee:09'),
])
assert.equal(arrived.phone.lat, away.lat)
assert.equal(arrived.phone.lon, away.lon)
assert.equal(arrived.networks.find((network) => network.bssid === 'aa:bb:cc:dd:ee:09')?.bestLat, away.lat)
assert.equal(arrived.networks.find((network) => network.bssid === 'aa:bb:cc:dd:ee:01')?.bestLat, home.lat)

const quiet = foldScans(parked, [
  scan('44444444-4444-4444-8444-444444444444', 6 * 60 * 60, away.lat, away.lon, -90),
])
assert.equal(quiet.phone.lat, away.lat)

const carried = foldScans({
  ...parked,
  networks: parked.networks.map((network) => ({ ...network, mobility: 'moving' as const })),
}, [
  scan('55555555-5555-4555-8555-555555555555', 6 * 60 * 60, away.lat, away.lon, -30),
])
assert.equal(carried.phone.lat, away.lat)

const poisoned = {
  ...parked,
  phone: { ...parked.phone, lat: away.lat, lon: away.lon },
  history: [
    ...parked.history,
    {
      ...parked.history[0],
      observedAt: at(5),
      lat: away.lat,
      lon: away.lon,
    },
  ],
}
const repaired = foldScans(poisoned, [])
assert.equal(repaired.phone.lat, home.lat)
assert.equal(repaired.phone.lon, home.lon)

const impossible = foldScans(parked, [
  scan('77777777-7777-4777-8777-777777777777', 8, 91, 0, -40),
])
assert.equal(impossible.phone.lat, home.lat)
assert.equal(impossible.history.at(-1)?.lat, home.lat)
const unlocated = foldScans(emptyCatalog(), [
  scan('88888888-8888-4888-8888-888888888888', 0, 91, 0, -40),
])
assert.equal(unlocated.phone.lat, null)
assert.equal(unlocated.history[0]?.lat, null)
