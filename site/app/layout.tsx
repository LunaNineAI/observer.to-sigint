import type { Metadata } from "next";
import Script from "next/script";
import { marketingConfigSource } from "../lib/umami";
import "./globals.css";

export const metadata: Metadata = {
  metadataBase: new URL("https://observer.to"),
  title: "Observer.to",
  description:
    "Quarterly rogue access point evidence for a place you are responsible for. Observer.to walks the site, diffs the radios it hears against your inventory, and alerts you. PCI DSS 11.2.1 wireless scanning, including sites that do not run their own Wi-Fi.",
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

export default function RootLayout({ children }: LayoutProps<"/">) {
  const host = process.env.NEXT_PUBLIC_UMAMI_HOST ?? "";
  const websiteId = process.env.NEXT_PUBLIC_UMAMI_WEBSITE_ID ?? "";
  const tracker = host !== "" && websiteId !== "";
  return (
    <html lang="en">
      <body>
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
