import Link from "next/link";
import { PageContainer } from "@/components/layout/PageContainer";
import { buttonVariants } from "@/components/ui/button";

export default function NotFound() {
  return (
    <PageContainer className="py-12 md:py-20">
      <div className="max-w-[60ch]">
        <p className="readout text-[13px] text-signal">404</p>
        <h1 className="heading-type mt-3 text-[32px] leading-9 text-foreground lg:text-[44px] lg:leading-[48px]">There&apos;s no page at this address</h1>
        <p className="mt-4 text-[16px] leading-6 text-muted-foreground">
          The link may be old, or the address has a typo. Everything unpick does is on the studio page, with the manual pages alongside it.
        </p>
        <div className="mt-8 flex flex-wrap gap-2">
          <Link href="/" className={buttonVariants({ variant: "light", className: "cta-type" })}>
            Open the studio
          </Link>
          <Link href="/how-it-works" className={buttonVariants({ variant: "ghost" })}>
            How it works
          </Link>
        </div>
      </div>
    </PageContainer>
  );
}
