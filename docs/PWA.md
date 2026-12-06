# Installable app (PWA)

unpick can be installed to the home screen (iPhone/iPad) or as an app (Android, desktop Chrome/Edge). The installed app opens full screen, opens offline after one online visit, and keeps the downloaded separation models on the device so they are not downloaded again.

## Pieces

| File | Role |
| --- | --- |
| `src/app/manifest.ts` | Web app manifest at `/manifest.webmanifest`: name, `display: standalone`, `start_url`/`scope` `/`, colours `#0a0a0d`, icons (any + maskable). |
| `public/icons/` | `icon.svg` / `icon-maskable.svg` are the sources. PNGs: `apple-touch-icon.png` (180), `icon-192.png`, `icon-512.png`, `icon-maskable-512.png` (content inside the 80 % safe zone). Regenerate the PNGs by rendering the SVGs at those sizes (we used headless Chromium). |
| `public/sw.js` | Service worker (plain JS, no build step). |
| `src/lib/pwa.ts` | Platform detection, `beforeinstallprompt` capture, `promptInstall()`, `requestPersistentStorage()`, `registerServiceWorker()`. |
| `src/components/pwa/ServiceWorkerRegister.tsx` | Mounted once in the root layout. Registers the worker (production builds only, after `load`) and asks for persistent storage. |
| `src/components/pwa/InstallPrompt.tsx` | Install UI: `variant="banner"` (dismissible bottom card), `"button"` (header), `"card"` (Settings, also shows whether storage is persistent). |

## Service worker behaviour

- **Nothing large is precached.** On the first visit the page tells the worker which same-origin assets it already loaded, and the worker stores the ones it is allowed to cache, plus the current page. After that the app opens offline.
- **Cache-first:** `/_next/static/*` (content-hashed), `/ort/*` (ONNX Runtime JS + WASM), `/encoders/*`.
- **Stale-while-revalidate:** `/icons/*` (not content-hashed): served from cache, refreshed in the background, so a changed icon arrives on the next visit without a version bump.
- **Worker chunks are warmed.** The analysis, separation and export workers' chunks are only requested when a worker starts, so they never appear in the page's resource list. After registration, once the service worker controls the page, `warmWorkerChunks()` (`src/lib/pwa.ts`) starts each worker, waits for it to answer a `ping` (its whole module graph has loaded through the service worker), then terminates it. Tempo detection, separation and export therefore start offline even in a session where they were never used online.
- **ONNX Runtime and encoder.** `/encoders/mp3.wasm` (130 kB) is always stored on registration. The ONNX Runtime files the separation worker imports (`ort.all.min.mjs` + the JSEP `.mjs`/`.wasm`, ~30 MB; on iPhone/iPad the CPU-only `ort.wasm.min.mjs` + `ort-wasm-simd-threaded.mjs`/`.wasm`, ~15 MB, which is what the worker loads there) are stored on registration only when the app runs installed (standalone) or a separation model is already cached, so a casual visitor doesn't download them. Otherwise they are cached the first time a separation runs while the service worker is in control.
- **Network-first for page navigations**, with a fallback to the cached copy of that path, then to the cached `/`.
- **Never intercepted:** `/models/*`, `/sw.js`, non-GET requests, `Range` requests and cross-origin requests. The models are stored by the app itself in the Cache Storage bucket `drumless-models-v1` (named after the app's old name and kept so existing users keep their downloaded models) (`src/lib/storage/model-cache.ts`). The service worker never reads, writes or deletes that cache. On activate it deletes only its own outdated `drumless-shell-*` caches.
- **Cross-origin isolation is preserved.** Cached entries are the original same-origin `Response` objects, so the `Cross-Origin-Opener-Policy` / `Cross-Origin-Embedder-Policy` headers come back with them. `crossOriginIsolated` stays `true` (and multi-threaded WASM keeps working) when the app is opened offline from cache. This was checked in headless Chromium with an offline reload.
- **Versioning:** caches are named `drumless-shell-{static,pages}-<SHELL_VERSION>` (legacy prefix, kept so old shell caches are still recognised and cleaned up). Bump `SHELL_VERSION` in `public/sw.js` whenever files under `/ort/` or `/encoders/` change, because their names are not content-hashed and they are served cache-first. `/icons/*` is revalidated in the background and needs no bump. The static cache is trimmed to 400 entries, which drops chunks left over from old deploys.
- The worker calls `skipWaiting()` + `clients.claim()`. Navigations are network-first, so an online user always gets the newest HTML, and the newest HTML only references hashed chunks.

## Install prompt

- **Android / desktop Chromium:** `beforeinstallprompt` is captured early (`startInstallCapture()` runs from `ServiceWorkerRegister`), and "Install app" calls the browser's `prompt()`. The browser only fires this event when its own installability criteria are met. Until then no install button is shown.
- **iPhone / iPad:** iOS has no install API, so the UI shows the steps: Share → Add to Home Screen → Add. iPadOS is detected by a Mac user agent plus touch. Known in-app browsers (Instagram, Facebook, …) cannot add to the Home Screen, so the UI asks the user to open the page in Safari first.
- The UI is hidden when the app already runs standalone (`navigator.standalone` or `display-mode: standalone`). Dismissing the banner is remembered in `localStorage` (`drumless:install-dismissed`) and also hides the header button. The Settings card always remains available.

## Persistent storage

`requestPersistentStorage()` calls `navigator.storage.persist()`. On page load it runs without a user gesture, so it is skipped in Firefox tabs, where it would show a permission prompt. Chromium and Safari decide silently (Chromium grants it more readily to installed / frequently used sites). After a Chromium install is accepted, and from the Settings card button, it is requested again with a user gesture. The Settings card shows the real `navigator.storage.persisted()` state.

## Honest caveats

- **iOS Home Screen apps have their own storage, separate from Safari.** Models downloaded in a Safari tab are not visible to the installed app. They download **once more** the first time you process a song in the installed app, and then persist there.
- **iOS can still evict storage** under severe storage pressure, or if the app goes unused for a long time. Home Screen apps are exempt from Safari's 7-day script-storage cap, but not from every kind of cleanup. Removing the icon deletes its data.
- **`persist()` support and policy vary by browser.** The request can be denied, and some browsers don't support it at all. Without persistence, the browser may clear cached models when the device runs low on space. The app then downloads them again; nothing breaks.
- The service worker is registered only in production builds (`next build` / `next start`), not in `next dev`.
- The models are about 90 MB each. Installing the app does not download them. They are downloaded and cached the first time each instrument is used.

## Required server headers

Set these for `/sw.js` (in both `next.config.ts` and `vercel.json`): `Cache-Control: no-cache, no-store, must-revalidate`, `Content-Type: application/javascript; charset=utf-8`, `Service-Worker-Allowed: /`. Keep the global COOP/COEP headers on everything, including `/sw.js` and `/manifest.webmanifest`. Next serves the manifest as `application/manifest+json`.
