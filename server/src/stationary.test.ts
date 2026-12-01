import assert from 'node:assert/strict'
import { latLonFromEastNorth } from '../../shared/height.js'
import { mergeStationaryFixes, stationaryFixes } from '../../shared/stationary.js'
import type { ScenePing } from '../../shared/types.js'

const origin = { lat: 47.62, lon: -122.35 }
const desk = 'aa:bb:cc:dd:ee:10'
const lamp = 'aa:bb:cc:dd:ee:11'

function at(seconds: number): string {
  return new Date(Date.parse('2026-01-01T00:00:00.000Z') + seconds * 1000).toISOString()
}

function ping(
  seconds: number,
  east: number,
  networks: { bssid: string; rssi: number }[],
  speedMps: number | null = null,
): ScenePing {
  const point = latLonFromEastNorth(origin.lat, origin.lon, east, 0)
  return {
    observedAt: at(seconds),
    lat: point.lat,
    lon: point.lon,
    speedMps,
    wifiOn: true,
    bluetoothOn: false,
    cellOn: false,
    networks: networks.map((network) => ({ bssid: network.bssid, ssid: 'Desk', rssi: network.rssi })),
    devices: [],
    cells: [],
  }
}

const flicker = [
  ping(0, 0, [{ bssid: desk, rssi: -48 }, { bssid: lamp, rssi: -55 }]),
  ping(1, 2, [{ bssid: desk, rssi: -70 }]),
  ping(2, 1, [{ bssid: desk, rssi: -50 }, { bssid: lamp, rssi: -40 }]),
  ping(3, 1.5, [{ bssid: lamp, rssi: -60 }]),
  ping(4, 0.4, [{ bssid: desk, rssi: -66 }, { bssid: lamp, rssi: -42 }]),
]
const first = stationaryFixes(flicker)
const deskFix = first[`wifi:${desk}`]
const lampFix = first[`wifi:${lamp}`]
assert.ok(deskFix)
assert.ok(lampFix)

const faded = stationaryFixes([
  ...flicker,
  ping(5, 3, [{ bssid: lamp, rssi: -80 }]),
  ping(6, 2.2, [{ bssid: desk, rssi: -45 }]),
])
assert.equal(faded[`wifi:${desk}`]?.lat, deskFix.lat)
assert.equal(faded[`wifi:${desk}`]?.lon, deskFix.lon)
assert.equal(faded[`wifi:${lamp}`]?.lat, lampFix.lat)
assert.equal(faded[`wifi:${lamp}`]?.lon, lampFix.lon)

const climbing = [
  ping(0, 0, [{ bssid: desk, rssi: -40 }]),
  ping(1, 0, [{ bssid: desk, rssi: -50 }]),
  ping(2, 0, [{ bssid: desk, rssi: -60 }]),
  ping(3, 0, [{ bssid: desk, rssi: -70 }]),
]
assert.equal(stationaryFixes(climbing)[`wifi:${desk}`], undefined)

const solved = { lat: 1, lon: 2, radiusM: 9 }
const merged = mergeStationaryFixes({ [`wifi:${desk}`]: solved }, flicker)
assert.equal(merged[`wifi:${desk}`], solved)
assert.equal(merged[`wifi:${lamp}`]?.lat, lampFix.lat)
assert.equal(merged[`wifi:${lamp}`]?.lon, lampFix.lon)

const walkedOff = stationaryFixes([
  ...flicker,
  ping(7, 40, [{ bssid: desk, rssi: -48 }], 3),
])
assert.equal(walkedOff[`wifi:${desk}`], undefined)

console.log('stationary fix checks passed')
