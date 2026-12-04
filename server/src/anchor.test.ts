import assert from 'node:assert/strict'
import {
  anchorDraft,
  calibrateExponent,
  calibratedRangeM,
  eligibleBluetooth,
  eligibleWifi,
  joinedChoice,
  joinedNetworkDecision,
  latestHeardNetworks,
  latestScanFix,
  rotatingBluetoothAddresses,
  scanOffer,
  solveAnchor,
  solveRanges,
  type AnchorScan,
} from '../../shared/anchor.js'
import { latLonFromEastNorth } from '../../shared/height.js'
import { haversineMeters } from '../../shared/geo.js'
import { PATH_EXPONENT } from '../../shared/pathloss.js'

const pin = { lat: 47.62, lon: -122.35, bssid: 'aa:bb:cc:dd:ee:01' }

function at(east: number, north: number) {
  return latLonFromEastNorth(pin.lat, pin.lon, east, north)
}

function rssiFor(distance: number, exponent = PATH_EXPONENT): number {
  return -59 - 10 * exponent * Math.log10(distance)
}

function scan(east: number, north: number, wifi: { bssid: string; rssi: number }[], bluetooth: AnchorScan['bluetooth'] = [], observedAt = '2026-11-30T18:00:00.000Z'): AnchorScan {
  const place = at(east, north)
  return { observedAt, lat: place.lat, lon: place.lon, wifi, bluetooth }
}

assert.equal(calibrateExponent(pin, []), PATH_EXPONENT)
const matched = calibrateExponent(pin, [{ ...at(0, 10), rssi: rssiFor(10) }])
assert.ok(Math.abs(matched - PATH_EXPONENT) < 0.02)
const steeper = calibrateExponent(pin, [{ ...at(0, 10), rssi: -89 }])
assert.ok(Math.abs(steeper - 3) < 0.05)
assert.equal(calibrateExponent(pin, [{ ...at(0, 1), rssi: -70 }]), PATH_EXPONENT)
assert.equal(calibrateExponent(pin, [{ ...at(0, 10), rssi: -30 }]), PATH_EXPONENT)

const ten = calibratedRangeM(-89, 3)
assert.ok(ten != null && Math.abs(ten - 10) < 0.2)

assert.equal(eligibleWifi('AA:BB:CC:DD:EE:01', pin.bssid), false)
assert.equal(eligibleWifi('aa:bb:cc:dd:ee:02', pin.bssid), true)
assert.equal(eligibleWifi('not-a-mac', pin.bssid), false)
assert.equal(eligibleBluetooth('Speaker', '11:22:33:44:55:66', new Set()), true)
assert.equal(eligibleBluetooth('  ', '11:22:33:44:55:66', new Set()), false)
assert.equal(eligibleBluetooth('Speaker', '11:22:33:44:55:66', new Set(['11:22:33:44:55:66'])), false)
assert.equal(eligibleBluetooth(null, '11:22:33:44:55:66', new Set()), false)

const chosen = solveRanges(pin, [
  { ...at(0, 20), rangeM: 20 },
  { ...at(20, 0), rangeM: 20 },
])
assert.ok(chosen)
assert.ok(haversineMeters(pin.lat, pin.lon, chosen.lat, chosen.lon) < 5)
const ghost = at(20, 20)
assert.ok(haversineMeters(ghost.lat, ghost.lon, chosen.lat, chosen.lon) > 15)
assert.ok(chosen.radiusM >= 5)

const fitted = solveRanges(pin, [
  { ...at(0, 20), rangeM: 20 },
  { ...at(20, 0), rangeM: 20 },
  { ...at(0, -20), rangeM: 20 },
])
assert.ok(fitted)
assert.ok(haversineMeters(pin.lat, pin.lon, fitted.lat, fitted.lon) < 3)

assert.equal(solveRanges(pin, [{ ...at(0, 20), rangeM: 20 }]), null)
assert.equal(solveRanges(pin, [
  { ...at(0, 20), rangeM: 20 },
  { ...at(4, 20), rangeM: 20 },
]), null)
assert.equal(solveRanges(pin, [{ ...at(0, 200), rangeM: 20 }]), null)

const near = at(0, 12)
const target = 'aa:bb:cc:dd:ee:10'
const single = solveAnchor(pin, [
  scan(0, 12, [
    { bssid: pin.bssid, rssi: rssiFor(12) },
    { bssid: target, rssi: rssiFor(20) },
  ]),
], new Set())
assert.ok(Math.abs(single.exponent - PATH_EXPONENT) < 0.02)
assert.equal(single.fixes[`wifi:${target}`], undefined)
assert.ok(single.distances[`wifi:${target}`] != null)
assert.ok(Math.abs(single.distances[`wifi:${target}`] - 20) < 0.5)
assert.equal(single.fixes[`wifi:${pin.bssid}`], undefined)

const paired = solveAnchor(pin, [
  scan(0, 20, [{ bssid: target, rssi: rssiFor(20) }], [], '2026-11-30T18:00:00.000Z'),
  scan(20, 0, [{ bssid: target, rssi: rssiFor(20) }], [], '2026-11-30T18:01:00.000Z'),
], new Set())
assert.ok(paired.fixes[`wifi:${target}`])
assert.ok(haversineMeters(pin.lat, pin.lon, paired.fixes[`wifi:${target}`].lat, paired.fixes[`wifi:${target}`].lon) < 5)

const far = solveAnchor(pin, [
  scan(0, 200, [{ bssid: target, rssi: rssiFor(20) }]),
], new Set())
assert.equal(far.distances[`wifi:${target}`], undefined)
assert.equal(far.fixes[`wifi:${target}`], undefined)

const speaker = 'aa:bb:cc:00:00:21'
const named = solveAnchor(pin, [
  scan(0, 20, [], [{ address: speaker, name: 'Speaker', rssi: rssiFor(20) }], '2026-11-30T18:00:00.000Z'),
  scan(20, 0, [], [{ address: speaker, name: 'Speaker', rssi: rssiFor(20) }], '2026-11-30T18:01:00.000Z'),
], new Set())
assert.ok(named.fixes[`bluetooth:${speaker}`])
const unnamed = solveAnchor(pin, [
  scan(0, 20, [], [{ address: speaker, name: null, rssi: -70 }], '2026-11-30T18:00:00.000Z'),
  scan(20, 0, [], [{ address: speaker, name: 'Speaker', rssi: -70 }], '2026-11-30T18:01:00.000Z'),
], new Set([speaker]))
assert.equal(unnamed.fixes[`bluetooth:${speaker}`], undefined)

const offer = scanOffer([
  { observedAt: '2026-11-30T17:00:00.000Z', lat: null, lon: null, networks: [{ bssid: target, ssid: 'Old', rssi: -40 }] },
  { observedAt: '2026-11-30T18:00:00.000Z', lat: pin.lat, lon: pin.lon, networks: [
    { bssid: target, ssid: 'Cafe', rssi: -70 },
    { bssid: 'AA:BB:CC:DD:EE:11', ssid: 'Lobby', rssi: -40 },
    { bssid: 'bad', ssid: 'Nope', rssi: -20 },
  ] },
])
assert.equal(offer?.networks[0].ssid, 'Lobby')
assert.equal(offer?.networks[0].bssid, 'aa:bb:cc:dd:ee:11')
assert.equal(offer?.networks.length, 2)
assert.equal(scanOffer([{ observedAt: '2026-11-30T18:00:00.000Z', lat: null, lon: null, networks: [] }]), null)
assert.equal(joinedChoice(offer?.networks ?? [], { ssid: 'Cafe', bssid: '02:00:00:00:00:00' }), target)
assert.equal(joinedChoice(offer?.networks ?? [], { ssid: '"Lobby"', bssid: '' }), 'aa:bb:cc:dd:ee:11')
assert.equal(joinedChoice(offer?.networks ?? [], { ssid: 'cafe', bssid: 'aa:bb:cc:dd:ee:99' }), target)
assert.equal(joinedChoice(offer?.networks ?? [], { ssid: '<unknown ssid>', bssid: '' }), null)
assert.equal(joinedChoice(offer?.networks ?? [], null), null)

const heard = offer?.networks ?? []
const byBssid = joinedNetworkDecision(heard, { ssid: 'Home', bssid: 'AA:BB:CC:DD:EE:11' })
assert.equal(byBssid.ask, false)
assert.equal(byBssid.selected?.bssid, 'aa:bb:cc:dd:ee:11')
assert.equal(byBssid.selected?.ssid, 'Home')
assert.equal(byBssid.selected?.rssi, -40)
const byRadio = joinedNetworkDecision(heard, { ssid: '', bssid: target })
assert.equal(byRadio.selected?.ssid, 'Cafe')
assert.equal(byRadio.ask, false)
const outside = joinedNetworkDecision(heard, { ssid: 'Home', bssid: 'aa:bb:cc:dd:ee:99' })
assert.equal(outside.selected?.bssid, 'aa:bb:cc:dd:ee:99')
assert.equal(outside.selected?.ssid, 'Home')
assert.equal(outside.ask, false)
const unique = joinedNetworkDecision(heard, { ssid: 'Cafe', bssid: '02:00:00:00:00:00' })
assert.equal(unique.selected?.bssid, target)
assert.equal(unique.ask, false)
assert.equal(unique.ambiguousName, false)
const several = joinedNetworkDecision([
  { bssid: target, ssid: 'Cafe', rssi: -70 },
  { bssid: 'aa:bb:cc:dd:ee:12', ssid: 'cafe', rssi: -50 },
  { bssid: 'aa:bb:cc:dd:ee:11', ssid: 'Lobby', rssi: -40 },
], { ssid: 'Cafe', bssid: '00:00:00:00:00:00' })
assert.equal(several.selected, null)
assert.equal(several.ask, true)
assert.equal(several.ambiguousName, true)
assert.deepEqual(several.choices.map((network) => network.bssid), ['aa:bb:cc:dd:ee:12', target])
const namedMissing = joinedNetworkDecision(heard, { ssid: 'Home', bssid: '' })
assert.equal(namedMissing.selected, null)
assert.equal(namedMissing.unheardSsid, 'Home')
assert.equal(namedMissing.ask, true)
assert.equal(namedMissing.choices.length, 2)
const askHeard = joinedNetworkDecision(heard, null)
assert.equal(askHeard.selected, null)
assert.equal(askHeard.ask, true)
assert.equal(askHeard.choices[0]?.ssid, 'Lobby')
const none = joinedNetworkDecision([], null)
assert.equal(none.selected, null)
assert.equal(none.ask, false)
assert.equal(none.choices.length, 0)
assert.equal(none.unheardSsid, null)
const unheardOnly = joinedNetworkDecision([], { ssid: '"Cafe"', bssid: '02:00:00:00:00:00' })
assert.equal(unheardOnly.unheardSsid, 'Cafe')
assert.equal(unheardOnly.ask, false)
assert.equal(latestHeardNetworks([
  { networks: [{ bssid: 'AA:BB:CC:DD:EE:11', ssid: 'Lobby', rssi: -40 }] },
])[0]?.bssid, 'aa:bb:cc:dd:ee:11')
assert.equal(latestScanFix([{ observedAt: '2026-11-30T18:00:00.000Z', lat: null, lon: null }]), null)
assert.equal(latestScanFix([{ observedAt: '2026-11-30T18:00:00.000Z', lat: 1, lon: 2 }])?.observedAt, '2026-11-30T18:00:00.000Z')

assert.deepEqual(anchorDraft({ status: 'skipped', ssid: 'Cafe' }), { status: 'skipped' })
const placed = anchorDraft({ status: 'placed', ssid: ' Cafe ', bssid: 'AA:BB:CC:DD:EE:01', lat: pin.lat, lon: pin.lon })
assert.equal(placed?.status, 'placed')
if (placed?.status === 'placed') {
  assert.equal(placed.ssid, 'Cafe')
  assert.equal(placed.bssid, pin.bssid)
}
assert.equal(anchorDraft({ status: 'placed', ssid: 'Cafe', bssid: 'nope', lat: 1, lon: 2 }), null)
assert.equal(anchorDraft({ status: 'placed', ssid: 'Cafe', bssid: pin.bssid, lat: 120, lon: 2 }), null)
const withDevice = anchorDraft({
  status: 'placed',
  ssid: 'Cafe',
  bssid: pin.bssid,
  lat: pin.lat,
  lon: pin.lon,
  deviceLat: pin.lat,
  deviceLon: pin.lon,
  deviceObservedAt: '2026-11-30T18:05:00.000Z',
})
assert.equal(withDevice?.status, 'placed')
if (withDevice?.status === 'placed') assert.equal(withDevice.deviceObservedAt, '2026-11-30T18:05:00.000Z')
assert.equal(anchorDraft({ status: 'placed', ssid: 'Cafe', bssid: pin.bssid, lat: pin.lat, lon: pin.lon, deviceLat: 120, deviceLon: 2 }), null)

const shifted = solveAnchor(
  pin,
  [scan(0, 200, [{ bssid: 'aa:bb:cc:dd:ee:02', rssi: rssiFor(12) }], [], '2026-11-30T18:05:00.000Z')],
  new Set(),
  { ...at(0, 12), observedAt: '2026-11-30T18:05:00.000Z' },
)
assert.ok(Math.abs((shifted.distances['wifi:aa:bb:cc:dd:ee:02'] ?? 0) - 12) < 2)
const dropped = solveAnchor(
  pin,
  [scan(0, 200, [{ bssid: 'aa:bb:cc:dd:ee:02', rssi: rssiFor(12) }], [], '2026-11-30T18:05:00.000Z')],
  new Set(),
)
assert.equal(dropped.distances['wifi:aa:bb:cc:dd:ee:02'], undefined)

const first = 'aa:bb:cc:00:00:31'
const second = 'aa:bb:cc:00:00:32'
const rotating = rotatingBluetoothAddresses([
  {
    observedAt: '2026-11-30T18:00:00.000Z',
    ...at(0, 0),
    wifi: [],
    bluetooth: [{ address: first, name: 'Phone', rssi: -60 }],
  },
  {
    observedAt: '2026-11-30T18:00:01.000Z',
    ...at(0, 0),
    wifi: [],
    bluetooth: [{ address: first, name: 'Phone', rssi: -60 }],
  },
  {
    observedAt: '2026-11-30T18:00:05.000Z',
    ...at(0, 0),
    wifi: [],
    bluetooth: [{ address: second, name: 'Phone', rssi: -60 }],
  },
  {
    observedAt: '2026-11-30T18:00:06.000Z',
    ...at(0, 0),
    wifi: [],
    bluetooth: [{ address: second, name: 'Phone', rssi: -60 }],
  },
])
assert.equal(rotating.has(first), true)
assert.equal(rotating.has(second), true)

console.log('anchor checks passed')
