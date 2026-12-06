"use client";
import { useCallback, useEffect, useState, useSyncExternalStore } from "react";
import { X } from "lucide-react";
import { Dialog, DialogContent, DialogDescription, DialogTitle, DialogClose } from "@/components/ui/dialog";
import { Button, buttonVariants } from "@/components/ui/button";
import { Led } from "@/components/ui/led";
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

const primaryBtn = buttonVariants({ variant: "light", className: "cta-type" });
const iconBtn =
  "inline-flex size-11 shrink-0 items-center justify-center rounded-md text-muted-foreground transition-colors duration-(--dur-ui) hover:bg-accent hover:text-foreground [&_svg]:stroke-[1.75]";

/** Step-by-step Add to Home Screen instructions for iOS / iPadOS. */
function IosSteps({ className }: { className?: string }) {
  return (
    <ol className={cn("space-y-2.5 text-sm leading-5", className)}>
      <li className="flex items-start gap-3">
        <StepNumber n={1} />
        <span>
          Tap <strong className="font-semibold text-foreground">Share</strong> in the browser toolbar (the square with an arrow pointing up). If you don&apos;t see
          it, tap <strong className="font-semibold text-foreground">•••</strong> first.
        </span>
      </li>
      <li className="flex items-start gap-3">
        <StepNumber n={2} />
        <span>
          Choose <strong className="font-semibold text-foreground">Add to Home Screen</strong>. You may need to scroll the list or tap{" "}
          <strong className="font-semibold text-foreground">View More</strong>.
        </span>
      </li>
      <li className="flex items-start gap-3">
        <StepNumber n={3} />
        <span>
          Tap <strong className="font-semibold text-foreground">Add</strong>. From then on, unpick opens from your Home Screen like any other app.
        </span>
      </li>
    </ol>
  );
}

function StepNumber({ n }: { n: number }) {
  return (
    <span aria-hidden="true" className="readout mt-px inline-flex w-5 shrink-0 justify-end text-[12px] font-medium text-signal">
      {n}
    </span>
  );
}

function InAppHint() {
  return (
    <p className="text-sm leading-5 text-muted-foreground">
      This in-app browser can&apos;t add pages to the Home Screen. Open the page in <strong className="font-semibold text-foreground">Safari</strong> (look for
      &ldquo;Open in browser&rdquo; in the menu), then choose Share, then Add to Home Screen.
    </p>
  );
}

function Benefit({ ios }: { ios: boolean }) {
  return (
    <p className="text-sm leading-5 text-muted-foreground">
      The app opens full screen and keeps its models on this device. After your first visit it works offline, except that each model needs to be online once,
      the first time you remove that part.
      {ios && " On iPhone and iPad the Home Screen app has its own storage, so each model downloads once more the first time you use it there."}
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
      <DialogContent showCloseButton={false} className="gap-3 sm:max-w-md">
        <div className="flex items-start gap-2">
          <DialogTitle className="pt-2.5">Add unpick to your Home Screen</DialogTitle>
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
 *  - `card`: Settings rows (the page supplies the heading); always shows the install status and instructions.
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
            "inline-flex min-h-11 shrink-0 items-center whitespace-nowrap rounded-md px-3 text-sm font-medium text-muted-foreground transition-colors duration-(--dur-ui) hover:bg-accent hover:text-foreground",
            className,
          )}
          onClick={() => (ios ? setIosOpen(true) : void install())}
          disabled={busy}
          aria-haspopup={ios ? "dialog" : undefined}
          aria-label={ios ? "Add to Home Screen" : "Install app"}
        >
          {/* Short label on phones so the header never wraps; the full name is in aria-label. */}
          <span className="sm:hidden" aria-hidden="true">{ios ? "Add to Home" : "Install"}</span>
          <span className="hidden sm:inline" aria-hidden="true">{ios ? "Add to Home Screen" : "Install app"}</span>
        </button>
        {ios && <IosDialog open={iosOpen} onOpenChange={setIosOpen} inApp={method === "ios-in-app"} />}
      </>
    );
  }

  // Floating banner. On phones it sits above the studio's mini-transport, which sets
  // --mini-transport-h on <body> (globals.css).
  return (
    <section
      aria-labelledby="install-prompt-title"
      className={cn(
        "fixed inset-x-3 z-40 mx-auto max-w-md rounded-lg border border-control-edge bg-panel",
        "bottom-[calc(12px+var(--mini-transport-h,0px)+env(safe-area-inset-bottom))]",
        className,
      )}
    >
      <div className="flex min-h-10 items-center gap-3 border-b border-border pl-4">
        <h2 id="install-prompt-title" className="engraved text-muted-foreground">
          {ios ? "Add unpick to your Home Screen" : "Install unpick"}
        </h2>
        <button type="button" className={cn(iconBtn, "ml-auto")} aria-label="Dismiss install suggestion" onClick={() => setInstallDismissed(true)}>
          <X className="size-5" aria-hidden="true" />
        </button>
      </div>
      <div className="space-y-3 p-4">
        <Benefit ios={ios} />
        {method === "prompt" && (
          <button type="button" className={primaryBtn} onClick={() => void install()} disabled={busy}>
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

  const storage =
    persisted === null ? "not supported here" : persisted ? "persistent" : "best effort";
  const storageNote =
    persisted === null
      ? "This browser doesn't say whether it will keep the models."
      : persisted
        ? "The browser won't clear the models to free space."
        : "The browser may clear the models when the disk is nearly full. They download again when you next need them.";

  return (
    <div className={cn("-mt-5 divide-y divide-border border-b border-border", className)}>
      <div className="grid gap-3 py-4 md:grid-cols-[minmax(0,1fr)_auto] md:items-start md:gap-6">
        <div className="space-y-2">
          <p className="text-sm font-medium text-foreground">Status</p>
          {method === "installed" ? (
            <p className="text-sm leading-5 text-muted-foreground">You&apos;re using unpick as an installed app.</p>
          ) : (
            <Benefit ios={ios} />
          )}
          {method === "ios" && <IosSteps className="pt-1 text-muted-foreground" />}
          {method === "ios-in-app" && <InAppHint />}
          {method === "none" && (
            <p className="text-sm leading-5 text-muted-foreground">
              This browser isn&apos;t offering to install right now. Use Chrome or Edge on a computer or Android phone (menu, then Install app), or Safari on iPhone
              and iPad (Share, then Add to Home Screen).
            </p>
          )}
        </div>
        <div className="flex items-center gap-3 md:justify-end">
          {method === "installed" ? (
            <span className="readout flex min-h-11 items-center gap-2 text-[13px] text-foreground">
              <Led tone="ok" /> installed
            </span>
          ) : method === "prompt" ? (
            <button type="button" className={primaryBtn} onClick={() => void install()} disabled={busy}>
              Install app
            </button>
          ) : (
            <span className="readout flex min-h-11 items-center gap-2 text-[13px] text-muted-foreground">
              <Led on={false} /> not installed
            </span>
          )}
        </div>
      </div>

      <div className="grid gap-3 py-4 md:grid-cols-[minmax(0,1fr)_auto] md:items-start md:gap-6">
        <div className="space-y-1">
          <p className="text-sm font-medium text-foreground">Model storage</p>
          <p className="text-sm leading-5 text-muted-foreground">{storageNote}</p>
        </div>
        <div className="flex flex-wrap items-center gap-3 md:justify-end">
          <span className="readout flex min-h-11 items-center gap-2 text-[13px] text-foreground">
            <Led tone="ok" on={persisted === true} /> {storage}
          </span>
          {persisted === false && (
            <Button variant="key" onClick={() => void askPersist()} disabled={persistBusy}>
              Ask browser to keep them
            </Button>
          )}
        </div>
      </div>
    </div>
  );
}
