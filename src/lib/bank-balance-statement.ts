import { endOfDay, startOfDay, subDays } from 'date-fns';
import { type AccountLedger, type LedgerAccount, type LedgerTxn, balanceAt, formatDay, formatInr } from './bank-balance-ledger.ts';

/**
 * One account's statement for a date range: its opening figure, every entry with the running
 * figure after it, and the closing figure. The Account Statement page, its Excel export and its
 * printed copy all read this, so the paper can never say something the screen does not.
 *
 * Kept free of Firebase and React imports so plain node can test it
 * (tests/bank-balance-statement.test.mjs).
 */

export interface StatementTxn extends LedgerTxn {
  id: string;
  description?: string;
  bankPaymentId?: string;
  voucherNo?: string;
  paymentRefNo?: string;
  paymentMethod?: string;
  paymentRequestRefNo?: string;
  requisitionId?: string;
  utrNumber?: string;
}

export interface StatementRow {
  id: string;
  date: Date;
  description: string;
  /** The payment voucher the Debit was issued on (`bankPayments` id and BP/… number), if any. */
  bankPaymentId: string;
  voucherNo: string;
  /** Cheque / DD / batch number, and the mode it was paid by. */
  instrumentNo: string;
  method: string;
  /** Reception No. of the Daily Requisition it settles — or a plain request reference without one. */
  requestRef: string;
  requisitionId: string;
  utr: string;
  debit: number;
  credit: number;
  figure: number;
  isContra: boolean;
  /** Dated after today — a post-dated cheque that has not happened yet. */
  postDated: boolean;
}

export interface AccountStatement {
  from: Date;
  to: Date;
  today: Date;
  opening: number;
  openingDay: Date;
  /** The range starts on or before the account's opening date, so it opens on the opening figure itself. */
  startsAtOpening: boolean;
  closing: number;
  rows: StatementRow[];
  totals: { receipts: number; payments: number; transfersIn: number; transfersOut: number; debit: number; credit: number };
  /** The range ends after today: the closing figure is projected. */
  runsPastToday: boolean;
  /** The range starts after today too: the opening figure is projected as well. */
  startsAfterToday: boolean;
  postDated: { count: number; amount: number };
}

/** The statement from the start of `fromDay` to the end of `toDay`. */
export function buildStatement(ledger: AccountLedger<LedgerAccount, StatementTxn>, fromDay: Date, toDay: Date, today: Date = new Date()): AccountStatement {
  const from = startOfDay(fromDay);
  const to = endOfDay(toDay);
  const startsAtOpening = !!ledger.start && from <= ledger.start;
  const opening = startsAtOpening ? ledger.opening : balanceAt(ledger, subDays(from, 1));
  const openingDay = startsAtOpening && ledger.start ? ledger.start : from;
  const todayEnd = endOfDay(today);

  let figure = opening;
  const rows: StatementRow[] = [];
  const totals = { receipts: 0, payments: 0, transfersIn: 0, transfersOut: 0, debit: 0, credit: 0 };
  const postDated = { count: 0, amount: 0 };
  for (const { txn, at, effect } of ledger.entries) {
    if (at < from || at > to) continue;
    figure += effect;
    const amount = Number(txn.amount) || 0;
    const credit = txn.type === 'Credit';
    if (credit) totals.credit += amount;
    else totals.debit += amount;
    if (txn.isContra) {
      if (credit) totals.transfersIn += amount;
      else totals.transfersOut += amount;
    } else if (credit) totals.receipts += amount;
    else totals.payments += amount;
    const isPostDated = at > todayEnd;
    if (isPostDated) {
      postDated.count += 1;
      postDated.amount += amount;
    }
    rows.push({
      id: txn.id,
      date: at,
      description: txn.description || (txn.isContra ? 'Internal transfer' : ''),
      bankPaymentId: txn.bankPaymentId || '',
      voucherNo: txn.voucherNo || '',
      instrumentNo: txn.paymentRefNo || '',
      method: txn.paymentMethod || '',
      requestRef: txn.paymentRequestRefNo || '',
      requisitionId: txn.requisitionId || '',
      utr: txn.utrNumber || '',
      debit: credit ? 0 : amount,
      credit: credit ? amount : 0,
      figure,
      isContra: !!txn.isContra,
      postDated: isPostDated,
    });
  }
  return {
    from,
    to,
    today,
    opening,
    openingDay,
    startsAtOpening,
    closing: figure,
    rows,
    totals,
    runsPastToday: to > todayEnd,
    startsAfterToday: from > todayEnd,
    postDated,
  };
}

/** Says when the figures are projected rather than actual; null when the range ends by today. */
export function projectedNote(statement: AccountStatement, figureWord: string): string | null {
  if (!statement.runsPastToday) return null;
  const today = formatDay(statement.today);
  if (statement.startsAfterToday) {
    return `This range is after today (${today}): its opening and closing ${figureWord} are projected from post-dated entries, not actual.`;
  }
  const { count, amount } = statement.postDated;
  return count > 0
    ? `This range runs past today (${today}): ${count} post-dated entr${count === 1 ? 'y' : 'ies'} of ${formatInr(amount)} ${
        count === 1 ? 'is' : 'are'
      } included, so the closing ${figureWord} is projected, not actual.`
    : `This range runs past today (${today}), so the closing ${figureWord} is projected — no post-dated entries fall in it yet.`;
}
