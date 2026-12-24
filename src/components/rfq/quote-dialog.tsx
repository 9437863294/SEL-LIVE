"use client";

/**
 * Recording what one vendor quoted: a rate for each item, what it charges on the whole quote, and
 * its terms. What the quote comes to follows the typing.
 *
 * Give it a new `key` each time a quote is opened: it is open from the moment it is mounted, and
 * what is typed belongs to that vendor alone.
 */

import { useMemo, useState, type KeyboardEvent, type ReactNode } from "react";
import { Loader2, Save } from "lucide-react";
import { DialogFailure, useReturnFocus } from "@/components/indent/dialog-parts";
import { FieldError, FormField, INVALID_CONTROL, focusField } from "@/components/indent/form-field";
import { PM_DIALOG } from "@/components/project-management/pm-shell";
import { useUnsavedGuard } from "@/components/project-management/use-unsaved-guard";
import { ClampedText } from "@/components/shared/clamped-text";
import { ConfirmDialog } from "@/components/shared/confirm-dialog";
import { InfoTip } from "@/components/shared/info-tip";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { todayIso } from "@/lib/iso-date";
import type { ComparisonLine } from "@/lib/project-management-rfq-comparison";
import {
  quoteFigures,
  quoteFormFrom,
  quoteInputOf,
  quoteProblems,
  type QuoteAmount,
  type QuoteForm,
  type QuoteInput,
} from "@/lib/project-management-rfq-quote-form";
import { rfqItemRef } from "@/lib/project-management-rfq-register";
import { failureMessage } from "@/lib/project-management-supply-messages";
import { formatRate, formatRupees } from "@/lib/project-management-supply-money";
import { formatQuantity, toNumber } from "@/lib/quantity-format";
import type { RfqQuote } from "@/lib/rfq";
import { cn } from "@/lib/utils";

const CHARGES: ReadonlyArray<{ field: QuoteAmount; label: string }> = [
  { field: "discountAmount", label: "Discount (₹)" },
  { field: "packingForwardingAmount", label: "Packing and forwarding (₹)" },
  { field: "freightAmount", label: "Freight (₹)" },
  { field: "insuranceAmount", label: "Insurance (₹)" },
  { field: "gstPct", label: "GST (%)" },
];

/** One row per item from `lg`; below that each item is a small card. */
const ROW_COLUMNS = "lg:grid-cols-[4.5rem_minmax(12rem,1fr)_5.5rem_3.5rem_6.5rem_7.5rem_7rem]";

/** The control a field lives in: an RFQ item's id for its rate, else the form's own name for it. */
const quoteFieldId = (field: string): string => `quote-${field}`;

/** Scrolling over a focused number box must not change the number. */
const NUMBER_INPUT = {
  type: "number",
  inputMode: "decimal",
  step: "any",
  min: "0",
  onWheel: (event: { currentTarget: HTMLInputElement }) => event.currentTarget.blur(),
} as const;

function RateCell({ label, className, children }: { label: string; className?: string; children: ReactNode }) {
  return (
    <div className={cn("min-w-0", className)}>
      <span className="mb-0.5 block truncate text-[11px] font-medium text-muted-foreground lg:sr-only">{label}</span>
      {children}
    </div>
  );
}

export function QuoteDialog({
  rfqNumber,
  vendorName,
  lines,
  quote,
  onSave,
}: {
  rfqNumber: string;
  vendorName: string;
  /** The RFQ's items, each with the BOQ's rate to hold a quoted one against. */
  lines: ReadonlyArray<Pick<ComparisonLine, "item" | "boqRate">>;
  /** What this vendor quoted before, to correct. */
  quote: RfqQuote | undefined;
  /** Rejects with what went wrong; the dialog then stays open with everything typed. */
  onSave: (input: QuoteInput) => Promise<void>;
}) {
  const items = useMemo(() => lines.map((line) => line.item), [lines]);
  const [start] = useState(() => quoteFormFrom(quote, items, todayIso()));
  const [form, setForm] = useState<QuoteForm>(start);
  const [isOpen, setIsOpen] = useState(true);
  const [isLeaving, setIsLeaving] = useState(false);
  const [wasTried, setWasTried] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [failure, setFailure] = useState("");
  const returnFocus = useReturnFocus();

  const isDirty = isOpen && JSON.stringify(form) !== JSON.stringify(start);
  useUnsavedGuard(isDirty && !isSaving);

  const problems = quoteProblems(form, items);
  const errorOf = (field: string): string =>
    problems.find((problem) => problem.field === field && (wasTried || !problem.isMissing))?.message ?? "";
  const figures = quoteFigures(items, quoteInputOf(form));
  const quotedItems = figures.items.filter((line) => line.rate > 0).length;

  const set = (patch: Partial<QuoteForm>) => setForm((current) => ({ ...current, ...patch }));
  const requestClose = () => {
    if (isSaving) return;
    if (isDirty) setIsLeaving(true);
    else setIsOpen(false);
  };

  /** Enter goes down the rates, as in a spreadsheet. */
  const moveDown = (event: KeyboardEvent<HTMLInputElement>, index: number) => {
    if (event.key !== "Enter") return;
    event.preventDefault();
    const next = items[index + 1];
    if (next) focusField(quoteFieldId(next.rfqItemId));
  };

  const save = async () => {
    setWasTried(true);
    if (problems[0]) {
      focusField(quoteFieldId(problems[0].field));
      return;
    }
    setIsSaving(true);
    setFailure("");
    try {
      await onSave(quoteInputOf(form));
      setIsOpen(false);
    } catch (error) {
      console.error("Failed to save the quote:", error);
      setFailure(
        `The quote was not saved. ${failureMessage(error, "Check the internet and try again.")} What you typed is still here.`,
      );
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <>
      <Dialog open={isOpen} onOpenChange={(open) => (open ? undefined : requestClose())}>
        <DialogContent className={PM_DIALOG.contentTall} onCloseAutoFocus={returnFocus}>
          <DialogHeader className={PM_DIALOG.header}>
            <DialogTitle className="break-words leading-snug">Quote from {vendorName}</DialogTitle>
            <DialogDescription>
              {rfqNumber}. Rates are for one unit, without GST. Leave an item empty when the vendor did not quote it.
            </DialogDescription>
          </DialogHeader>

          <div className={cn(PM_DIALOG.bodyScroll, "sm:space-y-5")}>
            <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
              <FormField id={quoteFieldId("submittedDate")} setting={{ label: "Quote date" }}>
                {(control) => (
                  <Input
                    {...control}
                    type="date"
                    value={form.submittedDate}
                    disabled={isSaving}
                    onChange={(event) => set({ submittedDate: event.target.value })}
                  />
                )}
              </FormField>
              <FormField
                id={quoteFieldId("validityDate")}
                setting={{ label: "Valid until" }}
                error={errorOf("validityDate")}
              >
                {(control) => (
                  <Input
                    {...control}
                    type="date"
                    min={form.submittedDate || undefined}
                    value={form.validityDate}
                    disabled={isSaving}
                    onChange={(event) => set({ validityDate: event.target.value })}
                  />
                )}
              </FormField>
              <FormField id={quoteFieldId("paymentTerms")} setting={{ label: "Payment terms" }}>
                {(control) => (
                  <Input
                    {...control}
                    value={form.paymentTerms}
                    disabled={isSaving}
                    placeholder="30 days credit"
                    onChange={(event) => set({ paymentTerms: event.target.value })}
                  />
                )}
              </FormField>
              <FormField id={quoteFieldId("deliveryTime")} setting={{ label: "Delivery" }}>
                {(control) => (
                  <Input
                    {...control}
                    value={form.deliveryTime}
                    disabled={isSaving}
                    placeholder="4 weeks from order"
                    onChange={(event) => set({ deliveryTime: event.target.value })}
                  />
                )}
              </FormField>
            </div>

            <section aria-labelledby="quote-items-title">
              <h3 id="quote-items-title" className="mb-2 text-sm font-semibold">
                Rates
              </h3>
              <div className="overflow-hidden rounded-lg border border-border/60">
                <div
                  aria-hidden="true"
                  className={cn(
                    "hidden gap-x-3 border-b bg-muted/40 px-3 py-2 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground lg:grid",
                    ROW_COLUMNS,
                  )}
                >
                  <span>BOQ SL No</span>
                  <span>Item</span>
                  <span className="text-right">Quantity</span>
                  <span>Unit</span>
                  <span className="text-right">BOQ rate</span>
                  <span className="text-right">Rate (₹)</span>
                  <span className="text-right">Amount</span>
                </div>
                <ol className="divide-y divide-border/60">
                  {lines.map(({ item, boqRate }, index) => {
                    const id = quoteFieldId(item.rfqItemId);
                    const error = errorOf(item.rfqItemId);
                    const figure = figures.items[index];
                    return (
                      <li
                        key={item.rfqItemId}
                        className={cn(
                          "grid grid-cols-2 gap-x-3 gap-y-2 px-3 py-2.5 sm:grid-cols-4 lg:items-center lg:py-1.5",
                          ROW_COLUMNS,
                        )}
                      >
                        <span className="hidden truncate text-sm tabular-nums lg:block">{rfqItemRef(item)}</span>
                        <label htmlFor={id} className="col-span-full min-w-0 text-sm font-medium lg:col-span-1">
                          <ClampedText
                            text={item.description}
                            empty="No description"
                            lead={rfqItemRef(item)}
                            leadClassName="lg:hidden"
                          />
                          <span className="sr-only">, rate in rupees</span>
                        </label>
                        <RateCell label="Quantity" className="lg:text-right">
                          <span className="text-sm tabular-nums">
                            {formatQuantity(item.qty)}
                            <span className="lg:hidden"> {item.unit}</span>
                          </span>
                        </RateCell>
                        <span className="hidden truncate text-sm lg:block">{item.unit || "—"}</span>
                        <RateCell label="BOQ rate" className="lg:text-right">
                          <span className="text-sm tabular-nums text-muted-foreground">
                            {boqRate === null ? "—" : formatRate(boqRate)}
                          </span>
                        </RateCell>
                        <RateCell label="Rate (₹)">
                          <Input
                            {...NUMBER_INPUT}
                            id={id}
                            value={form.rates[item.rfqItemId] ?? ""}
                            disabled={isSaving}
                            placeholder="Not quoted"
                            aria-invalid={error ? true : undefined}
                            aria-describedby={error ? `${id}-error` : undefined}
                            className={cn("tabular-nums lg:h-9 lg:text-right", error && INVALID_CONTROL)}
                            onChange={(event) =>
                              set({ rates: { ...form.rates, [item.rfqItemId]: event.target.value } })
                            }
                            onKeyDown={(event) => moveDown(event, index)}
                          />
                        </RateCell>
                        <RateCell label="Amount" className="lg:text-right">
                          <span className="block truncate text-sm font-medium tabular-nums max-lg:pt-2.5">
                            {figure && figure.rate > 0 ? formatRupees(figure.amount) : "—"}
                          </span>
                        </RateCell>
                        {error ? (
                          <FieldError id={`${id}-error`} className="col-span-full">
                            {error}
                          </FieldError>
                        ) : null}
                      </li>
                    );
                  })}
                </ol>
              </div>
              {quotedItems > 0 && quotedItems < items.length ? (
                <p className="mt-1.5 text-xs font-medium text-amber-800">
                  {items.length - quotedItems === 1
                    ? "1 item has no rate and counts as not quoted."
                    : `${items.length - quotedItems} items have no rate and count as not quoted.`}
                </p>
              ) : null}
            </section>

            <section aria-labelledby="quote-charges-title">
              <div className="mb-2 flex items-center gap-1.5">
                <h3 id="quote-charges-title" className="text-sm font-semibold">
                  On the whole quote
                </h3>
                <InfoTip label="About the charges" className="hr-inline-action">
                  Amounts for the whole RFQ, not for one item. Leave empty what the vendor did not mention or has
                  already put in the rates. GST is kept apart from the cost that vendors are compared on, because it
                  comes back as input credit.
                </InfoTip>
              </div>
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
                {CHARGES.map(({ field, label }) => (
                  <FormField key={field} id={quoteFieldId(field)} setting={{ label }} error={errorOf(field)}>
                    {({ className, ...control }) => (
                      <Input
                        {...control}
                        {...NUMBER_INPUT}
                        className={cn("tabular-nums", className)}
                        value={form[field]}
                        disabled={isSaving}
                        onChange={(event) => set({ [field]: event.target.value })}
                      />
                    )}
                  </FormField>
                ))}
              </div>
            </section>

            <FormField id={quoteFieldId("remarks")} setting={{ label: "Remarks" }}>
              {(control) => (
                <Textarea
                  {...control}
                  rows={2}
                  className="min-h-[2.5rem] text-sm"
                  value={form.remarks}
                  disabled={isSaving}
                  placeholder="Anything else the vendor said: make, warranty, conditions"
                  onChange={(event) => set({ remarks: event.target.value })}
                />
              )}
            </FormField>
          </div>

          <div className="space-y-2 sm:shrink-0">
            <dl className="grid grid-cols-3 gap-2 rounded-lg bg-muted/40 px-3 py-2">
              {[
                { label: "Basic total", value: figures.totalAmount },
                { label: "Landed, without GST", value: figures.landedCost },
                {
                  label: toNumber(form.gstPct) > 0 ? "To pay, with GST" : "To pay, no GST given",
                  value: figures.cashOutflowInclGst,
                },
              ].map(({ label, value }) => (
                <div key={label} className="min-w-0">
                  <dt className="truncate text-[11px] text-muted-foreground" title={label}>
                    {label}
                  </dt>
                  <dd className="truncate text-sm font-semibold tabular-nums" title={formatRupees(value)}>
                    {formatRupees(value)}
                  </dd>
                </div>
              ))}
            </dl>
            <DialogFailure>{failure}</DialogFailure>
          </div>

          <DialogFooter className={PM_DIALOG.footer}>
            <Button type="button" variant="outline" disabled={isSaving} onClick={requestClose}>
              Cancel
            </Button>
            <Button type="button" disabled={isSaving} onClick={() => void save()}>
              {isSaving ? (
                <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden="true" />
              ) : (
                <Save className="mr-2 h-4 w-4" aria-hidden="true" />
              )}
              Save quote
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <ConfirmDialog
        open={isLeaving}
        onOpenChange={setIsLeaving}
        title="Leave without saving?"
        description={`What you typed for ${vendorName} will be lost.`}
        confirmLabel="Leave"
        cancelLabel="Keep typing"
        destructive
        onConfirm={() => setIsOpen(false)}
      />
    </>
  );
}
