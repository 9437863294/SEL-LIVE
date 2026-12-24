/**
 * What the two printed copies of a purchase order work out besides its lines: where the order
 * stands, when and where to deliver, the GSTIN it is billed to, what the vendor's copy is short of,
 * and, on the copy for approval, its value against the budget.
 *
 * Pure (no Firebase, no React) so the rules stay unit-testable. The budget comparison is the one the
 * print has always made.
 */

import { primaryGstin, type CompanyProfile } from "./company-profile.ts";
import { registrationLabel, resolveAttribution, type GstRegistrationsDoc } from "./gst-registrations.ts";
import { formatIsoDate } from "./iso-date.ts";
import type { PoBoqFacts } from "./project-management-po-record.ts";
import { toNumber, type PurchaseOrder } from "./purchase-orders.ts";

const tidy = (value: unknown): string => String(value ?? "").trim();

/** Which copy: the one sent to the vendor, or the one signed inside the company, with the budget. */
export type PoCopy = "vendor" | "approval";

/** What is said under the title of a copy the vendor may not act on; empty for any other. */
export const poCopyStanding = (po: Pick<PurchaseOrder, "status">): string =>
  po.status === "Draft" ? "Draft, not issued" : po.status === "Cancelled" ? "Cancelled, not valid" : "";

export function poDeliveryText({ startDate, endDate }: Pick<PurchaseOrder, "startDate" | "endDate">): string {
  if (startDate && endDate && startDate !== endDate) return `${formatIsoDate(startDate)} to ${formatIsoDate(endDate)}`;
  if (endDate) return `By ${formatIsoDate(endDate)}`;
  return startDate ? `From ${formatIsoDate(startDate)}` : "";
}

/** Where the goods go: the project's site and its place, once when they are the same. */
export function poSiteText(project: { projectSite?: unknown; location?: unknown } | undefined): string {
  const site = tidy(project?.projectSite);
  const place = tidy(project?.location);
  if (!site || !place) return site || place;
  return site.toLowerCase().includes(place.toLowerCase()) ? site : `${site}, ${place}`;
}

/* ── the GSTIN to bill to ───────────────────────────────────────────────────────────────────── */

export interface CompanyGstin {
  gstin: string;
  state: string;
  /** What the company calls it, "Odisha, Bhubaneswar". */
  label: string;
}

/**
 * The company's live registrations, one per state: from Expenses › GST registrations, where they are
 * kept, or the copies in the company profile when nothing is there.
 */
export function companyGstins(
  stored: GstRegistrationsDoc | null,
  profile: Pick<CompanyProfile, "gstRegistrations">,
): CompanyGstin[] {
  const live = (stored?.registrations ?? []).filter((entry) => entry.active && entry.gstin);
  return live.length
    ? live.map((entry) => ({ gstin: entry.gstin, state: entry.stateName, label: registrationLabel(entry) }))
    : profile.gstRegistrations.map(({ gstin, state, label }) => ({ gstin, state, label: label || state }));
}

/** The ones on offer, and the one an order was given even when it has been closed since. */
export function gstinsForOrder(
  stored: GstRegistrationsDoc | null,
  profile: Pick<CompanyProfile, "gstRegistrations">,
  own: string | undefined,
): CompanyGstin[] {
  const offered = companyGstins(stored, profile);
  const gstin = tidy(own);
  if (!gstin || offered.some((entry) => entry.gstin === gstin)) return offered;
  const closed = stored?.registrations.find((entry) => entry.gstin === gstin);
  return [...offered, { gstin, state: closed?.stateName ?? "", label: closed ? registrationLabel(closed) : "On this order" }];
}

/**
 * The registration the project's bills go under by the rule set in Expenses › GST registrations, so
 * the vendor is told the number the bill will be entered against. Without a rule for the project, the
 * company's main one.
 */
export function projectGstin(
  stored: GstRegistrationsDoc | null,
  profile: CompanyProfile,
  globalProjectId: string,
): string {
  const offered = companyGstins(stored, profile);
  const ruled = stored
    ? resolveAttribution({ projectId: globalProjectId }, stored.attribution, stored.maps, stored.registrations)
        .registrationId
    : "";
  const choice = stored?.registrations.find((entry) => entry.id === ruled)?.gstin || primaryGstin(profile) || "";
  return offered.some((entry) => entry.gstin === choice) ? choice : (offered[0]?.gstin ?? "");
}

/**
 * The company profile as one copy prints it: its letterhead gives the GSTIN the order is billed to,
 * and a copy that is not valid says so across every page.
 */
export function profileForCopy(
  profile: CompanyProfile,
  billedTo: CompanyGstin | null,
  watermark: string,
): CompanyProfile {
  return {
    ...profile,
    gstRegistrations: billedTo
      ? [
          { ...billedTo, primary: true },
          ...profile.gstRegistrations
            .filter((entry) => entry.gstin !== billedTo.gstin)
            .map((entry) => ({ ...entry, primary: false })),
        ]
      : profile.gstRegistrations,
    design: watermark
      ? { ...profile.design, letterhead: { ...profile.design.letterhead, watermark } }
      : profile.design,
  };
}

/** What the vendor's copy is short of, for the buyer to put right before it is sent. */
export function vendorCopyGaps({
  po,
  vendor,
  companyGstin,
  liveGstins,
}: {
  po: Pick<PurchaseOrder, "status" | "terms" | "gstPct" | "billToGstin">;
  vendor: { address?: string; gstin?: string } | null;
  /** The one this copy is billed to. */
  companyGstin: string;
  /** The company's registrations that are still in use. */
  liveGstins: readonly string[];
}): string[] {
  const gaps: string[] = [];
  if (!vendor) {
    gaps.push("This vendor has no record in Vendor Management, so the copy has no address or GSTIN for them.");
  } else {
    const missing = [tidy(vendor.address) ? "" : "address", tidy(vendor.gstin) ? "" : "GSTIN"].filter(Boolean);
    if (missing.length) gaps.push(`Vendor Management has no ${missing.join(" or ")} for this vendor.`);
  }
  if (!companyGstin) {
    gaps.push("The company has no GSTIN under Expenses › Settings › GST registrations, so the copy has none to bill to.");
  }
  const own = tidy(po.billToGstin);
  if (own && companyGstin && own !== companyGstin) {
    gaps.push(`The order is billed to ${own}, but this copy says ${companyGstin}.`);
  } else if (own && !liveGstins.includes(own)) {
    gaps.push(`${own}, the GSTIN on this order, is no longer in use under Expenses › Settings › GST registrations.`);
  }
  // Only while the order can still be changed.
  if (po.status === "Draft" && (po.gstPct ?? null) === null && !/\bgst\b|\btax/i.test(po.terms ?? "")) {
    gaps.push("The order does not say how much GST is added, or whether the rates include it.");
  }
  return gaps;
}

/* ── against the budget ─────────────────────────────────────────────────────────────────────── */

export interface PoBudgetComparison {
  /** Every line at its budget price. A line without one adds nothing. */
  total: number;
  /** The budget less the order's value: below zero is an overrun. */
  variance: number;
  /** Lines without a budget price, and what they are ordered at. */
  missing: number;
  missingValue: number;
}

export function poBudgetComparison(
  po: Pick<PurchaseOrder, "items" | "totalAmount">,
  boq: ReadonlyMap<string, PoBoqFacts>,
): PoBudgetComparison {
  let total = 0;
  let missing = 0;
  let missingValue = 0;
  for (const item of po.items ?? []) {
    const price = item.boqItemId ? (boq.get(item.boqItemId)?.budgetPrice ?? 0) : 0;
    total += price * toNumber(item.qty);
    if (price <= 0) {
      missing += 1;
      missingValue += toNumber(item.amount);
    }
  }
  return { total, variance: total - toNumber(po.totalAmount), missing, missingValue };
}
