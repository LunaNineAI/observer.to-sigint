export const SCAN_BATCH_COUNT = 100
export const SCAN_BATCH_BYTES = 6_000_000

function byteLength(value: string): number {
  return new TextEncoder().encode(value).length
}

export function packScanBatches<T>(
  scans: T[],
  body: (batch: T[]) => string,
  maxCount = SCAN_BATCH_COUNT,
  maxBytes = SCAN_BATCH_BYTES,
): T[][] {
  const batches: T[][] = []
  let current: T[] = []
  for (const scan of scans) {
    const next = [...current, scan]
    if (current.length > 0 && (next.length > maxCount || byteLength(body(next)) > maxBytes)) {
      batches.push(current)
      current = [scan]
      continue
    }
    current = next
  }
  if (current.length > 0) batches.push(current)
  return batches
}
