import { readFile } from "node:fs/promises";
import path from "node:path";

// The app shell is served from the same origin as the API, so `'self'` covers
// fetches. Map tiles are fetched from the two basemap hosts, and analytics is
// the one third-party script. Keep this in sync with the fallback in
// scripts/render-start.mjs and electron/server.ts.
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

export async function observerAppHtml(): Promise<Response> {
  const html = await readFile(path.join(process.cwd(), "..", "dist", "index.html"));
  return new Response(html, {
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control": "no-cache",
      "Strict-Transport-Security": "max-age=15552000; includeSubDomains",
      "X-Content-Type-Options": "nosniff",
      "Referrer-Policy": "no-referrer",
      "Content-Security-Policy": APP_CONTENT_SECURITY_POLICY,
    },
  });
}
