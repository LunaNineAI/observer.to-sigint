export function analyticsHost(value: string): boolean
export function publicAnalyticsPath(method: string, pathname: string): boolean
export function signAnalyticsCookie(userId: string, secret: string, now?: number): string
export function verifyAnalyticsCookie(token: string, secret: string, now?: number): string | null
export function readCookie(header: string, name: string): string
export function cookieWithout(header: string, name: string): string
export const ANALYTICS_HOST: string
export const ANALYTICS_COOKIE: string
export const ANALYTICS_MAX_AGE: number
