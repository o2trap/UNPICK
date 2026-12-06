import Link from "next/link";
import { LogoMark } from "./Logo";

export function Footer() {
  return (
    <footer className="mt-16 border-t border-border">
      <div className="mx-auto flex max-w-6xl flex-col gap-4 px-4 py-8 text-sm text-muted-foreground sm:flex-row sm:items-center sm:justify-between sm:px-6">
        <div className="flex items-center gap-2">
          <LogoMark className="size-5" />
          <span>Your music never leaves your device.</span>
        </div>
        <p className="max-w-xl text-xs leading-relaxed">
          Separation models: HTDemucs v4 fine-tuned drums, bass, vocals and other, plus the 6-source guitar + piano model (Meta AI, MIT licence), running in your browser with ONNX Runtime Web.{" "}
          <Link href="/how-it-works#credits" className="underline underline-offset-4 hover:text-foreground">Credits &amp; licences</Link>
        </p>
      </div>
    </footer>
  );
}
