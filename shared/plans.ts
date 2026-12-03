export type PlanName = 'free' | 'pro' | 'team'
export type PriceKind = 'pro' | 'team' | 'operator' | 'viewer'

export const INCLUDED_VIEWERS = 3
export const SESSION_ELSEWHERE = 'this account is open on another network'

export interface CatalogItem {
  priceId: string | null
  quantity: number
}

export interface CatalogChoice {
  plan: PlanName | null
  legacySeats: number | null
  operatorQuantity: number | null
  viewerAddonQuantity: number | null
  priceId: string | null
  recognized: boolean
}

export function priceKind(priceId: string | null | undefined, env: NodeJS.ProcessEnv = process.env): PriceKind | null {
  if (!priceId) return null
  const team = env.STRIPE_TEAM_PRICE_ID?.trim()
  const pro = env.STRIPE_PRO_PRICE_ID?.trim()
  const legacyPro = env.STRIPE_PRO_LEGACY_PRICE_ID?.trim()
  const legacy = env.STRIPE_PRICE_ID?.trim()
  const operator = env.STRIPE_OPERATOR_PRICE_ID?.trim()
  const viewer = env.STRIPE_VIEWER_PRICE_ID?.trim()
  if (team && priceId === team) return 'team'
  if ((pro && priceId === pro) || (legacyPro && priceId === legacyPro) || (legacy && priceId === legacy)) return 'pro'
  if (operator && priceId === operator) return 'operator'
  if (viewer && priceId === viewer) return 'viewer'
  return null
}

export function planFromPrice(priceId: string | null | undefined, env: NodeJS.ProcessEnv = process.env): PlanName | null {
  const kind = priceKind(priceId, env)
  if (kind === 'team') return 'team'
  if (kind === 'pro') return 'pro'
  return null
}

export function catalogFromItems(items: CatalogItem[], env: NodeJS.ProcessEnv = process.env): CatalogChoice {
  let plan: PlanName | null = null
  let legacySeats: number | null = null
  let operatorQuantity = 0
  let viewerAddonQuantity = 0
  let priceId: string | null = null
  let recognized = false
  for (const item of items) {
    const kind = priceKind(item.priceId, env)
    if (!kind) continue
    recognized = true
    const quantity = Number.isFinite(item.quantity) && item.quantity > 0 ? Math.min(100, Math.floor(item.quantity)) : 0
    if (kind === 'team') {
      plan = 'team'
      legacySeats = Math.max(1, quantity)
      priceId = item.priceId
    } else if (kind === 'pro') {
      if (plan !== 'team') plan = 'pro'
      priceId = priceId ?? item.priceId
    } else if (kind === 'operator') {
      operatorQuantity += quantity
    } else {
      viewerAddonQuantity += quantity
    }
  }
  return {
    plan,
    legacySeats,
    operatorQuantity: recognized ? Math.min(100, operatorQuantity) : null,
    viewerAddonQuantity: recognized ? Math.min(100, viewerAddonQuantity) : null,
    priceId,
    recognized,
  }
}

export function isPaidPlan(plan: string | null | undefined): plan is 'pro' | 'team' {
  return plan === 'pro' || plan === 'team'
}

export function inviteAllowed(seats: number, memberCount: number): boolean {
  return memberCount < seats
}

export function viewerCap(extra: number): number {
  const addon = Number.isFinite(extra) && extra > 0 ? Math.min(100, Math.floor(extra)) : 0
  return INCLUDED_VIEWERS + addon
}

export function seatLimitMessage(role: 'operator' | 'viewer', legacy: boolean): string {
  if (legacy) return 'add a seat in the billing portal'
  if (role === 'operator') return 'add an operator for $25 per month'
  return 'add a viewer for $10 per month'
}
