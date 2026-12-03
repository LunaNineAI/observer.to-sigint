import { createHmac, randomBytes, randomUUID } from 'node:crypto'
import type pg from 'pg'
import { inviteAllowed, seatLimitMessage, viewerCap } from '../../shared/plans.js'
import { appOrigin } from './auth.js'
import { entitledPlan, type Entitlement } from './comp.js'
import { emailHmac, encryptJson, decryptJson, hmacKey } from './crypto.js'
import { ApiError } from './http.js'
import { sendEmail } from './mail.js'

type Db = Pick<pg.Pool | pg.PoolClient, 'query'>
export type OrgRole = 'owner' | 'operator' | 'viewer'
export type OrgKind = 'personal' | 'firm' | 'client'

export interface OrgScope {
  orgId: string
  dataUserId: string
  actorId: string
  billingUserId: string
  role: OrgRole
  kind: OrgKind
  name: string
}

export interface OrgSummary {
  id: string
  name: string
  kind: OrgKind
  role: OrgRole
}

interface OrgRow {
  id: string
  owner_user_id: string
  parent_org_id: string | null
  kind: OrgKind
  name: string
}

function tokenPair(prefix: string): { raw: string; hmac: Buffer } {
  const raw = randomBytes(32).toString('base64url')
  const hmac = createHmac('sha256', hmacKey()).update(`${prefix}:${raw}`).digest()
  return { raw, hmac }
}

async function loadOrg(db: Db, orgId: string): Promise<OrgRow | null> {
  const result = await db.query<OrgRow>(
    'SELECT id, owner_user_id, parent_org_id, kind, name FROM orgs WHERE id = $1',
    [orgId],
  )
  return result.rows[0] ?? null
}

async function membershipRole(db: Db, orgId: string, userId: string): Promise<OrgRole | null> {
  const result = await db.query<{ role: OrgRole }>(
    'SELECT role FROM memberships WHERE org_id = $1 AND user_id = $2',
    [orgId, userId],
  )
  return result.rows[0]?.role ?? null
}

export async function ensurePersonalOrg(db: Db, userId: string): Promise<void> {
  await db.query(
    `INSERT INTO orgs (id, owner_user_id, kind, name)
     VALUES ($1, $1, 'personal', 'Personal')
     ON CONFLICT (id) DO NOTHING`,
    [userId],
  )
  await db.query(
    `INSERT INTO memberships (org_id, user_id, role)
     VALUES ($1, $1, 'owner')
     ON CONFLICT (org_id, user_id) DO NOTHING`,
    [userId],
  )
}

export async function resolveMembership(db: Db, userId: string, requestedOrgId: string | null): Promise<OrgScope> {
  await ensurePersonalOrg(db, userId)
  const orgId = requestedOrgId && requestedOrgId !== userId ? requestedOrgId : userId
  const org = await loadOrg(db, orgId)
  if (!org) throw new ApiError(404, 'workspace not found')
  let role = await membershipRole(db, org.id, userId)
  if (!role && org.owner_user_id === userId) role = 'owner'
  if (!role && org.parent_org_id) role = await membershipRole(db, org.parent_org_id, userId)
  if (!role) throw new ApiError(403, 'workspace is not available')
  let billingUserId = org.owner_user_id
  if (org.kind === 'client' && org.parent_org_id) {
    const parent = await loadOrg(db, org.parent_org_id)
    if (parent) billingUserId = parent.owner_user_id
  }
  return {
    orgId: org.id,
    dataUserId: org.id,
    actorId: userId,
    billingUserId,
    role,
    kind: org.kind,
    name: org.name,
  }
}

export async function listVisibleOrgs(db: Db, userId: string): Promise<OrgSummary[]> {
  await ensurePersonalOrg(db, userId)
  const result = await db.query<OrgSummary & { kind: OrgKind; role: OrgRole }>(
    `SELECT orgs.id, orgs.name, orgs.kind, memberships.role
     FROM memberships
     JOIN orgs ON orgs.id = memberships.org_id
     WHERE memberships.user_id = $1
     ORDER BY orgs.created_at`,
    [userId],
  )
  const seen = new Set(result.rows.map((row) => row.id))
  const summaries: OrgSummary[] = result.rows.map((row) => ({
    id: row.id,
    name: row.name,
    kind: row.kind,
    role: row.role,
  }))
  for (const row of result.rows) {
    if (row.kind === 'client') continue
    const children = await db.query<{ id: string; name: string; kind: OrgKind }>(
      `SELECT id, name, kind FROM orgs WHERE parent_org_id = $1 ORDER BY created_at`,
      [row.id],
    )
    for (const child of children.rows) {
      if (seen.has(child.id)) continue
      seen.add(child.id)
      summaries.push({ id: child.id, name: child.name, kind: child.kind, role: row.role })
    }
  }
  return summaries
}

export async function memberCount(db: Db, orgId: string): Promise<number> {
  const org = await loadOrg(db, orgId)
  const firmId = org?.kind === 'client' && org.parent_org_id ? org.parent_org_id : orgId
  const result = await db.query<{ count: string }>(
    'SELECT count(*)::text AS count FROM memberships WHERE org_id = $1',
    [firmId],
  )
  return Number(result.rows[0]?.count ?? 0)
}

export async function createClientOrg(db: Db, scope: OrgScope, name: string): Promise<OrgSummary> {
  if (scope.role !== 'owner') throw new ApiError(403, 'only the owner can add a client workspace')
  const trimmed = name.trim()
  if (!trimmed || trimmed.length > 80) throw new ApiError(400, 'workspace name is invalid')
  const firmId = scope.kind === 'client' ? (await loadOrg(db, scope.orgId))?.parent_org_id : scope.orgId
  if (!firmId) throw new ApiError(404, 'workspace not found')
  await db.query(`UPDATE orgs SET kind = 'firm' WHERE id = $1 AND kind = 'personal'`, [firmId])
  const id = randomUUID()
  const email = `vault.${id}@users.observer.to`
  const sealed = encryptJson(email)
  await db.query(
    `INSERT INTO users (id, email_hmac, email_payload, email_nonce) VALUES ($1, $2, $3, $4)`,
    [id, emailHmac(email), sealed.payload, sealed.nonce],
  )
  const firm = await loadOrg(db, firmId)
  await db.query(
    `INSERT INTO orgs (id, owner_user_id, parent_org_id, kind, name) VALUES ($1, $2, $3, 'client', $4)`,
    [id, firm?.owner_user_id ?? scope.billingUserId, firmId, trimmed],
  )
  return { id, name: trimmed, kind: 'client', role: scope.role }
}

async function firmIdFor(db: Db, orgId: string, kind: OrgKind): Promise<string> {
  if (kind !== 'client') return orgId
  return (await loadOrg(db, orgId))?.parent_org_id ?? orgId
}

async function billingEntitlement(db: Db, userId: string): Promise<Entitlement> {
  const result = await db.query<{
    email_payload: Buffer
    email_nonce: Buffer
    status: string | null
    plan: string | null
    seat_quantity: number | null
    operator_quantity: number | null
    viewer_addon_quantity: number | null
  }>(
    `SELECT users.email_payload, users.email_nonce,
            subscriptions.status, subscriptions.plan, subscriptions.seat_quantity,
            subscriptions.operator_quantity, subscriptions.viewer_addon_quantity
     FROM users
     LEFT JOIN subscriptions ON subscriptions.user_id = users.id
     WHERE users.id = $1`,
    [userId],
  )
  const row = result.rows[0]
  if (!row) return entitledPlan(null, null, null, null)
  return entitledPlan(
    decryptJson<string>(row.email_payload, row.email_nonce),
    row.status,
    row.plan,
    row.seat_quantity,
    row.operator_quantity,
    row.viewer_addon_quantity,
  )
}

function paidEntitlement(entitlement: Entitlement): boolean {
  return entitlement.status === 'active' && (entitlement.plan === 'pro' || entitlement.plan === 'team')
}

async function countOf(db: Db, sql: string, params: unknown[]): Promise<number> {
  const result = await db.query<{ count: string }>(sql, params)
  return Number(result.rows[0]?.count ?? 0)
}

async function roleUsage(db: Db, firmId: string, role: 'operator' | 'viewer'): Promise<{ members: number; pending: number }> {
  const members = await countOf(
    db,
    'SELECT count(*)::text AS count FROM memberships WHERE org_id = $1 AND role = $2',
    [firmId, role],
  )
  const pending = await countOf(
    db,
    `SELECT count(*)::text AS count FROM org_invites
     WHERE org_id = $1 AND role = $2 AND accepted_at IS NULL AND expires_at > now()`,
    [firmId, role],
  )
  return { members, pending }
}

async function memberRole(db: Db, firmId: string, email: string): Promise<OrgRole | null> {
  const result = await db.query<{ role: OrgRole }>(
    `SELECT memberships.role
     FROM memberships
     JOIN users ON users.id = memberships.user_id
     WHERE memberships.org_id = $1 AND users.email_hmac = $2`,
    [firmId, emailHmac(email)],
  )
  return result.rows[0]?.role ?? null
}

async function assertInviteRoom(db: Db, firmId: string, email: string, role: 'operator' | 'viewer', entitlement: Entitlement): Promise<void> {
  const existing = await memberRole(db, firmId, email)
  if (existing === role || existing === 'owner') throw new ApiError(409, 'already in this workspace')
  const pending = await db.query(
    `SELECT 1 FROM org_invites
     WHERE org_id = $1 AND email_hmac = $2 AND accepted_at IS NULL AND expires_at > now()
     LIMIT 1`,
    [firmId, emailHmac(email)],
  )
  if ((pending.rowCount ?? 0) > 0) throw new ApiError(409, 'invite already sent')
  if (entitlement.legacy) {
    const members = await memberCount(db, firmId)
    const waiting = await countOf(
      db,
      `SELECT count(*)::text AS count FROM org_invites
       WHERE org_id = $1 AND accepted_at IS NULL AND expires_at > now()`,
      [firmId],
    )
    if (!existing && !inviteAllowed(entitlement.seats, members + waiting)) {
      throw new ApiError(409, seatLimitMessage(role, true))
    }
    return
  }
  const usage = await roleUsage(db, firmId, role)
  const cap = role === 'operator' ? entitlement.operatorQuantity : viewerCap(entitlement.viewerAddonQuantity)
  if (usage.members + usage.pending >= cap) throw new ApiError(409, seatLimitMessage(role, false))
}

export async function createOrgInvite(
  db: Db,
  scope: OrgScope,
  email: string,
  role: 'operator' | 'viewer',
): Promise<string> {
  if (scope.role !== 'owner') throw new ApiError(403, 'only the owner can invite')
  if (role !== 'operator' && role !== 'viewer') throw new ApiError(400, 'role is invalid')
  const firmId = await firmIdFor(db, scope.orgId, scope.kind)
  await db.query('SELECT id FROM orgs WHERE id = $1 FOR UPDATE', [firmId])
  const entitlement = await billingEntitlement(db, scope.billingUserId)
  if (!paidEntitlement(entitlement)) throw new ApiError(402, 'subscription required')
  await assertInviteRoom(db, firmId, email, role, entitlement)
  await db.query(`UPDATE orgs SET kind = 'firm' WHERE id = $1 AND kind = 'personal'`, [firmId])
  const pair = tokenPair('invite')
  const sealed = encryptJson(email)
  const expires = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000)
  await db.query(
    `INSERT INTO org_invites (invite_id, org_id, email_hmac, email_payload, email_nonce, role, token_hmac, expires_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
    [randomUUID(), firmId, emailHmac(email), sealed.payload, sealed.nonce, role, pair.hmac, expires],
  )
  return pair.raw
}

export async function sendOrgInvite(email: string, token: string): Promise<void> {
  await sendEmail({
    to: email,
    subject: 'Observer.to workspace invite',
    text: [
      'You are invited to an Observer.to workspace.',
      '',
      `Open this link after you sign in: ${appOrigin()}/app?invite=${token}`,
      '',
      'The link expires in seven days.',
    ].join('\n'),
  })
}

export async function expireInviteToken(db: Db, token: string): Promise<void> {
  const hmac = createHmac('sha256', hmacKey()).update(`invite:${token}`).digest()
  await db.query(
    'UPDATE org_invites SET expires_at = now() WHERE token_hmac = $1 AND accepted_at IS NULL',
    [hmac],
  )
}

async function roleRank(db: Db, firmId: string, userId: string, role: OrgRole): Promise<number | null> {
  const result = await db.query<{ rank: string }>(
    `SELECT (1 + count(*))::text AS rank
     FROM memberships older
     WHERE older.org_id = $1
       AND older.role = $3
       AND EXISTS (
         SELECT 1 FROM memberships mine
         WHERE mine.org_id = $1 AND mine.user_id = $2 AND mine.role = $3
       )
       AND (
         older.created_at < (SELECT created_at FROM memberships WHERE org_id = $1 AND user_id = $2)
         OR (
           older.created_at = (SELECT created_at FROM memberships WHERE org_id = $1 AND user_id = $2)
           AND older.user_id < $2::uuid
         )
       )`,
    [firmId, userId, role],
  )
  const mine = await db.query(
    'SELECT 1 FROM memberships WHERE org_id = $1 AND user_id = $2 AND role = $3',
    [firmId, userId, role],
  )
  if ((mine.rowCount ?? 0) === 0) return null
  return Number(result.rows[0]?.rank ?? 1)
}

async function nonOwnerRank(db: Db, firmId: string, userId: string): Promise<number | null> {
  const mine = await db.query<{ role: OrgRole }>(
    'SELECT role FROM memberships WHERE org_id = $1 AND user_id = $2',
    [firmId, userId],
  )
  if (!mine.rows[0] || mine.rows[0].role === 'owner') return mine.rows[0]?.role === 'owner' ? 0 : null
  const result = await db.query<{ rank: string }>(
    `SELECT (1 + count(*))::text AS rank
     FROM memberships older
     WHERE older.org_id = $1
       AND older.role <> 'owner'
       AND (
         older.created_at < (SELECT created_at FROM memberships WHERE org_id = $1 AND user_id = $2)
         OR (
           older.created_at = (SELECT created_at FROM memberships WHERE org_id = $1 AND user_id = $2)
           AND older.user_id < $2::uuid
         )
       )`,
    [firmId, userId],
  )
  return Number(result.rows[0]?.rank ?? 1)
}

export async function membershipCovered(db: Db, scope: OrgScope, entitlement: Entitlement): Promise<boolean> {
  if (scope.role === 'owner') return true
  const firmId = await firmIdFor(db, scope.orgId, scope.kind)
  if (entitlement.legacy) {
    const rank = await nonOwnerRank(db, firmId, scope.actorId)
    return rank != null && rank <= Math.max(0, entitlement.seats - 1)
  }
  const rank = await roleRank(db, firmId, scope.actorId, scope.role)
  if (rank == null) return false
  const cap = scope.role === 'operator' ? entitlement.operatorQuantity : viewerCap(entitlement.viewerAddonQuantity)
  return rank <= cap
}

export interface RosterMember {
  userId: string
  email: string
  role: OrgRole
}

export interface RosterInvite {
  id: string
  email: string
  role: 'operator' | 'viewer'
}

export async function listRoster(db: Db, scope: OrgScope): Promise<{ members: RosterMember[]; invites: RosterInvite[] }> {
  if (scope.role !== 'owner') throw new ApiError(403, 'only the owner can manage members')
  const firmId = await firmIdFor(db, scope.orgId, scope.kind)
  const members = await db.query<{ user_id: string; role: OrgRole; email_payload: Buffer; email_nonce: Buffer }>(
    `SELECT memberships.user_id, memberships.role, users.email_payload, users.email_nonce
     FROM memberships
     JOIN users ON users.id = memberships.user_id
     WHERE memberships.org_id = $1
     ORDER BY memberships.created_at, memberships.user_id`,
    [firmId],
  )
  const invites = await db.query<{ invite_id: string; role: 'operator' | 'viewer'; email_payload: Buffer; email_nonce: Buffer }>(
    `SELECT invite_id, role, email_payload, email_nonce
     FROM org_invites
     WHERE org_id = $1 AND accepted_at IS NULL AND expires_at > now()
     ORDER BY expires_at`,
    [firmId],
  )
  return {
    members: members.rows.map((row) => ({
      userId: row.user_id,
      email: decryptJson<string>(row.email_payload, row.email_nonce),
      role: row.role,
    })),
    invites: invites.rows.map((row) => ({
      id: row.invite_id,
      email: decryptJson<string>(row.email_payload, row.email_nonce),
      role: row.role,
    })),
  }
}

export async function removeOrgMember(db: Db, scope: OrgScope, userId: string): Promise<boolean> {
  if (scope.role !== 'owner') throw new ApiError(403, 'only the owner can manage members')
  if (!/^[0-9a-f-]{36}$/i.test(userId)) throw new ApiError(400, 'member is invalid')
  const firmId = await firmIdFor(db, scope.orgId, scope.kind)
  const result = await db.query(
    `DELETE FROM memberships
     WHERE org_id = $1 AND user_id = $2 AND role <> 'owner'`,
    [firmId, userId],
  )
  return (result.rowCount ?? 0) > 0
}

export async function cancelOrgInvite(db: Db, scope: OrgScope, inviteId: string): Promise<boolean> {
  if (scope.role !== 'owner') throw new ApiError(403, 'only the owner can manage members')
  if (!/^[0-9a-f-]{36}$/i.test(inviteId)) throw new ApiError(400, 'invite is invalid')
  const firmId = await firmIdFor(db, scope.orgId, scope.kind)
  const result = await db.query(
    `UPDATE org_invites
     SET expires_at = now()
     WHERE invite_id = $1 AND org_id = $2 AND accepted_at IS NULL AND expires_at > now()`,
    [inviteId, firmId],
  )
  return (result.rowCount ?? 0) > 0
}

export async function acceptOrgInvite(db: Db, userId: string, email: string, raw: string): Promise<string | null> {
  if (!raw || raw.length > 200) return null
  const hmac = createHmac('sha256', hmacKey()).update(`invite:${raw}`).digest()
  const peek = await db.query<{ org_id: string }>(
    `SELECT org_id FROM org_invites
     WHERE token_hmac = $1 AND accepted_at IS NULL AND expires_at > now()`,
    [hmac],
  )
  const peeked = peek.rows[0]
  if (!peeked) return null
  await db.query('SELECT id FROM orgs WHERE id = $1 FOR UPDATE', [peeked.org_id])
  const result = await db.query<{
    org_id: string
    role: 'operator' | 'viewer'
    email_payload: Buffer
    email_nonce: Buffer
  }>(
    `SELECT org_id, role, email_payload, email_nonce
     FROM org_invites
     WHERE token_hmac = $1 AND accepted_at IS NULL AND expires_at > now()
     FOR UPDATE`,
    [hmac],
  )
  const row = result.rows[0]
  if (!row) return null
  const invited = decryptJson<string>(row.email_payload, row.email_nonce)
  if (invited !== email) return null
  const org = await loadOrg(db, row.org_id)
  if (!org) return null
  const entitlement = await billingEntitlement(db, org.owner_user_id)
  if (!paidEntitlement(entitlement)) throw new ApiError(402, 'subscription required')
  const existing = await memberRole(db, row.org_id, email)
  if (entitlement.legacy) {
    if (!existing && !inviteAllowed(entitlement.seats, await memberCount(db, row.org_id))) {
      throw new ApiError(409, seatLimitMessage(row.role, true))
    }
  } else if (existing !== row.role) {
    const usage = await roleUsage(db, row.org_id, row.role)
    const cap = row.role === 'operator' ? entitlement.operatorQuantity : viewerCap(entitlement.viewerAddonQuantity)
    if (usage.members >= cap) throw new ApiError(409, seatLimitMessage(row.role, false))
  }
  await db.query(
    `INSERT INTO memberships (org_id, user_id, role)
     VALUES ($1, $2, $3)
     ON CONFLICT (org_id, user_id) DO UPDATE SET role = EXCLUDED.role`,
    [row.org_id, userId, row.role],
  )
  await db.query('UPDATE org_invites SET accepted_at = now() WHERE token_hmac = $1', [hmac])
  return row.org_id
}
