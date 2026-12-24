/**
 * Rupee amounts on the Indent, RFQ and Requirement Planner screens: totals to the rupee, unit rates
 * to the paisa — a rate of ₹12.50 shown as ₹13 is a different price.
 *
 * Pure — no Firebase, no React.
 */

import { toNumber } from "./quantity-format.ts";

const TOTAL = new Intl.NumberFormat("en-IN", {
  style: "currency",
  currency: "INR",
  minimumFractionDigits: 0,
  maximumFractionDigits: 0,
});
const RATE = new Intl.NumberFormat("en-IN", {
  style: "currency",
  currency: "INR",
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

/** "₹4,27,872" — a value or a total. */
export const formatRupees = (value: unknown): string => TOTAL.format(toNumber(value));

/** "₹12.50" — the price of one unit. */
export const formatRate = (value: unknown): string => RATE.format(toNumber(value));
