"use client";

/**
 * Picks the BOQ item for one line of an indent.
 *
 * Keyed by the item's own id: two BOQ lines can share a serial number (one per scope or site), and
 * picking by the number always landed on the first of them. The list says how much of each item is
 * still available, and marks the ones this indent already has.
 *
 * Long BOQs: only the first matches are drawn, so typing stays quick on the older PCs.
 */

import { useMemo, useRef, useState } from "react";
import { Check, ChevronsUpDown } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from "@/components/ui/command";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { formatQuantity } from "@/lib/quantity-format";
import { boqItemSlNo, isBoqHeading, type IndentBoqItem } from "@/lib/project-management-indent-form";
import { cn } from "@/lib/utils";

const SHOWN_AT_ONCE = 60;

/** The text a search looks in. The scope tells two lines with one serial number apart. */
const searchTextOf = (item: IndentBoqItem): string =>
  [
    boqItemSlNo(item),
    item["ERP SL NO"],
    item["Description"],
    item["Scope 1"],
    item["Scope 2"],
    item["Site"],
  ]
    .map((value) => String(value ?? ""))
    .join(" ")
    .toLowerCase();

export function BoqItemPicker({
  id,
  items,
  selectedId,
  usedIds,
  availableOf,
  onSelect,
  disabled = false,
  invalid = false,
  describedBy,
  label,
  storedName = "",
}: {
  id: string;
  items: readonly IndentBoqItem[];
  selectedId: string;
  /** Items already on the indent; shown, but not offered again. */
  usedIds: ReadonlySet<string>;
  availableOf: (item: IndentBoqItem) => number;
  onSelect: (item: IndentBoqItem) => void;
  disabled?: boolean;
  invalid?: boolean;
  describedBy?: string;
  /** The control's name for a screen reader, e.g. "BOQ item for line 2". */
  label: string;
  /** What the line calls an item that is no longer in the BOQ. */
  storedName?: string;
}) {
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState("");
  /** An item was just picked: the caller moves on to the quantity, so focus must not come back here. */
  const hasPicked = useRef(false);
  const selected = useMemo(() => items.find((item) => item.id === selectedId), [items, selectedId]);

  const matches = useMemo(() => {
    if (!open) return [];
    const words = search.toLowerCase().split(/\s+/).filter(Boolean);
    return items.filter((item) => {
      if (isBoqHeading(item)) return false;
      if (!words.length) return true;
      const text = searchTextOf(item);
      return words.every((word) => text.includes(word));
    });
  }, [items, open, search]);

  const name = selected
    ? [boqItemSlNo(selected), String(selected["Description"] ?? "")].filter(Boolean).join(" · ")
    : storedName;

  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (!next) setSearch("");
      }}
    >
      <PopoverTrigger asChild>
        <Button
          type="button"
          id={id}
          variant="outline"
          role="combobox"
          aria-expanded={open}
          aria-label={name ? `${label}: ${name}` : label}
          aria-invalid={invalid || undefined}
          aria-describedby={describedBy}
          disabled={disabled}
          title={name || undefined}
          className={cn(
            "h-10 w-full min-w-0 justify-between gap-2 px-3 text-left font-normal",
            !name && "text-muted-foreground",
            invalid && "border-rose-500",
          )}
        >
          <span className="min-w-0 truncate">{name || "Choose a BOQ item"}</span>
          <ChevronsUpDown className="h-4 w-4 shrink-0 opacity-50" aria-hidden="true" />
        </Button>
      </PopoverTrigger>
      <PopoverContent
        align="start"
        className="w-[min(36rem,calc(100vw_-_1.5rem))] p-0"
        onCloseAutoFocus={(event) => {
          if (hasPicked.current) event.preventDefault();
          hasPicked.current = false;
        }}
      >
        <Command shouldFilter={false}>
          <CommandInput value={search} onValueChange={setSearch} placeholder="Search number or description" />
          <CommandList>
            <CommandEmpty>
              {items.length ? "No BOQ item matches that search." : "This project has no BOQ items yet."}
            </CommandEmpty>
            <CommandGroup>
              {matches.slice(0, SHOWN_AT_ONCE).map((item) => {
                const isSelected = item.id === selectedId;
                const isUsed = !isSelected && usedIds.has(item.id);
                const available = availableOf(item);
                const unit = String(item["Unit"] ?? "");
                const place = [item["Scope 1"], item["Scope 2"], item["Site"]]
                  .map((value) => String(value ?? "").trim())
                  .filter(Boolean)
                  .join(" · ");
                return (
                  <CommandItem
                    key={item.id}
                    value={item.id}
                    disabled={isUsed}
                    onSelect={() => {
                      hasPicked.current = true;
                      onSelect(item);
                      setOpen(false);
                      setSearch("");
                    }}
                    className="items-start gap-2 py-2"
                  >
                    <Check
                      className={cn("mt-0.5 h-4 w-4 shrink-0", isSelected ? "opacity-100" : "opacity-0")}
                      aria-hidden="true"
                    />
                    <span className="min-w-0 flex-1">
                      <span className="line-clamp-3 break-words" title={String(item["Description"] ?? "") || undefined}>
                        <span className="font-semibold">{boqItemSlNo(item) || "No number"}</span>
                        {" · "}
                        {String(item["Description"] ?? "") || "No description"}
                      </span>
                      {place ? <span className="block text-xs text-muted-foreground">{place}</span> : null}
                    </span>
                    <span
                      className={cn(
                        "shrink-0 text-right text-xs tabular-nums",
                        available > 0 ? "text-muted-foreground" : "font-medium text-rose-700",
                      )}
                    >
                      {isUsed
                        ? "On this indent"
                        : available > 0
                          ? `${formatQuantity(available)}${unit ? ` ${unit}` : ""} left`
                          : "None left"}
                    </span>
                  </CommandItem>
                );
              })}
            </CommandGroup>
            {matches.length > SHOWN_AT_ONCE ? (
              <p className="border-t px-3 py-2 text-xs text-muted-foreground">
                Showing {SHOWN_AT_ONCE} of {matches.length.toLocaleString("en-IN")}. Type more of the number or
                description to narrow it down.
              </p>
            ) : null}
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  );
}
