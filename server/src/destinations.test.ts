import assert from 'node:assert/strict'
import { createHmac } from 'node:crypto'
import { destinationBody, postDestination, publicHttpsTarget } from './destinations.js'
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

// A destination is fetched by the server, so it cannot be a way into the host's
// own network or a redirect chain the target check never saw.
assert.equal(publicHttpsTarget('https://hooks.slack.com/services/T/B/x'), true)
assert.equal(publicHttpsTarget('https://example.com/hook'), true)
assert.equal(publicHttpsTarget('https://[2606:4700::1111]/hook'), true)

for (const blocked of [
  'http://example.com/hook',
  'https://localhost/hook',
  'https://api.localhost/hook',
  'https://printer.local/hook',
  'https://127.0.0.1/hook',
  'https://127.1.2.3/hook',
  'https://0.0.0.0/hook',
  'https://10.0.0.5/hook',
  'https://172.16.4.4/hook',
  'https://192.168.1.1/hook',
  'https://100.64.0.1/hook',
  'https://169.254.169.254/latest/meta-data/',
  'https://metadata.google.internal/hook',
  'https://[::1]/hook',
  'https://2130706433/hook',
  'https://0x7f000001/hook',
  'https://017700000001/hook',
  'https://127.1/hook',
  'https://[::ffff:7f00:1]/hook',
  'https://[::ffff:127.0.0.1]/hook',
  'https://[fd00::1]/hook',
  'https://[fe80::1]/hook',
  'https://user:pass@example.com/hook',
  'not a url',
]) {
  assert.equal(publicHttpsTarget(blocked), false, `${blocked} is refused`)
}

let refused = false
await postDestination(
  { id: 'd1', kind: 'generic', target: 'https://169.254.169.254/latest/meta-data/', secret: 's' },
  notice,
  async () => new Response('', { status: 200 }),
).catch(() => { refused = true })
assert.equal(refused, true, 'a stored private target is not fetched')

assert.equal(inviteAllowed(1, 1), false)
assert.equal(inviteAllowed(2, 1), true)
assert.equal(planFromPrice('price_legacy', { STRIPE_PRICE_ID: 'price_legacy', STRIPE_PRO_PRICE_ID: 'price_pro', STRIPE_TEAM_PRICE_ID: 'price_team' }), 'pro')
assert.equal(planFromPrice('price_team', { STRIPE_PRICE_ID: 'price_legacy', STRIPE_PRO_PRICE_ID: 'price_pro', STRIPE_TEAM_PRICE_ID: 'price_team' }), 'team')

console.log('destination checks passed')
