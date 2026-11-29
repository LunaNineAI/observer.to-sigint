import { isCompEmail } from './comp.js'
import { ApiError } from './http.js'

export function requireOperatingAccount(email: string, message: string): void {
  if (!isCompEmail(email)) throw new ApiError(403, message)
}
