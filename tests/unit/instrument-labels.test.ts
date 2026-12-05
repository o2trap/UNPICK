import { describe, expect, it } from "vitest";
import { exportBaseSuffix, exportFileSuffix, formatDownloadSize, removeButtonLabel, removedPartsSuffix, sortInstruments, trackNames } from "@/lib/instrument-labels";

describe("instrument labels", () => {
  it("sorts and dedupes into canonical order", () => {
    expect(sortInstruments(["other", "drums", "drums", "bass"])).toEqual(["drums", "bass", "other"]);
  });
  it("labels the process button", () => {
    expect(removeButtonLabel([])).toBe("SELECT INSTRUMENTS");
    expect(removeButtonLabel(["drums"])).toBe("REMOVE DRUMS");
    expect(removeButtonLabel(["bass", "drums"])).toBe("REMOVE DRUMS + BASS");
    expect(removeButtonLabel(["drums", "bass", "vocals"])).toBe("REMOVE 3 INSTRUMENTS");
    expect(removeButtonLabel(["drums", "bass", "vocals", "other"])).toBe("REMOVE ALL 4 INSTRUMENTS");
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
  });
  it("names monitor tracks", () => {
    expect(trackNames(["drums"])).toEqual({ original: "Original", processed: "Drumless", removed: "Drums only" });
    expect(trackNames(["bass"])).toEqual({ original: "Original", processed: "Without bass", removed: "Bass only" });
    expect(trackNames(["bass", "drums"])).toEqual({ original: "Original", processed: "Without drums + bass", removed: "Drums + bass only" });
    expect(trackNames(["drums", "bass", "vocals"]).removed).toBe("Removed parts");
    expect(trackNames(["drums", "bass", "vocals"]).processed).toBe("Without 3 instruments");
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
  });
});
