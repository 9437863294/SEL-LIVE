"use client";

/**
 * Chooses what an RFQ asks for: whole indents, or single lines of several. A chosen line stays
 * chosen while the list is searched or filtered, and the "Chosen items" filter brings them together.
 */

import { useMemo, useState } from "react";
import Link from "next/link";
import { AlertTriangle, ChevronDown, ChevronRight, ClipboardList } from "lucide-react";
import { FieldError } from "@/components/indent/form-field";
import { FILTER_SELECT } from "@/components/indent/table-parts";
import { PmEmptyState } from "@/components/project-management/pm-shell";
import { pmStatusTone } from "@/components/project-management/pm-status-tones";
import { usePaging } from "@/components/project-management/use-paging";
import { FilterBar } from "@/components/shared/filter-bar";
import { InfoTip } from "@/components/shared/info-tip";
import { Pager } from "@/components/shared/pager";
import { StatusBadge } from "@/components/shared/status-badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { formatIsoDate } from "@/lib/iso-date";
import type { PmCheckLevel } from "@/lib/project-management-checks";
import { checkIndentApproval } from "@/lib/project-management-indent-approval";
import { indentLineRef } from "@/lib/project-management-indent-register";
import {
  SOURCE_SHOWS,
  chosenSources,
  filterSources,
  firstFew,
  firstFewLines,
  sourcesOf,
  type RfqSource,
  type SourceShows,
} from "@/lib/project-management-rfq-form";
import { formatQuantity } from "@/lib/quantity-format";
import { cn } from "@/lib/utils";

const INDENTS_PER_PAGE = 10;
/** The same columns in the headings and in every indent, so they line up down the page. */
const lineGrid = "sm:grid-cols-[1.25rem_6rem_minmax(0,1fr)_7rem_4rem_12rem]";

const counted = (count: number, noun: string): string => `${count} ${noun}${count === 1 ? "" : "s"}`;

export function RfqSourcePicker({
  headingId,
  sources,
  chosen,
  approvalLevel,
  onChoose,
  error,
  disabled,
  newIndentHref,
}: {
  /** Names the section, and is where the page moves to when nothing is chosen. */
  headingId: string;
  sources: readonly RfqSource[];
  chosen: ReadonlySet<string>;
  /** Settings › Checks, "Indent approved before it is bought". */
  approvalLevel: PmCheckLevel;
  onChoose: (keys: readonly string[], isChosen: boolean) => void;
  error: string;
  disabled: boolean;
  newIndentHref: string | null;
}) {
  const [search, setSearch] = useState("");
  const [shows, setShows] = useState<SourceShows>("all");
  const [closedIds, setClosedIds] = useState<ReadonlySet<string>>(new Set());

  const shown = useMemo(
    () => filterSources(sources, { search, shows, chosen }),
    [sources, search, shows, chosen],
  );
  const choice = useMemo(() => chosenSources(sources, chosen), [sources, chosen]);
  const approval = useMemo(
    () => checkIndentApproval(approvalLevel, sourcesOf(sources, chosen)),
    [approvalLevel, sources, chosen],
  );
  const paging = usePaging(shown, INDENTS_PER_PAGE);
  const toFirstPage = () => paging.pager.onPage(1);

  const clearFilters = () => {
    setSearch("");
    setShows("all");
    toFirstPage();
  };
  const toggleOpen = (indentId: string) =>
    setClosedIds((current) => {
      const next = new Set(current);
      if (!next.delete(indentId)) next.add(indentId);
      return next;
    });

  return (
    <section
      aria-labelledby={headingId}
      className="space-y-3 rounded-2xl border border-border/60 bg-card p-4 shadow-sm sm:p-5"
    >
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
        <div className="flex items-center gap-1.5">
          <h2 id={headingId} tabIndex={-1} className="scroll-mt-24 text-base font-semibold focus:outline-none">
            Items
          </h2>
          <InfoTip label="About the items">
            Every indent that was not rejected or cancelled is listed, newest first. Tick a whole indent or single
            items. Quantities come from the indent and cannot be changed here. Settings › Checks says whether an
            indent has to be approved first.
          </InfoTip>
        </div>
        <p className="text-sm text-muted-foreground" aria-live="polite">
          {choice.itemCount
            ? `${counted(choice.itemCount, "item")} chosen from ${counted(choice.indentCount, "indent")}`
            : "None chosen"}
        </p>
      </div>

      {error ? <FieldError>{error}</FieldError> : null}

      {!sources.length ? (
        <PmEmptyState
          icon={ClipboardList}
          title="No indents to buy from yet"
          description="An RFQ asks vendors for the items of an indent. Raise the indent first."
          action={
            newIndentHref ? (
              <Button asChild size="sm">
                <Link href={newIndentHref}>New indent</Link>
              </Button>
            ) : null
          }
        />
      ) : (
        <>
          {approval.message ? (
            <Note>{approval.message}</Note>
          ) : choice.unapproved ? (
            <Note>
              {choice.unapproved === 1 ? "1 chosen item is" : `${choice.unapproved} chosen items are`} from an indent
              that is not approved yet. The quantity may still change, or the indent may be rejected.
            </Note>
          ) : null}
          {choice.repeated ? (
            <Note>
              {choice.repeated === 1 ? "1 chosen item is" : `${choice.repeated} chosen items are`} already on{" "}
              {firstFew(choice.onRfqs, 3)}. Ask again only if{" "}
              {choice.onRfqs.length === 1 ? "that RFQ is" : "those RFQs are"} not going ahead.
            </Note>
          ) : null}

          <FilterBar
            search={{
              value: search,
              onChange: (value) => {
                setSearch(value);
                toFirstPage();
              },
              placeholder: "Item, BOQ SL No, indent…",
              label: "Search the items by description, BOQ serial number or indent number",
            }}
            activeCount={shows === "all" ? 0 : 1}
            onClear={clearFilters}
            summary={`${shown.length} of ${counted(sources.length, "indent")}`}
          >
            <Select
              value={shows}
              onValueChange={(value) => {
                setShows(value as SourceShows);
                toFirstPage();
              }}
            >
              <SelectTrigger aria-label="Show" className={FILTER_SELECT}>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {SOURCE_SHOWS.map((option) => (
                  <SelectItem key={option.key} value={option.key}>
                    {option.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </FilterBar>

          {shown.length ? (
            <div>
              <div
                className={`hidden gap-x-3 px-4 pb-1.5 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground sm:grid ${lineGrid}`}
                aria-hidden="true"
              >
                <span />
                <span>BOQ SL No</span>
                <span>Item</span>
                <span className="text-right">Quantity</span>
                <span>Unit</span>
                <span>Already on</span>
              </div>
              <ul className="space-y-2.5">
                {paging.rows.map((source) => {
                  const picked = source.lines.filter((entry) => chosen.has(entry.key)).length;
                  const isOpen = !closedIds.has(source.id);
                  const Chevron = isOpen ? ChevronDown : ChevronRight;
                  const isHeld = approvalLevel === "stop" && !source.isApproved;
                  const heldId = isHeld ? `rfq-held-${source.id}` : undefined;
                  return (
                    <li key={source.id} className="overflow-hidden rounded-xl border border-border/60">
                      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 bg-muted/40 py-1.5 pl-3 pr-4">
                        <Checkbox
                          checked={picked === source.lines.length ? true : picked ? "indeterminate" : false}
                          disabled={disabled || isHeld}
                          aria-label={`Choose every item shown of ${source.indentNumber}`}
                          aria-describedby={heldId}
                          className="ml-1"
                          onCheckedChange={(checked) =>
                            onChoose(
                              source.lines.map((entry) => entry.key),
                              checked === true,
                            )
                          }
                        />
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          className="-ml-1 h-9 min-w-0 gap-1.5 px-1.5 font-semibold sm:h-8"
                          aria-expanded={isOpen}
                          onClick={() => toggleOpen(source.id)}
                        >
                          <Chevron className="h-4 w-4 shrink-0" aria-hidden="true" />
                          <span className="min-w-0 truncate">{source.indentNumber}</span>
                        </Button>
                        <StatusBadge status={source.status} tone={pmStatusTone(source.status)} />
                        {isHeld ? (
                          <span id={heldId} className="text-xs font-medium text-amber-800">
                            Cannot be chosen until it is approved
                          </span>
                        ) : null}
                        <span className="ml-auto flex flex-wrap items-center gap-x-4 text-xs tabular-nums text-muted-foreground">
                          {source.requiredDate ? <span>Required by {formatIsoDate(source.requiredDate)}</span> : null}
                          <span>
                            {picked
                              ? `${picked} of ${source.lines.length} chosen`
                              : counted(source.lines.length, "item")}
                          </span>
                        </span>
                      </div>
                      {isOpen ? (
                        <ul className="divide-y divide-border/60">
                          {source.lines.map(({ key, line, onRfqs }) => (
                            <li key={key}>
                              <label
                                className={cn(
                                  "grid min-h-11 grid-cols-[1.25rem_minmax(0,1fr)_auto] items-start gap-x-3 px-4 py-2 text-sm sm:min-h-0 sm:items-center",
                                  isHeld ? "cursor-not-allowed" : "cursor-pointer hover:bg-muted/30",
                                  lineGrid,
                                )}
                              >
                                <Checkbox
                                  className="mt-0.5 sm:mt-0"
                                  checked={chosen.has(key)}
                                  disabled={disabled || isHeld}
                                  aria-describedby={heldId}
                                  onCheckedChange={(checked) => onChoose([key], checked === true)}
                                />
                                <span className="break-words text-muted-foreground max-sm:text-xs">
                                  {indentLineRef(line)}
                                </span>
                                <span
                                  className="break-words max-sm:col-span-2 max-sm:col-start-2 max-sm:row-start-2 sm:line-clamp-2"
                                  title={line.description}
                                >
                                  {line.description || "—"}
                                </span>
                                <span className="whitespace-nowrap text-right tabular-nums max-sm:col-start-3 max-sm:row-start-1 max-sm:text-xs">
                                  {formatQuantity(line.requestedQty)}
                                  <span className="sm:hidden"> {line.unit}</span>
                                </span>
                                <span className="hidden break-words sm:block">{line.unit || "—"}</span>
                                {onRfqs.length ? (
                                  <span
                                    className="text-xs font-medium text-amber-800 max-sm:col-span-2 max-sm:col-start-2"
                                    title={onRfqs.join(", ")}
                                  >
                                    <span className="sm:sr-only">Already on</span>
                                    {firstFewLines(onRfqs, 2).map((number) => (
                                      <span key={number} className="block break-words">
                                        {number}
                                      </span>
                                    ))}
                                  </span>
                                ) : null}
                              </label>
                            </li>
                          ))}
                        </ul>
                      ) : null}
                    </li>
                  );
                })}
              </ul>
              {paging.pager.pages > 1 ? (
                <div className="mt-3">
                  {/* Pages of indents here, not of rows, so the size stays as it is. */}
                  <Pager {...paging.pager} onPageSize={undefined} />
                </div>
              ) : null}
            </div>
          ) : (
            <PmEmptyState
              icon={ClipboardList}
              title={shows === "chosen" && !search.trim() ? "Nothing is chosen yet" : "No items match these filters"}
              action={
                <Button type="button" variant="outline" size="sm" onClick={clearFilters}>
                  Clear filters
                </Button>
              }
            />
          )}
        </>
      )}
    </section>
  );
}

function Note({ children }: { children: React.ReactNode }) {
  return (
    <p className="flex items-start gap-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900">
      <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
      <span className="min-w-0 break-words">{children}</span>
    </p>
  );
}
