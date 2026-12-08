import { createCipheriv, createDecipheriv, createHmac, randomBytes } from 'node:crypto'

// A sealed value written with a purpose is prefixed with this byte. A value
// without it was written before the purpose existed and is read the old way.
const SEAL_V2 = 2

function keyFromEnv(name: string): Buffer {
  const raw = process.env[name]
  if (!raw) throw new Error(`missing ${name}`)
  const buf = Buffer.from(raw, 'base64')
  if (buf.length !== 32) throw new Error(`${name} must decode to 32 bytes`)
  return buf
}

export function dataKey(): Buffer {
  return keyFromEnv('DATA_KEY')
}

export function hmacKey(): Buffer {
  return keyFromEnv('HMAC_KEY')
}

export function bssidHmac(bssid: string): Buffer {
  return createHmac('sha256', hmacKey()).update(bssid.toLowerCase()).digest()
}

export function emailHmac(email: string): Buffer {
  return createHmac('sha256', hmacKey()).update(`email:${email.trim().toLowerCase()}`).digest()
}

/**
 * A session address is compared, never printed, so it is stored as an index.
 * Two sessions on the same address still match; the address itself is not kept.
 */
export function clientIpHmac(ip: string): Buffer {
  const trimmed = ip.trim()
  return createHmac('sha256', hmacKey()).update(`session-ip:${trimmed}`).digest()
}

function seal(payload: Buffer, purpose: string | undefined): Buffer {
  if (!purpose) return payload
  return Buffer.concat([Buffer.from([SEAL_V2]), payload])
}

function opened(payload: Buffer, purpose: string | undefined): { body: Buffer; aad: string | null } {
  const raw = Buffer.from(payload)
  if (raw.length > 0 && raw[0] === SEAL_V2 && purpose) {
    // A value sealed with a purpose is opened with that same purpose, so a
    // ciphertext moved to another row or column fails instead of decrypting.
    return { body: raw.subarray(1), aad: purpose }
  }
  return { body: raw, aad: null }
}

function cipherFor(nonce: Buffer, purpose: string | null) {
  const cipher = createCipheriv('aes-256-gcm', dataKey(), nonce)
  if (purpose) cipher.setAAD(Buffer.from(purpose, 'utf8'))
  return cipher
}

function decipherFor(nonce: Buffer, purpose: string | null) {
  const decipher = createDecipheriv('aes-256-gcm', dataKey(), nonce)
  if (purpose) decipher.setAAD(Buffer.from(purpose, 'utf8'))
  return decipher
}

export function encryptJson(value: unknown, purpose?: string): { payload: Buffer; nonce: Buffer } {
  const nonce = randomBytes(12)
  const cipher = cipherFor(nonce, purpose ?? null)
  const body = Buffer.concat([cipher.update(JSON.stringify(value), 'utf8'), cipher.final()])
  const tag = cipher.getAuthTag()
  return { payload: seal(Buffer.concat([body, tag]), purpose), nonce }
}

export function encryptBytes(value: Uint8Array, purpose?: string): { payload: Buffer; nonce: Buffer } {
  const nonce = randomBytes(12)
  const cipher = cipherFor(nonce, purpose ?? null)
  const body = Buffer.concat([cipher.update(Buffer.from(value)), cipher.final()])
  const tag = cipher.getAuthTag()
  return { payload: seal(Buffer.concat([body, tag]), purpose), nonce }
}

function openBytes(payload: Buffer, nonce: Buffer, purpose: string | undefined): Buffer {
  const { body: raw, aad } = opened(payload, purpose)
  const iv = Buffer.from(nonce)
  const attempt = (body: Buffer, boundTo: string | null): Buffer => {
    if (body.length < 16) throw new Error('ciphertext is too short')
    const tag = body.subarray(body.length - 16)
    const sealed = body.subarray(0, body.length - 16)
    const decipher = decipherFor(iv, boundTo)
    decipher.setAuthTag(tag)
    return Buffer.concat([decipher.update(sealed), decipher.final()])
  }
  if (aad) {
    try {
      return attempt(raw, aad)
    } catch (error) {
      // Before the version byte existed, one payload in 256 begins with 0x02 by
      // chance. Such a row only opens the old way, and it is read that way.
      return attempt(Buffer.from(payload), null)
    }
  }
  return attempt(raw, null)
}

export function decryptBytes(payload: Buffer, nonce: Buffer, purpose?: string): Buffer {
  return openBytes(payload, nonce, purpose)
}

export function decryptJson<T>(payload: Buffer, nonce: Buffer, purpose?: string): T {
  return JSON.parse(openBytes(payload, nonce, purpose).toString('utf8')) as T
}
