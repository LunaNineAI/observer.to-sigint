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

    const headers = [
      { key: "Strict-Transport-Security", value: "max-age=15552000; includeSubDomains" },
    ];
    if (runtime === "production") {
      headers.push({ key: "Content-Security-Policy", value: "upgrade-insecure-requests" });
    }
    return [{ source: "/:path*", headers }];
  },
};

export default nextConfig;
