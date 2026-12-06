import type { MetadataRoute } from "next";

/** Web app manifest (served at /manifest.webmanifest; Next adds the <link rel="manifest"> tag). */
export default function manifest(): MetadataRoute.Manifest {
  return {
    id: "/",
    name: "unpick",
    short_name: "unpick",
    description: "Take a part out of any song and play it yourself. Runs on your device, so the file is never uploaded.",
    start_url: "/",
    scope: "/",
    display: "standalone",
    orientation: "any",
    background_color: "#121211",
    theme_color: "#121211",
    categories: ["music", "entertainment", "utilities"],
    icons: [
      { src: "/icons/icon-192.png", sizes: "192x192", type: "image/png", purpose: "any" },
      { src: "/icons/icon-512.png", sizes: "512x512", type: "image/png", purpose: "any" },
      { src: "/icons/icon-maskable-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
      { src: "/icons/icon.svg", sizes: "any", type: "image/svg+xml", purpose: "any" },
    ],
  };
}
