export const COMP_EMAILS = [
  'operator-a@example.com',
  'operator-b@example.com',
  'operator-c@example.com',
] as const

export function isCompEmail(email: string): boolean {
  return (COMP_EMAILS as readonly string[]).includes(email.trim().toLowerCase())
}

export function entitledStatus(email: string | null | undefined, status: string | null | undefined): string {
  if (email && isCompEmail(email)) return 'active'
  if (!status || !status.trim()) return 'none'
  return status
}

export type EntitledPlan = 'free' | 'pro' | 'team'

export function entitledPlan(
  email: string | null | undefined,
  status: string | null | undefined,
  plan: string | null | undefined,
  seats: number | null | undefined,
): { status: string; plan: EntitledPlan; seats: number } {
  if (email && isCompEmail(email)) return { status: 'active', plan: 'team', seats: Math.max(25, Math.floor(seats ?? 25)) }
  const state = entitledStatus(email, status)
  if (state !== 'active') return { status: state, plan: 'free', seats: 1 }
  const name: EntitledPlan = plan === 'team' ? 'team' : 'pro'
  const count = seats != null && Number.isFinite(seats) && seats > 0 ? Math.floor(seats) : 1
  return { status: 'active', plan: name, seats: name === 'team' ? count : 1 }
}
