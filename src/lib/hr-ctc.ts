/**
 * CTC basis: whether HR types and reads CTC as a year's figure or a month's
 * (HR Settings › Compensation › CTC basis).
 *
 * Every CTC is still stored as the annual figure. The grade bands, the compensation gate, the offer
 * and appointment letters, the reports and every record already written all work on that. This
 * setting changes only what people see and type: a monthly entry is multiplied by 12 on its way in,
 * and a monthly view divides by 12 and rounds to the rupee. Switching the setting migrates nothing
 * and can be undone at any time.
 *
 * Pure and import-free, so node tests and server code can use it; the browser keeps the live choice
 * in `hr-ctc-basis-store.ts`.
 */

/** Rupees, compact past a lakh: the same figures as `hrCurrency` in hr-policy.ts. */
function compactRupees(value: number): string {
  const amount = Number(value) || 0;
  const tenth = (n: number) => Math.round(n * 10) / 10;
  if (Math.abs(amount) >= 10_000_000) return `₹${tenth(amount / 10_000_000)}Cr`;
  if (Math.abs(amount) >= 100_000) return `₹${tenth(amount / 100_000)}L`;
  return new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 0 }).format(amount);
}

export type HrCtcBasis = 'annual' | 'monthly';

export const HR_CTC_BASES: ReadonlyArray<{ value: HrCtcBasis; label: string; hint: string }> = [
  { value: 'annual', label: 'Annual', hint: 'CTC is typed and shown as a year’s figure, e.g. ₹6,00,000 a year.' },
  { value: 'monthly', label: 'Monthly', hint: 'CTC is typed and shown as a month’s figure, e.g. ₹50,000 a month.' },
];

/** A stored or unknown value as a basis; anything but "monthly" is the annual default. */
export function hrCtcBasis(value: unknown): HrCtcBasis {
  return value === 'monthly' ? 'monthly' : 'annual';
}

/** The stored annual figure in the chosen basis: itself, or a twelfth of it to the rupee. */
export function ctcInBasis(annual: number | string | null | undefined, basis: HrCtcBasis): number {
  const amount = Number(annual) || 0;
  return basis === 'monthly' ? Math.round(amount / 12) : amount;
}

/** A figure typed in the chosen basis, as the annual figure that is stored. */
export function ctcToAnnual(entered: number | string | null | undefined, basis: HrCtcBasis): number {
  const amount = Number(entered) || 0;
  return basis === 'monthly' ? Math.round(amount * 12) : amount;
}

/** A stored annual figure as the text a CTC input starts with: blank for none. */
export function ctcInputText(annual: number | string | null | undefined, basis: HrCtcBasis): string {
  const amount = Number(annual) || 0;
  return amount > 0 ? String(ctcInBasis(amount, basis)) : '';
}

/**
 * What a CTC input holds, as the annual figure to store; undefined when it is blank.
 *
 * `previous` is the annual figure the input started from. When the text still shows that figure it
 * is kept exactly: a monthly view rounds ₹7,00,000 a year to ₹58,333 a month, and saving that back
 * untouched must not quietly turn it into ₹6,99,996.
 */
export function ctcFromInputText(
  text: string | number | null | undefined,
  basis: HrCtcBasis,
  previous?: number | null,
): number | undefined {
  const raw = String(text ?? '').trim();
  if (!raw) return undefined;
  const entered = Number(raw);
  if (!Number.isFinite(entered)) return undefined;
  if (previous && previous > 0 && ctcInBasis(previous, basis) === entered) return previous;
  return ctcToAnnual(entered, basis);
}

/** "a year" or "a month", after an amount or beside an input. */
export function ctcPeriodWords(basis: HrCtcBasis): string {
  return basis === 'monthly' ? 'a month' : 'a year';
}

/** "/yr" or "/mo", after an amount where space is short. */
export function ctcPeriodShort(basis: HrCtcBasis): string {
  return basis === 'monthly' ? '/mo' : '/yr';
}

/** "annual" or "monthly". */
export function ctcBasisAdjective(basis: HrCtcBasis): string {
  return basis === 'monthly' ? 'monthly' : 'annual';
}

/** A stored annual CTC as text in the chosen basis: "₹5.4L a year", or "₹45,000 a month". */
export function ctcText(
  annual: number | string | null | undefined,
  basis: HrCtcBasis,
  options: { exact?: boolean; period?: 'words' | 'short' | 'none' } = {},
): string {
  const amount = ctcInBasis(annual, basis);
  const figure = options.exact
    ? new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 0 }).format(amount)
    : compactRupees(amount);
  const period = options.period ?? 'words';
  if (period === 'none') return figure;
  return period === 'short' ? `${figure}${ctcPeriodShort(basis)}` : `${figure} ${ctcPeriodWords(basis)}`;
}

/** A band "₹4L – ₹6L a year" in the chosen basis. */
export function ctcRangeText(min: number | null | undefined, max: number | null | undefined, basis: HrCtcBasis): string {
  return `${ctcText(min, basis, { period: 'none' })} – ${ctcText(max, basis, { period: 'none' })} ${ctcPeriodWords(basis)}`;
}

/**
 * A label written for the annual figure, reworded for the chosen basis: "Proposed CTC (annual)"
 * reads "Proposed CTC (monthly)", "Annual CTC" reads "Monthly CTC". A label HR wrote without such
 * words is left alone, and nothing changes on the annual basis.
 */
export function ctcLabelInBasis(label: string, basis: HrCtcBasis): string {
  if (basis !== 'monthly' || !label) return label;
  const keepCase = (word: string, replacement: string) =>
    word[0] === word[0].toUpperCase() ? replacement[0].toUpperCase() + replacement.slice(1) : replacement;
  return label
    .replace(/\b(annual|yearly)\b/gi, word => keepCase(word, 'monthly'))
    .replace(/\bper annum\b/gi, word => keepCase(word, 'per month'))
    .replace(/\ba year\b/gi, word => keepCase(word, 'a month'));
}
