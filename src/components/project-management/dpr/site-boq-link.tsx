"use client";

/**
 * A site item's optional link to a BOQ line (the user, 2026-11-28, of the site's items: "keep this as
 * optional as link with boq item"), on the Add items and Edit item cards.
 *
 * Unlinked, it is one quiet button. Linking opens a search of the project's BOQ lines, as a table —
 * the item's scope first, every scope a tap away — and picking a row links its line; the page fills whichever of the
 * item's description, unit and quantity are still blank from it. Linked, it shows the line with
 * Change and Remove. A reference only: nothing flows between the site item and the BOQ line.
 *
 * Every element showing BOQ text carries `data-boq-link`, so a check can tell the link apart from
 * BOQ text that has no business on a site screen.
 */

import { useMemo, useState } from "react";
import { Link2, Search, X } from "lucide-react";
import type { DprScope } from "@/lib/project-management-dpr";
import { dprSiteBoqLinkLabel, type DprSiteBoqLink } from "@/lib/project-management-dpr-site-items";
import type { DprBoqItem } from "@/components/project-management/dpr/use-dpr-data";
import { formatQtyAt } from "@/components/project-management/dpr/dpr-shell";
import { DPR_SHEET_DIALOG, DprScopePills, DprSheetHandle } from "@/components/project-management/dpr/sheet-parts";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { cn } from "@/lib/utils";

/** A BOQ line as the picker lists it (`useDprData().boqLines`). */
export type SiteBoqLine = Pick<DprBoqItem, "id" | "boqSlNo" | "erpSlNo" | "description" | "unit" | "boqQty" | "scope">;

/** More than this many matches are cut short: typing narrows them. A project BOQ of a few hundred lines all shows. */
const SHOWN_AT_MOST = 500;

const normal = (value: string): string => value.toLowerCase().replace(/\s+/g, " ").trim();

export interface SiteBoqLinkFieldProps {
  link: DprSiteBoqLink | null;
  /** The item's scope: its BOQ lines are listed first. */
  scope: DprScope;
  /** The project's BOQ lines; empty while loading, or when it has none. */
  boqLines: readonly SiteBoqLine[];
  boqLoading?: boolean;
  /** "Item 2": how its buttons are named to a screen reader. */
  label: string;
  /** A line picked, or null to remove the link. */
  onChange: (line: SiteBoqLine | null) => void;
}

export function SiteBoqLinkField({ link, scope, boqLines, boqLoading = false, label, onChange }: SiteBoqLinkFieldProps) {
  const [open, setOpen] = useState(false);
  return (
    <div className="px-4 pb-3">
      {link ? (
        <div
          data-boq-link
          className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 rounded-xl border border-indigo-200 bg-indigo-50 px-3 py-1.5 text-xs text-indigo-950"
        >
          <Link2 className="h-3.5 w-3.5 shrink-0 text-indigo-600" aria-hidden="true" />
          <span className="shrink-0 font-semibold text-indigo-700">Linked to</span>
          <span className="flex min-w-0 flex-1 basis-[12rem] items-center gap-1.5" title={`${dprSiteBoqLinkLabel(link)} · ${link.description}${link.unit ? ` (${link.unit})` : ""}`}>
            <b className="shrink-0 tabular-nums">{dprSiteBoqLinkLabel(link)}</b>
            <span className="min-w-0 truncate">{link.description || "—"}</span>
            {link.unit ? <span className="shrink-0 text-indigo-700/80">· {link.unit}</span> : null}
          </span>
          <span className="ml-auto flex shrink-0 items-center gap-1">
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="h-7 rounded-md px-2 text-xs font-semibold text-indigo-700 hover:bg-indigo-100"
              aria-label={`${label}: change the BOQ link`}
              onClick={() => setOpen(true)}
            >
              Change
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="icon"
              className="h-7 w-7 rounded-md text-indigo-700 hover:bg-indigo-100"
              aria-label={`${label}: remove the BOQ link`}
              title="Remove the link (the item stays as it is)"
              onClick={() => onChange(null)}
            >
              <X className="h-3.5 w-3.5" aria-hidden="true" />
            </Button>
          </span>
        </div>
      ) : (
        <Button
          type="button"
          data-boq-link
          variant="ghost"
          size="sm"
          className="-ml-2 h-8 rounded-lg px-2 text-xs font-semibold text-muted-foreground hover:text-foreground"
          aria-label={`${label}: link a BOQ item (optional)`}
          onClick={() => setOpen(true)}
        >
          <Link2 className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
          Link a BOQ item
          <span className="ml-1 font-normal">(optional)</span>
        </Button>
      )}
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent size="lg" data-boq-link className={cn("gap-4", DPR_SHEET_DIALOG)}>
          <DprSheetHandle />
          {open ? (
            <BoqPicker
              scope={scope}
              boqLines={boqLines}
              boqLoading={boqLoading}
              linkedId={link?.boqItemId ?? null}
              onPick={(line) => {
                onChange(line);
                setOpen(false);
              }}
              onClose={() => setOpen(false)}
            />
          ) : null}
        </DialogContent>
      </Dialog>
    </div>
  );
}

function BoqPicker({
  scope,
  boqLines,
  boqLoading,
  linkedId,
  onPick,
  onClose,
}: {
  scope: DprScope;
  boqLines: readonly SiteBoqLine[];
  boqLoading: boolean;
  linkedId: string | null;
  onPick: (line: SiteBoqLine) => void;
  onClose: () => void;
}) {
  const [search, setSearch] = useState("");
  const inScope = useMemo(() => boqLines.filter((line) => line.scope === scope).length, [boqLines, scope]);
  // The item's scope first; every scope when it has no lines of its own.
  const [which, setWhich] = useState<"scope" | "all">(() => (inScope > 0 ? "scope" : "all"));

  const matches = useMemo(() => {
    const query = normal(search);
    return boqLines.filter(
      (line) =>
        (which === "all" || line.scope === scope) &&
        (!query || normal(`${line.boqSlNo} ${line.erpSlNo ?? ""} ${line.description}`).includes(query)),
    );
  }, [boqLines, which, scope, search]);
  const shown = matches.slice(0, SHOWN_AT_MOST);

  return (
    <>
      <DialogHeader>
        <DialogTitle>Link a BOQ item</DialogTitle>
        <DialogDescription>Optional, for reference: the item stays the site&apos;s own.</DialogDescription>
      </DialogHeader>
      {/* The table takes whatever height the dialog has — up to 90% of the screen, or all of it once
          maximised — and scrolls inside it, under its own header (the user, 2026-11-28: "after
          expanded why this gap below"). */}
      <DialogBody className="flex flex-col gap-3 overflow-hidden">
        <div className="flex min-w-0 shrink-0 flex-wrap items-center gap-2">
          <div className="relative min-w-0 flex-1 basis-[14rem]">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
            <Input
              autoFocus
              aria-label="Search the BOQ"
              placeholder="SL No or description…"
              value={search}
              className="h-9 pl-8"
              onChange={(event) => setSearch(event.target.value)}
            />
          </div>
          <DprScopePills
            value={which}
            options={["scope", "all"] as const}
            onChange={setWhich}
            labelOf={(option) => (option === "scope" ? scope : "All scopes")}
          />
        </div>
        {boqLoading ? (
          <div className="shrink-0 space-y-2">
            {Array.from({ length: 4 }).map((_, index) => (
              <Skeleton key={index} className="h-11 w-full rounded-lg" />
            ))}
          </div>
        ) : boqLines.length === 0 ? (
          <p className="shrink-0 rounded-lg bg-muted/40 px-3 py-6 text-center text-sm text-muted-foreground">This project has no BOQ lines yet.</p>
        ) : shown.length === 0 ? (
          <p className="shrink-0 rounded-lg bg-muted/40 px-3 py-6 text-center text-sm text-muted-foreground">
            {search.trim() ? "Nothing matches." : `No BOQ lines in ${scope}.`}
          </p>
        ) : (
          // A table (the user, 2026-11-28: "keep this in tabular format"): a row links its line — tap
          // anywhere on it, or its SL No, which is the row's button for the keyboard.
          <div className="flex min-h-0 flex-col overflow-hidden rounded-lg border border-border/60">
            {/* On a phone the unit rides with the quantity and the scope under the description, so
                nothing sits off to the side; from sm up each has its own column. */}
            <Table stickyHeader aria-label="BOQ lines" containerClassName="min-h-0" className="table-fixed">
              <colgroup>
                <col className="w-[72px] sm:w-[84px]" />
                <col />
                <col className="hidden w-[68px] sm:table-column" />
                <col className="w-[84px] sm:w-[108px]" />
                {which === "all" ? <col className="hidden w-[84px] sm:table-column" /> : null}
              </colgroup>
              <TableHeader>
                <TableRow>
                  <TableHead className="truncate">SL No</TableHead>
                  <TableHead className="truncate">Description</TableHead>
                  <TableHead className="hidden truncate sm:table-cell">Unit</TableHead>
                  <TableHead className="truncate text-right">
                    <span className="sm:hidden">Qty</span>
                    <span className="hidden sm:inline">Quantity</span>
                  </TableHead>
                  {which === "all" ? <TableHead className="hidden truncate sm:table-cell">Scope</TableHead> : null}
                </TableRow>
              </TableHeader>
              <TableBody>
                {shown.map((line) => {
                  const slNo = line.boqSlNo || line.erpSlNo || "—";
                  const current = line.id === linkedId;
                  return (
                    <TableRow
                      key={line.id}
                      aria-current={current ? "true" : undefined}
                      className={cn("cursor-pointer", current && "bg-indigo-50 hover:bg-indigo-50")}
                      onClick={() => onPick(line)}
                    >
                      <TableCell className="align-top">
                        <button
                          type="button"
                          // A long SL No (7.4.1.1.2) wraps rather than losing its last part.
                          className="block max-w-full break-all rounded text-left text-xs font-bold tabular-nums text-indigo-700 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                          aria-label={`Link BOQ ${slNo}: ${line.description}`}
                          title={`Link BOQ ${slNo}`}
                          onClick={(event) => {
                            event.stopPropagation();
                            onPick(line);
                          }}
                        >
                          {slNo}
                        </button>
                      </TableCell>
                      <TableCell className="align-top">
                        <span className="line-clamp-2 break-words" title={line.description}>
                          {line.description || "—"}
                        </span>
                        {which === "all" ? <span className="mt-0.5 block text-[11px] text-muted-foreground sm:hidden">{line.scope}</span> : null}
                        {current ? <span className="mt-0.5 block text-[11px] font-semibold text-indigo-700">Linked now</span> : null}
                      </TableCell>
                      <TableCell className="hidden truncate align-top sm:table-cell" title={line.unit}>
                        {line.unit || "—"}
                      </TableCell>
                      <TableCell
                        className="truncate text-right align-top tabular-nums"
                        title={`${line.boqQty > 0 ? formatQtyAt(line.boqQty, 3) : "—"} ${line.unit}`.trim()}
                      >
                        {line.boqQty > 0 ? formatQtyAt(line.boqQty, 3) : <span className="text-muted-foreground">—</span>}
                        {line.unit ? <span className="block truncate text-[11px] text-muted-foreground sm:hidden">{line.unit}</span> : null}
                      </TableCell>
                      {which === "all" ? <TableCell className="hidden truncate align-top sm:table-cell">{line.scope}</TableCell> : null}
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          </div>
        )}
        {matches.length > shown.length ? (
          <p className="shrink-0 text-xs text-muted-foreground">
            Showing {shown.length} of {matches.length} — type to narrow them.
          </p>
        ) : null}
      </DialogBody>
      <DialogFooter className="grid grid-cols-1 gap-2 sm:flex sm:gap-0">
        <Button variant="outline" onClick={onClose}>
          Cancel
        </Button>
      </DialogFooter>
    </>
  );
}

/**
 * What linking a line fills in on an item: whichever of its description, unit and quantity are
 * still blank — never what was typed, and never a locked unit.
 */
export function fillFromBoqLine<T extends { description: string; unit: string; qty: string }>(
  values: T,
  line: SiteBoqLine,
  { unitLocked = false }: { unitLocked?: boolean } = {},
): Partial<T> {
  const patch: Partial<T> = {};
  if (!values.description.trim() && line.description.trim()) patch.description = line.description.trim() as T["description"];
  if (!unitLocked && !values.unit.trim() && line.unit.trim()) patch.unit = line.unit.trim() as T["unit"];
  if (!values.qty.trim() && line.boqQty > 0) patch.qty = String(line.boqQty) as T["qty"];
  return patch;
}
