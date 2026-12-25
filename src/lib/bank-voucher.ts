/**
 * What happens to a payment voucher around the payment itself: what each line takes from its
 * requisition, when a typed number may not be paid directly, filling in UTRs after issue, clearing
 * several vouchers together, issuing again after a cancel or bounce, and who is told.
 *
 * The voucher's own arithmetic is in bank-payments.ts. Pure, so it runs under plain node for tests.
 */

import { cleanBank, storedBankOf, type ExpenseBankDetails } from './expenses-bank.ts';
import { instrumentKey, lineAmount, modeConfig, requisitionBalance, type BankPaymentVoucher, type VoucherLine } from './bank-payments.ts';
import type { PaymentNotice } from './payment-notices-core';

const text = (value: unknown) => String(value ?? '').trim();
const inr = (value: number) => `₹${lineAmount(value).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

/* ── What a line takes from its requisition ───────────────────────────────────────────────────── */

/** The parts of a requisition a payment line copies. */
export interface PayeeSource {
  partyName?: unknown;
  departmentId?: unknown;
  projectId?: unknown;
  bankDetails?: unknown;
}

export interface LineIdentity {
  partyName: string;
  departmentId?: string;
  departmentName?: string;
  projectId?: string;
  projectName?: string;
  payTo?: ExpenseBankDetails;
}

/** Names by id. A name that could not be read is undefined: the id is kept and shown later. */
export interface IdentityNames {
  department(id: string): string | undefined;
  project(id: string): string | undefined;
}

/**
 * Who is paid, for which department and project, and into which account: read from the requisition
 * as it is inside the voucher's transaction, never from the list on screen. A field the requisition
 * does not have is left out (Firestore refuses `undefined`).
 */
export function lineIdentity(req: PayeeSource, names: IdentityNames): LineIdentity {
  const departmentId = text(req.departmentId);
  const projectId = text(req.projectId);
  const departmentName = departmentId ? text(names.department(departmentId)) : '';
  const projectName = projectId ? text(names.project(projectId)) : '';
  const bank = storedBankOf(req.bankDetails);
  return {
    partyName: text(req.partyName),
    ...(departmentId ? { departmentId, ...(departmentName ? { departmentName } : {}) } : {}),
    ...(projectId ? { projectId, ...(projectName ? { projectName } : {}) } : {}),
    ...(bank ? { payTo: cleanBank(bank) } : {}),
  };
}

/** The same, for a payment with no requisition: what was picked and typed on the row. */
export function directIdentity(
  row: { partyName: string; departmentId?: string; projectId?: string; payTo?: Partial<ExpenseBankDetails> },
  names: IdentityNames,
): LineIdentity {
  return lineIdentity({ partyName: row.partyName, departmentId: row.departmentId, projectId: row.projectId, bankDetails: row.payTo }, names);
}

/**
 * What changed on a requisition since it was put on the voucher, when it changes who is paid or into
 * which account. The cheque may already be written, so it is checked again rather than saved quietly.
 */
export function payeeChanged(shown: PayeeSource, now: PayeeSource): string | null {
  const [was, is] = [text(shown.partyName), text(now.partyName)];
  if (was !== is) return `the payee is now "${is || 'blank'}", not "${was || 'blank'}"`;
  const [oldBank, newBank] = [storedBankOf(shown.bankDetails), storedBankOf(now.bankDetails)];
  const key = (bank: ExpenseBankDetails | null) => (bank ? `${bank.accountNumber}|${bank.ifscCode}|${bank.accountHolderName}` : '');
  if (key(oldBank) === key(newBank)) return null;
  return newBank ? `the account to pay into is now ${newBank.accountNumber || 'without a number'}${newBank.ifscCode ? ` (${newBank.ifscCode})` : ''}` : 'its bank account was removed';
}

/** "HDFC BANK, SAHEED NAGAR" — the bank and branch of an account, or '' when neither is known. */
export const bankAndBranch = (bank: Partial<ExpenseBankDetails> | undefined) => [text(bank?.bankName), text(bank?.branchName)].filter(Boolean).join(', ');

/* ── A payment without a requisition ──────────────────────────────────────────────────────────── */

/** What the lookup says of a requisition (`RequisitionLookupMatch` in requisition-lookup-core.ts). */
export interface DirectMatch {
  receptionNo: string;
  depNo: string;
  partyName: string;
  status: string;
  stageLabel: string;
  balance: number;
  voucherNos: string[];
}

/**
 * Why a row typed without a requisition may not be paid under this number, or null when the number
 * is no requisition's. Paying a real requisition directly leaves it unpaid in Daily Requisition, to
 * be paid again.
 */
export function directRowProblem(ref: string, matches: readonly DirectMatch[]): string | null {
  const match = matches[0];
  if (!match) return null;
  const no = match.receptionNo || match.depNo || text(ref);
  const named = `${no}${match.partyName ? ` (${match.partyName})` : ''}`;
  if (match.status === 'Cancelled') return `${named} is a requisition cancelled in Daily Requisition, so it cannot be paid. Use another reference, or have the request raised again.`;
  if (match.status === 'Paid') {
    const by = match.voucherNos.length ? ` by ${match.voucherNos.join(', ')}` : ' outside Bank Balance';
    return `${named} is already paid${by}.`;
  }
  // Payable only at finance's own stage; a part-paid one held at a step reads "At <step>".
  if (match.stageLabel === 'Awaiting payment' || match.stageLabel === 'Part paid') {
    return `${named} is waiting for payment, ${inr(match.balance)} due. Add it from the requisitions, so that it is settled.`;
  }
  return `${named} is a requisition still at “${match.stageLabel.replace(/^At /, '')}” in Daily Requisition. It can be paid once it is sent for payment.`;
}

/* ── UTRs after issue ─────────────────────────────────────────────────────────────────────────── */

/** A UTR as it is kept: capitals, no spaces. */
export const cleanUtr = (value: unknown) => text(value).toUpperCase().replace(/\s+/g, '');
const UTR_PATTERN = /^[A-Z0-9][A-Z0-9/-]{3,39}$/;

export interface UtrChange {
  lineId: string;
  expenseId: string;
  partyName: string;
  from: string;
  to: string;
}

/**
 * The UTRs to write on a voucher, or why not. Only an issued or cleared transfer takes them, and
 * only on its own lines; nothing else of the line may change, so nothing else is returned.
 */
export function planUtrs(
  voucher: Pick<BankPaymentVoucher, 'mode' | 'status' | 'lines'>,
  wanted: ReadonlyArray<{ lineId?: unknown; utrNumber?: unknown }>,
): { ok: true; changes: UtrChange[]; lines: VoucherLine[] } | { ok: false; error: string } {
  if (voucher.status !== 'Issued' && voucher.status !== 'Cleared') return { ok: false, error: `This voucher is ${voucher.status.toLowerCase()}; its UTR numbers can no longer be changed.` };
  if (!modeConfig(voucher.mode).utrPerLine) return { ok: false, error: `A ${voucher.mode} payment has no UTR number.` };
  const lines = Array.isArray(voucher.lines) ? voucher.lines : [];
  const byLine = new Map<string, string>();
  for (const item of wanted) {
    const lineId = text(item.lineId);
    const line = lines.find((entry) => entry.lineId === lineId);
    if (!line) return { ok: false, error: 'One of these payees is no longer on the voucher. Reload it and try again.' };
    const utr = cleanUtr(item.utrNumber);
    if (!utr) continue;
    if (!UTR_PATTERN.test(utr)) return { ok: false, error: `“${text(item.utrNumber).slice(0, 40)}” is not a UTR number: 4 to 40 letters and digits.` };
    byLine.set(lineId, utr);
  }
  const changes = lines.flatMap<UtrChange>((line) => {
    const to = byLine.get(line.lineId);
    return to && to !== cleanUtr(line.utrNumber) ? [{ lineId: line.lineId, expenseId: line.expenseId, partyName: line.partyName, from: text(line.utrNumber), to }] : [];
  });
  if (!changes.length) return { ok: false, error: 'No UTR number was entered or changed.' };
  return { ok: true, changes, lines: lines.map((line) => (byLine.has(line.lineId) ? { ...line, utrNumber: byLine.get(line.lineId)! } : line)) };
}

/** How many payees of a transfer still have no UTR; 0 for a mode without one, or a closed voucher. */
export const missingUtrs = (voucher: Pick<BankPaymentVoucher, 'mode' | 'status' | 'lines'>) =>
  (voucher.status === 'Issued' || voucher.status === 'Cleared') && modeConfig(voucher.mode).utrPerLine
    ? (voucher.lines ?? []).filter((line) => !text(line.utrNumber)).length
    : 0;

/* ── Undoing ──────────────────────────────────────────────────────────────────────────────────── */

/** What the payment went out as, in a sentence: "this cheque", "this demand draft", "this transfer". */
export function instrumentNoun(mode: string): string {
  const kind = modeConfig(mode).kind;
  return kind === 'cheque' ? 'cheque' : kind === 'draft' ? 'demand draft' : 'transfer';
}

/**
 * Which number reservations a cancelled voucher gives back: its own, under whichever form of the
 * number they were stored. One without an owner (the oldest) counts only under the number exactly as
 * this voucher has it; one held by another voucher is never touched.
 */
export function reservationsToFree(
  voucher: Pick<BankPaymentVoucher, 'id' | 'accountId' | 'mode' | 'instrumentNo'>,
  held: ReadonlyArray<{ key: string; voucherId?: string }>,
): string[] {
  const typed = instrumentKey(voucher.accountId, voucher.mode, voucher.instrumentNo ?? '');
  return held.filter((entry) => (entry.voucherId ? entry.voucherId === voucher.id : entry.key === typed)).map((entry) => entry.key);
}

/* ── Clearing ─────────────────────────────────────────────────────────────────────────────────── */

/** Why a voucher cannot be marked cleared on this day (yyyy-MM-dd), or null when it can. */
export function clearProblem(voucher: Pick<BankPaymentVoucher, 'status' | 'instrumentDate'>, clearedOn: string, today: string): string | null {
  if (voucher.status !== 'Issued') return `it is already ${voucher.status.toLowerCase()}`;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(clearedOn)) return 'the clearing date is missing';
  if (clearedOn > today) return 'the clearing date is after today';
  if (clearedOn < voucher.instrumentDate) return `it is dated ${voucher.instrumentDate.split('-').reverse().join('-')}, after the clearing date`;
  return null;
}

/* ── Issuing again ────────────────────────────────────────────────────────────────────────────── */

/**
 * A cancelled or bounced voucher can be issued again, once. If its replacement is itself cancelled
 * or bounces, that one is issued again: were both open to it, a payment without a requisition could
 * go out twice.
 */
export function reissueState(
  voucher: Pick<BankPaymentVoucher, 'id' | 'status'>,
  vouchers: ReadonlyArray<Pick<BankPaymentVoucher, 'id' | 'voucherNo' | 'reissueOfId'>>,
): { can: boolean; reissuedAs: { id: string; voucherNo: string } | null } {
  if (voucher.status !== 'Cancelled' && voucher.status !== 'Bounced') return { can: false, reissuedAs: null };
  const next = vouchers.find((other) => other.reissueOfId === voucher.id);
  return { can: !next, reissuedAs: next ? { id: next.id, voucherNo: next.voucherNo } : null };
}

export interface ReissueLine {
  requisitionId?: string;
  line: VoucherLine;
  amount: number;
}

/**
 * The lines of a closed voucher that can go on a new one. A requisition is paid what the old line
 * paid or what is still due, whichever is less; one no longer waiting for payment is left off and
 * named. A line without a requisition is copied. UTRs are never carried: they were the old payment's.
 */
export function reissueLines(
  voucher: Pick<BankPaymentVoucher, 'lines'>,
  payable: ReadonlyMap<string, { netAmount: number; paidAmount?: number }>,
): { lines: ReissueLine[]; leftOff: string[] } {
  const lines: ReissueLine[] = [];
  const leftOff: string[] = [];
  const used = new Map<string, number>();
  for (const line of voucher.lines ?? []) {
    const wanted = lineAmount(line.amount);
    if (!line.requisitionId) {
      lines.push({ line, amount: wanted });
      continue;
    }
    const req = payable.get(line.requisitionId);
    const due = req ? lineAmount(requisitionBalance(req) - (used.get(line.requisitionId) ?? 0)) : 0;
    const amount = Math.min(wanted, due);
    if (!(amount > 0)) {
      leftOff.push(line.receptionNo || line.partyName);
      continue;
    }
    used.set(line.requisitionId, lineAmount((used.get(line.requisitionId) ?? 0) + amount));
    lines.push({ requisitionId: line.requisitionId, line, amount });
  }
  return { lines, leftOff };
}

/* ── A bank entry on a list ───────────────────────────────────────────────────────────────────── */

/**
 * Who was paid and what for, apart. A voucher's bank entry is described "PAYEE — work", so a list
 * with a payee column would say the name twice. An entry from before payees were stored has only its
 * description, which is left whole.
 */
export function payeeAndWork(entry: { partyName?: string; description?: string }): { payee: string; work: string } {
  const payee = text(entry.partyName);
  const description = text(entry.description);
  const lead = `${payee} — `;
  return { payee, work: payee && description.startsWith(lead) ? description.slice(lead.length).trim() : description };
}

/* ── Departments on lists ─────────────────────────────────────────────────────────────────────── */

export const NOT_RECORDED = 'Not recorded';

/** A stored department (or project) as it is shown: its name, else the name its id has now, else "Not recorded". */
export function namedOr(id: string | undefined, name: string | undefined, names: ReadonlyMap<string, string>): string {
  const known = text(id) ? text(names.get(text(id))) : '';
  return known || text(name) || (text(id) ? 'Name not available' : NOT_RECORDED);
}

/** Each department on a voucher once, in line order. */
export const voucherDepartments = (voucher: Pick<BankPaymentVoucher, 'lines'>, names: ReadonlyMap<string, string>): string[] => [
  ...new Set((voucher.lines ?? []).map((line) => namedOr(line.departmentId, line.departmentName, names))),
];

/** The filter value for payments with no department recorded. */
export const NO_DEPARTMENT = '__none__';

/** Whether a payment line or bank entry belongs to a department picked in a filter ('all' lets everything through). */
export const inDepartment = (record: { departmentId?: string }, filter: string) => filter === 'all' || (text(record.departmentId) || NO_DEPARTMENT) === filter;

/** The departments a list can be filtered by: those its records carry, by name, then "Not recorded" when some carry none. */
export function departmentOptions(
  records: ReadonlyArray<{ departmentId?: string; departmentName?: string }>,
  names: ReadonlyMap<string, string>,
): Array<{ id: string; name: string }> {
  const found = new Map<string, string>();
  let blank = false;
  for (const record of records) {
    const id = text(record.departmentId);
    if (!id) blank = true;
    else if (!found.has(id)) found.set(id, namedOr(id, record.departmentName, names));
  }
  const options = [...found].map(([id, name]) => ({ id, name })).sort((a, b) => a.name.localeCompare(b.name));
  return blank && options.length ? [...options, { id: NO_DEPARTMENT, name: NOT_RECORDED }] : options;
}

/* ── Notices ──────────────────────────────────────────────────────────────────────────────────── */

/** A requisition as a voucher left it, for the notice to whoever asked for the payment. */
export interface NoticeRequisition {
  id: string;
  receptionNo?: string;
  depNo?: string;
  partyName?: string;
  netAmount?: number;
  /** What this voucher paid of it, or gave back. */
  amount: number;
  /** Its status after the change. */
  status?: string;
}

/** What to tell people about a voucher: paid or part paid on issue, or that it was undone. */
export function voucherNotices(
  what: 'issued' | 'Cancelled' | 'Bounced',
  voucher: Pick<BankPaymentVoucher, 'voucherNo' | 'mode' | 'instrumentDate'>,
  requisitions: readonly NoticeRequisition[],
  reason = '',
): PaymentNotice[] {
  return requisitions.map((req) => ({
    event: what === 'Cancelled' ? 'voucher-cancelled' : what === 'Bounced' ? 'bounced' : req.status === 'Paid' ? 'paid' : 'part-paid',
    requisition: {
      id: req.id,
      ...(text(req.receptionNo) ? { receptionNo: text(req.receptionNo) } : {}),
      ...(text(req.depNo) ? { depNo: text(req.depNo) } : {}),
      ...(text(req.partyName) ? { partyName: text(req.partyName) } : {}),
      ...(Number(req.netAmount) > 0 ? { netAmount: Number(req.netAmount) } : {}),
    },
    amount: lineAmount(req.amount),
    voucherNo: voucher.voucherNo,
    mode: voucher.mode,
    instrumentDate: voucher.instrumentDate,
    ...(text(reason) ? { reason: text(reason) } : {}),
  }));
}
