import { createHmac, randomBytes, randomUUID } from 'node:crypto'
import { SignJWT, jwtVerify } from 'jose'
import { SESSION_ELSEWHERE } from '../../shared/plans.js'
import { hmacKey } from './crypto.js'
import { ApiError } from './http.js'
import { sendEmail } from './mail.js'
import type { Store } from './store.js'
import { base32Decode, generateBackupCode, generateTotpSecret, normalizeBackupCode, otpauthUrl, totpMatches } from './totp.js'

const recentLinks = new Map<string, number>()
// The map only remembers a one-minute window, so it is trimmed instead of
// growing with every address that ever asked for a link.
const RECENT_LINKS_MAX = 10_000
const LINK_WINDOW_MS = 60_000
const LINK_TTL_MS = 15 * 60_000
const CHALLENGE_TTL_MS = 10 * 60_000
const MAX_CHALLENGE_ATTEMPTS = 5

export function normalizeEmail(value: unknown): string | null {
  if (typeof value !== 'string') return null
  const email = value.trim().toLowerCase()
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 320) return null
  return email
}

export function appOrigin(): string {
  const origin = (process.env.APP_ORIGIN || 'http://localhost:5173').replace(/\/$/, '')
  if (process.env.RENDER === 'true' && !origin.startsWith('https://')) {
    throw new Error('APP_ORIGIN must use https on Render')
  }
  return origin
}

function jwtSecret(): Uint8Array {
  const secret = process.env.JWT_SECRET
  if (!secret) throw new Error('missing JWT_SECRET')
  return new TextEncoder().encode(secret)
}

export function loginToken(): { raw: string; hmac: Buffer } {
  const raw = randomBytes(32).toString('base64url')
  const hmac = createHmac('sha256', hmacKey()).update(`login:${raw}`).digest()
  return { raw, hmac }
}

export async function signSession(
  user: { id: string; email: string },
  expiresIn: string | number = '30d',
  sid?: string,
): Promise<string> {
  return new SignJWT({ email: user.email, ...(sid ? { sid } : {}) })
    .setProtectedHeader({ alg: 'HS256' })
    .setSubject(user.id)
    .setIssuedAt()
    .setExpirationTime(expiresIn)
    .sign(jwtSecret())
}

export interface SessionClaims {
  id: string
  email: string
  sid: string | null
  iat: number | null
}

export async function readSession(header: string | undefined): Promise<SessionClaims | null> {
  const token = header?.startsWith('Bearer ') ? header.slice('Bearer '.length).trim() : ''
  if (!token) return null
  try {
    const { payload } = await jwtVerify(token, jwtSecret(), { algorithms: ['HS256'] })
    if (!payload.sub || typeof payload.email !== 'string') return null
    return {
      id: payload.sub,
      email: payload.email,
      sid: typeof payload.sid === 'string' ? payload.sid : null,
      iat: typeof payload.iat === 'number' ? payload.iat : null,
    }
  } catch {
    return null
  }
}

export async function verifySession(header: string | undefined): Promise<{ id: string; email: string } | null> {
  const session = await readSession(header)
  if (!session) return null
  return { id: session.id, email: session.email }
}

export type SessionClient = 'web' | 'mac' | 'android' | 'linux'

export function sessionClient(value: unknown): SessionClient {
  if (value === 'mac' || value === 'android' || value === 'linux') return value
  return 'web'
}

export function agreedSessionClient(linkClient: unknown, completionClient: unknown): SessionClient {
  const link = sessionClient(linkClient)
  const completion = sessionClient(completionClient)
  if (link !== 'web' && link === completion) return link
  return 'web'
}

export function sessionLabel(client: SessionClient): string {
  if (client === 'mac') return 'Mac'
  if (client === 'android') return 'Android'
  if (client === 'linux') return 'Linux'
  return 'Web'
}

function linkLimited(email: string): boolean {
  const now = Date.now()
  const previous = recentLinks.get(email) ?? 0
  if (now - previous < LINK_WINDOW_MS) return true
  if (recentLinks.size >= RECENT_LINKS_MAX) {
    for (const [key, at] of recentLinks) {
      if (now - at >= LINK_WINDOW_MS) recentLinks.delete(key)
    }
    if (recentLinks.size >= RECENT_LINKS_MAX) {
      const oldest = recentLinks.keys().next()
      if (!oldest.done) recentLinks.delete(oldest.value)
    }
  }
  recentLinks.set(email, now)
  return false
}

function signInBase(client: unknown): string {
  if (client === 'mac' || client === 'linux') return 'observer://auth/verify'
  if (client == null || client === '' || client === 'web' || client === 'android') return `${appOrigin()}/auth/verify`
  throw new ApiError(400, 'invalid client')
}

export function signInUrl(client: unknown, token: string): string {
  return `${signInBase(client)}?token=${encodeURIComponent(token)}`
}

export async function requestLogin(store: Store, email: string, client?: unknown): Promise<void> {
  const base = signInBase(client)
  if (linkLimited(email)) return
  try {
    await issueLogin(store, email, base, sessionClient(client))
  } catch (error) {
    recentLinks.delete(email)
    throw error
  }
}

async function issueLogin(store: Store, email: string, base: string, client: SessionClient): Promise<void> {
  const user = await store.upsertUser(email)
  const token = loginToken()
  await store.saveLoginToken(user.id, token.hmac, new Date(Date.now() + LINK_TTL_MS), client)
  const url = `${base}?token=${encodeURIComponent(token.raw)}`
  await sendEmail({
    to: email,
    subject: 'Sign in to Observer.to',
    text: [
      'Sign in to Observer.to.',
      '',
      'This link expires in 15 minutes and works once:',
      url,
      '',
      'After the link, enter the code from your authenticator app.',
      '',
      'If you did not ask for this, you can ignore this email.',
    ].join('\n'),
  })
}

export interface LoginChallenge {
  challenge: string
  email: string
  step: 'enroll' | 'code'
}

export async function verifyLogin(store: Store, raw: unknown): Promise<LoginChallenge> {
  if (typeof raw !== 'string' || raw.length < 20 || raw.length > 200) throw new ApiError(401, 'unauthorized')
  const hmac = createHmac('sha256', hmacKey()).update(`login:${raw}`).digest()
  const user = await store.consumeLoginToken(hmac)
  if (!user) throw new ApiError(401, 'unauthorized')
  const totp = await store.totpFor(user.id)
  const step = totp?.confirmedAt ? 'code' : 'enroll'
  const challenge = challengeToken()
  await store.saveLoginChallenge(challenge.hmac, user.id, step, new Date(Date.now() + CHALLENGE_TTL_MS), sessionClient(user.client))
  return { challenge: challenge.raw, email: user.email, step }
}

export async function setupTotp(store: Store, raw: unknown): Promise<{ secret: string; otpauth: string }> {
  const row = await requireChallenge(store, raw, 'enroll')
  let secret = row.secret
  if (!secret) {
    await store.saveChallengeSecret(row.hmac, generateTotpSecret())
    secret = (await store.loginChallenge(row.hmac))?.secret ?? null
  }
  if (!secret) throw new ApiError(401, 'unauthorized')
  const user = await store.userById(row.userId)
  if (!user) throw new ApiError(401, 'unauthorized')
  return { secret, otpauth: otpauthUrl(user.email, secret) }
}

export async function confirmTotp(
  store: Store,
  raw: unknown,
  code: unknown,
  client?: unknown,
  ip?: string | null,
): Promise<{ token: string; email: string; backupCodes: string[] }> {
  const row = await requireChallenge(store, raw, 'enroll')
  const secret = row.secret
  const entered = typeof code === 'string' ? code : ''
  if (!secret || !totpMatches(base32Decode(secret), entered)) return rejectChallenge(store, row.hmac)
  const user = await store.userById(row.userId)
  if (!user) throw new ApiError(401, 'unauthorized')
  if (!await store.useLoginChallenge(row.hmac)) throw new ApiError(401, 'unauthorized')
  await store.confirmTotp(user.id, secret)
  const backupCodes = Array.from({ length: 8 }, () => generateBackupCode())
  await store.replaceBackupCodes(user.id, backupCodes.map((item) => backupHmac(item)))
  return { token: await issueSession(store, user, agreedSessionClient(row.client, client), ip), email: user.email, backupCodes }
}

export async function completeTotp(
  store: Store,
  raw: unknown,
  code: unknown,
  client?: unknown,
  ip?: string | null,
): Promise<{ token: string; email: string }> {
  const row = await requireChallenge(store, raw, 'code')
  const totp = await store.totpFor(row.userId)
  const entered = typeof code === 'string' ? code : ''
  const totpOk = Boolean(totp?.confirmedAt && totp.secret && totpMatches(base32Decode(totp.secret), entered))
  const user = await store.userById(row.userId)
  if (!user) throw new ApiError(401, 'unauthorized')
  const kind = agreedSessionClient(row.client, client)
  if (totpOk) {
    if (!await store.useLoginChallenge(row.hmac)) throw new ApiError(401, 'unauthorized')
    return { token: await issueSession(store, user, kind, ip), email: user.email }
  }
  const backup = backupHmacOrNull(entered)
  if (backup && await store.consumeBackupCode(row.userId, backup)) {
    if (!await store.useLoginChallenge(row.hmac)) throw new ApiError(401, 'unauthorized')
    return { token: await issueSession(store, user, kind, ip), email: user.email }
  }
  return rejectChallenge(store, row.hmac)
}

export async function replaceBackupCodes(store: Store, userId: string, code: unknown): Promise<string[]> {
  const totp = await store.totpFor(userId)
  if (!totp?.confirmedAt || typeof code !== 'string' || !totpMatches(base32Decode(totp.secret), code)) {
    throw new ApiError(401, 'unauthorized')
  }
  const backupCodes = Array.from({ length: 8 }, () => generateBackupCode())
  await store.replaceBackupCodes(userId, backupCodes.map((item) => backupHmac(item)))
  return backupCodes
}

function challengeToken(): { raw: string; hmac: Buffer } {
  const raw = randomBytes(32).toString('base64url')
  return { raw, hmac: challengeHmac(raw) }
}

function challengeHmac(raw: string): Buffer {
  return createHmac('sha256', hmacKey()).update(`challenge:${raw}`).digest()
}

function backupHmac(code: string): Buffer {
  const hmac = backupHmacOrNull(code)
  if (!hmac) throw new ApiError(401, 'unauthorized')
  return hmac
}

function backupHmacOrNull(code: string): Buffer | null {
  const normalized = normalizeBackupCode(code)
  if (!normalized) return null
  return createHmac('sha256', hmacKey()).update(`backup:${normalized}`).digest()
}

async function requireChallenge(store: Store, raw: unknown, purpose: 'enroll' | 'code'): Promise<{
  hmac: Buffer
  userId: string
  secret: string | null
  client: string
}> {
  if (typeof raw !== 'string' || raw.length < 20 || raw.length > 200) throw new ApiError(401, 'unauthorized')
  const hmac = challengeHmac(raw)
  const row = await store.loginChallenge(hmac)
  if (!row || row.purpose !== purpose || row.usedAt || row.expiresAt.getTime() <= Date.now() || row.attempts >= MAX_CHALLENGE_ATTEMPTS) {
    throw new ApiError(401, 'unauthorized')
  }
  return { hmac, userId: row.userId, secret: row.secret, client: row.client }
}

async function rejectChallenge(store: Store, hmac: Buffer): Promise<never> {
  await store.failLoginChallenge(hmac)
  throw new ApiError(401, 'unauthorized')
}

async function issueSession(
  store: Store,
  user: { id: string; email: string },
  client: unknown,
  ip: string | null | undefined,
): Promise<string> {
  const kind = sessionClient(client)
  const lock = await store.sessionLockRequired(user.id, user.email)
  const address = ip ?? null
  if (lock && !address) throw new ApiError(401, SESSION_ELSEWHERE)
  const sid = randomUUID()
  await store.createSession(user.id, sid, kind, sessionLabel(kind), lock ? address : null, lock)
  return signSession(user, '30d', sid)
}
