import 'server-only';

/**
 * Receipts (collections) on the server.
 *
 * One bank receipt can be split across several bills (a client paying three invoices with one
 * RTGS). The receipt document holds the allocation; each bill holds a mirror of its own share in
 * `collections`, which is what its totals derive from. Both are written in one transaction that
 * first re-reads every affected bill, so two finance users recording receipts against the same bill
 * at the same moment both land, and the outstanding is computed from both — never from a total
 * either browser was showing.
 *
 * Only verified receipts reduce the outstanding. A receipt can be recorded as a draft by one person
 * and verified by another (the default), or verified on entry by someone holding Verify.
 *
 * Receipts against a retention bill are retention coming back, so verifying one also writes a
 * release to the retention ledger (and cancelling the receipt cancels that release).
 *
 * A receipt that names a Bank Balance account is also real money in that account, so verifying one
 * posts a single Credit to `bankExpenses` and cancelling it removes that Credit again. See
 * `../bank-posting.ts` for the document and `postBankCredit` below for the transaction side.
 */

import { FieldValue, Timestamp, type DocumentReference, type Transaction } from 'firebase-admin/firestore';

import { ACTIVITY_MODULES } from '@/lib/activity-modules';
import { dispatchNotificationServer } from '@/lib/notifications-server';

import { bankCreditForCollection } from '../bank-posting.ts';
import { dateInWords, deriveBillTotals, financialYearOf } from '../calculations.ts';
import { numberKey, type BtFinding } from '../checks.ts';
import { subtractMoney, sumMoney, toPaise } from '../money.ts';
import type { CollectionInput } from '../schemas';
import type { Bill, BillCollection, BillCollectionRef, BillTrackingConfig, CollectionStatus } from '../types';
import { isNoteType, receiptBlockReason } from '../certification.ts';
import { assertMonthOpen, calculationOptions, logReopened, reopenedStep, totalsUpdate } from './bills';
import { bankMonthFinding, enforceChecks } from './checks';
import { BtError, db, type BtContext } from './context';
import { readReleases, syncReleases, type ReleaseDocs } from './retention-releases';
import { billRecordRef, BT_COLLECTIONS, clean, loadConfig, logActivityTx, nowIso } from './store';

type StoredBill = Bill & { organizationId: string };
type StoredCollection = BillCollection & { organizationId: string; /** The UTR as compared (`numberKey`): capitals and spaces do not make a second number. */ utrKey?: string };

/** Bank Balance's ledger of bank entries — a Credit here is money in the account. */
const BANK_EXPENSES = 'bankExpenses';
/** Bank Balance's accounts: a receipt that names one posts its Credit there. */
const BANK_ACCOUNTS = 'bankAccounts';

const billReference = (bill: Pick<Bill, 'gstInvoiceNumber' | 'billSerialNumber' | 'id'>) => bill.gstInvoiceNumber || bill.billSerialNumber || bill.id;

/**
 * An allocation must move a bill's open balance towards zero: a positive amount pays an invoice, a
 * negative one sets a credit note off. One of the other sign would grow the balance instead — a
 * credit note "paid" +₹10,000 owes the client ₹10,000 more. A bill with nothing open is left to the
 * over-receipt rules.
 */
function assertAllocationSign(bill: StoredBill, amount: number): void {
  if (toPaise(amount) === 0 || toPaise(bill.outstandingAmount) === 0 || Math.sign(amount) === Math.sign(bill.outstandingAmount)) return;
  throw new BtError(`${billReference(bill)}: ₹${amount} goes the wrong way for its open balance of ₹${bill.outstandingAmount}. Pay an invoice with a positive amount, and set a credit note off with a negative one.`);
}

/**
 * Whether an allocation sets a balance off rather than paying it: one of the other sign to the
 * receipt, or any negative amount on a credit or debit note (a receipt made of set-offs alone is
 * negative itself). A receipt of ₹0 — credit notes covering their bills in full — pays the bills and
 * sets the notes off, like any receipt of money.
 */
const isSetOff = (bill: StoredBill, amount: number, receiptAmount: number): boolean => Math.sign(amount) !== (Math.sign(receiptAmount) || 1) || (amount < 0 && isNoteType(bill.transactionType));

/** A note's open balance set off in a receipt: only a note's, of its sign, and no more of it than is still open. */
function assertSetOff(bill: StoredBill, amount: number, tolerance: number): void {
  if (!isNoteType(bill.transactionType) || Math.sign(bill.outstandingAmount) !== Math.sign(amount)) {
    throw new BtError(`${billReference(bill)}: only a credit or debit note's open balance can be set off against a receipt.`);
  }
  if (Math.abs(toPaise(amount)) > Math.abs(toPaise(bill.outstandingAmount)) + toPaise(Math.abs(tolerance))) {
    throw new BtError(`${billReference(bill)}: ₹${Math.abs(amount)} is more than its open balance of ₹${Math.abs(bill.outstandingAmount)}.`);
  }
}

/**
 * Writes the Bank Balance Credit for a verified receipt and returns its id, or `undefined` when
 * the receipt does not post one (no account chosen, or one is already posted — see
 * `bankCreditForCollection`). The caller stores the id as `bankExpenseId` on the receipt **in the
 * same transaction**, which is what makes a second verify a no-op instead of a second credit.
 *
 * Write-only: nothing is read here, so it may be called after the transaction's reads.
 */
function postBankCredit(transaction: Transaction, collection: StoredCollection): string | undefined {
  const draft = bankCreditForCollection(collection);
  if (!draft) return undefined;
  const ref = db().collection(BANK_EXPENSES).doc();
  // `clean` is applied to the draft only: a Timestamp is an object clean() would flatten.
  transaction.set(ref, { ...clean(draft), date: Timestamp.fromDate(draft.date), createdAt: Timestamp.now() });
  return ref.id;
}

/**
 * Removes the Credit a cancelled receipt had posted, if any, and returns the update that clears
 * the pointer.
 *
 * The bank row is **deleted**, not flagged — unlike a retention release, which is marked
 * cancelled. The Bank Balance ledger sums every `bankExpenses` row and has no status column, so a
 * flagged row would still be counted and the balance would stay overstated.
 */
function reverseBankCredit(transaction: Transaction, collection: StoredCollection): Record<string, unknown> {
  if (!collection.bankExpenseId) return {};
  transaction.delete(db().collection(BANK_EXPENSES).doc(collection.bankExpenseId));
  return { bankExpenseId: FieldValue.delete() };
}

/**
 * Recomputes a bill after its receipt list changed, and returns the update to write. Spreading the
 * stored bill carries its certification, so a certified bill's outstanding is measured against the
 * certified deductions; every total is rewritten, so the stored net always matches that outstanding.
 */
function billUpdateFor(bill: StoredBill, collections: BillCollectionRef[], config: BillTrackingConfig): Record<string, unknown> {
  const totals = deriveBillTotals({ ...bill, collections }, calculationOptions(config));
  return { collections, ...totalsUpdate(bill, totals, config.settings), version: (bill.version ?? 1) + 1, updatedAt: nowIso() };
}

/**
 * Writes a bill whose receipts changed, with what follows from it: the releases of a retention bill, and
 * a closed bill reopened when money is owed on it again.
 */
function writeBill(transaction: Transaction, context: BtContext, entry: { ref: DocumentReference; bill: StoredBill }, collections: BillCollectionRef[], config: BillTrackingConfig, releases: ReleaseDocs, why: string, added?: { collectionId: string; receiptDate: string }): void {
  const { ref, bill } = entry;
  transaction.update(ref, billUpdateFor(bill, collections, config));
  const totals = deriveBillTotals({ ...bill, collections }, calculationOptions(config));
  syncReleases(transaction, context, { ...bill, collections, netReceivable: totals.netReceivable }, releases.get(bill.id), config, added);
  logReopened(transaction, context, bill, reopenedStep(bill, totals, config.settings), config.settings, why);
}

/** Receipts, not cancelled, that already carry this UTR — read with the transaction, so two saves cannot both miss. */
async function sameUtr(transaction: Transaction, context: BtContext, utr: string | undefined, ignoreId?: string): Promise<BtFinding[]> {
  const key = numberKey(utr);
  if (!key) return [];
  const receipts = db().collection(BT_COLLECTIONS.collections);
  // Receipts recorded before the key was kept are found by the number as typed.
  const [byKey, asTyped] = [await transaction.get(receipts.where('utrKey', '==', key)), await transaction.get(receipts.where('utrNumber', '==', utr))];
  const other = [...byKey.docs, ...asTyped.docs].find((doc) => doc.id !== ignoreId && doc.data().organizationId === context.organizationId && doc.data().status !== 'cancelled');
  if (!other) return [];
  const { amount, receiptDate, projectIds } = other.data() as StoredCollection;
  // What the other receipt was for is told only to those who may see its projects.
  const known = projectIds.every((projectId) => context.can('Collections', 'View', projectId));
  return [{ check: 'duplicateReceipt', message: `UTR ${utr} is already on ${known ? `a receipt of ₹${amount.toLocaleString('en-IN')} dated ${dateInWords(receiptDate)}` : 'another receipt'}.` }];
}

const futureReceipt = (context: BtContext, receiptDate: string): BtFinding[] => (receiptDate > context.today ? [{ check: 'receiptInFuture', message: `The receipt is dated ${dateInWords(receiptDate)}, after today.` }] : []);

async function readBills(transaction: Transaction, context: BtContext, billIds: string[]): Promise<Map<string, { ref: DocumentReference; bill: StoredBill }>> {
  const refs = billIds.map((id) => db().collection(BT_COLLECTIONS.bills).doc(id));
  const snapshots = await transaction.getAll(...refs);
  const bills = new Map<string, { ref: DocumentReference; bill: StoredBill }>();
  snapshots.forEach((snapshot, index) => {
    if (!snapshot.exists) throw new BtError(`Bill ${billIds[index]} not found.`, 404);
    const bill = { ...(snapshot.data() as StoredBill), id: snapshot.id };
    if (bill.organizationId !== context.organizationId) throw new BtError(`Bill ${billIds[index]} not found.`, 404);
    if (bill.isDeleted) throw new BtError(`Bill ${bill.billSerialNumber ?? bill.id} has been deleted.`, 410);
    bills.set(snapshot.id, { ref: refs[index], bill });
  });
  return bills;
}

export async function createCollection(context: BtContext, input: CollectionInput): Promise<{ id: string; unallocated: number }> {
  const config = await loadConfig(context.organizationId);
  assertMonthOpen(context, config, [input.receiptDate], 'Recording a receipt dated in it');
  const billIds = input.allocations.map((entry) => entry.billId);
  if (new Set(billIds).size !== billIds.length) throw new BtError('Each bill can appear only once in an allocation.');
  const allocated = sumMoney(input.allocations.map((entry) => entry.amount));
  const unallocated = subtractMoney(input.amount, allocated);
  // An allocation of the opposite sign sets a credit (or debit) note's balance off inside the receipt:
  // the client pays the invoice less the credit note, so the receipt carries the invoice in full and
  // the note's negative balance — each settled, the bank credited the difference. Which bills those
  // may be is checked against the bills themselves below.
  const offsets = input.allocations.filter((entry) => Math.sign(entry.amount) !== (Math.sign(input.amount) || 1));
  if (toPaise(input.amount) === 0 && !offsets.length) throw new BtError('Enter the amount received.');
  if (offsets.length && Math.sign(allocated) !== Math.sign(input.amount)) throw new BtError('The notes set off in a receipt cannot exceed the bills it pays.');
  if (Math.abs(toPaise(allocated)) > Math.abs(toPaise(input.amount))) throw new BtError(`Allocations (₹${allocated}) exceed the receipt amount (₹${input.amount}).`);
  if (toPaise(unallocated) !== 0) {
    if (!input.allowUnallocated) throw new BtError(`Allocations total ₹${allocated} but the receipt is ₹${input.amount}. Allocate the full amount or hold the difference as unallocated.`);
  }
  const verify = Boolean(input.verifyNow);
  const status: CollectionStatus = verify ? 'verified' : 'draft';

  const firestore = db();
  // The form's own id for this save: sent again after a lost reply, it finds the receipt already there.
  const receipts = firestore.collection(BT_COLLECTIONS.collections);
  const ref = input.requestId ? receipts.doc(`rcpt-${input.requestId}`) : receipts.doc();
  let notify: StoredBill[] = [];
  await firestore.runTransaction(async (transaction) => {
    notify = [];
    const sent = input.requestId ? await transaction.get(ref) : null;
    if (sent?.exists) {
      if (sent.data()?.organizationId === context.organizationId && sent.data()?.createdBy === context.userId) return;
      throw new BtError('This receipt could not be told from another one. Reload the page and enter it again.', 409);
    }
    const bills = await readBills(transaction, context, billIds);
    // The account a receipt posts its Credit to must exist in Bank Balance (read before any write).
    const stored = input.bankAccountId ? await transaction.get(firestore.collection(BANK_ACCOUNTS).doc(input.bankAccountId)) : null;
    if (input.bankAccountId && !stored?.exists) throw new BtError('That bank account is not in Bank Balance → Accounts any more. Choose the account again.');
    for (const { bill } of bills.values()) {
      context.require('Collections', 'Add', bill.projectId);
      if (verify) context.require('Collections', 'Verify', bill.projectId);
      if (toPaise(unallocated) !== 0 && !context.can('Collections', 'Hold Unallocated', bill.projectId)) throw new BtError('Holding part of a receipt unallocated needs Collections · Hold Unallocated.', 403);
      const blocked = receiptBlockReason(bill, config.settings);
      if (blocked) throw new BtError(blocked, 409, { billId: bill.id, needs: 'certification' });
    }
    for (const entry of input.allocations) {
      const bill = bills.get(entry.billId)?.bill as StoredBill;
      assertAllocationSign(bill, entry.amount);
      if (isSetOff(bill, entry.amount, input.amount)) assertSetOff(bill, entry.amount, config.settings.tolerance);
    }
    const account = input.bankAccountId ? { id: input.bankAccountId, name: input.bankAccountName } : null;
    const postsCredit = verify && toPaise(input.amount) !== 0 && input.paymentMode !== 'ADJUSTMENT';
    enforceChecks(config, [...futureReceipt(context, input.receiptDate), ...(await sameUtr(transaction, context, input.utrNumber)), ...(postsCredit ? await bankMonthFinding(input.receiptDate, account) : [])], input.acknowledged);
    const releases = await readReleases(transaction, [...bills.values()].map(({ bill }) => bill));
    const first = bills.get(billIds[0])?.bill as StoredBill;
    const collection: StoredCollection = clean({
      id: ref.id,
      organizationId: context.organizationId,
      financialYear: financialYearOf(input.receiptDate),
      receiptDate: input.receiptDate,
      amount: input.amount,
      allocatedAmount: allocated,
      unallocatedAmount: unallocated,
      allocations: input.allocations.map((entry) => {
        const bill = bills.get(entry.billId)?.bill as StoredBill;
        return clean({ billId: bill.id, billSerialNumber: bill.billSerialNumber, gstInvoiceNumber: bill.gstInvoiceNumber, projectId: bill.projectId, projectNameSnapshot: bill.projectNameSnapshot, amount: entry.amount });
      }),
      billIds,
      projectIds: [...new Set([...bills.values()].map(({ bill }) => bill.projectId))],
      clientId: first.clientId,
      clientNameSnapshot: first.clientNameSnapshot,
      paymentMode: input.paymentMode,
      bankReference: input.bankReference,
      utrNumber: input.utrNumber,
      utrKey: numberKey(input.utrNumber) || undefined,
      requestId: input.requestId,
      bankAccountId: input.bankAccountId,
      bankAccountName: input.bankAccountName,
      remarks: input.remarks,
      status,
      source: 'manual',
      createdBy: context.userId,
      createdByName: context.userName,
      createdAt: nowIso(),
      verifiedBy: verify ? context.userId : undefined,
      verifiedByName: verify ? context.userName : undefined,
      verifiedAt: verify ? nowIso() : undefined,
      updatedAt: nowIso(),
    });
    // Bank Balance: one Credit for the whole receipt, and only once it is verified — a draft is
    // not yet money in the bank. Nothing is written when no account was chosen.
    const bankExpenseId = verify ? postBankCredit(transaction, collection) : undefined;
    transaction.set(ref, bankExpenseId ? { ...collection, bankExpenseId } : collection);

    for (const entry of input.allocations) {
      const { ref: billRef, bill } = bills.get(entry.billId) as { ref: DocumentReference; bill: StoredBill };
      const mirror: BillCollectionRef = clean({ collectionId: ref.id, receiptDate: input.receiptDate, amount: entry.amount, status, utrNumber: input.utrNumber, paymentMode: input.paymentMode });
      writeBill(transaction, context, { ref: billRef, bill }, [...(bill.collections ?? []), mirror], config, releases, 'a receipt was recorded', verify ? { collectionId: ref.id, receiptDate: input.receiptDate } : undefined);
      logActivityTx(transaction, context, {
        entityType: 'collection',
        entityId: ref.id,
        billId: bill.id,
        projectId: bill.projectId,
        action: 'receipt_added',
        recordRef: billRecordRef(bill),
        summary: `₹${entry.amount.toLocaleString('en-IN')} receipt ${verify ? 'recorded and verified' : 'recorded (draft)'} against ${bill.gstInvoiceNumber || bill.billSerialNumber || 'bill'}${input.utrNumber ? ` · UTR ${input.utrNumber}` : ''}`,
        previous: { totalReceived: bill.totalReceived, outstandingAmount: bill.outstandingAmount },
        next: { receiptAmount: entry.amount, receiptDate: input.receiptDate, status },
      });
      notify.push(bill);
    }
  });

  if (notify.length) await notifyReceipt(context, notify, input.amount, verify);
  return { id: ref.id, unallocated };
}

async function notifyReceipt(context: BtContext, bills: StoredBill[], amount: number, verified: boolean): Promise<void> {
  try {
    const userIds = [...new Set(bills.map((bill) => bill.collectionOwnerId).filter((id): id is string => Boolean(id) && id !== context.userId))];
    if (!userIds.length) return;
    const first = bills[0];
    await dispatchNotificationServer(
      { userIds },
      {
        type: 'record_assigned',
        module: ACTIVITY_MODULES.BILL_TRACKING,
        title: verified ? 'Receipt recorded' : 'Receipt awaiting verification',
        body: `₹${amount.toLocaleString('en-IN')} against ${bills.length > 1 ? `${bills.length} bills` : first.gstInvoiceNumber || first.billSerialNumber || 'a bill'} · ${first.projectNameSnapshot}`,
        itemId: first.id,
        itemRef: first.gstInvoiceNumber || first.billSerialNumber,
        link: `/bill-tracking/bills/${first.id}`,
        organizationId: context.organizationId,
      },
    );
  } catch {
    // Best-effort.
  }
}

/** Verify or cancel a receipt; every allocated bill is recomputed in the same transaction. */
export async function changeCollectionStatus(context: BtContext, collectionId: string, action: 'verify' | 'cancel', reason?: string, acknowledged?: readonly string[]): Promise<void> {
  const config = await loadConfig(context.organizationId);
  const firestore = db();
  const ref = firestore.collection(BT_COLLECTIONS.collections).doc(collectionId);
  await firestore.runTransaction(async (transaction) => {
    const snapshot = await transaction.get(ref);
    if (!snapshot.exists) throw new BtError('Receipt not found.', 404);
    const collection = { ...(snapshot.data() as StoredCollection), id: snapshot.id };
    if (collection.organizationId !== context.organizationId) throw new BtError('Receipt not found.', 404);
    if (collection.status === 'cancelled') throw new BtError('This receipt is already cancelled.', 409);
    if (action === 'verify' && collection.status === 'verified') throw new BtError('This receipt is already verified.', 409);
    if (action === 'cancel' && !reason) throw new BtError('Give a reason for cancelling a receipt.');
    assertMonthOpen(context, config, [collection.receiptDate], action === 'cancel' ? 'Cancelling a receipt dated in it' : 'Verifying a receipt dated in it');

    const bills = await readBills(transaction, context, collection.billIds);
    // Releases of the retention bills it pays must be read before any write.
    const releases = await readReleases(transaction, [...bills.values()].map(({ bill }) => bill));
    for (const { bill } of bills.values()) context.require('Collections', action === 'verify' ? 'Verify' : 'Cancel', bill.projectId);
    // A receipt drafted before the client certified still waits for the certification to count.
    if (action === 'verify') {
      for (const { bill } of bills.values()) {
        const blocked = receiptBlockReason(bill, config.settings);
        if (blocked) throw new BtError(blocked, 409, { billId: bill.id, needs: 'certification' });
      }
      // A draft does not hold a note's balance, so a set-off is checked again against the note as it
      // stands now: corrected since, or set off by another receipt verified first.
      for (const allocation of collection.allocations) {
        const entry = bills.get(allocation.billId);
        if (entry && isSetOff(entry.bill, allocation.amount, collection.amount)) assertSetOff(entry.bill, allocation.amount, config.settings.tolerance);
      }
    }

    // The bank credit this posts or takes out again: into an account that is still there, and a month
    // Bank Balance has not closed (Settings → Checks).
    const account = collection.bankAccountId ? { id: collection.bankAccountId, name: collection.bankAccountName } : null;
    const movesCredit = action === 'verify' ? Boolean(bankCreditForCollection(collection)) : Boolean(collection.bankExpenseId);
    if (movesCredit && account && action === 'verify' && !(await transaction.get(firestore.collection(BANK_ACCOUNTS).doc(account.id))).exists) {
      throw new BtError(`The bank account on this receipt (${account.name ?? 'no longer named'}) has been deleted from Bank Balance. Cancel the receipt and enter it again with the right account.`, 409);
    }
    enforceChecks(config, [...(action === 'verify' ? futureReceipt(context, collection.receiptDate) : []), ...(movesCredit ? await bankMonthFinding(collection.receiptDate, account) : [])], acknowledged);

    const status: CollectionStatus = action === 'verify' ? 'verified' : 'cancelled';
    // Bank Balance: verifying posts the Credit (once — a `bankExpenseId` already on the receipt
    // means it is posted), cancelling deletes it and clears the pointer, so the receipt never
    // names a row that is gone. Kept outside `clean`: the cancel patch carries a FieldValue.
    let bankPatch: Record<string, unknown> = {};
    if (action === 'verify') {
      const bankExpenseId = postBankCredit(transaction, collection);
      if (bankExpenseId) bankPatch = { bankExpenseId };
    } else {
      bankPatch = reverseBankCredit(transaction, collection);
    }
    transaction.update(ref, {
      ...clean({
        status,
        updatedAt: nowIso(),
        ...(action === 'verify'
          ? { verifiedBy: context.userId, verifiedByName: context.userName, verifiedAt: nowIso() }
          : { cancelledBy: context.userId, cancelledAt: nowIso(), cancelReason: reason }),
      }),
      ...bankPatch,
    });

    for (const allocation of collection.allocations) {
      const entry = bills.get(allocation.billId);
      if (!entry) continue;
      const { bill } = entry;
      const collections = (bill.collections ?? []).map((mirror) => (mirror.collectionId === collectionId ? { ...mirror, status } : mirror));
      writeBill(transaction, context, entry, collections, config, releases, action === 'verify' ? 'a receipt was verified' : 'its receipt was cancelled', action === 'verify' ? { collectionId, receiptDate: collection.receiptDate } : undefined);
      logActivityTx(transaction, context, {
        entityType: 'collection',
        entityId: collectionId,
        billId: bill.id,
        projectId: bill.projectId,
        action: action === 'verify' ? 'receipt_verified' : 'receipt_cancelled',
        recordRef: billRecordRef(bill),
        summary: `₹${allocation.amount.toLocaleString('en-IN')} receipt ${action === 'verify' ? 'verified' : 'cancelled'} on ${bill.gstInvoiceNumber || bill.billSerialNumber || 'bill'}`,
        previous: { status: collection.status, outstandingAmount: bill.outstandingAmount },
        next: { status },
        reason,
      });
    }
    if (action === 'cancel') [...releases.values()].flat().forEach((doc) => {
      if (doc.data().status === 'active' && doc.data().collectionId === collectionId) transaction.update(doc.ref, { status: 'cancelled', cancelledBy: context.userId, cancelledAt: nowIso(), cancelReason: `Receipt cancelled: ${reason}` });
    });
  });
}

/**
 * Puts the part of a receipt held unallocated to bills. The money is already in the bank (its credit was
 * posted for the whole receipt), so nothing moves there; the bills it now pays are recomputed, as when a
 * receipt is recorded. A bill the receipt already pays gets the two amounts together.
 */
export async function allocateHeld(context: BtContext, collectionId: string, allocations: CollectionInput['allocations'], acknowledged?: readonly string[]): Promise<{ unallocated: number }> {
  const config = await loadConfig(context.organizationId);
  if (!allocations.length) throw new BtError('Choose the bills this money is for.');
  if (new Set(allocations.map((entry) => entry.billId)).size !== allocations.length) throw new BtError('Each bill can appear only once in an allocation.');
  const firestore = db();
  const ref = firestore.collection(BT_COLLECTIONS.collections).doc(collectionId);
  let left = 0;
  await firestore.runTransaction(async (transaction) => {
    const snapshot = await transaction.get(ref);
    const receipt = { ...(snapshot.data() as StoredCollection), id: snapshot.id };
    if (!snapshot.exists || receipt.organizationId !== context.organizationId) throw new BtError('Receipt not found.', 404);
    if (receipt.status === 'cancelled') throw new BtError('This receipt is cancelled.', 409);
    const added = sumMoney(allocations.map((entry) => entry.amount));
    if (toPaise(receipt.unallocatedAmount) === 0) throw new BtError('Nothing is left to allocate on this receipt.', 409);
    if (Math.sign(added) !== Math.sign(receipt.unallocatedAmount) || Math.abs(toPaise(added)) > Math.abs(toPaise(receipt.unallocatedAmount))) {
      throw new BtError(`₹${added.toLocaleString('en-IN')} is more than the ₹${receipt.unallocatedAmount.toLocaleString('en-IN')} still held on this receipt.`);
    }
    assertMonthOpen(context, config, [receipt.receiptDate], 'Allocating a receipt dated in it');
    // The bills it already pays too: the person answers for the whole receipt.
    const bills = await readBills(transaction, context, [...new Set([...receipt.billIds, ...allocations.map((entry) => entry.billId)])]);
    const verified = receipt.status === 'verified';
    for (const entry of allocations) {
      const bill = bills.get(entry.billId)?.bill as StoredBill;
      context.require('Collections', 'Add', bill.projectId);
      if (verified) context.require('Collections', 'Verify', bill.projectId);
      const blocked = receiptBlockReason(bill, config.settings);
      if (blocked) throw new BtError(blocked, 409, { billId: bill.id, needs: 'certification' });
      assertAllocationSign(bill, entry.amount);
      if (isSetOff(bill, entry.amount, receipt.amount)) assertSetOff(bill, entry.amount, config.settings.tolerance);
    }
    for (const billId of receipt.billIds) context.require('Collections', 'View', (bills.get(billId)?.bill as StoredBill).projectId);
    enforceChecks(config, futureReceipt(context, receipt.receiptDate), acknowledged);
    const releases = await readReleases(transaction, allocations.map((entry) => bills.get(entry.billId)?.bill as StoredBill));

    left = subtractMoney(receipt.unallocatedAmount, added);
    const merged = receipt.allocations.map((entry) => {
      const more = allocations.find((candidate) => candidate.billId === entry.billId);
      return more ? { ...entry, amount: sumMoney([entry.amount, more.amount]) } : entry;
    });
    for (const entry of allocations) {
      if (merged.some((candidate) => candidate.billId === entry.billId)) continue;
      const bill = bills.get(entry.billId)?.bill as StoredBill;
      merged.push(clean({ billId: bill.id, billSerialNumber: bill.billSerialNumber, gstInvoiceNumber: bill.gstInvoiceNumber, projectId: bill.projectId, projectNameSnapshot: bill.projectNameSnapshot, amount: entry.amount }));
    }
    transaction.update(ref, {
      allocations: merged,
      allocatedAmount: sumMoney(merged.map((entry) => entry.amount)),
      unallocatedAmount: left,
      billIds: merged.map((entry) => entry.billId),
      projectIds: [...new Set(merged.map((entry) => entry.projectId))],
      updatedAt: nowIso(),
    });
    for (const entry of allocations) {
      const target = bills.get(entry.billId) as { ref: DocumentReference; bill: StoredBill };
      const { bill } = target;
      const mine = (bill.collections ?? []).find((mirror) => mirror.collectionId === collectionId);
      const mirror: BillCollectionRef = clean({ collectionId, receiptDate: receipt.receiptDate, amount: sumMoney([mine?.amount ?? 0, entry.amount]), status: receipt.status, utrNumber: receipt.utrNumber, paymentMode: receipt.paymentMode });
      const collections = mine ? (bill.collections ?? []).map((item) => (item.collectionId === collectionId ? mirror : item)) : [...(bill.collections ?? []), mirror];
      writeBill(transaction, context, target, collections, config, releases, 'a receipt was allocated', verified ? { collectionId, receiptDate: receipt.receiptDate } : undefined);
      logActivityTx(transaction, context, {
        entityType: 'collection',
        entityId: collectionId,
        billId: bill.id,
        projectId: bill.projectId,
        action: 'receipt_allocated',
        recordRef: billRecordRef(bill),
        summary: `₹${entry.amount.toLocaleString('en-IN')} held on the receipt of ${receipt.receiptDate} allocated to ${billReference(bill)}`,
        previous: { outstandingAmount: bill.outstandingAmount, unallocated: receipt.unallocatedAmount },
        next: { allocated: entry.amount, unallocated: left },
      });
    }
  });
  return { unallocated: left };
}

/** Reference details of a receipt (UTR, mode, bank, remarks). Amounts change only by cancel and re-enter. */
export async function updateCollectionDetails(
  context: BtContext,
  collectionId: string,
  patch: Pick<CollectionInput, 'paymentMode' | 'bankReference' | 'utrNumber' | 'bankAccountName' | 'remarks' | 'acknowledged'>,
): Promise<void> {
  const config = await loadConfig(context.organizationId);
  const firestore = db();
  const ref = firestore.collection(BT_COLLECTIONS.collections).doc(collectionId);
  await firestore.runTransaction(async (transaction) => {
    const snapshot = await transaction.get(ref);
    if (!snapshot.exists) throw new BtError('Receipt not found.', 404);
    const collection = { ...(snapshot.data() as StoredCollection), id: snapshot.id };
    if (collection.organizationId !== context.organizationId) throw new BtError('Receipt not found.', 404);
    for (const projectId of collection.projectIds) context.require('Collections', 'Edit', projectId);
    if (collection.status === 'cancelled') throw new BtError('A cancelled receipt cannot be edited.', 409);
    const bills = await readBills(transaction, context, collection.billIds);
    if (numberKey(patch.utrNumber) !== numberKey(collection.utrNumber)) enforceChecks(config, await sameUtr(transaction, context, patch.utrNumber, collectionId), patch.acknowledged);
    // The details as they should now read: a UTR, reference or remark left blank is cleared (on the
    // receipt as on its bills' mirrors); the mode and the account's name stay unless given.
    const paymentMode = patch.paymentMode ?? collection.paymentMode;
    const cleared = (value: string | undefined) => value ?? FieldValue.delete();
    transaction.update(ref, {
      ...clean({ paymentMode, bankAccountName: patch.bankAccountName ?? collection.bankAccountName, updatedAt: nowIso() }),
      utrNumber: cleared(patch.utrNumber),
      utrKey: cleared(numberKey(patch.utrNumber) || undefined),
      bankReference: cleared(patch.bankReference),
      remarks: cleared(patch.remarks),
    });
    for (const { ref: billRef, bill } of bills.values()) {
      const collections = (bill.collections ?? []).map((mirror) => (mirror.collectionId === collectionId ? clean({ ...mirror, utrNumber: patch.utrNumber, paymentMode }) : mirror));
      transaction.update(billRef, { collections, updatedAt: nowIso() });
      // Logged on each bill, with its project, so the change shows in that bill's history and only to
      // those who can see its project.
      logActivityTx(transaction, context, {
        entityType: 'collection',
        entityId: collectionId,
        billId: bill.id,
        projectId: bill.projectId,
        action: 'receipt_details_edited',
        recordRef: billRecordRef(bill),
        summary: `Receipt reference details edited on ${billReference(bill)}`,
        previous: { utrNumber: collection.utrNumber ?? null, paymentMode: collection.paymentMode ?? null, bankReference: collection.bankReference ?? null },
        next: { utrNumber: patch.utrNumber ?? null, paymentMode: paymentMode ?? null, bankReference: patch.bankReference ?? null },
      });
    }
  });
}
