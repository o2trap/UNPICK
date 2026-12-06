"use client";
import { Slider } from "@/components/ui/slider";
import { Switch } from "@/components/ui/switch";
import { Label } from "@/components/ui/label";
import { useStudio } from "@/components/studio/StudioProvider";
import { QUALITY_PRESETS } from "@/lib/separation/model-config";
import type { QualityMode } from "@/types/separation";
import { useState } from "react";
import { cn } from "@/lib/utils";
import { useMediaQuery } from "@/hooks/useMediaQuery";
import { onRadioGroupKeyDown, rovingTabIndex } from "@/components/ui/radio-keys";

/** Plain descriptions for the quality modes (labels come from QUALITY_PRESETS and stay as they are). */
const QUALITY_NOTES: Record<QualityMode, string> = {
  fast: "10% segment overlap. Quickest, with a few more artefacts at segment edges.",
  balanced: "25% overlap, the setting the Demucs authors use.",
  high: "25% overlap and two time-shifted passes averaged. About twice as slow.",
};

const QUALITY_MODES = Object.keys(QUALITY_PRESETS) as QualityMode[];

function Fader({ label, id, value, hint, children }: { label: string; id: string; value: string; hint?: string; children: React.ReactNode }) {
  return (
    <div className="space-y-1">
      <div className="flex items-baseline justify-between gap-3">
        <Label htmlFor={id} className="text-[13px] text-foreground">
          {label}
        </Label>
        <span className="readout text-[13px] text-muted-foreground">{value}</span>
      </div>
      {children}
      {hint && <p className="text-[12px] leading-4 text-muted-foreground">{hint}</p>}
    </div>
  );
}

function SwitchRow({ id, label, hint, checked, onChange }: { id: string; label: string; hint: string; checked: boolean; onChange: (v: boolean) => void }) {
  return (
    <div className="flex items-start justify-between gap-4">
      <div className="min-w-0">
        <Label htmlFor={id} className="text-[13px] text-foreground">
          {label}
        </Label>
        <p className="mt-1 text-[12px] leading-4 text-muted-foreground">{hint}</p>
      </div>
      <div className="flex min-h-11 items-center">
        <Switch id={id} checked={checked} onCheckedChange={onChange} />
      </div>
    </div>
  );
}

function Column({ title, note, children, className }: { title: string; note?: string; children: React.ReactNode; className?: string }) {
  return (
    <fieldset className={cn("min-w-0 space-y-4 py-4 lg:px-5 lg:py-0 lg:first:pl-0 lg:last:pr-0", className)}>
      <legend className="float-left mb-4 flex w-full items-baseline gap-2">
        <span className="engraved text-muted-foreground">{title}</span>
        {note && <span className="text-[12px] text-faint">{note}</span>}
      </legend>
      <div className="clear-left space-y-4">{children}</div>
    </fieldset>
  );
}

/**
 * The "Removal" sub-section of the parts module: separation, output and export processing,
 * divided by vertical hairlines at desktop width and stacked with horizontal hairlines on phones.
 */
export function ProcessingSettings() {
  const s = useStudio();
  const r = s.render;
  const running = !["idle", "complete", "cancelled", "error"].includes(s.processing.progress.stage);
  // Phones: the section folds behind a summary row so the player is not pushed a screen down.
  const wide = useMediaQuery("(min-width: 768px)");
  const [unfolded, setUnfolded] = useState(false);
  const summary = `${Math.round(r.removalAmount * 100)}% · ${QUALITY_PRESETS[s.prefs.quality].label}`;

  const body = (
    <div className="grid divide-y divide-border lg:grid-cols-3 lg:divide-x lg:divide-y-0 lg:pt-4">
      <Column title="Separation">
        <Fader
          label="Removal amount"
          id="reduction"
          value={`${Math.round(r.removalAmount * 100)}%`}
          hint="Changes what you hear straight away. Pull it down to leave a little of the part in as a guide."
        >
          <Slider
            id="reduction"
            aria-label="Removal amount"
            aria-valuetext={`${Math.round(r.removalAmount * 100)}%`}
            min={0}
            max={1}
            step={0.01}
            value={[r.removalAmount]}
            onValueChange={([v]) => s.setRender({ removalAmount: v })}
          />
        </Fader>
        <div className="space-y-2">
          <span id="quality-label" className="block text-[13px] text-foreground">
            Processing quality
          </span>
          <div role="radiogroup" aria-labelledby="quality-label" onKeyDown={onRadioGroupKeyDown} className="grid grid-cols-3 overflow-hidden rounded-md border border-control-edge">
            {QUALITY_MODES.map((q, i) => {
              const active = s.prefs.quality === q;
              return (
                <button
                  key={q}
                  type="button"
                  role="radio"
                  aria-checked={active}
                  tabIndex={rovingTabIndex(
                    QUALITY_MODES,
                    i,
                    (x) => s.prefs.quality === x,
                    () => running,
                  )}
                  disabled={running}
                  onClick={() => s.setPrefs({ quality: q })}
                  className={cn(
                    "relative inline-flex min-h-11 cursor-pointer items-center justify-center gap-1.5 px-2 text-[13px] focus-visible:z-10 focus-visible:-outline-offset-2 font-medium text-muted-foreground transition-colors duration-(--dur-press) not-first:border-l not-first:border-control-edge hover:bg-accent hover:text-foreground disabled:cursor-not-allowed disabled:text-faint disabled:hover:bg-transparent",
                    active && "bg-secondary text-foreground disabled:text-muted-foreground",
                  )}
                >
                  <span aria-hidden="true" className={cn("size-2 shrink-0 rounded-full", active ? "bg-signal" : "bg-led-off")} />
                  {QUALITY_PRESETS[q].label}
                </button>
              );
            })}
          </div>
          <p className="text-[12px] leading-4 text-muted-foreground">
            {QUALITY_NOTES[s.prefs.quality]} How long it takes depends on your graphics card or CPU.
            {s.stem && s.stem.quality !== s.prefs.quality && " Press the Remove key again to run it at this setting."}
          </p>
        </div>
      </Column>

      <Column title="Output" note="player and export">
        <Fader label="Output volume" id="gain" value={`${r.outputGainDb > 0 ? "+" : ""}${r.outputGainDb.toFixed(1)} dB`}>
          <Slider
            id="gain"
            aria-label="Output volume"
            aria-valuetext={`${r.outputGainDb > 0 ? "+" : ""}${r.outputGainDb.toFixed(1)} dB`}
            min={-12}
            max={6}
            step={0.5}
            value={[r.outputGainDb]}
            onValueChange={([v]) => s.setRender({ outputGainDb: v })}
          />
        </Fader>
        <SwitchRow
          id="stereo"
          label="Keep stereo"
          hint="Leaves the left/right picture as it was. Turn it off to fold to mono for one speaker or one earbud."
          checked={r.preserveStereo}
          onChange={(v) => s.setRender({ preserveStereo: v })}
        />
      </Column>

      <Column title="Export processing" note="downloads only">
        <SwitchRow
          id="norm"
          label="Loudness normalisation"
          hint="Brings the file to −14 LUFS (BS.1770), peaks never above −0.3 dBFS."
          checked={r.normalizeLoudness}
          onChange={(v) => s.setRender({ normalizeLoudness: v })}
        />
        <Fader label="Fade in" id="fi" value={`${r.fadeInSec.toFixed(1)} s`}>
          <Slider
            id="fi"
            aria-label="Fade in"
            aria-valuetext={`${r.fadeInSec.toFixed(1)} seconds`}
            min={0}
            max={10}
            step={0.1}
            value={[r.fadeInSec]}
            onValueChange={([v]) => s.setRender({ fadeInSec: v })}
          />
        </Fader>
        <Fader label="Fade out" id="fo" value={`${r.fadeOutSec.toFixed(1)} s`}>
          <Slider
            id="fo"
            aria-label="Fade out"
            aria-valuetext={`${r.fadeOutSec.toFixed(1)} seconds`}
            min={0}
            max={10}
            step={0.1}
            value={[r.fadeOutSec]}
            onValueChange={([v]) => s.setRender({ fadeOutSec: v })}
          />
        </Fader>
      </Column>
    </div>
  );

  if (wide) {
    return (
      <div aria-labelledby="settings-title" role="group">
        <h3 id="settings-title" className="engraved mb-1 text-foreground">
          Removal
        </h3>
        {body}
      </div>
    );
  }
  return (
    <details open={unfolded} onToggle={(e) => setUnfolded(e.currentTarget.open)} className="group/removal">
      <summary className="-my-2 flex min-h-11 cursor-pointer list-none items-center gap-3 [&::-webkit-details-marker]:hidden">
        <span id="settings-title" className="engraved text-foreground">
          Removal settings
        </span>
        <span className="readout ml-auto text-[13px] text-muted-foreground">{summary}</span>
        <span aria-hidden="true" className="readout w-3 text-center text-muted-foreground">
          <span className="group-open/removal:hidden">+</span>
          <span className="hidden group-open/removal:inline">−</span>
        </span>
      </summary>
      <div role="group" aria-labelledby="settings-title" className="pt-2">
        {body}
      </div>
    </details>
  );
}
