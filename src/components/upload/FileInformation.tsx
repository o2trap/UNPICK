"use client";
import { useStudio } from "@/components/studio/StudioProvider";
import { formatBytes, formatTime } from "@/lib/audio/audio-buffer-utils";
import { Led } from "@/components/ui/led";

/** The song's technical facts as one row of mono key/values. Must stay the first <dl> on the page (e2e). */
export function FileInformation() {
  const { audio } = useStudio();
  if (!audio) return null;
  const i = audio.info;
  const items: [string, string][] = [
    ["Format", i.format.toUpperCase() + (i.bitDepth ? ` · ${i.bitDepth}-bit` : "")],
    ["Sample rate", `${(i.sampleRate / 1000).toLocaleString(undefined, { maximumFractionDigits: 2 })} kHz`],
    ["Channels", i.channelCount === 1 ? "Mono" : i.sourceChannelCount > 2 ? `${i.sourceChannelCount} ch → Stereo` : "Stereo"],
    ["Duration", formatTime(i.durationSec)],
    ["Size", formatBytes(i.sizeBytes)],
  ];
  return (
    <div className="flex flex-col gap-3 lg:flex-row lg:items-end lg:justify-between">
      <dl className="grid grid-cols-2 gap-x-6 gap-y-3 sm:flex sm:flex-wrap sm:gap-x-8">
        {items.map(([k, v]) => (
          <div key={k} className="min-w-0">
            <dt className="engraved text-faint">{k}</dt>
            <dd className="readout truncate text-[13px] leading-5 text-foreground">{v}</dd>
          </div>
        ))}
      </dl>
      <p className="flex items-center gap-2 text-[13px] text-muted-foreground">
        <Led tone="ok" /> Imported, not uploaded
      </p>
    </div>
  );
}
