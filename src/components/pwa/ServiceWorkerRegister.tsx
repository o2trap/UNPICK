"use client";
import { useEffect } from "react";
import { registerServiceWorker, requestPersistentStorage, startInstallCapture } from "@/lib/pwa";

/**
 * Mount once in the root layout. Registers /sw.js in production builds (after the page has
 * loaded, so it never competes with first paint), starts capturing `beforeinstallprompt` early,
 * and asks for persistent storage so cached models are not evicted automatically.
 * Renders nothing.
 */
export function ServiceWorkerRegister() {
  useEffect(() => {
    startInstallCapture();
    if (process.env.NODE_ENV !== "production") return;

    let cancelled = false;
    const run = () => {
      if (cancelled) return;
      void registerServiceWorker();
      // No user gesture here: never trigger Firefox's permission prompt from page load.
      void requestPersistentStorage({ allowPrompt: false });
    };
    if (document.readyState === "complete") run();
    else window.addEventListener("load", run, { once: true });
    return () => {
      cancelled = true;
      window.removeEventListener("load", run);
    };
  }, []);
  return null;
}
