import type { Backend, Instrument, ProcessingProgress, SeparationOptions, StemSet } from "@/types/separation";
import { INSTRUMENTS } from "@/types/separation";

export type WorkerRequest =
  | {
      type: "separate";
      jobId: number;
      sampleRate: number;
      /** Planar channels at the file's native rate (transferred). */
      channels: Float32Array[];
      options: SeparationOptions;
    }
  /** Answered with { type: "pong" } once the worker's modules have loaded (offline warm-up). */
  | { type: "ping" };

export type WorkerResponse =
  | { type: "progress"; jobId: number; progress: ProcessingProgress }
  /**
   * One instrument finished (channels transferred). Sent as soon as each stem is ready, so the
   * main thread keeps the finished stems even if a later instrument fails or the job is cancelled.
   */
  | { type: "stem"; jobId: number; inst: Instrument; channels: Float32Array[]; backend: Backend }
  /** The job finished. `stems` holds only stems not already delivered by "stem" messages. */
  | { type: "result"; jobId: number; stems: StemSet; backend: Backend; elapsedSec: number; gpuFailed: boolean }
  | { type: "error"; jobId: number; code: SeparationErrorCode; message: string; detail?: string; gpuFailed: boolean };

export type SeparationErrorCode =
  | "model-load"
  | "runtime-init"
  | "out-of-memory"
  | "inference"
  | "cancelled"
  | "unknown";

/** Deduplicates and sorts a selection into INSTRUMENTS order, dropping unknown values. */
export function normaliseInstruments(list: readonly string[] | undefined): Instrument[] {
  const set = new Set(list ?? []);
  return INSTRUMENTS.filter((i) => set.has(i));
}

/** Noun used in "Downloading … model". */
export const MODEL_NOUN: Record<Instrument, string> = { drums: "drums", bass: "bass", vocals: "vocals", guitar: "guitar", piano: "piano", other: "other-instruments" };
/** Noun used in "Separating …". */
export const STEM_NOUN: Record<Instrument, string> = { drums: "drums", bass: "bass", vocals: "vocals", guitar: "guitar", piano: "piano", other: "other instruments" };

/** "drums" / "guitar + piano": the model noun for a run that yields `stems`. */
export function modelNoun(stems: readonly Instrument[]): string {
  return normaliseInstruments(stems).map((i) => MODEL_NOUN[i]).join(" + ");
}
/** "drums" / "guitar + piano": what a run that yields `stems` is separating. */
export function stemNoun(stems: readonly Instrument[]): string {
  return normaliseInstruments(stems).map((i) => STEM_NOUN[i]).join(" + ");
}

/**
 * One entry per model run (not per instrument): guitar and piano come from one run of one model,
 * so they share an entry, its download and its inference windows.
 */
export interface InstrumentPlan {
  /** Model (or instrument) id, for diagnostics. */
  id: string;
  /** Inference windows this run needs (identical audio, so equal for every run). */
  segments: number;
  /** Bytes still to download for this model (0 when it is already in Cache Storage). */
  downloadBytes: number;
  /** The model and session are already in the worker's memory: no load/session overhead. */
  resident?: boolean;
}

/**
 * Work-unit accounting for one multi-instrument job, so the progress bar and ETA are derived
 * from real work: downloaded bytes and finished inference windows. Index `i` in the methods
 * below is the model run (see planModelRuns), so a run that yields two stems costs one download
 * and one set of windows, not two.
 *
 * Unit costs: 1 unit = one inference window. Downloading costs one unit per BYTES_PER_UNIT bytes
 * (an ~90 MB model ≈ 11 units), loading a cached model and starting the runtime costs
 * INIT_UNITS. A GPU→CPU retry adds that instrument's windows again instead of moving the bar
 * backwards, so the fraction is monotonic for the whole job.
 */
export class JobProgress {
  static readonly BYTES_PER_UNIT = 8 * 1024 * 1024;
  static readonly INIT_UNITS = 1;
  static readonly PREP = 0.03;
  static readonly RECON = 0.03;

  private readonly loadUnits: number[];
  private readonly loadDone: number[];
  private readonly segTotal: number[];
  private readonly segDone: number[];
  private readonly dlRemaining: number[];
  private last = 0;
  // Measured throughput.
  private segSec = 0;
  private segCount = 0;
  private dlSec = 0;
  private dlBytes = 0;
  /** Measured per-instrument overhead: reading the model (excluding download time) + session creation. */
  private ovSec = 0;
  private ovCount = 0;
  private readonly isReady: boolean[];

  constructor(readonly plan: readonly InstrumentPlan[]) {
    this.loadUnits = plan.map((p) => JobProgress.INIT_UNITS + p.downloadBytes / JobProgress.BYTES_PER_UNIT);
    this.loadDone = plan.map(() => 0);
    this.segTotal = plan.map((p) => p.segments);
    this.segDone = plan.map(() => 0);
    this.dlRemaining = plan.map((p) => p.downloadBytes);
    this.isReady = plan.map(() => false);
  }

  get count(): number {
    return this.plan.length;
  }

  private clampMonotonic(f: number): number {
    this.last = Math.max(this.last, Math.min(1, f));
    return this.last;
  }

  /** Fraction for the preparation stage (0..1 within preparation). */
  prep(f: number): number {
    return this.clampMonotonic(JobProgress.PREP * f);
  }

  /** Overall fraction from the current unit counts. */
  fraction(): number {
    let done = 0;
    let total = 0;
    for (let i = 0; i < this.plan.length; i++) {
      done += this.loadDone[i] + this.segDone[i];
      total += this.loadUnits[i] + this.segTotal[i];
    }
    const span = 1 - JobProgress.PREP - JobProgress.RECON;
    return this.clampMonotonic(JobProgress.PREP + span * (total > 0 ? done / total : 1));
  }

  /** Model bytes loaded so far for instrument i (download or cache read). */
  load(i: number, loaded: number, total: number): number {
    const dl = this.plan[i].downloadBytes;
    const unitsForBytes = this.loadUnits[i] - JobProgress.INIT_UNITS;
    this.loadDone[i] = Math.min(unitsForBytes, unitsForBytes * (loaded / Math.max(1, total)));
    if (dl > 0) this.dlRemaining[i] = Math.max(0, dl * (1 - loaded / Math.max(1, total)));
    return this.fraction();
  }

  /** Model for instrument i is fully loaded and its session is ready. */
  ready(i: number): number {
    this.loadDone[i] = this.loadUnits[i];
    this.dlRemaining[i] = 0;
    this.isReady[i] = true;
    return this.fraction();
  }

  /** Records a measured download (for ETA). */
  recordDownload(bytes: number, sec: number): void {
    if (bytes > 0 && sec > 0) {
      this.dlBytes += bytes;
      this.dlSec += sec;
    }
  }

  /**
   * Records the measured time to get one non-resident instrument ready: reading its model bytes
   * (download time excluded; that is covered by the download rate) plus creating its session.
   */
  recordOverhead(sec: number): void {
    if (sec >= 0 && Number.isFinite(sec)) {
      this.ovSec += sec;
      this.ovCount++;
    }
  }

  /** `done` windows of the current pass of instrument i are finished; `sec` is the time for the newest one. */
  segment(i: number, done: number, pass: { base: number }, sec?: number): number {
    this.segDone[i] = pass.base + done;
    if (sec !== undefined && sec > 0) {
      this.segSec += sec;
      this.segCount++;
    }
    return this.fraction();
  }

  /** Instrument i must be separated again (GPU failed): add its windows again and restart throughput. */
  retry(i: number): { base: number } {
    const base = this.segDone[i];
    this.segTotal[i] = base + this.plan[i].segments;
    this.segSec = 0;
    this.segCount = 0;
    return { base };
  }

  /** Seconds remaining, from measured throughput only; undefined when it can't be measured yet. */
  eta(current: number): number | undefined {
    if (this.segCount < 1) return undefined;
    let segs = 0;
    let bytes = 0;
    for (let i = current; i < this.plan.length; i++) {
      segs += this.segTotal[i] - this.segDone[i];
      bytes += this.dlRemaining[i];
    }
    let eta = (this.segSec / this.segCount) * segs;
    // Every instrument still to be made ready (model read + session creation) costs the measured
    // per-instrument overhead; without a measurement the remaining time is unknown.
    let pendingLoads = 0;
    for (let i = current; i < this.plan.length; i++) if (!this.isReady[i] && !this.plan[i].resident) pendingLoads++;
    if (pendingLoads > 0) {
      if (this.ovCount < 1) return undefined;
      eta += (this.ovSec / this.ovCount) * pendingLoads;
    }
    if (bytes > 0) {
      if (this.dlBytes <= 0 || this.dlSec <= 0) return undefined;
      eta += bytes / (this.dlBytes / this.dlSec);
    }
    return eta;
  }

  /** Fraction at the start of reconstruction. */
  reconstructing(): number {
    return this.clampMonotonic(1 - JobProgress.RECON);
  }
}

export function formatMb(bytes: number): string {
  return (bytes / 1e6).toFixed(1);
}
