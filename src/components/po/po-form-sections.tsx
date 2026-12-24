"use client";

/**
 * The parts of the purchase order form around its items: who it is billed to and where the goods go,
 * what the order comes to with its discount, charges and GST, what the vendor quoted of those, the
 * terms, and the offer to go on with an order kept from before.
 */

import type { ReactNode } from "react";
import { AlertTriangle, Check, History, Plus } from "lucide-react";
import { FormField, type FormControlProps } from "@/components/indent/form-field";
import { PoSection } from "@/components/po/po-section";
import { PoValueBreakdown } from "@/components/po/po-value";
import { InfoTip } from "@/components/shared/info-tip";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { formatIsoDate } from "@/lib/iso-date";
import type { PoQuotedTerms, PoValue } from "@/lib/project-management-po-commercial";
import {
  PO_TERM_FIELDS,
  PO_VALUE_FIELDS,
  addToTerms,
  isPoQuoteExpired,
  poQuoteFacts,
  poQuoteTerms,
  poTermValue,
  type PoFormHeader,
  type PoHeaderField,
  type PoKeptDraft,
  type PoOrderBreakdown,
} from "@/lib/project-management-po-form";
import type { CompanyGstin } from "@/lib/project-management-po-print";
import { formatMoment, formatMoney } from "@/lib/project-management-po-register";
import { computeFlowDownCheck } from "@/lib/purchase-orders";
import type { RfqQuote } from "@/lib/rfq";
import type { Client } from "@/lib/types";
import { cn } from "@/lib/utils";

/** The control a header field lives in, for putting the cursor on it. */
export const poHeaderFieldId = (field: PoHeaderField): string => `po-${field}`;

type FieldSetting = { visible: boolean; required: boolean; label: string };

/** What a part of the form needs to draw header fields. */
interface PoHeaderProps {
  header: PoFormHeader;
  onChange: (patch: Partial<PoFormHeader>) => void;
  setting: (field: PoHeaderField) => FieldSetting;
  errorOf: (field: PoHeaderField) => string | undefined;
  disabled: boolean;
}

/** A header field that holds a number. */
function NumberField({
  field,
  max,
  info,
  header,
  onChange,
  setting,
  errorOf,
  disabled,
}: PoHeaderProps & { field: PoHeaderField; max?: number; info?: ReactNode }) {
  return (
    <FormField id={poHeaderFieldId(field)} setting={setting(field)} error={errorOf(field)} info={info}>
      {({ className, ...control }: FormControlProps) => (
        <Input
          {...control}
          type="number"
          inputMode="decimal"
          min="0"
          max={max}
          step="any"
          value={header[field]}
          disabled={disabled}
          onChange={(event) => onChange({ [field]: event.target.value })}
          // Scrolling the page over a focused number box must not change the number.
          onWheel={(event) => event.currentTarget.blur()}
          className={cn("tabular-nums", className)}
        />
      )}
    </FormField>
  );
}

/** Something about the order worth stopping for. */
export function PoFormWarning({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <p className={cn("flex items-start gap-1.5 text-xs font-medium text-amber-700", className)}>
      <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
      <span className="min-w-0">{children}</span>
    </p>
  );
}

/* ── billing and delivery ───────────────────────────────────────────────────────────────────── */

/** A select has no choice for "nothing", so the first one stands for it. */
const BY_PROJECT = "by-project";

/** Whom the vendor bills, and where the goods go. Both have an answer when they are left alone. */
export function PoBillingFields({
  gstins,
  projectGstin,
  site,
  header,
  onChange,
  setting,
  errorOf,
  disabled,
}: PoHeaderProps & {
  gstins: readonly CompanyGstin[];
  /** The one the project's bills go under; empty when the company has none on record. */
  projectGstin: string;
  /** The project's site; empty when its record does not say. */
  site: string;
}) {
  if (!setting("billToGstin").visible && !setting("deliverTo").visible) return null;
  const named = (entry: CompanyGstin) => `${entry.label}: ${entry.gstin}`;
  const byProject = gstins.find((entry) => entry.gstin === projectGstin);
  return (
    <div className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-2">
      <FormField
        id={poHeaderFieldId("billToGstin")}
        setting={setting("billToGstin")}
        error={errorOf("billToGstin")}
        info="The company's GSTIN on the vendor's copy. Left on the first choice, it is the one this project's bills go under, set in Expenses › Settings › GST registrations."
      >
        {({ className, ...control }: FormControlProps) => (
          <Select
            value={header.billToGstin || BY_PROJECT}
            disabled={disabled}
            onValueChange={(value) => onChange({ billToGstin: value === BY_PROJECT ? "" : value })}
          >
            <SelectTrigger {...control} className={cn("min-w-0 text-left [&>span]:truncate", className)}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={BY_PROJECT}>
                {byProject ? `By the project, ${named(byProject)}` : "By the project"}
              </SelectItem>
              {gstins.map((entry) => (
                <SelectItem key={entry.gstin} value={entry.gstin}>
                  {named(entry)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        )}
      </FormField>
      <FormField
        id={poHeaderFieldId("deliverTo")}
        setting={setting("deliverTo")}
        error={errorOf("deliverTo")}
        info="The address on the vendor's copy. Left empty, the copy gives the project's site."
      >
        {({ className, ...control }: FormControlProps) => (
          <Textarea
            {...control}
            rows={2}
            className={cn("min-h-[2.5rem] text-sm", className)}
            value={header.deliverTo}
            disabled={disabled}
            placeholder={site ? `The project's site: ${site}` : "Store or site, with the person to ask for"}
            onChange={(event) => onChange({ deliverTo: event.target.value })}
          />
        )}
      </FormField>
    </div>
  );
}

/* ── the value ──────────────────────────────────────────────────────────────────────────────── */

export interface PoQuoteOnOrder {
  rfqId: string;
  rfqNumber: string;
  quote: RfqQuote;
}

/**
 * The order value by where its lines came from, what is taken off and added to it, the total that
 * makes, and what the vendor quoted on top of the rates.
 */
export function PoOrderValueSection({
  breakdown,
  value,
  quotes,
  quoted,
  onFillQuoted,
  ...fields
}: PoHeaderProps & {
  breakdown: PoOrderBreakdown;
  /** What the order comes to with everything typed. */
  value: PoValue;
  quotes: readonly PoQuoteOnOrder[];
  /** What those quotes put into the fields of the form that are shown. */
  quoted: Partial<PoFormHeader>;
  onFillQuoted: () => void;
}) {
  const { header, onChange, setting, disabled } = fields;
  const hasField = (field: keyof PoQuotedTerms) => setting(field).visible;
  const valueFields = PO_VALUE_FIELDS.filter(hasField);
  const filling = Object.entries(quoted) as Array<[PoHeaderField, string]>;
  const isFilled = filling.every(([field, text]) => header[field].trim() === text);
  const hasSide = quotes.length > 0 || valueFields.length > 0 || value.hasTerms;
  return (
    <PoSection
      id="po-value-title"
      title="Order value"
      info={
        valueFields.length
          ? "The order value is the items added up; budgets and approvals by amount go by it. GST is worked out on that value less the discount, plus packing, freight and insurance. What is left empty is not put on the order."
          : undefined
      }
    >
      <div className={cn("grid grid-cols-1 gap-5", hasSide && "lg:grid-cols-2")}>
        <div className="min-w-0 space-y-4">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b text-xs text-muted-foreground">
                <th scope="col" className="py-1.5 pr-3 text-left font-medium">
                  Source
                </th>
                <th scope="col" className="px-3 py-1.5 text-right font-medium">
                  Items
                </th>
                <th scope="col" className="py-1.5 pl-3 text-right font-medium">
                  Amount
                </th>
              </tr>
            </thead>
            <tbody>
              {breakdown.groups.map((group) => (
                <tr key={group.source} className="border-b border-border/60">
                  <th scope="row" className="py-2 pr-3 text-left font-normal">
                    {group.label}
                  </th>
                  <td className="px-3 py-2 text-right tabular-nums">{group.count.toLocaleString("en-IN")}</td>
                  <td className="py-2 pl-3 text-right tabular-nums">{formatMoney(group.amount)}</td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr className="font-semibold">
                <th scope="row" className="py-2 pr-3 text-left">
                  Order value
                </th>
                <td className="px-3 py-2 text-right tabular-nums">{breakdown.count.toLocaleString("en-IN")}</td>
                <td className="py-2 pl-3 text-right text-base tabular-nums">{formatMoney(breakdown.total)}</td>
              </tr>
            </tfoot>
          </table>
          {valueFields.length ? (
            <div className="grid grid-cols-1 gap-4 min-[420px]:grid-cols-2">
              {valueFields.map((field) => (
                <NumberField
                  key={field}
                  {...fields}
                  field={field}
                  max={field === "gstPct" ? 100 : undefined}
                  info={field === "gstPct" ? "Enter 0 when no GST is added. Left empty, the order does not say." : undefined}
                />
              ))}
            </div>
          ) : null}
        </div>

        {hasSide ? (
          <div className="min-w-0 space-y-4 lg:border-l lg:pl-5">
            {value.hasTerms ? (
              <PoValueBreakdown value={value} className="rounded-lg bg-muted/40 px-3 py-2" />
            ) : valueFields.length ? (
              <p className="text-sm text-muted-foreground">
                No discount, charges or GST yet. The total to pay is worked out here once one is entered.
              </p>
            ) : null}
            {filling.length ? (
              <div className="flex flex-wrap items-center gap-2">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={disabled || isFilled}
                  onClick={onFillQuoted}
                >
                  {isFilled ? (
                    <Check className="mr-1.5 h-4 w-4" aria-hidden="true" />
                  ) : (
                    <Plus className="mr-1.5 h-4 w-4" aria-hidden="true" />
                  )}
                  {isFilled ? "Filled in as quoted" : "Fill in as quoted"}
                </Button>
                <InfoTip label="About filling in as quoted">
                  Puts the discount, charges, GST, payment terms and delivery time of the quote into this order. Of a quote
                  with only some of its items here, the amounts are shared by value.
                </InfoTip>
              </div>
            ) : null}
            {quotes.map(({ rfqId, rfqNumber, quote }) => {
              const facts = poQuoteFacts(quote);
              // Only what this form has no field for.
              const block = poQuoteTerms(rfqNumber, quote, hasField);
              const isAdded = header.terms.includes(block);
              const canAdd = Boolean(block) && setting("terms").visible;
              return (
                <div key={rfqId} className="min-w-0">
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                    <h3 className="min-w-0 break-words text-sm font-semibold">Quoted for {rfqNumber}</h3>
                    <InfoTip label={`About the quote for ${rfqNumber}`}>
                      What the vendor quoted besides the rates. The amounts are for the whole RFQ, whichever of its items are on
                      this order.
                    </InfoTip>
                    {canAdd ? (
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        className="ml-auto"
                        disabled={disabled || isAdded}
                        onClick={() => onChange({ terms: addToTerms(header.terms, block) })}
                        aria-label={isAdded ? `The quote for ${rfqNumber} is in the terms` : `Add the quote for ${rfqNumber} to the terms`}
                      >
                        {isAdded ? (
                          <Check className="mr-1.5 h-4 w-4" aria-hidden="true" />
                        ) : (
                          <Plus className="mr-1.5 h-4 w-4" aria-hidden="true" />
                        )}
                        {isAdded ? "In the terms" : "Add to terms"}
                      </Button>
                    ) : null}
                  </div>
                  {facts.length ? (
                    <dl className="mt-1.5 grid grid-cols-1 gap-x-6 gap-y-1 text-sm sm:grid-cols-2">
                      {facts.map((fact) => (
                        <div key={fact.label} className="flex min-w-0 justify-between gap-3">
                          <dt className="shrink-0 text-muted-foreground">{fact.label}</dt>
                          <dd className="min-w-0 break-words text-right tabular-nums">{fact.value}</dd>
                        </div>
                      ))}
                    </dl>
                  ) : (
                    <p className="mt-1 text-sm text-muted-foreground">Nothing was quoted besides the rates.</p>
                  )}
                  {isPoQuoteExpired(quote, header.poDate) ? (
                    <PoFormWarning className="mt-1.5">
                      This quote was valid until {formatIsoDate(quote.validityDate)}, before the PO date. Confirm the rates with the
                      vendor.
                    </PoFormWarning>
                  ) : null}
                </div>
              );
            })}
          </div>
        ) : null}
      </div>
    </PoSection>
  );
}

/* ── the terms ──────────────────────────────────────────────────────────────────────────────── */

const TEXT_TERMS = [
  { field: "paymentTerms", placeholder: "30 days credit" },
  { field: "deliveryTime", placeholder: "4 weeks from order" },
] as const;

const NUMBER_TERMS = [
  { field: "warrantyMonths", max: undefined },
  { field: "ldRatePct", max: 100 },
  { field: "ldCapPct", max: 100 },
  { field: "performanceSecurityPct", max: 100 },
] as const;

interface PoTermsProps extends PoHeaderProps {
  client: Client | null;
  /** The client's terms could not be read, so nothing can be said about them. */
  clientFailed: boolean;
}

/** The terms of an order. Left out when Field Control hides them all. */
export function PoTermsSection({ isNew, ...props }: PoTermsProps & { isNew: boolean }) {
  const { setting, client } = props;
  if (!PO_TERM_FIELDS.some((field) => setting(field).visible)) return null;
  const info = !client
    ? `Choose a client for this project under Settings, Clients, and the figures ${isNew ? "start from" : "are checked against"} the client's contract.`
    : isNew
      ? `The figures start from ${client.name}'s contract. They are checked against it again when the order is issued, and a weaker term then needs a reason.`
      : `They are checked against ${client.name}'s contract when the order is issued, and a weaker term then needs a reason.`;
  return (
    <PoSection id="po-terms-title" title="Terms" info={info}>
      <PoTermsFields {...props} />
    </PoSection>
  );
}

/** The terms the vendor is held to, set against what the client's contract asks for. */
function PoTermsFields({ client, clientFailed, ...fields }: PoTermsProps) {
  const { header, onChange, setting, errorOf, disabled } = fields;
  const textTerms = TEXT_TERMS.filter(({ field }) => setting(field).visible);
  const numberTerms = NUMBER_TERMS.filter(({ field }) => setting(field).visible);
  const obligations = computeFlowDownCheck(client, {
    warrantyMonths: poTermValue(header.warrantyMonths) ?? undefined,
    ldRatePct: poTermValue(header.ldRatePct) ?? undefined,
    ldCapPct: poTermValue(header.ldCapPct) ?? undefined,
    performanceSecurityPct: poTermValue(header.performanceSecurityPct) ?? undefined,
  });
  const gaps = obligations.filter((obligation) => obligation.status === "gap");
  const toConfirm = obligations.filter((obligation) => obligation.status === "informational");

  return (
    <div className="space-y-4">
      {clientFailed ? (
        <PoFormWarning>
          The client&apos;s contract terms could not be read. Check these figures against the contract yourself.
        </PoFormWarning>
      ) : null}
      {textTerms.length ? (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          {textTerms.map(({ field, placeholder }) => (
            <FormField key={field} id={poHeaderFieldId(field)} setting={setting(field)} error={errorOf(field)}>
              {(control: FormControlProps) => (
                <Input
                  {...control}
                  value={header[field]}
                  disabled={disabled}
                  placeholder={placeholder}
                  onChange={(event) => onChange({ [field]: event.target.value })}
                />
              )}
            </FormField>
          ))}
        </div>
      ) : null}
      {numberTerms.length ? (
        <div className="grid grid-cols-1 gap-4 min-[420px]:grid-cols-2 lg:grid-cols-4">
          {numberTerms.map(({ field, max }) => (
            <NumberField key={field} {...fields} field={field} max={max} />
          ))}
        </div>
      ) : null}
      {gaps.length || toConfirm.length ? (
        <div className="space-y-1">
          {gaps.map((gap) => (
            <PoFormWarning key={gap.key}>
              {gap.label}: the client&apos;s contract asks for {gap.clientValue}, this order has{" "}
              {gap.poValue === "Not set" ? "nothing set" : gap.poValue}.
            </PoFormWarning>
          ))}
          {toConfirm.map((entry) => (
            <p key={entry.key} className="text-xs text-muted-foreground">
              {entry.label} in the client&apos;s contract: {entry.clientValue}. Make sure the terms cover it.
            </p>
          ))}
        </div>
      ) : null}
      <FormField id={poHeaderFieldId("terms")} setting={setting("terms")} error={errorOf("terms")}>
        {({ className, ...control }: FormControlProps) => (
          <Textarea
            {...control}
            rows={5}
            className={cn("min-h-[7rem] text-sm", className)}
            value={header.terms}
            disabled={disabled}
            placeholder="Inspection, test certificates, packing, transit, anything else agreed…"
            onChange={(event) => onChange({ terms: event.target.value })}
          />
        )}
      </FormField>
    </div>
  );
}

/** Offers the order that was being written the last time and never saved. */
export function PoKeptDraftOffer({
  draft,
  vendorName,
  onContinue,
  onDiscard,
}: {
  draft: PoKeptDraft;
  vendorName: string;
  onContinue: () => void;
  onDiscard: () => void;
}) {
  const count = draft.lines.length;
  const savedAt = formatMoment(draft.savedAt);
  return (
    <div className="flex flex-col gap-3 rounded-2xl border border-violet-200 bg-violet-50 px-4 py-3 text-sm text-violet-900 sm:flex-row sm:items-center">
      <div className="flex min-w-0 flex-1 items-start gap-2.5">
        <History className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
        <p className="min-w-0 break-words">
          <span className="font-semibold">An order you did not save is kept on this computer</span>
          {`: ${count.toLocaleString("en-IN")} item${count === 1 ? "" : "s"}${vendorName ? ` for ${vendorName}` : ""}${savedAt ? `, from ${savedAt}` : ""}.`}
        </p>
      </div>
      <div className="flex shrink-0 gap-2">
        <Button type="button" variant="outline" size="sm" className="flex-1 sm:flex-none" onClick={onDiscard}>
          Discard it
        </Button>
        <Button type="button" size="sm" className="flex-1 sm:flex-none" onClick={onContinue}>
          Continue with it
        </Button>
      </div>
    </div>
  );
}
