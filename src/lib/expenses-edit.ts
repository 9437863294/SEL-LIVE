/**
 * What an edit of an expense request may change, and what it writes.
 *
 * The department register asks `editLockOf` to draw the row's Edit button and the dialog; the
 * server (`expenses-edit-server.ts`) asks it again, on the request and requisition as they stand
 * inside the transaction, and builds the write with `planExpenseEdit`. One set of rules, so the
 * screen and the save cannot disagree.
 *
 * Pure (no Firebase), so it runs under plain node for tests.
 */

import {
  bankChanged,
  bankErrors,
  employeeNameKey,
  maskedAccount,
  storedBankOf,
  type StoredExpenseBank,
} from './expenses-bank.ts';
import { receptionOf } from './expenses-progress.ts';
import { requestAmountError, type ExpenseDataControl } from './expenses-settings.ts';
import { isPaymentLocked, type ProgressRequisition } from './requisition-progress.ts';
import {
  buildExpenseStatutory,
  hasStatutory,
  statutoryErrors,
  statutoryInputFrom,
  type ExpenseStatutory,
  type StatutoryInput,
} from './statutory.ts';

/* ── what is locked ────────────────────────────────────────────────────────── */

/** Once money has gone out against the requisition, these belong to the payment record. */
export const PAYMENT_LOCKED_FIELDS = ['amount', 'partyName', 'projectId'] as const;

export interface EditLock {
  /** Nothing may change: received, and the data rules keep received requests closed. */
  locked: boolean;
  /** Amount, party, bank account and project may not change: the requisition has been paid, in part or in full. */
  paymentLocked: boolean;
  /**
   * GST, TDS and deductions may not change: paid, or received while Data Control keeps them fixed
   * after reception ("Allow GST & TDS editing after reception").
   */
  statutoryLocked: boolean;
  /** Why, in the words the row's button and the dialog show. */
  reason: string;
  /** Why the GST & TDS are fixed, when they are. */
  statutoryReason: string;
  receptionNo: string;
}

export type EditLockRules = Pick<ExpenseDataControl, 'allowEditAfterReception' | 'allowStatutoryEditAfterReception'>;

type LockRequisition = ProgressRequisition & { date?: unknown };

export function editLockOf(
  expense: { receptionNo?: string; receptionDate?: string },
  requisition: LockRequisition | undefined,
  rules: EditLockRules,
): EditLock {
  const { receptionNo } = receptionOf(expense, requisition);
  const locked = !!receptionNo && !rules.allowEditAfterReception;
  const paymentLocked = !!requisition && isPaymentLocked(requisition);
  const paidAgainst = requisition?.receptionNo || receptionNo || 'its requisition';
  const reason = locked
    ? `Locked — received in Daily Requisition as ${receptionNo}`
    : paymentLocked
      ? `Paid against ${paidAgainst} — the amount, party, bank account and project can no longer change`
      : '';
  // GST & TDS pre-fill the requisition's verification, so once it is received they stay as they
  // were unless Data Control says otherwise; once paid, the net payable is the payment.
  const statutoryLocked = locked || paymentLocked || (!!receptionNo && !rules.allowStatutoryEditAfterReception);
  const statutoryReason = paymentLocked
    ? `Paid against ${paidAgainst} — the GST & TDS can no longer change`
    : receptionNo && !rules.allowStatutoryEditAfterReception
      ? 'The GST & TDS stay as they were once received — an administrator can allow changing them in Expenses › Settings › Data Control'
      : reason;
  return { locked, paymentLocked, statutoryLocked, reason, statutoryReason, receptionNo };
}

/* ── the save ──────────────────────────────────────────────────────────────── */

/**
 * What the edit dialog may change. Everything else on a request belongs to someone else — its
 * number, department and author to whoever raised it, the reception fields to Daily Requisition —
 * and writing it back from the copy taken when the dialog opened could undo their change.
 */
export const EDITABLE_TEXT_FIELDS = ['projectId', 'partyName', 'headOfAccount', 'subHeadOfAccount', 'description', 'remarks'] as const;
export type EditableTextField = (typeof EDITABLE_TEXT_FIELDS)[number];
export type EditableField = EditableTextField | 'amount';
export type ExpenseEditChanges = Partial<Record<EditableTextField, string>> & { amount?: number };

export const EDIT_FIELD_LABELS: Record<EditableField, string> = {
  projectId: 'project',
  amount: 'amount',
  partyName: 'party',
  headOfAccount: 'head of account',
  subHeadOfAccount: 'sub-head of account',
  description: 'description',
  remarks: 'remarks',
};

/** Without these a request means nothing; the form never offers to clear them. */
const NEVER_BLANK: readonly EditableTextField[] = ['projectId', 'headOfAccount', 'subHeadOfAccount'];
const MAX_TEXT = 5000;

/** What the Edit dialog sends: only what the user changed. */
export interface ExpenseEditInput {
  changes: ExpenseEditChanges;
  /** The GST & TDS section with the registration chosen on the bill, when either was changed. */
  statutory?: StatutoryInput & { gstRegistrationId: string };
  /**
   * The bank account, when it was changed or the party was. `details` null takes it off the
   * request; `party` is the party it was entered for, checked against the party being saved.
   */
  bank?: { party: string; details: StoredExpenseBank | null };
}

/** The request as stored, as far as an edit reads it. */
export interface EditableExpense {
  amount?: unknown;
  projectId?: string;
  partyName?: string;
  headOfAccount?: string;
  subHeadOfAccount?: string;
  description?: string;
  remarks?: string;
  receptionNo?: string;
  receptionDate?: string;
  statutory?: unknown;
  gstRegistrationId?: string;
  bankDetails?: unknown;
}

/** A save the rules turned down. Its message is shown to the user as it is. */
export class EditRefused extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'EditRefused';
  }
}

/** A stored field to be removed (Firestore's delete sentinel is the caller's to supply). */
export const REMOVE_FIELD = Symbol('remove-field');

export interface ExpenseEditPlan {
  /** Fields to write; `REMOVE_FIELD` marks one to take off the request. Empty when nothing changes. */
  write: Record<string, unknown>;
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === 'object' && !Array.isArray(value);

/** The request body, read strictly: unknown fields are refused rather than ignored. */
export function readExpenseEditInput(body: unknown): ExpenseEditInput {
  if (!isRecord(body) || !isRecord(body.changes)) throw new EditRefused('Nothing to save was sent.');
  const changes: ExpenseEditChanges = {};
  for (const [key, value] of Object.entries(body.changes)) {
    if (key === 'amount') {
      const amount = typeof value === 'number' ? value : NaN;
      if (!Number.isFinite(amount) || !(amount > 0)) throw new EditRefused('Enter an amount above zero.');
      changes.amount = Math.round(amount * 100) / 100;
      continue;
    }
    const field = EDITABLE_TEXT_FIELDS.find(name => name === key);
    if (!field || typeof value !== 'string') throw new EditRefused(`“${key}” cannot be changed here.`);
    const text = value.trim();
    if (text.length > MAX_TEXT) throw new EditRefused(`The ${EDIT_FIELD_LABELS[field]} is too long.`);
    if (!text && NEVER_BLANK.includes(field)) throw new EditRefused(`The ${EDIT_FIELD_LABELS[field]} cannot be blank.`);
    changes[field] = text;
  }
  const input: ExpenseEditInput = { changes };
  if (body.statutory !== undefined && body.statutory !== null) {
    if (!isRecord(body.statutory)) throw new EditRefused('The GST & TDS details could not be read.');
    const registration = body.statutory.gstRegistrationId;
    input.statutory = {
      ...statutoryInputFrom(body.statutory),
      gstRegistrationId: typeof registration === 'string' ? registration.trim() : '',
    };
    // '' is "TDS on, section not chosen": statutoryInputFrom reads a stored '' as none, but here it
    // is an unfinished form and must be refused, not saved without TDS.
    if (body.statutory.tdsSection === '') input.statutory.tdsSection = '';
  }
  if (body.bank !== undefined && body.bank !== null) {
    if (!isRecord(body.bank)) throw new EditRefused('The bank details could not be read.');
    input.bank = { party: String(body.bank.party ?? ''), details: storedBankOf(body.bank.details) };
  }
  return input;
}

/**
 * The fields an edit writes on the request as it stands now (`live`), or a refusal.
 *
 * The party and the account it is paid into are decided together: a request that carries an account
 * may not be given another party unless the same save says what its account now is, and an account
 * is refused when it was entered for a party other than the one being saved.
 */
export function planExpenseEdit({
  live,
  requisition,
  rules,
  input,
}: {
  live: EditableExpense;
  requisition: LockRequisition | undefined;
  rules: EditLockRules & Pick<ExpenseDataControl, 'maxRequestAmount'>;
  input: ExpenseEditInput;
}): ExpenseEditPlan {
  const lock = editLockOf(live, requisition, rules);
  if (lock.locked) throw new EditRefused(`${lock.reason}. Nothing was saved.`);

  const liveAmount = Number(live.amount) || 0;
  const write: Record<string, unknown> = {};
  for (const field of EDITABLE_TEXT_FIELDS) {
    const next = input.changes[field];
    if (next !== undefined && next !== String(live[field] ?? '')) write[field] = next;
  }
  if (input.changes.amount !== undefined && input.changes.amount !== liveAmount) {
    const tooMuch = requestAmountError(input.changes.amount, rules);
    if (tooMuch) throw new EditRefused(tooMuch);
    write.amount = input.changes.amount;
  }

  const party = String(write.partyName ?? live.partyName ?? '');
  const newParty = employeeNameKey(party) !== employeeNameKey(live.partyName);
  const writesBank = !!input.bank && bankChanged(live.bankDetails, input.bank.details);

  if (lock.paymentLocked) {
    const blocked: string[] = PAYMENT_LOCKED_FIELDS.filter(field => field in write).map(field => EDIT_FIELD_LABELS[field]);
    if (writesBank) blocked.push('bank account');
    if (blocked.length) {
      throw new EditRefused(
        `${lock.reason}. Undo the change to the ${blocked.join(', ')} — the description and remarks can still be edited.`,
      );
    }
  }

  if (input.bank) {
    const { details } = input.bank;
    if (details && employeeNameKey(input.bank.party) !== employeeNameKey(party)) {
      throw new EditRefused(
        `The bank account was entered for ${input.bank.party || 'no party'}, but the request is for ${party || 'no party'}. Nothing was saved. Open the request again and check the account.`,
      );
    }
    const problem = details && writesBank ? Object.values(bankErrors(details))[0] : undefined;
    if (problem) throw new EditRefused(problem);
    if (writesBank) write.bankDetails = details ?? REMOVE_FIELD;
  } else if (newParty && storedBankOf(live.bankDetails)) {
    throw new EditRefused(
      `This request carries the bank account of ${live.partyName || 'its earlier party'}. Say which account ${party || 'the new party'} is paid into. Nothing was saved.`,
    );
  }

  if (input.statutory && lock.statutoryLocked) {
    throw new EditRefused(`${lock.statutoryReason}. Undo the change to the GST & TDS — nothing was saved.`);
  }
  const taxable = Number(write.amount ?? liveAmount);
  if (input.statutory) {
    // Entered here: saved as New Request saves it, worked out on the amount being saved. The
    // registration chosen on the bill is kept on the request itself, as New Request keeps it.
    const { gstRegistrationId, ...statutory } = input.statutory;
    if (hasStatutory(statutory)) {
      // '' — the CGST/SGST or IGST choice was judged on the form, against the attributed registration.
      const problem = Object.values(statutoryErrors(taxable, statutory, ''))[0];
      if (problem) throw new EditRefused(`${problem} Nothing was saved.`);
      write.statutory = buildExpenseStatutory(taxable, statutory);
    } else if (live.statutory) {
      write.statutory = REMOVE_FIELD;
    }
    if (gstRegistrationId !== (live.gstRegistrationId ?? '')) write.gstRegistrationId = gstRegistrationId;
  } else if (write.amount !== undefined && live.statutory) {
    // GST, TDS and the net payable were worked out from the amount this request was raised for.
    // Changing the amount without working them out again leaves them describing a figure the request
    // no longer carries — and Daily Requisition's GST & TDS verification starts from those. The
    // deductions are absolute amounts and stay as entered; only what scales with the taxable value moves.
    const recomputed: ExpenseStatutory = buildExpenseStatutory(taxable, statutoryInputFrom(live.statutory));
    if (recomputed.netPayable < 0) {
      throw new EditRefused(
        'At that amount the deductions recorded for this request come to more than the invoice value. Nothing was saved.',
      );
    }
    write.statutory = recomputed;
  }
  return { write };
}

/* ── the activity log ──────────────────────────────────────────────────────── */

/** An account for the log: whose, the last four digits and the IFSC — never the whole number. */
export function bankForLog(raw: unknown): string | null {
  const bank = storedBankOf(raw);
  return bank ? [bank.accountHolderName, maskedAccount(bank.accountNumber), bank.ifscCode].filter(Boolean).join(' · ') : null;
}

/** What the edit changed, field by field, as `details.changes` of the log entry. */
export function editLogChanges(live: EditableExpense, write: Record<string, unknown>): Record<string, { from: unknown; to: unknown }> {
  const changes: Record<string, { from: unknown; to: unknown }> = {};
  for (const [key, value] of Object.entries(write)) {
    const before = (live as Record<string, unknown>)[key];
    const after = value === REMOVE_FIELD ? null : value;
    changes[key] =
      key === 'bankDetails' ? { from: bankForLog(before), to: bankForLog(after) } : { from: before ?? null, to: after };
  }
  return changes;
}
