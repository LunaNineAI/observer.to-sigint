import assert from 'node:assert/strict'
import Stripe from 'stripe'
import { clientIp } from './clientIp.js'
import { acceptWebhook, effectFromEvent, startCheckout, type BillingEffect } from './billing.js'
import { ApiError } from './http.js'
import type { Store } from './store.js'

const secret = 'whsec_test_secret'
process.env.STRIPE_SECRET_KEY ??= 'sk_test_observer'
process.env.STRIPE_WEBHOOK_SECRET ??= secret

function event(type: string, object: Record<string, unknown>) {
  return { type, data: { object } }
}

const active = await effectFromEvent(event('customer.subscription.updated', {
  id: 'sub_123',
  customer: 'cus_123',
  status: 'active',
  items: { data: [{ current_period_end: 1_800_000_000 }] },
}), { chargeContext: async () => ({ customerId: null, subscriptionId: null }) })
assert.equal(active?.status, 'active')
assert.equal(active?.customerId, 'cus_123')
assert.equal(active?.subscriptionId, 'sub_123')
assert.equal(active?.currentPeriodEnd?.toISOString(), new Date(1_800_000_000 * 1000).toISOString())

const removed = await effectFromEvent(event('customer.subscription.deleted', {
  id: 'sub_123',
  customer: { id: 'cus_123' },
  status: 'canceled',
}), { chargeContext: async () => ({ customerId: null, subscriptionId: null }) })
assert.equal(removed?.status, 'canceled')
assert.equal(removed?.customerId, 'cus_123')

const paid = await effectFromEvent(event('invoice.paid', {
  customer: 'cus_123',
  parent: { subscription_details: { subscription: 'sub_123' } },
}), { chargeContext: async () => ({ customerId: null, subscriptionId: null }) })
assert.equal(paid?.status, 'active')
assert.equal(paid?.subscriptionId, 'sub_123')

const failed = await effectFromEvent(event('invoice.payment_failed', {
  customer: 'cus_123',
  subscription: 'sub_123',
}), { chargeContext: async () => ({ customerId: null, subscriptionId: null }) })
assert.equal(failed?.status, 'past_due')

const checkout = await effectFromEvent(event('checkout.session.completed', {
  mode: 'subscription',
  payment_status: 'paid',
  customer: 'cus_123',
  subscription: 'sub_123',
}), { chargeContext: async () => ({ customerId: null, subscriptionId: null }) })
assert.equal(checkout?.status, 'active')
assert.equal(checkout?.overrideRisk, true)

process.env.STRIPE_TEAM_PRICE_ID = 'price_team'
process.env.STRIPE_PRO_PRICE_ID = 'price_pro'
process.env.STRIPE_PRICE_ID = 'price_legacy'
const teamCheckout = await effectFromEvent(event('checkout.session.completed', {
  mode: 'subscription',
  payment_status: 'paid',
  customer: 'cus_123',
  subscription: 'sub_team',
  metadata: { plan: 'team', seats: '4' },
}), { chargeContext: async () => ({ customerId: null, subscriptionId: null }) })
assert.equal(teamCheckout?.plan, 'team')
assert.equal(teamCheckout?.quantity, 4)
const legacy = await effectFromEvent(event('customer.subscription.updated', {
  id: 'sub_legacy',
  customer: 'cus_123',
  status: 'active',
  items: { data: [{ price: 'price_legacy', quantity: 1, current_period_end: 1_800_000_000 }] },
}), { chargeContext: async () => ({ customerId: null, subscriptionId: null }) })
assert.equal(legacy?.plan, 'pro')

process.env.STRIPE_PRO_LEGACY_PRICE_ID = 'price_pro_old'
process.env.STRIPE_OPERATOR_PRICE_ID = 'price_operator'
process.env.STRIPE_VIEWER_PRICE_ID = 'price_viewer'
const mixed = await effectFromEvent(event('customer.subscription.updated', {
  id: 'sub_pro',
  customer: 'cus_123',
  status: 'active',
  metadata: { plan: 'team', seats: '99' },
  items: {
    data: [
      { price: 'price_pro', quantity: 1, current_period_end: 1_800_000_000 },
      { price: 'price_operator', quantity: 2 },
      { price: { id: 'price_viewer' }, quantity: 4 },
    ],
  },
}), { chargeContext: async () => ({ customerId: null, subscriptionId: null }) })
assert.equal(mixed?.plan, 'pro')
assert.equal(mixed?.quantity, 1)
assert.equal(mixed?.operatorQuantity, 2)
assert.equal(mixed?.viewerAddonQuantity, 4)

const oldPro = await effectFromEvent(event('customer.subscription.updated', {
  id: 'sub_old',
  customer: 'cus_123',
  status: 'active',
  items: { data: [{ price: 'price_pro_old', quantity: 1 }] },
}), { chargeContext: async () => ({ customerId: null, subscriptionId: null }) })
assert.equal(oldPro?.plan, 'pro')
assert.equal(oldPro?.operatorQuantity, 0)
assert.equal(oldPro?.viewerAddonQuantity, 0)

const metadataSeats = await effectFromEvent(event('checkout.session.completed', {
  mode: 'subscription',
  payment_status: 'paid',
  customer: 'cus_123',
  subscription: 'sub_meta',
  metadata: { plan: 'pro', seats: '50' },
}), { chargeContext: async () => ({ customerId: null, subscriptionId: null }) })
assert.equal(metadataSeats?.plan, 'pro')
assert.equal(metadataSeats?.quantity, null)
assert.equal(metadataSeats?.operatorQuantity, null)
assert.equal(metadataSeats?.viewerAddonQuantity, null)

const ignoredMetadata = await effectFromEvent(event('customer.subscription.updated', {
  id: 'sub_meta',
  customer: 'cus_123',
  status: 'active',
  metadata: { plan: 'team', seats: '99' },
  items: { data: [{ current_period_end: 1_800_000_000 }] },
}), { chargeContext: async () => ({ customerId: null, subscriptionId: null }) })
assert.equal(ignoredMetadata?.plan, null)
assert.equal(ignoredMetadata?.quantity, null)
assert.equal(ignoredMetadata?.operatorQuantity, null)

const priorProxy = process.env.TRUST_PROXY
const priorPeers = process.env.TRUST_PROXY_PEERS
delete process.env.TRUST_PROXY
delete process.env.TRUST_PROXY_PEERS
assert.equal(clientIp({
  headers: { 'x-forwarded-for': '203.0.113.9' },
  socket: { remoteAddress: '::ffff:127.0.0.1' },
}), '127.0.0.1')
process.env.TRUST_PROXY = '1'
// A forwarding header from a proxy the deployment did not name is ignored.
assert.equal(clientIp({
  headers: { 'x-forwarded-for': '198.51.100.9, 203.0.113.8' },
  socket: { remoteAddress: '10.0.0.4' },
}), '10.0.0.4')
// The named proxy hop is read from the right, and anything left of it is ignored.
process.env.TRUST_PROXY_PEERS = '10.0.0.4'
assert.equal(clientIp({
  headers: { 'x-forwarded-for': '198.51.100.9, 203.0.113.8' },
  socket: { remoteAddress: '10.0.0.4' },
}), '203.0.113.8')
assert.equal(clientIp({
  headers: { 'x-forwarded-for': '::ffff:198.51.100.4' },
  socket: { remoteAddress: '10.0.0.4' },
}), '198.51.100.4')
// A header the proxy could not fill still leaves the peer as the identity.
assert.equal(clientIp({
  headers: { 'x-forwarded-for': '203.0.113.8, not-an-ip' },
  socket: { remoteAddress: '10.0.0.4' },
}), '10.0.0.4')
assert.equal(clientIp({ headers: {}, socket: { remoteAddress: '10.0.0.4' } }), '10.0.0.4')
// The app's own proxy runs on loopback, so it needs no extra peer list.
process.env.TRUST_PROXY_PEERS = ''
assert.equal(clientIp({
  headers: { 'x-forwarded-for': '198.51.100.9, 203.0.113.8' },
  socket: { remoteAddress: '127.0.0.1' },
}), '203.0.113.8')
if (priorProxy == null) delete process.env.TRUST_PROXY
else process.env.TRUST_PROXY = priorProxy
if (priorPeers == null) delete process.env.TRUST_PROXY_PEERS
else process.env.TRUST_PROXY_PEERS = priorPeers

const unpaid = await effectFromEvent(event('checkout.session.completed', {
  mode: 'subscription',
  payment_status: 'unpaid',
  customer: 'cus_123',
  subscription: 'sub_123',
}), { chargeContext: async () => ({ customerId: null, subscriptionId: null }) })
assert.equal(unpaid, null)

const refunded = await effectFromEvent(event('charge.refunded', {
  customer: 'cus_123',
}), { chargeContext: async () => ({ customerId: null, subscriptionId: null }) })
assert.equal(refunded?.status, 'refunded')

const disputed = await effectFromEvent(event('charge.dispute.created', {
  charge: 'ch_123',
}), {
  chargeContext: async (chargeId) => {
    assert.equal(chargeId, 'ch_123')
    return { customerId: 'cus_123', subscriptionId: 'sub_123' }
  },
})
assert.equal(disputed?.status, 'disputed')
assert.equal(disputed?.subscriptionId, 'sub_123')

const fraud = await effectFromEvent(event('radar.early_fraud_warning.created', {
  charge: { id: 'ch_999' },
}), {
  chargeContext: async () => ({ customerId: 'cus_123', subscriptionId: 'sub_123' }),
})
assert.equal(fraud?.status, 'fraud_warning')

const payload = JSON.stringify({
  id: 'evt_test',
  object: 'event',
  type: 'customer.subscription.updated',
  data: { object: { id: 'sub_123', object: 'subscription', customer: 'cus_123', status: 'active' } },
})
const header = Stripe.webhooks.generateTestHeaderString({ payload, secret })
const applied: BillingEffect[] = []
const store = {
  applySubscription: async (effect: BillingEffect) => {
    applied.push(effect)
    return true
  },
} as unknown as Store
await acceptWebhook(payload, header, store)
assert.equal(applied.length, 1)
assert.equal(applied[0]?.status, 'active')
assert.equal(applied[0]?.customerId, 'cus_123')

await assert.rejects(
  () => acceptWebhook(payload, `${header}tampered`, store),
  (error: unknown) => error instanceof ApiError && error.status === 400,
)

process.env.COMP_EMAILS = 'operator-a@example.com,operator-b@example.com,operator-c@example.com'
for (const email of ['operator-a@example.com', 'Operator-B@example.com', 'operator-c@example.com']) {
  await assert.rejects(
    () => startCheckout(store, { id: 'comp', email }),
    (error: unknown) => error instanceof ApiError && error.status === 403,
  )
}

console.log('billing checks passed')
