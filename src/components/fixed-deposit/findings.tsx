"use client";

/** What the checks say about the deposits chosen, and going past one that stops, with a reason. */

import { TriangleAlert } from "lucide-react";
import { FormField } from "@/components/bank-guarantee/bg-kit";
import { useFD } from "@/components/fixed-deposit/fd-kit";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import type { FDFinding } from "@/lib/fixed-deposit-config";
import { cn } from "@/lib/utils";

export function Findings({
  findings,
  exception,
  onChange,
}: {
  findings: FDFinding[];
  /** The reason given. Null: no exception is asked for. */
  exception: string | null;
  onChange: (exception: string | null) => void;
}) {
  const { settings } = useFD();
  if (!findings.length) return null;
  const stopped = findings.some((finding) => finding.level === "stop");
  return (
    <>
      <ul className="space-y-1.5" aria-label="Checks" role="status">
        {findings.map((finding) => (
          <li
            key={finding.text}
            className={cn(
              "flex items-start gap-2 text-sm",
              finding.level === "stop"
                ? "font-medium text-rose-700"
                : "text-amber-700",
            )}
          >
            <TriangleAlert
              className="mt-0.5 h-4 w-4 shrink-0"
              aria-hidden="true"
            />
            {finding.text}
          </li>
        ))}
      </ul>
      {stopped && !settings.allowExceptions && (
        <p className="text-sm text-muted-foreground">
          Correct this to go on. Exceptions are turned off in Data Control.
        </p>
      )}
      {stopped && settings.allowExceptions && (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div className="flex min-h-[2.5rem] items-center justify-between gap-3 self-end rounded-md border px-3 py-2">
            <Label htmlFor="fd-exception" className="text-sm font-normal">
              Go on anyway, as an exception
            </Label>
            <Switch
              id="fd-exception"
              checked={exception !== null}
              onCheckedChange={(on) => onChange(on ? "" : null)}
            />
          </div>
          {exception !== null && (
            <FormField
              id="fd-exception-reason"
              label="Reason for the exception"
              required
            >
              <Input
                id="fd-exception-reason"
                value={exception}
                onChange={(event) => onChange(event.target.value)}
              />
            </FormField>
          )}
        </div>
      )}
    </>
  );
}
