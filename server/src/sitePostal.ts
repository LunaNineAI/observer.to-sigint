import {
  boundaryCenter,
  sitePostalFound,
  sitePostalProblem,
  sitePostalProblemMessage,
  type LookedUpSitePlace,
  type SiteBoundary,
  type SiteDraft,
  type SiteRecord,
} from '../../shared/sites.js'
import { ApiError } from './http.js'

export async function freshSitePlace<T>(
  lat: number,
  lon: number,
  live: (lat: number, lon: number) => Promise<T | null>,
): Promise<T | null> {
  if (!Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180) return null
  return live(lat, lon)
}

export async function assertSitePostal(
  draft: SiteDraft,
  existing: SiteRecord | null,
  lookup: (lat: number, lon: number) => Promise<LookedUpSitePlace | null>,
): Promise<void> {
  const address = draft.address ?? existing?.address
  if (!address) return
  const submitted = draft.address != null
  const moved = existing != null && boundaryReplaced(existing.boundary, draft.boundary)
  if (!submitted && !moved) return
  const center = boundaryCenter(draft.boundary)
  if (!center) throw new ApiError(400, sitePostalProblemMessage('unavailable'))
  let parts: LookedUpSitePlace | null
  try {
    parts = await lookup(center.lat, center.lon)
  } catch {
    throw new ApiError(400, sitePostalProblemMessage('unavailable'))
  }
  const problem = sitePostalProblem(address, parts)
  if (!problem) return
  const found = sitePostalFound(parts)
  const details = problem === 'zip' && found.postal
    ? { postal: found.postal }
    : problem === 'state' && found.region
      ? { region: found.region }
      : undefined
  throw new ApiError(400, sitePostalProblemMessage(problem, found), details)
}

function boundaryReplaced(before: SiteBoundary, after: SiteBoundary): boolean {
  return JSON.stringify(before) !== JSON.stringify(after)
}
