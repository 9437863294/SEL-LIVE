"use client";

/**
 * Chooses one line of a project's BOQ, inside a form or a dialog.
 *
 * By document, not by serial: two lines can share a serial, one per scope, and choosing by it always
 * landed on the first. Only the first matches are drawn, so typing stays quick on a BOQ of thousands
 * of lines.
 */

import { useDeferredValue, useMemo, useState } from "react";
import { Button } from "@/components/ui/button";
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from "@/components/ui/command";
import { isBoqSectionHeader } from "@/lib/project-management-boq-columns";
import { boqSlNo, type BoqRegisterItem } from "@/lib/project-management-boq-register";
import { readVariationLine } from "@/lib/project-management-boq-variation-register";
import { formatQuantity } from "@/lib/quantity-format";
import { cn } from "@/lib/utils";

const SHOWN_AT_ONCE = 50;

const words = (value: unknown) => String(value ?? "").trim();
const placeOf = (line: BoqRegisterItem) => [line["Scope 1"], line["Scope 2"], line.Site].map(words).filter(Boolean).join(", ");

function LineWords({ line }: { line: BoqRegisterItem }) {
  const { quantity, unit } = readVariationLine(line);
  const amount = [formatQuantity(quantity), unit].filter(Boolean).join(" ");
  return (
    <span className="min-w-0 flex-1 text-sm">
      <span className="block [overflow-wrap:anywhere]">
        <span className="font-semibold">{boqSlNo(line) || "No serial"}</span>{" "}
        {words(line.Description) || <span className="text-muted-foreground">No description</span>}
      </span>
      <span className="mt-0.5 block text-xs text-muted-foreground">
        {[amount, placeOf(line)].filter(Boolean).join(", ")}
      </span>
    </span>
  );
}

export function BoqLinePicker({
  id,
  lines,
  value,
  onChange,
  disabled = false,
  invalid = false,
  describedBy,
}: {
  /** The list's id. Its search box names itself: the command list gives that one an id of its own. */
  id: string;
  lines: readonly BoqRegisterItem[];
  value: string;
  onChange: (id: string) => void;
  disabled?: boolean;
  invalid?: boolean;
  describedBy?: string;
}) {
  const [search, setSearch] = useState("");
  const chosen = lines.find((line) => line.id === value);

  const searchable = useMemo(
    () =>
      lines
        // A section heading ("14 BUS BAR") has nothing to measure, so there is nothing to choose.
        .filter((line) => !isBoqSectionHeader({ Unit: line.Unit, QTY: line.QTY }))
        .map((line) => ({
          line,
          text: [boqSlNo(line), line["ERP SL NO"], line.Description, placeOf(line)].map(words).join(" ").toLowerCase(),
        })),
    [lines],
  );
  const wanted = useDeferredValue(search);
  const matches = useMemo(() => {
    const parts = wanted.toLowerCase().split(/\s+/).filter(Boolean);
    return searchable.filter(({ text }) => parts.every((part) => text.includes(part)));
  }, [searchable, wanted]);

  if (chosen) {
    return (
      <div className="flex items-start gap-3 rounded-lg border border-border px-3 py-2">
        <LineWords line={chosen} />
        <Button type="button" variant="outline" size="sm" className="h-9 shrink-0" disabled={disabled} onClick={() => onChange("")}>
          Change
        </Button>
      </div>
    );
  }

  return (
    <Command
      id={id}
      shouldFilter={false}
      className={cn("h-auto rounded-lg border", invalid ? "border-rose-400" : "border-border")}
      label="BOQ line"
    >
      <CommandInput
        value={search}
        onValueChange={setSearch}
        placeholder="Search serial or description"
        disabled={disabled}
        aria-invalid={invalid || undefined}
        aria-describedby={describedBy}
      />
      <CommandList className="max-h-56">
        <CommandEmpty className="px-3 py-4 text-center text-sm text-muted-foreground">
          {searchable.length ? "No line matches that search." : "This project has no BOQ lines yet."}
        </CommandEmpty>
        <CommandGroup>
          {matches.slice(0, SHOWN_AT_ONCE).map(({ line }) => (
            <CommandItem
              key={line.id}
              value={line.id}
              disabled={disabled}
              className="items-start py-2"
              onSelect={() => {
                onChange(line.id);
                setSearch("");
              }}
            >
              <LineWords line={line} />
            </CommandItem>
          ))}
        </CommandGroup>
        {matches.length > SHOWN_AT_ONCE ? (
          <p className="border-t px-3 py-2 text-xs text-muted-foreground">
            The first {SHOWN_AT_ONCE} of {matches.length.toLocaleString("en-IN")}. Type more to narrow it down.
          </p>
        ) : null}
      </CommandList>
    </Command>
  );
}
