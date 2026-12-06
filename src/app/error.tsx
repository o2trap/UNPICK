"use client"; // Error boundaries must be Client Components.
import { useEffect } from "react";
import Link from "next/link";
import { PageContainer } from "@/components/layout/PageContainer";
import { Button, buttonVariants } from "@/components/ui/button";

export default function ErrorPage({ error, retry }: { error: unknown; retry: () => void }) {
  useEffect(() => {
    console.error("[unpick] page error", error);
  }, [error]);
  return (
    <PageContainer className="py-12 md:py-20">
      <div role="alert" className="max-w-[60ch] border-l-2 border-destructive pl-4">
        <p className="readout text-[13px] text-destructive">ERROR</p>
        <h1 className="heading-type mt-3 text-[32px] leading-9 text-foreground lg:text-[44px] lg:leading-[48px]">This page stopped working</h1>
        <p className="mt-4 text-[16px] leading-6 text-muted-foreground">
          Something in this tab failed while drawing the page. Try again first. If that doesn&apos;t help, reload the tab. Your song was never uploaded, so you
          may need to load it again, but nothing has been lost anywhere else.
        </p>
        <div className="mt-8 flex flex-wrap gap-2">
          <Button variant="light" className="cta-type" onClick={() => retry()}>
            Try again
          </Button>
          <Link href="/" className={buttonVariants({ variant: "ghost" })}>
            Back to the studio
          </Link>
        </div>
      </div>
    </PageContainer>
  );
}
