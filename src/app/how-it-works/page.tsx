import type { Metadata } from "next";
import Link from "next/link";
import { AudioLines, Brain, Download, Headphones, ListChecks, Metronome, Minus, ShieldCheck, Upload } from "lucide-react";
import { Panel } from "@/components/ui/panel";

export const metadata: Metadata = { title: "How it works" };

const STEPS = [
  { icon: Upload, title: "Upload your favourite song", body: "Drop an MP3, WAV or FLAC file. It is read straight from your disk into this browser tab — there is no upload and no server." },
  { icon: Metronome, title: "Tempo is detected", body: "Right after the file is decoded, DRUMLESS measures its tempo and beat positions from the audio itself (an onset-strength envelope and autocorrelation, in a background worker). You get a metronome that clicks in time with the song; correct the BPM, halve or double it, tap it in, or move the downbeat if needed." },
  { icon: ListChecks, title: "Choose what to remove", body: "Pick any combination of drums, bass, vocals, guitar, piano and other instruments — nothing is preselected. Drums, bass, vocals and other each have their own model (about 90 MB); guitar and piano share one 60 MB model that separates both in a single pass. A model is downloaded the first time you need it (when you press REMOVE …) and then kept on your device. Other already contains guitar and piano, so with Other selected they are marked as included and never removed twice." },
  { icon: AudioLines, title: "DRUMLESS analyses the audio", body: "The song is converted to the model's 44.1 kHz stereo format and cut into overlapping 7.8-second windows. Each window is turned into a spectrogram (a picture of its frequencies over time)." },
  { icon: Brain, title: "AI identifies each instrument", body: "HTDemucs v4 — a hybrid transformer network trained by Meta AI on thousands of multitrack recordings — looks at both the waveform and the spectrogram and predicts what each selected instrument alone sounds like. The fine-tuned models run one after another, so memory use stays at one model." },
  { icon: Minus, title: "The stems are removed from the mix", body: "Window predictions are cross-faded back together, resampled to your file's original sample rate, and subtracted from the untouched original: result = original − (sum of the removed stems). Your original audio is never resampled or re-encoded." },
  { icon: Headphones, title: "Listen, with or without the metronome", body: "Switch instantly between the Original, the result and the removed parts without losing your place, and turn the metronome on or off (C) at any time. Dial the removal amount to keep a little of the original part as a guide." },
  { icon: Download, title: "Download and play along", body: "Export WAV (16/24-bit at the original sample rate) or MP3 (128–320 kbps), with or without the metronome click, encoded on your device." },
];

export default function HowItWorks() {
  return (
    <div className="mx-auto max-w-4xl space-y-10 px-4 py-10 sm:px-6 sm:py-14">
      <header className="space-y-3">
        <p className="text-xs font-semibold uppercase tracking-[0.2em] text-violet-soft">How it works</p>
        <h1 className="text-3xl font-semibold tracking-tight sm:text-4xl">Real AI separation, running on your hardware</h1>
        <p className="max-w-2xl leading-relaxed text-muted-foreground">
          DRUMLESS ships a genuine neural source-separation model to your browser and runs it locally with ONNX Runtime Web. Here is what happens from the moment you drop in a song.
        </p>
      </header>

      <ol className="space-y-3">
        {STEPS.map(({ icon: Icon, title, body }, i) => (
          <li key={title}>
            <Panel className="flex gap-4 p-5">
              <div className="flex size-10 shrink-0 items-center justify-center rounded-lg border border-border bg-panel-raised text-violet-soft">
                <Icon className="size-5" aria-hidden="true" />
              </div>
              <div>
                <h2 className="font-medium text-foreground"><span className="mr-2 font-mono text-sm text-muted-foreground">{i + 1}.</span>{title}</h2>
                <p className="mt-1 text-sm leading-relaxed text-muted-foreground">{body}</p>
              </div>
            </Panel>
          </li>
        ))}
      </ol>

      <section className="space-y-3" aria-labelledby="limits">
        <h2 id="limits" className="text-xl font-semibold">What to expect</h2>
        <div className="space-y-3 text-sm leading-relaxed text-muted-foreground">
          <p>Source separation is very good but not perfect. Depending on the mix you may hear faint bleed of the removed instrument — for drums (often cymbal wash or reverb tails), or slight artefacts on instruments that share the drums&apos; frequency range — percussive guitar strums, slap bass, claps and electronic percussion are the usual suspects. Dense, heavily compressed or lo-fi mixes are the hardest.</p>
          <p>Bass and vocals separate very cleanly on most songs; &ldquo;other&rdquo; (guitars, keys, synths) is the hardest stem. Guitar and piano come from Meta&apos;s 6-source Demucs model, which its authors describe as experimental: guitar is moderate, and piano is noticeably weaker, with bleed from other instruments and audible artefacts. Remove &ldquo;other&rdquo; instead if you need everything that is not drums, bass or vocals gone. Use the <span className="text-foreground">removed parts</span> monitor to hear exactly what was taken out, and the <span className="text-foreground">Removal amount</span> slider if you prefer to keep some of it.</p>
          <p>Tempo detection assumes a steady tempo. Songs with tempo changes, rubato or no clear beat get a lower confidence score; slow songs with busy hi-hats are sometimes detected at double speed — use the ½× button, tap tempo or type the BPM.</p>
        </div>
      </section>

      <section className="space-y-3" aria-labelledby="hardware">
        <h2 id="hardware" className="text-xl font-semibold">Hardware requirements</h2>
        <ul className="list-disc space-y-2 pl-5 text-sm leading-relaxed text-muted-foreground">
          <li><span className="text-foreground">Download:</span> each model is about 90 MB (the shared guitar + piano model is 60 MB) and is downloaded the first time you remove one of its instruments (press REMOVE …), not when you select it, then cached by your browser (you can see and clear them in Settings). On iPhone, use Share → Add to Home Screen to install DRUMLESS as an app: the models are kept with the installed app, so you don&apos;t download them again each visit.</li>
          <li><span className="text-foreground">GPU (fastest):</span> browsers with WebGPU (recent Chrome, Edge, Safari 26+, Firefox 141+ on Windows) run the model on your graphics card.</li>
          <li><span className="text-foreground">CPU fallback:</span> everywhere else it runs on the CPU with multi-threaded WebAssembly. On a modern 4-core laptop that is roughly real-time to 2× real-time — a 4-minute song takes about 4–8 minutes per instrument in Balanced mode.</li>
          <li><span className="text-foreground">Memory:</span> a typical song needs around 1–1.5 GB of RAM. Very long tracks need more; DRUMLESS warns you before processing when a file looks too large for your device.</li>
          <li><span className="text-foreground">Phones and tablets:</span> modern devices can process songs, but slowly, and mobile browsers may stop background work if you switch apps.</li>
        </ul>
      </section>

      <section className="space-y-3" aria-labelledby="privacy">
        <h2 id="privacy" className="flex items-center gap-2 text-xl font-semibold"><ShieldCheck className="size-5 text-success" aria-hidden="true" /> Privacy</h2>
        <p className="text-sm leading-relaxed text-muted-foreground">
          Your music never leaves your device. All drum removal and audio processing happens locally in your browser. DRUMLESS has no upload endpoints, no audio APIs, no analytics and no accounts. Tempo detection also runs locally, on the decoded audio. The only network traffic is loading the website itself and the model weights. Only the model files (never your audio) are stored, in your browser&apos;s cache.
        </p>
      </section>

      <section id="credits" className="space-y-3" aria-labelledby="credits-h">
        <h2 id="credits-h" className="text-xl font-semibold">Credits &amp; licences</h2>
        <ul className="list-disc space-y-2 pl-5 text-sm leading-relaxed text-muted-foreground">
          <li><span className="text-foreground">HTDemucs v4</span> (Hybrid Transformer Demucs) by Simon Rouard, Francisco Massa and Alexandre Défossez, Meta AI — MIT licence. DRUMLESS uses the four fine-tuned checkpoints (drums, bass, vocals, other) from <code className="font-mono text-xs">htdemucs_ft</code> and the guitar and piano sources of <code className="font-mono text-xs">htdemucs_6s</code>, each converted to ONNX.</li>
          <li><span className="text-foreground">ONNX Runtime Web</span> by Microsoft — MIT licence.</li>
          <li><span className="text-foreground">LAME</span> MP3 encoder (LGPL) via <span className="text-foreground">wasm-media-encoders</span> (MIT).</li>
        </ul>
        <p className="text-sm text-muted-foreground"><Link className="text-violet-soft underline underline-offset-4" href="/">Back to the studio</Link></p>
      </section>
    </div>
  );
}
