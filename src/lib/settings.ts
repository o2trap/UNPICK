/** User preferences persisted in localStorage (never any audio or file information). */
import type { QualityMode } from "@/types/separation";
import type { ExportFormat, Mp3Bitrate } from "@/types/audio";

export interface Preferences {
  quality: QualityMode;
  backend: "auto" | "webgpu" | "wasm";
  exportFormat: ExportFormat;
  mp3Bitrate: Mp3Bitrate;
}

export const DEFAULT_PREFERENCES: Preferences = {
  quality: "balanced",
  backend: "auto",
  exportFormat: "wav16",
  mp3Bitrate: 320,
};

const KEY = "drumless:prefs:v1";

export function loadPreferences(): Preferences {
  if (typeof localStorage === "undefined") return DEFAULT_PREFERENCES;
  try {
    const raw = localStorage.getItem(KEY);
    return raw ? { ...DEFAULT_PREFERENCES, ...(JSON.parse(raw) as Partial<Preferences>) } : DEFAULT_PREFERENCES;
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
