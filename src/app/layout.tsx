import type { Metadata, Viewport } from "next";
import "./globals.css";
import PwaRegister from "@/components/PwaRegister";
import { BRAND } from "@/lib/tenantConfig";

export const metadata: Metadata = {
  title: `${BRAND.appName} | ${BRAND.tagline}`,
  description: `${BRAND.crmLabel} — Call tracking, lead management, and attendance CRM`,
  appleWebApp: {
    capable: true,
    statusBarStyle: "black-translucent",
    title: BRAND.appName,
  },
  icons: {
    icon: [
      { url: BRAND.faviconUrl, sizes: "48x48" },
      { url: BRAND.icon192Url, sizes: "192x192", type: "image/png" },
    ],
    shortcut: BRAND.faviconUrl,
    apple: BRAND.icon192Url,
  },
};

export const viewport: Viewport = {
  themeColor: "#0B1B3D",
  width: "device-width",
  initialScale: 1,
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en">
      <body className="min-h-screen bg-slate-50 text-slate-900 antialiased">
        <PwaRegister />
        {children}
      </body>
    </html>
  );
}
