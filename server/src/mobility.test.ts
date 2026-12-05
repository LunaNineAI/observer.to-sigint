import assert from 'node:assert/strict'
import { latLonFromEastNorth } from '../../shared/height.js'
import { mergeRecord } from '../../shared/merge.js'
import {
  accessPointMobility,
  advertiserMobility,
  cellInRange,
  layerVisible,
  radioVisible,
  roomLayerVisible,
  sceneLabels,
  stampMobility,
  sweepHeard,
} from '../../shared/mobility.js'
import { mergeDevice } from '../../shared/radios.js'
import type { DeviceRecord, Fix, NetworkRecord, ScanAp, ScanDevice, ScenePing } from '../../shared/types.js'

const origin = { lat: 47.62, lon: -122.35 }
const fix: Fix = { lat: origin.lat, lon: origin.lon, accuracy: 5, altitudeM: 30, verticalAccuracyM: 3, relativeM: 0 }

function ap(partial: Partial<ScanAp> & Pick<ScanAp, 'ssid' | 'bssid' | 'rssi' | 'capabilities'>): ScanAp {
  return {
    frequencyMhz: 2412,
    channel: 1,
    band: '2.4',
    channelWidthMhz: 20,
    centerFreq0: 0,
    centerFreq1: 0,
    wifiStandard: 'legacy',
    securityTypes: [],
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

function radio(address: string, rssi: number, addressType: 'public' | 'random' = 'random', name: string | null = null): ScanDevice {
  return { address, addressType, name, rssi, txPower: -59, serviceUuids: [] }
}

function at(seconds: number): string {
  return new Date(Date.parse('2026-06-01T00:00:00.000Z') + seconds * 1000).toISOString()
}

function stillPing(second: number, devices: ScanDevice[], networks: { bssid: string; ssid: string; rssi: number }[]): ScenePing {
  return {
    observedAt: at(second),
    lat: origin.lat,
    lon: origin.lon,
    speedMps: 0,
    altitudeM: 30,
    verticalAccuracyM: 3,
    relativeM: 0,
    wifiOn: true,
    bluetoothOn: devices.length > 0,
    cellOn: false,
    networks,
    devices,
    cells: [],
  }
}

const desk = 'aa:bb:cc:dd:ee:10'
const lamp = 'b0:00:00:00:00:0a'
const walker = 'b0:00:00:00:00:0c'
const fixturePings = [
  stillPing(0, [radio(lamp, -50, 'public', 'Lamp'), radio(walker, -70, 'public', 'Walker')], [{ bssid: desk, ssid: 'Desk', rssi: -50 }]),
  stillPing(5, [radio(lamp, -50, 'public', 'Lamp'), radio(walker, -60, 'public', 'Walker')], [{ bssid: desk, ssid: 'Desk', rssi: -50 }]),
  stillPing(10, [radio(lamp, -51, 'public', 'Lamp'), radio(walker, -50, 'public', 'Walker')], [{ bssid: desk, ssid: 'Desk', rssi: -51 }]),
]
const labels = sceneLabels(fixturePings)
const deskRecord = mergeRecord(null, ap({ ssid: 'Desk', bssid: desk, rssi: -50, capabilities: '[WPA2-PSK-CCMP][ESS]' }), fix, at(10))
assert.equal(accessPointMobility([deskRecord], labels), 'static')

let lampRecord: DeviceRecord | null = null
let walkerRecord: DeviceRecord | null = null
for (const ping of fixturePings) {
  const lampPing = ping.devices.find((device) => device.address === lamp)
  const walkerPing = ping.devices.find((device) => device.address === walker)
  if (lampPing) lampRecord = mergeDevice(lampRecord, lampPing, fix, ping.observedAt)
  if (walkerPing) walkerRecord = mergeDevice(walkerRecord, walkerPing, fix, ping.observedAt)
}
assert.ok(lampRecord)
assert.ok(walkerRecord)
assert.equal(advertiserMobility([lampRecord], labels), 'static')
assert.equal(advertiserMobility([walkerRecord], labels), 'moving')

const stamped = stampMobility([deskRecord], [lampRecord, walkerRecord], fixturePings)
assert.equal(stamped.networks[0]?.mobility, 'static')
assert.equal(stamped.devices.find((device) => device.address === lamp)?.mobility, 'static')
assert.equal(stamped.devices.find((device) => device.address === walker)?.mobility, 'moving')

const far = latLonFromEastNorth(origin.lat, origin.lon, 200, 0)
const farFix: Fix = { ...fix, lat: far.lat, lon: far.lon }
const home = mergeRecord(null, ap({ ssid: 'Hotspot', bssid: 'de:ad:be:ef:00:01', rssi: -40, capabilities: '[ESS]' }), fix, at(0))
assert.equal(home.mobility, 'static')
const quiet = mergeRecord(home, ap({ ssid: 'Hotspot', bssid: 'de:ad:be:ef:00:01', rssi: -80, capabilities: '[ESS]' }), farFix, at(30))
assert.equal(quiet.mobility, 'static')
const block = latLonFromEastNorth(origin.lat, origin.lon, 120, 0)
const nearby = mergeRecord(home, ap({ ssid: 'Hotspot', bssid: 'de:ad:be:ef:00:01', rssi: -42, capabilities: '[ESS]' }), { ...fix, lat: block.lat, lon: block.lon }, at(20))
assert.equal(nearby.mobility, 'static')
const trip = latLonFromEastNorth(origin.lat, origin.lon, 300, 0)
const tripFix: Fix = { ...fix, lat: trip.lat, lon: trip.lon }
const traveled = mergeRecord(home, ap({ ssid: 'Hotspot', bssid: 'de:ad:be:ef:00:01', rssi: -42, capabilities: '[ESS]' }), tripFix, at(30))
assert.equal(traveled.mobility, 'moving')
const back = mergeRecord(traveled, ap({ ssid: 'Hotspot', bssid: 'de:ad:be:ef:00:01', rssi: -41, capabilities: '[ESS]' }), fix, at(60))
assert.equal(back.mobility, 'static')
const weakHome = mergeRecord(null, ap({ ssid: 'Distant', bssid: 'de:ad:be:ef:00:02', rssi: -75, capabilities: '[ESS]' }), fix, at(0))
const weakGone = mergeRecord(weakHome, ap({ ssid: 'Distant', bssid: 'de:ad:be:ef:00:02', rssi: -78, capabilities: '[ESS]' }), tripFix, at(40))
assert.equal(weakGone.mobility, 'static')
const unlabeled: NetworkRecord = { ...traveled, mobility: undefined }
assert.equal(accessPointMobility([unlabeled], sceneLabels([])), 'moving')
const shortHop: NetworkRecord = { ...nearby, mobility: undefined }
assert.equal(accessPointMobility([shortHop], sceneLabels([])), 'static')

const both = new Set<'static' | 'moving'>(['static', 'moving'])
const onlyStatic = new Set<'static' | 'moving'>(['static'])
assert.equal(radioVisible({ mobility: 'static', broadcasting: false, motion: both, showQuiet: false }), false)
assert.equal(radioVisible({ mobility: 'static', broadcasting: false, motion: both, showQuiet: true }), true)
assert.equal(radioVisible({ mobility: 'static', broadcasting: true, motion: both, showQuiet: true }), false)
assert.equal(radioVisible({ mobility: 'static', broadcasting: true, motion: both, showQuiet: false }), true)
assert.equal(radioVisible({ mobility: 'moving', broadcasting: true, motion: onlyStatic, showQuiet: true }), false)
assert.equal(radioVisible({ mobility: 'unknown', broadcasting: true, motion: onlyStatic, showQuiet: true }), false)
assert.equal(radioVisible({ mobility: 'unknown', broadcasting: false, motion: onlyStatic, showQuiet: true }), true)
assert.equal(radioVisible({ mobility: 'unknown', broadcasting: true, motion: new Set(), showQuiet: true }), false)

const kinds = new Set<'wifi' | 'bluetooth' | 'gps' | 'cell'>(['wifi', 'bluetooth', 'gps', 'cell'])
const motion = new Set<'static' | 'moving'>(['static', 'moving'])
const hidden = new Set<'wpa3'>(['wpa3'])
const base = { kinds, motion, showQuiet: true, hidden }
assert.equal(layerVisible({ ...base, layer: 'wifi', security: 'wpa3', mobility: 'static', broadcasting: true }), false)
assert.equal(layerVisible({ ...base, layer: 'wifi', security: 'wpa2', mobility: 'static', broadcasting: true }), false)
assert.equal(layerVisible({ ...base, layer: 'wifi', security: 'open', mobility: 'static', broadcasting: false }), true)
assert.equal(layerVisible({ ...base, layer: 'wifi', security: 'wpa3', mobility: 'static', broadcasting: false }), false)
assert.equal(layerVisible({ ...base, layer: 'bluetooth', security: 'wpa3', mobility: 'moving', broadcasting: true }), false)
assert.equal(layerVisible({ ...base, layer: 'bluetooth', mobility: 'moving', broadcasting: false }), true)
assert.equal(layerVisible({ ...base, layer: 'bluetooth', mobility: 'moving', broadcasting: true, kinds: new Set(['wifi']) }), false)
assert.equal(layerVisible({ ...base, layer: 'cell', mobility: 'static', broadcasting: false, showQuiet: false, kinds: new Set(['cell']) }), true)
assert.equal(layerVisible({ ...base, layer: 'cell', mobility: 'static', broadcasting: true, kinds: new Set(['wifi']) }), false)
assert.equal(layerVisible({ ...base, layer: 'wifi', security: 'open', mobility: 'moving', broadcasting: true, motion: new Set(['static']) }), false)
assert.equal(roomLayerVisible({ originKind: 'wifi', security: 'wpa3', kinds, hidden }), false)
assert.equal(roomLayerVisible({ originKind: 'wifi', security: 'open', kinds, hidden }), true)
assert.equal(roomLayerVisible({ originKind: 'bluetooth', security: 'wpa3', kinds, hidden }), true)
assert.equal(roomLayerVisible({ originKind: 'gps', kinds: new Set(['wifi']), hidden }), false)
const phone = { lat: origin.lat, lon: origin.lon }
const nearTower = latLonFromEastNorth(origin.lat, origin.lon, 40, 0)
const farTower = latLonFromEastNorth(origin.lat, origin.lon, 400, 0)
assert.deepEqual(cellInRange({
  siteLat: farTower.lat,
  siteLon: farTower.lon,
  bestLat: nearTower.lat,
  bestLon: nearTower.lon,
  lastLat: null,
  lastLon: null,
}, phone, 100), { lat: nearTower.lat, lon: nearTower.lon })
assert.deepEqual(cellInRange({
  siteLat: nearTower.lat,
  siteLon: nearTower.lon,
  bestLat: farTower.lat,
  bestLon: farTower.lon,
  lastLat: null,
  lastLon: null,
}, phone, 100), { lat: nearTower.lat, lon: nearTower.lon })
assert.equal(cellInRange({
  siteLat: farTower.lat,
  siteLon: farTower.lon,
  bestLat: farTower.lat,
  bestLon: farTower.lon,
  lastLat: farTower.lat,
  lastLon: farTower.lon,
}, phone, 100), null)

const openAir = sweepHeard([], ['aa:bb:cc:dd:ee:01'], [])
assert.equal(openAir.wifi, null)
assert.equal(openAir.bluetooth, null)
const mixed = sweepHeard(
  [{ networks: [{ bssid: 'AA:BB:CC:DD:EE:09' }], devices: [{ address: 'bb:00:00:00:00:01' }] }],
  ['aa:bb:cc:dd:ee:01'],
  ['bb:00:00:00:00:02'],
)
assert.equal(mixed.wifi?.has('aa:bb:cc:dd:ee:09'), true)
assert.equal(mixed.wifi?.has('aa:bb:cc:dd:ee:01'), true)
assert.equal(mixed.bluetooth?.has('bb:00:00:00:00:01'), true)
assert.equal(mixed.bluetooth?.has('bb:00:00:00:00:02'), true)
