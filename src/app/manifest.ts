import type { MetadataRoute } from "next";

/** Web app manifest (served at /manifest.webmanifest; Next adds the <link rel="manifest"> tag). */
export default function manifest(): MetadataRoute.Manifest {
  return {
    id: "/",
    name: "DRUMLESS",
    short_name: "DRUMLESS",
    description: "Remove the drums from any song, entirely on your device. Your music never leaves your browser.",
    start_url: "/",
    scope: "/",
    display: "standalone",
    orientation: "any",
    background_color: "#0a0a0d",
    theme_color: "#0a0a0d",
    categories: ["music", "entertainment", "utilities"],
    icons: [
      { src: "/icons/icon-192.png", sizes: "192x192", type: "image/png", purpose: "any" },
      { src: "/icons/icon-512.png", sizes: "512x512", type: "image/png", purpose: "any" },
      { src: "/icons/icon-maskable-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
      { src: "/icons/icon.svg", sizes: "any", type: "image/svg+xml", purpose: "any" },
    ],
  };
}
