import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { INSTRUMENTS, type Instrument } from "@/types/separation";
import {
  downloadBytesFor,
  HTDEMUCS_6S,
  modelsFor,
  planModelRuns,
  producedStems,
  SEPARATION_MODELS,
  STEM_MODELS,
} from "@/lib/separation/model-config";
import { COVERED_BY, coveredBy, removesEverything, resolveSelection } from "@/lib/instrument-labels";
import { extractDrums, extractStems, type InferStems } from "@/lib/separation/drum-extractor";
import { modelNoun, stemNoun } from "@/lib/separation/worker-protocol";
import { DEFAULT_RENDER, render } from "@/lib/audio/audio-reconstruction";
import { estimateJobMemoryBytes, resourceWarning } from "@/lib/device";

describe("multi-stem model config", () => {
  it("maps every instrument to exactly one model; guitar and piano share the 6-source model", () => {
    for (const i of INSTRUMENTS) expect(STEM_MODELS[i].stems).toContain(i);
    expect(STEM_MODELS.guitar).toBe(HTDEMUCS_6S);
    expect(STEM_MODELS.piano).toBe(HTDEMUCS_6S);
    expect(HTDEMUCS_6S.stems).toEqual(["guitar", "piano"]);
    expect(HTDEMUCS_6S.lowMemoryGraph).toBe(true);
    // The specialists stay single-stem.
    for (const i of ["drums", "bass", "vocals", "other"] as const) {
      expect(STEM_MODELS[i].stems).toEqual([i]);
      expect(STEM_MODELS[i].id).toBe(`htdemucs-ft-${i}-v2`);
    }
    // Each model listed once; stems across models cover INSTRUMENTS exactly once.
    expect(new Set(SEPARATION_MODELS.map((m) => m.id)).size).toBe(SEPARATION_MODELS.length);
    expect(SEPARATION_MODELS.flatMap((m) => m.stems).sort()).toEqual([...INSTRUMENTS].sort());
  });

  it("reads one spec/wave output pair per stem, named as exported", () => {
    expect(HTDEMUCS_6S.outputs).toEqual([
      { stem: "guitar", spec: "guitar_spec", wave: "guitar_wave" },
      { stem: "piano", spec: "piano_spec", wave: "piano_wave" },
    ]);
    expect(STEM_MODELS.drums.outputs).toEqual([{ stem: "drums", spec: "drums_spec", wave: "drums_wave" }]);
    for (const m of SEPARATION_MODELS) {
      expect(m.outputs.map((o) => o.stem)).toEqual([...m.stems]);
      // Every model shares the HTDemucs framing, so they can run in one job.
      expect(m.sampleRate).toBe(44100);
      expect(m.segmentLength).toBe(343980);
      expect(m.inputs).toEqual({ wave: "mix", spec: "mag" });
    }
  });

  it("matches the committed manifests (id, size)", () => {
    for (const m of SEPARATION_MODELS) {
      const manifest = JSON.parse(readFileSync(join(process.cwd(), "public/models", m.path, "manifest.json"), "utf8")) as { id: string; totalBytes: number; parts: { bytes: number }[] };
      expect(manifest.id).toBe(m.id);
      expect(manifest.totalBytes).toBe(m.totalBytes);
      expect(manifest.parts.reduce((s, p) => s + p.bytes, 0)).toBe(m.totalBytes);
      for (const p of manifest.parts) expect(p.bytes).toBeLessThanOrEqual(45 * 1024 * 1024);
    }
  });

  it("plans one run per model, in canonical order", () => {
    const ids = (list: Instrument[]) => planModelRuns(list).map((r) => r.model.id);
    expect(ids(["guitar", "piano"])).toEqual(["htdemucs-6s-v2"]);
    expect(ids(["piano", "drums"])).toEqual(["htdemucs-ft-drums-v2", "htdemucs-6s-v2"]);
    expect(ids(["other", "guitar", "vocals"])).toEqual(["htdemucs-ft-vocals-v2", "htdemucs-6s-v2", "htdemucs-ft-other-v2"]);
    expect(planModelRuns(["piano", "guitar"])[0]).toMatchObject({ stems: ["guitar", "piano"], requested: ["guitar", "piano"] });
    expect(planModelRuns(["piano"])[0]).toMatchObject({ stems: ["guitar", "piano"], requested: ["piano"] });
    expect(modelsFor([])).toEqual([]);
  });

  it("running the 6-source model for either stem produces both", () => {
    expect(producedStems(["guitar"])).toEqual(["guitar", "piano"]);
    expect(producedStems(["piano"])).toEqual(["guitar", "piano"]);
    expect(producedStems(["drums", "piano"])).toEqual(["drums", "guitar", "piano"]);
    expect(producedStems(["drums"])).toEqual(["drums"]);
  });

  it("counts a shared download once", () => {
    expect(downloadBytesFor(["guitar", "piano"])).toBe(HTDEMUCS_6S.totalBytes);
    expect(downloadBytesFor(["guitar"])).toBe(HTDEMUCS_6S.totalBytes);
    expect(downloadBytesFor(["drums", "piano"])).toBe(STEM_MODELS.drums.totalBytes + HTDEMUCS_6S.totalBytes);
    expect(downloadBytesFor(["drums", "piano"], (m) => m === HTDEMUCS_6S)).toBe(STEM_MODELS.drums.totalBytes);
  });

  it("names a multi-stem run in progress messages", () => {
    expect(modelNoun(["piano", "guitar"])).toBe("guitar + piano");
    expect(stemNoun(["guitar", "piano"])).toBe("guitar + piano");
    expect(modelNoun(["other"])).toBe("other-instruments");
  });
});

describe("overlap rule: other already contains guitar and piano", () => {
  it("guitar and piano are covered by other only", () => {
    expect(COVERED_BY).toEqual({ guitar: "other", piano: "other" });
    expect(coveredBy("guitar", ["other"])).toBe("other");
    expect(coveredBy("piano", ["drums", "other"])).toBe("other");
    expect(coveredBy("guitar", ["piano"])).toBeUndefined();
    expect(coveredBy("other", ["guitar", "piano"])).toBeUndefined();
    expect(coveredBy("drums", ["other"])).toBeUndefined();
  });

  it("resolves a selection so nothing is removed twice", () => {
    expect(resolveSelection(["guitar", "other"])).toEqual(["other"]);
    expect(resolveSelection(["piano", "guitar", "other"])).toEqual(["other"]);
    expect(resolveSelection(["drums", "piano", "other"])).toEqual(["drums", "other"]);
    expect(resolveSelection(["piano", "guitar"])).toEqual(["guitar", "piano"]);
    expect(resolveSelection(["piano", "drums", "piano"])).toEqual(["drums", "piano"]);
    expect(resolveSelection([...INSTRUMENTS])).toEqual(["drums", "bass", "vocals", "other"]);
    expect(resolveSelection([])).toEqual([]);
  });

  it("knows when everything is removed", () => {
    expect(removesEverything([...INSTRUMENTS])).toBe(true);
    expect(removesEverything(["drums", "bass", "vocals", "guitar", "piano"])).toBe(false);
  });

  it("never subtracts guitar twice when other is also removed", () => {
    const n = 64;
    const ramp = (k: number) => Float32Array.from({ length: n }, (_, i) => k * Math.sin(i / 3));
    const guitar = [ramp(0.2), ramp(0.2)];
    const keys = [ramp(0.1), ramp(0.1)];
    const other = guitar.map((g, c) => g.map((v, i) => v + keys[c][i])); // other ⊇ guitar
    const drums = [ramp(0.3), ramp(0.3)];
    const mix = other.map((o, c) => o.map((v, i) => v + drums[c][i]));
    const stems = { other, guitar, drums };
    const both = render(mix, stems, ["other", "guitar"], 44100, DEFAULT_RENDER, "result").channels;
    const otherOnly = render(mix, stems, ["other"], 44100, DEFAULT_RENDER, "result").channels;
    for (let c = 0; c < 2; c++) for (let i = 0; i < n; i++) expect(both[c][i]).toBeCloseTo(drums[c][i], 6);
    expect(both).toEqual(otherOnly);
    const removed = render(mix, stems, ["guitar", "other"], 44100, DEFAULT_RENDER, "removed").channels;
    for (let i = 0; i < n; i++) expect(removed[0][i]).toBeCloseTo(other[0][i], 6);
  });
});

describe("extractStems (one pass, several outputs)", () => {
  const SEG = 4000;
  const signal = (n: number) => [
    Float32Array.from({ length: n }, (_, i) => 0.3 * Math.sin(i / 17) + 0.05),
    Float32Array.from({ length: n }, (_, i) => 0.2 * Math.cos(i / 23) - 0.02),
  ];
  const twoScales: InferStems = async (w) => [w.map((c) => c.map((v) => v * 0.25)), w.map((c) => c.map((v) => v * 0.75))];

  for (const shifts of [1, 2]) {
    it(`each output matches a single-stem run of the same network (shifts=${shifts})`, async () => {
      const x = signal(SEG * 3 + 321);
      const opts = { segmentLength: SEG, overlap: 0.25, shifts, maxShift: 300 };
      let calls = 0;
      const [a, b] = await extractStems(x, async (w) => { calls++; return twoScales(w); }, 2, opts);
      const singleCalls = { n: 0 };
      const a1 = await extractDrums(x, async (w) => { singleCalls.n++; return (await twoScales(w))[0]; }, opts);
      const b1 = await extractDrums(x, async (w) => (await twoScales(w))[1], opts);
      expect(calls).toBe(singleCalls.n); // one inference per window, not one per stem
      expect(a).toEqual(a1);
      expect(b).toEqual(b1);
    });
  }

  it("rejects a network that returns the wrong number of stems", async () => {
    const x = signal(SEG);
    await expect(extractStems(x, twoScales, 3, { segmentLength: SEG, overlap: 0.25, shifts: 1, maxShift: 0 })).rejects.toThrow(/stems/);
  });
});

describe("memory guard with the guitar + piano model", () => {
  const ios = { webgpu: false, webgpuAdapter: null, wasmSimd: true, wasmThreads: true, crossOriginIsolated: true, cores: 6, deviceMemoryGb: null, mobile: true, ios: true, cacheStorage: true, webAudio: true };
  it("counts the extra output of a two-stem run and both held stems", () => {
    const single = estimateJobMemoryBytes(240, 44100, 1);
    const sixs = estimateJobMemoryBytes(240, 44100, { stems: 2, models: 1, outputsPerRun: 2 });
    expect(sixs).toBeGreaterThan(estimateJobMemoryBytes(240, 44100, 2));
    expect(sixs - single).toBe(2 * 240 * 44100 * 2 * 4 + 2 * 240 * 44100 * 2 * 4);
  });
  it("still blocks long tracks on iOS and names models, not stems, in the timing hint", () => {
    expect(resourceWarning(13 * 60, 44100, ios, { stems: 2, models: 1, outputsPerRun: 2, instruments: 1 })?.level).toBe("block");
    const w = resourceWarning(7 * 60, 44100, ios, { stems: 3, models: 2, outputsPerRun: 2, instruments: 2 });
    expect(w?.level).toBe("warn");
    expect(w?.message).toContain("2 instruments (2 models");
    const one = resourceWarning(7 * 60, 44100, ios, { stems: 2, models: 1, outputsPerRun: 2, instruments: 2 });
    expect(one?.message).toContain("2 instruments (1 model)");
  });
});
