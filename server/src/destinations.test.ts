import assert from 'node:assert/strict'
import { createHmac } from 'node:crypto'
import { destinationBody } from './destinations.js'
import { inviteAllowed, planFromPrice } from '../../shared/plans.js'

const notice = {
  site: 'Harbor Annex',
  kind: 'unclaimed',
  detail: 'Guest is not on the claim list',
  bssid: 'aa:bb:cc:dd:ee:09',
  at: '2026-11-28T00:00:00.000Z',
}

const slack = destinationBody('slack', 'https://hooks.slack.com/services/T/B/x', 'unused', notice)
assert.match(slack.body, /Harbor Annex/)
assert.equal(slack.url, 'https://hooks.slack.com/services/T/B/x')

const teams = destinationBody('teams', 'https://example.webhook.office.com/hook', 'unused', notice)
assert.match(teams.body, /Guest is not on the claim list/)

const pager = destinationBody('pagerduty', 'routing-key', 'unused', notice)
assert.equal(pager.url, 'https://events.pagerduty.com/v2/enqueue')
assert.match(pager.body, /routing-key/)
assert.match(pager.body, /unclaimed/)

const generic = destinationBody('generic', 'https://example.com/hook', 'secret', notice)
const signature = createHmac('sha256', 'secret').update(generic.body).digest('hex')
assert.equal(generic.headers['X-Observer-Signature'], `sha256=${signature}`)
assert.match(generic.body, /aa:bb:cc:dd:ee:09/)

assert.equal(inviteAllowed(1, 1), false)
assert.equal(inviteAllowed(2, 1), true)
assert.equal(planFromPrice('price_legacy', { STRIPE_PRICE_ID: 'price_legacy', STRIPE_PRO_PRICE_ID: 'price_pro', STRIPE_TEAM_PRICE_ID: 'price_team' }), 'pro')
assert.equal(planFromPrice('price_team', { STRIPE_PRICE_ID: 'price_legacy', STRIPE_PRO_PRICE_ID: 'price_pro', STRIPE_TEAM_PRICE_ID: 'price_team' }), 'team')

console.log('destination checks passed')
