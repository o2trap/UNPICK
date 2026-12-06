"use client";
import { useEffect, useId, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { ChevronLeft, ChevronRight, Loader2 } from "lucide-react";
import { Slider } from "@/components/ui/slider";
import { Switch } from "@/components/ui/switch";
import { Label } from "@/components/ui/label";
import { Kbd } from "@/components/ui/kbd";
import { beatsInRange, changeMeter, displayBpm, fitTaps, gridFromTaps, MAX_METRONOME_BPM, METER_CHOICES, MIN_METRONOME_BPM, scaleTempo, shiftDownbeat, withBpm, type MeterUndo } from "@/lib/audio/metronome";
import { MANUAL_BEAT_GRID } from "@/lib/audio/tempo";
import type { BeatGrid, TempoStatus } from "@/types/tempo";
import type { Instrument } from "@/types/separation";
import { sourceNoun, type FollowChoice, type FollowSource } from "@/lib/audio/metronome-source";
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
  /** When given, shows the "Clicks follow" selector. */
  follow?: FollowControls;
  /** Song time being heard while playing (drives the beat lamps), else null. */
  position?: number | null;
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


const keyBtn =
  "inline-flex min-h-11 min-w-11 cursor-pointer items-center justify-center gap-1.5 rounded-md border border-control-edge bg-secondary px-3 text-[13px] font-medium text-foreground shadow-key transition-colors duration-(--dur-press) hover:bg-accent active:not-disabled:translate-y-px active:not-disabled:shadow-none disabled:cursor-not-allowed disabled:bg-panel disabled:text-faint disabled:shadow-none [&_svg]:size-4 [&_svg]:stroke-[1.75]";

/** Joined keys for segmented choices (meter, clicks follow): wrap in a control-edge box. */
const segKey =
  "relative inline-flex min-h-11 cursor-pointer items-center justify-center gap-2 px-3 text-[13px] font-medium focus-visible:z-10 focus-visible:-outline-offset-2 text-muted-foreground transition-colors duration-(--dur-press) hover:bg-accent hover:text-foreground disabled:cursor-not-allowed disabled:text-faint disabled:hover:bg-transparent";

function SegLed({ on }: { on: boolean }) {
  return <span aria-hidden="true" className={cn("size-2 shrink-0 rounded-full", on ? "bg-signal" : "bg-led-off")} />;
}

/** Index of the beat being played within its bar (0 = downbeat), or null when unknown. */
export function beatInBar(grid: BeatGrid, t: number): number | null {
  if (!(grid.bpm > 0) || !Number.isFinite(t) || t < 0) return null;
  const span = (60 / grid.bpm) * Math.max(1, grid.beatsPerBar) * 2;
  const beats = beatsInRange(grid, Math.max(0, t - span), t + 1e-6);
  let i = beats.length - 1;
  let n = 0;
  while (i >= 0 && !beats[i].accent) {
    i--;
    n++;
  }
  if (i < 0) return null;
  return n % Math.max(1, grid.beatsPerBar);
}

/**
 * Beat lamps: one 14px square per beat of the bar, the downbeat in orange. Lamps go on instantly
 * and fade off over 90ms (0ms with reduced motion). The beat number is printed beside them so the
 * count never depends on the lamps alone.
 */
function BeatLamps({ beatsPerBar, current }: { beatsPerBar: number; current: number | null }) {
  return (
    <div className="flex items-center gap-3" aria-hidden="true">
      <div className="flex gap-1.5">
        {Array.from({ length: beatsPerBar }, (_, i) => {
          const lit = current === i;
          return (
            <span
              key={i}
              data-lit={lit ? "" : undefined}
              className={cn(
                "size-3.5 rounded-[2px] border",
                lit
                  ? i === 0
                    ? "border-signal bg-signal duration-0"
                    : "border-foreground bg-foreground duration-0"
                  : "border-control-edge bg-led-off transition-colors duration-(--dur-lamp-off)",
              )}
            />
          );
        })}
      </div>
      <span className="readout w-8 text-[13px] text-muted-foreground">{current === null ? "–" : `${current + 1}/${beatsPerBar}`}</span>
    </div>
  );
}

/**
 * "Clicks follow: Full mix / Drums / Bass / …". Separated stems switch the clicks to that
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
  // key pressed while something runs still gets its answer at once (not after the run ends).
  let progress: ReactNode = null;
  if (separating) {
    progress = (
      <span className="inline-flex items-center gap-2">
        <Loader2 className="size-4 shrink-0 animate-spin text-signal" strokeWidth={1.75} aria-hidden="true" />
        Separating the {sourceNoun(separating.instrument)} for the click… <span className="readout">{Math.round(separating.fraction * 100)}%</span>
        <span className="hidden sm:inline text-muted-foreground"> (cancel it under Parts)</span>
      </span>
    );
  } else if (pending) {
    progress = (
      <span className="inline-flex items-center gap-2">
        <Loader2 className="size-4 shrink-0 animate-spin text-signal" strokeWidth={1.75} aria-hidden="true" />
        Finding the beat in the {sourceNoun(pending)}…
      </span>
    );
  }
  let detail: ReactNode = null;
  if (offer) {
    const extra = follow.separateNote(offer);
    detail = (
      <span className="flex flex-wrap items-center gap-2">
        <span className="basis-full">
          The {sourceNoun(offer)} isn&apos;t separated yet. Separate it and the click can follow it. Nothing is removed from what you hear.
        </span>
        <button type="button" className={cn(keyBtn, "border-signal")} disabled={!follow.canSeparate} onClick={() => { follow.onSeparate(offer); setOffer(null); }}>
          Separate {sourceNoun(offer)}
          {extra && <span className="readout font-normal text-muted-foreground">· {extra}</span>}
        </button>
        <button type="button" className={keyBtn} onClick={() => setOffer(null)}>
          Not now
        </button>
        {!follow.canSeparate && <span className="text-muted-foreground">{follow.separateBlocked ?? "Wait for the current separation to finish."}</span>}
      </span>
    );
  } else if (follow.separationFailed && !choices.find((c) => c.source === follow.separationFailed)?.available) {
    detail = (
      <span className="text-destructive">
        Separating the {sourceNoun(follow.separationFailed)} failed, so the click still follows the {sourceNoun(source)}. The error is under Parts.
      </span>
    );
  } else if (note) {
    detail = <span className="text-foreground">{note}</span>;
  }
  const status: ReactNode = progress || detail ? (
    <>
      {progress && <div>{progress}</div>}
      {detail && <div className={progress ? "mt-2" : undefined}>{detail}</div>}
    </>
  ) : null;

  return (
    <div className="space-y-2">
      <span id={labelId} className="engraved block text-muted-foreground">
        Clicks follow
      </span>
      <div className="flex flex-wrap gap-1.5" role="group" aria-labelledby={labelId} aria-describedby={status ? statusId : undefined}>
        {choices.map((c) => {
          const active = c.source === source;
          const waiting = c.source === pending || separating?.instrument === c.source;
          const off = !c.available || c.state === "error";
          return (
            <button
              key={c.source}
              type="button"
              aria-pressed={active}
              aria-busy={waiting || undefined}
              aria-label={c.state === "error" ? `${c.label} (no steady beat found)` : !c.available ? `${c.label} (not separated yet)` : c.label}
              title={c.state === "error" ? c.message : !c.available ? `Separate the ${c.label} stem to follow it` : undefined}
              onClick={() => pick(c)}
              className={cn(
                segKey,
                "rounded-md border border-control-edge",
                active && "bg-secondary text-foreground",
                !active && off && "border-dashed",
                !active && c.state === "error" && "line-through decoration-muted-foreground/60",
              )}
            >
              {waiting ? <Loader2 className="size-3.5 animate-spin" strokeWidth={1.75} aria-hidden="true" /> : <SegLed on={active} />}
              {c.label}
            </button>
          );
        })}
      </div>
      <div id={statusId} aria-live="polite" className="text-[13px] leading-[18px] text-foreground empty:hidden">
        {status}
      </div>
    </div>
  );
}

/**
 * Tempo readout + editor and metronome switches. Purely presentational: every change goes out
 * through the callbacks; the caller owns the grid, the on/off state and the volume.
 */
export function MetronomeControls({ status, grid, on, volume, onToggle, onVolume, onGridChange, onReset, getSongTime, follow, position = null, className }: MetronomeControlsProps) {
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

  const bpb = grid?.beatsPerBar ?? 4;
  const current = grid && position != null ? beatInBar(grid, position) : null;
  const sourceNote = follow && follow.source !== "mix" ? `from the ${sourceNoun(follow.source)}` : null;

  return (
    <div className={cn("space-y-5", className)} aria-label="Tempo and metronome" role="group">
      {/* Readout: BPM well + beat lamps */}
      <div className="flex flex-col gap-4 sm:flex-row sm:items-stretch">
        <div aria-live="polite" className="flex min-h-[104px] min-w-0 flex-1 flex-col justify-between gap-2 rounded-md bg-well px-4 py-3 shadow-well">
          {analysing && (
            <span className="inline-flex items-center gap-2 text-[13px] text-muted-foreground">
              <Loader2 className="size-4 animate-spin text-signal" strokeWidth={1.75} aria-hidden="true" />
              Finding the tempo…
            </span>
          )}
          {status.state === "idle" && !grid && <span className="text-[13px] text-muted-foreground">Tempo not analysed yet</span>}
          {status.state === "error" && !grid && (
            <span id={ids.err} role="alert" className="text-[13px] text-destructive">
              {status.message} Type a BPM or tap along to use the click.
            </span>
          )}
          {grid && (
            <>
              <span className="flex flex-wrap items-baseline gap-x-2">
                <span className="engraved text-muted-foreground">{detected ? (edited ? "Edited" : "Detected") : "Manual"}</span>
                <span className="readout text-[40px] leading-[44px] text-foreground md:text-[48px] md:leading-[52px]">{displayBpm(grid).toFixed(1)}</span>
                <span className="engraved text-muted-foreground">BPM</span>
              </span>
              <span className="flex flex-wrap gap-x-3 gap-y-0.5 text-[12px] leading-4 text-muted-foreground">
                {detected ? (
                  <>
                    <span title={`Detection confidence ${Math.round(detected.confidence * 100)}%`}>
                      {confidenceLevel(detected.confidence)} confidence
                    </span>
                    {detected.beats && (
                      <span title="The tempo moves like a live band's, so the click follows the beats. The BPM shown is the median.">follows tempo drift</span>
                    )}
                    {sourceNote && <span>{sourceNote}</span>}
                    {edited && <span>detected {displayBpm(detected).toFixed(1)} BPM</span>}
                  </>
                ) : (
                  status.state === "error" && <span>No tempo detected, so this one is yours.</span>
                )}
              </span>
            </>
          )}
        </div>
        <div className="flex items-center justify-between gap-4 rounded-md border border-border px-4 py-3 sm:w-48 sm:flex-col sm:items-start sm:justify-center">
          <span className="engraved text-muted-foreground">Beat</span>
          <BeatLamps beatsPerBar={bpb} current={current} />
        </div>
      </div>

      {/* Metronome switch + click volume */}
      <div className="flex flex-wrap items-center gap-x-6 gap-y-3">
        <div className="flex min-h-11 items-center gap-3">
          <Switch id={ids.sw} checked={on} disabled={!usable} onCheckedChange={(v) => onToggle(v)} aria-label="Metronome" aria-keyshortcuts="C" title="Metronome (C)" />
          <Label htmlFor={ids.sw} className="cursor-pointer text-[14px] text-foreground">
            Metronome <Kbd className="ml-1 hidden md:inline-flex">C</Kbd>
          </Label>
        </div>
        <div className="flex min-w-0 basis-full items-center gap-3 sm:basis-auto sm:flex-1 sm:max-w-72">
          <span className="engraved shrink-0 text-muted-foreground" aria-hidden="true">
            Click
          </span>
          <Slider
            id={ids.vol}
            aria-label="Metronome volume"
            min={0}
            max={1}
            step={0.01}
            value={[volume]}
            disabled={!usable}
            onValueChange={([v]) => onVolume(v)}
            valueLabel={`${Math.round(volume * 100)}%`}
          />
        </div>
      </div>

      {/* Tempo editor */}
      <div className="grid gap-4 border-t border-border pt-4">
        <div className="flex flex-wrap items-end gap-2">
          <div className="space-y-1.5">
            <Label htmlFor={ids.bpm} className="engraved block text-[11px] leading-[14px] text-muted-foreground">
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
              placeholder={grid ? undefined : "000.0"}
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
                "readout h-11 w-24 rounded-md border bg-well px-2 text-center text-[15px] text-foreground shadow-well placeholder:text-faint disabled:cursor-not-allowed disabled:text-faint",
                invalid ? "border-destructive" : "border-control-edge",
              )}
            />
          </div>
          <button type="button" className={keyBtn} disabled={!usable || (grid?.bpm ?? 0) / 2 < MIN_METRONOME_BPM} onClick={() => scale(0.5)} aria-label="Halve tempo">
            ½×
          </button>
          <button type="button" className={keyBtn} disabled={!usable || (grid?.bpm ?? Infinity) * 2 > MAX_METRONOME_BPM} onClick={() => scale(2)} aria-label="Double tempo">
            2×
          </button>
          <button
            type="button"
            className={cn(keyBtn, "cta-type h-14 min-w-24 text-[14px]", tapCount > 0 && "border-signal")}
            disabled={!editable}
            onClick={tap}
            aria-label="Tap tempo"
            title="Tap along with the beat. While the song plays, taps also set where the beats fall."
          >
            {tapCount === 0 ? "Tap" : tapCount < TAP_MIN ? <span className="readout">{tapCount}/{TAP_MIN}</span> : <span className="readout">Tap {tapCount}</span>}
          </button>
          {edited && (
            <button
              type="button"
              className={cn(keyBtn, "sm:ml-auto")}
              onClick={() => {
                setDraft(null);
                setInvalid(false);
                onReset();
              }}
            >
              Reset to detected
            </button>
          )}
        </div>

        <div className="flex flex-wrap items-end gap-x-6 gap-y-4">
          <div className="space-y-1.5">
            <span className="engraved block text-muted-foreground" aria-hidden="true">
              Downbeat
            </span>
            <div className="flex gap-1.5" role="group" aria-label="Shift downbeat">
              <button type="button" className={keyBtn} disabled={!usable} onClick={() => grid && onGridChange(shiftDownbeat(grid, -1))} aria-label="Shift downbeat one beat earlier">
                <ChevronLeft aria-hidden="true" />
              </button>
              <button type="button" className={keyBtn} disabled={!usable} onClick={() => grid && onGridChange(shiftDownbeat(grid, 1))} aria-label="Shift downbeat one beat later">
                <ChevronRight aria-hidden="true" />
              </button>
            </div>
          </div>

          <div className="space-y-1.5">
            <span className="engraved block text-muted-foreground" aria-hidden="true">
              Meter
            </span>
            <div className="flex overflow-hidden rounded-md border border-control-edge" role="group" aria-label="Beats per bar">
              {METER_CHOICES.map((n) => {
                const active = grid?.beatsPerBar === n;
                return (
                  <button
                    key={n}
                    type="button"
                    className={cn(segKey, "readout not-first:border-l not-first:border-control-edge", active && "bg-secondary text-foreground")}
                    disabled={!usable}
                    aria-pressed={active}
                    aria-label={`${n}/4 (${n} beats per bar)`}
                    onClick={() => setMeter(n)}
                  >
                    <SegLed on={active} />
                    {n}/4
                  </button>
                );
              })}
            </div>
          </div>
        </div>

        {invalid && (
          <p id={`${ids.bpm}-err`} role="alert" className="text-[13px] text-destructive">
            Enter a tempo between {MIN_METRONOME_BPM} and {MAX_METRONOME_BPM} BPM.
          </p>
        )}
      </div>

      {follow && (
        <div className="border-t border-border pt-4">
          <FollowSelector follow={follow} />
        </div>
      )}
    </div>
  );
}
