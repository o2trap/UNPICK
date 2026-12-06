/**
 * "Clicks follow: Full mix / <instrument>": detection on one stem (steady drums under a guitar
 * that pushes and drags), and the per-song source state (switching, caching, Reset, new song).
 */
import { describe, expect, it } from "vitest";
import { detectTempoMono, downmixForTempo } from "@/lib/audio/tempo";
import { beatsInRange } from "@/lib/audio/metronome";
import {
  INITIAL_FOLLOW,
  activeStatus,
  analysisCancelled,
  analysisDone,
  analysisFailed,
  analysisStarted,
  followChoices,
  needsAnalysis,
  selectSource,
  type FollowState,
} from "@/lib/audio/metronome-source";
import { INSTRUMENTS } from "@/types/separation";
import type { BeatGrid } from "@/types/tempo";

function rng(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

const SR = 22050;
const SEC = 40;
const BPM = 120;
const DRUM_BEATS = Array.from({ length: Math.floor((SEC - 0.5) / (60 / BPM)) }, (_, k) => 0.25 + (k * 60) / BPM);

/** Steady drum kit: kick on 1 and 3, snare on 2 and 4, hats on 8ths. */
function drums(): Float32Array {
  const r = rng(5);
  const x = new Float32Array(SEC * SR);
  DRUM_BEATS.forEach((t, k) => {
    const at = Math.round(t * SR);
    let ph = 0;
    for (let i = 0; i < 0.16 * SR && at + i < x.length; i++) {
      const tt = i / SR;
      if (k % 2 === 0) {
        ph += (2 * Math.PI * (50 + 90 * Math.exp(-tt / 0.03))) / SR;
        x[at + i] += 0.6 * Math.exp(-tt / 0.06) * Math.sin(ph);
      } else {
        x[at + i] += 0.45 * (0.5 * Math.exp(-tt / 0.03) * Math.sin(2 * Math.PI * 190 * tt) + 0.6 * Math.exp(-tt / 0.05) * (r() * 2 - 1));
      }
    }
    for (const h of [t, t + 30 / BPM]) {
      const a = Math.round(h * SR);
      for (let i = 0; i < 0.04 * SR && a + i < x.length; i++) x[a + i] += 0.08 * Math.exp(-i / SR / 0.008) * (r() * 2 - 1);
    }
  });
  return x;
}

/**
 * Loud strummed guitar on the 8ths, played loosely: it rushes and drags around the drums by up to
 * ±70 ms (slow wander plus per-note jitter), as a rubato / pushed part would.
 */
function guitar(): Float32Array {
  const r = rng(11);
  const x = new Float32Array(SEC * SR);
  const notes = [196, 247, 294, 330, 220, 262];
  for (let k = 0; k * (30 / BPM) + 0.25 < SEC - 1; k++) {
    const nominal = 0.25 + k * (30 / BPM);
    const push = 0.05 * Math.sin((2 * Math.PI * nominal) / 7.3) - 0.02 + 0.02 * (r() * 2 - 1);
    const at = Math.round((nominal + push) * SR);
    const f = notes[k % notes.length];
    const amp = k % 2 === 0 ? 0.9 : 0.6;
    for (let i = 0; i < 0.22 * SR && at + i < x.length; i++) {
      if (at + i < 0) continue;
      const tt = i / SR;
      const env = Math.min(1, tt / 0.004) * Math.exp(-tt / 0.09);
      x[at + i] += amp * env * (Math.sin(2 * Math.PI * f * tt) + 0.5 * Math.sin(4 * Math.PI * f * tt) + 0.25 * Math.sin(6 * Math.PI * f * tt));
    }
  }
  return x;
}

/** Same path as the app: stem channels → downmixForTempo → detectTempoMono (the worker's call). */
function detectStem(channels: Float32Array[]): BeatGrid | null {
  const mono = downmixForTempo(channels, SR);
  return mono ? detectTempoMono(mono.samples, mono.sampleRate) : null;
}

function worstDrumMiss(grid: BeatGrid, from: number, to: number): { worst: number; clicks: number; beats: number } {
  const clicks = beatsInRange(grid, from - 1, to + 1).map((b) => b.time);
  let worst = 0, beats = 0;
  for (const t of DRUM_BEATS) {
    if (t < from || t >= to) continue;
    beats++;
    let d = Infinity;
    for (const c of clicks) d = Math.min(d, Math.abs(c - t));
    worst = Math.max(worst, d);
  }
  return { worst, clicks: beatsInRange(grid, from, to).length, beats };
}

describe("following a stem (detection)", () => {
  const d = drums();
  const g = guitar();

  it("following the drums puts every click on a drum hit, at the drums' tempo", () => {
    // Stereo stem, as the separator returns it.
    const grid = detectStem([d, d]);
    expect(grid).not.toBeNull();
    expect(grid!.bpm).toBeGreaterThan(BPM * 0.99);
    expect(grid!.bpm).toBeLessThan(BPM * 1.01);
    const m = worstDrumMiss(grid!, 2, SEC - 3);
    expect(m.worst).toBeLessThan(0.02);
    expect(m.clicks).toBe(m.beats);
  });

  it("the drum stem stays on the drums while the guitar alone wanders off them", () => {
    const onDrums = worstDrumMiss(detectStem([d, d])!, 2, SEC - 3).worst;
    const gGrid = detectStem([g, g]);
    // The loose guitar either gives no steady beat or a grid that misses the drums by more.
    expect(onDrums).toBeLessThan(0.01);
    if (gGrid) expect(worstDrumMiss(gGrid, 2, SEC - 3).worst).toBeGreaterThan(0.04);
  });
});

const grid = (bpm: number): BeatGrid => ({ bpm, firstBeat: 0.1, beatsPerBar: 4, confidence: 0.9 });

describe("follow state (switching and caching)", () => {
  it("starts on the full mix and puts the mix detection in use when it arrives", () => {
    let s = analysisStarted(INITIAL_FOLLOW, "mix");
    expect(activeStatus(s)).toEqual({ state: "analysing" });
    const step = analysisDone(s, "mix", grid(107));
    s = step.state;
    expect(step.grid?.bpm).toBe(107);
    expect(activeStatus(s)).toEqual({ state: "ready", detected: grid(107) });
  });

  it("picking an un-analysed stem waits for its detection, then switches the grid", () => {
    let s: FollowState = analysisDone(analysisStarted(INITIAL_FOLLOW, "mix"), "mix", grid(107)).state;
    let step = selectSource(s, "drums");
    expect(step.grid).toBeNull();
    expect(step.state.source).toBe("mix"); // clicks stay on the mix grid meanwhile
    expect(step.state.pending).toBe("drums");
    expect(needsAnalysis(step.state, "drums")).toBe(true);
    s = analysisStarted(step.state, "drums");
    expect(needsAnalysis(s, "drums")).toBe(false);
    expect(activeStatus(s).state).toBe("ready"); // the readout still shows the mix
    step = analysisDone(s, "drums", grid(107.2));
    expect(step.state.source).toBe("drums");
    expect(step.state.pending).toBeNull();
    expect(step.grid?.bpm).toBe(107.2);
  });

  it("switching back and forth uses the cached detections without re-analysing (Reset target follows)", () => {
    let s: FollowState = analysisDone(analysisStarted(INITIAL_FOLLOW, "mix"), "mix", grid(107)).state;
    s = analysisDone(analysisStarted(selectSource(s, "bass").state, "bass"), "bass", grid(106.5)).state;
    expect(s.source).toBe("bass");
    let step = selectSource(s, "mix");
    expect(step.grid?.bpm).toBe(107);
    expect(step.state.source).toBe("mix");
    expect(needsAnalysis(step.state, "bass")).toBe(false);
    step = selectSource(step.state, "bass");
    expect(step.grid?.bpm).toBe(106.5);
    // Reset returns to the detection of the source in use.
    const st = activeStatus(step.state);
    expect(st.state === "ready" && st.detected.bpm).toBe(106.5);
  });

  it("a stem with no steady beat is cached as such and leaves the grid alone", () => {
    let s: FollowState = analysisDone(analysisStarted(INITIAL_FOLLOW, "mix"), "mix", grid(107)).state;
    s = analysisStarted(selectSource(s, "vocals").state, "vocals");
    const step = analysisDone(s, "vocals", null);
    expect(step.grid).toBeNull();
    expect(step.state.source).toBe("mix");
    expect(step.state.pending).toBeNull();
    expect(step.state.results.vocals).toEqual({ state: "error", message: "No steady beat was found in the vocals." });
    // Picking it again does not re-run or switch.
    const again = selectSource(step.state, "vocals");
    expect(again.grid).toBeNull();
    expect(again.state.pending).toBeNull();
    expect(needsAnalysis(again.state, "vocals")).toBe(false);
  });

  it("a later pick wins over a detection still running; its result is still cached", () => {
    let s: FollowState = analysisDone(analysisStarted(INITIAL_FOLLOW, "mix"), "mix", grid(107)).state;
    s = analysisDone(analysisStarted(selectSource(s, "bass").state, "bass"), "bass", grid(106.8)).state;
    s = analysisStarted(selectSource(s, "drums").state, "drums");
    let step = selectSource(s, "mix"); // changed their mind while drums analyse
    expect(step.state.source).toBe("mix");
    expect(step.state.pending).toBeNull();
    step = analysisDone(step.state, "drums", grid(107.1));
    expect(step.grid).toBeNull(); // not switched behind the user's back
    expect(step.state.source).toBe("mix");
    expect(selectSource(step.state, "drums").grid?.bpm).toBe(107.1);
  });

  it("picking the source in use cancels a waiting pick", () => {
    let s: FollowState = analysisDone(analysisStarted(INITIAL_FOLLOW, "mix"), "mix", grid(107)).state;
    s = analysisStarted(selectSource(s, "drums").state, "drums");
    const step = selectSource(s, "mix");
    expect(step.grid).toBeNull();
    expect(step.state.pending).toBeNull();
  });

  it("the mix detection arriving while a stem is picked does not override the pick", () => {
    let s = analysisStarted(INITIAL_FOLLOW, "mix");
    s = analysisDone(analysisStarted(selectSource(s, "drums").state, "drums"), "drums", grid(120)).state;
    expect(s.source).toBe("drums");
    const step = analysisDone(s, "mix", grid(60));
    expect(step.grid).toBeNull();
    expect(step.state.source).toBe("drums");
  });

  it("errors are cached; cancelled runs are forgotten so they re-run", () => {
    let s = analysisStarted(selectSource(INITIAL_FOLLOW, "bass").state, "bass");
    s = analysisFailed(s, "bass", "Tempo analysis stopped unexpectedly.");
    expect(s.pending).toBeNull();
    expect(needsAnalysis(s, "bass")).toBe(false);
    s = analysisStarted(selectSource(s, "drums").state, "drums");
    s = analysisCancelled(s, "drums");
    expect(s.pending).toBeNull();
    expect(needsAnalysis(s, "drums")).toBe(true);
  });

  it("a new song starts from the initial state (no cached detections)", () => {
    expect(INITIAL_FOLLOW).toEqual({ source: "mix", pending: null, results: {} });
    expect(activeStatus(INITIAL_FOLLOW)).toEqual({ state: "idle" });
  });

  it("lists the full mix and every instrument from the config, separated ones available", () => {
    let s: FollowState = analysisDone(analysisStarted(INITIAL_FOLLOW, "mix"), "mix", grid(107)).state;
    s = { ...s, results: { ...s.results, vocals: { state: "error", message: "No steady beat was found in the vocals." } } };
    const stem = new Float32Array(4);
    const choices = followChoices(s, { drums: [stem, stem], vocals: [stem, stem] });
    expect(choices.map((c) => c.source)).toEqual(["mix", ...INSTRUMENTS]);
    expect(choices.length).toBe(INSTRUMENTS.length + 1);
    const by = Object.fromEntries(choices.map((c) => [c.source, c]));
    expect(by.mix).toMatchObject({ label: "Full mix", available: true, state: "ready" });
    expect(by.drums).toMatchObject({ label: "Drums", available: true, state: "idle" });
    expect(by.bass).toMatchObject({ available: false });
    expect(by.vocals).toMatchObject({ available: true, state: "error", message: "No steady beat was found in the vocals." });
    // A cached detection stays usable after the stems were replaced (another quality).
    const later = followChoices({ ...s, results: { ...s.results, bass: { state: "ready", detected: grid(106) } } }, {});
    expect(later.find((c) => c.source === "bass")?.available).toBe(true);
    // A custom instrument list (e.g. more stem models) is followed as given.
    expect(followChoices(s, null, ["drums"]).map((c) => c.source)).toEqual(["mix", "drums"]);
  });
});
