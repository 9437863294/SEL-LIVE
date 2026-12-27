/**
 * "Export in legacy Bill Tracking format": bills laid out in the exact columns of the finance
 * team's old `Bill Tracking` sheet, so the file can go to external stakeholders who still expect
 * that layout — and so a round trip (export → import) reproduces the same bills.
 *
 * Deduction lines are placed in their legacy column by deduction-type code; lines whose type has no
 * legacy column are added into "Other". "Date of Receipt of Payment" is the latest verified receipt
 * (the sheet only ever had room for one). STATUS is written in the sheet's own words.
 *
 * The deductions written are the ones the bill is paid against — the client's certified lines once
 * it has certified the bill — because the exported Total Deduction and Net are: the sheet's own
 * formulas (Total = SUM of the columns, Net = Taxable + GST − Total) must hold on every row.
 *
 * A retention bill's claim is written the way the sheet always wrote it: a negative figure in the
 * retention column it releases, counted in Total Deduction — the claim in force, so the certified one
 * once certified. The importer reads that figure back as the claim (`splitLegacyClaim`).
 */

import { effectiveDeductions } from './calculations.ts';
import { DEDUCTION_IMPORT_COLUMNS, LEGACY_TEMPLATE_HEADERS } from './import.ts';
import { sumMoney, toPaise } from './money.ts';
import { effectiveRetentionClaim } from './retention-bill.ts';
import type { Bill, BillPaymentStatus, DeductionTypeMaster } from './types';

const LEGACY_STATUS: Record<BillPaymentStatus, string> = {
  not_received: 'NOT RECEIVED',
  partially_received: 'PARTIALLY RECEIVED',
  received: 'RECEIVED',
  over_received: 'RECEIVED',
  adjusted: 'ADJUSTED',
  cancelled: 'CANCELLED',
};

export const LEGACY_EXPORT_HEADERS = LEGACY_TEMPLATE_HEADERS;

const LEGACY_DEDUCTION_CODES = DEDUCTION_IMPORT_COLUMNS.map((column) => column.deductionCode as string);

/**
 * The sheet column a deduction head is written in, by its code: its own, or "Other" for a head the
 * sheet has no column for. The import reads a stored line's column the same way, so a row exported and
 * brought back is compared like with like.
 */
export function legacyDeductionCode(deductionTypeId: string, codeOf: ReadonlyMap<string, string>): string {
  const code = codeOf.get(deductionTypeId) ?? deductionTypeId;
  return LEGACY_DEDUCTION_CODES.includes(code) ? code : 'OTHER';
}

/** The retention column a claim is written in: the head the bill releases, else Retention Against Invoice. */
function claimCode(bill: Pick<Bill, 'releasesRetention'>, codeOf: ReadonlyMap<string, string>): string {
  const code = bill.releasesRetention ? legacyDeductionCode(bill.releasesRetention.deductionTypeId, codeOf) : 'RET_INV';
  // Only a figure in a retention column is read back as a claim, so a head without one of its own uses the usual one.
  return code.startsWith('RET_') ? code : 'RET_INV';
}

export function legacyExportRows(bills: readonly Bill[], deductionTypes: readonly DeductionTypeMaster[]): (string | number | null)[][] {
  const codeOf = new Map(deductionTypes.map((type) => [type.id, type.code]));
  return bills.map((bill) => {
    const byCode = new Map<string, number>();
    const add = (code: string, amount: number) => byCode.set(code, sumMoney([byCode.get(code) ?? 0, amount]));
    // Certified lines once certified, matching the stored total and net exported beside them (see the header).
    for (const line of effectiveDeductions(bill)) add(legacyDeductionCode(line.deductionTypeId, codeOf), line.amount);
    const claim = effectiveRetentionClaim(bill);
    if (toPaise(claim) !== 0) add(claimCode(bill, codeOf), -claim);
    const deductionCells = LEGACY_DEDUCTION_CODES.map((code) => byCode.get(code) ?? null);
    return [
      bill.legacyTimestamp ?? bill.createdAt?.slice(0, 10) ?? null,
      bill.serialNumber ?? null,
      bill.billSerialNumber ?? null,
      bill.gstInvoiceNumber ?? 'NA',
      bill.billDate,
      bill.projectNameSnapshot,
      bill.description ?? null,
      bill.billTypeName,
      bill.taxableAmount || null,
      bill.gstAmount || null,
      ...deductionCells,
      sumMoney([bill.totalDeduction, -claim]) || null,
      bill.netReceivable,
      bill.totalReceived || null,
      bill.shortfallSurplus,
      bill.lastReceiptDate ?? null,
      LEGACY_STATUS[bill.paymentStatus],
      bill.targetWeek ?? null,
      bill.receivedWeek ?? null,
      bill.currentStage ?? null,
      bill.remarks ?? null,
      bill.typeV2 ?? bill.billTypeName.split('-')[0].toUpperCase(),
      bill.taxableOrAdvance ?? 'BILL',
    ];
  });
}
