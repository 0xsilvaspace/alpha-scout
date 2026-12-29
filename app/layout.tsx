import type { Metadata } from "next";
import { Analytics } from "@vercel/analytics/next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Alpha Scout: Free Opportunities, Checked Against Official Sources",
  description:
    "Free scholarships, grants, hackathons, remote jobs, AI tools, cloud and software, open to Nigerians. Most listings verified against official sources, updated every 24 hours, with every card showing its verification status.",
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
