import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { isIOSDevice, isIOSInAppBrowser, resolveInstallMethod } from "@/lib/pwa";

const IPHONE = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1";
const IPADOS = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Safari/605.1.15";
const INSTAGRAM = IPHONE.replace("Safari/604.1", "Instagram 300.0.0.0");
const ANDROID = "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36";

describe("install platform detection", () => {
  it("detects iPhone and iPadOS (desktop UA + touch) but not a Mac", () => {
    expect(isIOSDevice(IPHONE)).toBe(true);
    expect(isIOSDevice(IPADOS, 5)).toBe(true);
    expect(isIOSDevice(IPADOS, 0)).toBe(false);
    expect(isIOSDevice(ANDROID, 5)).toBe(false);
  });
  it("flags iOS in-app browsers", () => {
    expect(isIOSInAppBrowser(INSTAGRAM)).toBe(true);
    expect(isIOSInAppBrowser(IPHONE)).toBe(false);
  });
  it("resolves the install method", () => {
    const base = { maxTouchPoints: 5, standalone: false, hasDeferredPrompt: false };
    expect(resolveInstallMethod({ ...base, userAgent: IPHONE })).toBe("ios");
    expect(resolveInstallMethod({ ...base, userAgent: INSTAGRAM })).toBe("ios-in-app");
    expect(resolveInstallMethod({ ...base, userAgent: IPHONE, standalone: true })).toBe("installed");
    expect(resolveInstallMethod({ ...base, userAgent: ANDROID })).toBe("none");
    expect(resolveInstallMethod({ ...base, userAgent: ANDROID, hasDeferredPrompt: true })).toBe("prompt");
  });
});

/** Loads public/sw.js in a sandbox with fake Cache Storage and fetch. */
function loadSw() {
  const stores = new Map<string, Map<string, Response>>();
  const open = (name: string) => {
    if (!stores.has(name)) stores.set(name, new Map());
    const m = stores.get(name)!;
    const key = (r: Request | string) => (typeof r === "string" ? r : r.url);
    return {
      match: async (r: Request | string) => m.get(key(r))?.clone(),
      put: async (r: Request | string, res: Response) => void m.set(key(r), res),
      keys: async () => [...m.keys()].map((u) => new Request(u)),
      delete: async (r: Request | string) => m.delete(key(r)),
    };
  };
  const caches = { open: async (n: string) => open(n), keys: async () => [...stores.keys()], delete: async (n: string) => stores.delete(n) };
  const handlers: Record<string, (e: unknown) => void> = {};
  let online = true;
  const fetchCalls: string[] = [];
  const fetchImpl = async (r: Request | string) => {
    const url = typeof r === "string" ? r : r.url;
    fetchCalls.push(url);
    if (!online) throw new TypeError("offline");
    const res = new Response(`body:${url}`, { status: 200, headers: { "Cross-Origin-Embedder-Policy": "require-corp", "Cross-Origin-Opener-Policy": "same-origin" } });
    Object.defineProperty(res, "type", { value: "basic" });
    return res;
  };
  const self = {
    location: new URL("https://drumless.test/sw.js"),
    addEventListener: (t: string, h: (e: unknown) => void) => (handlers[t] = h),
    skipWaiting: () => {},
    clients: { claim: async () => {} },
  };
  const ctx = vm.createContext({ self, caches, fetch: fetchImpl, URL, Request, Response, Promise, Set, Array, String, console });
  vm.runInContext(fs.readFileSync(path.resolve(__dirname, "../../public/sw.js"), "utf8"), ctx);
  const dispatchFetch = async (url: string, init: { method?: string; mode?: string } = {}) => {
    const box: { responded?: Promise<Response> } = {};
    const request = { url, method: init.method ?? "GET", mode: init.mode ?? "cors", headers: new Headers() };
    handlers.fetch({ request, respondWith: (p: Promise<Response>) => (box.responded = p) });
    return box.responded ? await box.responded : null;
  };
  return { stores, handlers, dispatchFetch, fetchCalls, setOnline: (v: boolean) => (online = v) };
}

describe("service worker", () => {
  it("never intercepts /models/*, non-GET or cross-origin requests", async () => {
    const sw = loadSw();
    expect(await sw.dispatchFetch("https://drumless.test/models/htdemucs-ft-drums-v1/part-00.bin")).toBeNull();
    expect(await sw.dispatchFetch("https://drumless.test/_next/static/a.js", { method: "POST" })).toBeNull();
    expect(await sw.dispatchFetch("https://cdn.example.com/_next/static/a.js")).toBeNull();
  });

  it("serves static assets cache-first with their original isolation headers", async () => {
    const sw = loadSw();
    await sw.dispatchFetch("https://drumless.test/ort/ort.all.min.mjs");
    sw.setOnline(false);
    const res = await sw.dispatchFetch("https://drumless.test/ort/ort.all.min.mjs");
    expect(res?.status).toBe(200);
    expect(res?.headers.get("Cross-Origin-Embedder-Policy")).toBe("require-corp");
    expect(sw.fetchCalls).toHaveLength(1);
  });

  it("falls back to the cached page for navigations when offline", async () => {
    const sw = loadSw();
    await sw.dispatchFetch("https://drumless.test/", { mode: "navigate" });
    sw.setOnline(false);
    const res = await sw.dispatchFetch("https://drumless.test/settings", { mode: "navigate" });
    expect(await res?.text()).toBe("body:https://drumless.test/");
    expect(res?.headers.get("Cross-Origin-Opener-Policy")).toBe("same-origin");
  });

  it("activate deletes only old drumless-shell-* caches", async () => {
    const sw = loadSw();
    sw.stores.set("drumless-models-v1", new Map());
    sw.stores.set("drumless-shell-static-v0", new Map());
    sw.stores.set("other-cache", new Map());
    let done: Promise<unknown> = Promise.resolve();
    sw.handlers.activate({ waitUntil: (p: Promise<unknown>) => (done = p) });
    await done;
    expect([...sw.stores.keys()].sort()).toEqual(["drumless-models-v1", "other-cache"]);
  });
});
