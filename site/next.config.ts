import type { NextConfig } from "next";
import path from "node:path";
import { fileURLToPath } from "node:url";

const nextConfig: NextConfig = {
  poweredByHeader: false,
  turbopack: {
    root: path.dirname(fileURLToPath(import.meta.url)),
  },
  cacheComponents: true,
  partialPrefetching: true,
  async headers() {
    const runtime = process.env.NODE_ENV;
    if (runtime !== "development" && runtime !== "production") {
      throw new Error("Next.js requires NODE_ENV to be development or production");
    }

    // The app shell's policy is set by its route (`lib/observer-app.ts`), and
    // the public proxy sets `upgrade-insecure-requests` for the marketing pages
    // (`scripts/render-start.mjs`). A header rule here would replace the route's
    // value, so only transport security is set at this level.
    const headers = [
      { key: "Strict-Transport-Security", value: "max-age=15552000; includeSubDomains" },
    ];
    return [{ source: "/:path*", headers }];
  },
};

export default nextConfig;
