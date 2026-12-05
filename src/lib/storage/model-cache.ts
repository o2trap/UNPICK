/**
 * Model file cache backed by the Cache Storage API. Only model weights and their manifests (never
 * user audio) are stored. Everything degrades gracefully when Cache Storage is unavailable (e.g.
 * private mode).
 *
 * Manifests are cached alongside the parts so an installed (home-screen) app can find and verify
 * the cached weights while offline instead of downloading them again.
 */
import type { Instrument } from "@/types/separation";
import { INSTRUMENTS } from "@/types/separation";
import { modelBaseUrl, STEM_MODELS } from "@/lib/separation/model-config";

const CACHE_NAME = "drumless-models-v1";

/** Minimal manifest shape needed to locate a model's parts in the cache. */
export interface CachedManifestShape {
  parts: { file: string; bytes: number; sha256: string }[];
}

function available(): boolean {
  return typeof caches !== "undefined";
}

/** URL of a model's manifest (also its cache key). */
export function manifestUrl(model: { path: string }): string {
  return `${modelBaseUrl()}/${model.path}/manifest.json`;
}

/**
 * URL of one model part, which is also its cache key. The hash in the key means a new model
 * version never reuses stale parts.
 */
export function partUrl(model: { path: string }, part: { file: string; sha256: string }): string {
  return `${modelBaseUrl()}/${model.path}/${part.file}?sha=${part.sha256.slice(0, 16)}`;
}

export async function getCached(url: string): Promise<ArrayBuffer | null> {
  if (!available()) return null;
  try {
    const cache = await caches.open(CACHE_NAME);
    const res = await cache.match(url);
    return res ? await res.arrayBuffer() : null;
  } catch {
    return null;
  }
}

export async function putCached(url: string, data: ArrayBuffer, contentType = "application/octet-stream"): Promise<boolean> {
  if (!available()) return false;
  try {
    const cache = await caches.open(CACHE_NAME);
    await cache.put(
      url,
      new Response(data, { headers: { "Content-Type": contentType, "Content-Length": String(data.byteLength) } }),
    );
    return true;
  } catch {
    return false; // quota exceeded etc. — the model still works, it just isn't cached
  }
}

/** Cached copy of a model manifest, or null. */
export async function getCachedManifest<T extends CachedManifestShape = CachedManifestShape>(model: { path: string }): Promise<T | null> {
  const buf = await getCached(manifestUrl(model));
  if (!buf) return null;
  try {
    return JSON.parse(new TextDecoder().decode(buf)) as T;
  } catch {
    return null;
  }
}

/** Stores a model manifest so the cached parts can be located offline. */
export async function putCachedManifest(model: { path: string }, manifest: CachedManifestShape): Promise<boolean> {
  const bytes = new TextEncoder().encode(JSON.stringify(manifest));
  return putCached(manifestUrl(model), bytes.buffer as ArrayBuffer, "application/json");
}

/**
 * True only if every part listed in the model's manifest is in Cache Storage. Uses the cached
 * manifest when present (works offline); otherwise fetches it and caches it.
 */
export async function isModelCached(model: { path: string }): Promise<boolean> {
  if (!available()) return false;
  try {
    let manifest = await getCachedManifest(model);
    if (!manifest) {
      let res: Response;
      try {
        res = await fetch(manifestUrl(model), { cache: "no-cache" });
      } catch {
        return false; // offline and no cached manifest: the parts can't be located
      }
      if (!res.ok) return false;
      manifest = (await res.json()) as CachedManifestShape;
      if (!Array.isArray(manifest?.parts) || manifest.parts.length === 0) return false;
      await putCachedManifest(model, manifest);
    }
    if (!Array.isArray(manifest.parts) || manifest.parts.length === 0) return false;
    const cache = await caches.open(CACHE_NAME);
    for (const part of manifest.parts) {
      const res = await cache.match(partUrl(model, part));
      if (!res) return false;
      const len = Number(res.headers.get("Content-Length"));
      if (Number.isFinite(len) && len > 0 && len !== part.bytes) return false;
    }
    return true;
  } catch {
    return false;
  }
}

/** Per-instrument cache status for every stem model. */
export async function cachedModelSummary(): Promise<Record<Instrument, boolean>> {
  const entries = await Promise.all(INSTRUMENTS.map(async (inst) => [inst, await isModelCached(STEM_MODELS[inst])] as const));
  return Object.fromEntries(entries) as Record<Instrument, boolean>;
}

/** Total bytes stored in the model cache (all models, parts and manifests). */
export async function cachedModelBytes(): Promise<number> {
  if (!available()) return 0;
  try {
    const cache = await caches.open(CACHE_NAME);
    let total = 0;
    for (const req of await cache.keys()) {
      const res = await cache.match(req);
      if (!res) continue;
      const len = Number(res.headers.get("Content-Length"));
      // Entries written before Content-Length was stored fall back to reading the body.
      total += Number.isFinite(len) && len > 0 ? len : (await res.arrayBuffer()).byteLength;
    }
    return total;
  } catch {
    return 0;
  }
}

/** Removes every cached model (all instruments). */
export async function clearModelCache(): Promise<boolean> {
  if (!available()) return false;
  return caches.delete(CACHE_NAME);
}

export async function storageEstimate(): Promise<{ usage: number; quota: number } | null> {
  if (typeof navigator === "undefined" || !navigator.storage?.estimate) return null;
  const e = await navigator.storage.estimate();
  return { usage: e.usage ?? 0, quota: e.quota ?? 0 };
}

/**
 * Asks the browser to keep this origin's storage (the cached models) instead of evicting it under
 * storage pressure. Safari/iOS grants this more readily to apps added to the home screen.
 * Resolves true if storage is (now) persistent.
 */
export async function requestPersistentStorage(): Promise<boolean> {
  if (typeof navigator === "undefined" || !navigator.storage) return false;
  try {
    if (navigator.storage.persisted && (await navigator.storage.persisted())) return true;
    if (!navigator.storage.persist) return false;
    return await navigator.storage.persist();
  } catch {
    return false;
  }
}
