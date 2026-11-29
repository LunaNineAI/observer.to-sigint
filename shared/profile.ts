export const INDUSTRIES = [
  'firm',
  'retail',
  'hospitality',
  'healthcare',
  'finance',
  'logistics',
  'property',
  'education',
  'government',
  'other',
] as const

export const COMPANY_SIZES = ['1', '2-10', '11-50', '51-200', '201-1000', '1000+'] as const

export const USECASES = [
  'pci',
  'rogue',
  'walk',
  'clients',
  'internal',
  'event',
  'evaluating',
  'other',
] as const

export const AUDIENCES = ['organization', 'clients', 'both'] as const

export const PLACE_COUNTS = ['1', '2-5', '6-20', '21+'] as const

export type Industry = (typeof INDUSTRIES)[number]
export type CompanySize = (typeof COMPANY_SIZES)[number]
export type Usecase = (typeof USECASES)[number]
export type Audience = (typeof AUDIENCES)[number]
export type PlaceCount = (typeof PLACE_COUNTS)[number]

export interface AccountProfile {
  firstName: string
  lastName: string
  title: string
  company: string
  website: string
  industry: Industry
  companySize: CompanySize
  linkedin: string
  x: string
  usecase: Usecase
  audience: Audience
  placeCount: PlaceCount
  planNote: string
}

export const INDUSTRY_LABELS: Record<Industry, string> = {
  firm: 'Security firm or MSP',
  retail: 'Retail',
  hospitality: 'Hospitality',
  healthcare: 'Healthcare',
  finance: 'Financial services or payments',
  logistics: 'Warehouse, logistics, or manufacturing',
  property: 'Property or facilities',
  education: 'Education',
  government: 'Government',
  other: 'Other',
}

export const COMPANY_SIZE_LABELS: Record<CompanySize, string> = {
  '1': 'Just me',
  '2-10': '2 to 10',
  '11-50': '11 to 50',
  '51-200': '51 to 200',
  '201-1000': '201 to 1000',
  '1000+': 'More than 1000',
}

export const USECASE_LABELS: Record<Usecase, string> = {
  pci: 'PCI DSS 11.2.1 evidence',
  rogue: 'Rogue access point and evil-twin monitoring',
  walk: 'Walk a place I am responsible for',
  clients: 'Client sites for a firm',
  internal: 'Internal IT for my company',
  event: 'An event or temporary venue',
  evaluating: 'Evaluating Observer.to',
  other: 'Other',
}

export const AUDIENCE_LABELS: Record<Audience, string> = {
  organization: 'My organization',
  clients: 'Client sites',
  both: 'Both',
}

export const PLACE_COUNT_LABELS: Record<PlaceCount, string> = {
  '1': '1',
  '2-5': '2 to 5',
  '6-20': '6 to 20',
  '21+': 'More than 20',
}

const INDUSTRY_SET = new Set<string>(INDUSTRIES)
const SIZE_SET = new Set<string>(COMPANY_SIZES)
const USE_SET = new Set<string>(USECASES)
const AUDIENCE_SET = new Set<string>(AUDIENCES)
const PLACE_SET = new Set<string>(PLACE_COUNTS)
const HANDLE = /^@?[A-Za-z0-9_]{1,15}$/

function text(value: unknown, max: number, required: boolean): string | null {
  if (typeof value !== 'string') return required ? null : ''
  const trimmed = value.trim()
  if (!trimmed) return required ? null : ''
  if (trimmed.length > max) return null
  return trimmed
}

function choice<T extends string>(value: unknown, allowed: Set<string>): T | null {
  if (typeof value !== 'string' || !allowed.has(value)) return null
  return value as T
}

function website(value: unknown): string | null {
  const trimmed = text(value, 200, false)
  if (trimmed == null) return null
  if (!trimmed) return ''
  const withScheme = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`
  try {
    const url = new URL(withScheme)
    if (url.protocol !== 'https:' && url.protocol !== 'http:') return null
    if (!url.hostname.includes('.')) return null
    return url.toString().slice(0, 200)
  } catch {
    return null
  }
}

function linkedin(value: unknown): string | null {
  const trimmed = text(value, 200, false)
  if (trimmed == null) return null
  if (!trimmed) return ''
  const withScheme = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`
  try {
    const url = new URL(withScheme)
    if (url.hostname !== 'linkedin.com' && !url.hostname.endsWith('.linkedin.com')) return null
    return url.toString().slice(0, 200)
  } catch {
    return null
  }
}

function xHandle(value: unknown): string | null {
  const trimmed = text(value, 16, false)
  if (trimmed == null) return null
  if (!trimmed) return ''
  if (!HANDLE.test(trimmed)) return null
  return trimmed.replace(/^@/, '')
}

export function asAccountProfile(value: unknown): AccountProfile | null {
  if (!value || typeof value !== 'object') return null
  const record = value as Record<string, unknown>
  const firstName = text(record.firstName, 80, true)
  const lastName = text(record.lastName, 80, true)
  const title = text(record.title, 80, true)
  const company = text(record.company, 120, true)
  const site = website(record.website)
  const industry = choice<Industry>(record.industry, INDUSTRY_SET)
  const companySize = choice<CompanySize>(record.companySize, SIZE_SET)
  const social = linkedin(record.linkedin)
  const handle = xHandle(record.x)
  const usecase = choice<Usecase>(record.usecase, USE_SET)
  const audience = choice<Audience>(record.audience, AUDIENCE_SET)
  const placeCount = choice<PlaceCount>(record.placeCount, PLACE_SET)
  const planNote = text(record.planNote, 500, false)
  if (!firstName || !lastName || !title || !company || site == null || !industry || !companySize) return null
  if (social == null || handle == null || !usecase || !audience || !placeCount || planNote == null) return null
  return {
    firstName,
    lastName,
    title,
    company,
    website: site,
    industry,
    companySize,
    linkedin: social,
    x: handle,
    usecase,
    audience,
    placeCount,
    planNote,
  }
}

export function profileUnlocksApp(accepted: boolean | null, completed: boolean | null): boolean {
  return accepted === true && completed === true
}

export function profileSegments(profile: AccountProfile | null | undefined): {
  usecase: string
  industry: string
  companySize: string
  audience: string
  placeCount: string
} {
  return {
    usecase: profile?.usecase ?? '',
    industry: profile?.industry ?? '',
    companySize: profile?.companySize ?? '',
    audience: profile?.audience ?? '',
    placeCount: profile?.placeCount ?? '',
  }
}
