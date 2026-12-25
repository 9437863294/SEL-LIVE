/**
 * Cash Credit interest: what the ledger projects against what the bank charged.
 *
 * The actual figures are typed in account by account, so a month is often only partly entered. The
 * two are compared over the accounts that have an actual, never the whole month's projection against
 * two accounts' charges, and the count entered always travels with the comparison.
 *
 * Kept free of Firebase and React imports so plain node can test it
 * (tests/bank-balance-interest.test.mjs).
 */

export interface InterestCell {
  projected: number;
  /** What the bank charged; null when nobody has entered it. */
  actual: number | null;
}

export interface InterestComparison {
  /** Projected across every account given. */
  projected: number;
  /** Entered so far; null when nothing is. */
  actual: number | null;
  /** Projected for the accounts with an actual: what `actual` is compared with. */
  projectedOfEntered: number;
  /** Actual less the projection of the same accounts; null when nothing is entered. */
  diff: number | null;
  entered: number;
  of: number;
}

/** A stored actual counts once it is a real, non-zero figure: blank entries were saved as 0. */
export function storedInterest(value: unknown): number | null {
  if (value === null || value === undefined || value === '') return null;
  const amount = Number(value);
  return Number.isFinite(amount) && amount !== 0 ? amount : null;
}

/** The comparison over the cells given. Pass only accounts that were open at the time. */
export function compareInterest(cells: readonly InterestCell[]): InterestComparison {
  const total: InterestComparison = { projected: 0, actual: null, projectedOfEntered: 0, diff: null, entered: 0, of: cells.length };
  for (const cell of cells) {
    total.projected += cell.projected;
    if (cell.actual === null) continue;
    total.actual = (total.actual ?? 0) + cell.actual;
    total.projectedOfEntered += cell.projected;
    total.entered += 1;
  }
  if (total.actual !== null) total.diff = total.actual - total.projectedOfEntered;
  return total;
}

/** "2 of 5 entered". */
export const enteredLabel = ({ entered, of }: Pick<InterestComparison, 'entered' | 'of'>): string => `${entered} of ${of} entered`;
