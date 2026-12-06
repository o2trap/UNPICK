import { describe, expect, it } from "vitest";
import { INSTRUMENTS } from "@/types/separation";
import { INSTRUMENT_LABELS, exportBaseSuffix, exportFileSuffix, formatDownloadSize, removeButtonLabel, removedPartsSuffix, sortInstruments, trackNames } from "@/lib/instrument-labels";

describe("instrument labels", () => {
  it("sorts and dedupes into canonical order", () => {
    expect(sortInstruments(["other", "drums", "drums", "bass"])).toEqual(["drums", "bass", "other"]);
    expect(sortInstruments(["other", "piano", "guitar", "vocals"])).toEqual(["vocals", "guitar", "piano", "other"]);
  });
  it("labels the process button", () => {
    expect(removeButtonLabel([])).toBe("SELECT INSTRUMENTS");
    expect(removeButtonLabel(["drums"])).toBe("REMOVE DRUMS");
    expect(removeButtonLabel(["bass", "drums"])).toBe("REMOVE DRUMS + BASS");
    expect(removeButtonLabel(["drums", "bass", "vocals"])).toBe("REMOVE 3 INSTRUMENTS");
    expect(removeButtonLabel(["drums", "bass", "vocals", "other"])).toBe("REMOVE ALL INSTRUMENTS");
    // Select all → guitar/piano fold into other.
    expect(removeButtonLabel(["drums", "bass", "vocals", "guitar", "piano", "other"])).toBe("REMOVE ALL INSTRUMENTS");
    expect(removeButtonLabel(["guitar"])).toBe("REMOVE GUITAR");
    expect(removeButtonLabel(["piano", "guitar"])).toBe("REMOVE GUITAR + PIANO");
    expect(removeButtonLabel(["guitar", "other"])).toBe("REMOVE OTHER");
    expect(removeButtonLabel(["drums", "bass", "vocals", "guitar", "piano"])).toBe("REMOVE 5 INSTRUMENTS");
  });
  it("builds export suffixes", () => {
    expect(exportBaseSuffix(["drums"])).toBe("drumless");
    expect(exportBaseSuffix(["bass"])).toBe("no-bass");
    expect(exportBaseSuffix(["vocals"])).toBe("no-vocals");
    expect(exportBaseSuffix(["bass", "drums"])).toBe("no-drums-bass");
    expect(exportBaseSuffix(["other", "vocals", "bass", "drums"])).toBe("no-drums-bass-vocals-other");
    expect(exportBaseSuffix([])).toBe("original");
    expect(removedPartsSuffix(["drums"])).toBe("drums-only");
    expect(removedPartsSuffix(["vocals", "bass"])).toBe("bass-vocals-only");
    expect(exportBaseSuffix(["guitar"])).toBe("no-guitar");
    expect(exportBaseSuffix(["piano"])).toBe("no-piano");
    expect(exportBaseSuffix(["piano", "guitar"])).toBe("no-guitar-piano");
    expect(exportBaseSuffix(["drums", "piano"])).toBe("no-drums-piano");
    expect(exportBaseSuffix(["guitar", "other", "drums"])).toBe("no-drums-other");
    expect(removedPartsSuffix(["piano", "guitar"])).toBe("guitar-piano-only");
    expect(removedPartsSuffix(["piano", "other"])).toBe("other-only");
  });
  it("names monitor tracks", () => {
    expect(trackNames(["drums"])).toEqual({ original: "Original", processed: "Drumless", removed: "Drums only" });
    expect(trackNames(["bass"])).toEqual({ original: "Original", processed: "Without bass", removed: "Bass only" });
    expect(trackNames(["bass", "drums"])).toEqual({ original: "Original", processed: "Without drums + bass", removed: "Drums + bass only" });
    expect(trackNames(["drums", "bass", "vocals"]).removed).toBe("Removed parts");
    expect(trackNames(["drums", "bass", "vocals"]).processed).toBe("Without 3 instruments");
    expect(trackNames(["guitar"])).toEqual({ original: "Original", processed: "Without guitar", removed: "Guitar only" });
    expect(trackNames(["piano"])).toEqual({ original: "Original", processed: "Without piano", removed: "Piano only" });
    expect(trackNames(["piano", "guitar"])).toEqual({ original: "Original", processed: "Without guitar + piano", removed: "Guitar + piano only" });
    expect(trackNames(["other", "piano"])).toEqual({ original: "Original", processed: "Without other", removed: "Other only" });
  });
  it("formats download sizes", () => {
    expect(formatDownloadSize(90_400_000)).toBe("90 MB");
    expect(formatDownloadSize(5_250_000)).toBe("5.3 MB");
    expect(formatDownloadSize(0)).toBe("Download");
  });
  it("builds export filename suffixes", () => {
    expect(exportFileSuffix("result", ["drums"])).toBe("drumless");
    expect(exportFileSuffix("result", ["drums"], true)).toBe("drumless-click");
    expect(exportFileSuffix("result", ["bass", "drums"])).toBe("no-drums-bass");
    expect(exportFileSuffix("removed", ["drums"])).toBe("drums");
    expect(exportFileSuffix("removed", ["bass", "drums"])).toBe("removed-drums-bass");
    expect(exportFileSuffix("original", ["drums"])).toBe("original");
    expect(exportFileSuffix("original", [], true)).toBe("original-click");
    expect(exportFileSuffix("result", ["piano"])).toBe("no-piano");
    expect(exportFileSuffix("removed", ["guitar"])).toBe("guitar");
    expect(exportFileSuffix("removed", ["piano", "guitar"])).toBe("removed-guitar-piano");
    expect(exportFileSuffix("removed", ["guitar", "other"])).toBe("other");
  });
});

describe("guitar and piano labels", () => {
  it("has labels, nouns and an honest quality note", () => {
    expect(INSTRUMENT_LABELS.guitar).toMatchObject({ label: "Guitar", noun: "guitar" });
    expect(INSTRUMENT_LABELS.piano).toMatchObject({ label: "Piano", noun: "piano" });
    expect(INSTRUMENT_LABELS.piano.note).toMatch(/lower quality/i);
    expect(INSTRUMENT_LABELS.other.description).toMatch(/guitar and piano/);
    for (const i of INSTRUMENTS) expect(INSTRUMENT_LABELS[i].label.length).toBeGreaterThan(0);
  });
});
