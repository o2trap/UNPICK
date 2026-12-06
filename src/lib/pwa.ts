/**
 * PWA helpers: platform detection for the install prompt, the deferred `beforeinstallprompt`
 * event, persistent-storage requests and service-worker registration. Browser-only functions
 * guard against SSR; the pure detection functions take their inputs so they can be unit-tested.
 */
import { cachedModelSummary } from "@/lib/storage/model-cache";

/** Chromium's install event (not in lib.dom). */
export interface BeforeInstallPromptEvent extends Event {
  readonly platforms: string[];
  readonly userChoice: Promise<{ outcome: "accepted" | "dismissed"; platform: string }>;
  prompt(): Promise<void>;
}

export type InstallOutcome = "accepted" | "dismissed" | "unavailable";
export type PersistResult = "granted" | "denied" | "unsupported";

/** How (and whether) this browser can add unpick to the home screen. */
export type InstallMethod =
  /** Chromium fired beforeinstallprompt: a real "Install" button can call prompt(). */
  | "prompt"
  /** iOS/iPadOS browser with a Share → Add to Home Screen menu (Safari, and Chrome/Edge/Firefox on iOS 16.4+). */
  | "ios"
  /** iOS in-app browser (Instagram, Facebook, …) that has no Add to Home Screen: open in Safari first. */
  | "ios-in-app"
  /** Already running as an installed app. */
  | "installed"
  /** No install path we can offer honestly. */
  | "none";

// Legacy key from the app's old name (DRUMLESS), kept so existing users keep their prefs.
export const INSTALL_DISMISS_KEY = "drumless:install-dismissed";
export const SW_URL = "/sw.js";

/** iPhone/iPod/iPad, including iPadOS 13+ which reports a desktop Mac user agent but has touch. */
export function isIOSDevice(userAgent: string, maxTouchPoints = 0): boolean {
  if (/iPhone|iPad|iPod/i.test(userAgent)) return true;
  return /Macintosh/i.test(userAgent) && maxTouchPoints > 1;
}

/** Known iOS in-app web views without the Share sheet's "Add to Home Screen" action. */
export function isIOSInAppBrowser(userAgent: string): boolean {
  return /FBAN|FBAV|Instagram|Line\/|Twitter|Snapchat|TikTok|musical_ly|LinkedInApp|GSA\//i.test(userAgent);
}

export function resolveInstallMethod(input: {
  userAgent: string;
  maxTouchPoints: number;
  standalone: boolean;
  hasDeferredPrompt: boolean;
}): InstallMethod {
  if (input.standalone) return "installed";
  if (input.hasDeferredPrompt) return "prompt";
  if (isIOSDevice(input.userAgent, input.maxTouchPoints)) {
    return isIOSInAppBrowser(input.userAgent) ? "ios-in-app" : "ios";
  }
  return "none";
}

/** True when running from the home screen / as an installed app. */
export function isStandalone(): boolean {
  if (typeof window === "undefined") return false;
  const nav = navigator as Navigator & { standalone?: boolean };
  if (nav.standalone === true) return true;
  return ["standalone", "fullscreen", "minimal-ui", "window-controls-overlay"].some(
    (m) => typeof window.matchMedia === "function" && window.matchMedia(`(display-mode: ${m})`).matches,
  );
}

export function currentInstallMethod(): InstallMethod {
  if (typeof window === "undefined") return "none";
  return resolveInstallMethod({
    userAgent: navigator.userAgent,
    maxTouchPoints: navigator.maxTouchPoints ?? 0,
    standalone: isStandalone() || installedThisSession,
    hasDeferredPrompt: deferredPrompt !== null,
  });
}

// ---------------------------------------------------------------------------------------------
// Dismissal (localStorage; failures, e.g. private mode quotas, just mean "not remembered")

export function isInstallDismissed(): boolean {
  try {
    return typeof localStorage !== "undefined" && localStorage.getItem(INSTALL_DISMISS_KEY) === "1";
  } catch {
    return false;
  }
}

export function setInstallDismissed(dismissed: boolean): void {
  try {
    if (dismissed) localStorage.setItem(INSTALL_DISMISS_KEY, "1");
    else localStorage.removeItem(INSTALL_DISMISS_KEY);
  } catch {
    /* storage unavailable */
  }
  emit();
}

// ---------------------------------------------------------------------------------------------
// Deferred install prompt (captured once per page, shared by every InstallPrompt instance)

let deferredPrompt: BeforeInstallPromptEvent | null = null;
let installedThisSession = false;
let capturing = false;
const listeners = new Set<() => void>();

function emit() {
  for (const l of listeners) l();
}

/** Idempotent. Call as early as possible so the event isn't missed before the UI mounts. */
export function startInstallCapture(): void {
  if (capturing || typeof window === "undefined") return;
  capturing = true;
  window.addEventListener("beforeinstallprompt", (e) => {
    e.preventDefault(); // keep the event so our own button can show the browser's dialog
    deferredPrompt = e as BeforeInstallPromptEvent;
    emit();
  });
  window.addEventListener("appinstalled", () => {
    deferredPrompt = null;
    installedThisSession = true;
    emit();
  });
  const mq = typeof window.matchMedia === "function" ? window.matchMedia("(display-mode: standalone)") : null;
  mq?.addEventListener?.("change", emit);
}

/** Subscribe to install-state changes (prompt captured/consumed, installed, dismissed). */
export function subscribeInstallState(listener: () => void): () => void {
  startInstallCapture();
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** Shows the browser's install dialog. Each captured event can only be used once. */
export async function promptInstall(): Promise<InstallOutcome> {
  const e = deferredPrompt;
  if (!e) return "unavailable";
  deferredPrompt = null;
  emit();
  try {
    await e.prompt();
    const choice = await e.userChoice;
    if (choice.outcome === "accepted") installedThisSession = true;
    emit();
    return choice.outcome;
  } catch {
    return "unavailable";
  }
}

// ---------------------------------------------------------------------------------------------
// Persistent storage

/**
 * Asks the browser to exempt this origin's storage (including cached models) from automatic
 * eviction. Chromium and Safari decide silently; Firefox shows a permission prompt, so callers
 * that run without a user gesture should pass `{ allowPrompt: false }` (skips Firefox in a tab).
 */
export async function requestPersistentStorage(opts: { allowPrompt?: boolean } = {}): Promise<PersistResult> {
  if (typeof navigator === "undefined" || !navigator.storage?.persist) return "unsupported";
  try {
    if (navigator.storage.persisted && (await navigator.storage.persisted())) return "granted";
    const mayPrompt = /Firefox\//.test(navigator.userAgent) && !isStandalone();
    if (mayPrompt && opts.allowPrompt === false) return "denied";
    return (await navigator.storage.persist()) ? "granted" : "denied";
  } catch {
    return "unsupported";
  }
}

export async function isStoragePersisted(): Promise<boolean | null> {
  if (typeof navigator === "undefined" || !navigator.storage?.persisted) return null;
  try {
    return await navigator.storage.persisted();
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------------------------------------
// Service worker

/**
 * ONNX Runtime files the separation worker imports at runtime. ort.all uses the JSEP build for
 * both WebGPU and WebAssembly. They never appear in the page's own resource list.
 */
export const ORT_RUNTIME_URLS = ["/ort/ort.all.min.mjs", "/ort/ort-wasm-simd-threaded.jsep.mjs", "/ort/ort-wasm-simd-threaded.jsep.wasm"] as const;
/**
 * The CPU-only runtime: what the separation worker loads on iOS (and wherever WebGPU isn't
 * used). Much lighter for Safari to compile than the JSEP build.
 */
export const ORT_CPU_RUNTIME_URLS = ["/ort/ort.wasm.min.mjs", "/ort/ort-wasm-simd-threaded.mjs", "/ort/ort-wasm-simd-threaded.wasm"] as const;
/** The MP3 encoder the export worker loads at runtime (small). */
export const ENCODER_URLS = ["/encoders/mp3.wasm"] as const;

function waitForController(timeoutMs: number): Promise<boolean> {
  if (navigator.serviceWorker.controller) return Promise.resolve(true);
  return new Promise((resolve) => {
    const done = (ok: boolean) => {
      clearTimeout(timer);
      navigator.serviceWorker.removeEventListener("controllerchange", onChange);
      resolve(ok);
    };
    const onChange = () => done(true);
    const timer = setTimeout(() => done(!!navigator.serviceWorker.controller), timeoutMs);
    navigator.serviceWorker.addEventListener("controllerchange", onChange);
  });
}

/**
 * Starts each app worker once and waits until its whole module graph has loaded (it answers a
 * "ping"), then terminates it. Run while the service worker controls the page, this stores the
 * workers' hashed chunks, so tempo detection, separation and export also start offline in a
 * session where they were never used online. Each worker is small; nothing else is loaded.
 */
export async function warmWorkerChunks(timeoutMs = 20000): Promise<void> {
  const factories = [
    () => new Worker(new URL("../workers/analysis.worker.ts", import.meta.url), { type: "module" }),
    () => new Worker(new URL("../workers/separation.worker.ts", import.meta.url), { type: "module" }),
    () => new Worker(new URL("../workers/export.worker.ts", import.meta.url), { type: "module" }),
  ];
  await Promise.all(
    factories.map(
      (make) =>
        new Promise<void>((resolve) => {
          let w: Worker;
          try {
            w = make();
          } catch {
            resolve();
            return;
          }
          const done = () => {
            clearTimeout(timer);
            w.terminate();
            resolve();
          };
          const timer = setTimeout(done, timeoutMs);
          w.addEventListener("message", (e: MessageEvent<{ type?: string }>) => {
            if (e.data?.type === "pong") done();
          });
          w.addEventListener("error", done);
          w.postMessage({ type: "ping" });
        }),
    ),
  );
}

/**
 * Registers /sw.js and hands it the same-origin assets this page already loaded (they were
 * fetched before the worker controlled the page), so the app opens offline after one visit.
 */
export async function registerServiceWorker(): Promise<ServiceWorkerRegistration | null> {
  if (typeof navigator === "undefined" || !("serviceWorker" in navigator)) return null;
  try {
    const reg = await navigator.serviceWorker.register(SW_URL, { scope: "/", updateViaCache: "none" });
    const ready = await navigator.serviceWorker.ready;
    const target = ready.active ?? reg.active;
    if (target) {
      const resources = performance
        .getEntriesByType("resource")
        .map((e) => e.name)
        .filter((u) => {
          try {
            return new URL(u).origin === location.origin;
          } catch {
            return false;
          }
        });
      const page = location.origin + location.pathname;
      // The ONNX Runtime (~30 MB) is only stored ahead of use for people who will process offline:
      // the installed app, or anyone who already has a separation model on this device.
      const models = await cachedModelSummary().catch(() => null);
      const wantsRuntime = isStandalone() || (!!models && Object.values(models).some(Boolean));
      const ortUrls = isIOSDevice(navigator.userAgent, navigator.maxTouchPoints) ? ORT_CPU_RUNTIME_URLS : ORT_RUNTIME_URLS;
      const runtime = [...ENCODER_URLS, ...(wantsRuntime ? ortUrls : [])].map((u) => location.origin + u);
      target.postMessage({ type: "CACHE_URLS", urls: [page, ...resources, ...runtime], pages: [page] });
      // Worker chunks are fetched only when a worker starts; load them once under the service
      // worker's control so every feature also starts offline.
      if (await waitForController(5000)) await warmWorkerChunks();
    }
    return reg;
  } catch (err) {
    console.warn("[unpick] service worker registration failed", err);
    return null;
  }
}
