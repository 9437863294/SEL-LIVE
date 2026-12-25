import type { PaymentObligation, RecurringPaymentMaster } from '../../lib/recurring-payments';
// Explicit extension: this module is unit-tested directly under Node, whose resolver will not guess it.
import { outstandingAmountOf } from '../../lib/recurring-payments-obligation.ts';

/**
 * The TDS and GST register's rows: one per instalment paid, with the vendor's PAN and GSTIN and what
 * the bill says. Pure. Nothing is worked out from a tax rate or a section, because none is recorded:
 * a figure that cannot be drawn from what was entered is `null`, never 0.
 */

export interface TaxInstalment {
  id: string;
  paymentId: string;
  paymentDate?: string;
  amount?: number;
  tdsAmount?: number;
  gstAmount?: number;
  mode?: string;
  transactionReference?: string;
  chequeNumber?: string;
}

export interface TaxVendor {
  id: string;
  name?: string;
  pan?: string;
  gstin?: string;
  status?: string;
}

export interface TaxRow {
  id: string;
  paymentId: string;
  paymentDate: string;
  title: string;
  vendorName: string;
  vendorId: string;
  pan: string;
  gstin: string;
  category: string;
  projectId: string;
  projectName: string;
  billNumber: string;
  billDate: string;
  /** The whole bill, repeated on each of its instalments: add it up with `billTotal`, once per bill. */
  billAmount: number | null;
  /** The bill before GST; null when the GST on it is not known. Per bill, like `billAmount`. */
  taxable: number | null;
  gst: number;
  tds: number;
  paid: number;
  reference: string;
  /** The bank voucher it was paid by; blank for one recorded by hand. */
  voucherNo: string;
  bankPaymentId: string;
  /** The master, or the bill itself, says TDS applies, and no instalment of the bill took any. */
  noTds: boolean;
  /** TDS was taken or applies, and the vendor has no PAN on record. */
  noPan: boolean;
  /** GST is recorded or applies, and the vendor has no GSTIN on record. */
  noGstin: boolean;
}

const amountOf = (value: unknown) => Number(value) || 0;
const nameKey = (name?: string) => (name || '').trim().replace(/\s+/g, ' ').toLowerCase();

/** Payments carry the vendor's name only. Where two records share it, the active one with a PAN wins. */
function vendorsByName(vendors: readonly TaxVendor[]) {
  const best = new Map<string, TaxVendor>();
  const weight = (vendor: TaxVendor) => (vendor.status !== 'Inactive' ? 2 : 0) + (vendor.pan ? 1 : 0);
  for (const vendor of vendors) {
    const key = nameKey(vendor.name);
    const current = best.get(key);
    if (key && (!current || weight(vendor) > weight(current))) best.set(key, vendor);
  }
  return best;
}

/** The bill before GST, where the GST on it is known: entered with a manual bill, or on every instalment of a settled one. */
function taxableOf(payment: PaymentObligation, instalmentGst: number): number | null {
  const bill = amountOf(payment.billAmount);
  if (!bill) return null;
  const taxOnBill = amountOf(payment.taxAmount);
  let taxable: number;
  if (taxOnBill > 0) {
    // Manual bills once stored their amount without the tax. The net payable tells the two apart.
    const beforeDeductions = amountOf(payment.netPayableAmount) + amountOf(payment.tdsAmount) + amountOf(payment.deductionAmount) - amountOf(payment.adjustmentAmount);
    taxable = Math.abs(beforeDeductions - (bill + taxOnBill)) < 1 ? bill : bill - taxOnBill;
  } else if (instalmentGst > 0 && outstandingAmountOf(payment) <= 0.01) {
    taxable = bill - instalmentGst;
  } else return null;
  return taxable > 0 ? taxable : null;
}

export function buildTaxRows(input: {
  instalments: readonly TaxInstalment[];
  /** Deleted ones included, so that their instalments can be left out rather than shown as unknown. */
  payments: readonly PaymentObligation[];
  masters: readonly Pick<RecurringPaymentMaster, 'id' | 'tdsApplicable' | 'gstApplicable'>[];
  vendors: readonly TaxVendor[];
}): TaxRow[] {
  const payments = new Map(input.payments.map((payment) => [payment.id, payment]));
  const masters = new Map(input.masters.map((master) => [master.id, master]));
  const vendors = vendorsByName(input.vendors);
  const bills = new Map<string, TaxInstalment[]>();
  for (const instalment of input.instalments) bills.set(instalment.paymentId, [...(bills.get(instalment.paymentId) ?? []), instalment]);

  const rows: TaxRow[] = [];
  for (const [paymentId, unsorted] of bills) {
    const payment = payments.get(paymentId);
    if (payment?.deleted) continue;
    const master = payment?.masterId ? masters.get(payment.masterId) : undefined;
    const vendor = vendors.get(nameKey(payment?.vendorName));
    const instalments = [...unsorted].sort((a, b) => (a.paymentDate || '').localeCompare(b.paymentDate || '') || a.id.localeCompare(b.id));
    const gstPaid = instalments.reduce((sum, item) => sum + amountOf(item.gstAmount), 0);
    const tdsTaken = instalments.reduce((sum, item) => sum + amountOf(item.tdsAmount), 0);
    const gstOnBill = amountOf(payment?.taxAmount);
    const tdsApplies = master?.tdsApplicable === true || amountOf(payment?.tdsAmount) > 0;
    const gstApplies = master?.gstApplicable === true || gstOnBill > 0 || gstPaid > 0;
    instalments.forEach((item, index) => {
      const voucher = payment?.expense?.vouchers?.find((entry) => entry.id === item.id);
      rows.push({
        id: `${paymentId}_${item.id}`,
        paymentId,
        paymentDate: item.paymentDate || '',
        title: payment?.title || '',
        vendorName: payment?.vendorName || '',
        vendorId: vendor?.id || '',
        pan: vendor?.pan || '',
        gstin: vendor?.gstin || '',
        category: payment?.category || '',
        projectId: payment?.projectId || '',
        projectName: payment?.projectName || '',
        billNumber: payment?.billNumber || '',
        billDate: payment?.billDate || '',
        billAmount: amountOf(payment?.billAmount) || null,
        taxable: payment ? taxableOf(payment, gstPaid) : null,
        // A manual bill states its GST once, for the whole bill: it is counted on the first instalment
        // when none of them records any, so the bill's GST is in the register once.
        gst: gstPaid > 0 ? amountOf(item.gstAmount) : index === 0 ? gstOnBill : 0,
        tds: amountOf(item.tdsAmount),
        paid: amountOf(item.amount),
        reference: item.chequeNumber || item.transactionReference || '',
        voucherNo: voucher?.voucherNo || '',
        bankPaymentId: voucher?.bankPaymentId || '',
        noTds: tdsApplies && tdsTaken === 0,
        noPan: Boolean(payment) && !vendor?.pan && (tdsApplies || tdsTaken > 0),
        noGstin: Boolean(payment) && !vendor?.gstin && gstApplies,
      });
    });
  }
  return rows.sort((a, b) => b.paymentDate.localeCompare(a.paymentDate) || a.vendorName.localeCompare(b.vendorName) || a.id.localeCompare(b.id));
}

export interface TaxGroup {
  name: string;
  payments: number;
  gst: number;
  tds: number;
  paid: number;
}

export function groupTaxRows(rows: readonly TaxRow[], nameOf: (row: TaxRow) => string): TaxGroup[] {
  const groups = new Map<string, TaxGroup>();
  for (const row of rows) {
    const name = nameOf(row);
    const group = groups.get(name) ?? { name, payments: 0, gst: 0, tds: 0, paid: 0 };
    group.payments += 1;
    group.gst += row.gst;
    group.tds += row.tds;
    group.paid += row.paid;
    groups.set(name, group);
  }
  return [...groups.values()];
}

/** The bills behind the rows, each counted once however many instalments it was paid in. */
export function billTotal(rows: readonly TaxRow[], amount: 'billAmount' | 'taxable'): number {
  const seen = new Map<string, number>();
  for (const row of rows) seen.set(row.paymentId, row[amount] ?? 0);
  return [...seen.values()].reduce((sum, value) => sum + value, 0);
}

export const billCount = (rows: readonly TaxRow[]) => new Set(rows.map((row) => row.paymentId)).size;

/** The four quarters TDS is returned by, April first. */
export function tdsQuarters(financialYear: string): Array<{ key: string; label: string; from: string; to: string }> {
  const start = Number(financialYear.slice(0, 4));
  return [
    { key: 'Q1', label: 'Q1, April to June', from: `${start}-04-01`, to: `${start}-06-30` },
    { key: 'Q2', label: 'Q2, July to September', from: `${start}-07-01`, to: `${start}-09-30` },
    { key: 'Q3', label: 'Q3, October to December', from: `${start}-10-01`, to: `${start}-12-31` },
    { key: 'Q4', label: 'Q4, January to March', from: `${start + 1}-01-01`, to: `${start + 1}-03-31` },
  ];
}
