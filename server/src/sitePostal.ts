import {
  boundaryCenter,
  sitePostalProblem,
  sitePostalProblemMessage,
  type SiteBoundary,
  type SiteDraft,
  type SiteRecord,
} from '../../shared/sites.js'
import type { PlaceParts } from './geocode.js'
import { ApiError } from './http.js'

export async function assertSitePostal(
  draft: SiteDraft,
  existing: SiteRecord | null,
  lookup: (lat: number, lon: number) => Promise<PlaceParts | null>,
): Promise<void> {
  const address = draft.address ?? existing?.address
  if (!address) return
  const submitted = draft.address != null
  const moved = existing != null && boundaryReplaced(existing.boundary, draft.boundary)
  if (!submitted && !moved) return
  const center = boundaryCenter(draft.boundary)
  if (!center) throw new ApiError(400, sitePostalProblemMessage('unavailable'))
  let parts: PlaceParts | null
  try {
    parts = await lookup(center.lat, center.lon)
  } catch {
    throw new ApiError(400, sitePostalProblemMessage('unavailable'))
  }
  const problem = sitePostalProblem(address, parts)
  if (problem) throw new ApiError(400, sitePostalProblemMessage(problem))
}

function boundaryReplaced(before: SiteBoundary, after: SiteBoundary): boolean {
  return JSON.stringify(before) !== JSON.stringify(after)
}
