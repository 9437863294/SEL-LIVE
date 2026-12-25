import { billDay, billMoney, partyOnRecord, type BillScan } from './bill-scan.ts';
import { checkGstin, GST_RATES, normaliseTaxId, suggestGstType, type GstType } from './statutory.ts';

/**
 * What a scanned bill puts in an expense request. The request's amount is the value before GST with
 * the GST beside it, so a bill is split only when its figures agree with one GST rate; otherwise the
 * whole bill goes in as the amount. TDS and the project are left to the person.
 *
 * Pure: tests/expenses-bill-scan.test.mjs.
 */

export const EXPENSE_SCAN_FIELDS = [
  'partyName', 'subHeadOfAccount', 'amount', 'description', 'remarks',
  'gstType', 'gstRate', 'invoiceNo', 'invoiceDate', 'gstNo', 'hsnSac', 'reverseCharge', 'gstRegistrationId',
] as const;
export type ExpenseScanField = (typeof EXPENSE_SCAN_FIELDS)[number];

/** What each box holds before anybody touches it, as text. */
export const EXPENSE_SCAN_START: Record<ExpenseScanField, string> = {
  partyName: '', subHeadOfAccount: '', amount: '', description: '', remarks: '',
  gstType: 'none', gstRate: '', invoiceNo: '', invoiceDate: '', gstNo: '', hsnSac: '', reverseCharge: '', gstRegistrationId: '',
};

export interface ExpenseScanContext {
  /** GST & TDS are entered on requests (Settings › Data Control). */
  captureGst: boolean;
  /** Only parties on record may be named (Settings › Data Control). */
  restrictParty: boolean;
  recordedParties: readonly string[];
  /** Earlier requests with the supplier's GSTIN: the surest way to know a party again. */
  partiesByGstin: ReadonlyArray<{ gstNo: string; partyName: string }>;
  registrations: ReadonlyArray<{ id: string; gstin: string; stateCode: string; active: boolean }>;
}

interface GstSplit {
  taxable: number;
  rate: number;
}

const within = (a: number, b: number) => Math.abs(a - b) <= 1;

/** The bill's value before GST and its rate, when its figures agree with one standard rate. */
export function gstSplitOf(scan: Pick<BillScan, 'totalAmount' | 'taxableAmount' | 'gstAmount' | 'gstRate' | 'reverseCharge' | 'arrears'>): GstSplit | null {
  const { totalAmount: total, taxableAmount, gstAmount: gst, gstRate } = scan;
  const arrears = scan.arrears ?? 0;
  // Under reverse charge the supplier charges no GST: the bill's total is its value before GST.
  if (scan.reverseCharge) {
    const taxable = taxableAmount ?? total;
    return taxable && gstRate ? { taxable, rate: gstRate } : null;
  }
  if (!gst) return null;
  const rates = gstRate ? [gstRate] : GST_RATES.filter((rate) => rate > 0);
  for (const taxable of [taxableAmount, total === null ? null : Math.round((total - gst - arrears) * 100) / 100]) {
    if (!taxable || taxable < 0) continue;
    // The value and its GST must be the whole bill: one taxed line of a mostly untaxed bill is not what is owed.
    if (total !== null && !within(taxable + gst + arrears, total)) continue;
    const rate = rates.find((candidate) => within((taxable * candidate) / 100, gst));
    if (rate) return { taxable, rate };
  }
  return null;
}

export function expenseFromScan(scan: BillScan, context: ExpenseScanContext): { read: Partial<Record<ExpenseScanField, string>>; warnings: string[] } {
  const warnings: string[] = [];
  if (!scan.isBill) return { read: {}, warnings };
  const read: Partial<Record<ExpenseScanField, string>> = { subHeadOfAccount: scan.subHead };

  const known = scan.vendorGstin ? context.partiesByGstin.find((entry) => normaliseTaxId(entry.gstNo) === scan.vendorGstin && entry.partyName)?.partyName : undefined;
  const party = known ?? partyOnRecord(scan.vendorName, context.recordedParties);
  if (party) read.partyName = party.toUpperCase();
  else if (scan.vendorName && context.restrictParty) warnings.push(`${scan.vendorName} is not a party on record. Choose the party from the list.`);
  else read.partyName = scan.vendorName.toUpperCase();

  const chargesGst = scan.gstAmount !== null || scan.reverseCharge;
  const split = context.captureGst && chargesGst ? gstSplitOf(scan) : null;
  const total = scan.totalAmount ?? (chargesGst ? null : scan.taxableAmount);
  if (split) {
    const active = context.registrations.filter((entry) => entry.active);
    const registration = active.find((entry) => normaliseTaxId(entry.gstin) === scan.buyerGstin);
    const gstType: GstType = scan.gstType === 'cgst-sgst' || scan.gstType === 'igst' ? scan.gstType : suggestGstType(checkGstin(scan.vendorGstin).stateCode, registration?.stateCode);
    Object.assign(read, {
      amount: String(split.taxable),
      gstType,
      gstRate: String(split.rate),
      invoiceNo: scan.billNumber,
      invoiceDate: scan.billDate,
      gstNo: scan.vendorGstin,
      hsnSac: scan.hsnSac,
      reverseCharge: scan.reverseCharge ? 'yes' : '',
      gstRegistrationId: registration?.id ?? '',
    });
    if (scan.buyerGstin && active.length && !registration) {
      warnings.push(`The bill is made out to GSTIN ${scan.buyerGstin}, which is not one of the company’s registrations.`);
    }
  } else {
    read.amount = total === null ? '' : String(total);
    if (context.captureGst && scan.reverseCharge) warnings.push('The bill says GST is payable under reverse charge. Switch on GST bill and enter it.');
    else if (context.captureGst && chargesGst) warnings.push('The figures on this bill do not come to one GST rate, so the whole bill is entered as the amount with no GST. Split it by hand if you need to.');
    if (total === null) warnings.push('The bill’s total could not be read. Enter the amount.');
  }
  if (scan.arrears !== null) {
    const dues = billMoney(scan.arrears);
    warnings.push(split && !scan.reverseCharge ? `The bill also asks for ${dues} from earlier bills. It is not in the amount here.` : `The bill includes ${dues} from earlier bills. Check that it is not already being paid.`);
  }

  // A plain bill has no box for its number, so the description carries it.
  const period = scan.periodStart ? `${billDay(scan.periodStart)} to ${billDay(scan.periodEnd)}` : '';
  const bill = !split && scan.billNumber ? `Bill no. ${scan.billNumber}${scan.billDate ? ` dated ${billDay(scan.billDate)}` : ''}` : '';
  read.description = [scan.description, period, scan.accountNumber && `A/c ${scan.accountNumber}`, bill].filter(Boolean).join(', ').toUpperCase();
  read.remarks = scan.dueDate ? `Pay by ${billDay(scan.dueDate)}`.toUpperCase() : '';
  return { read, warnings };
}

/** How the box names what it filled. The GST boxes go under one name; the registration is its own. */
export const EXPENSE_SCAN_LABELS: Record<ExpenseScanField, string> = {
  partyName: 'party', subHeadOfAccount: 'sub-head', amount: 'amount', description: 'description', remarks: 'remarks',
  gstType: 'GST', gstRate: 'GST', invoiceNo: 'invoice number', invoiceDate: 'invoice date', gstNo: 'GSTIN', hsnSac: 'HSN / SAC', reverseCharge: 'reverse charge', gstRegistrationId: 'GST registration',
};

const GST_BOXES: readonly ExpenseScanField[] = ['gstType', 'gstRate', 'invoiceNo', 'invoiceDate', 'gstNo', 'hsnSac', 'reverseCharge', 'gstRegistrationId'];

/**
 * Keeps the amount and the GST from two different sources off one request, which would add GST to an
 * amount that has it already. With an amount the person typed, the bill's GST is not filled; with GST
 * they switched on, a bill that goes in whole does not fill the amount.
 */
export function withoutDoubleGst(
  bill: { read: Partial<Record<ExpenseScanField, string>>; warnings: string[] },
  current: Record<ExpenseScanField, string>,
  last: Partial<Record<ExpenseScanField, string>>,
): { read: Partial<Record<ExpenseScanField, string>>; warnings: string[] } {
  const read = { ...bill.read };
  const typed = (key: ExpenseScanField) => current[key] !== EXPENSE_SCAN_START[key] && current[key] !== last[key];
  const amount = read.amount ? billMoney(Number(read.amount)) : '';
  if (read.gstType && amount && typed('amount') && current.amount !== read.amount) {
    for (const key of GST_BOXES) delete read[key];
    return { read, warnings: [...bill.warnings, `The bill is ${amount} before GST. You typed ${billMoney(Number(current.amount))}, so its GST was not filled. Clear the amount and read the bill again to fill both.`] };
  }
  if (!read.gstType && amount && typed('gstType')) {
    delete read.amount;
    return { read, warnings: [...bill.warnings, `GST bill is switched on, which adds GST to the amount, so the bill’s total of ${amount} was not filled. Switch it off and read the bill again.`] };
  }
  return { read, warnings: bill.warnings };
}
