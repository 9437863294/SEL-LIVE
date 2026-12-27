/**
 * What the bill, certification and receipt forms work out from what is typed: amounts read as people
 * write them, the usual deductions, the year a bill is filed under, what a form still lacks, and how a
 * receipt is shared over its bills.
 *
 * Pure: no React, so the tests run it as it is.
 */

import { financialYearOf, isRetentionKind } from './calculations.ts';
import { roundMoney, subtractMoney, sumMoney, toPaise } from './money.ts';
import type { Bill, BillDeduction, BillTransactionType, DeductionTypeMaster } from './types';

/* ── amounts as typed ────────────────────────────────────────────────────── */

/** "₹ 5,00,000/-" without what is not the number; a typed minus of any kind becomes "-". */
const bareAmount = (text: string): string =>
  text
    .replace(/[,₹\s]/g, '')
    .replace(/\/-?$/, '')
    .replace(/^[−–]/, '-');

/** A typed amount as a number, or null when it is blank or cannot be read. */
export function parseAmount(text: string): number | null {
  const bare = bareAmount(text);
  return /^[-+]?(\d+\.?\d*|\.\d+)$/.test(bare) ? Number(bare) : null;
}

/** The same, with anything blank or unreadable as 0. */
export const typedAmount = (text: string): number => parseAmount(text) ?? 0;

/** "10470000" → "1,04,70,000", "1234.5" → "1,234.50". Text that is no amount comes back as it was typed. */
export function groupAmount(text: string): string {
  if (parseAmount(text) === null) return text;
  const bare = bareAmount(text);
  const [whole, paise] = bare.replace(/^[-+]/, '').split('.');
  return `${bare.startsWith('-') ? '-' : ''}${Number(whole).toLocaleString('en-IN')}${paise ? `.${paise.padEnd(2, '0')}` : ''}`;
}

/* ── usual deductions ────────────────────────────────────────────────────── */

/**
 * The heads "Same as last bill" puts on a bill: those the last bill of the same project and sub category
 * carried at a percentage, each at that bill's rate (as `defaultPercent`), if still active and not on this
 * bill yet. Every head's own default rate would not do: the master holds alternatives (retention against
 * the CPBG and against the invoice, cess that only civil work bears), and one press would add them all.
 * A retention bill claims retention back, so it is never offered a retention head; a credit note none.
 */
export function usualDeductionTypes(
  types: readonly DeductionTypeMaster[],
  bill: { transactionType: BillTransactionType; isRetentionBill: boolean; usedTypeIds: readonly string[] },
  last: readonly Pick<BillDeduction, 'deductionTypeId' | 'percentage'>[],
): DeductionTypeMaster[] {
  if (bill.transactionType === 'credit_note') return [];
  const rateOf = new Map(last.flatMap((line) => (line.percentage && line.percentage > 0 ? [[line.deductionTypeId, line.percentage] as const] : [])));
  return types
    .filter((type) => type.active && rateOf.has(type.id) && !bill.usedTypeIds.includes(type.id) && !(bill.isRetentionBill && isRetentionKind(type.kind)))
    .sort((a, b) => a.sequence - b.sequence)
    .map((type) => ({ ...type, calculation: 'percentage' as const, defaultPercent: rateOf.get(type.id) }));
}

/* ── the form's words ────────────────────────────────────────────────────── */

/** What the document is called in the form's title and on its Save button. */
export function documentName(transactionType: BillTransactionType, isRetentionBill: boolean): string {
  if (transactionType === 'credit_note') return 'credit note';
  if (transactionType === 'debit_note') return 'debit note';
  return isRetentionBill ? 'retention bill' : 'bill';
}

const inWords = (parts: readonly string[]) => (parts.length > 1 ? `${parts.slice(0, -1).join(', ')} and ${parts[parts.length - 1]}` : (parts[0] ?? ''));

/** "Choose the project and sub category, and enter the taxable amount." Null when nothing is missing. */
export function missingText(choose: readonly string[], enter: readonly string[]): string | null {
  const parts = [choose.length ? `choose the ${inWords(choose)}` : '', enter.length ? `enter the ${inWords(enter)}` : ''].filter(Boolean);
  if (!parts.length) return null;
  const text = parts.join(', and ');
  return `${text.charAt(0).toUpperCase()}${text.slice(1)}.`;
}

/* ── financial year ──────────────────────────────────────────────────────── */

/** "2026-27": two years that follow each other. */
export function isFinancialYear(text: string): boolean {
  const match = /^(\d{4})-(\d{2})$/.exec(text);
  return Boolean(match) && (Number(match?.[1]) + 1) % 100 === Number(match?.[2]);
}

/**
 * The year a bill will be filed under, and what to send for it. The server keeps a bill filed under
 * another year than its date's while that date stays, so nothing is sent until someone types here;
 * `typed` null is that. Clearing the box asks for the year of the bill date, which then has to be sent.
 */
export function filedYear(typed: string | null, billDate: string, existing?: Pick<Bill, 'billDate' | 'financialYear'>): { send: string | undefined; year: string; shown: string } {
  const ofDate = billDate ? financialYearOf(billDate) : '';
  const kept = existing && existing.billDate === billDate && existing.financialYear && existing.financialYear !== ofDate ? existing.financialYear : undefined;
  if (typed === null) return { send: undefined, year: kept ?? ofDate, shown: kept ?? '' };
  const year = typed.trim();
  if (!year) return { send: kept ? ofDate : undefined, year: ofDate, shown: '' };
  return { send: year, year, shown: typed };
}

/* ── receipts ────────────────────────────────────────────────────────────── */

interface ReceiptBill {
  id: string;
  transactionType: BillTransactionType;
  billDate: string;
  outstandingAmount: number;
}
interface ReceiptLine<B extends ReceiptBill> {
  bill: B;
  /** As typed. */
  amount: string;
}

const isNote = (bill: ReceiptBill) => bill.transactionType === 'credit_note' || bill.transactionType === 'debit_note';

/**
 * The receipt shared over its bills, oldest first, each up to what is open on it. Notes set off keep
 * their amounts, and the bills share the receipt plus what those take off. A bill the receipt does not
 * reach is left out rather than kept at ₹0, which could not be saved.
 */
export function allocateOldestFirst<B extends ReceiptBill, L extends ReceiptLine<B>>(lines: readonly L[], receipt: number): L[] {
  const isKept = (line: L) => isNote(line.bill) && Math.sign(line.bill.outstandingAmount) !== Math.sign(receipt);
  const setOff = sumMoney(lines.filter((line) => isNote(line.bill) && Math.sign(typedAmount(line.amount)) !== Math.sign(receipt)).map((line) => typedAmount(line.amount)));
  let left = subtractMoney(receipt, setOff);
  const shared: L[] = [];
  for (const line of [...lines].sort((a, b) => a.bill.billDate.localeCompare(b.bill.billDate))) {
    if (isKept(line)) {
      shared.push(line);
      continue;
    }
    const take = Math.max(0, Math.min(line.bill.outstandingAmount, left));
    left = subtractMoney(left, take);
    if (toPaise(take) !== 0) shared.push({ ...line, amount: String(take) });
  }
  return shared;
}

/**
 * How much of each credit note settles an invoice with `open` still due on it: oldest note first, up to
 * that amount, as the negative figures a receipt sets them off with. What is left stays on the note.
 */
export function setOffAgainst<B extends ReceiptBill>(open: number, notes: readonly B[]): { bill: B; amount: number }[] {
  let left = roundMoney(open);
  const used: { bill: B; amount: number }[] = [];
  for (const note of [...notes].sort((a, b) => a.billDate.localeCompare(b.billDate))) {
    const take = Math.min(left, Math.abs(note.outstandingAmount));
    if (!(toPaise(take) > 0)) continue;
    left = subtractMoney(left, take);
    used.push({ bill: note, amount: -take });
  }
  return used;
}

/** Bills and the credit notes set off against them come to exactly nothing: a receipt of ₹0 settles them. */
export const settlesWithoutMoney = (receipt: number, amounts: readonly number[]): boolean =>
  toPaise(receipt) === 0 && amounts.some((amount) => amount < 0) && amounts.some((amount) => amount > 0) && toPaise(sumMoney(amounts)) === 0;
