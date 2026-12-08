import type { Metadata, Viewport } from "next";
import { Archivo, IBM_Plex_Mono, Newsreader } from "next/font/google";
import "./globals.css";
import { Header } from "@/components/layout/Header";
import { Footer } from "@/components/layout/Footer";
import { StudioProvider } from "@/components/studio/StudioProvider";
import { TooltipProvider } from "@/components/ui/tooltip";
import { ServiceWorkerRegister } from "@/components/pwa/ServiceWorkerRegister";
import { InstallPrompt } from "@/components/pwa/InstallPrompt";
import { SpeedInsights } from "@vercel/speed-insights/next";

// Type system: design-system/unpick/MASTER.md section 2. Archivo (with the width axis) for UI,
// headings and engraved labels; IBM Plex Mono for every value; Newsreader for manual prose only.
const archivo = Archivo({ subsets: ["latin"], axes: ["wdth"], variable: "--font-archivo", display: "swap" });
const plexMono = IBM_Plex_Mono({ subsets: ["latin"], weight: ["400", "500"], variable: "--font-plex-mono", display: "swap" });
const newsreader = Newsreader({
  subsets: ["latin"],
  axes: ["opsz"],
  style: ["normal", "italic"],
  variable: "--font-newsreader",
  display: "swap",
});

export const metadata: Metadata = {
  title: { default: "unpick · Take a part out of any song, in your browser", template: "%s · unpick" },
  description:
    "Take the drums, bass, vocals, guitar or piano out of a song and play along to what's left. It runs in your browser, so the file is never uploaded.",
  applicationName: "unpick",
  // manifest.webmanifest is linked automatically from src/app/manifest.ts.
  appleWebApp: { capable: true, title: "unpick", statusBarStyle: "black" },
  icons: {
    icon: [
      { url: "/icons/icon-192.png", sizes: "192x192", type: "image/png" },
      { url: "/icons/favicon.svg", type: "image/svg+xml" },
    ],
    apple: [{ url: "/icons/apple-touch-icon.png", sizes: "180x180" }],
  },
  formatDetection: { telephone: false },
};

export const viewport: Viewport = {
  themeColor: "#121211",
  colorScheme: "dark",
  viewportFit: "cover",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={`dark ${archivo.variable} ${plexMono.variable} ${newsreader.variable} h-full antialiased`}>
      <body className="flex min-h-full flex-col">
        <a href="#main" className="sr-only focus:not-sr-only focus:fixed focus:inline-flex focus:min-h-11 focus:items-center focus:left-3 focus:top-3 focus:z-50 focus:rounded-md focus:bg-signal focus:px-3 focus:py-2 focus:font-semibold focus:text-on-signal">
          Skip to content
        </a>
        <TooltipProvider>
          <StudioProvider>
            <Header />
            <main id="main" tabIndex={-1} className="flex-1 outline-none">{children}</main>
            <Footer />
            <InstallPrompt />
            <ServiceWorkerRegister />
          </StudioProvider>
        </TooltipProvider>
        <SpeedInsights />
      </body>
    </html>
  );
}
