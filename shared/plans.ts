export type PlanName = 'free' | 'pro' | 'team'

export function planFromPrice(priceId: string | null | undefined, env: NodeJS.ProcessEnv = process.env): PlanName | null {
  if (!priceId) return null
  const team = env.STRIPE_TEAM_PRICE_ID?.trim()
  const pro = env.STRIPE_PRO_PRICE_ID?.trim()
  const legacy = env.STRIPE_PRICE_ID?.trim()
  if (team && priceId === team) return 'team'
  if (pro && priceId === pro) return 'pro'
  if (legacy && priceId === legacy) return 'pro'
  return null
}

export function isPaidPlan(plan: string | null | undefined): plan is 'pro' | 'team' {
  return plan === 'pro' || plan === 'team'
}

export function isTeamPlan(plan: string | null | undefined): boolean {
  return plan === 'team'
}

export function inviteAllowed(seats: number, memberCount: number): boolean {
  return memberCount < seats
}
