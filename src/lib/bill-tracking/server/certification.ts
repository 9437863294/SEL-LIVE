import 'server-only';

/**
 * Recording the client's certification of a bill.
 *
 * The certification sits beside the raised figures on the bill document and never changes them —
 * the invoice as issued is never edited. It does change what the bill is paid: its certified
 * deductions replace the raised ones (`effectiveDeductions` in `calculations.ts`), so recording,
 * changing or removing it recomputes the bill's net, outstanding and payment status in the same
 * transaction. A different taxable or GST is not applied here: the invoice value changes only by a
 * credit (or debit) note against the bill. Amounts are recomputed here from the submitted source
 * values (taxable, GST components, deduction lines) with the same formulas as a bill, so neither
 * the comparison nor the bill's totals are ever fed a client-side total.
 */

import { FieldValue } from 'firebase-admin/firestore';

import { dateInWords, deriveBillTotals, grossAmount, netReceivable, totalDeduction } from '../calculations.ts';
import { canBeCertified } from '../certification.ts';
import { roundMoney, toPaise } from '../money.ts';
import { projectDeductionTypes } from '../deduction-types.ts';
import { baseBesidesNote, ruleHeadsOf, withNoteFigures, type BaseBesidesNote } from '../note-rules.ts';
import { certifiedValueBase } from '../value-basis.ts';
import { claimedGross, effectiveRetentionClaim, isRetentionBillOf, retentionBillProblem } from '../retention-bill.ts';
import type { CertificationInput } from '../schemas';
import type { Bill, BillCertification, BillTrackingConfig } from '../types';
import { certificationAdvances, certificationBlocked } from '../workflow.ts';
import { assertMonthOpen, calculationOptions, composeGst, derivedFields, logReopened, notifyWaiting, reopenedStep, resolveDeductions, totalsUpdate, workflowActor } from './bills';
import { enforceChecks } from './checks';
import { BtError, db, type BtContext } from './context';
import { readReleases, syncReleases } from './retention-releases';
import { billRecordRef, BT_COLLECTIONS, clean, loadConfig, logActivityTx, nowIso } from './store';

type StoredBill = Bill & { organizationId: string };

const headline = (certification: Pick<BillCertification, 'taxableAmount' | 'gstAmount' | 'totalDeduction' | 'netAmount'>) => ({
  taxableAmount: certification.taxableAmount,
  gstAmount: certification.gstAmount,
  totalDeduction: certification.totalDeduction,
  netAmount: certification.netAmount,
});

/** What the bill is paid, before and after, for the audit trail. */
const receivable = (bill: Pick<Bill, 'netReceivable' | 'outstandingAmount'>) => ({ netReceivable: bill.netReceivable, outstandingAmount: bill.outstandingAmount });
const netChange = (before: number, after: number) => (toPaise(before) === toPaise(after) ? `net receivable ${after}, unchanged` : `net receivable ${before} → ${after}`);

/**
 * A debit note billing the balance under a note rule: the invoice and the notes before it, which its
 * certified lines of the rule's heads are taken of together with the note as certified — the same
 * heads, invoice and notes its raised lines were (`note-rules.ts`). Undefined for any other bill.
 */
export async function certificationRuleBase(context: BtContext, bill: StoredBill | Bill, types: BillTrackingConfig['deductionTypes']): Promise<BaseBesidesNote | undefined> {
  const heads = ruleHeadsOf(bill);
  if (bill.transactionType !== 'debit_note' || !bill.againstBillId || !heads.length) return undefined;
  const firestore = db();
  const [invoice, siblings] = await Promise.all([firestore.collection(BT_COLLECTIONS.bills).doc(bill.againstBillId).get(), firestore.collection(BT_COLLECTIONS.bills).where('againstBillId', '==', bill.againstBillId).get()]);
  const stored = invoice.data() as StoredBill | undefined;
  if (!stored || stored.organizationId !== context.organizationId) return undefined;
  const notes = siblings.docs.map((doc) => ({ ...(doc.data() as StoredBill), id: doc.id })).filter((note) => note.organizationId === context.organizationId && !note.isDeleted);
  return baseBesidesNote(stored, notes, bill, heads, types);
}

export async function recordCertification(context: BtContext, billId: string, input: CertificationInput): Promise<{ revision: number }> {
  const config = await loadConfig(context.organizationId);
  const ref = db().collection(BT_COLLECTIONS.bills).doc(billId);
  // Read ahead of the transaction: other bills, which a certification never changes.
  const preview = await ref.get();
  const stored = preview.exists ? { ...(preview.data() as StoredBill), id: preview.id } : undefined;
  const ruleBase = stored ? await certificationRuleBase(context, stored, projectDeductionTypes(config, stored.projectId)) : undefined;
  let revision = 0;
  let advanced: StoredBill | undefined;
  await db().runTransaction(async (transaction) => {
    const snapshot = await transaction.get(ref);
    if (!snapshot.exists) throw new BtError('Bill not found.', 404);
    const bill = { ...(snapshot.data() as StoredBill), id: snapshot.id };
    if (bill.organizationId !== context.organizationId) throw new BtError('Bill not found.', 404);
    if (bill.isDeleted) throw new BtError('A deleted bill cannot be certified.', 410);
    const blocked = certificationBlocked(bill, config.settings, workflowActor(context));
    if (blocked) throw new BtError(blocked, 403);
    if (!canBeCertified(bill, config.settings) && !bill.certification) {
      throw new BtError(
        bill.transactionType === 'debit_note'
          ? bill.adjustsNoteId
            ? 'This note settles another debit note’s certification; it is not certified itself.'
            : 'Settings → Workflow does not have the client certify this debit note.'
          : 'Credit notes are not certified by the client — certify the invoice they adjust.',
      );
    }
    // The certified deductions change what a bill dated in a closed month is paid.
    assertMonthOpen(context, config, [bill.billDate], 'Recording the client’s certification of a bill dated in it');
    const previous = bill.certification;
    if (input.expectedRevision !== undefined && input.expectedRevision !== (previous?.revision ?? 0)) {
      throw new BtError('Someone else changed this certification while you were editing it. Reload to see their changes, then edit again.', 409);
    }

    if (input.certifiedDate < bill.billDate) enforceChecks(config, [{ check: 'dateOrder', message: `The certified date (${dateInWords(input.certifiedDate)}) is before the bill date (${dateInWords(bill.billDate)}).` }], input.acknowledged);
    const releases = await readReleases(transaction, [bill]);

    // GST type as certified, else the raised bill's; with neither, one GST figure (an imported bill).
    const gst = composeGst({
      gstType: input.gstType ?? bill.gstType,
      gstPercent: input.gstPercent ?? bill.gstPercent,
      taxableAmount: input.taxableAmount,
      gstAmount: input.gstAmount,
      cgstAmount: input.cgstAmount,
      sgstAmount: input.sgstAmount,
      igstAmount: input.igstAmount,
    });
    // A deduction type retired since stays valid if the bill or the earlier certification used it. A
    // balance debit note's rule heads are taken of the invoice plus its notes, with this note as certified.
    const invoiceBase = ruleBase ? withNoteFigures(ruleBase, { taxableAmount: input.taxableAmount, gstAmount: gst.gstAmount }) : undefined;
    // "% of Value" heads take the bill's value basis as certified: its own V when certified as raised,
    // else in proportion to the certified taxable. Without a basis, the certified taxable.
    const valueBase = bill.valueBasis ? certifiedValueBase(bill, input.taxableAmount) : undefined;
    const deductions = resolveDeductions(input.deductions, config, bill.projectId, { taxable: input.taxableAmount, gross: roundMoney(input.taxableAmount + gst.gstAmount), value: valueBase, gstType: gst.gstType, invoiceBase }, [...(previous?.deductions ?? []), ...(bill.deductions ?? [])]);
    const gross = grossAmount(input.taxableAmount, gst.gstAmount);
    const deducted = totalDeduction(deductions);
    // A retention bill is certified for the retention it releases — no taxable or GST; the certified
    // claim applies directly, as deductions do. Left out, the claim as raised.
    const retentionClaimed = isRetentionBillOf(bill.transactionType, bill) ? roundMoney(input.retentionClaimed ?? effectiveRetentionClaim(bill)) : undefined;
    if (retentionClaimed !== undefined) {
      const problem = retentionBillProblem({ taxableAmount: input.taxableAmount, gstAmount: gst.gstAmount, retentionClaimed, deductions: deductions.map((line) => ({ kind: line.kind, name: line.deductionTypeName })) }, { allowNil: true });
      if (problem) throw new BtError(problem);
    }
    revision = (previous?.revision ?? 0) + 1;
    const now = nowIso();
    const certification: BillCertification = clean({
      certifiedDate: input.certifiedDate,
      reference: input.reference,
      certifiedBy: input.certifiedBy,
      taxableAmount: roundMoney(input.taxableAmount),
      ...gst,
      grossAmount: gross,
      valueBase,
      retentionClaimed,
      deductions,
      totalDeduction: deducted,
      netAmount: netReceivable(claimedGross(gross, retentionClaimed ?? 0), deducted, config.settings.roundNetToRupee),
      remarks: input.remarks,
      revision,
      recordedBy: previous?.recordedBy ?? context.userId,
      recordedByName: previous?.recordedByName ?? context.userName,
      recordedAt: previous?.recordedAt ?? now,
      updatedBy: previous ? context.userId : undefined,
      updatedByName: previous ? context.userName : undefined,
      updatedAt: previous ? now : undefined,
    });

    // The certified deductions replace the raised ones in what the bill is paid; the stored bill
    // carries the receipts and any status override the totals also depend on.
    const totals = deriveBillTotals({ ...bill, certification }, calculationOptions(config));

    // A bill at any step before Certified moves there (the client has evidently received it); one
    // further along (follow-up, reconciliation, closed) or returned for correction keeps its stage.
    const advance = !previous && certificationAdvances(bill.workflowStatus, config.settings);
    if (advance) advanced = { ...bill, ...derivedFields(totals), workflowStatus: 'certified' };
    transaction.update(ref, { certification, ...totalsUpdate(bill, totals, config.settings), ...(advance ? { workflowStatus: 'certified' } : {}), version: (bill.version ?? 1) + 1, updatedAt: now, updatedBy: context.userId, updatedByName: context.userName });
    syncReleases(transaction, context, { ...bill, certification, netReceivable: totals.netReceivable }, releases.get(bill.id), config);
    logReopened(transaction, context, bill, reopenedStep(bill, totals, config.settings), config.settings, 'the client’s certification leaves money owed');
    const reference = certification.reference ? ` ${certification.reference}` : '';
    if (advance) {
      logActivityTx(transaction, context, {
        entityType: 'bill',
        entityId: billId,
        billId,
        projectId: bill.projectId,
        action: 'workflow_certified',
        recordRef: billRecordRef(bill),
        summary: `Bill ${bill.billSerialNumber ?? ''}: ${bill.workflowStatus.replace(/_/g, ' ')} → certified (client certification recorded)`,
        previous: { workflowStatus: bill.workflowStatus },
        next: { workflowStatus: 'certified' },
      });
    }
    // "Raised net" is the raised deductions' net — once certified, `netReceivable` is the certified deductions'.
    const applied = `The certified deductions ${previous ? 'apply' : 'now apply'}: ${netChange(bill.netReceivable, totals.netReceivable)}.`;
    logActivityTx(transaction, context, {
      entityType: 'bill',
      entityId: billId,
      billId,
      projectId: bill.projectId,
      action: previous ? 'certification_changed' : 'certification_recorded',
      recordRef: billRecordRef(bill),
      summary: previous
        ? `Client certification${reference} changed — certified net ${certification.netAmount} (was ${previous.netAmount}), raised net ${totals.raisedNetReceivable}. ${applied}`
        : `Client certification${reference} of ${certification.certifiedDate} recorded — certified net ${certification.netAmount} against raised net ${totals.raisedNetReceivable}. ${applied}`,
      previous: { ...(previous ? headline(previous) : {}), ...receivable(bill) },
      next: { ...headline(certification), ...receivable(totals) },
    });
  });
  // The bill now waits for its next stage (payment follow-up): tell those people.
  if (advanced) await notifyWaiting(context, advanced, config.settings, 'certified');
  return { revision };
}

export async function removeCertification(context: BtContext, billId: string, reason: string): Promise<void> {
  const config = await loadConfig(context.organizationId);
  const ref = db().collection(BT_COLLECTIONS.bills).doc(billId);
  await db().runTransaction(async (transaction) => {
    const snapshot = await transaction.get(ref);
    if (!snapshot.exists) throw new BtError('Bill not found.', 404);
    const bill = { ...(snapshot.data() as StoredBill), id: snapshot.id };
    if (bill.organizationId !== context.organizationId) throw new BtError('Bill not found.', 404);
    const blocked = certificationBlocked(bill, config.settings, workflowActor(context));
    if (blocked) throw new BtError(blocked, 403);
    const previous = bill.certification;
    if (!previous) throw new BtError('This bill has no client certification to remove.', 409);
    assertMonthOpen(context, config, [bill.billDate], 'Removing the client’s certification of a bill dated in it');
    const releases = await readReleases(transaction, [bill]);
    // Without the certification the bill is paid against its raised deductions again.
    const totals = deriveBillTotals({ ...bill, certification: undefined }, calculationOptions(config));
    const now = nowIso();
    // A bill still at Certified goes back to Bill raised; one already further along keeps its stage.
    const revert = bill.workflowStatus === 'certified';
    transaction.update(ref, { certification: FieldValue.delete(), ...totalsUpdate(bill, totals, config.settings), ...(revert ? { workflowStatus: 'raised' } : {}), version: (bill.version ?? 1) + 1, updatedAt: now, updatedBy: context.userId, updatedByName: context.userName });
    syncReleases(transaction, context, { ...bill, certification: undefined, netReceivable: totals.netReceivable }, releases.get(bill.id), config);
    logReopened(transaction, context, bill, reopenedStep(bill, totals, config.settings), config.settings, 'its certification was removed');
    logActivityTx(transaction, context, {
      entityType: 'bill',
      entityId: billId,
      billId,
      projectId: bill.projectId,
      action: 'certification_removed',
      recordRef: billRecordRef(bill),
      summary: `Client certification${previous.reference ? ` ${previous.reference}` : ''} removed. The raised deductions apply again: ${netChange(bill.netReceivable, totals.netReceivable)}.`,
      previous: { ...headline(previous), ...receivable(bill) },
      next: receivable(totals),
      reason,
    });
  });
}
