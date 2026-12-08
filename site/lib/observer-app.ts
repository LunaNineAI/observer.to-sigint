import { readFile } from "node:fs/promises";
import path from "node:path";
import { APP_CONTENT_SECURITY_POLICY } from "./appCsp";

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
