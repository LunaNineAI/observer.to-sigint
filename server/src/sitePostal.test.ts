import assert from 'node:assert/strict'
import { asSiteDraft, type SiteRecord } from '../../shared/sites.js'
import type { PlaceParts } from './geocode.js'
import { ApiError } from './http.js'
import { assertSitePostal } from './sitePostal.js'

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
  (error: unknown) => error instanceof ApiError && error.status === 400 && error.message === 'That state is not the state at this pin.',
)

await assert.rejects(
  () => assertSitePostal(draft, null, async () => ({ postalCode: '74104', city: 'Tulsa', state: 'Oklahoma', countryCode: 'US' })),
  (error: unknown) => error instanceof ApiError && error.status === 400 && error.message.startsWith('That ZIP is not the ZIP'),
)

await assert.rejects(
  () => assertSitePostal(draft, null, async () => {
    throw new Error('https://nominatim.example/reverse?lat=36.15&street=1+Main')
  }),
  (error: unknown) => error instanceof ApiError && error.status === 400 && error.message === 'The ZIP could not be checked against this pin. Try again.',
)
