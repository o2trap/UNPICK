"use client";
/**
 * Canvas waveform with playhead, played-region highlight, click/drag seeking and
 * shift-drag loop-region selection. Keyboard accessible as a slider.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { formatTime } from "@/lib/audio/audio-buffer-utils";
import { beatsInRange } from "@/lib/audio/metronome";
import type { BeatGrid } from "@/types/tempo";

/** Height of the bar/beat ruler strip at the top of the well, px. */
const RULER = 16;

interface Props {
  peaks: Float32Array;
  ghostPeaks?: Float32Array | null;
  position: number;
  duration: number;
  onSeek: (sec: number) => void;
  loopRegion?: [number, number] | null;
  onLoopRegion?: (r: [number, number] | null) => void;
  /** "removed" draws the played part in signal orange (the removed part); "default" in off-white. */
  accent?: "default" | "removed";
  label: string;
  /** Beat grid in use: draws a bar/beat ruler (mono bar numbers, beat ticks) along the top. */
  grid?: BeatGrid | null;
}

/** Canvas colours come from CSS variables (src/app/globals.css), never hex in TSX. */
function readWaveColours(el: Element) {
  const cs = getComputedStyle(el);
  const v = (name: string) => cs.getPropertyValue(name).trim();
  return {
    unplayed: v("--wave-unplayed"),
    played: v("--wave-played"),
    removed: v("--wave-removed"),
    ghost: v("--wave-beat"),
    centre: v("--border"),
    beat: v("--wave-beat"),
    bar: v("--wave-bar"),
    label: v("--faint"),
    font: v("--font-mono"),
  };
}

export function Waveform({ peaks, ghostPeaks, position, duration, onSeek, loopRegion, onLoopRegion, accent = "default", label, grid = null }: Props) {
  const wrap = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const [width, setWidth] = useState(0);
  const [hover, setHover] = useState<number | null>(null);
  const drag = useRef<{ mode: "seek" | "loop"; start: number } | null>(null);
  const [selecting, setSelecting] = useState<[number, number] | null>(null);

  useEffect(() => {
    const el = wrap.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setWidth(e.contentRect.width));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // Beat times for the ruler; recomputed only when the grid or the song changes.
  const beats = useMemo(() => (grid && duration > 0 ? beatsInRange(grid, 0, duration) : null), [grid, duration]);

  useEffect(() => {
    const c = canvas.current;
    if (!c || width === 0) return;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const h = c.clientHeight;
    c.width = Math.round(width * dpr);
    c.height = Math.round(h * dpr);
    const g = c.getContext("2d")!;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, width, h);
    const top = beats ? RULER : 0;
    const mid = top + (h - top) / 2;
    const bar = 2, gap = 1;
    const cols = Math.max(1, Math.floor(width / (bar + gap)));
    const buckets = peaks.length / 2;
    let norm = 0;
    for (let i = 0; i < peaks.length; i++) norm = Math.max(norm, Math.abs(peaks[i]));
    if (ghostPeaks) for (let i = 0; i < ghostPeaks.length; i++) norm = Math.max(norm, Math.abs(ghostPeaks[i]));
    const scale = norm > 0 ? ((h - top) / 2 - 4) / norm : 0;
    const played = duration > 0 ? (position / duration) * width : 0;
    const colours = readWaveColours(c);
    const playedFill = accent === "removed" ? colours.removed : colours.played;

    if (beats && duration > 0) {
      // Ruler: a hairline under the strip, short ticks per beat, taller ticks and numbers per bar.
      g.fillStyle = colours.centre;
      g.fillRect(0, RULER - 1, width, 1);
      const pxPerSec = width / duration;
      const beatGap = beats.length > 1 ? (beats[1].time - beats[0].time) * pxPerSec : Infinity;
      const barGap = beatGap * (grid?.beatsPerBar ?? 4);
      // Label every bar, or every 2nd/4th/8th... so numbers never collide (about 28px apart).
      let every = 1;
      while (barGap * every < 28 && every < 4096) every *= 2;
      g.font = `10px ${colours.font || "monospace"}`;
      g.textBaseline = "top";
      let bar = 0;
      for (const b of beats) {
        const x = Math.round(b.time * pxPerSec);
        if (b.accent) {
          bar++;
          g.fillStyle = colours.bar;
          g.fillRect(x, RULER - 7, 1, 6);
          if ((bar - 1) % every === 0) {
            g.fillStyle = colours.label;
            g.fillText(String(bar), x + 3, 2);
          }
        } else if (beatGap >= 4) {
          g.fillStyle = colours.beat;
          g.fillRect(x, RULER - 4, 1, 3);
        }
      }
    }

    // centre line
    g.fillStyle = colours.centre;
    g.fillRect(0, mid - 0.5, width, 1);

    const colRange = (pk: Float32Array, x: number) => {
      const b0 = Math.floor((x / cols) * buckets);
      const b1 = Math.max(b0 + 1, Math.floor(((x + 1) / cols) * buckets));
      let mn = 0, mx = 0;
      for (let b = b0; b < b1 && b < buckets; b++) {
        mn = Math.min(mn, pk[2 * b]);
        mx = Math.max(mx, pk[2 * b + 1]);
      }
      return [mn, mx];
    };
    for (let x = 0; x < cols; x++) {
      const px = x * (bar + gap);
      if (ghostPeaks) {
        const [gm, gM] = colRange(ghostPeaks, x);
        g.fillStyle = colours.ghost;
        g.fillRect(px, mid - gM * scale, bar, Math.max(1, (gM - gm) * scale));
      }
      const [mn, mx] = colRange(peaks, x);
      g.fillStyle = px < played ? playedFill : colours.unplayed;
      g.fillRect(px, mid - mx * scale, bar, Math.max(1, (mx - mn) * scale));
    }
  }, [peaks, ghostPeaks, width, position, duration, accent, beats, grid]);

  const timeAt = useCallback(
    (clientX: number) => {
      const r = wrap.current!.getBoundingClientRect();
      return Math.max(0, Math.min(1, (clientX - r.left) / r.width)) * duration;
    },
    [duration],
  );

  const region = selecting ?? loopRegion ?? null;
  const pct = (t: number) => (duration > 0 ? (t / duration) * 100 : 0);

  return (
    <div className="select-none">
      <div
        ref={wrap}
        role="slider"
        data-waveform=""
        tabIndex={0}
        aria-label={`${label}, playback position. Shift-drag to set a loop region.`}
        aria-valuemin={0}
        aria-valuemax={Math.round(duration)}
        aria-valuenow={Math.round(position)}
        aria-valuetext={`${formatTime(position)} of ${formatTime(duration)}`}
        className="relative h-28 w-full cursor-pointer touch-none rounded-md bg-well shadow-well md:h-40"
        onKeyDown={(e) => {
          const step = e.shiftKey ? 15 : 5;
          if (e.key === "ArrowRight") { e.preventDefault(); e.stopPropagation(); onSeek(position + step); }
          else if (e.key === "ArrowLeft") { e.preventDefault(); e.stopPropagation(); onSeek(position - step); }
          else if (e.key === "Home") { e.preventDefault(); onSeek(0); }
          else if (e.key === "End") { e.preventDefault(); onSeek(duration); }
        }}
        onPointerDown={(e) => {
          if (e.button !== 0) return;
          (e.target as HTMLElement).setPointerCapture?.(e.pointerId);
          const t = timeAt(e.clientX);
          if (e.shiftKey && onLoopRegion) {
            drag.current = { mode: "loop", start: t };
            setSelecting([t, t]);
          } else {
            drag.current = { mode: "seek", start: t };
            onSeek(t);
          }
        }}
        onPointerMove={(e) => {
          const t = timeAt(e.clientX);
          setHover(t);
          if (!drag.current) return;
          if (e.buttons === 0) { drag.current = null; setSelecting(null); return; }
          if (drag.current.mode === "seek") onSeek(t);
          else setSelecting([Math.min(drag.current.start, t), Math.max(drag.current.start, t)]);
        }}
        onPointerUp={() => {
          if (drag.current?.mode === "loop" && selecting && onLoopRegion) {
            onLoopRegion(selecting[1] - selecting[0] > 0.25 ? selecting : null);
          }
          drag.current = null;
          setSelecting(null);
        }}
        onPointerLeave={() => setHover(null)}
        onPointerCancel={() => { drag.current = null; setSelecting(null); }}
        onLostPointerCapture={() => { if (drag.current?.mode === "seek") drag.current = null; }}
      >
        <canvas ref={canvas} className="absolute inset-0 size-full" aria-hidden="true" />
        {region && (
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-y-0 border-x border-signal bg-signal/12"
            style={{ left: `${pct(region[0])}%`, width: `${pct(region[1] - region[0])}%` }}
          >
            <span className="absolute top-0 left-0 bg-signal px-1 font-mono text-[10px] leading-[14px] text-on-signal">A</span>
            <span className="absolute top-0 right-0 bg-signal px-1 font-mono text-[10px] leading-[14px] text-on-signal">B</span>
          </div>
        )}
        <div aria-hidden="true" className="pointer-events-none absolute inset-y-0 w-0.5 -translate-x-1/2 bg-signal before:absolute before:top-0 before:left-1/2 before:-translate-x-1/2 before:border-x-4 before:border-t-[6px] before:border-x-transparent before:border-t-signal" style={{ left: `${pct(position)}%` }} />
        {hover !== null && (
          <div aria-hidden="true" className="pointer-events-none absolute -top-1 -translate-x-1/2 -translate-y-full rounded-sm border border-control-edge bg-popover px-1.5 py-0.5 font-mono text-[11px] text-foreground tabular" style={{ left: `${pct(hover)}%` }}>
            {formatTime(hover)}
          </div>
        )}
      </div>
    </div>
  );
}
