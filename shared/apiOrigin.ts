/**
 * An upload carries the signed-in token and the whole survey, so the address is
 * limited to the origin the build was pointed at. A renderer that has been
 * talked into a different `https://` host cannot redirect the drive.
 */
export function trustedUploadOrigin(raw: unknown, configuredOrigin: string): string | null {
  if (typeof raw !== 'string') return null
  let next: URL
  let allowed: URL
  try {
    next = new URL(raw)
    allowed = new URL(configuredOrigin)
  } catch {
    return null
  }
  if (next.protocol !== 'https:' || allowed.protocol !== 'https:') return null
  if (next.username || next.password || next.search || next.hash) return null
  if (next.pathname !== '/' && next.pathname !== '') return null
  if (allowed.username || allowed.password) return null
  return next.origin === allowed.origin ? next.origin : null
}
