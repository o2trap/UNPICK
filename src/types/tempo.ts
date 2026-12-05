/**
 * A constant-tempo beat grid. Beat k (any integer, including negative) sits at
 * firstBeat + k * 60 / bpm seconds; beats with k % beatsPerBar === 0 are downbeats (accented).
 * Only beats inside [0, duration) are ever played or rendered.
 */
export interface BeatGrid {
  bpm: number;
  /** Time of a downbeat, in seconds (0 <= firstBeat < 60 / bpm * beatsPerBar). */
  firstBeat: number;
  beatsPerBar: number;
  /** 0..1 — how clearly the audio supports this tempo. */
  confidence: number;
}

export interface Beat {
  time: number;
  accent: boolean;
}

export type TempoStatus =
  | { state: "idle" }
  | { state: "analysing" }
  | { state: "ready"; detected: BeatGrid }
  | { state: "error"; message: string };
