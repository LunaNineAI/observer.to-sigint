import { isUnitedStates, stateCode } from './places.js'

export const CALIFORNIA_ALPR_POLICY_VERSION = '2026-12-03.2'
export const CALIFORNIA_ALPR_HEADING = '## California license plate records'

const OFF = new Set(['ME', 'NH', 'CT'])
const DAY = 24 * 60 * 60 * 1000

export interface PlateDecision {
  allowed: boolean
  retainDays: number | null
  reason: string
}

export function normalizePlate(value: string): string | null {
  const text = value.toUpperCase().replace(/[^A-Z0-9]/g, '')
  if (text.length < 2 || text.length > 8) return null
  if (!/[A-Z]/.test(text) || !/\d/.test(text)) return null
  return text
}

export function plateDecision(region: string | null | undefined, country: string | null | undefined, policyText: string): PlateDecision {
  if (!isUnitedStates(country)) return { allowed: false, retainDays: null, reason: 'plate text stays off outside the United States' }
  const code = stateCode(region)
  if (!code) return { allowed: false, retainDays: null, reason: 'plate text stays off until the site state is known' }
  if (OFF.has(code)) return { allowed: false, retainDays: null, reason: `plate text stays off in ${code}` }
  if (code === 'CA' && !californiaPolicyReady(policyText)) {
    return { allowed: false, retainDays: null, reason: 'the California plate policy is not published' }
  }
  return { allowed: true, retainDays: code === 'AR' ? 60 : 30, reason: code === 'AR' ? 'Arkansas keeps plate text for 60 days' : 'plate text is kept for 30 days' }
}

export function californiaPolicyReady(policyText: string): boolean {
  return policyText.includes(CALIFORNIA_ALPR_HEADING) && policyText.includes(CALIFORNIA_ALPR_POLICY_VERSION)
}

export function plateExpiresAt(observedAt: Date, retainDays: number): Date {
  return new Date(observedAt.getTime() + retainDays * DAY)
}
