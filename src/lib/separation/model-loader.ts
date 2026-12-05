/**
 * Downloads the model (split into <50 MB parts so it fits Git and static hosting limits),
 * verifies every part's SHA-256, caches the parts, and returns the concatenated ONNX bytes.
 */
import type { ModelConfig } from "./model-config";
import { modelBaseUrl } from "./model-config";
import { getCached, putCached } from "@/lib/storage/model-cache";

export interface ModelManifest {
  id: string;
  file: string;
  totalBytes: number;
  sha256: string;
  parts: { file: string; bytes: number; sha256: string }[];
}

export interface DownloadProgress {
  loaded: number;
  total: number;
  fromCache: boolean;
}

export class ModelLoadError extends Error {
  constructor(message: string, readonly cause?: unknown) {
    super(message);
    this.name = "ModelLoadError";
  }
}

async function sha256Hex(data: ArrayBuffer): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", data);
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
}

async function fetchWithProgress(url: string, onBytes: (n: number) => void, signal?: AbortSignal): Promise<ArrayBuffer> {
  let res: Response;
  try {
    res = await fetch(url, { signal, cache: "force-cache" });
  } catch (e) {
    if (signal?.aborted) throw e;
    throw new ModelLoadError("Could not download the separation model. Check your internet connection and try again.", e);
  }
  if (!res.ok) throw new ModelLoadError(`The separation model could not be downloaded (HTTP ${res.status}).`);
  if (!res.body) {
    const buf = await res.arrayBuffer();
    onBytes(buf.byteLength);
    return buf;
  }
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    size += value.byteLength;
    onBytes(value.byteLength);
  }
  const out = new Uint8Array(size);
  let o = 0;
  for (const c of chunks) {
    out.set(c, o);
    o += c.byteLength;
  }
  return out.buffer;
}

export async function loadManifest(model: ModelConfig, signal?: AbortSignal): Promise<ModelManifest> {
  const url = `${modelBaseUrl()}/${model.path}/manifest.json`;
  let res: Response;
  try {
    res = await fetch(url, { signal, cache: "no-cache" });
  } catch (e) {
    if (signal?.aborted) throw e;
    throw new ModelLoadError("Could not reach the model files. Check your connection and try again.", e);
  }
  if (!res.ok) throw new ModelLoadError(`Model manifest not found (HTTP ${res.status}). The deployment may be missing the model files — see public/models/README.md.`);
  return (await res.json()) as ModelManifest;
}

export async function loadModelBytes(
  model: ModelConfig,
  onProgress: (p: DownloadProgress) => void,
  signal?: AbortSignal,
): Promise<Uint8Array> {
  const manifest = await loadManifest(model, signal);
  const base = `${modelBaseUrl()}/${model.path}`;
  const result = new Uint8Array(manifest.totalBytes);
  let loaded = 0;
  let allCached = true;
  let offset = 0;
  for (const part of manifest.parts) {
    // The hash in the cache key means a new model version never reuses stale parts.
    const url = `${base}/${part.file}?sha=${part.sha256.slice(0, 16)}`;
    let buf = await getCached(url);
    let verified = false;
    if (buf && buf.byteLength === part.bytes) {
      loaded += buf.byteLength;
      onProgress({ loaded, total: manifest.totalBytes, fromCache: allCached });
      verified = true; // verified when it was stored
    } else {
      allCached = false;
      buf = await fetchWithProgress(url, (n) => {
        loaded += n;
        onProgress({ loaded, total: manifest.totalBytes, fromCache: false });
      }, signal);
    }
    if (!verified) {
      if (buf.byteLength !== part.bytes || (await sha256Hex(buf)) !== part.sha256) {
        throw new ModelLoadError("The downloaded model file is corrupted (checksum mismatch). Please try again.");
      }
      await putCached(url, buf);
    }
    result.set(new Uint8Array(buf), offset);
    offset += buf.byteLength;
  }
  if (offset !== manifest.totalBytes) throw new ModelLoadError("The model download was incomplete. Please try again.");
  return result;
}
