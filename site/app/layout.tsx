import type { Metadata } from "next";
import Script from "next/script";
import { marketingConfigSource } from "../lib/umami";
import ThemeToggle from "./ThemeToggle";
import { themeKey } from "./theme";
import "@fontsource/aileron/400.css";
import "@fontsource/aileron/600.css";
import "@fontsource/aileron/700.css";
import "@fontsource/ibm-plex-mono/400.css";
import "@fontsource/ibm-plex-mono/500.css";
import "./globals.css";

export const metadata: Metadata = {
  metadataBase: new URL("https://observer.to"),
  title: "Observer.to",
  description:
    "Home defense for a place you are responsible for. Observer.to records public wireless signals, reads Wi-Fi motion, tightens this Mac, and logs scans of decoy ports on a network you own.",
  openGraph: {
    images: [
      {
        url: "/demo/harbor-map.jpg",
        width: 1024,
        height: 559,
        alt: "Observer.to demo on the Map tab, showing the Harbor Annex walk on a street map with Harbor Guest, the lobby beacon, Annex IoT, Harbor Annex, the serving tower, and this device.",
      },
    ],
  },
};

const themeInit = `(() => {
  try {
    const saved = window.localStorage.getItem(${JSON.stringify(themeKey)});
    const theme = saved === "light" || saved === "dark"
      ? saved
      : window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
    document.documentElement.dataset.theme = theme;
  } catch {
    document.documentElement.dataset.theme = "light";
  }
})();`;

export default function RootLayout({ children }: LayoutProps<"/">) {
  const host = process.env.NEXT_PUBLIC_UMAMI_HOST ?? "";
  const websiteId = process.env.NEXT_PUBLIC_UMAMI_WEBSITE_ID ?? "";
  const tracker = host !== "" && websiteId !== "";
  return (
    <html lang="en" suppressHydrationWarning>
      <head>
        <link
          rel="preload"
          href="/fonts/geist/Geist-Variable.woff2"
          as="font"
          type="font/woff2"
          crossOrigin="anonymous"
        />
      </head>
      <body>
        <Script id="theme-init" strategy="beforeInteractive">
          {themeInit}
        </Script>
        <div className="theme-bar">
          <ThemeToggle />
        </div>
        {children}
        {tracker && (
          <>
            <Script id="umami-config" strategy="beforeInteractive">
              {marketingConfigSource(host, websiteId)}
            </Script>
            <Script id="umami-tracker" src={`${host.replace(/\/$/, "")}/o.js`} strategy="beforeInteractive" />
          </>
        )}
      </body>
    </html>
  );
}
