"use client";

/**
 * "Dated … to …" for a `FilterBar`: two dates that share one line, on a phone as well. Either may be
 * left empty for no limit.
 */

import { Input } from "@/components/ui/input";

export function FilterDates({
  what,
  from,
  to,
  onFrom,
  onTo,
}: {
  /** The date being filtered on, for a screen reader: "Indent date". */
  what: string;
  from: string;
  to: string;
  onFrom: (value: string) => void;
  onTo: (value: string) => void;
}) {
  const inputClass = "min-w-0 flex-1 px-2 sm:w-[8.75rem] sm:flex-none";
  return (
    <div role="group" aria-label={what} className="flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground">
      <span className="shrink-0">Dated</span>
      <Input
        type="date"
        aria-label={`${what} from`}
        max={to || undefined}
        value={from}
        onChange={(event) => onFrom(event.target.value)}
        className={inputClass}
      />
      <span className="shrink-0">to</span>
      <Input
        type="date"
        aria-label={`${what} to`}
        min={from || undefined}
        value={to}
        onChange={(event) => onTo(event.target.value)}
        className={inputClass}
      />
    </div>
  );
}
