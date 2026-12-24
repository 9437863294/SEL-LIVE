"use client";

/**
 * The items of a purchase order, as they are typed in.
 *
 * One set of controls that rearranges itself: a card per line on a phone or a narrow window, one row
 * per line where there is room. `PmDataList` draws every cell twice (card and row), which for a form
 * means two inputs with one name, no usable ids, and no way to put the cursor on a mistake.
 *
 * What the BOQ still leaves to order follows the quantity as it is typed. A missing quantity is only
 * reported once a save has been tried; everything worth a second look is said at once.
 */

import type { KeyboardEvent, ReactNode } from "react";
import { AlertTriangle, ClipboardList, FileText, Info, Library, PackagePlus, ShoppingCart, Trash2 } from "lucide-react";
import { FieldError, INVALID_CONTROL, focusField } from "@/components/indent/form-field";
import type { PoOfferTab } from "@/components/po/po-add-items-dialog";
import { PmEmptyState } from "@/components/project-management/pm-shell";
import { pmStatusTone } from "@/components/project-management/pm-status-tones";
import { ClampedText } from "@/components/shared/clamped-text";
import { InfoTip } from "@/components/shared/info-tip";
import { StatusBadge } from "@/components/shared/status-badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { MDL_CLOSED_STATUSES, type MdlOverallStatus } from "@/lib/mdl";
import {
  isBlankPoLine,
  poLineAmount,
  poLineSourceText,
  type PoFormLine,
  type PoLineCheck,
  type PoLineField,
  type PoOrderBreakdown,
} from "@/lib/project-management-po-form";
import { formatMoney } from "@/lib/project-management-po-register";
import { formatQuantity } from "@/lib/quantity-format";
import { cn } from "@/lib/utils";

/** The control a field of a line lives in, for putting the cursor on it. `line` is the line itself. */
export const poLineFieldId = (lineId: string, field: PoLineField | "unit"): string => `po-line-${lineId}-${field}`;

/** The first of the buttons that add items, where the page goes when the order has none. */
export const PO_ADD_ITEMS_ID = "po-add-items";

/** The row layout from `xl`; what was asked for and the BOQ quantity join it from `2xl`. */
const ROW_COLUMNS =
  "xl:grid-cols-[1.5rem_minmax(11rem,1fr)_minmax(6.5rem,9rem)_3.5rem_minmax(6rem,7.5rem)_6rem_6.5rem_8.25rem_2.25rem] 2xl:grid-cols-[1.5rem_minmax(11rem,1fr)_10.5rem_3.5rem_5.5rem_5.5rem_minmax(6.5rem,8rem)_6.5rem_7rem_9rem_2.25rem]";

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

/** Where a "left" figure comes from. */
function LeftTip({ check, unit }: { check: PoLineCheck; unit: string }) {
  const left = check.leftQty ?? 0;
  const rows: Array<[string, string]> = [
    ["BOQ quantity", formatQuantity(check.boqQty ?? 0)],
    ["On other orders, drafts included", `− ${formatQuantity(check.otherQty)}`],
    ["On this order", `− ${formatQuantity(check.thisQty)}`],
  ];
  return (
    <InfoTip label="How the quantity left is worked out">
      <dl className="space-y-1">
        {rows.map(([label, value]) => (
          <div key={label} className="flex justify-between gap-3">
            <dt>{label}</dt>
            <dd className="shrink-0 tabular-nums">{value}</dd>
          </div>
        ))}
        <div className="flex justify-between gap-3 border-t pt-1 font-semibold">
          <dt>
            {left < 0 ? "More than the BOQ" : "Left to order"}
            {unit ? ` (${unit})` : ""}
          </dt>
          <dd className="shrink-0 tabular-nums">{formatQuantity(Math.abs(left))}</dd>
        </div>
      </dl>
    </InfoTip>
  );
}

/** Something about a line worth reading; none of it stops the order. */
function LineNote({ tone, children }: { tone: "warning" | "info"; children: ReactNode }) {
  const Icon = tone === "warning" ? AlertTriangle : Info;
  return (
    <p
      className={cn(
        "flex items-start gap-1.5 text-xs",
        tone === "warning" ? "font-medium text-amber-700" : "text-muted-foreground",
      )}
    >
      <Icon className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
      <span className="min-w-0">{children}</span>
    </p>
  );
}

export function PoLineEditor({
  lines,
  tip,
  checks,
  breakdown,
  onPatch,
  onRemove,
  drawingStatusOf,
  reviewIds,
  onReview,
  showMissing,
  error,
  disabled,
  onAddFrom,
  onAddTyped,
}: {
  lines: readonly PoFormLine[];
  /** More to know about these items, behind the (i) of the heading. */
  tip?: string;
  checks: ReadonlyMap<string, PoLineCheck>;
  breakdown: PoOrderBreakdown;
  onPatch: (lineId: string, patch: Partial<Pick<PoFormLine, "description" | "unit" | "qty" | "rate">>) => void;
  onRemove: (lineId: string) => void;
  /** The state of a BOQ item's drawing, or null when it needs none. */
  drawingStatusOf: (boqItemId: string) => MdlOverallStatus | null;
  /** BOQ items whose approved drawing should be reviewed again. */
  reviewIds: ReadonlySet<string>;
  onReview: (boqItemId: string, isWanted: boolean) => void;
  /** A save has been tried: say what is missing, not only what looks wrong. */
  showMissing: boolean;
  /** What is wrong with the list as a whole: that it is empty. */
  error?: string;
  disabled: boolean;
  onAddFrom: (tab: PoOfferTab) => void;
  onAddTyped: () => void;
}) {
  /** Enter goes down the column, as in a spreadsheet. */
  const moveDown = (event: KeyboardEvent<HTMLInputElement>, index: number, field: "qty" | "rate") => {
    if (event.key !== "Enter") return;
    event.preventDefault();
    const next = lines[index + 1];
    if (next) focusField(poLineFieldId(next.id, field));
  };

  return (
    <section
      aria-labelledby="po-items-title"
      className="overflow-hidden rounded-2xl border border-border/60 bg-card shadow-sm"
    >
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1 border-b px-4 py-3 sm:px-5">
        <h2 id="po-items-title" className="text-base font-semibold">
          Items
        </h2>
        <InfoTip label="About the items">
          Add what the vendor quoted, lines of approved indents, supply items straight from the BOQ, or type in something
          none of them has. An RFQ item can go on one order only; ordering it closes it on the RFQ.
          {tip ? ` ${tip}` : ""}
        </InfoTip>
        {error ? (
          <FieldError className="w-full" id="po-items-error">
            {error}
          </FieldError>
        ) : null}
      </div>

      {lines.length ? (
        <>
          <div
            aria-hidden="true"
            className={cn(
              "hidden border-b bg-muted/40 px-3 py-2 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground xl:grid xl:items-center xl:gap-x-2",
              ROW_COLUMNS,
            )}
          >
            <span>#</span>
            <span>Description</span>
            <span>Source</span>
            <span>Unit</span>
            <span className="hidden text-right 2xl:block">Asked for</span>
            <span className="hidden text-right 2xl:block">BOQ qty</span>
            <span className="text-right">Left after</span>
            <span className="text-right">Quantity</span>
            <span className="text-right">Rate</span>
            <span className="text-right">Amount</span>
            <span />
          </div>

          <ol className="divide-y divide-border/60">
            {lines.map((line, index) => {
              const check = checks.get(line.id);
              const isTyped = line.source === "manual";
              const messageId = `po-line-${line.id}-message`;
              // A figure that was typed wrong is said at once; one still to be typed, only after a save was tried.
              const errorOf = (field: PoLineField): string | undefined => {
                const message = check?.errors[field];
                if (!message) return undefined;
                const isTypedWrong = (field === "qty" || field === "rate") && line[field].trim() !== "";
                return showMissing || field === "line" || isTypedWrong ? message : undefined;
              };
              const shownErrors = (["line", "description", "qty", "rate"] as const).flatMap((field) => errorOf(field) ?? []);
              const fieldProps = (field: PoLineField | "unit") => ({
                id: poLineFieldId(line.id, field),
                disabled,
                ...(field !== "unit" && errorOf(field)
                  ? { "aria-invalid": true as const, "aria-describedby": messageId }
                  : {}),
              });
              const inputClass = (field: PoLineField | "unit") =>
                cn("h-10 xl:h-9", field !== "unit" && errorOf(field) && INVALID_CONTROL);
              const left = check?.leftQty ?? null;
              const drawing = line.boqItemId ? drawingStatusOf(line.boqItemId) : null;
              const hasMessages = shownErrors.length > 0 || Boolean(check?.notes.length) || Boolean(drawing);

              return (
                <li
                  key={line.id}
                  id={poLineFieldId(line.id, "line")}
                  tabIndex={-1}
                  className={cn(
                    "grid grid-cols-2 gap-x-3 gap-y-2.5 px-4 py-3 focus:outline-none focus-visible:bg-muted sm:grid-cols-4 sm:px-5 xl:items-center xl:gap-x-2 xl:gap-y-1.5 xl:px-3 xl:py-2",
                    ROW_COLUMNS,
                  )}
                >
                  <div className="col-span-full flex items-center justify-between gap-2 xl:hidden">
                    <span className="min-w-0 truncate text-xs font-semibold text-muted-foreground">
                      Item {index + 1} · {poLineSourceText(line)}
                    </span>
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      className="-mr-2 text-rose-700 hover:text-rose-800"
                      disabled={disabled}
                      onClick={() => onRemove(line.id)}
                      aria-label={`Remove item ${index + 1}`}
                    >
                      <Trash2 className="mr-1.5 h-4 w-4" aria-hidden="true" />
                      Remove
                    </Button>
                  </div>

                  <span className="hidden text-xs tabular-nums text-muted-foreground xl:block">{index + 1}</span>

                  <LineCell
                    label="Description"
                    controlId={isTyped ? poLineFieldId(line.id, "description") : undefined}
                    className="col-span-full xl:col-span-1"
                  >
                    {isTyped ? (
                      <Input
                        {...fieldProps("description")}
                        value={line.description}
                        onChange={(event) => onPatch(line.id, { description: event.target.value })}
                        placeholder="What is ordered"
                        className={inputClass("description")}
                      />
                    ) : (
                      <ClampedText
                        text={line.description}
                        empty="No description"
                        className="text-sm font-medium xl:font-normal"
                      />
                    )}
                  </LineCell>

                  {/* On a card the source is beside the item's number. */}
                  <LineCell label="Source" className="max-xl:hidden">
                    <LineValue className="text-xs xl:text-left" title={poLineSourceText(line)}>
                      {poLineSourceText(line)}
                    </LineValue>
                  </LineCell>

                  <LineCell label="Unit" controlId={isTyped ? poLineFieldId(line.id, "unit") : undefined}>
                    {isTyped ? (
                      <Input
                        {...fieldProps("unit")}
                        value={line.unit}
                        onChange={(event) => onPatch(line.id, { unit: event.target.value })}
                        placeholder="Nos"
                        className={cn("xl:px-2", inputClass("unit"))}
                      />
                    ) : (
                      <LineValue className="xl:text-left" title={line.unit || undefined}>
                        {line.unit || "—"}
                      </LineValue>
                    )}
                  </LineCell>

                  {/* Figures a line does not have are left off its card; its row keeps a dash. */}
                  <LineCell
                    label={line.source === "rfq" ? "RFQ quantity" : "Indent quantity"}
                    className={cn("xl:hidden 2xl:block", line.askedQty === null && "max-xl:hidden")}
                  >
                    <LineValue>{line.askedQty === null ? "—" : formatQuantity(line.askedQty)}</LineValue>
                  </LineCell>

                  <LineCell
                    label="BOQ quantity"
                    className={cn("xl:hidden 2xl:block", check?.boqQty == null && "max-xl:hidden")}
                  >
                    <LineValue>{check?.boqQty == null ? "—" : formatQuantity(check.boqQty)}</LineValue>
                  </LineCell>

                  <LineCell label="Left to order after this" className={left === null ? "max-xl:hidden" : undefined}>
                    {check && left !== null ? (
                      <span className="flex min-w-0 items-center gap-1 xl:justify-end">
                        <LineValue className={left < 0 ? "font-semibold text-amber-700" : undefined}>
                          {left < 0 ? `Over ${formatQuantity(-left)}` : formatQuantity(left)}
                        </LineValue>
                        <LeftTip check={check} unit={line.unit} />
                      </span>
                    ) : (
                      <LineValue className="text-muted-foreground">—</LineValue>
                    )}
                  </LineCell>

                  <LineCell label="Order quantity *" controlId={poLineFieldId(line.id, "qty")}>
                    <Input
                      {...fieldProps("qty")}
                      type="number"
                      inputMode="decimal"
                      step="any"
                      min="0"
                      value={line.qty}
                      onChange={(event) => onPatch(line.id, { qty: event.target.value })}
                      onKeyDown={(event) => moveDown(event, index, "qty")}
                      // Scrolling the page over a focused number box must not change the number.
                      onWheel={(event) => event.currentTarget.blur()}
                      className={cn("tabular-nums xl:px-2 xl:text-right", inputClass("qty"))}
                    />
                  </LineCell>

                  <LineCell label="Rate (₹)" controlId={poLineFieldId(line.id, "rate")}>
                    <Input
                      {...fieldProps("rate")}
                      type="number"
                      inputMode="decimal"
                      step="any"
                      min="0"
                      value={line.rate}
                      onChange={(event) => onPatch(line.id, { rate: event.target.value })}
                      onKeyDown={(event) => moveDown(event, index, "rate")}
                      onWheel={(event) => event.currentTarget.blur()}
                      className={cn("tabular-nums xl:px-2 xl:text-right", inputClass("rate"))}
                    />
                  </LineCell>

                  <LineCell label="Amount">
                    <LineValue className="font-medium max-xl:py-2.5" title={formatMoney(poLineAmount(line))}>
                      {isBlankPoLine(line) ? "—" : formatMoney(poLineAmount(line))}
                    </LineValue>
                  </LineCell>

                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    className="hidden h-9 w-9 text-muted-foreground hover:text-rose-700 xl:inline-flex"
                    disabled={disabled}
                    onClick={() => onRemove(line.id)}
                    aria-label={`Remove item ${index + 1}`}
                  >
                    <Trash2 className="h-4 w-4" aria-hidden="true" />
                  </Button>

                  {hasMessages ? (
                    <div className="col-span-full space-y-1 xl:pl-8">
                      {shownErrors.length ? (
                        <div id={messageId} className="space-y-1">
                          {shownErrors.map((message) => (
                            <FieldError key={message}>{message}</FieldError>
                          ))}
                        </div>
                      ) : null}
                      {check?.notes.map((note) => (
                        <LineNote key={note.text} tone={note.tone}>
                          {note.text}
                        </LineNote>
                      ))}
                      {drawing ? (
                        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
                          <span className="flex items-center gap-1.5">
                            Drawing
                            <StatusBadge status={drawing} tone={pmStatusTone(drawing)} />
                          </span>
                          {MDL_CLOSED_STATUSES.includes(drawing) ? (
                            <label className="flex min-h-9 cursor-pointer items-center gap-2 xl:min-h-7">
                              <Checkbox
                                checked={reviewIds.has(line.boqItemId)}
                                disabled={disabled}
                                onCheckedChange={(state) => onReview(line.boqItemId, state === true)}
                              />
                              Send the drawing for review again
                            </label>
                          ) : null}
                        </div>
                      ) : null}
                    </div>
                  ) : null}
                </li>
              );
            })}
          </ol>
        </>
      ) : (
        <PmEmptyState
          icon={ShoppingCart}
          title="No items yet"
          description="Add them from the vendor's quotes, an indent or the BOQ, or type them in."
        />
      )}

      <div className="flex flex-col gap-3 border-t bg-muted/40 px-4 py-3 sm:px-5 lg:flex-row lg:items-center lg:justify-between">
        <div className="grid grid-cols-1 gap-2 min-[420px]:grid-cols-2 sm:flex sm:flex-wrap">
          <Button
            type="button"
            id={PO_ADD_ITEMS_ID}
            variant="outline"
            size="sm"
            disabled={disabled}
            aria-describedby={error ? "po-items-error" : undefined}
            onClick={() => onAddFrom("rfq")}
          >
            <FileText className="mr-1.5 h-4 w-4" aria-hidden="true" /> From RFQ quotes
          </Button>
          <Button type="button" variant="outline" size="sm" disabled={disabled} onClick={() => onAddFrom("indent")}>
            <ClipboardList className="mr-1.5 h-4 w-4" aria-hidden="true" /> From indents
          </Button>
          <Button type="button" variant="outline" size="sm" disabled={disabled} onClick={() => onAddFrom("boq")}>
            <Library className="mr-1.5 h-4 w-4" aria-hidden="true" /> From BOQ
          </Button>
          <Button type="button" variant="outline" size="sm" disabled={disabled} onClick={onAddTyped}>
            <PackagePlus className="mr-1.5 h-4 w-4" aria-hidden="true" /> Type an item
          </Button>
        </div>
        <dl className="flex flex-wrap items-baseline justify-between gap-x-6 gap-y-1 text-sm lg:justify-end">
          <div className="flex items-baseline gap-1.5">
            <dt className="text-muted-foreground">Items</dt>
            <dd className="font-semibold tabular-nums">{breakdown.count}</dd>
          </div>
          <div className="flex items-baseline gap-1.5">
            <dt className="text-muted-foreground">Order value</dt>
            <dd className="text-base font-bold tabular-nums">{formatMoney(breakdown.total)}</dd>
          </div>
        </dl>
      </div>
    </section>
  );
}
