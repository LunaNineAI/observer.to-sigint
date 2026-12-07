import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { postalCellKey } from '../../shared/postal.js'
import { asSiteDraft, type SiteRecord } from '../../shared/sites.js'
import type { PlaceParts } from './geocode.js'
import { ApiError, apiErrorResponse } from './http.js'
import { assertSitePostal, freshSitePlace } from './sitePostal.js'

const boundary = { kind: 'radius' as const, lat: 36.15, lon: -95.99, radiusM: 150 }
const address = {
  kind: 'house' as const,
  street: '1 Main Street',
  city: 'Tulsa',
  region: 'OK',
  postal: '74103',
}
const draft = asSiteDraft({ name: 'Home', boundary, claims: [], address })
const plain = asSiteDraft({ name: 'Home', boundary, claims: [] })
if (!draft || !plain) throw new Error('fixture draft was rejected')

const tulsa: PlaceParts = { postalCode: '74103-0001', city: 'Tulsa', state: 'Oklahoma', countryCode: 'US' }

let calls = 0
let seen: { lat: number; lon: number } | null = null
await assertSitePostal(draft, null, async (lat, lon) => {
  calls += 1
  seen = { lat, lon }
  return tulsa
})
assert.equal(calls, 1)
assert.deepEqual(seen, { lat: boundary.lat, lon: boundary.lon })

calls = 0
await assertSitePostal(plain, null, async () => {
  calls += 1
  return null
})
assert.equal(calls, 0)

const existing: SiteRecord = {
  id: 'site-address',
  ...plain,
  address,
  lastWalk: null,
  radios: [],
  events: [],
}
calls = 0
await assertSitePostal(plain, existing, async () => {
  calls += 1
  return null
})
assert.equal(calls, 0)

const wider = asSiteDraft({ name: 'Home', boundary: { ...boundary, radiusM: 200 }, claims: [] })
if (!wider) throw new Error('wider draft was rejected')
calls = 0
await assertSitePostal(wider, existing, async () => {
  calls += 1
  return tulsa
})
assert.equal(calls, 1)

const moved = asSiteDraft({ name: 'Home', boundary: { ...boundary, lat: 40.7 }, claims: [] })
if (!moved) throw new Error('moved draft was rejected')
await assert.rejects(
  () => assertSitePostal(moved, existing, async () => ({ postalCode: '10001', city: 'New York', state: 'New York', countryCode: 'US' })),
  (error: unknown) => error instanceof ApiError && error.status === 400 && error.message === 'This pin is in NY. Move the pin or use NY.' && error.details?.region === 'NY' && error.details.postal == null,
)

await assert.rejects(
  () => assertSitePostal(draft, null, async () => ({ postalCode: '74104', city: 'Tulsa', state: 'Oklahoma', countryCode: 'US' })),
  (error: unknown) => error instanceof ApiError && error.status === 400 && error.message === 'This pin is in 74104. Move the pin or use 74104.' && error.details?.postal === '74104',
)

await assertSitePostal(draft, null, async () => ({ postalCode: '74104', areaPostalCode: '74103', city: 'Tulsa', state: 'Oklahoma', countryCode: 'US' }))
await assertSitePostal(draft, null, async () => ({ postalCode: '74103', areaPostalCode: '74104', city: 'Tulsa', state: 'Oklahoma', countryCode: 'US' }))

const cachedCell = postalCellKey(boundary.lat, boundary.lon)
const cachedPlace: PlaceParts & { areaPostalCode: string } = {
  postalCode: '74104',
  areaPostalCode: '74104',
  city: 'Tulsa',
  state: 'Oklahoma',
  countryCode: 'US',
}
const cachedDraft = asSiteDraft({
  name: 'Home',
  boundary,
  claims: [],
  address: { ...address, postal: cachedPlace.postalCode },
})
if (!cachedDraft) throw new Error('cached draft was rejected')
let liveCalls = 0
await assert.rejects(
  () => assertSitePostal(cachedDraft, null, (lat, lon) => freshSitePlace(lat, lon, async () => {
    liveCalls += 1
    assert.equal(postalCellKey(lat, lon), cachedCell)
    assert.equal(cachedPlace.postalCode, '74104')
    return { postalCode: '74103', areaPostalCode: '74103', city: 'Tulsa', state: 'Oklahoma', countryCode: 'US' }
  })),
  (error: unknown) => error instanceof ApiError && error.status === 400 && error.details?.postal === '74103' && error.message === 'This pin is in 74103. Move the pin or use 74103.',
)
assert.equal(liveCalls, 1)

const reported = apiErrorResponse(new ApiError(400, 'This pin is in 74104. Move the pin or use 74104.', { postal: '74104 Main Street', region: 'Oklahoma' }))
assert.deepEqual(reported, { status: 400, body: { error: 'This pin is in 74104. Move the pin or use 74104.', region: 'OK' } })
const zipOnly = apiErrorResponse(new ApiError(400, 'This pin is in 74104. Move the pin or use 74104.', { postal: '74104-9999', region: 'not a state' }))
assert.deepEqual(zipOnly, { status: 400, body: { error: 'This pin is in 74104. Move the pin or use 74104.', postal: '74104' } })

const route = readFileSync(new URL('./index.ts', import.meta.url), 'utf8')
assert.match(route, /assertSitePostal\(draft, null, \(lat, lon\) => freshSitePlace\(lat, lon, lookupSitePlace\)\)/)
assert.match(route, /assertSitePostal\(draft, existing, \(lat, lon\) => freshSitePlace\(lat, lon, lookupSitePlace\)\)/)
assert.equal(route.includes('cachedPlaceParts'), false)
assert.equal(route.includes('lookupPlaceParts'), false)

await assert.rejects(
  () => assertSitePostal(draft, null, async () => {
    throw new Error('https://geocoding.geo.census.gov/geocoder?lat=36.15&street=1+Main')
  }),
  (error: unknown) => error instanceof ApiError && error.status === 400 && error.message === 'The ZIP could not be checked against this pin. Try again.',
)
