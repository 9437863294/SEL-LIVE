/**
 * The arithmetic behind New Internal Transfer: what kind of transfer a row is, what a batch does to
 * each account, the amount in words, and the per-mode limits worth warning about.
 *
 * Importless, so `node --test` loads it directly (tests/bank-balance-transfer.test.mjs).
 */

export type AccountKind = 'Cash Credit' | 'Current Account';

export type TransferKind = 'draw' | 'repay' | 'cc' | 'move';

export const TRANSFER_KIND_LABEL: Record<TransferKind, string> = {
  draw: 'Drawing from cash credit',
  repay: 'Repaying cash credit',
  cc: 'Cash credit to cash credit',
  move: 'Between current accounts',
};

/** What a transfer from one kind of account to another amounts to. */
export function transferKind(from: AccountKind | undefined, to: AccountKind | undefined): TransferKind | null {
  if (!from || !to) return null;
  if (from === 'Cash Credit') return to === 'Cash Credit' ? 'cc' : 'draw';
  return to === 'Cash Credit' ? 'repay' : 'move';
}

export interface TransferRowFigures {
  fromAccountId: string;
  toAccountId: string;
  amount: number;
}

/**
 * Each account's net movement across the batch: money in positive, money out negative. Rows
 * without two different accounts or an amount move nothing.
 */
export function batchEffects(rows: TransferRowFigures[]): Map<string, number> {
  const effects = new Map<string, number>();
  for (const row of rows) {
    const amount = Number(row.amount) || 0;
    if (!(amount > 0) || !row.fromAccountId || !row.toAccountId || row.fromAccountId === row.toAccountId) continue;
    effects.set(row.fromAccountId, (effects.get(row.fromAccountId) ?? 0) - amount);
    effects.set(row.toAccountId, (effects.get(row.toAccountId) ?? 0) + amount);
  }
  return effects;
}

/** An amount as it is stored: whole paise. */
export const transferAmount = (value: number) => Math.round((Number(value) || 0) * 100) / 100;

/** A transfer's leg as read back before it is rewritten; null when it is no longer there. */
export interface TransferLeg {
  contraId?: string;
  type?: string;
  accountId?: string;
  amount?: number;
}

/**
 * Whether a transfer can still be rewritten: exactly one Debit and one Credit, both still there and
 * still what the person editing was shown. Null when it can; otherwise what to tell them.
 */
export function transferEditProblem(
  legs: ReadonlyArray<TransferLeg | null | undefined>,
  shown: { contraId: string; fromAccountId: string; toAccountId: string; amount: number },
): string | null {
  const present = legs.filter((leg): leg is TransferLeg => !!leg && leg.contraId === shown.contraId);
  if (!present.length || present.length < legs.length) {
    return 'This transfer was changed or deleted by someone else while you had it open. Nothing was saved; reload the list and try again.';
  }
  const out = present.filter((leg) => leg.type === 'Debit');
  const into = present.filter((leg) => leg.type === 'Credit');
  if (out.length !== 1 || into.length !== 1) {
    return `This transfer has ${present.length} ledger entries instead of 2, so it cannot be edited. Delete it and enter it again.`;
  }
  const same =
    out[0].accountId === shown.fromAccountId &&
    into[0].accountId === shown.toAccountId &&
    transferAmount(out[0].amount ?? 0) === transferAmount(shown.amount);
  return same ? null : 'This transfer was changed by someone else while you had it open. Nothing was saved; reload the list and try again.';
}

/** What a typed amount reads as: digits and one decimal point, commas and spaces ignored. */
export function parseAmountInput(text: string): string {
  const cleaned = text.replace(/[^0-9.]/g, '');
  const [whole, ...rest] = cleaned.split('.');
  return rest.length ? `${whole}.${rest.join('').slice(0, 2)}` : whole;
}

export const TRANSFER_MODES = ['Internal', 'NEFT', 'RTGS', 'IMPS', 'Cheque'] as const;
export type TransferMode = (typeof TRANSFER_MODES)[number];

export const IMPS_LIMIT = 500000;
export const RTGS_MINIMUM = 200000;

/** The payment-system limits a mode carries, as a warning — the bank refuses, not this form. */
export function modeWarning(mode: string, amount: number): string | null {
  if (mode === 'IMPS' && amount > IMPS_LIMIT) return 'IMPS is capped at ₹5 lakh per transfer — use NEFT or RTGS for this amount.';
  if (mode === 'RTGS' && amount > 0 && amount < RTGS_MINIMUM) return 'RTGS is for ₹2 lakh and above — use NEFT or IMPS for a smaller amount.';
  return null;
}

// ── Amount in words, the Indian way (lakh, crore) ───────────────────────────────────────────

const ONES = ['', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve', 'thirteen', 'fourteen', 'fifteen', 'sixteen', 'seventeen', 'eighteen', 'nineteen'];
const TENS = ['', '', 'twenty', 'thirty', 'forty', 'fifty', 'sixty', 'seventy', 'eighty', 'ninety'];

const twoDigits = (n: number) => (n < 20 ? ONES[n] : `${TENS[Math.floor(n / 10)]}${n % 10 ? `-${ONES[n % 10]}` : ''}`);
const threeDigits = (n: number) => [Math.floor(n / 100) ? `${ONES[Math.floor(n / 100)]} hundred` : '', n % 100 ? twoDigits(n % 100) : ''].filter(Boolean).join(' ');

function integerWords(value: number): string {
  let n = Math.floor(value);
  if (n === 0) return '';
  const crore = Math.floor(n / 1e7);
  n %= 1e7;
  const lakh = Math.floor(n / 1e5);
  n %= 1e5;
  const thousand = Math.floor(n / 1e3);
  n %= 1e3;
  return [
    crore ? `${crore >= 1000 ? integerWords(crore) : threeDigits(crore)} crore` : '',
    lakh ? `${twoDigits(lakh)} lakh` : '',
    thousand ? `${twoDigits(thousand)} thousand` : '',
    n ? threeDigits(n) : '',
  ]
    .filter(Boolean)
    .join(' ');
}

/** "One lakh twenty-five thousand rupees only"; '' for nothing. */
export function rupeesInWords(value: number): string {
  // Rounded to paise first, so a sum like 236858.99999999997 reads as the ₹2,36,859 it is.
  const total = Math.round(Math.abs(Number(value) || 0) * 100);
  const rupees = Math.floor(total / 100);
  const paise = total % 100;
  if (!rupees && !paise) return '';
  const parts = [
    rupees ? `${integerWords(rupees)} ${rupees === 1 ? 'rupee' : 'rupees'}` : '',
    paise ? `${twoDigits(paise)} paise` : '',
  ].filter(Boolean);
  const text = `${parts.join(' and ')} only`;
  return text.charAt(0).toUpperCase() + text.slice(1);
}
