import type { Metadata, Viewport } from "next";
import { Inter, JetBrains_Mono } from "next/font/google";
import "./globals.css";
import { Header } from "@/components/layout/Header";
import { Footer } from "@/components/layout/Footer";
import { StudioProvider } from "@/components/studio/StudioProvider";
import { TooltipProvider } from "@/components/ui/tooltip";

const inter = Inter({ variable: "--font-inter", subsets: ["latin"], display: "swap" });
const mono = JetBrains_Mono({ variable: "--font-jetbrains", subsets: ["latin"], display: "swap" });

export const metadata: Metadata = {
  title: { default: "DRUMLESS — Remove drums from any song, in your browser", template: "%s · DRUMLESS" },
  description:
    "AI drum removal for drummers. Remove the drums from your favourite songs and play along — processed entirely on your device. Your music never leaves your browser.",
  applicationName: "DRUMLESS",
};

export const viewport: Viewport = {
  themeColor: "#0a0a0d",
  colorScheme: "dark",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={`dark ${inter.variable} ${mono.variable} h-full antialiased`}>
      <body className="flex min-h-full flex-col">
        <a href="#main" className="sr-only focus:not-sr-only focus:fixed focus:left-3 focus:top-3 focus:z-50 focus:rounded-md focus:bg-violet focus:px-3 focus:py-2 focus:text-white">
          Skip to content
        </a>
        <TooltipProvider>
          <StudioProvider>
            <Header />
            <main id="main" className="flex-1">{children}</main>
            <Footer />
          </StudioProvider>
        </TooltipProvider>
      </body>
    </html>
  );
}
