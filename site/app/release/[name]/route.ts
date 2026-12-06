import { createReadStream, existsSync } from "node:fs";
import path from "node:path";
import { Readable } from "node:stream";
import { connection } from "next/server";

const releases: Record<string, { type: string; env: string; disk: string }> = {
  "Observer.to.dmg": {
    type: "application/x-apple-diskimage",
    env: "MAC_DMG_PATH",
    disk: "/var/observer/Observer.to.dmg",
  },
  "Observer.to_amd64.deb": {
    type: "application/vnd.debian.binary-package",
    env: "LINUX_DEB_AMD64_PATH",
    disk: "/var/observer/Observer.to_amd64.deb",
  },
  "Observer.to_arm64.deb": {
    type: "application/vnd.debian.binary-package",
    env: "LINUX_DEB_ARM64_PATH",
    disk: "/var/observer/Observer.to_arm64.deb",
  },
};

export async function GET(
  _request: Request,
  context: { params: Promise<{ name: string }> },
) {
  await connection();
  const { name } = await context.params;
  const release = releases[name];
  if (!release) return new Response("not found", { status: 404 });

  if (name === "Observer.to.dmg") {
    const redirect = process.env.MAC_DMG_URL?.trim();
    if (redirect?.startsWith("https://")) return Response.redirect(redirect, 302);
  }

  const candidates = [
    process.env[release.env],
    release.disk,
    path.join(process.cwd(), "..", "release", name),
    path.join(process.cwd(), "public", "release", name),
  ].filter((candidate): candidate is string => Boolean(candidate));
  const file = candidates.find((candidate) => existsSync(candidate));
  if (!file) return new Response("not found", { status: 404 });

  const stream = Readable.toWeb(createReadStream(file)) as ReadableStream;
  return new Response(stream, {
    headers: {
      "Content-Type": release.type,
      "Content-Disposition": `attachment; filename="${name}"`,
      "Cache-Control": "public, max-age=300",
    },
  });
}
