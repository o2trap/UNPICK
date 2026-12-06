"use client";
import { useCallback, useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { Led } from "@/components/ui/led";
import { useStudio } from "@/components/studio/StudioProvider";
import { cachedModelBytes, clearCachedModel, clearModelCache, storageEstimate } from "@/lib/storage/model-cache";
import { InstallPrompt } from "@/components/pwa/InstallPrompt";
import { ManualPage, ManualSection } from "@/components/manual/Manual";
import { formatBytes } from "@/lib/audio/audio-buffer-utils";
import { QUALITY_PRESETS, SEPARATION_MODELS } from "@/lib/separation/model-config";
import type { QualityMode } from "@/types/separation";
import { INSTRUMENT_LABELS, formatDownloadSize } from "@/lib/instrument-labels";
import { cn } from "@/lib/utils";

const SECTIONS = [
  { id: "processing", num: "1.0", title: "Processing" },
  { id: "device", num: "2.0", title: "This device" },
  { id: "models", num: "3.0", title: "Downloaded models" },
  { id: "install", num: "4.0", title: "Install as an app" },
];

/** Plain descriptions for the quality modes (the labels come from QUALITY_PRESETS and stay as they are). */
const QUALITY_HELP: Record<QualityMode, string> = {
  fast: "10% overlap between windows. Quickest, with slightly more artefacts where the windows meet.",
  balanced: "25% overlap, the setting the Demucs authors use. A good default.",
  high: "25% overlap, and every window is run twice with a small time shift and averaged. About twice as slow.",
};

/** One preferences row: label and help on the left, the control on the right. */
function Row({ label, labelId, help, children }: { label: string; labelId?: string; help?: ReactNode; children: ReactNode }) {
  return (
    <div className="grid gap-3 border-b border-border py-4 md:grid-cols-[minmax(0,1fr)_auto] md:items-start md:gap-6">
      <div className="min-w-0 space-y-1">
        <p id={labelId} className="text-sm font-medium leading-5 text-foreground">
          {label}
        </p>
        {help && <div className="max-w-[52ch] text-sm leading-5 text-muted-foreground">{help}</div>}
      </div>
      <div className="flex flex-wrap items-center gap-2 md:justify-end">{children}</div>
    </div>
  );
}

/** Joined keys with an LED on the active one (a radio group with arrow-key movement). */
function Segmented<T extends string>({ labelId, value, options, onChange }: { labelId: string; value: T; options: { id: T; label: string }[]; onChange: (v: T) => void }) {
  const refs = useRef<(HTMLButtonElement | null)[]>([]);
  const onKey = (e: KeyboardEvent<HTMLDivElement>) => {
    const step = e.key === "ArrowRight" || e.key === "ArrowDown" ? 1 : e.key === "ArrowLeft" || e.key === "ArrowUp" ? -1 : 0;
    if (!step) return;
    e.preventDefault();
    const i = options.findIndex((o) => o.id === value);
    const next = (i + step + options.length) % options.length;
    onChange(options[next].id);
    refs.current[next]?.focus();
  };
  return (
    <div role="radiogroup" aria-labelledby={labelId} onKeyDown={onKey} className="inline-flex max-w-full flex-wrap rounded-md border border-control-edge">
      {options.map((o, i) => {
        const on = value === o.id;
        return (
          <button
            key={o.id}
            ref={(el) => {
              refs.current[i] = el;
            }}
            type="button"
            role="radio"
            aria-checked={on}
            tabIndex={on ? 0 : -1}
            onClick={() => onChange(o.id)}
            className={cn(
              "inline-flex min-h-11 cursor-pointer items-center gap-2 border-control-edge px-3 text-sm transition-colors duration-(--dur-press) not-first:border-l",
              on ? "bg-secondary text-foreground" : "text-muted-foreground hover:bg-accent hover:text-foreground",
            )}
          >
            <Led on={on} />
            {o.label}
          </button>
        );
      })}
    </div>
  );
}

/** Device capability readout: LED plus a word, so colour is never the only signal. */
function Cap({ ok, label, detail, value }: { ok: boolean; label: string; detail?: string; value?: string }) {
  return (
    <div className="grid grid-cols-[minmax(0,1fr)_auto] items-start gap-x-4 border-b border-border py-3">
      <dt className="min-w-0">
        <span className="text-sm leading-5 text-foreground">{label}</span>
        {detail && <span className="readout block truncate text-[12px] leading-[18px] text-muted-foreground">{detail}</span>}
      </dt>
      <dd className="readout flex items-center gap-2 pt-0.5 text-[13px] leading-5">
        {value !== undefined ? (
          <span className="text-foreground">{value}</span>
        ) : (
          <>
            <Led tone="ok" on={ok} />
            <span className={ok ? "text-foreground" : "text-muted-foreground"}>{ok ? "available" : "not available"}</span>
          </>
        )}
      </dd>
    </div>
  );
}

export function SettingsView() {
  const { prefs, setPrefs, caps, cachedModels, refreshCachedModels } = useStudio();
  const [cache, setCache] = useState<number | null>(null);
  const [quota, setQuota] = useState<{ usage: number; quota: number } | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [confirmAll, setConfirmAll] = useState(false);
  const [status, setStatus] = useState("");
  const refresh = useCallback(async () => {
    setCache(await cachedModelBytes());
    await refreshCachedModels();
    setQuota(await storageEstimate());
  }, [refreshCachedModels]);
  // Reads browser storage, which only exists on the client.
  // eslint-disable-next-line react-hooks/set-state-in-effect
  useEffect(() => { void refresh(); }, [refresh]);

  const anyCached = cachedModels !== null && Object.values(cachedModels).some(Boolean);

  const clearOne = async (m: (typeof SEPARATION_MODELS)[number], name: string) => {
    setBusy(m.id);
    const cleared = await clearCachedModel(m);
    await refresh();
    setBusy(null);
    setStatus(
      cleared
        ? `${name} model cleared. It downloads again the next time you remove ${m.stems.length > 1 ? "either part" : "that part"}.`
        : `Couldn't clear the ${name} model. Try Clear all models instead.`,
    );
  };
  const clearAll = async () => {
    setBusy("all");
    await clearModelCache();
    await refresh();
    setBusy(null);
    setConfirmAll(false);
    setStatus("All downloaded models cleared.");
  };

  return (
    <ManualPage
      kicker="Manual · Settings"
      title="Settings"
      lede={<p>These are saved in this browser only. Your audio and anything about your files are never stored.</p>}
      sections={SECTIONS}
    >
      <ManualSection id="processing" num="1.0" title="Processing">
        <div className="-mt-5">
          <Row
            label="Where the model runs"
            labelId="pref-backend"
            help={
              caps && !caps.webgpu
                ? "No WebGPU here, so unpick will use the CPU. It works, just slower."
                : "Auto uses your graphics card through WebGPU and drops to the CPU by itself if that fails. Pick CPU only if GPU processing crashes or glitches on this machine."
            }
          >
            <Segmented
              labelId="pref-backend"
              value={prefs.backend}
              onChange={(v) => setPrefs({ backend: v })}
              options={[
                { id: "auto", label: "Auto" },
                { id: "wasm", label: "CPU only" },
              ]}
            />
          </Row>
          <Row label="Default quality" labelId="pref-quality" help={QUALITY_HELP[prefs.quality]}>
            <Segmented
              labelId="pref-quality"
              value={prefs.quality}
              onChange={(v) => setPrefs({ quality: v as QualityMode })}
              options={(Object.keys(QUALITY_PRESETS) as QualityMode[]).map((q) => ({ id: q, label: QUALITY_PRESETS[q].label }))}
            />
          </Row>
        </div>
      </ManualSection>

      <ManualSection id="device" num="2.0" title="This device">
        {!caps ? (
          <p role="status" className="readout -mt-5 border-b border-border py-3 text-[13px] text-muted-foreground">
            Checking what this browser supports…
          </p>
        ) : (
          <dl className="-mt-5 grid gap-x-8 md:grid-cols-2">
            <Cap ok={caps.webgpu} label="WebGPU" detail={caps.webgpu ? caps.webgpuAdapter || "GPU adapter found" : "Uses the CPU instead"} />
            <Cap ok={caps.wasmSimd} label="WebAssembly SIMD" detail="Needed for the CPU engine" />
            <Cap ok={caps.wasmThreads} label="Multi-threaded WebAssembly" detail={caps.wasmThreads ? `${caps.cores} logical cores` : "Single thread, slower"} />
            <Cap ok={caps.webAudio} label="Web Audio" detail="Decoding and playback" />
            <Cap ok={caps.cacheStorage} label="Cache Storage" detail="Keeps models between visits" />
            {/* Memory is a quantity, not on/off: show the figure, and the LED only when it is low. */}
            <Cap
              ok={caps.deviceMemoryGb === null || caps.deviceMemoryGb >= 4}
              label="Memory"
              detail={caps.deviceMemoryGb === null ? "Not reported by this browser" : caps.deviceMemoryGb < 4 ? "Long songs may not fit" : "Reported by the browser"}
              value={
                caps.deviceMemoryGb === null
                  ? "unknown"
                  : caps.deviceMemoryGb >= 4
                    ? `${caps.deviceMemoryGb}${caps.deviceMemoryGb >= 8 ? "+" : ""} GB`
                    : undefined
              }
            />
          </dl>
        )}
      </ManualSection>

      <ManualSection id="models" num="3.0" title="Downloaded models">
        <p className="max-w-[60ch] text-sm leading-5 text-muted-foreground">
          Each model is about 90 MB (guitar and piano share one of 60 MB) and downloads only when you first remove one of its parts. Clearing one frees the space;
          it downloads again when you next need it.
        </p>
        <ul aria-label="Separation models" className="border-t border-border">
          {SEPARATION_MODELS.map((m) => {
            // Instruments sharing a model (guitar + piano) share its cache status.
            const saved = cachedModels?.[m.stems[0]];
            const name = m.stems.map((i) => INSTRUMENT_LABELS[i].label).join(" + ");
            return (
              <li key={m.id} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-1 border-b border-border py-2 md:grid-cols-[minmax(0,1fr)_5rem_9rem_6rem]">
                <span className="min-w-0 text-sm text-foreground">{name}</span>
                <span className="readout text-right text-[13px] text-muted-foreground md:order-none">{formatDownloadSize(m.totalBytes)}</span>
                <span className="readout flex items-center gap-2 text-[13px]">
                  {cachedModels === null ? (
                    <span className="text-muted-foreground">checking…</span>
                  ) : (
                    <>
                      <Led tone="ok" on={!!saved} />
                      <span className={saved ? "text-ok" : "text-muted-foreground"}>{saved ? "cached" : "not downloaded"}</span>
                    </>
                  )}
                </span>
                <div className="flex justify-end">
                  <Button variant="ghost" disabled={!saved || busy !== null} onClick={() => void clearOne(m, name)} aria-label={`Clear ${name} model`} className="disabled:text-faint">
                    {busy === m.id ? "Clearing…" : "Clear"}
                  </Button>
                </div>
              </li>
            );
          })}
        </ul>
        {cachedModels !== null && !anyCached && <p className="text-sm text-muted-foreground">No models downloaded yet.</p>}

        <div className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
          <dl className="readout grid grid-cols-[auto_auto] justify-start gap-x-4 gap-y-1 text-[13px]">
            <dt className="text-muted-foreground">Models on disk</dt>
            <dd className="text-foreground">{cache === null || cachedModels === null ? "…" : anyCached ? formatBytes(cache) : "none"}</dd>
            {quota && (
              <>
                <dt className="text-muted-foreground">Site storage</dt>
                <dd className="text-foreground">
                  {formatBytes(quota.usage)} of {formatBytes(quota.quota)}
                </dd>
              </>
            )}
          </dl>
          {confirmAll ? (
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-sm text-foreground">Clear every model?</span>
              <Button variant="destructive" disabled={busy !== null} onClick={() => void clearAll()}>
                {busy === "all" ? "Clearing…" : "Clear all"}
              </Button>
              <Button variant="ghost" onClick={() => setConfirmAll(false)}>
                Keep them
              </Button>
            </div>
          ) : (
            anyCached && (
              <Button variant="key" disabled={busy !== null} onClick={() => setConfirmAll(true)}>
                Clear all models
              </Button>
            )
          )}
        </div>
        <p role="status" className={cn("text-sm text-ok", !status && "sr-only")}>
          {status}
        </p>
      </ManualSection>

      <ManualSection id="install" num="4.0" title="Install as an app">
        <InstallPrompt variant="card" />
      </ManualSection>
    </ManualPage>
  );
}
