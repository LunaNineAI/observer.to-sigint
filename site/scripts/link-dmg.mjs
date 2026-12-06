import { lstatSync, mkdirSync, readlinkSync, symlinkSync, unlinkSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const siteRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const destDir = path.join(siteRoot, "public", "release");
const names = ["Observer.to.dmg", "Observer.to_amd64.deb", "Observer.to_arm64.deb"];

mkdirSync(destDir, { recursive: true });

function currentLink(dest) {
  try {
    return lstatSync(dest);
  } catch (error) {
    if (error && typeof error === "object" && "code" in error && error.code === "ENOENT") {
      return null;
    }
    throw error;
  }
}

function sourceReady(source) {
  try {
    return lstatSync(source).isFile();
  } catch (error) {
    if (error && typeof error === "object" && "code" in error && error.code === "ENOENT") {
      return false;
    }
    throw error;
  }
}

for (const name of names) {
  const source = path.resolve(siteRoot, "../release", name);
  const dest = path.join(destDir, name);
  const relativeTarget = path.relative(destDir, source);
  const existing = currentLink(dest);
  if (!sourceReady(source)) {
    if (existing) unlinkSync(dest);
    console.log(`release/${name} is not built yet. /release/${name} will 404 until it is built.`);
    continue;
  }
  if (existing?.isSymbolicLink() && readlinkSync(dest) === relativeTarget) continue;
  if (existing) unlinkSync(dest);
  symlinkSync(relativeTarget, dest);
}
