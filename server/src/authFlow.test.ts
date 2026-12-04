import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import assert from 'node:assert/strict'
import pg from 'pg'
import { completeTotp, confirmTotp, loginToken, readSession, replaceBackupCodes, setupTotp, verifyLogin } from './auth.js'
import { ApiError } from './http.js'
import { Store } from './store.js'
import { base32Decode, totpAt } from './totp.js'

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
await store.migrate()
const pool = new pg.Pool({
  connectionString: (process.env.DATABASE_URL ?? '').replace(/([?&])sslmode=[^&]*/g, '$1').replace(/[?&]$/, ''),
  ssl: { ca: readFileSync(process.env.PGSSLROOTCERT!), rejectUnauthorized: true, servername: 'localhost' },
})
const user = await store.upsertUser(`totp-test-${crypto.randomUUID()}@example.com`)

function currentCode(secret: string): string {
  return totpAt(base32Decode(secret), Math.floor(Date.now() / 1000))
}

async function link(): Promise<string> {
  const token = loginToken()
  await store.saveLoginToken(user.id, token.hmac, new Date(Date.now() + 60_000))
  return token.raw
}

async function rejectsUnauthorized(run: () => Promise<unknown>): Promise<void> {
  await assert.rejects(run, (error: unknown) => error instanceof ApiError && error.status === 401)
}

try {
  assert.equal(await store.sessionAllowed(user.id, null, Math.floor(Date.now() / 1000)), false)

  const enrolled = await verifyLogin(store, await link())
  assert.equal(enrolled.step, 'enroll')
  assert.equal(Object.hasOwn(enrolled, 'token'), false)
  const first = await setupTotp(store, enrolled.challenge)
  const second = await setupTotp(store, enrolled.challenge)
  assert.equal(first.secret, second.secret)
  assert.ok(first.otpauth.includes(encodeURIComponent(first.secret)) || first.otpauth.includes(first.secret))
  const wrong = currentCode(first.secret) === '000000' ? '111111' : '000000'
  for (let attempt = 0; attempt < 5; attempt += 1) {
    await rejectsUnauthorized(() => confirmTotp(store, enrolled.challenge, wrong, 'web'))
  }
  await rejectsUnauthorized(() => confirmTotp(store, enrolled.challenge, currentCode(first.secret), 'web'))

  const again = await verifyLogin(store, await link())
  assert.equal(again.step, 'enroll')
  const setup = await setupTotp(store, again.challenge)
  const confirmed = await confirmTotp(store, again.challenge, currentCode(setup.secret), 'web')
  assert.equal(confirmed.backupCodes.length, 8)
  assert.equal(new Set(confirmed.backupCodes).size, 8)
  const claims = await readSession(`Bearer ${confirmed.token}`)
  assert.ok(claims?.sid)
  assert.equal(await store.sessionAllowed(user.id, claims?.sid ?? null, claims?.iat ?? null), true)

  const sid = claims?.sid ?? ''
  await store.pauseSession(sid, 2)
  assert.equal(await store.sessionAllowed(user.id, sid, claims?.iat ?? null), true)
  await store.pingSession(sid, 2)
  const stuck = await pool.query(
    `UPDATE sessions SET paused_at = now() - interval '1 minute'
     WHERE session_id = $1 AND paused_at IS NOT NULL`,
    [sid],
  )
  assert.equal(stuck.rowCount, 0)
  await store.pingSession(sid, 4)
  await store.pauseSession(sid, 4)
  const late = await pool.query<{ paused_at: Date | null }>('SELECT paused_at FROM sessions WHERE session_id = $1', [sid])
  assert.equal(late.rows[0]?.paused_at, null)
  await store.pauseSession(sid, 5)
  const held = await pool.query<{ paused_at: Date | null }>('SELECT paused_at FROM sessions WHERE session_id = $1', [sid])
  assert.ok(held.rows[0]?.paused_at)
  await pool.query(`UPDATE sessions SET paused_at = now() - interval '1 minute' WHERE session_id = $1`, [sid])
  assert.equal(await store.sessionAllowed(user.id, sid, claims?.iat ?? null), false)
  await pool.query(`UPDATE sessions SET last_seen_at = now(), paused_at = NULL WHERE session_id = $1`, [sid])
  await pool.query(`UPDATE sessions SET last_seen_at = now() - interval '4 minutes' WHERE session_id = $1`, [sid])
  assert.equal(await store.sessionAllowed(user.id, sid, claims?.iat ?? null), false)

  const codeLogin = await verifyLogin(store, await link())
  assert.equal(codeLogin.step, 'code')
  const signedIn = await completeTotp(store, codeLogin.challenge, confirmed.backupCodes[0], 'web')
  assert.equal(typeof signedIn.token, 'string')
  const replay = await verifyLogin(store, await link())
  await rejectsUnauthorized(() => completeTotp(store, replay.challenge, confirmed.backupCodes[0], 'web'))

  const fresh = await verifyLogin(store, await link())
  const withCode = await completeTotp(store, fresh.challenge, currentCode(setup.secret), 'web')
  const withClaims = await readSession(`Bearer ${withCode.token}`)
  assert.equal(await store.sessionAllowed(user.id, withClaims?.sid ?? null, withClaims?.iat ?? null), true)

  const replaced = await replaceBackupCodes(store, user.id, currentCode(setup.secret))
  assert.equal(replaced.length, 8)
  const afterReplace = await verifyLogin(store, await link())
  await rejectsUnauthorized(() => completeTotp(store, afterReplace.challenge, confirmed.backupCodes[1], 'web'))
  const newer = await verifyLogin(store, await link())
  const replacedSession = await completeTotp(store, newer.challenge, replaced[0], 'web')
  assert.equal(typeof replacedSession.token, 'string')
  const sneaky = await verifyLogin(store, await link())
  const sneakySession = await completeTotp(store, sneaky.challenge, currentCode(setup.secret), 'mac')
  const sneakyClaims = await readSession(`Bearer ${sneakySession.token}`)
  const sneakyRow = await pool.query<{ client: string }>('SELECT client FROM sessions WHERE session_id = $1', [sneakyClaims?.sid])
  assert.equal(sneakyRow.rows[0]?.client, 'web')
  const deviceLink = loginToken()
  await store.saveLoginToken(user.id, deviceLink.hmac, new Date(Date.now() + 60_000), 'android')
  const deviceChallenge = await verifyLogin(store, deviceLink.raw)
  const deviceSession = await completeTotp(store, deviceChallenge.challenge, currentCode(setup.secret), 'android')
  const deviceClaims = await readSession(`Bearer ${deviceSession.token}`)
  const deviceRow = await pool.query<{ client: string }>('SELECT client FROM sessions WHERE session_id = $1', [deviceClaims?.sid])
  assert.equal(deviceRow.rows[0]?.client, 'android')
  const browserLink = loginToken()
  await store.saveLoginToken(user.id, browserLink.hmac, new Date(Date.now() + 60_000), 'android')
  const browserChallenge = await verifyLogin(store, browserLink.raw)
  const browserSession = await completeTotp(store, browserChallenge.challenge, currentCode(setup.secret), 'web')
  const browserClaims = await readSession(`Bearer ${browserSession.token}`)
  const browserRow = await pool.query<{ client: string }>('SELECT client FROM sessions WHERE session_id = $1', [browserClaims?.sid])
  assert.equal(browserRow.rows[0]?.client, 'web')
  await rejectsUnauthorized(() => replaceBackupCodes(store, user.id, '000000'))
} finally {
  await pool.query('DELETE FROM users WHERE id = $1', [user.id])
  await pool.end()
  await store.close()
}

console.log('auth flow checks passed')
