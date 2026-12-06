import assert from 'node:assert/strict'
import { partitionSweeps, type SweepSample } from '../../shared/sweepDiff.js'

function sweep(scanId: string, observedAt: string, patch: Partial<SweepSample> = {}): SweepSample {
  return {
    scanId,
    observedAt,
    lat: 47.6,
    lon: -122.3,
    altitudeM: 10,
    speedMps: 0,
    wifiOn: true,
    bluetoothOn: true,
    cellOn: false,
    driveId: 'drive-1',
    siteId: 'site-1',
    orgId: '',
    accountId: 'account-1',
    networks: [{ bssid: 'aa:bb:cc:dd:ee:01', ssid: 'Office', rssi: -40, channel: 6, band: '2.4', capabilities: '[WPA2-PSK-CCMP]', securityTypes: ['wpa2'] }],
    devices: [{ address: '11:22:33:44:55:66', name: 'Watch', addressType: 'public', rssi: -60, serviceUuids: [] }],
    cells: [],
    ...patch,
  }
}

const first = sweep('1', '2026-12-06T07:00:00.000Z')
const repeat = sweep('2', '2026-12-06T07:00:03.000Z')
const third = sweep('3', '2026-12-06T07:00:06.000Z')
const held = partitionSweeps([first, repeat, third], null)
assert.deepEqual(held.upload.map((scan) => scan.scanId), ['1', '2'])
assert.deepEqual(held.skip.map((scan) => scan.scanId), ['3'])

const quieter = sweep('4', '2026-12-06T07:00:09.000Z', {
  networks: [{ bssid: 'aa:bb:cc:dd:ee:01', ssid: 'Office', rssi: -42, channel: 6, band: '2.4', capabilities: '[WPA2-PSK-CCMP]', securityTypes: ['wpa2'] }],
})
const stillSame = partitionSweeps([quieter], held.picture)
assert.equal(stillSame.upload.length, 0)

const louder = sweep('5', '2026-12-06T07:00:12.000Z', {
  networks: [{ bssid: 'aa:bb:cc:dd:ee:01', ssid: 'Office', rssi: -46, channel: 6, band: '2.4', capabilities: '[WPA2-PSK-CCMP]', securityTypes: ['wpa2'] }],
})
const signal = partitionSweeps([louder], held.picture)
assert.deepEqual(signal.upload.map((scan) => scan.scanId), ['5'])

const open = sweep('6', '2026-12-06T07:00:15.000Z', {
  networks: [{ bssid: 'aa:bb:cc:dd:ee:01', ssid: 'Office', rssi: -40, channel: 6, band: '2.4', capabilities: '', securityTypes: [] }],
})
assert.equal(partitionSweeps([open], held.picture).upload.length, 1)

const departed = sweep('7', '2026-12-06T07:00:18.000Z', { networks: [] })
assert.equal(partitionSweeps([departed], held.picture).upload.length, 1)

const moved = sweep('8', '2026-12-06T07:00:21.000Z', { lat: 47.6001 })
assert.equal(partitionSweeps([moved], held.picture).upload.length, 1)
const nudged = sweep('9', '2026-12-06T07:00:24.000Z', { lat: 47.60002 })
assert.equal(partitionSweeps([nudged], held.picture).upload.length, 0)

const later = sweep('10', '2026-12-06T07:16:00.000Z')
assert.equal(partitionSweeps([later], held.picture).upload.length, 1)

const otherDrive = sweep('11', '2026-12-06T07:00:30.000Z', { driveId: 'drive-2' })
assert.equal(partitionSweeps([otherDrive], held.picture).upload.length, 1)

console.log('sweep diff checks passed')
