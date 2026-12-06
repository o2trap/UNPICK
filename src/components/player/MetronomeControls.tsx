"use client";
import { useEffect, useId, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { AlertTriangle, AudioLines, ChevronLeft, ChevronRight, Hand, Loader2, Metronome, RotateCcw, Scissors } from "lucide-react";
import { Slider } from "@/components/ui/slider";
import { Switch } from "@/components/ui/switch";
import { Label } from "@/components/ui/label";
import { changeMeter, displayBpm, fitTaps, gridFromTaps, MAX_METRONOME_BPM, METER_CHOICES, MIN_METRONOME_BPM, scaleTempo, shiftDownbeat, withBpm, type MeterUndo } from "@/lib/audio/metronome";
import { MANUAL_BEAT_GRID } from "@/lib/audio/tempo";
import type { BeatGrid, TempoStatus } from "@/types/tempo";
import type { Instrument } from "@/types/separation";
import { sourceLabel, sourceNoun, type FollowChoice, type FollowSource } from "@/lib/audio/metronome-source";
import { cn } from "@/lib/utils";

/** "Metronome follows" selector: the full mix or one stem. */
export interface FollowControls {
  /** Full mix first, then every instrument (see followChoices). */
  choices: FollowChoice[];
  /** The source the grid in use was detected from. */
  source: FollowSource;
  /** A picked source whose detection is still running (the grid stays the current source's). */
  pending: FollowSource | null;
  /** An instrument being separated for the metronome, with 0..1 progress. */
  separating: { instrument: Instrument; fraction: number } | null;
  /** A separation can start now (none running, and the track is not too long for this device). */
  canSeparate: boolean;
  /** Why a separation cannot start now (shown when canSeparate is false). */
  separateBlocked?: string;
  /** An instrument whose separation for the metronome failed (details in the Song panel). */
  separationFailed?: Instrument | null;
  /** Short note on what separating costs, e.g. "downloads 80 MB once". */
  separateNote(inst: Instrument): string;
  onSelect(source: FollowSource): void;
  onSeparate(inst: Instrument): void;
}

export interface MetronomeControlsProps {
  status: TempoStatus;
  /** The grid currently in use (detected or user-edited); null before analysis produced one. */
  grid: BeatGrid | null;
  on: boolean;
  /** Linear 0..1. */
  volume: number;
  onToggle(on: boolean): void;
  onVolume(v: number): void;
  onGridChange(g: BeatGrid): void;
  /** Return to the detected grid. */
  onReset(): void;
  /**
   * Song time the listener hears now (seconds) while playing, else null. When given, taps made
   * during playback set the beat phase as well as the BPM.
   */
  getSongTime?: () => number | null;
  /** When given, shows the "Metronome follows" selector. */
  follow?: FollowControls;
  className?: string;
}

/** Taps further apart than this start a new tap sequence. */
const TAP_RESET_MS = 2000;
const TAP_MIN = 4;
const TAP_MAX = 8;

export type ConfidenceLevel = "Low" | "Medium" | "High";
export function confidenceLevel(confidence: number): ConfidenceLevel {
  if (!(confidence >= 0.4)) return "Low";
  return confidence < 0.7 ? "Medium" : "High";
}

const round1 = (v: number) => Math.round(v * 10) / 10;

/** Parse the BPM field; returns null when it is not a usable tempo. */
export function parseBpm(text: string): number | null {
  const v = Number(text.trim().replace(",", "."));
  if (text.trim() === "" || !Number.isFinite(v)) return null;
  if (v < MIN_METRONOME_BPM || v > MAX_METRONOME_BPM) return null;
  return round1(v);
}

function sameGrid(a: BeatGrid, b: BeatGrid): boolean {
  return (
    Math.abs(a.bpm - b.bpm) < 1e-6 &&
    Math.abs(a.firstBeat - b.firstBeat) < 1e-6 &&
    a.beatsPerBar === b.beatsPerBar &&
    a.beats === b.beats &&
    (a.beats ? a.downbeatIndex === b.downbeatIndex : true)
  );
}

const smallBtn =
  "inline-flex min-h-11 min-w-11 cursor-pointer items-center justify-center gap-1 rounded-lg border border-border bg-background px-2.5 text-xs font-medium text-foreground transition-colors hover:bg-muted focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50 disabled:cursor-not-allowed disabled:opacity-40 [&_svg]:size-3.5";

/**
 * "Metronome follows: Full mix / Drums / Bass / …". Separated stems switch the clicks to that
 * stem's beats (detected once, then cached); a stem that is not separated yet can be separated
 * just for the metronome, without removing it from what you hear.
 */
function FollowSelector({ follow }: { follow: FollowControls }) {
  const labelId = useId();
  const statusId = useId();
  const [offerPick, setOffer] = useState<Instrument | null>(null);
  const [notePick, setNote] = useState<FollowSource | null>(null);
  const { choices, source, pending, separating } = follow;
  // Derived from the current choices so an offer or a "no beat" note never outlives what it
  // describes (the stem got separated meanwhile, or another song was loaded).
  const offerChoice = offerPick ? choices.find((c) => c.source === offerPick && !c.available && c.state !== "error") : undefined;
  const offer = offerChoice ? offerPick : null;
  const noteChoice = notePick ? choices.find((c) => c.source === notePick && c.state === "error") : undefined;
  const note = noteChoice ? (noteChoice.message ?? `The ${sourceNoun(noteChoice.source)} cannot be followed.`) : null;

  const pick = (c: FollowChoice) => {
    setNote(null);
    if (c.state === "error") {
      setOffer(null);
      setNote(c.source);
      return;
    }
    if (!c.available) {
      // Only instruments can be unavailable: the mix always has audio.
      setOffer(c.source === "mix" ? null : c.source);
      return;
    }
    setOffer(null);
    follow.onSelect(c.source);
  };

  // A running separation/detection and the answer to the last click are shown together, so a
  // chip clicked while something runs still gets its answer at once (not after the run ends).
  let progress: ReactNode = null;
  if (separating) {
    progress = (
      <span className="inline-flex items-center gap-1.5">
        <Loader2 className="size-3.5 shrink-0 animate-spin" aria-hidden="true" />
        Separating the {sourceNoun(separating.instrument)} for the metronome… {Math.round(separating.fraction * 100)}%
        <span className="hidden sm:inline"> (Cancel in the Song panel)</span>
      </span>
    );
  } else if (pending) {
    progress = (
      <span className="inline-flex items-center gap-1.5">
        <Loader2 className="size-3.5 shrink-0 animate-spin" aria-hidden="true" />
        Finding the beat in the {sourceNoun(pending)}…
      </span>
    );
  }
  let detail: ReactNode = null;
  if (offer) {
    const extra = follow.separateNote(offer);
    detail = (
      <span className="flex flex-wrap items-center gap-2">
        <span>
          The {sourceLabel(offer)} stem is not separated yet. Separate it so the clicks can follow it; nothing is removed from what you hear.
        </span>
        <button type="button" className={cn(smallBtn, "border-[#8b5cf6]/60 text-[#c4b5fd]")} disabled={!follow.canSeparate} onClick={() => { follow.onSeparate(offer); setOffer(null); }}>
          <Scissors aria-hidden="true" />
          Separate {sourceNoun(offer)}
          {extra && <span className="font-normal text-muted-foreground">· {extra}</span>}
        </button>
        <button type="button" className={smallBtn} onClick={() => setOffer(null)}>
          Not now
        </button>
        {!follow.canSeparate && <span className="text-muted-foreground">{follow.separateBlocked ?? "Wait for the current separation to finish."}</span>}
      </span>
    );
  } else if (follow.separationFailed && !choices.find((c) => c.source === follow.separationFailed)?.available) {
    detail = (
      <span className="inline-flex items-center gap-1.5 text-amber-300">
        <AlertTriangle className="size-3.5 shrink-0" aria-hidden="true" />
        Separating the {sourceNoun(follow.separationFailed)} failed, so the clicks still follow the {sourceNoun(source)}. See the Song panel for details.
      </span>
    );
  } else if (note) {
    detail = (
      <span className="inline-flex items-center gap-1.5 text-amber-300">
        <AlertTriangle className="size-3.5 shrink-0" aria-hidden="true" />
        {note}
      </span>
    );
  }
  const status: ReactNode = progress || detail ? (
    <>
      {progress && <div>{progress}</div>}
      {detail && <div className={progress ? "mt-2" : undefined}>{detail}</div>}
    </>
  ) : null;

  return (
    <div className="mt-3 border-t border-border pt-3">
      <div className="flex flex-wrap items-center gap-2">
        <span id={labelId} className="inline-flex items-center gap-1.5 text-xs text-muted-foreground">
          <AudioLines className="size-3.5" aria-hidden="true" />
          Clicks follow
        </span>
        <div className="flex flex-wrap items-center gap-1" role="group" aria-labelledby={labelId} aria-describedby={status ? statusId : undefined}>
          {choices.map((c) => {
            const active = c.source === source;
            const waiting = c.source === pending || (separating?.instrument === c.source);
            const off = !c.available || c.state === "error";
            return (
              <button
                key={c.source}
                type="button"
                aria-pressed={active}
                aria-busy={waiting || undefined}
                aria-label={
                  c.state === "error"
                    ? `${c.label} (no steady beat found)`
                    : !c.available
                      ? `${c.label} (not separated yet)`
                      : c.label
                }
                title={c.state === "error" ? c.message : !c.available ? `Separate the ${c.label} stem to follow it` : undefined}
                onClick={() => pick(c)}
                className={cn(
                  smallBtn,
                  active && "border-[#8b5cf6] bg-[#8b5cf6]/15 text-[#c4b5fd] hover:bg-[#8b5cf6]/25",
                  !active && off && "border-dashed text-muted-foreground",
                  !active && c.state === "error" && "line-through decoration-muted-foreground/60",
                )}
              >
                {waiting ? <Loader2 className="animate-spin" aria-hidden="true" /> : !c.available && c.state !== "error" ? <Scissors aria-hidden="true" /> : null}
                {c.label}
              </button>
            );
          })}
        </div>
      </div>
      <div id={statusId} aria-live="polite" className="mt-2 text-xs text-foreground empty:hidden">
        {status}
      </div>
    </div>
  );
}

function ConfidenceMeter({ confidence }: { confidence: number }) {
  const level = confidenceLevel(confidence);
  const bars = level === "High" ? 3 : level === "Medium" ? 2 : 1;
  return (
    <span className="inline-flex items-center gap-1.5 text-[11px] text-muted-foreground" title={`Detection confidence ${Math.round(confidence * 100)}%`}>
      <span aria-hidden="true" className="flex items-end gap-0.5">
        {[1, 2, 3].map((n) => (
          <span
            key={n}
            className={cn("w-1 rounded-sm", n <= bars ? (level === "Low" ? "bg-amber-400" : "bg-[#8b5cf6]") : "bg-muted")}
            style={{ height: 4 + n * 3 }}
          />
        ))}
      </span>
      <span>{level} confidence</span>
    </span>
  );
}

/**
 * Tempo readout + editor and metronome switches. Purely presentational: every change goes out
 * through the callbacks; the caller owns the grid, the on/off state and the volume.
 */
export function MetronomeControls({ status, grid, on, volume, onToggle, onVolume, onGridChange, onReset, getSongTime, follow, className }: MetronomeControlsProps) {
  const ids = { bpm: useId(), sw: useId(), vol: useId(), err: useId() };
  const [draft, setDraft] = useState<string | null>(null);
  const [invalid, setInvalid] = useState(false);
  const [tapCount, setTapCount] = useState(0);
  /** Wall-clock (performance.now() / 1000) and song time (null when not playing) of each tap. */
  const taps = useRef<{ wall: number; song: number | null }[]>([]);
  const tapTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const meterUndo = useRef<MeterUndo | null>(null);

  useEffect(() => () => {
    if (tapTimer.current) clearTimeout(tapTimer.current);
  }, []);

  const analysing = status.state === "analysing";
  const detected = status.state === "ready" ? status.detected : null;
  const edited = !!grid && !!detected && !sameGrid(grid, detected);
  const usable = !!grid;
  // Without a grid (detection failed or found no beat) the tempo can still be typed or tapped;
  // that creates a manual grid.
  const editable = usable || status.state === "error";
  const shownBpm = draft ?? (grid ? displayBpm(grid).toFixed(1) : "");

  const commit = (text: string) => {
    if (!editable) return;
    const bpm = parseBpm(text);
    if (bpm === null) {
      setInvalid(true);
      return;
    }
    setInvalid(false);
    setDraft(null);
    if (!grid) {
      onGridChange(withBpm(MANUAL_BEAT_GRID, bpm));
      return;
    }
    // The field shows the tempo rounded to 0.1: an unchanged field (e.g. focus then blur) must
    // not replace an exact detected tempo such as 119.98 with 120.0.
    if (Math.abs(bpm - round1(displayBpm(grid))) < 1e-6) return;
    onGridChange(withBpm(grid, bpm));
  };

  const onBpmKey = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Enter") {
      e.preventDefault();
      commit(e.currentTarget.value);
    } else if (e.key === "Escape") {
      setDraft(null);
      setInvalid(false);
    }
  };

  const tap = () => {
    if (!editable) return;
    const now = performance.now();
    const song = getSongTime?.() ?? null;
    const list = taps.current;
    const prev = list[list.length - 1];
    // A pause, a seek or a loop wrap since the previous tap starts a new sequence.
    if (prev && (now - prev.wall * 1000 > TAP_RESET_MS || (prev.song === null) !== (song === null) || (song !== null && prev.song !== null && song <= prev.song)))
      list.length = 0;
    list.push({ wall: now / 1000, song });
    if (list.length > TAP_MAX) list.splice(0, list.length - TAP_MAX);
    setTapCount(list.length);
    if (tapTimer.current) clearTimeout(tapTimer.current);
    tapTimer.current = setTimeout(() => {
      taps.current = [];
      setTapCount(0);
    }, TAP_RESET_MS);
    if (list.length >= TAP_MIN) {
      let next: BeatGrid | null = null;
      if (list.every((t) => t.song !== null)) {
        // Tapped along with playback: the taps give the BPM and where the beats are.
        next = gridFromTaps(list.map((t) => t.song as number), grid);
      } else {
        // Not playing: only the BPM can come from the taps; the beat phase stays.
        const fit = fitTaps(list.map((t) => t.wall));
        if (fit) next = withBpm(grid ?? MANUAL_BEAT_GRID, fit.bpm);
      }
      if (next) {
        setDraft(null);
        setInvalid(false);
        onGridChange(next);
      }
    }
  };

  const setMeter = (n: number) => {
    if (!grid) return;
    // Keeps the downbeat of the bar being played (or the first bar when stopped); switching
    // straight back restores the previous grid exactly.
    const r = changeMeter(grid, n, getSongTime?.() ?? 0, meterUndo.current);
    meterUndo.current = r.undo;
    if (r.grid !== grid) onGridChange(r.grid);
  };

  const scale = (factor: 0.5 | 2) => {
    if (!grid) return;
    // Exact, not rounded: rounding would make the clicks drift against the music over a song. A
    // beat map (clicks that follow the band's drift) is kept: every other beat, or midpoints added.
    onGridChange(scaleTempo(grid, factor));
    setDraft(null);
    setInvalid(false);
  };

  return (
    <div className={cn("rounded-xl border border-border bg-panel p-3 sm:p-4", className)} aria-label="Tempo and metronome" role="group">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-3">
        {/* Tempo readout */}
        <div className="flex min-w-0 items-center gap-2">
          <Metronome aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
          <div aria-live="polite" className="min-w-0">
            {analysing && (
              <span className="inline-flex items-center gap-1.5 text-sm text-muted-foreground">
                <Loader2 className="size-3.5 animate-spin" aria-hidden="true" />
                Detecting tempo…
              </span>
            )}
            {status.state === "idle" && !grid && <span className="text-sm text-muted-foreground">Tempo not analysed yet</span>}
            {status.state === "error" && !grid && (
              <span id={ids.err} role="alert" className="inline-flex items-center gap-1.5 text-sm text-amber-300">
                <AlertTriangle className="size-3.5 shrink-0" aria-hidden="true" />
                {status.message} Type a BPM or tap along to use the metronome.
              </span>
            )}
            {!detected && grid && (
              <span className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
                <span className="text-[11px] font-semibold uppercase tracking-[0.14em] text-muted-foreground">Manual</span>
                <span className="font-mono text-sm text-foreground tabular">{displayBpm(grid).toFixed(1)} BPM</span>
                {status.state === "error" && <span className="text-[11px] text-muted-foreground">(no tempo detected)</span>}
              </span>
            )}
            {detected && (
              <span className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
                <span className="text-[11px] font-semibold uppercase tracking-[0.14em] text-muted-foreground">
                  Detected{follow && follow.source !== "mix" ? ` · ${sourceLabel(follow.source)}` : ""}
                </span>
                <span className="font-mono text-sm text-foreground tabular">{displayBpm(detected).toFixed(1)} BPM</span>
                {detected.beats && (
                  <span className="text-[11px] text-muted-foreground" title="The tempo drifts like a live band's: the clicks follow the beats (BPM shown is the median).">
                    follows tempo drift
                  </span>
                )}
                <ConfidenceMeter confidence={detected.confidence} />
              </span>
            )}
          </div>
        </div>

        {/* Metronome switch + volume */}
        <div className="ml-auto flex items-center gap-3">
          <div className="flex min-h-11 items-center gap-2">
            <Switch id={ids.sw} checked={on} disabled={!usable} onCheckedChange={(v) => onToggle(v)} aria-label="Metronome" aria-keyshortcuts="C" title="Metronome (C)" />
            <Label htmlFor={ids.sw} className="cursor-pointer text-sm text-foreground">
              Metronome <kbd className="ml-0.5 hidden rounded border border-border px-1 font-mono text-[10px] text-muted-foreground md:inline">C</kbd>
            </Label>
          </div>
          <div className="flex w-28 items-center gap-2 sm:w-36">
            <Slider
              id={ids.vol}
              aria-label="Metronome volume"
              min={0}
              max={1}
              step={0.01}
              value={[volume]}
              disabled={!usable}
              onValueChange={([v]) => onVolume(v)}
              className="min-h-11"
            />
            <span className="w-9 shrink-0 text-right font-mono text-[11px] text-muted-foreground tabular" aria-hidden="true">
              {Math.round(volume * 100)}%
            </span>
          </div>
        </div>
      </div>

      {/* Tempo editor */}
      <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-border pt-3">
        <div className="flex items-center gap-1.5">
          <Label htmlFor={ids.bpm} className="text-xs text-muted-foreground">
            BPM
          </Label>
          <input
            id={ids.bpm}
            type="number"
            inputMode="decimal"
            min={MIN_METRONOME_BPM}
            max={MAX_METRONOME_BPM}
            step={0.1}
            value={shownBpm}
            disabled={!editable}
            placeholder={grid ? undefined : "—"}
            aria-invalid={invalid || undefined}
            aria-describedby={invalid ? `${ids.bpm}-err` : undefined}
            onFocus={(e) => setDraft(e.currentTarget.value)}
            onChange={(e) => {
              setDraft(e.currentTarget.value);
              if (invalid) setInvalid(false);
            }}
            onBlur={(e) => {
              const text = e.currentTarget.value;
              // Leaving an empty field without a grid is not an error: nothing was entered.
              if (!grid && text.trim() === "") {
                setDraft(null);
                setInvalid(false);
                return;
              }
              commit(text);
              if (parseBpm(text) === null) {
                // Restore the last valid value but keep the error message visible.
                setDraft(null);
              }
            }}
            onKeyDown={onBpmKey}
            className={cn(
              "h-11 w-24 rounded-lg border bg-background px-2 text-center font-mono text-sm text-foreground tabular outline-none focus-visible:ring-3 focus-visible:ring-ring/50 disabled:cursor-not-allowed disabled:opacity-40",
              invalid ? "border-destructive" : "border-border",
            )}
          />
        </div>
        <button type="button" className={smallBtn} disabled={!usable || (grid?.bpm ?? 0) / 2 < MIN_METRONOME_BPM} onClick={() => scale(0.5)} aria-label="Halve tempo">
          ½×
        </button>
        <button type="button" className={smallBtn} disabled={!usable || (grid?.bpm ?? Infinity) * 2 > MAX_METRONOME_BPM} onClick={() => scale(2)} aria-label="Double tempo">
          2×
        </button>
        <button type="button" className={cn(smallBtn, tapCount > 0 && "border-[#8b5cf6] text-[#c4b5fd]")} disabled={!editable} onClick={tap} aria-label="Tap tempo" title="Tap along with the beat (during playback, taps also set where the beats fall)">
          <Hand aria-hidden="true" />
          {tapCount === 0 ? "Tap" : tapCount < TAP_MIN ? `Tap ${tapCount}/${TAP_MIN}` : `Tap · ${tapCount}`}
        </button>

        <div className="flex items-center gap-1" role="group" aria-label="Shift downbeat">
          <span className="hidden text-xs text-muted-foreground sm:inline">Downbeat</span>
          <button type="button" className={smallBtn} disabled={!usable} onClick={() => grid && onGridChange(shiftDownbeat(grid, -1))} aria-label="Shift downbeat one beat earlier">
            <ChevronLeft aria-hidden="true" />
            <span className="sm:hidden">Beat</span>
          </button>
          <button type="button" className={smallBtn} disabled={!usable} onClick={() => grid && onGridChange(shiftDownbeat(grid, 1))} aria-label="Shift downbeat one beat later">
            <span className="sm:hidden">Beat</span>
            <ChevronRight aria-hidden="true" />
          </button>
        </div>

        <div className="flex items-center gap-1" role="group" aria-label="Beats per bar">
          <span className="hidden text-xs text-muted-foreground sm:inline">Meter</span>
          {METER_CHOICES.map((n) => (
            <button
              key={n}
              type="button"
              className={cn(smallBtn, grid?.beatsPerBar === n && "border-[#8b5cf6] bg-[#8b5cf6]/15 text-[#c4b5fd] hover:bg-[#8b5cf6]/25")}
              disabled={!usable}
              aria-pressed={grid?.beatsPerBar === n}
              aria-label={`${n}/4 (${n} beats per bar)`}
              onClick={() => setMeter(n)}
            >
              {n}/4
            </button>
          ))}
        </div>

        {edited && (
          <button
            type="button"
            className={cn(smallBtn, "ml-auto")}
            onClick={() => {
              setDraft(null);
              setInvalid(false);
              onReset();
            }}
          >
            <RotateCcw aria-hidden="true" />
            Reset to detected
          </button>
        )}
      </div>

      {follow && <FollowSelector follow={follow} />}

      {invalid && (
        <p id={`${ids.bpm}-err`} role="alert" className="mt-2 text-xs text-destructive">
          Enter a tempo between {MIN_METRONOME_BPM} and {MAX_METRONOME_BPM} BPM.
        </p>
      )}
    </div>
  );
}
