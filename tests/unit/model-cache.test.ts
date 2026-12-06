import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cachedModelSummary, clearCachedModel, isModelCached, manifestUrl, partUrl, putCached, putCachedManifest, requestPersistentStorage } from "@/lib/storage/model-cache";
import { STEM_MODELS } from "@/lib/separation/model-config";

/**
 * Like real Cache Storage: keys are normalised to absolute URLs, so keys() hands back
 * "http://localhost/models/..." even though the app puts and matches relative "/models/..." URLs.
 */
const abs = (u: string | { url: string }) => new URL(typeof u === "string" ? u : u.url, "http://localhost/").href;
class MemCache {
  store = new Map<string, Response>();
  async match(url: string) {
    const r = this.store.get(abs(url));
    return r ? r.clone() : undefined;
  }
  async put(url: string, res: Response) {
    this.store.set(abs(url), res);
  }
  async delete(req: string | { url: string }) {
    return this.store.delete(abs(req));
  }
  async keys() {
    return [...this.store.keys()].map((u) => ({ url: u }));
  }
  has(url: string) {
    return this.store.has(abs(url));
  }
}

const manifest = {
  parts: [
    { file: "part-00.bin", bytes: 4, sha256: "a".repeat(64) },
    { file: "part-01.bin", bytes: 2, sha256: "b".repeat(64) },
  ],
};

let cache: MemCache;
beforeEach(() => {
  cache = new MemCache();
  vi.stubGlobal("caches", { open: async () => cache, delete: async () => true });
  vi.stubGlobal("fetch", vi.fn(async () => { throw new TypeError("offline"); }));
});
afterEach(() => vi.unstubAllGlobals());

describe("model cache", () => {
  it("is not cached without a manifest while offline", async () => {
    expect(await isModelCached(STEM_MODELS.bass)).toBe(false);
  });

  it("uses the cached manifest offline and requires every part", async () => {
    const m = STEM_MODELS.bass;
    await putCachedManifest(m, manifest);
    await putCached(partUrl(m, manifest.parts[0]), new ArrayBuffer(4));
    expect(await isModelCached(m)).toBe(false);
    await putCached(partUrl(m, manifest.parts[1]), new ArrayBuffer(2));
    expect(await isModelCached(m)).toBe(true);
    const summary = await cachedModelSummary();
    expect(summary).toEqual({ drums: false, bass: true, vocals: false, guitar: false, piano: false, other: false });
  });

  it("reports guitar and piano together: they share one model", async () => {
    const m = STEM_MODELS.guitar;
    expect(STEM_MODELS.piano).toBe(m);
    await putCachedManifest(m, manifest);
    for (const p of manifest.parts) await putCached(partUrl(m, p), new ArrayBuffer(p.bytes));
    const summary = await cachedModelSummary();
    expect(summary.guitar).toBe(true);
    expect(summary.piano).toBe(true);
    expect(summary.other).toBe(false);
  });

  it("rejects a part with the wrong size", async () => {
    const m = STEM_MODELS.drums;
    await putCachedManifest(m, manifest);
    await putCached(partUrl(m, manifest.parts[0]), new ArrayBuffer(4));
    await putCached(partUrl(m, manifest.parts[1]), new ArrayBuffer(3));
    expect(await isModelCached(m)).toBe(false);
  });

  it("fetches and caches the manifest when online", async () => {
    const m = STEM_MODELS.vocals;
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify(manifest), { status: 200 })));
    expect(await isModelCached(m)).toBe(false);
    expect(cache.has(manifestUrl(m))).toBe(true);
  });

  it("prefers the network manifest when online, so a model updated in place is not reported as cached", async () => {
    const m = STEM_MODELS.other;
    await putCachedManifest(m, manifest);
    await putCached(partUrl(m, manifest.parts[0]), new ArrayBuffer(4));
    await putCached(partUrl(m, manifest.parts[1]), new ArrayBuffer(2));
    expect(await isModelCached(m)).toBe(true); // offline: the cached manifest is used
    const updated = { parts: [manifest.parts[0], { file: "part-01.bin", bytes: 2, sha256: "c".repeat(64) }] };
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify(updated), { status: 200 })));
    expect(await isModelCached(m)).toBe(false); // the new part-01 is not in the cache
    // The superseded part was deleted; the unchanged one was kept.
    expect(cache.has(partUrl(m, manifest.parts[1]))).toBe(false);
    expect(cache.has(partUrl(m, manifest.parts[0]))).toBe(true);
  });

  it("clears one model and keeps the others", async () => {
    for (const m of [STEM_MODELS.drums, STEM_MODELS.bass]) {
      await putCachedManifest(m, manifest);
      for (const p of manifest.parts) await putCached(partUrl(m, p), new ArrayBuffer(p.bytes));
    }
    expect(await clearCachedModel(STEM_MODELS.drums)).toBe(true);
    expect(await isModelCached(STEM_MODELS.drums)).toBe(false);
    expect(await isModelCached(STEM_MODELS.bass)).toBe(true);
    expect(await clearCachedModel(STEM_MODELS.drums)).toBe(false); // nothing left to remove
  });

  it("requests persistent storage when supported", async () => {
    const persist = vi.fn(async () => true);
    vi.stubGlobal("navigator", { storage: { persisted: async () => false, persist } });
    expect(await requestPersistentStorage()).toBe(true);
    expect(persist).toHaveBeenCalled();
    vi.stubGlobal("navigator", {});
    expect(await requestPersistentStorage()).toBe(false);
  });
});
