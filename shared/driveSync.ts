export interface UploadFollowup {
  keepRecording: boolean
  retry: boolean
  parkToken: boolean
}

export function afterUpload(status: number | 'timeout' | 'error' | 'skipped'): UploadFollowup {
  const parkToken = status === 401
  return {
    keepRecording: true,
    retry: !parkToken && status !== 'skipped',
    parkToken,
  }
}

export function accountIdFromToken(token: string): string {
  const segment = token.split('.')[1]
  if (!segment) return ''
  try {
    const payload = JSON.parse(decodeBase64Url(segment)) as { sub?: unknown }
    return typeof payload.sub === 'string' ? payload.sub : ''
  } catch {
    return ''
  }
}

export function groupScansByOrg<T extends { orgId?: string | null }>(scans: T[]): { orgId: string; scans: T[] }[] {
  const order: string[] = []
  const groups = new Map<string, T[]>()
  for (const scan of scans) {
    const orgId = typeof scan.orgId === 'string' ? scan.orgId.trim() : ''
    const existing = groups.get(orgId)
    if (existing) {
      existing.push(scan)
      continue
    }
    order.push(orgId)
    groups.set(orgId, [scan])
  }
  return order.map((orgId) => ({ orgId, scans: groups.get(orgId) ?? [] }))
}

export function scansForToken<T extends { accountId?: string | null }>(
  scans: T[],
  tokenAccountId: string,
  journalAccountId: string,
): T[] {
  if (!tokenAccountId) return []
  return scans.filter((scan) => {
    const owner = scan.accountId || journalAccountId
    return owner !== '' && owner === tokenAccountId
  })
}

function decodeBase64Url(segment: string): string {
  const padded = segment.replace(/-/g, '+').replace(/_/g, '/')
  const pad = padded.length % 4 === 0 ? '' : '='.repeat(4 - (padded.length % 4))
  const binary = atob(padded + pad)
  const bytes = Uint8Array.from(binary, (char) => char.charCodeAt(0))
  return new TextDecoder().decode(bytes)
}
