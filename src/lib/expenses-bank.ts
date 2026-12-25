/**
 * The bank account an expense request is paid into.
 *
 * Entered on New Request under the request details. When the party is an employee, the account is
 * filled from the Employee module (greytHR's bank record, via `/api/expenses/employee-bank`) and
 * stays editable: the employee record is where it starts, not a lock. Everything is kept in capital
 * letters, as the rest of the request is.
 *
 * Pure (no imports), so the page, the API route and the details dialog share one set of rules.
 */

export interface ExpenseBankDetails {
  accountHolderName: string;
  accountNumber: string;
  ifscCode: string;
  bankName: string;
  branchName: string;
}

export type ExpenseBankField = keyof ExpenseBankDetails;

export const BANK_FIELDS: readonly ExpenseBankField[] = [
  'accountHolderName',
  'accountNumber',
  'ifscCode',
  'bankName',
  'branchName',
];

export const EMPTY_BANK: ExpenseBankDetails = {
  accountHolderName: '',
  accountNumber: '',
  ifscCode: '',
  bankName: '',
  branchName: '',
};

/** Where the account on a request came from. */
export type ExpenseBankSource = 'employee' | 'manual';

/** What a saved request carries (`expenseRequests/{id}.bankDetails`). */
export interface StoredExpenseBank extends ExpenseBankDetails {
  source: ExpenseBankSource;
  /** The employee whose record filled it, when it was filled from the Employee module. */
  employeeId?: string;
  employeeNo?: string;
  /** Filled from the Employee module, then changed on the request before it was saved. */
  edited?: boolean;
}

/** The section's state on the form: the details plus where they came from. */
export interface ExpenseBankValue extends ExpenseBankDetails {
  /** '' while nothing has been entered or filled. */
  source: ExpenseBankSource | '';
  employeeId: string;
  employeeNo: string;
  edited: boolean;
  /**
   * The party the account was entered for (`employeeNameKey`), '' when it was typed before a party
   * was chosen. Never saved: it is how the form knows an account belongs to somebody else.
   */
  forParty: string;
}

export const EMPTY_BANK_VALUE: ExpenseBankValue = {
  ...EMPTY_BANK,
  source: '',
  employeeId: '',
  employeeNo: '',
  edited: false,
  forParty: '',
};

/** Four letters, a zero, six letters or digits: SBIN0001234. */
export const IFSC_PATTERN = /^[A-Z]{4}0[A-Z0-9]{6}$/;

export const isIfsc = (value: unknown): boolean => IFSC_PATTERN.test(String(value ?? '').trim().toUpperCase());

/** Capitals, single spaces, no padding — how every bank field is kept. */
const tidy = (value: unknown) => String(value ?? '').toUpperCase().replace(/\s+/g, ' ').trim();

/** The details as they are saved: capitals throughout, and no spaces inside the account number or IFSC. */
export function cleanBank(value: Partial<ExpenseBankDetails> | null | undefined): ExpenseBankDetails {
  return {
    accountHolderName: tidy(value?.accountHolderName),
    accountNumber: tidy(value?.accountNumber).replace(/\s/g, ''),
    ifscCode: tidy(value?.ifscCode).replace(/\s/g, ''),
    bankName: tidy(value?.bankName),
    branchName: tidy(value?.branchName),
  };
}

/** Whether anything at all has been entered. */
export const hasBank = (value: Partial<ExpenseBankDetails> | null | undefined): boolean =>
  BANK_FIELDS.some((field) => tidy(value?.[field]) !== '');

/** Whether two sets of details say the same thing, once tidied. */
export const sameBank = (a: Partial<ExpenseBankDetails>, b: Partial<ExpenseBankDetails>): boolean => {
  const left = cleanBank(a);
  const right = cleanBank(b);
  return BANK_FIELDS.every((field) => left[field] === right[field]);
};

/**
 * What stops the save. Bank details are optional — a bill can be raised before the account is
 * known — but once any are entered, the three a transfer cannot go without are required, and the
 * account number and IFSC must be shaped like one.
 */
export function bankErrors(value: Partial<ExpenseBankDetails> | null | undefined): Partial<Record<ExpenseBankField, string>> {
  if (!hasBank(value)) return {};
  const clean = cleanBank(value);
  const errors: Partial<Record<ExpenseBankField, string>> = {};
  if (!clean.accountHolderName) errors.accountHolderName = 'Enter the name on the account.';
  if (!clean.accountNumber) errors.accountNumber = 'Enter the account number.';
  else if (!/^[0-9]{6,20}$/.test(clean.accountNumber)) errors.accountNumber = 'An account number is 6 to 20 digits.';
  if (!clean.ifscCode) errors.ifscCode = 'Enter the IFSC code.';
  else if (!IFSC_PATTERN.test(clean.ifscCode)) errors.ifscCode = 'An IFSC is 11 characters, like SBIN0001234.';
  return errors;
}

/** What New Request saves on the request, or null when no bank details were entered. */
export function toStoredBank(value: ExpenseBankValue): StoredExpenseBank | null {
  if (!hasBank(value)) return null;
  const fromEmployee = value.source === 'employee' && !!value.employeeId;
  return {
    ...cleanBank(value),
    source: fromEmployee ? 'employee' : 'manual',
    ...(fromEmployee
      ? { employeeId: value.employeeId, employeeNo: value.employeeNo, edited: value.edited }
      : {}),
  };
}

/**
 * Bank details as a stored record carries them — an expense request, or the Daily Requisition it was
 * received as — read defensively: null when there are none, and never an `undefined` field, which
 * Firestore would reject when the details are copied onto another document.
 */
export function storedBankOf(raw: unknown): StoredExpenseBank | null {
  if (!raw || typeof raw !== 'object') return null;
  const value = raw as Partial<StoredExpenseBank>;
  if (!hasBank(value)) return null;
  const fromEmployee = value.source === 'employee' && !!value.employeeId;
  return {
    ...cleanBank(value),
    source: fromEmployee ? 'employee' : 'manual',
    ...(fromEmployee
      ? { employeeId: String(value.employeeId), employeeNo: String(value.employeeNo ?? ''), edited: Boolean(value.edited) }
      : {}),
  };
}

/** A saved request's account as the form edits it, held for the party on the request. */
export function bankValueOf(raw: unknown, partyName: unknown): ExpenseBankValue {
  const stored = storedBankOf(raw);
  if (!stored) return EMPTY_BANK_VALUE;
  return {
    ...cleanBank(stored),
    source: stored.source,
    employeeId: stored.employeeId ?? '',
    employeeNo: stored.employeeNo ?? '',
    edited: stored.edited ?? false,
    forParty: employeeNameKey(partyName),
  };
}

/** Whether saving `next` would change what the request stores. */
export function bankChanged(raw: unknown, next: StoredExpenseBank | null): boolean {
  const before = storedBankOf(raw);
  if (!before || !next) return !!before !== !!next;
  return (
    !sameBank(before, next) ||
    before.source !== next.source ||
    (before.employeeId ?? '') !== (next.employeeId ?? '') ||
    (before.edited ?? false) !== (next.edited ?? false)
  );
}

/** Whether the account on the form was entered for this party. True when there is no account. */
export const bankIsForParty = (value: ExpenseBankValue, partyName: unknown): boolean =>
  !hasBank(value) || value.forParty === employeeNameKey(partyName);

/** The account on the form, and the one taken off it when the party changed. */
export interface BankOnForm {
  value: ExpenseBankValue;
  /** Kept so it can be put back: by the button, or by choosing the first party again. */
  setAside: ExpenseBankValue | null;
}

/**
 * The bank section when the party is (or has become) `partyName`.
 *
 * An account belongs to the party it was entered for, so changing the party takes it off the form
 * at once: before any lookup answers, and whether or not one ever does. It is set aside rather than
 * lost; choosing the first party again brings it back. An account typed before any party was chosen
 * is taken to be for the party then chosen.
 */
export function bankForParty(form: BankOnForm, partyName: unknown): BankOnForm {
  const key = employeeNameKey(partyName);
  const { value, setAside } = form;
  const waiting = setAside && setAside.forParty === key ? setAside : null;
  if (!hasBank(value)) return waiting ? { value: waiting, setAside: null } : form;
  if (value.forParty === key) return form;
  if (value.forParty === '') return { value: { ...value, forParty: key }, setAside };
  return { value: waiting ?? EMPTY_BANK_VALUE, setAside: value };
}

/** The last four digits only — for logs and summaries, which have no need of the whole number. */
export const maskedAccount = (accountNumber: unknown): string => {
  const digits = String(accountNumber ?? '').replace(/\s/g, '');
  return digits.length > 4 ? `••••${digits.slice(-4)}` : digits;
};

/**
 * How a party name is compared with an employee's: capitals, and initials written "R.K." or
 * "R K" alike. A party typed in any case matches the employee it names.
 */
export const employeeNameKey = (name: unknown): string =>
  String(name ?? '')
    .toUpperCase()
    .replace(/[.,]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

/* ── the lookup's answer (/api/expenses/employee-bank) ───────────────────────────────────────── */

export interface EmployeeBankMatch {
  /** greytHR's employee id — the key the Employee module files everything under. */
  employeeId: string;
  employeeNo: string;
  name: string;
  department?: string;
  designation?: string;
  /** On greytHR's current roster; false for someone found only in the mirror (usually a leaver). */
  current: boolean;
}

export interface EmployeeBankLookup {
  ok: true;
  /** Every employee the name matches. More than one means the user has to say which. */
  matches: EmployeeBankMatch[];
  /** The employee the bank details below belong to: the only match, or the one asked for. */
  employee: EmployeeBankMatch | null;
  bank: ExpenseBankDetails | null;
  /** Read from the Employee module's stored record, or fetched from greytHR just now. */
  bankFrom: 'employee-module' | 'greythr' | null;
  /** Why there are no details, or why they may be incomplete. */
  note: string | null;
}
