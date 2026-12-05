import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cachedModelSummary, isModelCached, manifestUrl, partUrl, putCached, putCachedManifest, requestPersistentStorage } from "@/lib/storage/model-cache";
import { STEM_MODELS } from "@/lib/separation/model-config";

class MemCache {
  store = new Map<string, Response>();
  async match(url: string) {
    const r = this.store.get(url);
    return r ? r.clone() : undefined;
  }
  async put(url: string, res: Response) {
    this.store.set(url, res);
  }
  async keys() {
    return [...this.store.keys()].map((u) => ({ url: u }));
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
    expect(summary).toEqual({ drums: false, bass: true, vocals: false, other: false });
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
    expect(cache.store.has(manifestUrl(m))).toBe(true);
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
