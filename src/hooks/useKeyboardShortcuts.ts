"use client";
import { useEffect } from "react";
import { useStudio } from "@/components/studio/StudioProvider";

/** Global player shortcuts; ignored while typing in form fields or using sliders/menus. */
export function useKeyboardShortcuts() {
  const s = useStudio();
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey || e.defaultPrevented) return;
      const t = e.target as HTMLElement | null;
      if (t && (t.closest("input, textarea, select, [contenteditable=true], [role=slider]:not([data-waveform]), [role=listbox], [role=menu], [role=combobox]"))) return;
      const engine = s.player.engine;
      if (!engine || !s.audio) return;
      const onButton = t?.closest("button, [role=button], a");
      switch (e.key) {
        case " ":
          if (onButton) return; // let Space activate the focused button
          if (e.repeat) { e.preventDefault(); return; }
          e.preventDefault();
          engine.toggle();
          break;
        case "ArrowRight":
          e.preventDefault();
          engine.seek(engine.position + (e.shiftKey ? 15 : 5));
          break;
        case "ArrowLeft":
          e.preventDefault();
          engine.seek(engine.position - (e.shiftKey ? 15 : 5));
          break;
        case "s": case "S": engine.stop(); break;
        case "l": case "L": s.setLoop(!s.loop); break;
        case "m": case "M": s.setMuted(!s.muted); break;
        case "1": s.setMode("original"); break;
        case "2": s.setMode("drumless"); break;
        case "3": s.setMode("drums"); break;
        case "b": case "B":
          if (s.stem) s.setMode(s.mode === "original" ? "drumless" : "original");
          break;
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [s]);
}
