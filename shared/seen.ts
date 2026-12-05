/** Clock time when the stamp is today, otherwise a short date. */
export function shortWhen(iso: string, now = new Date()): { short: string; full: string } {
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return { short: iso, full: iso }
  const full = date.toLocaleString()
  const sameDay = date.getFullYear() === now.getFullYear()
    && date.getMonth() === now.getMonth()
    && date.getDate() === now.getDate()
  const short = sameDay
    ? date.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })
    : date.toLocaleDateString([], { month: 'short', day: 'numeric' })
  return { short, full }
}

function validStamps(stamps: readonly (string | null | undefined)[]): string[] {
  return stamps.filter((stamp): stamp is string => Boolean(stamp) && !Number.isNaN(Date.parse(stamp ?? '')))
}

/** Newest valid ISO stamp. Catalog stamps compare in chronological order. */
export function latestSeen(stamps: readonly (string | null | undefined)[]): string | null {
  const valid = validStamps(stamps)
  if (valid.length === 0) return null
  return valid.reduce((best, stamp) => stamp > best ? stamp : best)
}

/** Earliest valid ISO stamp. */
export function earliestSeen(stamps: readonly (string | null | undefined)[]): string | null {
  const valid = validStamps(stamps)
  if (valid.length === 0) return null
  return valid.reduce((best, stamp) => stamp < best ? stamp : best)
}

/** Name for a radio that has left the latest sweep. A live radio keeps its name. */
export function quietLabel(name: string, broadcasting: boolean, lastSeen: string | null, now = new Date()): string {
  if (broadcasting || !lastSeen || Number.isNaN(Date.parse(lastSeen))) return name
  const when = shortWhen(lastSeen, now).short
  if (!when) return name
  return `${name} · last seen ${when}`
}
