import { afterEach, describe, expect, it, vi } from "vitest";
import { formatMb, JobProgress, normaliseInstruments } from "@/lib/separation/worker-protocol";
import { estimateJobMemoryBytes, resourceWarning } from "@/lib/device";
import { STEM_MODELS } from "@/lib/separation/model-config";

describe("normaliseInstruments", () => {
  it("dedupes, drops unknowns and sorts into INSTRUMENTS order", () => {
    expect(normaliseInstruments(["vocals", "drums", "vocals", "kazoo"])).toEqual(["drums", "vocals"]);
    expect(normaliseInstruments([])).toEqual([]);
    expect(normaliseInstruments(undefined)).toEqual([]);
  });
});

describe("JobProgress", () => {
  const MB90 = STEM_MODELS.bass.totalBytes;

  it("is monotonic from prep to reconstruction across instruments, downloads and segments", () => {
    const job = new JobProgress([
      { id: "drums", segments: 10, downloadBytes: 0 },
      { id: "bass", segments: 10, downloadBytes: MB90 },
    ]);
    const seen: number[] = [job.prep(0), job.prep(1), job.fraction()];
    for (let i = 1; i <= 10; i++) seen.push(job.segment(0, i, { base: 0 }, 1));
    seen.push(job.ready(0));
    for (let b = 0; b <= MB90; b += MB90 / 8) seen.push(job.load(1, b, MB90));
    seen.push(job.ready(1));
    for (let i = 1; i <= 10; i++) seen.push(job.segment(1, i, { base: 0 }, 1));
    seen.push(job.reconstructing());
    for (let i = 1; i < seen.length; i++) expect(seen[i]).toBeGreaterThanOrEqual(seen[i - 1]);
    expect(seen.at(-2)).toBeCloseTo(1 - JobProgress.RECON, 6);
    expect(seen.at(-1)).toBeCloseTo(1 - JobProgress.RECON, 6);
  });

  it("weights a download by its bytes", () => {
    const cachedJob = new JobProgress([{ id: "drums", segments: 10, downloadBytes: 0 }]);
    const dlJob = new JobProgress([{ id: "drums", segments: 10, downloadBytes: MB90 }]);
    // Halfway through the segments, the finished download already counts as done work.
    cachedJob.ready(0);
    dlJob.ready(0);
    expect(dlJob.segment(0, 5, { base: 0 })).toBeGreaterThan(cachedJob.segment(0, 5, { base: 0 }));
    expect(formatMb(MB90)).toBe("90.7");
  });

  it("never moves backwards on a GPU→CPU retry and extends the work instead", () => {
    const job = new JobProgress([{ id: "vocals", segments: 4, downloadBytes: 0 }]);
    job.ready(0);
    job.segment(0, 1, { base: 0 }, 1);
    const before = job.segment(0, 2, { base: 0 }, 1);
    const pass = job.retry(0);
    expect(job.fraction()).toBeGreaterThanOrEqual(before);
    expect(job.eta(0)).toBeUndefined(); // throughput is re-measured on the new backend
    const a = job.segment(0, 1, pass, 3);
    expect(a).toBeGreaterThanOrEqual(before);
    expect(job.eta(0)).toBeCloseTo(3 * 3, 6); // 3 windows left at 3 s each
    for (let i = 2; i <= 4; i++) job.segment(0, i, pass, 3);
    expect(job.fraction()).toBeCloseTo(1 - JobProgress.RECON, 6);
  });

  it("extrapolates ETA over the remaining instruments and needs a measured download rate", () => {
    const job = new JobProgress([
      { id: "drums", segments: 4, downloadBytes: 0 },
      { id: "other", segments: 4, downloadBytes: 1000 },
    ]);
    expect(job.eta(0)).toBeUndefined();
    job.ready(0);
    job.segment(0, 1, { base: 0 }, 2);
    expect(job.eta(0)).toBeUndefined(); // the next model's download speed is unknown
    job.recordDownload(500, 1); // 500 B/s measured
    expect(job.eta(0)).toBeUndefined(); // loading + starting the next model is not measured yet
    job.recordOverhead(3);
    expect(job.eta(0)).toBeCloseTo(7 * 2 + 3 + 2, 6);
  });

  it("counts the model load + session overhead of every instrument still to be made ready", () => {
    const job = new JobProgress([
      { id: "drums", segments: 4, downloadBytes: 0 },
      { id: "bass", segments: 4, downloadBytes: 0 },
      { id: "vocals", segments: 4, downloadBytes: 0 },
    ]);
    job.recordOverhead(6); // drums: cache read + session creation took 6 s
    job.ready(0);
    job.segment(0, 1, { base: 0 }, 2);
    // 11 windows × 2 s + 2 more instruments × 6 s
    expect(job.eta(0)).toBeCloseTo(11 * 2 + 2 * 6, 6);
    for (let i = 2; i <= 4; i++) job.segment(0, i, { base: 0 }, 2);
    // Bass is loading: its own overhead is still ahead, as is vocals'.
    expect(job.eta(1)).toBeCloseTo(8 * 2 + 2 * 6, 6);
    job.recordOverhead(4);
    job.ready(1);
    expect(job.eta(1)).toBeCloseTo(8 * 2 + 5, 6); // vocals still to load at the 5 s average
  });

  it("a resident first model costs no overhead, but later ones need a measurement", () => {
    const solo = new JobProgress([{ id: "drums", segments: 4, downloadBytes: 0, resident: true }]);
    solo.segment(0, 1, { base: 0 }, 1);
    expect(solo.eta(0)).toBeCloseTo(3, 6);
    const two = new JobProgress([
      { id: "drums", segments: 4, downloadBytes: 0, resident: true },
      { id: "bass", segments: 4, downloadBytes: 0 },
    ]);
    two.ready(0);
    two.segment(0, 1, { base: 0 }, 1);
    expect(two.eta(0)).toBeUndefined();
  });
});

/** Minimal Worker stand-in: records posted jobs and lets the test emit worker messages. */
class FakeWorker {
  static last: FakeWorker | null = null;
  listeners: Record<string, ((ev: unknown) => void)[]> = {};
  posted: unknown[] = [];
  terminated = false;
  constructor() {
    FakeWorker.last = this;
  }
  addEventListener(type: string, fn: (ev: unknown) => void) {
    (this.listeners[type] ??= []).push(fn);
  }
  removeEventListener(type: string, fn: (ev: unknown) => void) {
    this.listeners[type] = (this.listeners[type] ?? []).filter((f) => f !== fn);
  }
  postMessage(m: unknown) {
    this.posted.push(m);
  }
  terminate() {
    this.terminated = true;
  }
  emit(data: unknown) {
    for (const fn of [...(this.listeners.message ?? [])]) fn({ data });
  }
}

describe("SeparationEngine", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("keeps stems finished before a later instrument fails", async () => {
    vi.stubGlobal("Worker", FakeWorker);
    const { SeparationEngine, SeparationError } = await import("@/lib/separation/separation-engine");
    const engine = new SeparationEngine();
    const p = engine.separate([new Float32Array(4)], 44100, { quality: "fast", backend: "auto", instruments: ["drums", "bass"] }, () => {});
    const w = FakeWorker.last!;
    const jobId = (w.posted[0] as { jobId: number }).jobId;
    const drums = [new Float32Array([1, 2, 3, 4])];
    w.emit({ type: "stem", jobId, inst: "drums", channels: drums, backend: "webgpu" });
    w.emit({ type: "error", jobId, code: "out-of-memory", message: "oom", gpuFailed: false });
    const err = await p.catch((e: unknown) => e);
    expect(err).toBeInstanceOf(SeparationError);
    expect((err as InstanceType<typeof SeparationError>).partial).toEqual({ drums });
    expect((err as InstanceType<typeof SeparationError>).partialBackend).toBe("webgpu");
  });

  it("keeps finished stems on cancel and returns all stems on success", async () => {
    vi.stubGlobal("Worker", FakeWorker);
    const { SeparationEngine, SeparationError } = await import("@/lib/separation/separation-engine");
    const engine = new SeparationEngine();
    const opts = { quality: "fast" as const, backend: "auto" as const, instruments: ["drums" as const, "vocals" as const] };
    const p = engine.separate([new Float32Array(4)], 44100, opts, () => {});
    let w = FakeWorker.last!;
    let jobId = (w.posted[0] as { jobId: number }).jobId;
    const vocals = [new Float32Array(4).fill(0.5)];
    w.emit({ type: "stem", jobId, inst: "vocals", channels: vocals, backend: "wasm" });
    engine.cancel();
    const err = (await p.catch((e: unknown) => e)) as InstanceType<typeof SeparationError>;
    expect(err).toBeInstanceOf(SeparationError);
    expect(err.code).toBe("cancelled");
    expect(err.partial).toEqual({ vocals });
    expect(w.terminated).toBe(true);

    const q = engine.separate([new Float32Array(4)], 44100, opts, () => {});
    w = FakeWorker.last!;
    jobId = (w.posted[0] as { jobId: number }).jobId;
    const drums = [new Float32Array(4).fill(0.25)];
    w.emit({ type: "stem", jobId, inst: "drums", channels: drums, backend: "wasm" });
    w.emit({ type: "stem", jobId, inst: "vocals", channels: vocals, backend: "wasm" });
    w.emit({ type: "result", jobId, stems: {}, backend: "wasm", elapsedSec: 2, gpuFailed: false });
    const res = await q;
    expect(res.stems).toEqual({ drums, vocals });
    expect(res.elapsedSec).toBe(2);
  });

  it("rejects a job with no instruments selected without starting a worker", async () => {
    const { SeparationEngine, SeparationError } = await import("@/lib/separation/separation-engine");
    const p = new SeparationEngine().separate([new Float32Array(4)], 44100, { quality: "fast", backend: "auto", instruments: [] }, () => {});
    await expect(p).rejects.toBeInstanceOf(SeparationError);
  });
});

describe("estimateJobMemoryBytes", () => {
  it("grows with the number of stems held", () => {
    const one = estimateJobMemoryBytes(240, 44100);
    const three = estimateJobMemoryBytes(240, 44100, 3);
    expect(estimateJobMemoryBytes(240, 44100, 1)).toBe(one);
    expect(three - one).toBe(2 * 2 * 240 * 44100 * 2 * 4);
    expect(estimateJobMemoryBytes(240, 44100, 3, 1)).toBeLessThan(three);
  });

  it("mentions the extra run time for several instruments on mobile", () => {
    const caps = { webgpu: false, webgpuAdapter: null, wasmSimd: true, wasmThreads: true, crossOriginIsolated: true, cores: 8, deviceMemoryGb: null, mobile: true, cacheStorage: true, webAudio: true };
    expect(resourceWarning(200, 44100, caps, 3)?.message).toContain("3 models");
    expect(resourceWarning(200, 44100, caps)?.message).not.toContain("models");
  });
});

describe("resourceWarning on iOS", () => {
  const ios = { webgpu: false, webgpuAdapter: null, wasmSimd: true, wasmThreads: true, crossOriginIsolated: true, cores: 6, deviceMemoryGb: null, mobile: true, ios: true, cacheStorage: true, webAudio: true };
  it("warns above 6 minutes and names the instrument count", () => {
    const w = resourceWarning(7 * 60, 44100, ios, 2);
    expect(w?.level).toBe("warn");
    expect(w?.message).toContain("2 instruments");
    expect(w?.message).toMatch(/run out of memory/);
  });
  it("blocks above 12 minutes", () => {
    expect(resourceWarning(13 * 60, 44100, ios)?.level).toBe("block");
    expect(resourceWarning(13 * 60, 44100, { ...ios, ios: false })?.level).toBe("warn");
  });
  it("keeps the normal phone hint for short songs", () => {
    expect(resourceWarning(4 * 60, 44100, ios)?.level).toBe("info");
  });
});
