import assert from 'node:assert/strict'
import {
  groupByNetworkName,
  joinedSiteDraft,
  joinedSiteRadiusM,
  MIN_SITE_RADIUS_M,
  arrivalNotice,
  asSiteAddress,
  asSiteDraft,
  siteAddressLabel,
  sitePostalFound,
  sitePostalProblem,
  sitePostalProblemMessage,
  bssidMayTakePlace,
  asClaims,
  asStoredSite,
  interfaceNoise,
  familiarSsid,
  freshSiteEvents,
  newAdvertiserNotices,
  observeSite,
  takePushedEvents,
  parseSiteFloor,
  reviewSiteEvents,
  siteDiff,
  siteFindings,
  siteRadiusFromBuilding,
  sitesForSighting,
  thinWalk,
  walkBoundary,
  walksBeforeSighting,
  type HeardBeacon,
  type SiteRecord,
  type SiteWalk,
} from '../../shared/sites.js'
import { latLonFromEastNorth } from '../../shared/height.js'
import { addressSearchLine, assertAddressQueries, businessQueries } from '../../shared/nearbyBusiness.js'

const office: SiteRecord = {
  id: 'site-1',
  name: 'Office',
  boundary: { kind: 'radius', lat: 47.62, lon: -122.35, radiusM: 150 },
  claims: [
    { ssid: 'Office', bssid: 'aa:bb:cc:dd:ee:01', baseline: 'wpa2' },
    { ssid: 'Office', bssid: 'aa:bb:cc:dd:ee:02', baseline: 'wpa3' },
  ],
  lastWalk: null,
  radios: [],
  events: [],
}

const at = '2026-11-24T18:00:00.000Z'
const inside = observeSite(office, {
  at,
  lat: 47.6201,
  lon: -122.3501,
  heard: [
    { bssid: 'aa:bb:cc:dd:ee:01', ssid: 'Office', security: 'wpa2' },
    { bssid: 'aa:bb:cc:dd:ee:10', ssid: 'Office', security: 'open' },
    { bssid: 'aa:bb:cc:dd:ee:11', ssid: 'Guest', security: 'wpa2' },
  ],
  heardDevices: [],
})
const diff = siteDiff(inside)
assert.deepEqual(diff.heardAndExpected.map((beacon) => beacon.bssid), ['aa:bb:cc:dd:ee:01'])
assert.deepEqual(diff.heardNotListed.map((beacon) => beacon.bssid), ['aa:bb:cc:dd:ee:10', 'aa:bb:cc:dd:ee:11'])
assert.deepEqual(diff.expectedMissing.map((claim) => claim.bssid), ['aa:bb:cc:dd:ee:02'])
assert.equal(diff.securityChanges.length, 1)
assert.equal(diff.securityChanges[0]?.beacon.security, 'open')
assert.match(siteFindings(inside).find((item) => item.kind === 'security')?.label ?? '', /heard as open/)

const stronger = observeSite(office, {
  at,
  lat: 47.62,
  lon: -122.35,
  heard: [{ bssid: 'aa:bb:cc:dd:ee:01', ssid: 'Office', security: 'wpa3' }],
  heardDevices: [],
})
assert.equal(siteDiff(stronger).securityChanges.length, 0)
assert.equal(siteDiff(stronger).heardAndExpected.length, 1)

const wep = observeSite({
  ...office,
  claims: [{ ssid: 'Office', bssid: 'aa:bb:cc:dd:ee:01', baseline: 'wpa2' }],
}, {
  at,
  lat: 47.62,
  lon: -122.35,
  heard: [{ bssid: 'aa:bb:cc:dd:ee:01', ssid: 'Office', security: 'wep' }],
  heardDevices: [],
})
assert.match(siteFindings(wep).find((item) => item.kind === 'security')?.label ?? '', /WEP/)

const away = observeSite(office, {
  at,
  lat: 47.7,
  lon: -122.35,
  heard: [{ bssid: 'bb:bb:cc:dd:ee:99', ssid: 'Office', security: 'open' }],
  heardDevices: [],
})
assert.equal(away, office)
assert.equal(siteDiff(away).securityChanges.length, 0)
assert.equal(siteDiff(away).heardNotListed.length, 0)
assert.equal(siteFindings(away).some((item) => item.detail === 'bb:bb:cc:dd:ee:99'), false)

const later = observeSite(inside, {
  at: '2026-11-24T18:40:00.000Z',
  lat: 47.62,
  lon: -122.35,
  heard: [{ bssid: 'aa:bb:cc:dd:ee:02', ssid: 'Office', security: 'wpa3' }],
  heardDevices: [{ address: '11:22:33:44:55:66', name: 'Badge' }],
})
assert.deepEqual(later.lastWalk?.heard.map((beacon) => beacon.bssid), ['aa:bb:cc:dd:ee:02'])
assert.equal(later.lastWalk?.heardDevices[0]?.name, 'Badge')
assert.equal(siteDiff(later).heardAndExpected[0]?.bssid, 'aa:bb:cc:dd:ee:02')

const continued = observeSite(inside, {
  at: '2026-11-24T18:10:00.000Z',
  lat: 47.62,
  lon: -122.35,
  heard: [{ bssid: 'aa:bb:cc:dd:ee:01', ssid: 'Office', security: 'wpa' }],
  heardDevices: [],
})
assert.equal(continued.lastWalk?.heard.find((beacon) => beacon.bssid === 'aa:bb:cc:dd:ee:01')?.security, 'wpa')
assert.equal(continued.lastWalk?.startedAt, inside.lastWalk?.startedAt)

const nameOnly: SiteRecord = {
  ...office,
  claims: [{ ssid: 'Lobby', bssid: null, baseline: 'wpa2' }],
  lastWalk: {
    startedAt: at,
    walkedAt: at,
    heard: [{ bssid: 'aa:bb:cc:dd:ee:20', ssid: 'Cafe', security: 'open' }],
    heardDevices: [],
  },
}
const nameDiff = siteDiff(nameOnly)
assert.equal(nameDiff.expectedMissing.length, 1)
assert.equal(nameDiff.expectedMissing[0]?.ssid, 'Lobby')
assert.equal(nameDiff.heardNotListed.length, 1)

const walked = walkBoundary([
  { lat: 47.62, lon: -122.35 },
  { lat: 47.62001, lon: -122.35 },
  { lat: 47.63, lon: -122.35 },
])
assert.equal(walked?.kind, 'walk')
assert.equal(walked?.kind === 'walk' ? walked.points.length : 0, 2)
assert.equal(thinWalk(Array.from({ length: 600 }, (_, index) => ({ lat: 47 + index * 0.01, lon: -122 }))).length, 500)

const corridor: SiteRecord = {
  ...office,
  boundary: walked ?? office.boundary,
}
assert.notEqual(observeSite(corridor, {
  at,
  lat: 47.62,
  lon: -122.35,
  heard: [],
  heardDevices: [],
}), corridor)
assert.equal(observeSite(corridor, {
  at,
  lat: 47.7,
  lon: -122.35,
  heard: [{ bssid: 'aa:bb:cc:dd:ee:01', ssid: 'Office', security: 'open' }],
  heardDevices: [],
}), corridor)

assert.equal(asSiteDraft({ name: '  ', boundary: office.boundary, claims: [] }), null)
assert.equal(asSiteDraft({
  name: 'Lab',
  boundary: { kind: 'radius', lat: 10, lon: 10, radiusM: 10 },
  claims: [],
}), null)
assert.equal(asSiteDraft({
  name: 'Lab',
  boundary: office.boundary,
  claims: [{ ssid: 'Lab', bssid: 'aa:bb:cc:dd:ee:01', baseline: 'wpa2' }],
})?.claims.length, 1)

function minutesLater(minutes: number): string {
  return new Date(Date.parse(at) + minutes * 60 * 1000).toISOString()
}

function visit(site: SiteRecord, minutes: number, heard: HeardBeacon[]): SiteRecord {
  return observeSite(site, {
    at: minutesLater(minutes),
    lat: 47.62,
    lon: -122.35,
    heard,
    heardDevices: [],
  })
}

const claimed = visit(office, 0, [{ bssid: 'aa:bb:cc:dd:ee:01', ssid: 'Office', security: 'wpa2', channel: 6 }])
const claimedRadio = claimed.radios.find((radio) => radio.bssid === 'aa:bb:cc:dd:ee:01')
assert.equal(claimedRadio?.firstSeen, at)
assert.equal(claimedRadio?.lastSeen, at)
assert.equal(claimedRadio?.baselineChannel, 6)
assert.equal(claimed.events.some((event) => event.kind === 'channel'), false)
assert.equal(reviewSiteEvents(claimed, null).some((event) => event.bssid === 'aa:bb:cc:dd:ee:01' && event.kind === 'arrived'), false)

const stayed = visit(claimed, 10, [{ bssid: 'aa:bb:cc:dd:ee:02', ssid: 'Office', security: 'wpa3' }])
assert.equal(stayed.radios.find((radio) => radio.bssid === 'aa:bb:cc:dd:ee:01')?.departedAt, null)
assert.equal(stayed.radios.find((radio) => radio.bssid === 'aa:bb:cc:dd:ee:01')?.misses, 0)

const strangerHeard = [
  { bssid: 'b0:11:22:33:44:55', ssid: 'Office', security: 'open' as const, channel: 1 },
  { bssid: 'aa:bb:cc:dd:ee:11', ssid: 'Guest', security: 'wpa2' as const, channel: 11 },
]
const strangerOnce = visit(office, 0, strangerHeard)
assert.equal(strangerOnce.events.some((event) => event.kind === 'evil_twin'), false)
assert.equal(strangerOnce.events.some((event) => event.kind === 'open'), false)
assert.equal(reviewSiteEvents(strangerOnce, null).some((event) => event.kind === 'arrived' && event.bssid === 'aa:bb:cc:dd:ee:11'), true)
const stranger = visit(strangerOnce, 1, strangerHeard)
const twin = stranger.events.find((event) => event.kind === 'evil_twin')
assert.equal(twin?.severity, 'critical')
assert.equal(twin?.bssid, 'b0:11:22:33:44:55')
assert.equal(stranger.events.some((event) => event.kind === 'evil_twin' && event.bssid === 'aa:bb:cc:dd:ee:11'), false)
assert.equal(stranger.events.some((event) => event.kind === 'open' && event.bssid === 'b0:11:22:33:44:55'), true)

const hidden = visit(office, 0, [{ bssid: 'aa:bb:cc:dd:ee:12', ssid: '', security: 'wpa2' }])
assert.equal(hidden.events.some((event) => event.kind === 'evil_twin'), false)

const named = visit({
  ...office,
  claims: [{ ssid: 'Lobby', bssid: null, baseline: 'wpa2' }],
}, 0, [{ bssid: 'aa:bb:cc:dd:ee:20', ssid: 'Lobby', security: 'wpa2' }])
assert.equal(named.events.some((event) => event.kind === 'evil_twin'), false)
assert.equal(named.events.some((event) => event.kind === 'arrived'), true)

const shifted = visit(claimed, 10, [{ bssid: 'aa:bb:cc:dd:ee:01', ssid: 'Office', security: 'wpa2', channel: 11 }])
assert.equal(shifted.events.some((event) => event.kind === 'channel' && event.bssid === 'aa:bb:cc:dd:ee:01'), true)
const held = visit(shifted, 12, [{ bssid: 'aa:bb:cc:dd:ee:01', ssid: 'Office', security: 'wpa2', channel: 11 }])
assert.equal(held.events.filter((event) => event.kind === 'channel').length, 1)
assert.equal(held.events.some((event) => event.kind === 'unstable'), false)
const hopped = visit(held, 14, [{ bssid: 'aa:bb:cc:dd:ee:01', ssid: 'Office', security: 'wpa2', channel: 6 }])
const unstable = hopped.events.find((event) => event.kind === 'unstable')
assert.equal(unstable?.severity, 'critical')
assert.match(unstable?.detail ?? '', /heard on a new channel again this walk/)
assert.equal(hopped.events.filter((event) => event.kind === 'channel').length, 1)

const weaker = visit(claimed, 10, [{ bssid: 'aa:bb:cc:dd:ee:01', ssid: 'Office', security: 'wpa', channel: 6 }])
assert.equal(weaker.events.some((event) => event.severity === 'critical'), false)
assert.equal(siteDiff(weaker).securityChanges.length, 1)

const opened = visit(claimed, 10, [{ bssid: 'aa:bb:cc:dd:ee:01', ssid: 'Office', security: 'open', channel: 6 }])
assert.equal(opened.events.some((event) => event.kind === 'open' && event.severity === 'critical'), true)
const secured = visit(opened, 12, [{ bssid: 'aa:bb:cc:dd:ee:01', ssid: 'Office', security: 'wpa2', channel: 6 }])
assert.equal(secured.radios.find((radio) => radio.bssid === 'aa:bb:cc:dd:ee:01')?.alerts.some((alert) => alert.kind === 'open'), false)
const reopened = visit(secured, 14, [{ bssid: 'aa:bb:cc:dd:ee:01', ssid: 'Office', security: 'wep', channel: 6 }])
assert.equal(reopened.events.filter((event) => event.kind === 'wep').length, 1)

let presence = visit(office, 0, [{ bssid: 'aa:bb:cc:dd:ee:01', ssid: 'Office', security: 'wpa2', channel: 6 }])
presence = visit(presence, 31, [])
presence = visit(presence, 62, [])
assert.equal(presence.radios.find((radio) => radio.bssid === 'aa:bb:cc:dd:ee:01')?.departedAt, null)
assert.equal(presence.radios.find((radio) => radio.bssid === 'aa:bb:cc:dd:ee:01')?.misses, 1)
presence = visit(presence, 93, [])
const left = presence.radios.find((radio) => radio.bssid === 'aa:bb:cc:dd:ee:01')
assert.equal(left?.departedAt, at)
assert.equal(presence.events.some((event) => event.kind === 'departed' && event.bssid === 'aa:bb:cc:dd:ee:01'), true)
assert.equal(reviewSiteEvents(presence, null).some((event) => event.kind === 'departed'), true)

let alone = visit(office, 0, [{ bssid: 'aa:bb:cc:dd:ee:01', ssid: 'Office', security: 'wpa2', channel: 6 }])
alone = visit(alone, 31, [{ bssid: 'aa:bb:cc:dd:ee:11', ssid: 'Guest', security: 'wpa2', channel: 11 }])
alone = visit(alone, 62, [{ bssid: 'aa:bb:cc:dd:ee:11', ssid: 'Guest', security: 'wpa2', channel: 11 }])
assert.equal(alone.radios.find((radio) => radio.bssid === 'aa:bb:cc:dd:ee:01')?.misses, 1)
assert.equal(alone.events.some((event) => event.kind === 'interference'), false)
alone = visit(alone, 93, [{ bssid: 'aa:bb:cc:dd:ee:11', ssid: 'Guest', security: 'wpa2', channel: 11 }])
assert.equal(alone.radios.find((radio) => radio.bssid === 'aa:bb:cc:dd:ee:01')?.departedAt, at)

let shared = visit(office, 0, [
  { bssid: 'aa:bb:cc:dd:ee:01', ssid: 'Office', security: 'wpa2', channel: 6 },
  { bssid: 'aa:bb:cc:dd:ee:11', ssid: 'Guest', security: 'wpa2', channel: 6 },
])
shared = visit(shared, 31, [{ bssid: 'aa:bb:cc:dd:ee:21', ssid: 'Cafe', security: 'wpa2', channel: 11 }])
shared = visit(shared, 62, [{ bssid: 'aa:bb:cc:dd:ee:21', ssid: 'Cafe', security: 'wpa2', channel: 11 }])
const blocked = shared.events.find((event) => event.kind === 'interference')
assert.equal(blocked?.severity, 'review')
assert.match(blocked?.detail ?? '', /channel 6/)
assert.match(blocked?.detail ?? '', /other channels were heard/)
assert.equal(shared.radios.find((radio) => radio.bssid === 'aa:bb:cc:dd:ee:01')?.departedAt, null)
assert.equal(shared.radios.find((radio) => radio.bssid === 'aa:bb:cc:dd:ee:01')?.misses, 0)
assert.equal(reviewSiteEvents(shared, null).some((event) => event.kind === 'interference'), true)
shared = visit(shared, 93, [{ bssid: 'aa:bb:cc:dd:ee:21', ssid: 'Cafe', security: 'wpa2', channel: 11 }])
assert.equal(shared.events.filter((event) => event.kind === 'interference').length, 1)
assert.equal(shared.radios.find((radio) => radio.bssid === 'aa:bb:cc:dd:ee:01')?.departedAt, null)

const returned = visit(presence, 124, [{ bssid: 'aa:bb:cc:dd:ee:01', ssid: 'Office', security: 'wpa2', channel: 6 }])
const back = returned.radios.find((radio) => radio.bssid === 'aa:bb:cc:dd:ee:01')
assert.equal(back?.departedAt, null)
assert.equal(back?.firstSeen, at)
assert.equal(returned.events.some((event) => event.kind === 'arrived' && event.detail === 'Heard again after leaving'), true)
assert.equal(reviewSiteEvents(returned, null).some((event) => event.detail === 'Heard again after leaving'), true)

let neighbor = visit(office, 0, [{ bssid: 'aa:bb:cc:dd:ee:11', ssid: 'Guest', security: 'wpa2' }])
neighbor = visit(neighbor, 31, [])
neighbor = visit(neighbor, 62, [])
neighbor = visit(neighbor, 93, [])
assert.equal(neighbor.events.some((event) => event.kind === 'departed'), true)
assert.equal(reviewSiteEvents(neighbor, null).some((event) => event.kind === 'departed'), false)

const parsed = asStoredSite('site-1', { name: office.name, boundary: office.boundary, claims: office.claims, lastWalk: null })
assert.deepEqual(parsed?.radios, [])
assert.deepEqual(parsed?.events, [])
const roundTrip = asStoredSite(stranger.id, JSON.parse(JSON.stringify(stranger)) as unknown)
assert.equal(roundTrip?.events.some((event) => event.kind === 'evil_twin'), true)

let guest = visit(office, 0, [{ bssid: 'aa:bb:cc:dd:ee:11', ssid: 'Guest', security: 'wpa2', channel: 11, rssi: -70 }])
assert.equal(guest.events.some((event) => event.kind === 'unclaimed'), false)
guest = observeSite(guest, {
  at: minutesLater(10),
  lat: 47.6204,
  lon: -122.3496,
  heard: [{ bssid: 'aa:bb:cc:dd:ee:11', ssid: 'Guest', security: 'wpa2', channel: 6, rssi: -40 }],
  heardDevices: [],
})
assert.equal(guest.events.some((event) => event.kind === 'unclaimed' && event.severity === 'critical' && event.ssid === 'Guest'), true)
const moved = guest.events.find((event) => event.kind === 'channel' && event.bssid === 'aa:bb:cc:dd:ee:11')
assert.equal(moved?.severity, 'review')
assert.equal(reviewSiteEvents(guest, null).some((event) => event.kind === 'channel' && event.severity === 'review'), true)
const guestRadio = guest.radios.find((radio) => radio.bssid === 'aa:bb:cc:dd:ee:11')
assert.ok(guestRadio?.area)
assert.equal((guestRadio?.samples ?? []).length, 2)
const kept = asStoredSite(guest.id, JSON.parse(JSON.stringify(guest)) as unknown)
assert.equal(kept?.radios.find((radio) => radio.bssid === 'aa:bb:cc:dd:ee:11')?.area?.radiusM, guestRadio?.area?.radiusM)

const cafeOnce = visit(office, 0, [{ bssid: 'aa:bb:cc:dd:ee:21', ssid: 'Cafe', security: 'open', channel: 1 }])
assert.equal(cafeOnce.events.some((event) => event.kind === 'open_network'), false)
const cafe = visit(cafeOnce, 1, [{ bssid: 'aa:bb:cc:dd:ee:21', ssid: 'Cafe', security: 'open', channel: 1 }])
assert.equal(cafe.events.some((event) => event.kind === 'open_network' && event.severity === 'critical'), true)
assert.equal(cafe.events.some((event) => event.kind === 'open' && event.bssid === 'aa:bb:cc:dd:ee:21'), false)

function namedWalk(ssid: string, startedAt: string): SiteWalk {
  return {
    startedAt,
    walkedAt: startedAt,
    heard: [{ bssid: 'aa:bb:cc:dd:ee:30', ssid, security: 'wpa2' }],
    heardDevices: [],
  }
}

const guestOften = [
  namedWalk('Guest', '2026-11-01T00:00:00.000Z'),
  namedWalk('Guest', '2026-11-02T00:00:00.000Z'),
  namedWalk('Other', '2026-11-03T00:00:00.000Z'),
]
assert.equal(familiarSsid(guestOften, 'Guest'), true)
assert.equal(familiarSsid([
  namedWalk('Guest', '2026-11-01T00:00:00.000Z'),
  namedWalk('Other', '2026-11-02T00:00:00.000Z'),
], 'Guest'), false)
assert.equal(familiarSsid(guestOften, ''), false)

const quietGuest = observeSite(office, {
  at,
  lat: 47.62,
  lon: -122.35,
  heard: [{ bssid: 'aa:bb:cc:dd:ee:40', ssid: 'Guest', security: 'wpa2' }],
  heardDevices: [],
}, guestOften)
assert.equal(quietGuest.events.some((event) => event.kind === 'unclaimed'), false)

const halfOnce = observeSite(office, {
  at,
  lat: 47.62,
  lon: -122.35,
  heard: [{ bssid: 'aa:bb:cc:dd:ee:41', ssid: 'Guest', security: 'wpa2' }],
  heardDevices: [],
}, [
  namedWalk('Guest', '2026-11-01T00:00:00.000Z'),
  namedWalk('Other', '2026-11-02T00:00:00.000Z'),
])
assert.equal(halfOnce.events.some((event) => event.kind === 'unclaimed'), false)
const halfGuest = observeSite(halfOnce, {
  at: minutesLater(1),
  lat: 47.62,
  lon: -122.35,
  heard: [{ bssid: 'aa:bb:cc:dd:ee:41', ssid: 'Guest', security: 'wpa2' }],
  heardDevices: [],
}, [
  namedWalk('Guest', '2026-11-01T00:00:00.000Z'),
  namedWalk('Other', '2026-11-02T00:00:00.000Z'),
])
assert.equal(halfGuest.events.some((event) => event.kind === 'unclaimed' && event.ssid === 'Guest'), true)

const quietCafe = observeSite(office, {
  at,
  lat: 47.62,
  lon: -122.35,
  heard: [{ bssid: 'aa:bb:cc:dd:ee:21', ssid: 'Cafe', security: 'open', channel: 1 }],
  heardDevices: [],
}, [
  namedWalk('Cafe', '2026-11-01T00:00:00.000Z'),
  namedWalk('Cafe', '2026-11-02T00:00:00.000Z'),
  namedWalk('Other', '2026-11-03T00:00:00.000Z'),
])
assert.equal(quietCafe.events.some((event) => event.kind === 'open_network'), false)
assert.equal(quietCafe.events.some((event) => event.kind === 'unclaimed'), false)

const officeWalks = [1, 2, 3].map((day) => namedWalk('Office', `2026-11-0${day}T00:00:00.000Z`))
const familiarOnce = observeSite(office, {
  at,
  lat: 47.62,
  lon: -122.35,
  heard: [{ bssid: 'aa:bb:cc:dd:ee:99', ssid: 'Office', security: 'open', channel: 1 }],
  heardDevices: [],
}, officeWalks)
assert.equal(familiarOnce.events.some((event) => event.kind === 'evil_twin'), false)
const familiarTwin = observeSite(familiarOnce, {
  at: minutesLater(1),
  lat: 47.62,
  lon: -122.35,
  heard: [{ bssid: 'aa:bb:cc:dd:ee:99', ssid: 'Office', security: 'open', channel: 1 }],
  heardDevices: [],
}, officeWalks)
assert.equal(familiarTwin.events.some((event) => event.kind === 'evil_twin'), true)
assert.equal(familiarTwin.events.some((event) => event.kind === 'open' && event.severity === 'critical'), true)
assert.equal(familiarTwin.events.some((event) => event.kind === 'unclaimed'), false)

const extending = {
  ...office,
  lastWalk: { startedAt: at, walkedAt: at, heard: [], heardDevices: [] },
}
assert.deepEqual(walksBeforeSighting(extending, minutesLater(10), [
  { startedAt: at },
  { startedAt: '2026-11-01T00:00:00.000Z' },
]).map((walk) => walk.startedAt), ['2026-11-01T00:00:00.000Z'])
assert.equal(walksBeforeSighting(office, at, officeWalks).length, officeWalks.length)

assert.equal(arrivalNotice({
  ssids: ['Office'],
  bssids: ['aa:bb:cc:dd:ee:99'],
  sites: [office],
  walksBySite: new Map([[office.id, officeWalks]]),
  lat: 47.62,
  lon: -122.35,
})?.kind, 'evil_twin')
assert.equal(arrivalNotice({
  ssids: ['Guest'],
  bssids: ['aa:bb:cc:dd:ee:40'],
  sites: [office],
  walksBySite: new Map([[office.id, guestOften]]),
  lat: 47.62,
  lon: -122.35,
}), null)
assert.equal(arrivalNotice({
  ssids: ['Stranger'],
  bssids: ['aa:bb:cc:dd:ee:55'],
  sites: [office],
  walksBySite: new Map([[office.id, guestOften]]),
  lat: 47.62,
  lon: -122.35,
})?.kind, 'new')
assert.equal(arrivalNotice({
  ssids: [''],
  bssids: ['aa:bb:cc:dd:ee:56'],
  sites: [office],
  walksBySite: new Map(),
  lat: 47.62,
  lon: -122.35,
}), null)
assert.equal(arrivalNotice({
  ssids: ['Stranger'],
  bssids: ['aa:bb:cc:dd:ee:55'],
  sites: [office],
  walksBySite: new Map(),
  lat: 48,
  lon: -122.35,
}), null)

const rohanClaim: SiteRecord = {
  ...office,
  claims: [{ ssid: 'Routers of Rohan', bssid: 'fa:d0:0e:b4:d9:51', baseline: 'wpa3' }],
}
const rohan = visit(rohanClaim, 0, [
  { bssid: 'fa:d0:0e:b4:d9:51', ssid: 'Routers of Rohan', security: 'wpa3', channel: 6 },
  { bssid: 'fa:d0:0e:bb:d9:52', ssid: 'Routers of Rohan', security: 'owe', channel: 44 },
])
assert.equal(rohan.events.some((event) => event.kind === 'evil_twin'), false)
assert.equal(rohan.events.some((event) => event.kind === 'unclaimed'), false)
assert.equal(rohan.events.filter((event) => event.kind === 'arrived').length, 1)
assert.equal(rohan.radios.length, 2)
assert.equal(rohan.events.some((event) => event.kind === 'channel'), false)

const openOnce = visit(rohanClaim, 0, [
  { bssid: 'fa:d0:0e:bb:d9:52', ssid: 'Routers of Rohan', security: 'open', channel: 44 },
])
assert.equal(openOnce.events.some((event) => event.kind === 'open'), false)
const openBand = visit(openOnce, 1, [
  { bssid: 'fa:d0:0e:bb:d9:52', ssid: 'Routers of Rohan', security: 'open', channel: 44 },
])
assert.equal(openBand.events.some((event) => event.kind === 'evil_twin'), false)
assert.equal(openBand.events.some((event) => event.kind === 'unclaimed'), false)
assert.equal(openBand.events.some((event) => event.kind === 'open' && event.bssid === 'fa:d0:0e:bb:d9:52'), true)

const both = visit(office, 0, [
  { bssid: 'fa:d0:0e:b4:d9:51', ssid: 'Neighbor', security: 'wpa2', channel: 6 },
  { bssid: 'fa:d0:0e:bb:d9:52', ssid: 'Neighbor', security: 'wpa2', channel: 44 },
])
assert.equal(both.events.filter((event) => event.kind === 'arrived').length, 1)
assert.equal(both.events.filter((event) => event.kind === 'unclaimed').length, 0)
assert.equal(both.radios.length, 2)
const secondLater = visit(both, 10, [
  { bssid: 'fa:d0:0e:bb:d9:52', ssid: 'Neighbor', security: 'wpa2', channel: 44 },
])
assert.equal(secondLater.events.filter((event) => event.kind === 'arrived').length, 1)
assert.equal(secondLater.events.filter((event) => event.kind === 'unclaimed').length, 1)

const otherOnce = visit(rohanClaim, 0, [
  { bssid: 'f2:d0:0e:b4:d9:51', ssid: 'xfinitywifi', security: 'open', channel: 6 },
])
assert.equal(otherOnce.events.some((event) => event.kind === 'open_network'), false)
const otherName = visit(otherOnce, 1, [
  { bssid: 'f2:d0:0e:b4:d9:51', ssid: 'xfinitywifi', security: 'open', channel: 6 },
])
assert.equal(otherName.events.some((event) => event.kind === 'unclaimed' && event.ssid === 'xfinitywifi'), true)
assert.equal(otherName.events.some((event) => event.kind === 'open_network'), true)
assert.equal(otherName.events.some((event) => event.kind === 'evil_twin'), false)

let cafeReturn = visit(office, 0, [{ bssid: 'de:ad:be:ef:00:21', ssid: 'Lobby Open', security: 'open', channel: 1 }])
assert.equal(cafeReturn.events.filter((event) => event.kind === 'open_network').length, 0)
cafeReturn = visit(cafeReturn, 31, [])
cafeReturn = visit(cafeReturn, 62, [])
cafeReturn = visit(cafeReturn, 93, [])
const cafeBack = visit(cafeReturn, 124, [{ bssid: 'de:ad:be:ef:00:21', ssid: 'Lobby Open', security: 'open', channel: 1 }])
assert.equal(cafeBack.events.filter((event) => event.kind === 'open_network').length, 0)
assert.equal(cafeBack.events.some((event) => event.detail === 'Heard again after leaving'), false)
assert.equal(cafeBack.radios.find((radio) => radio.bssid === 'de:ad:be:ef:00:21')?.departedAt, null)
const cafeStays = visit(cafeBack, 130, [{ bssid: 'de:ad:be:ef:00:21', ssid: 'Lobby Open', security: 'open', channel: 1 }])
assert.equal(cafeStays.events.filter((event) => event.kind === 'open_network').length, 0)
assert.equal(cafeStays.events.filter((event) => event.kind === 'unclaimed').length, 0)

let channelReturn = visit(office, 0, [{ bssid: 'aa:bb:cc:dd:ee:01', ssid: 'Office', security: 'wpa2', channel: 6 }])
channelReturn = visit(channelReturn, 31, [])
channelReturn = visit(channelReturn, 62, [])
channelReturn = visit(channelReturn, 93, [])
const channelBack = visit(channelReturn, 124, [{ bssid: 'aa:bb:cc:dd:ee:01', ssid: 'Office', security: 'wpa2', channel: 11 }])
assert.equal(channelBack.events.filter((event) => event.kind === 'channel' && event.bssid === 'aa:bb:cc:dd:ee:01').length, 1)
assert.equal(channelBack.events.find((event) => event.kind === 'channel')?.severity, 'critical')

let openReturn = visit(office, 0, [{ bssid: 'aa:bb:cc:dd:ee:01', ssid: 'Office', security: 'wpa2', channel: 6 }])
openReturn = visit(openReturn, 31, [])
openReturn = visit(openReturn, 62, [])
openReturn = visit(openReturn, 93, [])
openReturn = visit(openReturn, 124, [{ bssid: 'aa:bb:cc:dd:ee:01', ssid: 'Office', security: 'open', channel: 6 }])
assert.equal(openReturn.events.filter((event) => event.kind === 'open').length, 0)
const storedReturn = asStoredSite(openReturn.id, JSON.parse(JSON.stringify(openReturn)) as unknown)
assert.equal(storedReturn?.radios.find((radio) => radio.bssid === 'aa:bb:cc:dd:ee:01')?.heldSecurity, 'wpa2')
const openStays = visit(storedReturn ?? openReturn, 130, [{ bssid: 'aa:bb:cc:dd:ee:01', ssid: 'Office', security: 'open', channel: 6 }])
assert.equal(openStays.events.filter((event) => event.kind === 'open').length, 1)
assert.equal(openStays.events.find((event) => event.kind === 'open')?.severity, 'critical')

const knownNeighbor: SiteRecord = {
  ...office,
  radios: [{
    bssid: 'fa:d0:0e:b4:d9:51',
    ssid: 'Neighbor',
    channel: 6,
    security: 'wpa2',
    firstSeen: at,
    lastSeen: at,
    baselineChannel: 6,
    misses: 0,
    departedAt: null,
    alerts: [],
  }],
}
assert.equal(arrivalNotice({
  ssids: ['Neighbor'],
  bssids: ['fa:d0:0e:bb:d9:52'],
  sites: [knownNeighbor],
  walksBySite: new Map(),
  lat: 47.62,
  lon: -122.35,
}), null)
assert.equal(arrivalNotice({
  ssids: ['Neighbor'],
  bssids: ['fa:d0:0e:b4:d9:51'],
  sites: [knownNeighbor],
  walksBySite: new Map(),
  lat: 47.62,
  lon: -122.35,
}), null)
assert.equal(arrivalNotice({
  ssids: ['Office'],
  bssids: ['b0:11:22:33:44:55'],
  sites: [knownNeighbor],
  walksBySite: new Map(),
  lat: 47.62,
  lon: -122.35,
})?.kind, 'evil_twin')

const joined = joinedSiteDraft({
  ssid: ' Cafe ',
  bssid: 'AA:BB:CC:DD:EE:01',
  ap: { lat: 47.62, lon: -122.35 },
  device: { lat: 47.62, lon: -122.35 },
  baseline: 'wpa2',
})
assert.equal(joined?.name, 'Cafe')
assert.equal(joined?.claims[0]?.bssid, 'aa:bb:cc:dd:ee:01')
assert.equal(joined?.boundary.kind === 'radius' ? joined.boundary.radiusM : 0, 150)
assert.ok(joinedSiteRadiusM({ lat: 47.62, lon: -122.35 }, { lat: 47.62, lon: -122.34 }) > 150)
assert.equal(joinedSiteDraft({
  ssid: '   ',
  bssid: 'aa:bb:cc:dd:ee:01',
  ap: { lat: 47.62, lon: -122.35 },
  device: { lat: 47.62, lon: -122.35 },
  baseline: 'wpa2',
})?.name, 'Hidden network')
assert.equal(joined?.address, undefined)
assert.equal(asSiteDraft({
  name: 'Lab',
  boundary: office.boundary,
  claims: [],
}, { requireFloor: true }), null)
assert.equal(asSiteDraft({
  name: 'Lab',
  boundary: office.boundary,
  claims: [],
  floor: 1.5,
}), null)
assert.equal(asSiteDraft({
  name: 'Lab',
  boundary: office.boundary,
  claims: [],
  floor: 0,
}), null)
assert.equal(parseSiteFloor('4'), 4)
assert.equal(asSiteDraft({
  name: 'Lab',
  boundary: office.boundary,
  claims: [],
  floor: 4,
})?.floor, 4)
assert.equal(asStoredSite('old', {
  name: 'Old',
  boundary: office.boundary,
  claims: [],
})?.floor, undefined)
assert.equal(asStoredSite('old', {
  name: 'Old',
  boundary: office.boundary,
  claims: [],
  floor: 4,
})?.floor, 4)
assert.equal(asStoredSite('old', {
  name: 'Old',
  boundary: office.boundary,
  claims: [],
  floor: 'second',
}), null)

const typedAddress = {
  kind: 'apartment',
  street: '  15 South Ulster ',
  unit: '4B',
  city: 'Tulsa',
  region: 'Oklahoma',
  postal: '74103-1234',
}
const apartmentWithoutUnit = asSiteDraft({
  name: 'Lab',
  boundary: office.boundary,
  claims: [],
  address: { ...typedAddress, unit: undefined },
})
assert.equal(apartmentWithoutUnit?.address?.kind, 'apartment')
assert.equal(apartmentWithoutUnit?.address?.unit, undefined)
assert.equal(apartmentWithoutUnit?.address?.city, 'Tulsa')
assert.equal(asSiteDraft({
  name: 'Lab',
  boundary: office.boundary,
  claims: [],
  address: { kind: 'house', street: '15 South Ulster', unit: '4B', city: 'Tulsa', region: 'OK', postal: '74103' },
}), null)
assert.equal(asSiteDraft({
  name: 'Lab',
  boundary: office.boundary,
  claims: [],
  address: { kind: 'house', street: '15 South Ulster', city: 'Tulsa', region: 'OK', postal: 'nope' },
}), null)
assert.equal(asSiteDraft({
  name: 'Lab',
  boundary: office.boundary,
  claims: [],
}, { requireAddress: true }), null)
const parsedAddress = asSiteAddress(typedAddress)
assert.equal(parsedAddress?.postal, '74103')
assert.equal(parsedAddress?.region, 'OK')
assert.equal(parsedAddress?.unit, '4B')
assert.equal(parsedAddress?.street, '15 South Ulster')
const locality = asSiteAddress({ kind: 'house', city: ' Tulsa ', region: 'Oklahoma', postal: '74103-1234' })
assert.equal(locality?.street, undefined)
assert.equal(locality?.city, 'Tulsa')
assert.equal(locality?.region, 'OK')
assert.equal(locality?.postal, '74103')
if (!locality) throw new Error('city address was rejected')
assert.equal(siteAddressLabel(locality), 'House. Tulsa, OK 74103')
assert.equal(asSiteDraft({
  name: 'Lab',
  boundary: office.boundary,
  claims: [],
  address: { kind: 'house', city: 'Tulsa', region: 'OK', postal: '74103' },
}, { requireAddress: true })?.address?.street, undefined)
assert.equal(asSiteAddress({ kind: 'house', street: '   ', city: 'Tulsa', region: 'OK', postal: '74103' })?.street, undefined)
assert.equal(asSiteAddress({ kind: 'house', street: '=1 Main', city: 'Tulsa', region: 'OK', postal: '74103' }), null)
assert.equal(asSiteAddress({ kind: 'apartment', unit: '4B', city: 'Tulsa', region: 'OK', postal: '74103' })?.unit, '4B')
assert.equal(asSiteAddress({ kind: 'apartment', unit: '=4B', city: 'Tulsa', region: 'OK', postal: '74103' }), null)
assert.equal(siteAddressLabel({ kind: 'apartment', unit: '4B', city: 'Tulsa', region: 'OK', postal: '74103' }), 'Apartment. 4B, Tulsa, OK 74103')
assert.equal(siteAddressLabel({ kind: 'apartment', city: 'Tulsa', region: 'OK', postal: '74103' }), 'Apartment. Tulsa, OK 74103')
const place = { city: 'Tulsa', region: 'OK', postal: '74103', unit: '4B' }
const localityQueries = businessQueries(place)
assert.deepEqual(localityQueries, [
  'Tulsa, OK 74103 businesses',
  'Tulsa, OK 74103 nearby businesses',
])
assert.equal(localityQueries.join(' ').includes('4B'), false)
assert.equal(addressSearchLine({ city: 'Tulsa', region: 'OK', postal: '74103', street: '   ' }), 'Tulsa, OK 74103')
assert.doesNotThrow(() => assertAddressQueries(place, localityQueries))
assert.equal(addressSearchLine({ street: '15 South Ulster', city: 'Tulsa', region: 'OK', postal: '74103' }), '15 South Ulster, Tulsa, OK 74103')
assert.equal(asSiteDraft({
  name: 'Lab',
  boundary: office.boundary,
  claims: [],
  address: typedAddress,
})?.address?.kind, 'apartment')
assert.equal(asStoredSite('old', {
  name: 'Old',
  boundary: office.boundary,
  claims: [],
  address: typedAddress,
})?.address?.postal, '74103')
assert.equal(asStoredSite('old', {
  name: 'Old',
  boundary: office.boundary,
  claims: [],
  address: { kind: 'house', street: '=1 Main', city: 'Tulsa', region: 'OK', postal: '74103' },
}), null)
assert.equal(sitePostalProblem(
  { region: 'OK', postal: '73118' },
  { countryCode: 'US', state: 'Oklahoma', postalCode: '73118-1234' },
), null)
assert.equal(sitePostalProblem(
  { region: 'OK', postal: '73118' },
  { countryCode: 'US', state: 'Texas', postalCode: '73118' },
), 'state')
assert.equal(sitePostalProblem(
  { region: 'OK', postal: '73118' },
  { countryCode: 'US', state: 'Oklahoma', postalCode: '73119' },
), 'zip')
assert.equal(sitePostalProblem(
  { region: 'OK', postal: '73118' },
  { countryCode: 'FR', state: 'Oklahoma', postalCode: '73118' },
), 'country')
assert.equal(sitePostalProblem({ region: 'OK', postal: '73118' }, null), 'unavailable')
assert.equal(sitePostalProblem(
  { region: 'CO', postal: '80113' },
  { countryCode: 'US', state: 'Colorado', postalCode: '80110', areaPostalCode: '80113' },
), null)
assert.equal(sitePostalProblem(
  { region: 'CO', postal: '80110' },
  { countryCode: 'US', state: 'Colorado', postalCode: '80110', areaPostalCode: '80113' },
), null)
assert.equal(sitePostalProblem(
  { region: 'CO', postal: '80111' },
  { countryCode: 'US', state: 'Colorado', postalCode: '80110', areaPostalCode: '80113' },
), 'zip')
assert.deepEqual(sitePostalFound({ state: 'Colorado', postalCode: '80110', areaPostalCode: '80113' }), { region: 'CO', postal: '80113' })
assert.deepEqual(sitePostalFound({ state: 'Colorado', postalCode: '80110' }), { region: 'CO', postal: '80110' })
assert.equal(sitePostalProblemMessage('zip', { postal: '80110' }), 'This pin is in 80110. Move the pin or use 80110.')
assert.equal(sitePostalProblemMessage('state', { region: 'CO' }), 'This pin is in CO. Move the pin or use CO.')
assert.equal(sitePostalProblemMessage('zip', { postal: 'Main 80110' }), 'That ZIP is not the ZIP at this pin. Move the pin or correct the ZIP.')

const home = { lat: 47.62, lon: -122.35 }
const wing = [
  latLonFromEastNorth(home.lat, home.lon, 0, 0),
  latLonFromEastNorth(home.lat, home.lon, 20, 0),
  latLonFromEastNorth(home.lat, home.lon, 20, 10),
  latLonFromEastNorth(home.lat, home.lon, 0, 10),
]
assert.equal(siteRadiusFromBuilding(home, wing, [home]), MIN_SITE_RADIUS_M)
const far = latLonFromEastNorth(home.lat, home.lon, 400, 0)
assert.ok(siteRadiusFromBuilding(home, [far], [far]) > 150)
assert.ok(siteRadiusFromBuilding(home, [far], [far]) < 500)

assert.equal(bssidMayTakePlace('AA:BB:CC:DD:EE:01', office.claims, null), true)
assert.equal(bssidMayTakePlace('aa:bb:cc:dd:ee:99', office.claims, 'aa:bb:cc:dd:ee:99'), true)
assert.equal(bssidMayTakePlace('aa:bb:cc:dd:ee:99', office.claims, null), false)
assert.equal(bssidMayTakePlace('not-a-radio', office.claims, 'not-a-radio'), false)

let loggedSite: SiteRecord = {
  ...office,
  claims: [],
  events: [],
  radios: [],
  lastWalk: null,
}
const logged: string[] = []
for (let index = 1; index <= 201; index += 1) {
  const next = observeSite(loggedSite, {
    at: new Date(Date.parse('2026-11-24T18:00:00.000Z') + index * 1000).toISOString(),
    lat: 47.62,
    lon: -122.35,
    heard: [{ bssid: loggedBssid(index), ssid: `Guest ${index}`, security: 'wpa2' }],
    heardDevices: [],
  })
  for (const event of freshSiteEvents(loggedSite, next)) logged.push(event.bssid)
  loggedSite = next
}
assert.equal(loggedSite.events.length, 200)
assert.equal(loggedSite.events.some((event) => event.bssid === loggedBssid(1)), false)
assert.equal(logged.includes(loggedBssid(1)), true)
assert.equal(logged.length, 201)

const burst = takePushedEvents(() => observeSite({
  ...office,
  claims: [],
  events: [],
  radios: [],
  lastWalk: null,
}, {
  at: '2026-11-24T18:00:00.000Z',
  lat: 47.62,
  lon: -122.35,
  heard: Array.from({ length: 201 }, (_, index) => ({ bssid: loggedBssid(index + 1), ssid: `Guest ${index}`, security: 'wpa2' as const })),
  heardDevices: [],
}))
assert.equal(burst.value.events.length, 200)
assert.equal(burst.events.length, 201)
assert.equal(burst.value.events.some((event) => event.bssid === loggedBssid(1)), false)
assert.equal(burst.events.some((event) => event.bssid === loggedBssid(1)), true)

const fingerSite: SiteRecord = {
  ...office,
  claims: [{ ssid: 'Office', bssid: 'aa:bb:cc:dd:ee:01', baseline: 'wpa2', capabilities: 'WPA2', vendorOuis: ['aa:bb:cc'] }],
}
let finger = observeSite(fingerSite, {
  at: minutesLater(0),
  lat: 47.62,
  lon: -122.35,
  heard: [{ bssid: 'aa:bb:cc:dd:ee:01', ssid: 'Office', security: 'wpa2', channel: 6, capabilities: 'WPA2', vendorOuis: ['aa:bb:cc'] }],
  heardDevices: [],
})
assert.equal(finger.events.some((event) => event.kind === 'fingerprint'), false)
finger = observeSite(finger, {
  at: minutesLater(2),
  lat: 47.62,
  lon: -122.35,
  heard: [{ bssid: 'aa:bb:cc:dd:ee:01', ssid: 'Office', security: 'wpa2', channel: 6, capabilities: 'WPA2 WPA3', vendorOuis: ['aa:bb:cc'] }],
  heardDevices: [],
})
const fingerEvent = finger.events.find((event) => event.kind === 'fingerprint')
assert.equal(fingerEvent?.severity, 'review')
assert.match(fingerEvent?.detail ?? '', /stored fingerprint/)
assert.match(fingerEvent?.detail ?? '', /did not join the radio/)
assert.match(fingerEvent?.detail ?? '', /did not test the password/)
assert.equal(reviewSiteEvents(finger, null).some((event) => event.kind === 'fingerprint'), true)
const fingerHeld = observeSite(finger, {
  at: minutesLater(4),
  lat: 47.62,
  lon: -122.35,
  heard: [{ bssid: 'aa:bb:cc:dd:ee:01', ssid: 'Office', security: 'wpa2', channel: 6, capabilities: 'WPA2 WPA3', vendorOuis: ['aa:bb:cc'] }],
  heardDevices: [],
})
assert.equal(fingerHeld.events.filter((event) => event.kind === 'fingerprint').length, 1)

let fingerReturn = observeSite(fingerSite, {
  at: minutesLater(0),
  lat: 47.62,
  lon: -122.35,
  heard: [{ bssid: 'aa:bb:cc:dd:ee:01', ssid: 'Office', security: 'wpa2', channel: 6, capabilities: 'WPA2', vendorOuis: ['aa:bb:cc'] }],
  heardDevices: [],
})
fingerReturn = visit(fingerReturn, 31, [])
fingerReturn = visit(fingerReturn, 62, [])
fingerReturn = visit(fingerReturn, 93, [])
fingerReturn = observeSite(fingerReturn, {
  at: minutesLater(124),
  lat: 47.62,
  lon: -122.35,
  heard: [{ bssid: 'aa:bb:cc:dd:ee:01', ssid: 'Office', security: 'wpa2', channel: 6, capabilities: 'WPA2 WPA3', vendorOuis: ['aa:bb:cc'] }],
  heardDevices: [],
})
assert.equal(fingerReturn.events.some((event) => event.kind === 'fingerprint'), false)
fingerReturn = observeSite(fingerReturn, {
  at: minutesLater(130),
  lat: 47.62,
  lon: -122.35,
  heard: [{ bssid: 'aa:bb:cc:dd:ee:01', ssid: 'Office', security: 'wpa2', channel: 6, capabilities: 'WPA2 WPA3', vendorOuis: ['aa:bb:cc'] }],
  heardDevices: [],
})
assert.equal(fingerReturn.events.filter((event) => event.kind === 'fingerprint').length, 1)
assert.equal(fingerReturn.events.some((event) => event.kind === 'evil_twin'), false)

let learned = observeSite(office, {
  at: minutesLater(0),
  lat: 47.62,
  lon: -122.35,
  heard: [{ bssid: 'aa:bb:cc:dd:ee:01', ssid: 'Office', security: 'wpa2', channel: 6, capabilities: 'WPA2', vendorOuis: ['00:11:22'] }],
  heardDevices: [],
})
assert.equal(learned.radios.find((radio) => radio.bssid === 'aa:bb:cc:dd:ee:01')?.fingerprint?.vendorOuis?.[0], '00:11:22')
learned = observeSite(learned, {
  at: minutesLater(2),
  lat: 47.62,
  lon: -122.35,
  heard: [{ bssid: 'aa:bb:cc:dd:ee:01', ssid: 'Office', security: 'wpa2', channel: 6, capabilities: 'WPA2', vendorOuis: ['00:11:22'] }],
  heardDevices: [],
})
assert.equal(learned.events.some((event) => event.kind === 'fingerprint'), false)
learned = observeSite(learned, {
  at: minutesLater(4),
  lat: 47.62,
  lon: -122.35,
  heard: [{ bssid: 'aa:bb:cc:dd:ee:01', ssid: 'Office', security: 'wpa2', channel: 6, capabilities: 'WPA2', vendorOuis: ['00:11:33'] }],
  heardDevices: [],
})
assert.equal(learned.events.filter((event) => event.kind === 'fingerprint').length, 1)

const lockSite: SiteRecord = {
  ...office,
  advertiserClaims: [{ name: 'Lock', address: 'aa:bb:cc:dd:ee:10', random: false, serviceUuids: [] }],
}
const copied = observeSite(lockSite, {
  at: minutesLater(0),
  lat: 47.62,
  lon: -122.35,
  heard: [],
  heardDevices: [{ address: 'aa:bb:cc:dd:ee:99', name: 'Lock', addressType: 'public' }],
})
const copiedEvent = copied.events.find((event) => event.kind === 'copied_name')
assert.equal(copiedEvent?.severity, 'review')
assert.match(copiedEvent?.detail ?? '', /copied name/)
assert.match(copiedEvent?.detail ?? '', /not proof of the device/)
const ownedOnly = observeSite(lockSite, {
  at: minutesLater(0),
  lat: 47.62,
  lon: -122.35,
  heard: [],
  heardDevices: [{ address: 'aa:bb:cc:dd:ee:10', name: 'Lock', addressType: 'public' }],
})
assert.equal(ownedOnly.events.some((event) => event.kind === 'copied_name'), false)
const phoneSite: SiteRecord = {
  ...office,
  advertiserClaims: [{ name: 'Phone', address: null, random: true, serviceUuids: [] }],
}
const rotating = observeSite(phoneSite, {
  at: minutesLater(0),
  lat: 47.62,
  lon: -122.35,
  heard: [],
  heardDevices: [{ address: 'bb:bb:cc:dd:ee:01', name: 'Phone', addressType: 'random' }],
})
assert.equal(rotating.events.some((event) => event.kind === 'copied_name'), false)
const twoNames = observeSite(phoneSite, {
  at: minutesLater(0),
  lat: 47.62,
  lon: -122.35,
  heard: [],
  heardDevices: [
    { address: 'bb:bb:cc:dd:ee:01', name: 'Phone', addressType: 'random' },
    { address: 'bb:bb:cc:dd:ee:02', name: 'Phone', addressType: 'random' },
  ],
})
assert.match(twoNames.events.find((event) => event.kind === 'copied_name')?.detail ?? '', /more than one advertiser/)
assert.match(twoNames.events.find((event) => event.kind === 'copied_name')?.detail ?? '', /not proof of the device/)

const loud = (bssid: string, ssid: string) => ({ bssid, ssid, security: 'wpa2' as const, channel: 6, rssi: -40, band: '2.4' })
const loudNoise = { noiseDbm: -70, band: '2.4' as const, channel: 6 }
let jammed = observeSite(office, {
  at: minutesLater(0),
  lat: 47.62,
  lon: -122.35,
  heard: [loud('aa:bb:cc:dd:ee:01', 'Office'), loud('aa:bb:cc:dd:ee:02', 'Office')],
  heardDevices: [{ address: '11:22:33:44:55:66', name: 'Badge' }],
  noise: loudNoise,
})
assert.equal(jammed.events.some((event) => event.kind === 'jam'), false)
jammed = observeSite(jammed, {
  at: minutesLater(2),
  lat: 47.62,
  lon: -122.35,
  heard: [],
  heardDevices: [],
  noise: loudNoise,
})
const jamEvent = jammed.events.find((event) => event.kind === 'jam')
assert.equal(jamEvent?.severity, 'review')
assert.match(jamEvent?.detail ?? '', /Noise -70 dBm/)
assert.match(jamEvent?.detail ?? '', /microwave/)
assert.match(jamEvent?.detail ?? '', /Badge/)
assert.equal((jamEvent?.detail ?? '').includes('jammer'), false)
assert.equal(jammed.events.some((event) => event.kind === 'interference'), false)
assert.equal(reviewSiteEvents(jammed, null).some((event) => event.kind === 'jam'), true)
const jamHeld = observeSite(jammed, {
  at: minutesLater(4),
  lat: 47.62,
  lon: -122.35,
  heard: [],
  heardDevices: [],
  noise: loudNoise,
})
assert.equal(jamHeld.events.filter((event) => event.kind === 'jam').length, 1)

let oneDown = observeSite(office, {
  at: minutesLater(0),
  lat: 47.62,
  lon: -122.35,
  heard: [loud('aa:bb:cc:dd:ee:01', 'Office'), loud('aa:bb:cc:dd:ee:02', 'Office')],
  heardDevices: [],
  noise: loudNoise,
})
oneDown = observeSite(oneDown, {
  at: minutesLater(2),
  lat: 47.62,
  lon: -122.35,
  heard: [loud('aa:bb:cc:dd:ee:01', 'Office')],
  heardDevices: [],
  noise: loudNoise,
})
assert.equal(oneDown.events.some((event) => event.kind === 'jam'), false)

let silent = observeSite(office, {
  at: minutesLater(0),
  lat: 47.62,
  lon: -122.35,
  heard: [loud('aa:bb:cc:dd:ee:01', 'Office'), loud('aa:bb:cc:dd:ee:02', 'Office')],
  heardDevices: [],
})
silent = observeSite(silent, {
  at: minutesLater(2),
  lat: 47.62,
  lon: -122.35,
  heard: [],
  heardDevices: [],
})
assert.equal(silent.events.some((event) => event.kind === 'jam'), false)

let otherBand = observeSite(office, {
  at: minutesLater(0),
  lat: 47.62,
  lon: -122.35,
  heard: [loud('aa:bb:cc:dd:ee:01', 'Office'), loud('aa:bb:cc:dd:ee:02', 'Office')],
  heardDevices: [{ address: '11:22:33:44:55:66', name: 'Badge' }],
  noise: { noiseDbm: -70, band: '5', channel: 36 },
})
otherBand = observeSite(otherBand, {
  at: minutesLater(2),
  lat: 47.62,
  lon: -122.35,
  heard: [],
  heardDevices: [],
  noise: { noiseDbm: -70, band: '5', channel: 36 },
})
assert.equal(otherBand.events.some((event) => event.kind === 'jam'), false)

let quiet = observeSite(office, {
  at: minutesLater(0),
  lat: 47.62,
  lon: -122.35,
  heard: [loud('aa:bb:cc:dd:ee:01', 'Office'), loud('aa:bb:cc:dd:ee:02', 'Office')],
  heardDevices: [],
  noise: { noiseDbm: -95, band: '2.4', channel: 6 },
})
assert.equal(quiet.walkNoiseDbm, -95)
quiet = observeSite(quiet, {
  at: minutesLater(31),
  lat: 47.62,
  lon: -122.35,
  heard: [loud('aa:bb:cc:dd:ee:01', 'Office'), loud('aa:bb:cc:dd:ee:02', 'Office')],
  heardDevices: [],
  noise: { noiseDbm: -91, band: '2.4', channel: 6 },
})
assert.equal(quiet.noiseBaselineDbm, -95)
assert.equal(quiet.events.some((event) => event.kind === 'jam'), false)
quiet = observeSite(quiet, {
  at: minutesLater(33),
  lat: 47.62,
  lon: -122.35,
  heard: [],
  heardDevices: [],
  noise: { noiseDbm: -91, band: '2.4', channel: 6 },
})
assert.equal(quiet.events.some((event) => event.kind === 'jam'), false)

assert.equal(interfaceNoise({ interfaceNoise: -70, interfaceBand: '2.4', interfaceChannel: 6 })?.channel, 6)
assert.equal(interfaceNoise({ interfaceNoise: 0, interfaceBand: '2.4', interfaceChannel: 6 }), null)
assert.equal(interfaceNoise({ interfaceNoise: -70, interfaceBand: '6', interfaceChannel: 1 }), null)
assert.equal(asClaims([{ ssid: 'Office', bssid: 'aa:bb:cc:dd:ee:01', baseline: 'wpa2', vendorOuis: ['nope'] }]), null)
assert.deepEqual(asClaims([{ ssid: 'Office', bssid: 'aa:bb:cc:dd:ee:01', baseline: 'wpa2', capabilities: 'WPA2', vendorOuis: ['AABBCC'] }])?.[0]?.vendorOuis, ['aa:bb:cc'])
assert.equal(asSiteDraft({
  name: 'Lab',
  boundary: office.boundary,
  claims: [],
  advertiserClaims: [{ name: 'Lock', address: 'aa:bb:cc:dd:ee:10', random: false, serviceUuids: ['not-a-uuid'] }],
}), null)
assert.equal(asSiteDraft({
  name: 'Lab',
  boundary: office.boundary,
  claims: [],
  advertiserClaims: [{ name: 'Lock', address: 'AA:BB:CC:DD:EE:10', random: false, serviceUuids: [] }],
})?.advertiserClaims?.[0]?.address, 'aa:bb:cc:dd:ee:10')
assert.equal(asSiteDraft({ name: 'Lab', boundary: office.boundary, claims: [] })?.advertiserClaims, undefined)
const storedNoise = asStoredSite('site-9', {
  name: 'Office',
  boundary: office.boundary,
  claims: office.claims,
  advertiserClaims: [{ name: 'Lock', address: 'aa:bb:cc:dd:ee:10', random: false, serviceUuids: [] }],
  noiseBaselineDbm: -95,
  jamStreak: 2,
  jamBand: '2.4',
  jamNoted: true,
  lastWalk: null,
})
assert.equal(storedNoise?.advertiserClaims?.[0]?.name, 'Lock')
assert.equal(storedNoise?.noiseBaselineDbm, -95)
assert.equal(storedNoise?.jamStreak, 2)
assert.equal(storedNoise?.jamNoted, true)

const west = { id: '11111111-1111-4111-8111-111111111111', boundary: office.boundary }
const east = { id: '22222222-2222-4222-8222-222222222222', boundary: { kind: 'radius' as const, lat: 47.62, lon: -122.35, radiusM: 500 } }
const here = { lat: 47.6201, lon: -122.3501 }
assert.deepEqual(sitesForSighting([west, east], { ...here, siteId: west.id }).map((site) => site.id), [west.id])
assert.deepEqual(sitesForSighting([west, east], { lat: 0, lon: 0, siteId: west.id }), [])
const elsewhere = { id: '33333333-3333-4333-8333-333333333333', boundary: { kind: 'radius' as const, lat: 10, lon: 10, radiusM: 100 } }
assert.deepEqual(sitesForSighting([west, elsewhere], { ...here, siteId: elsewhere.id }), [])
assert.deepEqual(sitesForSighting([west, east], { ...here, siteId: '33333333-3333-4333-8333-333333333333' }), [])
assert.deepEqual(sitesForSighting([west, east], here), [])
assert.deepEqual(sitesForSighting([west], here).map((site) => site.id), [west.id])
assert.deepEqual(sitesForSighting([west], { lat: 0, lon: 0 }), [])

function priorAdvertiserWalks(devices: SiteWalk['heardDevices'] = [{ address: 'aa:bb:cc:dd:ee:21', name: 'Watch', addressType: 'public' }]): SiteWalk[] {
  return [{
    startedAt: '2026-11-24T16:00:00.000Z',
    walkedAt: '2026-11-24T16:20:00.000Z',
    heard: [],
    heardDevices: devices,
  }]
}

function hearAdvertisers(
  site: SiteRecord,
  minutes: number,
  devices: SiteWalk['heardDevices'],
  walks: SiteWalk[],
  lat = 47.62,
  lon = -122.35,
): SiteRecord {
  return observeSite(site, {
    at: minutesLater(minutes),
    lat,
    lon,
    heard: [],
    heardDevices: devices,
  }, walks)
}

const advertiserWalks = priorAdvertiserWalks()
const headset = [{ address: 'aa:bb:cc:dd:ee:42', name: 'Headset', addressType: 'public' as const }]
let firstAdvertiserWalk = hearAdvertisers(office, 0, headset, [])
firstAdvertiserWalk = hearAdvertisers(firstAdvertiserWalk, 2, headset, [])
assert.equal(firstAdvertiserWalk.events.some((event) => event.kind === 'new_advertiser'), false)

let knownAdvertiser = hearAdvertisers(office, 0, [{ address: 'aa:bb:cc:dd:ee:21', name: 'Watch', addressType: 'public' }], advertiserWalks)
knownAdvertiser = hearAdvertisers(knownAdvertiser, 2, [{ address: 'aa:bb:cc:dd:ee:21', name: 'Watch', addressType: 'public' }], advertiserWalks)
assert.equal(knownAdvertiser.events.some((event) => event.kind === 'new_advertiser'), false)

let freshAdvertiser = hearAdvertisers(office, 0, headset, advertiserWalks)
assert.equal(freshAdvertiser.events.some((event) => event.kind === 'new_advertiser'), false)
assert.equal(newAdvertiserNotices(office, freshAdvertiser).length, 0)
const beforeHeadset = freshAdvertiser
freshAdvertiser = hearAdvertisers(freshAdvertiser, 2, headset, advertiserWalks)
const headsetNotices = newAdvertiserNotices(beforeHeadset, freshAdvertiser)
assert.equal(headsetNotices.length, 1)
assert.equal(headsetNotices[0]?.name, 'Headset')
assert.equal(headsetNotices[0]?.site, 'Office')
const headsetEvent = freshAdvertiser.events.find((event) => event.kind === 'new_advertiser')
assert.equal(headsetEvent?.severity, 'review')
assert.equal(headsetEvent?.detail.includes('aa:bb:cc:dd:ee:42'), false)
assert.match(headsetEvent?.detail ?? '', /Headset is a new Bluetooth advertiser/)
assert.equal(reviewSiteEvents(freshAdvertiser, null).some((event) => event.kind === 'new_advertiser'), true)
const thirdAdvertiser = hearAdvertisers(freshAdvertiser, 4, headset, advertiserWalks)
assert.equal(thirdAdvertiser.events.filter((event) => event.kind === 'new_advertiser').length, 1)
assert.equal(newAdvertiserNotices(freshAdvertiser, thirdAdvertiser).length, 0)

const randomAdvertiser = [{ address: 'bb:bb:cc:dd:ee:42', name: null, addressType: 'random' as const }]
let rotatingAdvertiser = hearAdvertisers(office, 0, randomAdvertiser, advertiserWalks)
rotatingAdvertiser = hearAdvertisers(rotatingAdvertiser, 2, randomAdvertiser, advertiserWalks)
assert.equal(rotatingAdvertiser.events.some((event) => event.kind === 'new_advertiser'), false)

const claimedAdvertiserSite: SiteRecord = {
  ...office,
  advertiserClaims: [{ name: 'Lock', address: 'aa:bb:cc:dd:ee:10', random: false, serviceUuids: [] }],
}
const ownedAdvertiser = [{ address: 'aa:bb:cc:dd:ee:10', name: 'Lock', addressType: 'public' as const }]
let claimedAdvertiser = hearAdvertisers(claimedAdvertiserSite, 0, ownedAdvertiser, advertiserWalks)
claimedAdvertiser = hearAdvertisers(claimedAdvertiser, 2, ownedAdvertiser, advertiserWalks)
assert.equal(claimedAdvertiser.events.some((event) => event.kind === 'new_advertiser'), false)
const copiedAdvertiser = [{ address: 'aa:bb:cc:dd:ee:99', name: 'Lock', addressType: 'public' as const }]
let copiedAdvertiserSite = hearAdvertisers(claimedAdvertiserSite, 0, copiedAdvertiser, advertiserWalks)
copiedAdvertiserSite = hearAdvertisers(copiedAdvertiserSite, 2, copiedAdvertiser, advertiserWalks)
assert.equal(copiedAdvertiserSite.events.some((event) => event.kind === 'copied_name'), true)
assert.equal(copiedAdvertiserSite.events.some((event) => event.kind === 'new_advertiser'), false)

const unnamedAdvertiser = [{ address: 'aa:bb:cc:dd:ee:55', name: null, addressType: 'public' as const }]
let unnamedSite = hearAdvertisers(office, 0, unnamedAdvertiser, advertiserWalks)
unnamedSite = hearAdvertisers(unnamedSite, 2, unnamedAdvertiser, advertiserWalks)
const unnamedEvent = unnamedSite.events.find((event) => event.kind === 'new_advertiser')
assert.equal(unnamedEvent?.ssid, '')
assert.equal(unnamedEvent?.detail, 'A new unnamed Bluetooth advertiser was heard at this site')
assert.equal(unnamedEvent?.detail.includes('aa:bb:cc:dd:ee:55'), false)
assert.equal(newAdvertiserNotices(office, unnamedSite)[0]?.name, '')

let outsideAdvertiser = hearAdvertisers(office, 0, headset, advertiserWalks, 10, 10)
outsideAdvertiser = hearAdvertisers(outsideAdvertiser, 2, headset, advertiserWalks, 10, 10)
assert.equal(outsideAdvertiser.events.some((event) => event.kind === 'new_advertiser'), false)

const badge = [{ address: 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee', name: 'Badge', addressType: 'random' as const }]
let badgeSite = hearAdvertisers(office, 0, badge, advertiserWalks)
badgeSite = hearAdvertisers(badgeSite, 2, badge, advertiserWalks)
const storedBadge = asStoredSite(badgeSite.id, JSON.parse(JSON.stringify(badgeSite)))
assert.equal(storedBadge?.events.some((event) => event.kind === 'new_advertiser' && event.ssid === 'Badge'), true)
assert.equal(storedBadge?.events.find((event) => event.kind === 'new_advertiser')?.detail.includes('aaaaaaaa-bbbb'), false)

function loggedBssid(index: number): string {
  const hex = index.toString(16).padStart(4, '0')
  return `02:11:${hex.slice(0, 2)}:${hex.slice(2, 4)}:00:01`
}

const grouped: HeardBeacon[] = [
  { bssid: 'aa:bb:cc:dd:ee:01', ssid: 'Home', security: 'wpa3' },
  { bssid: 'aa:bb:cc:dd:ee:02', ssid: 'Home', security: 'wpa2' },
  { bssid: 'aa:bb:cc:dd:ee:03', ssid: 'Cafe', security: 'open' },
  { bssid: 'aa:bb:cc:dd:ee:06', ssid: 'Cafe', security: 'wpa2' },
  { bssid: 'aa:bb:cc:dd:ee:04', ssid: '', security: 'wpa2' },
  { bssid: 'aa:bb:cc:dd:ee:05', ssid: '', security: 'owe' },
]
const nameGroups = groupByNetworkName(grouped, (beacon) => beacon.security)
assert.deepEqual(nameGroups.map((group) => group.ssid || group.items[0]?.bssid), [
  'Cafe',
  'aa:bb:cc:dd:ee:05',
  'aa:bb:cc:dd:ee:04',
  'Home',
])
assert.equal(nameGroups[0]?.items.length, 2)
assert.equal(nameGroups.filter((group) => group.ssid === '').length, 2)

console.log('site checks passed')
