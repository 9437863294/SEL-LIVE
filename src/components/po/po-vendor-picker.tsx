"use client";

/**
 * Chooses the vendor an order is for, by code, name or GSTIN.
 *
 * Vendors who have quoted for this project come first, with how many of their items can still be
 * ordered. Long lists: only the first matches are drawn, so typing stays quick on the older PCs.
 */

import { useMemo, useState } from "react";
import { Check, ChevronsUpDown } from "lucide-react";
import { INVALID_CONTROL, type FormControlProps } from "@/components/indent/form-field";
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
import { cn } from "@/lib/utils";
import type { Vendor } from "@/lib/vendor-management";

const SHOWN_AT_ONCE = 60;

const vendorName = (vendor: Pick<Vendor, "vendorCode" | "vendorName">): string =>
  [vendor.vendorCode, vendor.vendorName].filter(Boolean).join(" · ");

const searchTextOf = (vendor: Vendor): string =>
  [vendor.vendorCode, vendor.vendorName, vendor.gstin, vendor.category].filter(Boolean).join(" ").toLowerCase();

export function PoVendorPicker({
  control,
  vendors,
  quotedItems,
  value,
  onChange,
  disabled,
}: {
  /** From the field around it: the id its label names, and what is wrong with it. */
  control: FormControlProps;
  vendors: readonly Vendor[];
  /** How many quoted items of each vendor can still be ordered. */
  quotedItems: ReadonlyMap<string, number>;
  value: string;
  onChange: (vendorId: string) => void;
  disabled: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState("");
  const selected = vendors.find((vendor) => vendor.id === value) ?? null;

  const matches = useMemo(() => {
    if (!open) return [];
    const words = search.toLowerCase().split(/\s+/).filter(Boolean);
    return vendors
      .filter((vendor) => {
        const text = searchTextOf(vendor);
        return words.every((word) => text.includes(word));
      })
      .sort((a, b) => Number(quotedItems.has(b.id)) - Number(quotedItems.has(a.id)));
  }, [vendors, quotedItems, open, search]);
  const shown = matches.slice(0, SHOWN_AT_ONCE);
  const groups = [
    { heading: "Quoted for this project", rows: shown.filter((vendor) => quotedItems.has(vendor.id)) },
    { heading: "Other vendors", rows: shown.filter((vendor) => !quotedItems.has(vendor.id)) },
  ].filter((group) => group.rows.length > 0);

  const { className, ...rest } = control;
  const name = selected ? vendorName(selected) : "";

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
          {...rest}
          type="button"
          variant="outline"
          role="combobox"
          aria-expanded={open}
          disabled={disabled}
          title={name || undefined}
          className={cn(
            "h-10 w-full min-w-0 justify-between gap-2 px-3 text-left font-normal",
            !selected && "text-muted-foreground",
            className && INVALID_CONTROL,
          )}
        >
          <span className="min-w-0 truncate">{name || "Choose a vendor"}</span>
          <ChevronsUpDown className="h-4 w-4 shrink-0 opacity-50" aria-hidden="true" />
        </Button>
      </PopoverTrigger>
      <PopoverContent align="start" collisionPadding={12} className="w-[min(32rem,calc(100vw_-_1.5rem))] p-0">
        <Command shouldFilter={false}>
          <CommandInput value={search} onValueChange={setSearch} placeholder="Search code, name or GSTIN" />
          <CommandList>
            <CommandEmpty>
              {vendors.length ? "No active vendor matches that search." : "There are no active vendors yet."}
            </CommandEmpty>
            {groups.map((group) => (
              <CommandGroup key={group.heading} heading={group.heading}>
                {group.rows.map((vendor) => {
                  const quoted = quotedItems.get(vendor.id) ?? 0;
                  return (
                    <CommandItem
                      key={vendor.id}
                      value={vendor.id}
                      onSelect={() => {
                        setOpen(false);
                        setSearch("");
                        if (vendor.id !== value) onChange(vendor.id);
                      }}
                      className="items-start gap-2 py-2"
                    >
                      <Check
                        className={cn("mt-0.5 h-4 w-4 shrink-0", vendor.id === value ? "opacity-100" : "opacity-0")}
                        aria-hidden="true"
                      />
                      <span className="min-w-0 flex-1">
                        <span className="block break-words">{vendorName(vendor) || "Vendor without a name"}</span>
                        {vendor.gstin ? (
                          <span className="block text-xs text-muted-foreground">GSTIN {vendor.gstin}</span>
                        ) : null}
                      </span>
                      {quoted ? (
                        <span className="shrink-0 text-xs tabular-nums text-muted-foreground">
                          {quoted.toLocaleString("en-IN")} quoted item{quoted === 1 ? "" : "s"}
                        </span>
                      ) : null}
                    </CommandItem>
                  );
                })}
              </CommandGroup>
            ))}
            {matches.length > SHOWN_AT_ONCE ? (
              <p className="border-t px-3 py-2 text-xs text-muted-foreground">
                Showing {SHOWN_AT_ONCE} of {matches.length.toLocaleString("en-IN")}. Type more of the code or name to
                narrow it down.
              </p>
            ) : null}
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  );
}
