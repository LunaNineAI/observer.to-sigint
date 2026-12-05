import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import assert from 'node:assert/strict'
import pg from 'pg'
import { askAccount } from './ask.js'
import { readSession, signSession } from './auth.js'
import { bssidHmac, decryptJson, encryptJson } from './crypto.js'
import { ApiError } from './http.js'
import { findingsArchiveFor } from './findingsArchiveData.js'
import { Store, type ScanInput } from './store.js'
import { emptyReview } from '../../shared/review.js'
import { PRIVACY_VERSION, TOS_VERSION } from '../../shared/legal.js'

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
const userA = await store.upsertUser(`scope-test-${stamp}-a@example.com`)
const userB = await store.upsertUser(`scope-test-${stamp}-b@example.com`)
const createdIds = [userA.id, userB.id]

async function activate(userId: string, customerId: string): Promise<void> {
  await store.saveStripeCustomer(userId, customerId)
  await store.applySubscription({
    customerId,
    subscriptionId: `sub_${customerId}`,
    status: 'active',
    currentPeriodEnd: null,
    overrideRisk: true,
  })
}

try {
  const minor = await store.upsertUser(`scope-test-${stamp}-minor@example.com`)
  assert.equal(await store.acceptLegal(minor.id, '2015-01-01', TOS_VERSION, PRIVACY_VERSION), 'underage')
  await store.deleteAccount(minor.id)
  assert.equal(await store.userById(minor.id), null)

  assert.equal(await store.acceptLegal(userA.id, '1990-04-02', TOS_VERSION, PRIVACY_VERSION), 'ok')
  assert.equal((await store.consentFor(userA.id)).accepted, true)
  await pool.query('UPDATE users SET tos_version = $2 WHERE id = $1', [userA.id, '1999-01-01'])
  assert.equal((await store.consentFor(userA.id)).accepted, false)
  await store.acceptLegal(userA.id, '1990-04-02', TOS_VERSION, PRIVACY_VERSION)
  await store.acceptLegal(userB.id, '1988-08-08', TOS_VERSION, PRIVACY_VERSION)

  await insertPlace(userA.id, 'aa:bb:cc:dd:ee:41', 'Cafe Only A', 6, 47.62, -122.35, '98109')
  await insertPlace(userB.id, 'aa:bb:cc:dd:ee:42', 'Other Only B', 11, 47.61, -122.33, '98101')
  const found = await store.searchWifi(userA.id, { zip: '98109', state: 'WA', city: 'Seattle' })
  assert.deepEqual(found.map((row) => row.ssid), ['Cafe Only A'])
  assert.equal((await store.searchWifi(userB.id, { zip: '98109', state: null, city: null })).length, 0)
  assert.equal((await store.searchWifi(userA.id, { zip: null, state: 'CA', city: null })).length, 0)

  const emailColumn = await pool.query(
    `SELECT 1 FROM information_schema.columns
     WHERE table_schema = 'public' AND table_name = 'users' AND column_name = 'email'`,
  )
  assert.equal(emailColumn.rowCount, 0)

  await activate(userA.id, `cus_scope_a_${stamp.replace(/-/g, '').slice(0, 8)}`)
  await activate(userB.id, `cus_scope_b_${stamp.replace(/-/g, '').slice(0, 8)}`)
  const answerA = await askAccount(store, userA.id, { dataset: 'wifi', question: 'Where is Cafe?' }, async (_question, excerpt) => excerpt)
  const answerB = await askAccount(store, userB.id, { dataset: 'wifi', question: 'Where is Cafe?' }, async (_question, excerpt) => excerpt)
  assert.match(answerA.answer, /Cafe Only A/)
  assert.doesNotMatch(answerA.answer, /Other Only B/)
  assert.match(answerB.answer, /Other Only B/)
  assert.doesNotMatch(answerB.answer, /Cafe Only A/)

  const unpaid = await store.upsertUser(`scope-test-${stamp}-free@example.com`)
  createdIds.push(unpaid.id)
  await store.acceptLegal(unpaid.id, '1991-01-01', TOS_VERSION, PRIVACY_VERSION)
  await assert.rejects(
    () => askAccount(store, unpaid.id, { dataset: 'wifi', question: 'names' }, async () => 'no'),
    (error: unknown) => error instanceof ApiError && error.status === 402,
  )

  const sealedSpeaker = encryptJson({
    name: 'SecretSpeaker',
    lat: 47.61,
    lon: -122.33,
    city: 'Seattle',
    state: 'WA',
    zip: '98101',
  })
  await pool.query(
    `INSERT INTO bluetooth_places (user_id, address_hmac, payload, nonce, first_seen, last_seen)
     VALUES ($1, $2, $3, $4, now(), now())`,
    [userB.id, bssidHmac('bb:bb:bb:bb:bb:09'), sealedSpeaker.payload, sealedSpeaker.nonce],
  )
  const secretAsk = await askAccount(
    store,
    userA.id,
    { dataset: 'account', question: 'Where is SecretSpeaker?' },
    async (_question, excerpt) => excerpt,
  )
  assert.doesNotMatch(secretAsk.answer, /SecretSpeaker/)
  assert.match(secretAsk.answer, /Cafe Only A|No records/)

  const site = await store.createSite(userA.id, {
    name: 'Scope office',
    boundary: { kind: 'radius', lat: 47.62, lon: -122.35, radiusM: 150 },
    claims: [{ ssid: 'Cafe Only A', bssid: 'aa:bb:cc:dd:ee:41', baseline: 'wpa2' }],
  })
  assert.ok(site)
  assert.equal(site.name, 'Scope office')
  assert.equal((await store.sites(userB.id)).length, 0)
  const disposition = await store.saveDisposition(userA.id, {
    kind: 'ap',
    id: 'aa:bb:cc:dd:ee:41',
    status: 'verified',
    note: 'Checked the label',
  })
  assert.equal(disposition?.status, 'verified')
  assert.equal((await store.dispositions(userB.id)).length, 0)
  await store.replaceLanInventory(userA.id, [{
    ip: '10.9.9.2', role: 'host', present: true, mac: null, name: 'printer', services: [], ports: [],
  }])
  const lanChanges = await store.replaceLanInventory(userA.id, [{
    ip: '10.9.9.4', role: 'host', present: true, mac: null, name: 'lobby camera', services: [], ports: [],
  }])
  assert.ok(lanChanges)
  assert.equal(lanChanges.some((change) => change.kind === 'recorder_appeared'), true)
  assert.equal((await store.lanChanges(userB.id)).length, 0)
  assert.equal((await store.searchWifi(userA.id, { state: 'Washington', city: null, zip: null })).some((row) => row.ssid === 'Cafe Only A'), true)

  const paris = encryptJson({
    bssid: 'aa:bb:cc:dd:ee:77',
    ssid: 'Paris Cafe',
    channel: 1,
    security: 'wpa2',
    lat: 48.86,
    lon: 2.35,
    country: 'FR',
    region: 'Île-de-France',
    locality: 'Paris',
    postal: '75001',
    city: 'Paris',
    state: 'Île-de-France',
    zip: '75001',
  })
  await pool.query(
    `INSERT INTO wifi_places (user_id, bssid_hmac, payload, nonce, first_seen, last_seen)
     VALUES ($1, $2, $3, $4, now(), now())`,
    [userA.id, bssidHmac('aa:bb:cc:dd:ee:77'), paris.payload, paris.nonce],
  )
  const foundParis = await store.searchWifi(userA.id, { country: 'FR', region: 'Île-de-France', locality: 'Paris', postal: '75001' })
  assert.deepEqual(foundParis.map((row) => row.ssid), ['Paris Cafe'])

  const firstReview = await store.saveReview(userA.id, { ...emptyReview(), observationCount: 1 })
  const secondReview = await store.saveReview(userA.id, { ...emptyReview(), observationCount: 2 })
  assert.notEqual(firstReview.id, secondReview.id)
  assert.equal((await store.reviewById(userA.id, firstReview.id))?.digest.observationCount, 1)
  assert.ok((await store.reviews(userA.id)).length >= 2)

  const siteB = await store.createSite(userA.id, {
    name: 'Scope annex',
    boundary: { kind: 'radius', lat: 47.7, lon: -122.2, radiusM: 80 },
    claims: [],
  })
  assert.ok(siteB)
  const annex = await store.replaceLanInventory(userA.id, [{
    ip: '10.8.8.8', role: 'host', present: true, mac: null, name: 'annex printer', services: [], ports: [],
  }], siteB.id)
  assert.ok(annex)
  assert.equal(annex.length, 0)
  const officeAgain = await store.replaceLanInventory(userA.id, [{
    ip: '10.9.9.2', role: 'host', present: true, mac: null, name: 'printer', services: [], ports: [],
  }], site.id)
  assert.ok(officeAgain)
  assert.equal(officeAgain.some((change) => change.kind === 'recorder_disappeared'), true)

  const scanId = crypto.randomUUID()
  const archived = encryptJson({
    scanId,
    driveId: null,
    scannerId: null,
    scannerLabel: 'Test',
    observedAt: new Date().toISOString(),
    lat: 47.62,
    lon: -122.35,
    wifi: [{
      bssid: 'aa:bb:cc:dd:ee:99',
      ssid: 'Gone',
      rssi: -40,
      channel: 1,
      security: 'wpa2',
      stationCount: null,
      channelUtilization: null,
      admissionCapacity: null,
    }],
    bluetooth: [],
  })
  await pool.query(
    `INSERT INTO scans (user_id, scan_id, drive_id, scanner_id, observed_at, payload, nonce, site_id, site_checked)
     VALUES ($1, $2, null, null, now(), $3, $4, $5, true)`,
    [userA.id, scanId, archived.payload, archived.nonce, site.id],
  )
  const before = await store.replay(userA.id, new Date(Date.now() - 60_000).toISOString(), new Date(Date.now() + 60_000).toISOString(), site.id)
  assert.equal(before.some((scan) => scan.wifi.some((network) => network.bssid === 'aa:bb:cc:dd:ee:99')), true)
  await store.removeRadio(userA.id, 'aa:bb:cc:dd:ee:99')
  const after = await store.replay(userA.id, new Date(Date.now() - 60_000).toISOString(), new Date(Date.now() + 60_000).toISOString(), site.id)
  assert.equal(after.some((scan) => scan.wifi.some((network) => network.bssid === 'aa:bb:cc:dd:ee:99')), false)

  const questions = await store.questions(userA.id)
  assert.ok(questions.some((row) => row.question.includes('Cafe') && row.excerpt.includes('Cafe Only A')))

  await store.confirmTotp(userA.id, 'JBSWY3DPEHPK3PXP')
  const sid = crypto.randomUUID()
  await store.createSession(userA.id, sid, 'web', 'Web')
  const live = await signSession(userA, '1h', sid)
  const liveClaims = await readSession(`Bearer ${live}`)
  assert.equal(await store.sessionAllowed(userA.id, liveClaims?.sid ?? null, liveClaims?.iat ?? null), true)
  assert.equal(await store.revokeSession(userA.id, sid), true)
  assert.equal(await store.sessionAllowed(userA.id, sid, liveClaims?.iat ?? null), false)

  const logSite = await store.createSite(userA.id, {
    name: 'Log annex',
    boundary: { kind: 'radius', lat: 47.6205, lon: -122.3493, radiusM: 200 },
    claims: [],
  })
  assert.ok(logSite)
  const origin = Date.now() - 3_600_000
  const scans: ScanInput[] = []
  for (let index = 1; index <= 201; index += 1) {
    scans.push({ ...logScan(loggedMac(index), new Date(origin + index * 1000).toISOString(), `Guest ${index}`), siteId: logSite.id })
  }
  for (let offset = 0; offset < scans.length; offset += 100) {
    const applied = await store.ingestMany(userA.id, scans.slice(offset, offset + 100))
    assert.equal(applied.applied, Math.min(100, scans.length - offset))
  }
  const storedSite = (await store.sites(userA.id)).find((site) => site.id === logSite.id)
  assert.ok(storedSite)
  assert.equal(storedSite.events.length, 200)
  assert.equal(storedSite.events.some((event) => event.bssid === loggedMac(1)), false)
  const findingRows = await pool.query<{ payload: Buffer; nonce: Buffer }>(
    'SELECT payload, nonce FROM finding_events WHERE user_id = $1',
    [userA.id],
  )
  const findingBssids = findingRows.rows.flatMap((row) => {
    try {
      const body = decryptJson<{ bssid?: string }>(row.payload, row.nonce)
      return body.bssid ? [body.bssid] : []
    } catch {
      return []
    }
  })
  assert.equal(findingBssids.includes(loggedMac(1)), true)
  const wideMac = loggedMac(500)
  const wide = await store.ingest(userA.id, {
    ...logScan(wideMac, new Date(origin + 250_000).toISOString(), 'Wide'),
    siteId: logSite.id,
    networks: Array.from({ length: 201 }, (_, index) => logScan(index === 0 ? wideMac : loggedMac(1000 + index), new Date().toISOString(), 'Wide').networks[0]),
    cells: [{ radio: 'lte', registered: true, mcc: '310', mnc: '260', area: '4321', cellId: '77', pci: 3, rssi: -70, timingAdvanceM: null }],
  })
  assert.equal(wide.applied, true)
  const replay = await store.replay(userA.id, new Date(origin - 60_000).toISOString(), new Date(Date.now() + 60_000).toISOString(), logSite.id)
  const wideScan = replay.find((scan) => scan.wifi.some((network) => network.bssid === wideMac))
  assert.equal(wideScan?.wifi.length, 201)
  assert.equal(wideScan?.cells?.[0]?.key, 'lte:310:260:4321:77')
  await store.ingest(userB.id, logScan('aa:bb:cc:dd:ee:5b', new Date().toISOString(), 'Only B Reading'))
  const archive = Buffer.from(await findingsArchiveFor(store, userA.id, userA.email, logSite.id))
  const files = readStoredZip(archive)
  const findingLog = files.find((file) => file.name === 'finding-log.md')?.text ?? ''
  const readingFile = files.find((file) => file.name.startsWith('readings/'))?.text ?? ''
  assert.match(findingLog, new RegExp(loggedMac(1)))
  assert.match(readingFile, new RegExp(wideMac))
  assert.match(readingFile, /lte:310:260:4321:77/)
  assert.equal(archive.includes('Only B Reading'), false)
  assert.equal(files.some((file) => file.text.includes('Only B Reading')), false)

  await store.wipe(userA.id)
  assert.equal((await store.searchWifi(userA.id, { zip: '98109', state: null, city: null })).length, 0)
  const wipedFindings = await pool.query<{ count: number }>('SELECT count(*)::int AS count FROM finding_events WHERE user_id = $1', [userA.id])
  assert.equal(Number(wipedFindings.rows[0]?.count), 0)
  assert.equal((await store.sites(userA.id)).length, 0)
  assert.equal((await store.dispositions(userA.id)).length, 0)
  assert.equal((await store.lanChanges(userA.id)).length, 0)
  assert.equal((await store.searchWifi(userB.id, { zip: '98101', state: null, city: null })).length, 1)
  assert.deepEqual(await store.ownedConsentFor(userA.id), { addresses: false, details: false, intrusion: false })
  assert.deepEqual(await store.saveOwnedConsent(userA.id, { addresses: true, details: true, intrusion: true }), { addresses: true, details: true, intrusion: true })
  assert.deepEqual(await store.saveOwnedConsent(userA.id, { addresses: false, details: true, intrusion: true }), { addresses: false, details: false, intrusion: false })
  await store.saveOwnedConsent(userA.id, { addresses: true, details: true, intrusion: false })
  await store.wipe(userA.id)
  assert.deepEqual(await store.ownedConsentFor(userA.id), { addresses: false, details: false, intrusion: false })
  assert.deepEqual(await store.ownedConsentFor(userB.id), { addresses: false, details: false, intrusion: false })
} finally {
  await pool.query('DELETE FROM users WHERE id = ANY($1::uuid[])', [createdIds])
  await pool.end()
  await store.close()
}

function loggedMac(index: number): string {
  const hex = index.toString(16).padStart(4, '0')
  return `02:44:${hex.slice(0, 2)}:${hex.slice(2, 4)}:00:01`
}

function logScan(bssid: string, observedAt: string, ssid: string): ScanInput {
  return {
    scanId: crypto.randomUUID(),
    observedAt,
    lat: 47.6205,
    lon: -122.3493,
    accuracy: 8,
    altitudeM: 12,
    verticalAccuracyM: 3,
    relativeM: 1,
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
      stationCount: null,
      channelUtilization: null,
      admissionCapacity: null,
      vendorOuis: [],
    }],
  }
}

function readStoredZip(bytes: Uint8Array): { name: string; text: string }[] {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const decoder = new TextDecoder()
  const found: { name: string; text: string }[] = []
  let offset = 0
  while (offset + 30 <= bytes.length) {
    if (view.getUint32(offset, true) !== 0x04034b50) break
    const size = view.getUint32(offset + 18, true)
    const nameLen = view.getUint16(offset + 26, true)
    const extraLen = view.getUint16(offset + 28, true)
    const nameStart = offset + 30
    const dataStart = nameStart + nameLen + extraLen
    found.push({
      name: decoder.decode(bytes.subarray(nameStart, nameStart + nameLen)),
      text: decoder.decode(bytes.subarray(dataStart, dataStart + size)),
    })
    offset = dataStart + size
  }
  return found
}

async function insertPlace(
  userId: string,
  bssid: string,
  ssid: string,
  channel: number,
  lat: number,
  lon: number,
  zip: string,
): Promise<void> {
  const sealed = encryptJson({
    bssid,
    ssid,
    channel,
    security: 'wpa2',
    lat,
    lon,
    city: 'Seattle',
    state: 'WA',
    zip,
  })
  await pool.query(
    `INSERT INTO wifi_places (user_id, bssid_hmac, payload, nonce, first_seen, last_seen)
     VALUES ($1, $2, $3, $4, now(), now())`,
    [userId, bssidHmac(bssid), sealed.payload, sealed.nonce],
  )
}

console.log('scope checks passed')
