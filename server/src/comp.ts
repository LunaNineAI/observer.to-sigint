const COMP_EMAIL_CAP = 32

export function compEmails(): string[] {
  const seen = new Set<string>()
  const emails: string[] = []
  for (const part of (process.env.COMP_EMAILS ?? '').split(',')) {
    const email = part.trim().toLowerCase()
    if (!email || email.includes(' ') || !email.includes('@') || seen.has(email)) continue
    seen.add(email)
    emails.push(email)
    if (emails.length >= COMP_EMAIL_CAP) break
  }
  return emails
}

export function isCompEmail(email: string): boolean {
  return compEmails().includes(email.trim().toLowerCase())
}

export function entitledStatus(email: string | null | undefined, status: string | null | undefined): string {
  if (email && isCompEmail(email)) return 'active'
  if (!status || !status.trim()) return 'none'
  return status
}

export type EntitledPlan = 'free' | 'pro' | 'team'

export interface Entitlement {
  status: string
  plan: EntitledPlan
  seats: number
  operatorQuantity: number
  viewerAddonQuantity: number
  legacy: boolean
}

function clampQuantity(value: number | null | undefined): number {
  if (value == null || !Number.isFinite(value) || value <= 0) return 0
  return Math.min(100, Math.floor(value))
}

export function entitledPlan(
  email: string | null | undefined,
  status: string | null | undefined,
  plan: string | null | undefined,
  seats: number | null | undefined,
  operatorQuantity?: number | null,
  viewerAddonQuantity?: number | null,
): Entitlement {
  if (email && isCompEmail(email)) {
    return {
      status: 'active',
      plan: 'team',
      seats: Math.max(25, Math.floor(seats ?? 25)),
      operatorQuantity: 0,
      viewerAddonQuantity: 0,
      legacy: true,
    }
  }
  const state = entitledStatus(email, status)
  if (state !== 'active') {
    return { status: state, plan: 'free', seats: 1, operatorQuantity: 0, viewerAddonQuantity: 0, legacy: false }
  }
  if (plan === 'team') {
    const count = seats != null && Number.isFinite(seats) && seats > 0 ? Math.floor(seats) : 1
    return { status: 'active', plan: 'team', seats: count, operatorQuantity: 0, viewerAddonQuantity: 0, legacy: true }
  }
  return {
    status: 'active',
    plan: 'pro',
    seats: 1,
    operatorQuantity: clampQuantity(operatorQuantity),
    viewerAddonQuantity: clampQuantity(viewerAddonQuantity),
    legacy: false,
  }
}
