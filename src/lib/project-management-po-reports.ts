/**
 * What the purchase order reports work out: which order lines can be held against a BOQ budget price,
 * how each vendor and scope stands against it, what was ordered each month, and the Excel sheets.
 *
 * Pure (no Firebase, no React) so the figures on screen and in the file come from the same place.
 * Cancelled orders are left out throughout, except in the split by status.
 */

import {
  daysBetween,
  excelDay,
  poDue,
  poVendorKey,
  type PoBoqItemLite,
} from "./project-management-po-register.ts";
import { PO_STATUSES, toNumber, type POStatus, type PurchaseOrder } from "./purchase-orders.ts";

const tidy = (value: unknown): string => String(value ?? "").trim();

export const activePurchaseOrders = (orders: readonly PurchaseOrder[]): PurchaseOrder[] =>
  orders.filter((po) => po.status !== "Cancelled");

/** One order line whose BOQ item has a budget price to compare with. */
export interface PoBudgetLine {
  id: string;
  po: PurchaseOrder;
  boqSlNo: string;
  description: string;
  scope: string;
  unit: string;
  qty: number;
  /** Budget price of one unit, from the BOQ. */
  budgetPrice: number;
  budgetAmount: number;
  purchaseAmount: number;
  /** Budget less ordered: a saving when positive, an overrun when negative. */
  variance: number;
}

export function poBudgetLines(
  orders: readonly PurchaseOrder[],
  boqItemsById: ReadonlyMap<string, PoBoqItemLite>,
): PoBudgetLine[] {
  const lines: PoBudgetLine[] = [];
  for (const po of activePurchaseOrders(orders)) {
    (po.items ?? []).forEach((item, index) => {
      const boqItem = item.boqItemId ? boqItemsById.get(item.boqItemId) : undefined;
      const budgetPrice = toNumber(boqItem?.["Budget Price"]);
      if (!boqItem || !budgetPrice) return;
      const qty = toNumber(item.qty);
      const budgetAmount = budgetPrice * qty;
      const purchaseAmount = toNumber(item.amount);
      lines.push({
        id: `${po.id}:${index}`,
        po,
        boqSlNo: tidy(boqItem["BOQ SL No"]),
        description: tidy(item.description) || tidy(boqItem.Description) || "—",
        scope: tidy(boqItem["Scope 1"]) || "Ungrouped",
        unit: tidy(item.unit) || tidy(boqItem.Unit),
        qty,
        budgetPrice,
        budgetAmount,
        purchaseAmount,
        variance: budgetAmount - purchaseAmount,
      });
    });
  }
  return lines;
}

/** How many lines there are on orders still standing, with a budget price or not. */
export const poLineCount = (orders: readonly PurchaseOrder[]): number =>
  activePurchaseOrders(orders).reduce((count, po) => count + (po.items?.length ?? 0), 0);

export interface PoBudgetTotals {
  budget: number;
  purchase: number;
  variance: number;
  /** Of the budget, to one decimal; 0 when there is no budget to compare with. */
  variancePercent: number;
}

export function poBudgetTotals(lines: readonly PoBudgetLine[]): PoBudgetTotals {
  const budget = lines.reduce((sum, line) => sum + line.budgetAmount, 0);
  const purchase = lines.reduce((sum, line) => sum + line.purchaseAmount, 0);
  const variance = budget - purchase;
  return {
    budget,
    purchase,
    variance,
    variancePercent: budget ? Math.round((variance / budget) * 1000) / 10 : 0,
  };
}

export interface PoBudgetGroup {
  key: string;
  label: string;
  budget: number;
  purchase: number;
  percentUsed: number;
}

/** The lines added up by vendor, scope…, largest order value first. */
export function groupPoBudget(
  lines: readonly PoBudgetLine[],
  keyOf: (line: PoBudgetLine) => string,
  labelOf: (line: PoBudgetLine) => string,
): PoBudgetGroup[] {
  const groups = new Map<string, { label: string; budget: number; purchase: number }>();
  for (const line of lines) {
    const key = keyOf(line);
    const group = groups.get(key) ?? { label: labelOf(line), budget: 0, purchase: 0 };
    group.budget += line.budgetAmount;
    group.purchase += line.purchaseAmount;
    groups.set(key, group);
  }
  return [...groups]
    .map(([key, group]) => ({
      key,
      ...group,
      percentUsed: group.budget ? Math.round((group.purchase / group.budget) * 100) : 0,
    }))
    .sort((a, b) => b.purchase - a.purchase || a.label.localeCompare(b.label));
}

/** By vendor id, so a vendor whose name was corrected since is still one vendor. */
export const poBudgetByVendor = (lines: readonly PoBudgetLine[]): PoBudgetGroup[] =>
  groupPoBudget(
    lines,
    (line) => poVendorKey(line.po),
    (line) => tidy(line.po.vendorName) || "No vendor",
  );

export const poBudgetByScope = (lines: readonly PoBudgetLine[]): PoBudgetGroup[] =>
  groupPoBudget(
    lines,
    (line) => line.scope,
    (line) => line.scope,
  );

export function poValueByStatus(orders: readonly PurchaseOrder[]): Array<{ name: POStatus; value: number; count: number }> {
  return PO_STATUSES.map((status) => {
    const matching = orders.filter((po) => po.status === status);
    return {
      name: status,
      value: matching.reduce((sum, po) => sum + toNumber(po.totalAmount), 0),
      count: matching.length,
    };
  }).filter((entry) => entry.value > 0);
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

export interface PoMonth {
  /** `YYYY-MM` */
  month: string;
  /** "Dec 26" */
  label: string;
  amount: number;
  count: number;
}

/**
 * The value ordered each month, by PO date. A month with no order in between is kept as a zero, so
 * two bars side by side are always two months in a row.
 */
export function poValueByMonth(orders: readonly PurchaseOrder[]): PoMonth[] {
  const totals = new Map<number, { amount: number; count: number }>();
  for (const po of activePurchaseOrders(orders)) {
    // `daysBetween` is null for anything but a real date, such as a month typed as 13.
    if (daysBetween(po.poDate, po.poDate) === null) continue;
    const index = Number(po.poDate.slice(0, 4)) * 12 + Number(po.poDate.slice(5, 7)) - 1;
    const total = totals.get(index) ?? { amount: 0, count: 0 };
    total.amount += toNumber(po.totalAmount);
    total.count += 1;
    totals.set(index, total);
  }
  if (!totals.size) return [];
  const last = Math.max(...totals.keys());
  // A single mistyped year must not draw a century of empty months.
  const first = Math.max(Math.min(...totals.keys()), last - 35);
  return Array.from({ length: last - first + 1 }, (_, offset) => {
    const index = first + offset;
    const year = Math.floor(index / 12);
    const month = index % 12;
    return {
      month: `${year}-${String(month + 1).padStart(2, "0")}`,
      label: `${MONTHS[month]} ${String(year).slice(2)}`,
      amount: totals.get(index)?.amount ?? 0,
      count: totals.get(index)?.count ?? 0,
    };
  });
}

/** Orders past their end date and not received, the latest first. */
export const overduePurchaseOrders = (orders: readonly PurchaseOrder[], today: string): PurchaseOrder[] =>
  orders
    .filter((po) => poDue(po, today).kind === "overdue")
    .sort((a, b) => tidy(a.endDate).localeCompare(tidy(b.endDate)));

/* ── Excel ──────────────────────────────────────────────────────────────────────────────────── */

const MONEY_FORMAT = "#,##0.00";
const QTY_FORMAT = "#,##0.###";
const DATE_FORMAT = "dd-mmm-yyyy";

const groupColumns = (label: string) => [
  { header: label, key: "label", width: 36 },
  { header: "Budget (INR)", key: "budget", width: 18, numFmt: MONEY_FORMAT },
  { header: "Ordered (INR)", key: "purchase", width: 18, numFmt: MONEY_FORMAT },
  { header: "Saving (INR)", key: "variance", width: 18, numFmt: MONEY_FORMAT },
  { header: "Budget Used %", key: "percentUsed", width: 15 },
];

const groupRows = (groups: readonly PoBudgetGroup[]) =>
  groups.map((group) => ({
    label: group.label,
    budget: group.budget,
    purchase: group.purchase,
    variance: group.budget - group.purchase,
    percentUsed: group.percentUsed,
  }));

/** The reports as a workbook. A negative saving is an overrun. */
export function poReportSheets(
  orders: readonly PurchaseOrder[],
  lines: readonly PoBudgetLine[],
  today: string,
) {
  return [
    {
      name: "Against budget",
      columns: [
        { header: "PO Number", key: "poNumber", width: 24 },
        { header: "PO Date", key: "poDate", width: 13, numFmt: DATE_FORMAT },
        { header: "Vendor", key: "vendorName", width: 34 },
        { header: "Status", key: "status", width: 12 },
        { header: "BOQ SL No", key: "boqSlNo", width: 14 },
        { header: "Description", key: "description", width: 50 },
        { header: "Scope", key: "scope", width: 20 },
        { header: "Unit", key: "unit", width: 9 },
        { header: "Quantity", key: "qty", width: 13, numFmt: QTY_FORMAT },
        { header: "Budget Price (INR)", key: "budgetPrice", width: 17, numFmt: MONEY_FORMAT },
        { header: "Budget (INR)", key: "budgetAmount", width: 18, numFmt: MONEY_FORMAT },
        { header: "Ordered (INR)", key: "purchaseAmount", width: 18, numFmt: MONEY_FORMAT },
        { header: "Saving (INR)", key: "variance", width: 18, numFmt: MONEY_FORMAT },
      ],
      rows: lines.map((line) => ({
        poNumber: line.po.poNumber,
        poDate: excelDay(line.po.poDate),
        vendorName: tidy(line.po.vendorName),
        status: line.po.status,
        boqSlNo: line.boqSlNo,
        description: line.description,
        scope: line.scope,
        unit: line.unit,
        qty: line.qty,
        budgetPrice: line.budgetPrice,
        budgetAmount: line.budgetAmount,
        purchaseAmount: line.purchaseAmount,
        variance: line.variance,
      })),
    },
    { name: "By vendor", columns: groupColumns("Vendor"), rows: groupRows(poBudgetByVendor(lines)) },
    { name: "By scope", columns: groupColumns("Scope"), rows: groupRows(poBudgetByScope(lines)) },
    {
      name: "By month",
      columns: [
        { header: "Month", key: "month", width: 12 },
        { header: "Orders", key: "count", width: 10 },
        { header: "Ordered (INR)", key: "amount", width: 18, numFmt: MONEY_FORMAT },
      ],
      rows: poValueByMonth(orders).map(({ month, count, amount }) => ({ month, count, amount })),
    },
    {
      name: "Overdue",
      columns: [
        { header: "PO Number", key: "poNumber", width: 24 },
        { header: "Vendor", key: "vendorName", width: 34 },
        { header: "Status", key: "status", width: 12 },
        { header: "End Date", key: "endDate", width: 13, numFmt: DATE_FORMAT },
        { header: "Days Late", key: "days", width: 11 },
        { header: "Order Value (INR)", key: "value", width: 18, numFmt: MONEY_FORMAT },
      ],
      rows: overduePurchaseOrders(orders, today).map((po) => ({
        poNumber: po.poNumber,
        vendorName: tidy(po.vendorName),
        status: po.status,
        endDate: excelDay(po.endDate),
        days: poDue(po, today).days,
        value: toNumber(po.totalAmount),
      })),
    },
  ];
}
