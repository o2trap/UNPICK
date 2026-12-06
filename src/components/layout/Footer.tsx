import Link from "next/link";
import { Wordmark } from "./Logo";

export function Footer() {
  return (
    <footer className="mt-16 border-t border-border">
      <div className="page-container flex flex-col gap-3 py-6 text-[13px] leading-[18px] text-muted-foreground md:flex-row md:items-center md:gap-6">
        <Wordmark className="text-[16px]" />
        <p>Your music never leaves your device.</p>
        <p className="md:ml-auto">
          Separation by HTDemucs, MIT licence.{" "}
          <Link
            href="/how-it-works#credits"
            className="inline-flex min-h-11 items-center underline decoration-control-edge underline-offset-4 hover:text-foreground hover:decoration-foreground"
          >
            Credits and licences
          </Link>
        </p>
      </div>
    </footer>
  );
}
