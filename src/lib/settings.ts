/** User preferences persisted in localStorage (never any audio or file information). */
import type { QualityMode } from "@/types/separation";
import type { ExportFormat, Mp3Bitrate } from "@/types/audio";

export interface Preferences {
  quality: QualityMode;
  /** "auto": WebGPU when available (falling back to CPU on failure); "wasm": CPU only. */
  backend: "auto" | "wasm";
  exportFormat: ExportFormat;
  mp3Bitrate: Mp3Bitrate;
}

export const DEFAULT_PREFERENCES: Preferences = {
  quality: "balanced",
  backend: "auto",
  exportFormat: "wav16",
  mp3Bitrate: 320,
};

// Legacy key from the app's old name (DRUMLESS), kept so existing users keep their prefs.
const KEY = "drumless:prefs:v1";

export function loadPreferences(): Preferences {
  if (typeof localStorage === "undefined") return DEFAULT_PREFERENCES;
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return DEFAULT_PREFERENCES;
    const p = { ...DEFAULT_PREFERENCES, ...(JSON.parse(raw) as Partial<Preferences>) };
    if (p.backend !== "wasm") p.backend = "auto";
    if (!["fast", "balanced", "high"].includes(p.quality)) p.quality = DEFAULT_PREFERENCES.quality;
    if (!["wav16", "wav24", "mp3"].includes(p.exportFormat)) p.exportFormat = DEFAULT_PREFERENCES.exportFormat;
    if (![128, 192, 256, 320].includes(p.mp3Bitrate)) p.mp3Bitrate = DEFAULT_PREFERENCES.mp3Bitrate;
    return p;
  } catch {
    return DEFAULT_PREFERENCES;
  }
}

export function savePreferences(p: Preferences): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(p));
  } catch {
    /* storage disabled */
  }
}
