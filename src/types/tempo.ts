/**
 * A beat grid. Beat k (any integer, including negative) sits at firstBeat + k * 60 / bpm seconds;
 * beats with k % beatsPerBar === 0 are downbeats (accented). Only beats inside [0, duration) are
 * ever played or rendered.
 *
 * Optional beat map (for music whose tempo drifts, like a live band): `beats` lists the beat times
 * themselves and replaces the constant formula between beats[0] and beats[beats.length - 1].
 * beats[i] is a downbeat when (i - downbeatIndex) % beatsPerBar === 0. Before the first and after
 * the last mapped beat the grid continues at the constant 60 / bpm spacing from those beats (so
 * the count, and the accents, carry on without a jump). With a map, `bpm` and firstBeat stay the
 * constant grid's (the detector's BPM, used outside the map); the tempo shown to the user is the
 * map's median (displayBpm in lib/audio/metronome.ts).
 * Edits that set a new tempo (typed BPM, taps) drop the map; halving/doubling, meter and
 * downbeat changes keep it. Read beats only through beatsInRange (lib/audio/metronome.ts).
 */
export interface BeatGrid {
  bpm: number;
  /** Time of a downbeat, in seconds (0 <= firstBeat < 60 / bpm * beatsPerBar). */
  firstBeat: number;
  beatsPerBar: number;
  /** 0..1 — how clearly the audio supports this tempo. */
  confidence: number;
  /** Beat map: beat times in seconds, strictly ascending (at least 2), all >= 0. */
  beats?: number[];
  /** Index into `beats` of a downbeat (0 <= downbeatIndex < beatsPerBar). Required with `beats`. */
  downbeatIndex?: number;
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
