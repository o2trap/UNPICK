import type { ComponentProps, ReactNode } from "react";
import { PageContainer } from "@/components/layout/PageContainer";
import { cn } from "@/lib/utils";
import { ManualContents, type ManualEntry } from "./ManualContents";

/*
 * Operator's manual layout for the content pages (design-system/unpick/MASTER.md section 8).
 * 1280: a sticky Contents column (columns 1-3) and the text in columns 4-10.
 * 375: one column, with the contents folded into an "On this page" disclosure under the lede.
 */
export function ManualPage({
  kicker,
  title,
  lede,
  sections,
  children,
}: {
  /** Engraved label above the H1, e.g. "Manual · 1". */
  kicker: string;
  title: ReactNode;
  lede: ReactNode;
  sections: ManualEntry[];
  children: ReactNode;
}) {
  return (
    <PageContainer className="py-8 md:py-12">
      <div className="grid grid-cols-1 gap-x-4 md:grid-cols-12">
        <aside className="hidden md:col-span-3 md:block">
          <ManualContents sections={sections} variant="sidebar" />
        </aside>
        <article className="min-w-0 md:col-span-9 lg:col-span-7">
          <header className="border-b border-border pb-6">
            <p className="engraved text-muted-foreground">{kicker}</p>
            <h1 className="heading-type mt-3 text-[32px] leading-9 text-foreground text-balance lg:text-[44px] lg:leading-[48px]">
              {title}
            </h1>
            <div className="mt-4 max-w-[60ch] text-[16px] leading-6 text-muted-foreground">{lede}</div>
          </header>
          <div className="md:hidden">
            <ManualContents sections={sections} variant="disclosure" />
          </div>
          <div className="space-y-12 pt-8 md:pt-10">{children}</div>
        </article>
      </div>
    </PageContainer>
  );
}

/** A numbered manual section: mono number in orange, sentence-case H2 over a hairline. */
export function ManualSection({
  id,
  num,
  title,
  children,
  className,
}: {
  id: string;
  num: string;
  title: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <section id={id} aria-labelledby={`${id}-h`} className={cn("scroll-mt-20", className)}>
      <div className="flex items-baseline gap-3 border-b border-border pb-2">
        <span className="readout text-[13px] font-medium text-signal" aria-hidden="true">
          {num}
        </span>
        <h2 id={`${id}-h`} className="heading-type text-[24px] leading-[30px] text-foreground">
          {title}
        </h2>
      </div>
      <div className="mt-5 space-y-5">{children}</div>
    </section>
  );
}

/** Manual body text: Newsreader 17/27 at 68ch. */
export function Prose({ className, ...props }: ComponentProps<"div">) {
  return <div className={cn("prose-manual space-y-4 text-foreground [&_strong]:font-semibold", className)} {...props} />;
}

/** Italic aside, "Note." run-in. */
export function Note({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <p className={cn("prose-manual italic text-muted-foreground", className)}>
      <span className="not-italic font-sans engraved mr-2 text-muted-foreground">Note</span>
      {children}
    </p>
  );
}

export interface SpecColumn {
  key: string;
  label: string;
  /** Mono, tabular value (sizes, extensions, file names, rates). */
  mono?: boolean;
  align?: "left" | "right";
  className?: string;
}

/*
 * Ruled table: 1px row rules, no zebra, engraved header row. The first column is the row
 * header. Below md it becomes stacked definition rows (a separate list, so neither copy
 * is read twice: the hidden one is display:none).
 */
export function SpecTable({
  caption,
  columns,
  rows,
}: {
  caption: string;
  columns: SpecColumn[];
  rows: Record<string, ReactNode>[];
}) {
  const [head, ...rest] = columns;
  const cell = (c: SpecColumn) => cn(c.mono && "readout text-[13px]", c.align === "right" && "text-right", c.className);
  return (
    <div>
      <table className="hidden w-full border-collapse text-left text-[14px] leading-5 md:table">
        <caption className="sr-only">{caption}</caption>
        <thead>
          <tr className="border-b border-control-edge">
            {columns.map((c) => (
              <th key={c.key} scope="col" className={cn("engraved py-2 pr-4 align-bottom font-semibold text-muted-foreground last:pr-0", c.align === "right" && "text-right")}>
                {c.label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((r, i) => (
            <tr key={i} className="border-b border-border align-top">
              <th scope="row" className={cn("py-3 pr-4 font-medium text-foreground", cell(head))}>
                {r[head.key]}
              </th>
              {rest.map((c) => (
                <td key={c.key} className={cn("py-3 pr-4 text-muted-foreground last:pr-0", cell(c))}>
                  {r[c.key]}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>

      <ul aria-label={caption} className="border-t border-control-edge md:hidden">
        {rows.map((r, i) => (
          <li key={i} className="border-b border-border py-3">
            <p className={cn("text-[15px] font-medium leading-5 text-foreground", head.mono && "readout text-[14px]")}>{r[head.key]}</p>
            <dl className="mt-2 grid grid-cols-[minmax(0,7.5rem)_1fr] gap-x-3 gap-y-1.5 text-[14px] leading-5">
              {rest.map((c) => (
                <div key={c.key} className="contents">
                  <dt className="engraved pt-[3px] text-muted-foreground">{c.label}</dt>
                  <dd className={cn("min-w-0 break-words text-muted-foreground", c.mono && "readout text-[13px]")}>{r[c.key]}</dd>
                </div>
              ))}
            </dl>
          </li>
        ))}
      </ul>
    </div>
  );
}
