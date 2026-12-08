// The app shell is served from the same origin as the API, so `'self'` covers
// fetches. Map tiles are fetched from the two basemap hosts, and analytics is
// the one third-party script. Keep this in sync with the fallback in
// scripts/render-start.mjs and electron/server.ts.
//
// Next's `headers()` runs after the route handler and replaces a header of the
// same name, so production reads this value from next.config.ts. The route
// handler carries it for the dev server and for any host that does not apply
// the config.
export const APP_CONTENT_SECURITY_POLICY = [
  "default-src 'self'",
  "script-src 'self' https://analytics.observer.to",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "font-src 'self' data:",
  "connect-src 'self' https://basemap.nationalmap.gov https://services.arcgisonline.com https://analytics.observer.to",
  "media-src 'self' blob:",
  "worker-src 'self' blob:",
  "manifest-src 'self'",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'self'",
  "frame-ancestors 'self'",
].join("; ");
