import type { Metadata } from "next";
import { Panel } from "@/components/ui/panel";

export const metadata: Metadata = { title: "Supported formats" };

const IMPORT = [
  ["MP3", ".mp3", "MPEG-1/2 Layer III, any bitrate, CBR or VBR. Decoded by your browser."],
  ["WAV", ".wav", "PCM 8/16/24/32-bit and 32-bit float, mono or stereo, any common sample rate."],
  ["FLAC", ".flac", "Lossless FLAC up to 24-bit. Supported by all current major browsers."],
];
const EXPORT = [
  ["WAV 16-bit", "Original sample rate, TPDF-dithered. Universally compatible."],
  ["WAV 24-bit", "Original sample rate, no dither. Best for DAWs and further editing."],
  ["MP3", "128, 192, 256 or 320 kbps CBR (LAME). Files above 48 kHz are resampled to 48 kHz, the MP3 maximum."],
];
const TRACKS = [
  ["Result", "The song with the instruments you removed taken out, e.g. song-drumless.wav, song-no-vocals.wav or song-no-drums-bass.wav."],
  ["Removed parts", "Only what was removed: one instrument (song-drums.wav) or the sum of several (song-removed-drums-bass.wav)."],
  ["Original", "The untouched song, re-encoded — useful with the metronome to get a click track over the full mix (song-original-click.wav)."],
  ["+ metronome", "Any track can include the metronome at the detected (or your edited) BPM. The click is mixed in before the loudness and peak-ceiling steps, and “-click” is added to the file name."],
];

export default function Formats() {
  return (
    <div className="mx-auto max-w-4xl space-y-8 px-4 py-10 sm:px-6 sm:py-14">
      <header className="space-y-3">
        <p className="text-xs font-semibold uppercase tracking-[0.2em] text-violet-soft">Supported formats</p>
        <h1 className="text-3xl font-semibold tracking-tight sm:text-4xl">What goes in, what comes out</h1>
      </header>
      <Panel className="overflow-x-auto">
        <table className="w-full text-left text-sm">
          <caption className="border-b border-border px-5 py-3 text-left text-[11px] font-semibold uppercase tracking-[0.16em] text-muted-foreground">Import</caption>
          <thead className="text-xs text-muted-foreground">
            <tr><th scope="col" className="px-5 py-2 font-medium">Format</th><th scope="col" className="px-5 py-2 font-medium">Extension</th><th scope="col" className="px-5 py-2 font-medium">Notes</th></tr>
          </thead>
          <tbody>
            {IMPORT.map(([f, e, n]) => (
              <tr key={f} className="border-t border-border"><th scope="row" className="px-5 py-3 font-medium text-foreground">{f}</th><td className="px-5 py-3 font-mono text-muted-foreground">{e}</td><td className="px-5 py-3 text-muted-foreground">{n}</td></tr>
            ))}
          </tbody>
        </table>
      </Panel>
      <Panel className="overflow-x-auto">
        <table className="w-full text-left text-sm">
          <caption className="border-b border-border px-5 py-3 text-left text-[11px] font-semibold uppercase tracking-[0.16em] text-muted-foreground">Export</caption>
          <tbody>
            {EXPORT.map(([f, n]) => (
              <tr key={f} className="border-t border-border first:border-t-0"><th scope="row" className="w-40 px-5 py-3 font-medium text-foreground">{f}</th><td className="px-5 py-3 text-muted-foreground">{n}</td></tr>
            ))}
          </tbody>
        </table>
      </Panel>
      <Panel className="overflow-x-auto">
        <table className="w-full text-left text-sm">
          <caption className="border-b border-border px-5 py-3 text-left text-[11px] font-semibold uppercase tracking-[0.16em] text-muted-foreground">Export tracks</caption>
          <tbody>
            {TRACKS.map(([f, n]) => (
              <tr key={f} className="border-t border-border first:border-t-0"><th scope="row" className="w-40 px-5 py-3 font-medium text-foreground">{f}</th><td className="px-5 py-3 text-muted-foreground">{n}</td></tr>
            ))}
          </tbody>
        </table>
      </Panel>
      <div className="space-y-2 text-sm leading-relaxed text-muted-foreground">
        <p>Files are identified by their content, not just their extension, so a mislabelled file still imports correctly — and a renamed non-audio file is rejected with a clear message.</p>
        <p>Not supported: DRM-protected files (e.g. purchased Apple Music/Spotify downloads), AAC/M4A, OGG and video files. Multichannel (surround) WAV files are accepted; only the front left/right pair is processed.</p>
        <p>Long files: songs up to about 12 minutes work on most computers. DRUMLESS refuses files over 30 minutes, which need more memory than a browser tab can safely use.</p>
      </div>
    </div>
  );
}
