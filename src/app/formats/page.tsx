import type { Metadata } from "next";
import { ManualPage, ManualSection, Note, Prose, SpecTable } from "@/components/manual/Manual";

export const metadata: Metadata = { title: "Formats" };

const SECTIONS = [
  { id: "import", num: "1.0", title: "Files it opens" },
  { id: "export", num: "2.0", title: "Files it saves" },
  { id: "tracks", num: "3.0", title: "Which track you get" },
  { id: "limits", num: "4.0", title: "What it won't open" },
];

const IMPORT = [
  { format: "MP3", ext: ".mp3", notes: "MPEG-1/2 Layer III, any bitrate, CBR or VBR. Decoded by your browser." },
  { format: "WAV", ext: ".wav", notes: "PCM 8, 16, 24 or 32-bit and 32-bit float, mono or stereo, any common sample rate." },
  { format: "FLAC", ext: ".flac", notes: "Lossless, up to 24-bit. Every current major browser can decode it." },
];

const EXPORT = [
  { format: "WAV 16-bit", rate: "original", depth: "16-bit, TPDF dither", notes: "Plays everywhere." },
  { format: "WAV 24-bit", rate: "original", depth: "24-bit, no dither", notes: "Use this if it's going into a DAW for more editing." },
  { format: "MP3", rate: "≤ 48 kHz", depth: "128 / 192 / 256 / 320 kbps CBR", notes: "Encoded with LAME. Files above 48 kHz are resampled to 48 kHz, the MP3 maximum." },
];

const TRACKS = [
  {
    track: "Result",
    file: "song-drumless.wav\nsong-no-vocals.wav\nsong-no-drums-bass.wav",
    notes: "The song with the parts you removed taken out.",
  },
  {
    track: "Removed parts",
    file: "song-drums.wav\nsong-removed-drums-bass.wav",
    notes: "Only what was taken out: one part, or several summed together.",
  },
  {
    track: "Original",
    file: "song-original-click.wav",
    notes: "The untouched song, re-encoded. Handy with the click turned on, to get a click track over the full mix.",
  },
  {
    track: "Any track + click",
    file: "…-click.wav",
    notes: "The metronome at the detected (or your edited) BPM, mixed in before the loudness and peak-ceiling steps.",
  },
];

const multiline = (s: string) => <span className="whitespace-pre-line">{s}</span>;

export default function Formats() {
  return (
    <ManualPage
      kicker="Manual · Formats"
      title="What it opens, what it saves"
      lede={<p>Three formats in, two out. Decoding and encoding both happen in this tab, so nothing is sent anywhere to be converted.</p>}
      sections={SECTIONS}
    >
      <ManualSection id="import" num="1.0" title="Files it opens">
        <SpecTable
          caption="Import formats"
          columns={[
            { key: "format", label: "Format", className: "w-32" },
            { key: "ext", label: "Extension", mono: true, className: "w-28" },
            { key: "notes", label: "Details" },
          ]}
          rows={IMPORT}
        />
        <Note>Files are identified by what&apos;s inside them, not by the extension. A mislabelled song still opens, and a renamed non-audio file is refused with a message saying why.</Note>
      </ManualSection>

      <ManualSection id="export" num="2.0" title="Files it saves">
        <SpecTable
          caption="Export formats"
          columns={[
            { key: "format", label: "Format", className: "w-32" },
            { key: "rate", label: "Sample rate", mono: true, className: "w-28" },
            { key: "depth", label: "Depth / bitrate", mono: true, className: "w-52" },
            { key: "notes", label: "Notes" },
          ]}
          rows={EXPORT}
        />
      </ManualSection>

      <ManualSection id="tracks" num="3.0" title="Which track you get">
        <Prose>
          <p>The Export module asks which track you want. Each one gets a file name that says what&apos;s in it, built from your song&apos;s name.</p>
        </Prose>
        <SpecTable
          caption="Export tracks"
          columns={[
            { key: "track", label: "Track", className: "w-40" },
            { key: "file", label: "Example file name", mono: true, className: "w-64 text-foreground" },
            { key: "notes", label: "What's in it" },
          ]}
          rows={TRACKS.map((t) => ({ ...t, file: multiline(t.file) }))}
        />
      </ManualSection>

      <ManualSection id="limits" num="4.0" title="What it won't open">
        <Prose>
          <p>
            <strong className="font-sans">DRM-protected files</strong>, such as downloads from Apple Music or Spotify. <strong className="font-sans">AAC / M4A, OGG</strong>{" "}
            and <strong className="font-sans">video files</strong> aren&apos;t supported either. Convert them to WAV or FLAC first.
          </p>
          <p>Surround WAV files open, but only the front left and right channels are processed.</p>
          <p>
            Songs up to about 12 minutes work on most computers. Anything over 30 minutes is refused, because it needs more memory than a browser tab can safely use.
            Trim it first.
          </p>
        </Prose>
      </ManualSection>
    </ManualPage>
  );
}
