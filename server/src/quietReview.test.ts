import assert from 'node:assert/strict'
import { earliestSeen } from '../../shared/seen.js'
import { quietBluetoothMarks, quietWifiMarks, type AdvertiserClaim, type SiteClaim } from '../../shared/sites.js'

const owned: SiteClaim = { ssid: 'Harbor', bssid: 'aa:bb:cc:dd:ee:01', baseline: 'wpa2' }
const openTwin = quietWifiMarks({
  ssids: ['Harbor'],
  bssids: ['aa:bb:cc:dd:ee:99'],
  security: 'open',
  claims: [owned],
})
assert.deepEqual(openTwin.map((mark) => mark.tag), ['unclaimed name', 'open'])

const ownedRadio = quietWifiMarks({
  ssids: ['Harbor'],
  bssids: ['aa:bb:cc:dd:ee:01'],
  security: 'wpa',
  claims: [owned],
})
assert.deepEqual(ownedRadio.map((mark) => mark.tag), ['weaker'])

const plain = quietWifiMarks({
  ssids: ['Cafe'],
  bssids: ['10:00:00:00:00:01'],
  security: 'wpa2',
  claims: [owned],
})
assert.deepEqual(plain, [])

const claims: AdvertiserClaim[] = [{ name: 'Lobby beacon', address: 'aa:bb:10:00:00:01', random: false, serviceUuids: [] }]
assert.deepEqual(quietBluetoothMarks({
  names: ['Lobby beacon'],
  addresses: ['bb:bb:10:00:00:02'],
  claims,
}).map((mark) => mark.tag), ['copied name'])
assert.deepEqual(quietBluetoothMarks({
  names: ['Lobby beacon'],
  addresses: ['aa:bb:10:00:00:01'],
  claims,
}), [])
assert.equal(quietBluetoothMarks({
  names: ['Lobby beacon'],
  addresses: ['bb:bb:10:00:00:02'],
  claims,
})[0]?.detail.includes('not proof of the device'), true)

assert.equal(earliestSeen(['2026-01-03T00:00:00.000Z', '2026-01-01T00:00:00.000Z', null]), '2026-01-01T00:00:00.000Z')
assert.equal(earliestSeen(['nope']), null)
