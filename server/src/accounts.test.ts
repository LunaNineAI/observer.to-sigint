import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import assert from 'node:assert/strict'
import { Redis } from 'ioredis'
import pg from 'pg'
import { deliverCriticalAlerts, deliverDueAlerts } from './alerts.js'
import { askAccount } from './ask.js'
import { loginToken } from './auth.js'
import { emailHmac } from './crypto.js'
import { Store, type ScanInput } from './store.js'
import { asAccountProfile } from '../../shared/profile.js'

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
process.env.COMP_EMAILS = 'operator-a@example.com'

function scan(ssid: string, bssid: string): ScanInput {
  return {
    scanId: crypto.randomUUID(),
    observedAt: new Date().toISOString(),
    lat: 47.6205,
    lon: -122.3493,
    accuracy: 8,
    altitudeM: null,
    verticalAccuracyM: null,
    relativeM: null,
    speedMps: 1,
    networks: [{
      ssid,
      bssid,
      rssi: -42,
      capabilities: '[ESS]',
      frequencyMhz: 2437,
      channel: 6,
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
      stationCount: 1,
      channelUtilization: 10,
      admissionCapacity: 20,
      vendorOuis: [],
    }],
  }
}

const store = await Store.connect()
const redis = new Redis(process.env.REDIS_URL ?? '', {
  tls: { ca: readFileSync(process.env.REDIS_CA!), servername: 'localhost' },
  maxRetriesPerRequest: 1,
  lazyConnect: true,
})
await redis.connect()
const pool = new pg.Pool({
  connectionString: (process.env.DATABASE_URL ?? '').replace(/([?&])sslmode=[^&]*/g, '$1').replace(/[?&]$/, ''),
  ssl: { ca: readFileSync(process.env.PGSSLROOTCERT!), rejectUnauthorized: true, servername: 'localhost' },
})
await store.migrate()
const stamp = crypto.randomUUID()
const userA = await store.upsertUser(`accounts-test-${stamp}-a@example.com`)
const userB = await store.upsertUser(`accounts-test-${stamp}-b@example.com`)
const createdIds = [userA.id, userB.id]

try {
  const desk = await store.createSite(userA.id, {
    name: 'Accounts desk',
    boundary: { kind: 'radius', lat: 47.6205, lon: -122.3493, radiusM: 150 },
    claims: [],
  })
  assert.ok(desk)
  const applied = await store.ingest(userA.id, { ...scan('Cafe WiFi', 'aa:bb:cc:dd:ee:91'), siteId: desk.id })
  assert.equal(applied.applied, true)
  await store.ingest(userB.id, scan('Other Cafe', 'aa:bb:cc:dd:ee:91'))
  const catalogA = await store.catalog(userA.id)
  const catalogB = await store.catalog(userB.id)
  assert.deepEqual(catalogA.map((network) => network.ssid), ['Cafe WiFi'])
  assert.deepEqual(catalogB.map((network) => network.ssid), ['Other Cafe'])
  assert.equal((await store.open(userA.id)).some((row) => row.ssid === 'Other Cafe'), false)

  const cached = await redis.get(`u:${userA.id}:range:heard:${desk.id}`)
  assert.ok(cached)
  assert.equal(cached!.includes('Cafe WiFi'), false)
  assert.equal(await redis.get('range:heard'), null)

  await store.wipe(userB.id)
  assert.equal((await store.catalog(userB.id)).length, 0)
  assert.equal((await store.catalog(userA.id)).length, 1)
  assert.equal((await store.range(userA.id, desk.id)).heard.length, 1)
  assert.equal(await store.deleteSite(userA.id, desk.id), true)

  const link = loginToken()
  await store.saveLoginToken(userA.id, link.hmac, new Date(Date.now() + 60_000))
  assert.equal((await store.consumeLoginToken(link.hmac))?.id, userA.id)
  assert.equal(await store.consumeLoginToken(link.hmac), null)
  const expired = loginToken()
  await store.saveLoginToken(userA.id, expired.hmac, new Date(Date.now() - 1000))
  assert.equal(await store.consumeLoginToken(expired.hmac), null)

  await store.saveStripeCustomer(userA.id, `cus_${stamp.replace(/-/g, '').slice(0, 14)}`)
  await store.saveStripeCustomer(userB.id, `cus_b${stamp.replace(/-/g, '').slice(0, 12)}`)
  const customerA = (await store.subscriptionFor(userA.id)).stripeCustomerId
  const customerB = (await store.subscriptionFor(userB.id)).stripeCustomerId
  assert.ok(customerA && customerB)
  await store.applySubscription({
    customerId: customerA,
    subscriptionId: 'sub_a',
    status: 'active',
    currentPeriodEnd: new Date('2026-12-21T00:00:00Z'),
  })
  await store.applySubscription({
    customerId: customerA,
    subscriptionId: 'sub_a',
    status: 'disputed',
    currentPeriodEnd: null,
  })
  await store.applySubscription({
    customerId: customerA,
    subscriptionId: 'sub_a',
    status: 'active',
    currentPeriodEnd: null,
  })
  assert.equal((await store.subscriptionFor(userA.id)).status, 'disputed')
  await store.applySubscription({
    customerId: customerA,
    subscriptionId: 'sub_new',
    status: 'active',
    currentPeriodEnd: null,
    overrideRisk: true,
  })
  assert.equal((await store.subscriptionFor(userA.id)).status, 'active')
  assert.equal((await store.subscriptionFor(userA.id)).stripeSubscriptionId, 'sub_new')
  await store.applySubscription({
    customerId: customerB,
    subscriptionId: 'sub_b',
    status: 'active',
    currentPeriodEnd: null,
  })

  const sent: string[] = []
  await deliverDueAlerts(store, async (message) => {
    if (message.to !== userA.email) return
    sent.push(message.to)
    assert.equal(message.text.includes('aa:bb:cc:dd:ee:91'), false)
    assert.match(message.text, /Cafe WiFi/)
  })
  assert.deepEqual(sent, [userA.email])
  await deliverDueAlerts(store, async (message) => {
    if (message.to === userA.email) throw new Error('should not send twice')
  })

  await store.restoreAlert(userA.id, null)
  let failed = false
  await deliverDueAlerts(store, async (message) => {
    if (message.to !== userA.email) return
    failed = true
    throw new Error('delivery failed')
  })
  assert.equal(failed, true)
  assert.equal((await store.alertCandidates()).some((user) => user.id === userA.id), true)

  const site = await store.createSite(userA.id, {
    name: 'Office',
    boundary: { kind: 'radius', lat: 47.6205, lon: -122.3493, radiusM: 150 },
    claims: [{ ssid: 'Office', bssid: 'aa:bb:cc:dd:ee:01', baseline: 'wpa2' }],
  })
  assert.ok(site)
  const twin = scan('Office', 'aa:bb:cc:dd:ee:77')
  const heardTwin = await store.ingest(userA.id, twin)
  assert.equal(heardTwin.applied, true)
  assert.equal(heardTwin.evilTwins.length, 0)
  const confirmedTwin = await store.ingest(userA.id, scan('Office', 'aa:bb:cc:dd:ee:77'))
  assert.equal(confirmedTwin.applied, true)
  assert.equal(confirmedTwin.evilTwins[0]?.ssid, 'Office')
  assert.equal(confirmedTwin.evilTwins[0]?.bssid, 'aa:bb:cc:dd:ee:77')
  const replay = await store.ingest(userA.id, twin)
  assert.equal(replay.applied, false)
  assert.deepEqual(replay.evilTwins, [])
  const criticalTo: string[] = []
  assert.equal(await deliverCriticalAlerts(store, async (message) => {
    criticalTo.push(message.to)
    assert.equal(message.subject, 'Observer.to site alert')
    assert.match(message.text, /not claimed/)
    assert.equal(message.text.includes('aa:bb:cc:dd:ee:77'), false)
  }, userA.id), 1)
  assert.deepEqual(criticalTo, [userA.email])
  assert.equal(await deliverCriticalAlerts(store, async () => {
    throw new Error('same episode')
  }, userA.id), 0)
  const plain = await store.upsertUser(`accounts-test-${stamp}-critical@example.com`)
  createdIds.push(plain.id)
  await store.createSite(plain.id, {
    name: 'Plain',
    boundary: { kind: 'radius', lat: 47.6205, lon: -122.3493, radiusM: 150 },
    claims: [{ ssid: 'Office', bssid: 'aa:bb:cc:dd:ee:01', baseline: 'wpa2' }],
  })
  const plainFirst = await store.ingest(plain.id, scan('Office', 'aa:bb:cc:dd:ee:78'))
  assert.equal(plainFirst.evilTwins.length, 0)
  const plainTwin = await store.ingest(plain.id, scan('Office', 'aa:bb:cc:dd:ee:78'))
  assert.equal(plainTwin.evilTwins.length, 1)
  assert.equal(await deliverCriticalAlerts(store, async () => {
    throw new Error('free account')
  }, plain.id), 0)

  const bleHome = await store.createSite(userA.id, {
    name: 'Headset house',
    boundary: { kind: 'radius', lat: 47.6205, lon: -122.3493, radiusM: 150 },
    claims: [{ ssid: 'Office', bssid: 'aa:bb:cc:dd:ee:01', baseline: 'wpa2' }],
  })
  assert.ok(bleHome)
  const bleScan = (at: string, device: { address: string; addressType: 'public' | 'random'; name: string | null }): ScanInput => {
    const body = scan('Office', 'aa:bb:cc:dd:ee:01')
    body.networks[0].capabilities = '[WPA2-PSK-CCMP][ESS]'
    return {
      ...body,
      scanId: crypto.randomUUID(),
      observedAt: at,
      siteId: bleHome.id,
      devices: [{
        address: device.address,
        addressType: device.addressType,
        name: device.name,
        rssi: -55,
        txPower: null,
        serviceUuids: [],
      }],
    }
  }
  const baselineBle = await store.ingest(userA.id, bleScan(new Date(Date.now() - 40 * 60 * 1000).toISOString(), {
    address: 'aa:bb:cc:dd:ee:21',
    addressType: 'public',
    name: 'Watch',
  }))
  assert.equal(baselineBle.newAdvertisers.length, 0)
  const heardBle = await store.ingest(userA.id, bleScan(new Date(Date.now() - 60 * 1000).toISOString(), {
    address: 'aa:bb:cc:dd:ee:42',
    addressType: 'public',
    name: 'Headset',
  }))
  assert.equal(heardBle.applied, true)
  assert.deepEqual(heardBle.newAdvertisers, [])
  const secondBle = bleScan(new Date().toISOString(), {
    address: 'aa:bb:cc:dd:ee:42',
    addressType: 'public',
    name: 'Headset',
  })
  const confirmedBle = await store.ingest(userA.id, secondBle)
  assert.equal(confirmedBle.newAdvertisers.length, 1)
  assert.equal(confirmedBle.newAdvertisers[0]?.name, 'Headset')
  assert.equal(confirmedBle.newAdvertisers[0]?.site, 'Headset house')
  assert.equal(confirmedBle.newAdvertisers[0]?.name.includes('aa:bb:cc:dd:ee:42'), false)
  const replayBle = await store.ingest(userA.id, secondBle)
  assert.equal(replayBle.applied, false)
  assert.deepEqual(replayBle.newAdvertisers, [])
  const bleFinding = (await store.sites(userA.id)).find((item) => item.id === bleHome.id)?.events.find((event) => event.kind === 'new_advertiser')
  assert.equal(bleFinding?.severity, 'review')
  assert.equal(bleFinding?.detail.includes('aa:bb:cc:dd:ee:42'), false)
  assert.equal(await deliverCriticalAlerts(store, async () => {
    throw new Error('bluetooth notice is not critical')
  }, userA.id), 0)

  assert.equal((await store.profileFor(userA.id)).completed, false)
  const profile = asAccountProfile({
    firstName: 'Ada',
    lastName: 'Lovelace',
    title: 'Operator',
    company: 'Harbor Annex',
    website: 'https://harbor.example',
    industry: 'hospitality',
    companySize: '11-50',
    linkedin: 'https://www.linkedin.com/in/ada',
    x: '@ada_walks',
    usecase: 'walk',
    audience: 'organization',
    placeCount: '2-5',
    planNote: 'Walk the annex first',
  })
  assert.ok(profile)
  const savedProfile = await store.saveProfile(userA.id, profile)
  assert.equal(savedProfile.completed, true)
  assert.equal(savedProfile.profile?.x, 'ada_walks')
  const loadedProfile = await store.profileFor(userA.id)
  assert.equal(loadedProfile.completed, true)
  assert.equal(loadedProfile.profile?.company, 'Harbor Annex')
  assert.equal(loadedProfile.profile?.planNote, 'Walk the annex first')
  const code = await store.issueAnalyticsCode(userA.id)
  assert.equal(await store.redeemAnalyticsCode(code), userA.id)
  assert.equal(await store.redeemAnalyticsCode(code), null)
  assert.equal(await store.redeemAnalyticsCode(''), null)

  await store.wipe(userA.id)
  await deliverDueAlerts(store, async (message) => {
    assert.notEqual(message.to, userA.email)
  })
  assert.equal((await store.catalog(userA.id)).length, 0)

  const compEmail = 'operator-a@example.com'
  const priorComp = await pool.query<{ id: string; last_alert_at: Date | null }>(
    'SELECT id, last_alert_at FROM users WHERE email_hmac = $1',
    [emailHmac(compEmail)],
  )
  const existingComp = priorComp.rows[0]
  const createdComp = !existingComp
  const compId = existingComp ? existingComp.id : (await store.upsertUser(compEmail)).id
  try {
    const comp = await store.subscriptionFor(compId)
    assert.equal(comp.status, 'active')
    const plain = await store.upsertUser(`accounts-test-${stamp}-plain@example.com`)
    createdIds.push(plain.id)
    assert.equal((await store.subscriptionFor(plain.id)).status, 'none')
    const due = await store.alertCandidates()
    if (!due.some((user) => user.id === compId)) {
      const last = existingComp?.last_alert_at
      assert.ok(last && Date.now() - last.getTime() < 7 * 24 * 60 * 60 * 1000)
    }
    if (createdComp) {
      assert.equal(comp.stripeCustomerId, null)
      const answer = await askAccount(store, compId, { dataset: 'wifi', question: 'anything' }, async () => 'comp answer')
      assert.equal(answer.answer, 'comp answer')
    }
  } finally {
    if (createdComp) await pool.query('DELETE FROM users WHERE id = $1', [compId])
  }
} finally {
  await pool.query('DELETE FROM users WHERE id = ANY($1::uuid[])', [createdIds])
  await redis.quit()
  await pool.end()
  await store.close()
}

console.log('account checks passed')
