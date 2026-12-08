import assert from 'node:assert/strict'
import { findingsArchive, zipStore } from '../../shared/findingsArchive.js'
import { compactScan } from '../../shared/replay.js'
import type { ScanAp } from '../../shared/types.js'
import { emptyReview } from '../../shared/review.js'
import type { DeviceEnrichment, NetworkRecord } from '../../shared/types.js'
import type { SiteRecord } from '../../shared/sites.js'

const exploitUrl = 'https://www.exploit-db.com/exploits/55555'
const remediationPrompt = 'REMEDIATION-PROMPT-SHOULD-NOT-APPEAR'
const supportUrl = 'https://support.example/router'
const visible = 'aa:bb:cc:dd:ee:10'
const hiddenMac = 'aa:bb:cc:dd:ee:99'
const catalogMac = 'aa:bb:cc:dd:ee:01'

const enrichment: DeviceEnrichment = {
  schemaVersion: 1,
  status: 'complete',
  queryTitle: 'Cafe',
  manufacturer: 'Example',
  model: 'Radio',
  category: 'Router',
  tags: ['Router'],
  summary: 'A router.',
  confidence: 'low',
  supportStatus: 'unknown',
  supportEndsAt: null,
  officialSupportUrl: supportUrl,
  releases: [],
  newestRelease: null,
  vulnerabilities: [{
    id: 'CVE-2025-1234',
    title: 'Example issue',
    severity: 'high',
    cvss: null,
    affectedVersions: null,
    fixedVersion: null,
    publishedAt: null,
    updatedAt: null,
    mitigation: null,
    cisaKev: true,
    knownExploited: true,
    publicExploit: true,
    applicability: 'potential',
    links: [{ kind: 'public_exploit', title: 'PoC', url: exploitUrl, official: false, accessedAt: '2026-01-01T00:00:00.000Z' }],
  }],
  risk: { level: 'high', reasons: ['Known exploited'] },
  sources: [
    { kind: 'support', title: 'Support', url: supportUrl, official: true, accessedAt: '2026-01-01T00:00:00.000Z' },
    { kind: 'public_exploit', title: 'PoC', url: exploitUrl, official: false, accessedAt: '2026-01-01T00:00:00.000Z' },
  ],
  remediationPrompt,
  lookedUpAt: '2026-01-01T00:00:00.000Z',
  modelName: 'deepseek-flash',
}

const site: SiteRecord = {
  id: '11111111-1111-4111-8111-111111111111',
  name: 'Office',
  boundary: { kind: 'radius', lat: 47.6, lon: -122.3, radiusM: 150 },
  claims: [],
  lastWalk: {
    startedAt: '2026-11-25T00:00:00.000Z',
    walkedAt: '2026-11-25T00:10:00.000Z',
    heard: [
      { bssid: visible, ssid: 'Guest', security: 'open' },
      { bssid: hiddenMac, ssid: 'Hidden Guest', security: 'open' },
    ],
    heardDevices: [],
  },
  radios: [],
  events: [
    {
      kind: 'evil_twin',
      severity: 'critical',
      at: '2026-11-25T00:00:00.000Z',
      bssid: visible,
      ssid: 'Guest',
      channel: 6,
      detail: 'Guest heard on a radio that is not claimed',
      episode: '2026-11-25T00:00:00.000Z',
    },
    {
      kind: 'open',
      severity: 'critical',
      at: '2026-11-25T00:00:00.000Z',
      bssid: hiddenMac,
      ssid: 'Hidden Guest',
      channel: 6,
      detail: 'Hidden Guest heard as open',
      episode: '2026-11-25T00:00:00.000Z',
    },
  ],
}

const wide = compactScan({
  scanId: 'wide',
  observedAt: '2026-11-25T12:00:00.000Z',
  lat: 47.6,
  lon: -122.3,
  networks: [
    ...Array.from({ length: 201 }, (_, index) => hearing(index)),
    hearing(900, hiddenMac),
    { ...hearing(901, '02:22:99:99:00:01'), ssid: '=cmd|calc' },
  ],
  cells: [{ radio: 'lte', registered: true, mcc: '310', mnc: '260', area: '1234', cellId: '99', pci: 1, rssi: -80, timingAdvanceM: null }],
})
assert.equal(wide.wifi.length, 203)
assert.equal(wide.cells?.[0]?.key, 'lte:310:260:1234:99')
const keptRadio = wide.wifi[200]?.bssid ?? ''

const zip = await findingsArchive({
  email: 'ada@example.com',
  generatedAt: '2026-11-25T00:00:00.000Z',
  networks: [radio(catalogMac, 'Cafe', enrichment)],
  sites: [site],
  findingLog: [{
    id: 'logged-old',
    siteId: site.id,
    site: 'Office',
    kind: 'arrived',
    severity: 'review',
    at: '2026-11-01T00:00:00.000Z',
    bssid: 'aa:bb:cc:dd:ee:21',
    ssid: 'Kept',
    channel: 1,
    detail: 'First heard at this site',
    episode: '2026-11-01T00:00:00.000Z',
  }],
  readings: [wide],
  reviews: [{
    id: '22222222-2222-4222-8222-222222222222',
    builtAt: '2026-11-25T00:00:00.000Z',
    digest: {
      ...emptyReview(),
      newRadios: [{ kind: 'ap', id: visible, label: 'Guest', firstSeen: '2026-11-25T00:00:00.000Z', lat: 47.6, lon: -122.3 }],
    },
  }],
  hidden: (id) => id === hiddenMac,
})

const files = readStoredZip(zip)
const byName = new Map(files.map((file) => [file.name, file.text]))
const readme = byName.get('README.md') ?? ''
const findings = byName.get('findings.md') ?? ''
const index = JSON.parse(byName.get('index.json') ?? '{}') as { schema?: string; files?: { path: string }[] }
const joined = files.map((file) => file.text).join('\n')

assert.match(readme, /Observer\.to findings archive/)
assert.match(readme, /ada@example.com/)
assert.match(readme, /does not send it to the FBI, CISA/)
assert.doesNotMatch(readme, /Replay tracks are not included/)
assert.match(byName.get('finding-log.md') ?? '', /aa:bb:cc:dd:ee:21/)
const readings = byName.get('readings/2026-11-25.csv') ?? ''
assert.match(readings, new RegExp(keptRadio))
assert.match(readings, /lte:310:260:1234:99/)
assert.equal(readings.includes(hiddenMac), false)
// A broadcast name is attacker-chosen: a spreadsheet must see text, not a formula.
assert.match(readings, /'=cmd\|calc/)
assert.equal(readings.split('\n').some((line) => line.includes(',=cmd')), false)
assert.ok(readings.split('\n').filter((line) => line.startsWith('2026-11-25') && line.includes(',wifi,')).length >= 201)
assert.equal(index.schema, 'observer.to/sigint/1')
assert.equal(index.files?.some((file) => file.path === 'findings.md'), true)
assert.match(findings, /observer\.to\/sigint\/1/)
assert.match(findings, new RegExp(visible))
assert.equal(joined.includes(hiddenMac), false)
assert.equal(joined.includes(exploitUrl), false)
assert.equal(joined.includes(remediationPrompt), false)
assert.match(byName.get('radios.md') ?? '', /observer\.to\/sigint\/1/)
assert.match(byName.get('high-risk.md') ?? '', /"cisaKev": true/)
assert.match(byName.get('reviews/22222222-2222-4222-8222-222222222222.md') ?? '', /ada@example.com/)

const sample = zipStore([{ name: 'a.txt', data: new TextEncoder().encode('123456789') }], '2026-01-01T00:00:00.000Z')
const view = new DataView(sample.buffer, sample.byteOffset, sample.byteLength)
assert.equal(view.getUint32(14, true), 0xcbf43926)
assert.equal(readStoredZip(sample)[0]?.text, '123456789')

console.log('findings archive checks passed')

function hearing(index: number, bssid = ''): ScanAp {
  const hex = index.toString(16).padStart(4, '0')
  return {
    ssid: 'Sweep',
    bssid: bssid || `02:22:${hex.slice(0, 2)}:${hex.slice(2, 4)}:00:01`,
    rssi: -40,
    frequencyMhz: 2412,
    channel: 1,
    band: '2.4',
    channelWidthMhz: 20,
    centerFreq0: 2412,
    centerFreq1: 0,
    wifiStandard: 'n',
    capabilities: '[ESS]',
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
  }
}

function radio(bssid: string, ssid: string, research: DeviceEnrichment): NetworkRecord {
  return {
    ssid,
    hidden: false,
    bssid,
    frequencyMhz: 2412,
    channel: 6,
    band: '2.4',
    channelWidthMhz: 20,
    centerFreq0: 2412,
    centerFreq1: 0,
    lastRssi: -40,
    bestRssi: -40,
    wifiStandard: 'n',
    security: 'wpa2',
    securityTypes: ['PSK'],
    capabilities: '[WPA2-PSK-CCMP]',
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
    firstSeen: '2026-11-25T00:00:00.000Z',
    lastSeen: '2026-11-25T01:00:00.000Z',
    lastLat: 47.6,
    lastLon: -122.3,
    lastAccuracy: 5,
    bestLat: 47.6,
    bestLon: -122.3,
    bestAccuracy: 5,
    lastAltitudeM: null,
    lastVerticalAccuracyM: null,
    lastRelativeM: null,
    bestAltitudeM: null,
    bestVerticalAccuracyM: null,
    bestRelativeM: null,
    seenCount: 2,
    channels: [6],
    place: null,
    enrichment: research,
  }
}

function readStoredZip(bytes: Uint8Array): { name: string; text: string }[] {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const decoder = new TextDecoder()
  const found: { name: string; text: string }[] = []
  let offset = 0
  while (offset + 30 <= bytes.length) {
    if (view.getUint32(offset, true) !== 0x04034b50) break
    const method = view.getUint16(offset + 8, true)
    const size = view.getUint32(offset + 18, true)
    const nameLen = view.getUint16(offset + 26, true)
    const extraLen = view.getUint16(offset + 28, true)
    const nameStart = offset + 30
    const dataStart = nameStart + nameLen + extraLen
    assert.equal(method, 0)
    found.push({
      name: decoder.decode(bytes.subarray(nameStart, nameStart + nameLen)),
      text: decoder.decode(bytes.subarray(dataStart, dataStart + size)),
    })
    offset = dataStart + size
  }
  return found
}
