"use client";

/** One titled card of a purchase order screen, and a fact inside one. */

import type { ReactNode } from "react";
import { InfoTip } from "@/components/shared/info-tip";
import { cn } from "@/lib/utils";

export function PoSection({
  id,
  title,
  info,
  actions,
  className,
  children,
}: {
  /** For the heading, which names the section. */
  id: string;
  title: string;
  info?: ReactNode;
  /** To the right of the title. */
  actions?: ReactNode;
  className?: string;
  children: ReactNode;
}) {
  return (
    <section
      aria-labelledby={id}
      className={cn("min-w-0 rounded-2xl border border-border/60 bg-card p-4 shadow-sm sm:p-5", className)}
    >
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <h2 id={id} className="text-base font-semibold">
          {title}
        </h2>
        {info ? <InfoTip label={`About ${title.toLowerCase()}`}>{info}</InfoTip> : null}
        {actions ? <div className="ml-auto flex flex-wrap items-center gap-2">{actions}</div> : null}
      </div>
      {children}
    </section>
  );
}

/** For a `TableCard` around a list: on a phone the rows are cards of their own, so its frame goes. */
export const PO_LIST_CARD = "max-sm:border-0 max-sm:bg-transparent max-sm:shadow-none";
/** For the list inside it: the card frames it on a desktop, so it drops its own frame. */
export const PO_LIST_IN_CARD = "max-sm:pt-2.5 sm:rounded-none sm:border-0 sm:shadow-none";

/**
 * For every cell of a list with many columns, so that they fit beside the sidebar on a laptop: closer
 * together, and a heading longer than its figures takes a second line.
 */
export const PO_CELL = "px-2 [th&]:whitespace-normal";

/** A label and what stands against it; "—" when there is nothing. Goes inside a `<dl>`. */
export function PoFact({
  label,
  className,
  children,
}: {
  label: string;
  className?: string;
  children?: ReactNode;
}) {
  return (
    <div className={cn("min-w-0", className)}>
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="mt-0.5 break-words text-sm font-medium">{children || "—"}</dd>
    </div>
  );
}
