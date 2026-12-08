import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import assert from 'node:assert/strict'
import pg from 'pg'
import { updateAddons } from './billing.js'
import { ApiError } from './http.js'
import { readSession, signSession } from './auth.js'
import { clientIpHmac } from './crypto.js'
import { Store } from './store.js'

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
delete process.env.RESEND_API_KEY
process.env.COMP_EMAILS = 'operator-a@example.com'

const store = await Store.connect()
const pool = new pg.Pool({
  connectionString: (process.env.DATABASE_URL ?? '').replace(/([?&])sslmode=[^&]*/g, '$1').replace(/[?&]$/, ''),
  ssl: { ca: readFileSync(process.env.PGSSLROOTCERT!), rejectUnauthorized: true, servername: 'localhost' },
})
await store.migrate()
const stamp = crypto.randomUUID().slice(0, 8)
const created: string[] = []

async function user(name: string): Promise<{ id: string; email: string }> {
  const row = await store.upsertUser(`seats-${stamp}-${name}@example.com`)
  created.push(row.id)
  return row
}

async function activate(
  userId: string,
  plan: 'pro' | 'team',
  quantity: number,
  operators = 0,
  viewers = 0,
): Promise<void> {
  const customerId = `cus_${stamp}_${userId.replace(/-/g, '').slice(0, 8)}`
  await store.saveStripeCustomer(userId, customerId)
  await store.applySubscription({
    customerId,
    subscriptionId: `sub_${stamp}_${userId.replace(/-/g, '').slice(0, 8)}`,
    status: 'active',
    currentPeriodEnd: null,
    overrideRisk: true,
    plan,
    quantity,
    operatorQuantity: operators,
    viewerAddonQuantity: viewers,
  })
}

function rejects(status: number, message: string) {
  return (error: unknown) => error instanceof ApiError && error.status === status && error.message === message
}

async function sessionRow(sessionId: string): Promise<{ ip: string | null; ip_hmac: Buffer | null; revoked_at: Date | null }> {
  const result = await pool.query<{ ip: string | null; ip_hmac: Buffer | null; revoked_at: Date | null }>(
    'SELECT ip, ip_hmac, revoked_at FROM sessions WHERE session_id = $1',
    [sessionId],
  )
  const row = result.rows[0]
  if (!row) throw new Error('session missing')
  return row
}

try {
  const owner = await user('owner')
  await assert.rejects(
    () => updateAddons(store, owner, { operators: 1, viewers: 0 }),
    rejects(402, 'subscription required'),
  )
  await activate(owner.id, 'team', 4)
  await assert.rejects(
    () => updateAddons(store, owner, { operators: 1, viewers: 0 }),
    rejects(409, 'this subscription uses the earlier seat count'),
  )

  const legacy = await user('legacy')
  await activate(legacy.id, 'team', 2)
  const legacyScope = await store.resolveScope(legacy.id, null)
  assert.ok((await store.inviteToWorkspace(legacyScope, `seats-${stamp}-one@example.com`, 'viewer')).length > 20)
  await assert.rejects(
    () => store.inviteToWorkspace(legacyScope, `seats-${stamp}-two@example.com`, 'operator'),
    rejects(409, 'add a seat in the billing portal'),
  )

  await activate(owner.id, 'pro', 1, 0, 0)
  const scope = await store.resolveScope(owner.id, null)
  const invited: { email: string; token: string }[] = []
  for (const name of ['a', 'b', 'c']) {
    const email = `seats-${stamp}-view-${name}@example.com`
    invited.push({ email, token: await store.inviteToWorkspace(scope, email, 'viewer') })
  }
  await assert.rejects(
    () => store.inviteToWorkspace(scope, `seats-${stamp}-view-d@example.com`, 'viewer'),
    rejects(409, 'add a viewer for $10 per month'),
  )
  const open = await store.workspaceRoster(scope)
  assert.equal(open.invites.length, 3)
  assert.equal(await store.cancelWorkspaceInvite(scope, open.invites[0].id), true)
  const extraEmail = `seats-${stamp}-view-d@example.com`
  invited.push({ email: extraEmail, token: await store.inviteToWorkspace(scope, extraEmail, 'viewer') })

  const accepted = []
  for (const invite of invited.slice(1)) {
    const member = await user(invite.email.split('@')[0].replace(`seats-${stamp}-`, ''))
    assert.equal(member.email, invite.email)
    const orgId = await store.acceptWorkspaceInvite(member.id, member.email, invite.token)
    assert.equal(orgId, owner.id)
    accepted.push(member)
  }
  assert.equal(accepted.length, 3)
  await assert.rejects(
    () => store.inviteToWorkspace(scope, `seats-${stamp}-view-e@example.com`, 'viewer'),
    rejects(409, 'add a viewer for $10 per month'),
  )
  await activate(owner.id, 'pro', 1, 0, 1)
  const fifthEmail = `seats-${stamp}-view-e@example.com`
  const fifthToken = await store.inviteToWorkspace(scope, fifthEmail, 'viewer')
  const fifth = await user('view-e')
  assert.equal(await store.acceptWorkspaceInvite(fifth.id, fifth.email, fifthToken), owner.id)
  await activate(owner.id, 'pro', 1, 0, 0)
  const billing = await store.subscriptionFor(owner.id)
  const ordered = await pool.query<{ user_id: string }>(
    `SELECT user_id FROM memberships
     WHERE org_id = $1 AND role = 'viewer'
     ORDER BY created_at, user_id`,
    [owner.id],
  )
  const covered = []
  for (const row of ordered.rows) {
    const memberScope = await store.resolveScope(row.user_id, owner.id)
    covered.push(await store.membershipCovered(memberScope, billing))
  }
  assert.deepEqual(covered, [true, true, true, false])

  await assert.rejects(
    () => store.inviteToWorkspace(scope, `seats-${stamp}-op@example.com`, 'operator'),
    rejects(409, 'add an operator for $25 per month'),
  )
  await activate(owner.id, 'pro', 1, 1, 0)
  const operatorEmail = `seats-${stamp}-op@example.com`
  const operatorToken = await store.inviteToWorkspace(scope, operatorEmail, 'operator')
  await activate(owner.id, 'pro', 1, 0, 0)
  const operator = await user('op')
  await assert.rejects(
    () => store.acceptWorkspaceInvite(operator.id, operator.email, operatorToken),
    rejects(409, 'add an operator for $25 per month'),
  )
  await activate(owner.id, 'pro', 1, 1, 0)
  assert.equal(await store.acceptWorkspaceInvite(operator.id, operator.email, operatorToken), owner.id)
  await assert.rejects(
    () => store.inviteToWorkspace(scope, `seats-${stamp}-op2@example.com`, 'operator'),
    rejects(409, 'add an operator for $25 per month'),
  )
  assert.equal(await store.removeWorkspaceMember(scope, operator.id), true)
  const replaced = await store.inviteToWorkspace(scope, `seats-${stamp}-op2@example.com`, 'operator')
  assert.ok(replaced.length > 20)
  assert.equal(await store.sessionLockRequired(operator.id, operator.email), false)

  await store.confirmTotp(owner.id, 'JBSWY3DPEHPK3PXP')
  await store.confirmTotp(fifth.id, 'JBSWY3DPEHPK3PXP')
  await store.confirmTotp(operator.id, 'JBSWY3DPEHPK3PXP')
  await activate(owner.id, 'pro', 1, 1, 0)
  const rejoined = await user('op2')
  assert.equal(await store.acceptWorkspaceInvite(rejoined.id, rejoined.email, replaced), owner.id)
  await store.confirmTotp(rejoined.id, 'JBSWY3DPEHPK3PXP')
  assert.equal(await store.sessionLockRequired(owner.id, owner.email), true)
  assert.equal(await store.sessionLockRequired(rejoined.id, rejoined.email), true)
  assert.equal(await store.sessionLockRequired(fifth.id, fifth.email), false)
  assert.equal(await store.sessionLockRequired(crypto.randomUUID(), 'operator-a@example.com'), false)

  const firstSession = crypto.randomUUID()
  const secondSession = crypto.randomUUID()
  await store.createSession(owner.id, firstSession, 'web', 'Web', '203.0.113.10', true)
  await store.createSession(owner.id, secondSession, 'web', 'Web', '203.0.113.10', true)
  const firstClaims = await readSession(`Bearer ${await signSession(owner, '1h', firstSession)}`)
  const secondClaims = await readSession(`Bearer ${await signSession(owner, '1h', secondSession)}`)
  assert.equal(await store.sessionAllowed(owner.id, firstClaims?.sid ?? null, firstClaims?.iat ?? null), false)
  assert.equal(await store.sessionAllowed(owner.id, secondClaims?.sid ?? null, secondClaims?.iat ?? null), true)
  assert.equal((await sessionRow(firstSession)).ip, null)
  assert.equal((await sessionRow(firstSession)).ip_hmac, null)
  // The address is kept as an index, never as text.
  assert.equal((await sessionRow(secondSession)).ip, null)
  assert.equal((await sessionRow(secondSession)).ip_hmac?.equals(clientIpHmac('203.0.113.10')), true)
  assert.equal(await store.holdSession(owner.id, secondSession, '203.0.113.10'), 'ok')
  assert.equal(await store.holdSession(owner.id, secondSession, '198.51.100.20'), 'elsewhere')
  assert.equal((await sessionRow(secondSession)).ip, null)
  assert.equal((await sessionRow(secondSession)).ip_hmac, null)
  assert.equal(await store.sessionAllowed(owner.id, secondSession, secondClaims?.iat ?? null), false)

  const blocked = crypto.randomUUID()
  await store.createSession(owner.id, blocked, 'android', 'Android', '203.0.113.10', true)
  assert.equal(await store.holdSession(owner.id, blocked, '198.51.100.20'), 'elsewhere')
  assert.equal((await sessionRow(blocked)).ip, null)
  assert.equal((await sessionRow(blocked)).ip_hmac, null)
  const moving = crypto.randomUUID()
  await store.createSession(owner.id, moving, 'android', 'Android', '203.0.113.10', true)
  const movingClaims = await readSession(`Bearer ${await signSession(owner, '1h', moving)}`)
  assert.equal(await store.holdSession(owner.id, moving, '198.51.100.20', true), 'ok')
  assert.equal((await sessionRow(moving)).ip, null)
  assert.equal((await sessionRow(moving)).ip_hmac?.equals(clientIpHmac('198.51.100.20')), true)
  await pool.query(
    `UPDATE sessions SET last_seen_at = now() - interval '2 hours', paused_at = now() - interval '1 hour' WHERE session_id = $1`,
    [moving],
  )
  assert.equal(await store.sessionAllowed(owner.id, moving, movingClaims?.iat ?? null), true)
  const laptop = crypto.randomUUID()
  await store.createSession(fifth.id, laptop, 'mac', 'Mac', '203.0.113.70', false)
  await pool.query(
    `UPDATE sessions SET last_seen_at = now() - interval '2 hours', paused_at = now() - interval '1 hour' WHERE session_id = $1`,
    [laptop],
  )
  const laptopClaims = await readSession(`Bearer ${await signSession(fifth, '1h', laptop)}`)
  assert.equal(await store.sessionAllowed(fifth.id, laptop, laptopClaims?.iat ?? null), true)

  const viewerA = crypto.randomUUID()
  const viewerB = crypto.randomUUID()
  await store.createSession(fifth.id, viewerA, 'web', 'Web')
  await store.createSession(fifth.id, viewerB, 'mac', 'Mac')
  const viewerClaimsA = await readSession(`Bearer ${await signSession(fifth, '1h', viewerA)}`)
  const viewerClaimsB = await readSession(`Bearer ${await signSession(fifth, '1h', viewerB)}`)
  assert.equal(await store.sessionAllowed(fifth.id, viewerClaimsA?.sid ?? null, viewerClaimsA?.iat ?? null), true)
  assert.equal(await store.sessionAllowed(fifth.id, viewerClaimsB?.sid ?? null, viewerClaimsB?.iat ?? null), true)
  assert.equal((await sessionRow(viewerA)).ip, null)

  const older = crypto.randomUUID()
  const newer = crypto.randomUUID()
  await store.createSession(rejoined.id, older, 'web', 'Web', '203.0.113.40', false)
  await new Promise((resolveDelay) => setTimeout(resolveDelay, 5))
  await store.createSession(rejoined.id, newer, 'mac', 'Mac', '203.0.113.40', false)
  assert.equal(await store.holdSession(rejoined.id, older, '203.0.113.40'), 'elsewhere')
  assert.equal(await store.holdSession(rejoined.id, newer, '198.51.100.41', true), 'ok')
  assert.ok((await sessionRow(older)).revoked_at)
  assert.equal((await sessionRow(newer)).ip, null)
  assert.equal((await sessionRow(newer)).ip_hmac?.equals(clientIpHmac('198.51.100.41')), true)
} finally {
  if (created.length > 0) await pool.query('DELETE FROM users WHERE id = ANY($1::uuid[])', [created])
  await pool.end()
  await store.close()
}

console.log('seat checks passed')
