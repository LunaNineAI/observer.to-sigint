import assert from 'node:assert/strict'
import {
  channelObservation,
  listedDrone,
  noiseOnly,
  remoteIdFromBleServiceData,
  remoteIdFromInformationElements,
  sweepFromNative,
} from '../../shared/channel.js'

function locationMessage(lat: number, lon: number): Uint8Array {
  const bytes = new Uint8Array(25)
  bytes[0] = (0x1 << 4) | 0x2
  bytes[3] = 8
  writeI32(bytes, 5, Math.round(lat * 1e7))
  writeI32(bytes, 9, Math.round(lon * 1e7))
  writeU16(bytes, 15, (100 + 1000) * 2)
  return bytes
}

function basicMessage(id: string): Uint8Array {
  const bytes = new Uint8Array(25)
  bytes[0] = 0x2
  bytes[1] = 0x12
  for (let index = 0; index < id.length; index += 1) bytes[2 + index] = id.charCodeAt(index)
  return bytes
}

function vendorElement(payload: Uint8Array): Uint8Array {
  const bytes = new Uint8Array(2 + 4 + payload.length)
  bytes[0] = 221
  bytes[1] = 4 + payload.length
  bytes[2] = 0xfa
  bytes[3] = 0x0b
  bytes[4] = 0xbc
  bytes[5] = 0x0d
  bytes.set(payload, 6)
  return bytes
}

const single = vendorElement(Uint8Array.from([7, ...locationMessage(47.62, -122.35)]))
const decoded = remoteIdFromInformationElements(single)
assert.equal(decoded?.lat?.toFixed(5), '47.62000')
assert.equal(decoded?.lon?.toFixed(5), '-122.35000')
assert.equal(decoded?.altitudeM, 100)
assert.equal(decoded?.speedMps, 2)

const packed = new Uint8Array(3 + 50)
packed[0] = (0xf << 4) | 0x2
packed[1] = 25
packed[2] = 2
packed.set(basicMessage('DRONE123'), 3)
packed.set(locationMessage(47.62, -122.35), 28)
const both = remoteIdFromInformationElements(vendorElement(Uint8Array.from([3, ...packed])))
assert.equal(both?.aircraftId, 'DRONE123')
assert.equal(both?.lat?.toFixed(2), '47.62')

const ble = remoteIdFromBleServiceData(Uint8Array.from([1, ...locationMessage(47.62, -122.35)]))
assert.equal(ble?.lat?.toFixed(2), '47.62')

assert.equal(channelObservation({
  band: '6',
  channel: 1,
  frequencyMhz: 5955,
  widthMhz: 80,
  rssi: -40,
}), null)
assert.equal(channelObservation({
  band: '5',
  channel: 149,
  frequencyMhz: 5745,
  widthMhz: 80,
  rssi: -62,
})?.channel, 149)

assert.equal(listedDrone({
  address: '60:60:1f:00:00:01',
  name: null,
  rssi: [-70, -64, -58],
  ouis: ['60:60:1f'],
  names: [],
  macInsideSite: true,
}), true)
assert.equal(listedDrone({
  address: '60:60:1f:00:00:01',
  name: null,
  rssi: [-70, -64, -58],
  ouis: ['60:60:1f'],
  names: [],
  macInsideSite: false,
}), false)
assert.equal(noiseOnly({ noiseDbm: -70, beacon: false }), 'unknown')
assert.equal(noiseOnly({ noiseDbm: -70, beacon: true }), null)

const sweep = sweepFromNative({
  networks: [{ band: '6', channel: 5, frequencyMhz: 5975, channelWidthMhz: 80, rssi: -40, bssid: 'aa:aa:aa:aa:aa:aa' }],
  interfaceNoise: -70,
  interfaceBand: '5',
  interfaceChannel: 149,
})
assert.equal(sweep.channels.length, 0)
assert.equal(sweep.noiseUnknown, true)

function writeU16(bytes: Uint8Array, offset: number, value: number) {
  bytes[offset] = value & 0xff
  bytes[offset + 1] = (value >> 8) & 0xff
}

function writeI32(bytes: Uint8Array, offset: number, value: number) {
  const unsigned = value < 0 ? value + 0x100000000 : value
  bytes[offset] = unsigned & 0xff
  bytes[offset + 1] = (unsigned >> 8) & 0xff
  bytes[offset + 2] = (unsigned >> 16) & 0xff
  bytes[offset + 3] = (unsigned >> 24) & 0xff
}

console.log('channel checks passed')
