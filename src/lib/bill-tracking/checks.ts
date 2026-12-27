/**
 * Settings › Checks: what Bill Tracking looks at before a record is saved, and how firmly.
 *
 * Each check is off, a warning or a stop, for every project alike, as in Project Management ›
 * Settings › Checks. The server decides: a stop refuses the save, a warning refuses it once and says
 * why, and the screen sends it again with that check acknowledged once the person has read it.
 *
 * A check looks at something a person may have good reason to do (two receipts under one UTR, a credit
 * note above its invoice). What can never be right — a date that does not exist, a credit note with
 * positive figures — is refused outright where it is read, not here.
 *
 * Pure: the server, the screens and the test suite use the same list.
 */

/** Off: says nothing. Warn: says so, and the person may go on. Stop: it cannot be saved. */
export const BT_CHECK_LEVELS = ['off', 'warn', 'stop'] as const;
export type BtCheckLevel = (typeof BT_CHECK_LEVELS)[number];
export const BT_CHECK_LEVEL_LABELS: Record<BtCheckLevel, string> = { off: 'Off', warn: 'Warn', stop: 'Stop' };

export const BT_CHECK_KEYS = [
  'duplicateInvoice',
  'duplicateBillNumber',
  'dateOrder',
  'noteOverInvoice',
  'balanceNoteStale',
  'overriddenStatus',
  'duplicateReceipt',
  'receiptInFuture',
  'bankMonthClosed',
  'releaseOverBalance',
] as const;
export type BtCheckKey = (typeof BT_CHECK_KEYS)[number];
export type BtCheckLevels = Record<BtCheckKey, BtCheckLevel>;

/**
 * The levels until somebody saves others. The three stops are what was refused before (a second bill
 * under one invoice number) or cannot be true (money received tomorrow; an entry in a month Bank
 * Balance has closed, which Bank Balance itself refuses to everyone). The rest warn.
 */
export const STANDARD_BT_CHECKS: BtCheckLevels = {
  duplicateInvoice: 'stop',
  duplicateBillNumber: 'warn',
  dateOrder: 'warn',
  noteOverInvoice: 'warn',
  balanceNoteStale: 'warn',
  overriddenStatus: 'warn',
  duplicateReceipt: 'warn',
  receiptInFuture: 'stop',
  bankMonthClosed: 'stop',
  releaseOverBalance: 'warn',
};

export interface BtCheckText {
  key: BtCheckKey;
  title: string;
  /** What the check looks at. */
  info: string;
  /** What happens at each level. */
  effect: Record<BtCheckLevel, string>;
}

export const BT_CHECK_GROUPS: ReadonlyArray<{ title: string; checks: readonly BtCheckText[] }> = [
  {
    title: 'Bills and notes',
    checks: [
      {
        key: 'duplicateInvoice',
        title: 'GST invoice number already used',
        info: 'Looks for another live bill of the same project with the same GST invoice number. Capitals and spaces are ignored: INV-9 and inv-9 are one number.',
        effect: { off: 'The same invoice number can be entered twice.', warn: 'Whoever saves is told which bill has the number, and can go on.', stop: 'A second bill under the same invoice number cannot be saved.' },
      },
      {
        key: 'duplicateBillNumber',
        title: 'Bill number already used',
        info: 'Looks at a bill number typed by hand. Generated numbers always skip numbers in use. The lines of one imported statement share a number and are left alone.',
        effect: { off: 'A bill number can be entered twice.', warn: 'Whoever saves is told which bill has the number, and can go on.', stop: 'A second bill under the same number cannot be saved.' },
      },
      {
        key: 'dateOrder',
        title: 'Dates out of order',
        info: 'Looks for a submission, passed or certified date before the bill date.',
        effect: { off: 'Dates are saved as typed.', warn: 'Whoever saves is told which date is before the bill date, and can go on.', stop: 'A bill with a date before its bill date cannot be saved.' },
      },
      {
        key: 'noteOverInvoice',
        title: 'Credit note does not fit its invoice',
        info: 'Looks for credit notes adding up to more than their invoice (with its debit notes), and for a note dated before its invoice.',
        effect: { off: 'A note is saved whatever its invoice says.', warn: 'Whoever saves is told what does not fit, and can go on.', stop: 'Such a note cannot be saved.' },
      },
      {
        key: 'balanceNoteStale',
        title: 'A balance debit note depends on this bill',
        info: 'Under a note rule, a debit note takes its deductions of the invoice plus its notes. Changing the invoice, or an earlier note, leaves that debit note at its old figure until its deductions are worked out again.',
        effect: { off: 'The change is saved without a word.', warn: 'Whoever saves is told which debit notes to work out again, and can go on.', stop: 'The change cannot be saved while such a debit note exists.' },
      },
      {
        key: 'overriddenStatus',
        title: 'Amounts changed under a status set by hand',
        info: 'A payment status set by hand (Received, Adjusted) keeps the outstanding at zero, whatever the amounts are changed to later.',
        effect: { off: 'Amounts change and the status set by hand stays.', warn: 'Whoever saves is reminded that the outstanding stays as set by hand, and can go on.', stop: 'The status set by hand must be removed first.' },
      },
    ],
  },
  {
    title: 'Receipts',
    checks: [
      {
        key: 'duplicateReceipt',
        title: 'UTR already recorded',
        info: 'Looks for another receipt, not cancelled, with the same UTR number.',
        effect: { off: 'The same UTR can be entered twice.', warn: 'Whoever saves is told about the earlier receipt, and can go on.', stop: 'A second receipt under the same UTR cannot be saved.' },
      },
      {
        key: 'receiptInFuture',
        title: 'Receipt dated after today',
        info: 'Money received has a date of today or earlier.',
        effect: { off: 'A receipt can have any date.', warn: 'Whoever saves is told the date is after today, and can go on.', stop: 'A receipt dated after today cannot be saved.' },
      },
      {
        key: 'bankMonthClosed',
        title: 'Month closed in Bank Balance',
        info: 'A verified receipt puts a credit in the bank account chosen on it, and cancelling the receipt takes it out. Looks at whether Bank Balance has closed that month for the account.',
        effect: { off: 'The credit is posted or removed in a closed month.', warn: 'Whoever verifies or cancels is told the month is closed, and can go on.', stop: 'The month must be reopened in Bank Balance first.' },
      },
    ],
  },
  {
    title: 'Retention',
    checks: [
      {
        key: 'releaseOverBalance',
        title: 'Release above what is held',
        info: 'Compares a release with the retention still held on the bill it names, or on the project.',
        effect: { off: 'Any amount can be released.', warn: 'Whoever records the release is told what is still held, and can go on.', stop: 'No more than what is still held can be released.' },
      },
    ],
  },
];

/** The levels in force: those saved, the standard for any not set (or not understood). */
export function btCheckLevels(stored: Partial<Record<string, string>> | null | undefined): BtCheckLevels {
  const levels = { ...STANDARD_BT_CHECKS };
  for (const key of BT_CHECK_KEYS) {
    const value = stored?.[key];
    if ((BT_CHECK_LEVELS as readonly string[]).includes(value ?? '')) levels[key] = value as BtCheckLevel;
  }
  return levels;
}

/** Something a check found on the record being saved. */
export interface BtFinding {
  check: BtCheckKey;
  message: string;
}

/** What to do about them: those that stop the save, and those still to be read and accepted. */
export function sortFindings(findings: readonly BtFinding[], levels: BtCheckLevels, acknowledged: readonly string[] = []): { stops: BtFinding[]; warnings: BtFinding[] } {
  return {
    stops: findings.filter((finding) => levels[finding.check] === 'stop'),
    warnings: findings.filter((finding) => levels[finding.check] === 'warn' && !acknowledged.includes(finding.check)),
  };
}

/** An invoice or bill number as compared: capitals and spaces do not make two numbers of one. */
export const numberKey = (value: string | undefined | null): string => (value ?? '').replace(/\s+/g, '').toUpperCase();
