"use client";
import { useCallback, useEffect, useState } from "react";
import { CheckCircle2, Cpu, HardDrive, Loader2, Trash2, XCircle, Zap } from "lucide-react";
import { Panel, PanelHeader } from "@/components/ui/panel";
import { Button } from "@/components/ui/button";
import { useStudio } from "@/components/studio/StudioProvider";
import { cachedModelBytes, clearModelCache, storageEstimate } from "@/lib/storage/model-cache";
import { InstallPrompt } from "@/components/pwa/InstallPrompt";
import { formatBytes } from "@/lib/audio/audio-buffer-utils";
import { QUALITY_PRESETS, SEPARATION_MODELS } from "@/lib/separation/model-config";
import type { QualityMode } from "@/types/separation";
import { INSTRUMENT_LABELS, formatDownloadSize } from "@/lib/instrument-labels";
import { cn } from "@/lib/utils";

function Choice<T extends string>({ label, value, options, onChange, describe }: { label: string; value: T; options: { id: T; label: string }[]; onChange: (v: T) => void; describe?: string }) {
  return (
    <div className="space-y-2">
      <span id={`l-${label}`} className="text-sm text-foreground">{label}</span>
      <div role="radiogroup" aria-labelledby={`l-${label}`} className="flex flex-wrap gap-1 rounded-lg border border-border bg-background p-0.5 sm:inline-flex">
        {options.map((o) => (
          <button key={o.id} type="button" role="radio" aria-checked={value === o.id} onClick={() => onChange(o.id)}
            className={cn("min-h-10 cursor-pointer rounded-md px-3 text-sm text-muted-foreground transition-colors hover:text-foreground", value === o.id && "bg-accent text-foreground")}>
            {o.label}
          </button>
        ))}
      </div>
      {describe && <p className="text-xs leading-relaxed text-muted-foreground">{describe}</p>}
    </div>
  );
}

function Cap({ ok, label, detail }: { ok: boolean; label: string; detail?: string }) {
  return (
    <li className="flex items-start gap-2.5 py-2">
      {ok ? <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-success" aria-hidden="true" /> : <XCircle className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden="true" />}
      <div>
        <p className="text-sm text-foreground">{label} <span className="sr-only">{ok ? "available" : "not available"}</span></p>
        {detail && <p className="text-xs text-muted-foreground">{detail}</p>}
      </div>
    </li>
  );
}

export function SettingsView() {
  const { prefs, setPrefs, caps, cachedModels, refreshCachedModels } = useStudio();
  const [cache, setCache] = useState<number | null>(null);
  const [quota, setQuota] = useState<{ usage: number; quota: number } | null>(null);
  const [clearing, setClearing] = useState(false);
  const [cleared, setCleared] = useState(false);
  const refresh = useCallback(async () => {
    setCache(await cachedModelBytes());
    await refreshCachedModels();
    setQuota(await storageEstimate());
  }, [refreshCachedModels]);
  // Reads browser storage, which only exists on the client.
  // eslint-disable-next-line react-hooks/set-state-in-effect
  useEffect(() => { void refresh(); }, [refresh]);

  return (
    <div className="mx-auto max-w-4xl space-y-6 px-4 py-10 sm:px-6 sm:py-14">
      <header className="space-y-2">
        <p className="text-xs font-semibold uppercase tracking-[0.2em] text-violet-soft">Settings</p>
        <h1 className="text-3xl font-semibold tracking-tight">Engine &amp; storage</h1>
        <p className="text-sm text-muted-foreground">Preferences are saved in this browser only. No audio or file details are ever stored.</p>
      </header>

      <Panel>
        <PanelHeader title="Processing" icon={<Cpu />} />
        <div className="space-y-6 p-5">
          <Choice label="Compute backend" value={prefs.backend} onChange={(v) => setPrefs({ backend: v })}
            options={[{ id: "auto", label: "Auto (GPU when available)" }, { id: "wasm", label: "CPU only (WebAssembly)" }]}
            describe={caps && !caps.webgpu ? "WebGPU isn't available in this browser, so DRUMLESS will use the CPU. If the GPU path ever fails, it falls back to the CPU automatically." : "Auto runs the model on your GPU via WebGPU and switches to the CPU automatically if the GPU path fails. Choose CPU only if GPU processing is unstable on your machine."} />
          <Choice label="Default quality" value={prefs.quality} onChange={(v) => setPrefs({ quality: v as QualityMode })}
            options={(Object.keys(QUALITY_PRESETS) as QualityMode[]).map((q) => ({ id: q, label: QUALITY_PRESETS[q].label }))}
            describe={QUALITY_PRESETS[prefs.quality].description} />
        </div>
      </Panel>

      <Panel>
        <PanelHeader title="This device" icon={<Zap />} />
        <div className="p-5">
          {!caps ? (
            <p className="flex items-center gap-2 text-sm text-muted-foreground"><Loader2 className="size-4 animate-spin" aria-hidden="true" /> Checking capabilities…</p>
          ) : (
            <ul className="grid gap-x-8 sm:grid-cols-2">
              <Cap ok={caps.webgpu} label="WebGPU (GPU acceleration)" detail={caps.webgpu ? `Adapter: ${caps.webgpuAdapter}` : "Will use the CPU instead"} />
              <Cap ok={caps.wasmSimd} label="WebAssembly SIMD" detail="Required for the CPU engine" />
              <Cap ok={caps.wasmThreads} label="Multi-threaded WebAssembly" detail={caps.wasmThreads ? `${caps.cores} logical cores` : "Single-threaded (slower)"} />
              <Cap ok={caps.webAudio} label="Web Audio API" detail="Decoding and playback" />
              <Cap ok={caps.cacheStorage} label="Cache Storage" detail="Keeps the model between visits" />
              <Cap ok={caps.deviceMemoryGb === null || caps.deviceMemoryGb >= 4} label="Memory" detail={caps.deviceMemoryGb ? `Reported: ${caps.deviceMemoryGb}${caps.deviceMemoryGb >= 8 ? "+" : ""} GB` : "Not reported by this browser"} />
            </ul>
          )}
        </div>
      </Panel>

      <Panel>
        <PanelHeader title="Model cache" icon={<HardDrive />} />
        <div className="flex flex-col gap-4 p-5 sm:flex-row sm:items-end sm:justify-between">
          <div className="min-w-0 flex-1 text-sm">
            <ul aria-label="Separation models" className="divide-y divide-border rounded-lg border border-border">
              {SEPARATION_MODELS.map((m) => {
                // Instruments sharing a model (guitar + piano) share its cache status.
                const saved = cachedModels?.[m.stems[0]];
                return (
                  <li key={m.id} className="flex items-center justify-between gap-3 px-3 py-2">
                    <span className="text-foreground">{m.stems.map((i) => INSTRUMENT_LABELS[i].label).join(" + ")} model</span>
                    <span className="flex items-center gap-3 text-xs">
                      <span className="font-mono text-muted-foreground tabular">{formatDownloadSize(m.totalBytes)}</span>
                      <span className={saved ? "text-success" : "text-muted-foreground"}>
                        {cachedModels === null ? "…" : saved ? "saved on this device" : "not downloaded"}
                      </span>
                    </span>
                  </li>
                );
              })}
            </ul>
            <p className="mt-3 text-foreground">Cached model files: <span className="font-mono tabular">{cache === null ? "…" : formatBytes(cache)}</span></p>
            {quota && <p className="mt-1 text-xs text-muted-foreground">Site storage in use: {formatBytes(quota.usage)} of {formatBytes(quota.quota)} available</p>}
            <p className="mt-1 text-xs text-muted-foreground">Each model (about 90 MB; guitar + piano share one 60 MB model) is downloaded only when you first remove one of its instruments. Clearing frees space; models are downloaded again when next needed.</p>
          </div>
          <Button variant="outline" disabled={clearing || !cache} className="min-h-10"
            onClick={async () => { setClearing(true); await clearModelCache(); await refresh(); setClearing(false); setCleared(true); }}>
            {clearing ? <Loader2 className="animate-spin" /> : <Trash2 />} Clear all models
          </Button>
        </div>
        {cleared && <p role="status" className="border-t border-border px-5 py-3 text-xs text-success">All cached models cleared.</p>}
      </Panel>

      <InstallPrompt variant="card" />
    </div>
  );
}
