import { createHmac, randomBytes } from 'node:crypto'

const BASE32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'
const BACKUP_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'

export function hotp(secret: Buffer, counter: number, digits = 6): string {
  const message = Buffer.alloc(8)
  message.writeBigUInt64BE(BigInt(counter))
  const digest = createHmac('sha1', secret).update(message).digest()
  const offset = digest[digest.length - 1] & 0xf
  const binary = ((digest[offset] & 0x7f) << 24)
    | ((digest[offset + 1] & 0xff) << 16)
    | ((digest[offset + 2] & 0xff) << 8)
    | (digest[offset + 3] & 0xff)
  return String(binary % (10 ** digits)).padStart(digits, '0')
}

export function totpAt(secret: Buffer, timeSec: number, digits = 6, step = 30): string {
  return hotp(secret, Math.floor(timeSec / step), digits)
}

export function totpMatches(secret: Buffer, code: string, nowMs = Date.now()): boolean {
  const normalized = code.replace(/\s/g, '')
  if (!/^\d{6}$/.test(normalized)) return false
  const counter = Math.floor(nowMs / 1000 / 30)
  for (const delta of [-1, 0, 1]) {
    if (hotp(secret, counter + delta, 6) === normalized) return true
  }
  return false
}

export function base32Encode(bytes: Buffer): string {
  let value = 0
  let bits = 0
  let output = ''
  for (const byte of bytes) {
    value = (value << 8) | byte
    bits += 8
    while (bits >= 5) {
      output += BASE32[(value >>> (bits - 5)) & 31]
      bits -= 5
    }
  }
  if (bits > 0) output += BASE32[(value << (5 - bits)) & 31]
  return output
}

export function base32Decode(text: string): Buffer {
  const clean = text.toUpperCase().replace(/=+$/g, '').replace(/[^A-Z2-7]/g, '')
  let value = 0
  let bits = 0
  const out: number[] = []
  for (const char of clean) {
    const index = BASE32.indexOf(char)
    if (index < 0) continue
    value = (value << 5) | index
    bits += 5
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 255)
      bits -= 8
    }
  }
  return Buffer.from(out)
}

export function generateTotpSecret(): string {
  return base32Encode(randomBytes(20))
}

export function otpauthUrl(email: string, secret: string): string {
  const label = encodeURIComponent(`Observer.to:${email}`)
  const query = new URLSearchParams({
    secret,
    issuer: 'Observer.to',
    algorithm: 'SHA1',
    digits: '6',
    period: '30',
  })
  return `otpauth://totp/${label}?${query.toString()}`
}

export function generateBackupCode(): string {
  const bytes = randomBytes(8)
  let raw = ''
  for (const byte of bytes) raw += BACKUP_ALPHABET[byte % BACKUP_ALPHABET.length]
  return `${raw.slice(0, 4)}-${raw.slice(4)}`
}

export function normalizeBackupCode(value: string): string | null {
  const compact = value.trim().toUpperCase().replace(/[^A-Z0-9]/g, '')
  if (!/^[A-Z0-9]{8}$/.test(compact)) return null
  return `${compact.slice(0, 4)}-${compact.slice(4)}`
}
