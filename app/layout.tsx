import type { Metadata, Viewport } from "next";
import { Analytics } from "@vercel/analytics/next";
import "./globals.css";

const SITE_URL = "https://alphascout.silvaspace.me";
const TITLE = "Alpha Scout: Free Opportunities, Open to Nigerians";
const DESCRIPTION =
  "Free scholarships, jobs, internships, fellowships and tools, open to Nigerians and verified against official sources. Updated every 24 hours, with every listing showing its verification status.";

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
};

export const metadata: Metadata = {
  metadataBase: new URL(SITE_URL),
  title: TITLE,
  description: DESCRIPTION,
  alternates: { canonical: SITE_URL },
  openGraph: {
    type: "website",
    siteName: "Alpha Scout",
    title: TITLE,
    description: DESCRIPTION,
    url: SITE_URL,
    locale: "en_NG",
    images: [
      {
        url: "/og-image.png",
        width: 1200,
        height: 630,
        alt: "Alpha Scout: free opportunities, open to Nigerians",
      },
    ],
  },
  twitter: {
    card: "summary_large_image",
    title: TITLE,
    description: DESCRIPTION,
    images: ["/og-image.png"],
  },
};

export default function RootLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en">
      <body className="min-h-screen bg-stone-50 text-stone-900 antialiased">
        {children}
        <Analytics />
      </body>
    </html>
  );
}
