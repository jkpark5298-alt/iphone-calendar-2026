import type { Metadata, Viewport } from "next";
import "./globals.css";
import { LegacyMediaUrlFix } from "../components/LegacyMediaUrlFix";
import { StorageArchiveRunner } from "../components/StorageArchiveRunner";
import { HandwritingEditHost } from "../components/HandwritingEditHost";

export const metadata: Metadata = {
  title: "2026년 아이폰 캘린더",
  description: "2026년 아이폰 캘린더 및 일기장",
  robots: { index: false, follow: false },
  manifest: "/manifest.webmanifest",
  icons: {
    icon: [
      { url: "/favicon.png", sizes: "32x32", type: "image/png" },
      { url: "/icon-192.png", sizes: "192x192", type: "image/png" },
      { url: "/icon-512.png", sizes: "512x512", type: "image/png" },
    ],
    apple: [{ url: "/apple-touch-icon.png", sizes: "180x180", type: "image/png" }],
  },
  appleWebApp: {
    capable: true,
    title: "일기장",
    statusBarStyle: "default",
  },
};

export const viewport: Viewport = {
  themeColor: "#53675e",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="ko">
      <body>
        <LegacyMediaUrlFix />
        <StorageArchiveRunner />
        <HandwritingEditHost />
        {children}
      </body>
    </html>
  );
}
