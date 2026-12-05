"use client";
import { SlidersHorizontal } from "lucide-react";
import { Slider } from "@/components/ui/slider";
import { Switch } from "@/components/ui/switch";
import { Label } from "@/components/ui/label";
import { Panel, PanelHeader } from "@/components/ui/panel";
import { useStudio } from "@/components/studio/StudioProvider";
import { QUALITY_PRESETS } from "@/lib/separation/model-config";
import type { QualityMode } from "@/types/separation";
import { cn } from "@/lib/utils";

function Row({ label, htmlFor, value, hint, children }: { label: string; htmlFor?: string; value?: string; hint?: string; children: React.ReactNode }) {
  return (
    <div className="space-y-2">
      <div className="flex items-baseline justify-between gap-3">
        <Label htmlFor={htmlFor} className="text-sm text-foreground">{label}</Label>
        {value && <span className="font-mono text-xs text-muted-foreground tabular">{value}</span>}
      </div>
      {children}
      {hint && <p className="text-xs leading-relaxed text-muted-foreground">{hint}</p>}
    </div>
  );
}

function Group({ title, note, children }: { title: string; note?: string; children: React.ReactNode }) {
  return (
    <fieldset className="space-y-5">
      <legend className="mb-3 flex w-full items-center gap-2 text-[11px] font-semibold uppercase tracking-[0.14em] text-muted-foreground">
        {title}
        {note && <span className="font-normal normal-case tracking-normal text-muted-foreground/80">· {note}</span>}
      </legend>
      {children}
    </fieldset>
  );
}

export function ProcessingSettings() {
  const s = useStudio();
  const r = s.render;
  const running = !["idle", "complete", "cancelled", "error"].includes(s.processing.progress.stage);
  return (
    <Panel aria-labelledby="settings-title">
      <PanelHeader id="settings-title" title="Removal controls" icon={<SlidersHorizontal />} />
      <div className="grid gap-8 p-4 sm:p-5 lg:grid-cols-3">
        <Group title="Separation">
          <Row label="Removal amount" htmlFor="reduction" value={`${Math.round(r.removalAmount * 100)}%`} hint="Live: how much of the separated instruments is removed. Lower it to keep a little of the original part as a guide.">
            <Slider id="reduction" aria-label="Removal amount" min={0} max={1} step={0.01} value={[r.removalAmount]} onValueChange={([v]) => s.setRender({ removalAmount: v })} />
          </Row>
          <div className="space-y-2">
            <span id="quality-label" className="text-sm text-foreground">Processing quality</span>
            <div role="radiogroup" aria-labelledby="quality-label" className="grid grid-cols-3 gap-1 rounded-lg border border-border bg-background p-0.5">
              {(Object.keys(QUALITY_PRESETS) as QualityMode[]).map((q) => (
                <button
                  key={q}
                  type="button"
                  role="radio"
                  aria-checked={s.prefs.quality === q}
                  disabled={running}
                  onClick={() => s.setPrefs({ quality: q })}
                  className={cn(
                    "min-h-9 cursor-pointer rounded-md px-2 text-xs font-medium text-muted-foreground transition-colors hover:text-foreground disabled:cursor-not-allowed disabled:opacity-50",
                    s.prefs.quality === q && "bg-accent text-foreground",
                  )}
                >
                  {QUALITY_PRESETS[q].label}
                </button>
              ))}
            </div>
            <p className="text-xs leading-relaxed text-muted-foreground">
              {QUALITY_PRESETS[s.prefs.quality].description} Speed depends on your device&apos;s GPU/CPU.
              {s.stem && s.stem.quality !== s.prefs.quality && " Press the Remove button again to re-process with this setting."}
            </p>
          </div>
        </Group>

        <Group title="Output" note="live + export">
          <Row label="Output volume" htmlFor="gain" value={`${r.outputGainDb > 0 ? "+" : ""}${r.outputGainDb.toFixed(1)} dB`}>
            <Slider id="gain" aria-label="Output volume" min={-12} max={6} step={0.5} value={[r.outputGainDb]} onValueChange={([v]) => s.setRender({ outputGainDb: v })} />
          </Row>
          <div className="flex items-start justify-between gap-4">
            <div>
              <Label htmlFor="stereo" className="text-sm text-foreground">Preserve stereo image</Label>
              <p className="mt-1 text-xs leading-relaxed text-muted-foreground">Keep the original left/right image. Turn off to fold to mono (useful for one speaker or a single earbud).</p>
            </div>
            <Switch id="stereo" checked={r.preserveStereo} onCheckedChange={(v) => s.setRender({ preserveStereo: v })} />
          </div>
        </Group>

        <Group title="Export processing" note="applied to downloads">
          <div className="flex items-start justify-between gap-4">
            <div>
              <Label htmlFor="norm" className="text-sm text-foreground">Loudness normalisation</Label>
              <p className="mt-1 text-xs leading-relaxed text-muted-foreground">Match −14 LUFS (BS.1770), never exceeding −0.3 dBFS peak.</p>
            </div>
            <Switch id="norm" checked={r.normalizeLoudness} onCheckedChange={(v) => s.setRender({ normalizeLoudness: v })} />
          </div>
          <Row label="Fade in" htmlFor="fi" value={`${r.fadeInSec.toFixed(1)} s`}>
            <Slider id="fi" aria-label="Fade in" min={0} max={10} step={0.1} value={[r.fadeInSec]} onValueChange={([v]) => s.setRender({ fadeInSec: v })} />
          </Row>
          <Row label="Fade out" htmlFor="fo" value={`${r.fadeOutSec.toFixed(1)} s`}>
            <Slider id="fo" aria-label="Fade out" min={0} max={10} step={0.1} value={[r.fadeOutSec]} onValueChange={([v]) => s.setRender({ fadeOutSec: v })} />
          </Row>
        </Group>
      </div>
    </Panel>
  );
}
