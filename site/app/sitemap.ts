import type { MetadataRoute } from "next";

const base = "https://observer.to";

// Marketing pages only. /app and /auth are the signed-in shell and the magic
// link step, and /release serves installers: none of them belong in a sitemap.
const pages: { path: string; priority: number; changeFrequency: "weekly" | "monthly" }[] = [
  { path: "", priority: 1, changeFrequency: "weekly" },
  { path: "rogue-access-points", priority: 0.9, changeFrequency: "monthly" },
  { path: "pci-dss-11-2-1", priority: 0.9, changeFrequency: "monthly" },
  { path: "recording", priority: 0.8, changeFrequency: "monthly" },
  { path: "compliance", priority: 0.8, changeFrequency: "monthly" },
  { path: "source", priority: 0.7, changeFrequency: "monthly" },
  { path: "about", priority: 0.6, changeFrequency: "monthly" },
  { path: "privacy", priority: 0.4, changeFrequency: "monthly" },
  { path: "terms", priority: 0.4, changeFrequency: "monthly" },
];

export default function sitemap(): MetadataRoute.Sitemap {
  return pages.map((page) => ({
    url: page.path === "" ? `${base}/` : `${base}/${page.path}`,
    changeFrequency: page.changeFrequency,
    priority: page.priority,
  }));
}
