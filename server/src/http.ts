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
  // A stray error string can name a query, a host, or a path inside the
  // service, so the client is told only that the request failed.
  if (!(error instanceof ApiError)) {
    console.error('request failed', error)
    return { status: 500, body: { error: 'request failed' } }
  }
  const body: { error: string; postal?: string; region?: string } = { error: error.message || 'request failed' }
  if (!error.details) return { status: error.status, body }
  const postal = zipCode(error.details.postal ?? null)
  const region = stateCode(error.details.region ?? null)
  if (postal) body.postal = postal
  if (region) body.region = region
  return { status: error.status, body }
}
