import type { Metadata } from "next";
import Link from "next/link";
import { ManualPage, ManualSection, Note, Prose, SpecTable } from "@/components/manual/Manual";

export const metadata: Metadata = { title: "How it works" };

const SECTIONS = [
  { id: "steps", num: "1.0", title: "From file to practice track" },
  { id: "limits", num: "2.0", title: "What to expect" },
  { id: "hardware", num: "3.0", title: "What your computer needs" },
  { id: "privacy", num: "4.0", title: "Privacy" },
  { id: "credits", num: "5.0", title: "Credits and licences" },
];

const STEPS: { lead: string; body: React.ReactNode }[] = [
  {
    lead: "You load a song.",
    body: "Drop in an MP3, WAV or FLAC. The browser reads it straight off your disk into this tab. Nothing is uploaded, and there is no server to upload it to.",
  },
  {
    lead: "The tempo gets measured.",
    body: "As soon as the file is decoded, unpick works out the tempo and where each beat falls, from the audio itself (an onset-strength envelope and autocorrelation, in a background worker). That gives you a click that follows the song. If it's off, type the BPM, halve or double it, tap it in, or move the downbeat.",
  },
  {
    lead: "You pick what to take out.",
    body: "Any mix of drums, bass, vocals, guitar, piano and other. Nothing is picked for you. Drums, bass, vocals and other each have their own model of about 90 MB. Guitar and piano share one 60 MB model that does both in a single pass. A model downloads the first time you press REMOVE, not when you tick the part, and then stays on your device. Other already contains guitar and piano, so with Other ticked they show as included and are never removed twice.",
  },
  {
    lead: "The audio is prepared.",
    body: "The song is converted to 44.1 kHz stereo, which is what the model expects, and cut into overlapping 7.8-second windows. Each window also becomes a spectrogram: a picture of its frequencies over time.",
  },
  {
    lead: "The model listens for each part.",
    body: "The separation model is HTDemucs v4, from Meta's Demucs project. It looks at both the waveform and the spectrogram and predicts what each part you picked sounds like on its own. The models run one after another, so only one is in memory at a time.",
  },
  {
    lead: "The parts are subtracted.",
    body: (
      <>
        The windows are cross-faded back together, resampled to your file&apos;s own sample rate and subtracted from the untouched original:{" "}
        <span className="readout text-[15px] not-italic">result = original − removed parts</span>. Your original audio is never resampled or re-encoded.
      </>
    ),
  },
  {
    lead: "You listen.",
    body: "Switch between the original, the result and the removed parts without losing your place. Press C to turn the click on or off. If you want a little of the part left in as a guide, turn the removal amount down.",
  },
  {
    lead: "You take it with you.",
    body: "Export WAV (16 or 24-bit at the original sample rate) or MP3 (128 to 320 kbps), with or without the click. The encoding happens on your device as well.",
  },
];

const HARDWARE = [
  {
    item: "Download",
    figure: "~90 MB / model",
    notes: "Guitar + piano share one 60 MB model. Each downloads the first time you remove one of its parts, then stays cached. You can see and clear them in Settings.",
  },
  {
    item: "GPU (fastest)",
    figure: "WebGPU",
    notes: "Recent Chrome and Edge, Safari 26+, Firefox 141+ on Windows. The model runs on your graphics card.",
  },
  {
    item: "CPU",
    figure: "1× to 2× real time",
    notes: "Everywhere else it runs on multi-threaded WebAssembly. On a 4-core laptop a 4-minute song takes about 4 to 8 minutes per part in Balanced mode.",
  },
  {
    item: "Memory",
    figure: "1 to 1.5 GB",
    notes: "For a typical song. Longer tracks need more, and unpick warns you before it starts if a file looks too big for this device.",
  },
  {
    item: "Phones, tablets",
    figure: "Slow",
    notes: "Recent ones can do it. Mobile browsers may pause the work if you switch apps, so keep the tab in front.",
  },
];

const CREDITS = [
  {
    part: "HTDemucs v4 (htdemucs_ft)",
    by: "Simon Rouard, Francisco Massa, Alexandre Défossez (Meta)",
    licence: "MIT",
    use: "Drums, bass, vocals, other. Four fine-tuned checkpoints, converted to ONNX.",
  },
  {
    part: "HTDemucs v4 (htdemucs_6s)",
    by: "Same authors",
    licence: "MIT",
    use: "Guitar and piano sources, converted to ONNX.",
  },
  { part: "ONNX Runtime Web", by: "Microsoft", licence: "MIT", use: "Runs the models in the browser." },
  { part: "LAME", by: "The LAME project", licence: "LGPL", use: "MP3 encoding." },
  { part: "wasm-media-encoders", by: "arseneyr (GitHub)", licence: "MIT", use: "Packages LAME for the browser." },
];

export default function HowItWorks() {
  return (
    <ManualPage
      kicker="Manual · How it works"
      title="How unpick takes a song apart"
      lede={
        <p>
          Everything below runs in this browser tab, on your computer. Here is what happens between dropping a file in and playing along to it, and where it falls
          short.
        </p>
      }
      sections={SECTIONS}
    >
      <ManualSection id="steps" num="1.0" title="From file to practice track">
        <ol>
          {STEPS.map((s, i) => (
            <li key={s.lead} className="grid grid-cols-[2.5rem_minmax(0,1fr)] gap-x-3 border-b border-border py-4 md:grid-cols-[3rem_minmax(0,1fr)] md:gap-x-4">
              <span className="readout pt-1 text-[13px] text-faint" aria-hidden="true">
                {String(i + 1).padStart(2, "0")}
              </span>
              <p className="prose-manual text-foreground">
                <strong className="font-sans font-semibold">{s.lead}</strong> {s.body}
              </p>
            </li>
          ))}
        </ol>
      </ManualSection>

      <ManualSection id="limits" num="2.0" title="What to expect">
        <Prose>
          <p>
            Separation is good, not perfect. Depending on the mix you may still hear a trace of what you removed. With drums it&apos;s usually cymbal wash or reverb
            tails. Parts that share the drums&apos; range can pick up artefacts too: percussive guitar strums, slap bass, claps and electronic percussion are the usual
            suspects. Dense, heavily compressed or lo-fi mixes are the hardest.
          </p>
          <p>
            Bass and vocals come out cleanly on most songs. Other (guitars, keys, synths) is the hardest of the four main parts. Guitar and piano come from the
            6-source Demucs model, which its authors call experimental: guitar is fair, piano is noticeably weaker, with bleed and audible artefacts. If you need
            everything that isn&apos;t drums, bass or vocals gone, remove Other instead.
          </p>
          <p>
            To hear exactly what was taken out, switch the monitor to the removed parts. If you&apos;d rather keep some of it, turn the removal amount down.
          </p>
        </Prose>
        <Note>
          Tempo detection assumes a steady tempo. Songs that speed up, drift or have no clear beat get a lower confidence score, and slow songs with busy hi-hats
          are sometimes read at double speed. Use ½×, tap tempo or type the BPM.
        </Note>
      </ManualSection>

      <ManualSection id="hardware" num="3.0" title="What your computer needs">
        <SpecTable
          caption="Hardware requirements"
          columns={[
            { key: "item", label: "Item", className: "w-36" },
            { key: "figure", label: "Figure", mono: true, className: "w-44 text-foreground" },
            { key: "notes", label: "Notes" },
          ]}
          rows={HARDWARE}
        />
        <Note>
          On iPhone, use Share, then Add to Home Screen to install unpick as an app. The models are kept with the installed app, so you don&apos;t download them again
          on every visit.
        </Note>
      </ManualSection>

      <ManualSection id="privacy" num="4.0" title="Privacy">
        <Prose>
          <p>
            Your music never leaves your device. All drum removal and audio processing happens locally in your browser. Tempo detection runs locally too, on the
            decoded audio.
          </p>
          <p>
            There are no upload endpoints, no audio APIs, no analytics and no accounts. The only network traffic is the website itself and the model files. Only
            the model files (never your audio) are stored, in your browser&apos;s cache.
          </p>
        </Prose>
      </ManualSection>

      <ManualSection id="credits" num="5.0" title="Credits and licences">
        <SpecTable
          caption="Credits and licences"
          columns={[
            { key: "part", label: "Component", className: "w-48" },
            { key: "by", label: "By" },
            { key: "licence", label: "Licence", mono: true, className: "w-20" },
            { key: "use", label: "Used for" },
          ]}
          rows={CREDITS}
        />
        <p className="text-[14px] text-muted-foreground">
          <Link className="inline-flex min-h-11 items-center text-foreground underline decoration-control-edge underline-offset-4 hover:decoration-foreground" href="/">
            Back to the studio
          </Link>
        </p>
      </ManualSection>
    </ManualPage>
  );
}
