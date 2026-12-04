import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import assert from 'node:assert/strict'
import pg from 'pg'
import { changesFor } from './changes.js'
import { Store, type ScanInput } from './store.js'
import type { PlaceRecordRun } from '../../shared/placeRecord.js'

const root = fileURLToPath(new URL('../..', import.meta.url))
for (const line of readFileSync(resolve(root, '.env'), 'utf8').split('\n')) {
  const trimmed = line.trim()
  if (!trimmed || trimmed.startsWith('#')) continue
  const split = trimmed.indexOf('=')
  if (split < 0) continue
  process.env[trimmed.slice(0, split)] ??= trimmed.slice(split + 1)
}
for (const key of ['PGSSLROOTCERT', 'REDIS_CA']) {
  const value = process.env[key]
  if (value && !value.startsWith('/')) process.env[key] = resolve(root, value)
}

const store = await Store.connect()
const pool = new pg.Pool({
  connectionString: (process.env.DATABASE_URL ?? '').replace(/([?&])sslmode=[^&]*/g, '$1').replace(/[?&]$/, ''),
  ssl: { ca: readFileSync(process.env.PGSSLROOTCERT!), rejectUnauthorized: true, servername: 'localhost' },
})
await store.migrate()
const stamp = crypto.randomUUID()
const user = await store.upsertUser(`site-segment-${stamp}@example.com`)

function scan(partial: Partial<ScanInput> & Pick<ScanInput, 'lat' | 'lon' | 'siteId'>): ScanInput {
  return {
    scanId: crypto.randomUUID(),
    observedAt: new Date().toISOString(),
    accuracy: 8,
    altitudeM: 10,
    verticalAccuracyM: 3,
    relativeM: 0,
    speedMps: 0,
    ...partial,
    networks: partial.networks ?? [{
      ssid: 'Desk',
      bssid: '02:11:22:33:44:55',
      rssi: -40,
      capabilities: '[ESS]',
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
      countryCode: null,
      maxRateMbps: null,
      stationCount: null,
      channelUtilization: null,
      admissionCapacity: null,
      vendorOuis: [],
    }],
  }
}

try {
  const west = await store.createSite(user.id, {
    name: 'West desk',
    boundary: { kind: 'radius', lat: 47.62, lon: -122.35, radiusM: 120 },
    claims: [],
  })
  const east = await store.createSite(user.id, {
    name: 'East desk',
    boundary: { kind: 'radius', lat: 40.01, lon: -105.27, radiusM: 120 },
    claims: [],
  })
  const fresh = await store.createSite(user.id, {
    name: 'New desk',
    boundary: { kind: 'radius', lat: 39.65, lon: -104.98, radiusM: 80 },
    claims: [],
  })
  assert.ok(west && east && fresh)
  const from = new Date(Date.now() - 60_000).toISOString()
  const to = new Date(Date.now() + 60_000).toISOString()
  await store.ingest(user.id, scan({ lat: 47.62, lon: -122.35, siteId: west.id, networks: [{
    ssid: 'West Only', bssid: '02:11:22:33:44:01', rssi: -50, capabilities: '[ESS]', frequencyMhz: 2412, channel: 1, band: '2.4', channelWidthMhz: 20, centerFreq0: 0, centerFreq1: 0, wifiStandard: 'legacy', securityTypes: [], passpoint: false, responder80211mc: false, responder80211az: false, twtResponder: false, secureHeLtf: false, rangingFrameProtection: false, apMldMac: null, apMloLinkId: null, affiliatedLinks: [], operatorName: null, venueName: null, countryCode: null, maxRateMbps: null, stationCount: null, channelUtilization: null, admissionCapacity: null, vendorOuis: [],
  }] }))
  await store.ingest(user.id, scan({ lat: 40.01, lon: -105.27, siteId: east.id, networks: [{
    ssid: 'East Only', bssid: '02:11:22:33:44:01', rssi: -30, capabilities: '[ESS]', frequencyMhz: 2412, channel: 1, band: '2.4', channelWidthMhz: 20, centerFreq0: 0, centerFreq1: 0, wifiStandard: 'legacy', securityTypes: [], passpoint: false, responder80211mc: false, responder80211az: false, twtResponder: false, secureHeLtf: false, rangingFrameProtection: false, apMldMac: null, apMloLinkId: null, affiliatedLinks: [], operatorName: null, venueName: null, countryCode: null, maxRateMbps: null, stationCount: null, channelUtilization: null, admissionCapacity: null, vendorOuis: [],
  }] }))
  const outsideId = crypto.randomUUID()
  await store.ingest(user.id, scan({
    scanId: outsideId,
    lat: 39.65,
    lon: -104.98,
    siteId: west.id,
    networks: [{
      ssid: 'Outside', bssid: '02:11:22:33:44:99', rssi: -40, capabilities: '[ESS]', frequencyMhz: 2412, channel: 1, band: '2.4', channelWidthMhz: 20, centerFreq0: 0, centerFreq1: 0, wifiStandard: 'legacy', securityTypes: [], passpoint: false, responder80211mc: false, responder80211az: false, twtResponder: false, secureHeLtf: false, rangingFrameProtection: false, apMldMac: null, apMloLinkId: null, affiliatedLinks: [], operatorName: null, venueName: null, countryCode: null, maxRateMbps: null, stationCount: null, channelUtilization: null, admissionCapacity: null, vendorOuis: [],
    }],
  }))

  const westMap = await store.map(user.id, west.id)
  const eastMap = await store.map(user.id, east.id)
  const freshMap = await store.map(user.id, fresh.id)
  assert.deepEqual(westMap.networks.map((network) => network.ssid), ['West Only'])
  assert.equal(westMap.networks[0]?.bestRssi, -50)
  assert.ok(Math.abs((westMap.networks[0]?.bestLat ?? 0) - 47.62) < 0.01)
  assert.deepEqual(eastMap.networks.map((network) => network.ssid), ['East Only'])
  assert.equal(eastMap.networks[0]?.bestRssi, -30)
  assert.equal(freshMap.networks.length, 0)
  assert.equal((await store.siteOpen(user.id, west.id)).some((row) => row.ssid === 'East Only'), false)
  assert.equal((await store.range(user.id, west.id)).heard.some((network) => network.ssid === 'East Only'), false)
  const westReplay = await store.replay(user.id, from, to, west.id)
  const eastReplay = await store.replay(user.id, from, to, east.id)
  assert.equal(westReplay.some((row) => row.wifi.some((network) => network.ssid === 'East Only')), false)
  assert.equal(westReplay.some((row) => row.wifi.some((network) => network.ssid === 'Outside')), false)
  assert.equal(eastReplay.some((row) => row.wifi.some((network) => network.ssid === 'West Only')), false)
  const storedOutside = await pool.query<{ site_id: string | null }>(
    'SELECT site_id::text AS site_id FROM scans WHERE user_id = $1 AND scan_id = $2',
    [user.id, outsideId],
  )
  assert.equal(storedOutside.rows[0]?.site_id, null)

  const westChanges = await changesFor(store, user.id, west.id)
  const eastChanges = await changesFor(store, user.id, east.id)
  assert.equal(westChanges.openNetworks.some((row) => row.name === 'East Only'), false)
  assert.equal(eastChanges.openNetworks.some((row) => row.name === 'West Only'), false)
  assert.equal(westChanges.readings.length, 1)
  assert.equal(eastChanges.readings.length, 1)

  const record = (siteId: string, markdown: string): PlaceRecordRun => ({
    id: crypto.randomUUID(),
    siteId,
    builtAt: new Date().toISOString(),
    markdown,
    logMarkdown: '',
    proposals: [],
    events: [],
    prose: 'unavailable',
    factHash: markdown,
    cacheHit: false,
    model: null,
  })
  await store.savePlaceRecord(user.id, record(west.id, 'West record'))
  await store.savePlaceRecord(user.id, record(east.id, 'East record'))
  const westRecords = await store.placeRecords(user.id, west.id)
  assert.deepEqual(westRecords.map((row) => row.markdown), ['West record'])

  assert.equal((await store.anchorFor(user.id, fresh.id)).status, 'unset')
  const placed = await store.saveAnchor(user.id, west.id, {
    status: 'placed',
    ssid: 'West Only',
    bssid: '02:11:22:33:44:01',
    lat: 47.62,
    lon: -122.35,
  })
  assert.equal(placed?.status, 'placed')
  assert.equal((await store.anchorFor(user.id, east.id)).status, 'unset')
  assert.equal((await store.anchorFor(user.id, fresh.id)).status, 'unset')
  console.log('site segment checks passed')
} finally {
  await store.deleteAccount(user.id)
  await pool.end()
  await store.close()
}
