"use client";

/**
 * The items of an indent, as they are typed in.
 *
 * One set of controls that rearranges itself: a card per line on a phone or a narrow window, one
 * row per line where there is room. `PmDataList` draws every cell twice (card and row), which for a
 * form means two inputs with one name, no usable ids, and no way to put the cursor on a mistake.
 *
 * What is still available is stated on every BOQ line, and what is left after this indent follows
 * the quantity as it is typed. A missing quantity is only reported once a save has been tried.
 */

import { useMemo, type KeyboardEvent, type ReactNode } from "react";
import Link from "next/link";
import { Library, PackagePlus, Plus, Trash2 } from "lucide-react";
import { BoqItemPicker } from "@/components/indent/boq-item-picker";
import { FieldError, INVALID_CONTROL, focusField } from "@/components/indent/form-field";
import { ClampedText } from "@/components/shared/clamped-text";
import { InfoTip } from "@/components/shared/info-tip";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  emptyIndentRow,
  exceedsAvailable,
  indentRowForBoqItem,
  indentRowProblem,
  indentRowRate,
  indentRowTotal,
  isBlankIndentRow,
  repeatedFreeRows,
  type IndentAvailability,
  type IndentBoqItem,
  type IndentFormRow,
  type IndentRowField,
} from "@/lib/project-management-indent-form";
import { variationRequestHref } from "@/lib/project-management-indent-quantities";
import { formatRate, formatRupees } from "@/lib/project-management-supply-money";
import { formatQuantity, toNumber } from "@/lib/quantity-format";
import { cn } from "@/lib/utils";

/** The control a field of a line lives in, for putting the cursor on it. */
export const indentFieldId = (rowId: string, field: IndentRowField): string => `indent-${rowId}-${field}`;

/** The row layout from `xl`; the BOQ quantity joins it from `2xl` (it is always on the card). */
const ROW_COLUMNS =
  "xl:grid-cols-[1.5rem_minmax(12rem,1fr)_3.5rem_5.5rem_6.5rem_5rem_6rem_6.5rem_2.25rem] 2xl:grid-cols-[1.5rem_minmax(12rem,1fr)_3.5rem_5.5rem_5.5rem_6.5rem_5rem_6rem_6.5rem_2.25rem]";

/** One value of a line: its label above it on a card, in the heading row (and read out) from `xl`. */
function LineCell({
  label,
  controlId,
  className,
  children,
}: {
  label: string;
  controlId?: string;
  className?: string;
  children: ReactNode;
}) {
  const labelClass = "mb-1 block truncate text-[11px] font-medium text-muted-foreground xl:sr-only";
  return (
    <div className={cn("min-w-0", className)}>
      {controlId ? (
        <label htmlFor={controlId} className={labelClass}>
          {label}
        </label>
      ) : (
        <span className={labelClass}>{label}</span>
      )}
      {children}
    </div>
  );
}

function LineValue({ children, className, title }: { children: ReactNode; className?: string; title?: string }) {
  return (
    <span className={cn("block truncate text-sm tabular-nums xl:text-right", className)} title={title}>
      {children}
    </span>
  );
}

/** Where an "available" figure comes from. */
function AvailabilityTip({ availability, unit }: { availability: IndentAvailability; unit: string }) {
  const { boqQty, surveyedQty, tolerancePct, approvedVariationQty, reservedQty, available } = availability;
  const lines: Array<[string, string]> = [
    ["BOQ quantity", formatQuantity(boqQty)],
    ...(surveyedQty !== null
      ? ([["Surveyed quantity (used instead)", formatQuantity(surveyedQty)]] as Array<[string, string]>)
      : []),
    [`Allowed over, ${formatQuantity(tolerancePct)}%`, `+ ${formatQuantity(((surveyedQty ?? boqQty) * tolerancePct) / 100)}`],
    [
      surveyedQty !== null && surveyedQty > boqQty ? "Approved variation beyond the survey" : "Approved variation",
      `+ ${formatQuantity(approvedVariationQty)}`,
    ],
    ["On approved indents", `− ${formatQuantity(reservedQty)}`],
  ];
  return (
    <InfoTip label="How the available quantity is worked out">
      <dl className="space-y-1">
        {lines.map(([label, value]) => (
          <div key={label} className="flex justify-between gap-3">
            <dt>{label}</dt>
            <dd className="shrink-0 tabular-nums">{value}</dd>
          </div>
        ))}
        <div className="flex justify-between gap-3 border-t pt-1 font-semibold">
          <dt>Available{unit ? ` (${unit})` : ""}</dt>
          <dd className="shrink-0 tabular-nums">{formatQuantity(available)}</dd>
        </div>
      </dl>
    </InfoTip>
  );
}

export function IndentLinesEditor({
  rows,
  onChange,
  boqItems,
  availabilityOf,
  showMissing,
  error,
  disabled,
  variationHref,
  onAddFromBoq,
}: {
  rows: readonly IndentFormRow[];
  onChange: (update: (rows: IndentFormRow[]) => IndentFormRow[]) => void;
  boqItems: readonly IndentBoqItem[];
  availabilityOf: (boqItemId: string) => IndentAvailability | null;
  /** A save has been tried: say what is missing, not only what is over the limit. */
  showMissing: boolean;
  /** What is wrong with the list as a whole, e.g. that it is empty. */
  error?: string;
  disabled: boolean;
  /** The variation screen of this project, `?project=` included, when this person may open it. */
  variationHref: string | null;
  onAddFromBoq: () => void;
}) {
  const usedIds = useMemo(() => new Set(rows.map((row) => row.boqItemId).filter(Boolean)), [rows]);
  const repeats = useMemo(() => repeatedFreeRows(rows), [rows]);

  const patchRow = (rowId: string, patch: Partial<IndentFormRow>) =>
    onChange((current) => current.map((row) => (row.rowId === rowId ? { ...row, ...patch } : row)));

  const addRow = (kind: IndentFormRow["kind"]) => {
    const row = emptyIndentRow(kind);
    // An untouched BOQ line above it is replaced rather than left empty.
    onChange((current) => [
      ...(current.length === 1 && isBlankIndentRow(current[0]) && current[0].kind !== kind ? [] : current),
      row,
    ]);
    focusField(indentFieldId(row.rowId, kind === "free" ? "description" : "item"));
  };

  const removeRow = (rowId: string) =>
    onChange((current) =>
      current.length > 1 ? current.filter((row) => row.rowId !== rowId) : [emptyIndentRow()],
    );

  /** Enter goes down the quantity column, as in a spreadsheet. */
  const moveDown = (event: KeyboardEvent<HTMLInputElement>, index: number) => {
    if (event.key !== "Enter") return;
    event.preventDefault();
    const next = rows[index + 1];
    if (next) focusField(indentFieldId(next.rowId, "qty"));
  };

  const totalAmount = rows.reduce((sum, row) => sum + indentRowTotal(row), 0);
  const itemCount = rows.filter((row) => !isBlankIndentRow(row)).length;

  return (
    <section
      aria-labelledby="indent-items-title"
      className="overflow-hidden rounded-2xl border border-border/60 bg-card shadow-sm"
    >
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1 border-b px-4 py-3 sm:px-5">
        <h2 id="indent-items-title" className="text-base font-semibold">
          Items
        </h2>
        <InfoTip label="About the items">
          Choose items from the BOQ, or add something the BOQ does not list, such as tools or consumables. A BOQ
          item can be indented up to what is still available; an item outside the BOQ has no such limit.
        </InfoTip>
        {error ? (
          <FieldError className="w-full" id="indent-items-error">
            {error}
          </FieldError>
        ) : null}
      </div>

      <div
        aria-hidden="true"
        className={cn(
          "hidden border-b bg-muted/40 px-3 py-2 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground xl:grid xl:items-center xl:gap-x-2",
          ROW_COLUMNS,
        )}
      >
        <span>#</span>
        <span>Item</span>
        <span>Unit</span>
        <span className="hidden text-right 2xl:block">BOQ qty</span>
        <span className="text-right">Available</span>
        <span className="text-right">Quantity</span>
        <span className="text-right">Left after</span>
        <span className="text-right">Rate</span>
        <span className="text-right">Amount</span>
        <span />
      </div>

      <ol className="divide-y divide-border/60">
        {rows.map((row, index) => {
          const isFree = row.kind === "free";
          const availability = !isFree && row.boqItemId ? availabilityOf(row.boqItemId) : null;
          const available = availability?.available ?? null;
          const requested = toNumber(row.requestedQty);
          const isOver = available !== null && requested > 0 && exceedsAvailable(requested, available);
          const problem = indentRowProblem(row, available);
          const isShort = isOver || (available !== null && available <= 0);
          // A shortage, or an item that has gone from the BOQ, is said at once; something not filled
          // in yet, only after a save was tried.
          const shown = problem && (showMissing || isShort || problem.field === "item") ? problem : null;
          const repeatOf = repeats.get(row.rowId);
          const messageId = `indent-${row.rowId}-message`;
          const fieldProps = (field: IndentRowField) => ({
            id: indentFieldId(row.rowId, field),
            disabled,
            ...(shown?.field === field ? { "aria-invalid": true as const, "aria-describedby": messageId } : {}),
          });
          const inputClass = (field: IndentRowField) =>
            cn("h-10 xl:h-9", shown?.field === field && INVALID_CONTROL);

          return (
            <li
              key={row.rowId}
              className={cn(
                "grid grid-cols-2 gap-x-3 gap-y-2.5 px-4 py-3 sm:grid-cols-4 sm:px-5 xl:items-center xl:gap-x-2 xl:gap-y-1 xl:px-3 xl:py-2",
                ROW_COLUMNS,
              )}
            >
              <div className="col-span-full flex items-center justify-between gap-2 xl:hidden">
                <span className="text-xs font-semibold text-muted-foreground">
                  Item {index + 1}
                  {isFree ? " · not in the BOQ" : ""}
                </span>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  className="-mr-2 text-rose-700 hover:text-rose-800"
                  disabled={disabled}
                  onClick={() => removeRow(row.rowId)}
                  aria-label={`Remove item ${index + 1}`}
                >
                  <Trash2 className="mr-1.5 h-4 w-4" aria-hidden="true" />
                  Remove
                </Button>
              </div>

              <span className="hidden text-xs tabular-nums text-muted-foreground xl:block">{index + 1}</span>

              <div className="col-span-full min-w-0 xl:col-span-1">
                {isFree ? (
                  <LineCell label="Description" controlId={indentFieldId(row.rowId, "description")}>
                    <div className="flex min-w-0 items-center gap-2">
                      <Input
                        {...fieldProps("description")}
                        value={row.description}
                        onChange={(event) => patchRow(row.rowId, { description: event.target.value })}
                        placeholder="What is needed"
                        className={cn("min-w-0 flex-1", inputClass("description"))}
                      />
                      <span className="hidden shrink-0 rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-medium text-slate-600 xl:inline-block">
                        Non-BOQ
                      </span>
                    </div>
                  </LineCell>
                ) : (
                  <>
                    <BoqItemPicker
                      id={indentFieldId(row.rowId, "item")}
                      label={`BOQ item ${index + 1}`}
                      items={boqItems}
                      selectedId={row.boqItemId}
                      storedName={[row.boqSlNo, row.description].filter(Boolean).join(" · ")}
                      usedIds={usedIds}
                      invalid={shown?.field === "item"}
                      describedBy={shown?.field === "item" ? messageId : undefined}
                      availableOf={(item) => availabilityOf(item.id)?.available ?? 0}
                      disabled={disabled}
                      onSelect={(item) => {
                        // The quantity belongs to the item: a different item starts empty.
                        if (item.id !== row.boqItemId) {
                          onChange((current) =>
                            current.map((entry) =>
                              entry.rowId === row.rowId ? indentRowForBoqItem(item, { rowId: row.rowId }) : entry,
                            ),
                          );
                        }
                        focusField(indentFieldId(row.rowId, "qty"));
                      }}
                    />
                    {row.description ? (
                      <div className="mt-1.5 xl:hidden">
                        <ClampedText text={row.description} className="text-xs text-muted-foreground" />
                      </div>
                    ) : null}
                  </>
                )}
              </div>

              <LineCell label="Unit" controlId={isFree ? indentFieldId(row.rowId, "unit") : undefined}>
                {isFree ? (
                  <Input
                    {...fieldProps("unit")}
                    value={row.unit}
                    onChange={(event) => patchRow(row.rowId, { unit: event.target.value })}
                    placeholder="Nos"
                    className={cn("xl:px-2", inputClass("unit"))}
                  />
                ) : (
                  <LineValue className="xl:text-left" title={row.unit || undefined}>
                    {row.unit || "—"}
                  </LineValue>
                )}
              </LineCell>

              {/* The three BOQ figures mean nothing for an item the BOQ does not list: off its card, a dash in its row. */}
              <LineCell label="BOQ quantity" className={cn("xl:hidden 2xl:block", isFree && "max-xl:hidden")}>
                <LineValue>{availability ? formatQuantity(availability.boqQty) : "—"}</LineValue>
              </LineCell>

              <LineCell label="Available" className={isFree ? "max-xl:hidden" : undefined}>
                {availability ? (
                  <span className="flex min-w-0 items-center gap-1 xl:justify-end">
                    <LineValue className={availability.available > 0 ? undefined : "font-semibold text-rose-700"}>
                      {formatQuantity(availability.available)}
                    </LineValue>
                    <AvailabilityTip availability={availability} unit={row.unit} />
                  </span>
                ) : (
                  <LineValue className="text-muted-foreground">{isFree ? "No limit" : "—"}</LineValue>
                )}
              </LineCell>

              <LineCell label="Quantity needed *" controlId={indentFieldId(row.rowId, "qty")}>
                <Input
                  {...fieldProps("qty")}
                  type="number"
                  inputMode="decimal"
                  step="any"
                  min="0"
                  value={row.requestedQty}
                  disabled={disabled || (!isFree && !row.boqItemId)}
                  onChange={(event) => patchRow(row.rowId, { requestedQty: event.target.value })}
                  onKeyDown={(event) => moveDown(event, index)}
                  // Scrolling the page over a focused number box must not change the number.
                  onWheel={(event) => event.currentTarget.blur()}
                  className={cn("tabular-nums xl:px-2 xl:text-right", inputClass("qty"))}
                />
              </LineCell>

              <LineCell label="Left after this" className={isFree ? "max-xl:hidden" : undefined}>
                <LineValue
                  className={isOver ? "font-semibold text-rose-700" : "text-muted-foreground"}
                  title={isOver ? "More than is available" : undefined}
                >
                  {available === null || requested <= 0
                    ? "—"
                    : isOver
                      ? `Over ${formatQuantity(requested - available)}`
                      : formatQuantity(Math.max(0, available - requested))}
                </LineValue>
              </LineCell>

              <LineCell
                label={isFree ? "Estimated rate" : "Budget rate"}
                controlId={isFree ? indentFieldId(row.rowId, "rate") : undefined}
              >
                {isFree ? (
                  <Input
                    {...fieldProps("rate")}
                    type="number"
                    inputMode="decimal"
                    step="any"
                    min="0"
                    value={row.rateInput}
                    onChange={(event) => patchRow(row.rowId, { rateInput: event.target.value })}
                    onWheel={(event) => event.currentTarget.blur()}
                    placeholder="If known"
                    className={cn("tabular-nums xl:px-2 xl:text-right", inputClass("rate"))}
                  />
                ) : (
                  <LineValue title={row.boqItemId ? formatRate(indentRowRate(row)) : undefined}>
                    {row.boqItemId ? formatRate(indentRowRate(row)) : "—"}
                  </LineValue>
                )}
              </LineCell>

              <LineCell label="Amount">
                <LineValue className="font-medium" title={formatRupees(indentRowTotal(row))}>
                  {isBlankIndentRow(row) ? "—" : formatRupees(indentRowTotal(row))}
                </LineValue>
              </LineCell>

              <Button
                type="button"
                variant="ghost"
                size="icon"
                className="hidden h-9 w-9 text-muted-foreground hover:text-rose-700 xl:inline-flex"
                disabled={disabled}
                onClick={() => removeRow(row.rowId)}
                aria-label={`Remove item ${index + 1}`}
              >
                <Trash2 className="h-4 w-4" aria-hidden="true" />
              </Button>

              {shown ? (
                <FieldError id={messageId} className="col-span-full xl:pl-8">
                  {shown.message}
                  {isShort ? (
                    <>
                      {" "}
                      If the site needs more, get a{" "}
                      {variationHref ? (
                        // A new tab: the lines typed so far stay where they are.
                        <Link
                          href={variationRequestHref(variationHref, {
                            boqItemId: row.boqItemId,
                            otherQty: availability?.reservedQty ?? 0,
                            thisQty: requested,
                          })}
                          target="_blank"
                          className="underline underline-offset-2"
                        >
                          variation order
                        </Link>
                      ) : (
                        "variation order"
                      )}{" "}
                      approved first.
                    </>
                  ) : null}
                </FieldError>
              ) : repeatOf ? (
                <p className="col-span-full text-xs font-medium text-amber-700 xl:pl-8">
                  This reads the same as item {repeatOf}. Remove one of them if it was added twice.
                </p>
              ) : null}
            </li>
          );
        })}
      </ol>

      <div className="flex flex-col gap-3 border-t bg-muted/40 px-4 py-3 sm:px-5 lg:flex-row lg:items-center lg:justify-between">
        <div className="grid grid-cols-1 gap-2 min-[420px]:grid-cols-2 sm:flex sm:flex-wrap">
          <Button type="button" variant="outline" size="sm" disabled={disabled} onClick={() => addRow("boq")}>
            <Plus className="mr-1.5 h-4 w-4" aria-hidden="true" /> Add BOQ item
          </Button>
          <Button type="button" variant="outline" size="sm" disabled={disabled} onClick={onAddFromBoq}>
            <Library className="mr-1.5 h-4 w-4" aria-hidden="true" /> Pick several
          </Button>
          <Button type="button" variant="outline" size="sm" disabled={disabled} onClick={() => addRow("free")}>
            <PackagePlus className="mr-1.5 h-4 w-4" aria-hidden="true" /> Add non-BOQ item
          </Button>
        </div>
        <dl className="flex flex-wrap items-baseline justify-between gap-x-6 gap-y-1 text-sm lg:justify-end">
          <div className="flex items-baseline gap-1.5">
            <dt className="text-muted-foreground">Items</dt>
            <dd className="font-semibold tabular-nums">{itemCount}</dd>
          </div>
          <div className="flex items-baseline gap-1.5">
            <dt className="text-muted-foreground">Indent value</dt>
            <dd className="text-base font-bold tabular-nums">{formatRupees(totalAmount)}</dd>
          </div>
        </dl>
      </div>
    </section>
  );
}
