import { stateCode, zipCode } from '../../shared/places.js'

export interface ApiErrorDetails {
  postal?: string
  region?: string
}

export class ApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
    readonly details?: ApiErrorDetails,
  ) {
    super(message)
  }
}

export function apiErrorResponse(error: unknown): { status: number; body: { error: string; postal?: string; region?: string } } {
  const status = error instanceof ApiError ? error.status : 500
  const message = error instanceof Error && error.message ? error.message : 'request failed'
  const body: { error: string; postal?: string; region?: string } = { error: message }
  if (!(error instanceof ApiError) || !error.details) return { status, body }
  const postal = zipCode(error.details.postal ?? null)
  const region = stateCode(error.details.region ?? null)
  if (postal) body.postal = postal
  if (region) body.region = region
  return { status, body }
}
