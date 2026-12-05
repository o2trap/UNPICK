/**
 * Model file cache backed by the Cache Storage API. Only model weights (never user audio) are
 * stored. Everything degrades gracefully when Cache Storage is unavailable (e.g. private mode).
 */
const CACHE_NAME = "drumless-models-v1";

function available(): boolean {
  return typeof caches !== "undefined";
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

export async function putCached(url: string, data: ArrayBuffer): Promise<boolean> {
  if (!available()) return false;
  try {
    const cache = await caches.open(CACHE_NAME);
    await cache.put(url, new Response(data, { headers: { "Content-Type": "application/octet-stream" } }));
    return true;
  } catch {
    return false; // quota exceeded etc. — the model still works, it just isn't cached
  }
}

export async function cachedModelBytes(): Promise<number> {
  if (!available()) return 0;
  try {
    const cache = await caches.open(CACHE_NAME);
    let total = 0;
    for (const req of await cache.keys()) {
      const res = await cache.match(req);
      if (res) total += (await res.arrayBuffer()).byteLength;
    }
    return total;
  } catch {
    return 0;
  }
}

export async function clearModelCache(): Promise<boolean> {
  if (!available()) return false;
  return caches.delete(CACHE_NAME);
}

export async function storageEstimate(): Promise<{ usage: number; quota: number } | null> {
  if (typeof navigator === "undefined" || !navigator.storage?.estimate) return null;
  const e = await navigator.storage.estimate();
  return { usage: e.usage ?? 0, quota: e.quota ?? 0 };
}
