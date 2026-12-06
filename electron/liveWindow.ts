export function destroyedObject(error: unknown): boolean {
  return error instanceof Error && error.message === 'Object has been destroyed'
}

export function livePage<T extends { isDestroyed(): boolean }>(page: T | null | undefined): T | null {
  if (!page) return null
  try {
    if (page.isDestroyed()) return null
  } catch (error) {
    if (destroyedObject(error)) return null
    throw error
  }
  return page
}

export function useLive<T extends { isDestroyed(): boolean }>(page: T | null | undefined, fn: (page: T) => void): void {
  const live = livePage(page)
  if (!live) return
  try {
    fn(live)
  } catch (error) {
    if (!destroyedObject(error)) throw error
  }
}
