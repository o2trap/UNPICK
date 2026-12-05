"use client";
import { useCallback, useEffect, useState, useSyncExternalStore } from "react";
import { Check, Download, HardDrive, Share, SquarePlus, X } from "lucide-react";
import { Dialog, DialogContent, DialogDescription, DialogTitle, DialogClose } from "@/components/ui/dialog";
import { Panel, PanelHeader } from "@/components/ui/panel";
import { cn } from "@/lib/utils";
import {
  currentInstallMethod,
  isInstallDismissed,
  isStoragePersisted,
  promptInstall,
  requestPersistentStorage,
  setInstallDismissed,
  subscribeInstallState,
  type InstallMethod,
} from "@/lib/pwa";

type Variant = "banner" | "button" | "card";

interface InstallState {
  method: InstallMethod;
  dismissed: boolean;
}

const SERVER_SNAPSHOT = "none|1";

function useInstallState(): InstallState {
  const snap = useSyncExternalStore(
    subscribeInstallState,
    () => `${currentInstallMethod()}|${isInstallDismissed() ? 1 : 0}`,
    () => SERVER_SNAPSHOT,
  );
  const [method, dismissed] = snap.split("|");
  return { method: method as InstallMethod, dismissed: dismissed === "1" };
}

const primaryBtn =
  "inline-flex min-h-11 items-center justify-center gap-2 rounded-lg bg-violet px-4 text-sm font-semibold text-white transition-colors hover:bg-violet/85 focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50 disabled:opacity-50";
const iconBtn =
  "inline-flex size-11 shrink-0 items-center justify-center rounded-md text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50";

/** Step-by-step Add to Home Screen instructions for iOS / iPadOS. */
function IosSteps({ className }: { className?: string }) {
  return (
    <ol className={cn("space-y-2.5 text-sm", className)}>
      <li className="flex items-start gap-3">
        <StepNumber n={1} />
        <span>
          Tap <strong className="font-semibold text-foreground">Share</strong>{" "}
          <Share className="inline size-4 -translate-y-px text-blue" aria-label="(share icon)" /> in the browser toolbar. If you
          don&apos;t see it, tap <strong className="font-semibold text-foreground">•••</strong> first.
        </span>
      </li>
      <li className="flex items-start gap-3">
        <StepNumber n={2} />
        <span>
          Choose <strong className="font-semibold text-foreground">Add to Home Screen</strong>{" "}
          <SquarePlus className="inline size-4 -translate-y-px text-blue" aria-label="(add icon)" />. You may need to scroll the
          list or tap <strong className="font-semibold text-foreground">View More</strong>.
        </span>
      </li>
      <li className="flex items-start gap-3">
        <StepNumber n={3} />
        <span>
          Tap <strong className="font-semibold text-foreground">Add</strong>. DRUMLESS then opens from your Home Screen like an app.
        </span>
      </li>
    </ol>
  );
}

function StepNumber({ n }: { n: number }) {
  return (
    <span
      aria-hidden="true"
      className="mt-px inline-flex size-5 shrink-0 items-center justify-center rounded-full bg-violet/15 font-mono text-[11px] font-semibold text-violet-soft"
    >
      {n}
    </span>
  );
}

function InAppHint() {
  return (
    <p className="text-sm text-muted-foreground">
      This in-app browser can&apos;t add pages to the Home Screen. Open this page in{" "}
      <strong className="font-semibold text-foreground">Safari</strong> (use the menu&apos;s &ldquo;Open in browser&rdquo; option), then
      choose Share → Add to Home Screen.
    </p>
  );
}

function Benefit({ ios }: { ios: boolean }) {
  return (
    <p className="text-sm text-muted-foreground">
      The installed app opens full screen, works offline after your first visit (each AI model is downloaded once, online, the
      first time you remove that instrument), and keeps downloaded models on this device so you don&apos;t have to download them
      again.
      {ios && " On iPhone and iPad the Home Screen app has its own storage, so models download once more the first time you use it there."}
    </p>
  );
}

/** Runs the Chromium prompt and, if accepted, asks for persistent storage (we have a user gesture). */
function useInstallAction() {
  const [busy, setBusy] = useState(false);
  const install = useCallback(async () => {
    setBusy(true);
    try {
      const outcome = await promptInstall();
      if (outcome === "accepted") await requestPersistentStorage({ allowPrompt: true });
      return outcome;
    } finally {
      setBusy(false);
    }
  }, []);
  return { busy, install };
}

function IosDialog({ open, onOpenChange, inApp }: { open: boolean; onOpenChange: (o: boolean) => void; inApp: boolean }) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent showCloseButton={false} className="gap-3 border border-border bg-panel p-5 sm:max-w-md">
        <div className="flex items-start gap-2">
          <DialogTitle className="pt-2.5 text-base font-semibold">Add DRUMLESS to your Home Screen</DialogTitle>
          <DialogClose className={cn(iconBtn, "-mr-2 -mt-1 ml-auto")} aria-label="Close">
            <X className="size-5" aria-hidden="true" />
          </DialogClose>
        </div>
        <DialogDescription asChild>
          <div>
            <Benefit ios />
          </div>
        </DialogDescription>
        {inApp ? <InAppHint /> : <IosSteps className="text-muted-foreground" />}
      </DialogContent>
    </Dialog>
  );
}

/**
 * "Add to Home Screen" / "Install app" UI.
 *  - `banner` (default): dismissible bottom card, shown once per device until dismissed.
 *  - `button`: compact header button; hidden after the banner was dismissed.
 *  - `card`: Settings panel; always shows the current install status and instructions.
 * Nothing renders when the app is already installed (banner/button) or the browser offers no install path.
 */
export function InstallPrompt({ variant = "banner", className }: { variant?: Variant; className?: string }) {
  const { method, dismissed } = useInstallState();
  const { busy, install } = useInstallAction();
  const [iosOpen, setIosOpen] = useState(false);
  const ios = method === "ios" || method === "ios-in-app";
  const installable = method === "prompt" || ios;

  if (variant === "card") return <InstallCard method={method} className={className} />;
  if (!installable || dismissed) return null;

  if (variant === "button") {
    return (
      <>
        <button
          type="button"
          className={cn(
            "inline-flex min-h-11 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-md px-3 text-sm text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50",
            className,
          )}
          onClick={() => (ios ? setIosOpen(true) : void install())}
          disabled={busy}
          aria-haspopup={ios ? "dialog" : undefined}
          aria-label={ios ? "Add to Home Screen" : "Install app"}
        >
          {ios ? <SquarePlus className="size-4" aria-hidden="true" /> : <Download className="size-4" aria-hidden="true" />}
          {/* Short label on phones so the header never wraps; the full name is in aria-label. */}
          <span className="sm:hidden" aria-hidden="true">{ios ? "Add to Home" : "Install"}</span>
          <span className="hidden sm:inline" aria-hidden="true">{ios ? "Add to Home Screen" : "Install app"}</span>
        </button>
        {ios && <IosDialog open={iosOpen} onOpenChange={setIosOpen} inApp={method === "ios-in-app"} />}
      </>
    );
  }

  // banner
  return (
    <section
      aria-labelledby="install-prompt-title"
      className={cn(
        "fixed inset-x-3 bottom-3 z-40 mx-auto max-w-md rounded-xl border border-border bg-panel/95 p-4 shadow-2xl backdrop-blur-md",
        "mb-[env(safe-area-inset-bottom)]",
        className,
      )}
    >
      <div className="flex items-start gap-3">
        <span className="mt-0.5 inline-flex size-9 shrink-0 items-center justify-center rounded-lg bg-gradient-to-br from-violet to-blue text-white" aria-hidden="true">
          {ios ? <SquarePlus className="size-5" /> : <Download className="size-5" />}
        </span>
        <div className="min-w-0 flex-1 space-y-2">
          <h2 id="install-prompt-title" className="pt-1 text-sm font-semibold">
            {ios ? "Add DRUMLESS to your Home Screen" : "Install DRUMLESS"}
          </h2>
          <Benefit ios={ios} />
        </div>
        <button type="button" className={cn(iconBtn, "-mr-2 -mt-2")} aria-label="Dismiss install suggestion" onClick={() => setInstallDismissed(true)}>
          <X className="size-5" aria-hidden="true" />
        </button>
      </div>
      <div className="mt-3 pl-12">
        {method === "prompt" && (
          <button type="button" className={primaryBtn} onClick={() => void install()} disabled={busy}>
            <Download className="size-4" aria-hidden="true" />
            Install app
          </button>
        )}
        {method === "ios" && <IosSteps className="text-muted-foreground" />}
        {method === "ios-in-app" && <InAppHint />}
      </div>
    </section>
  );
}

function InstallCard({ method, className }: { method: InstallMethod; className?: string }) {
  const { busy, install } = useInstallAction();
  const [persisted, setPersisted] = useState<boolean | null>(null);
  const [persistBusy, setPersistBusy] = useState(false);
  const ios = method === "ios" || method === "ios-in-app";

  useEffect(() => {
    let alive = true;
    void isStoragePersisted().then((p) => alive && setPersisted(p));
    return () => {
      alive = false;
    };
  }, [method]);

  const askPersist = async () => {
    setPersistBusy(true);
    try {
      const r = await requestPersistentStorage({ allowPrompt: true });
      setPersisted(r === "granted" ? true : r === "denied" ? false : null);
    } finally {
      setPersistBusy(false);
    }
  };

  return (
    <Panel className={className} aria-labelledby="install-card-title">
      <PanelHeader id="install-card-title" title="Install app" icon={<SquarePlus />} />
      <div className="space-y-4 p-4 sm:p-5">
        {method === "installed" ? (
          <p className="flex items-center gap-2 text-sm text-success">
            <Check className="size-4" aria-hidden="true" />
            DRUMLESS is running as an installed app.
          </p>
        ) : (
          <Benefit ios={ios} />
        )}

        {method === "prompt" && (
          <button type="button" className={primaryBtn} onClick={() => void install()} disabled={busy}>
            <Download className="size-4" aria-hidden="true" />
            Install app
          </button>
        )}
        {method === "ios" && <IosSteps className="text-muted-foreground" />}
        {method === "ios-in-app" && <InAppHint />}
        {method === "none" && (
          <p className="text-sm text-muted-foreground">
            This browser isn&apos;t offering installation right now. Use Chrome or Edge on desktop or Android (menu → Install
            app), or Safari on iPhone and iPad (Share → Add to Home Screen).
          </p>
        )}

        <div className="flex flex-wrap items-center gap-3 border-t border-border pt-4 text-sm">
          <HardDrive className="size-4 text-muted-foreground" aria-hidden="true" />
          <span className="text-muted-foreground">
            Model storage:{" "}
            <span className="text-foreground">
              {persisted === null ? "persistence not supported by this browser" : persisted ? "persistent (protected from automatic cleanup)" : "may be cleared by the browser when space is low"}
            </span>
          </span>
          {persisted === false && (
            <button
              type="button"
              className="inline-flex min-h-11 items-center rounded-md border border-border px-3 text-sm hover:bg-muted focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
              onClick={() => void askPersist()}
              disabled={persistBusy}
            >
              Request persistent storage
            </button>
          )}
        </div>
      </div>
    </Panel>
  );
}
