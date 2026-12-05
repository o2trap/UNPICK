"use client";
import { useStudio } from "@/components/studio/StudioProvider";
import { formatBytes, formatTime } from "@/lib/audio/audio-buffer-utils";
import { CheckCircle2 } from "lucide-react";

export function FileInformation() {
  const { audio } = useStudio();
  if (!audio) return null;
  const i = audio.info;
  const items: [string, string][] = [
    ["Format", i.format.toUpperCase() + (i.bitDepth ? ` · ${i.bitDepth}-bit` : "")],
    ["Size", formatBytes(i.sizeBytes)],
    ["Duration", formatTime(i.durationSec)],
    ["Sample rate", `${(i.sampleRate / 1000).toLocaleString(undefined, { maximumFractionDigits: 2 })} kHz`],
    ["Channels", i.channelCount === 1 ? "Mono" : i.sourceChannelCount > 2 ? `${i.sourceChannelCount} ch → Stereo` : "Stereo"],
  ];
  return (
    <div className="flex flex-col gap-3 px-4 py-3 sm:px-5">
      <dl className="grid grid-cols-2 gap-x-6 gap-y-2 sm:grid-cols-5">
        {items.map(([k, v]) => (
          <div key={k} className="min-w-0">
            <dt className="text-[11px] uppercase tracking-wider text-muted-foreground">{k}</dt>
            <dd className="truncate font-mono text-sm text-foreground tabular">{v}</dd>
          </div>
        ))}
      </dl>
      <p className="flex items-center gap-1.5 text-xs text-success">
        <CheckCircle2 className="size-3.5" aria-hidden="true" /> Imported into browser memory — not uploaded
      </p>
    </div>
  );
}
