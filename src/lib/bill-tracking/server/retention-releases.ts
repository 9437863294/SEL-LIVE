import 'server-only';

/**
 * The releases a retention bill's receipts make, kept in step with the bill.
 *
 * Each verified receipt on a retention bill has one release in the retention ledger. What they release
 * together is the claim in the proportion the bill has been paid (`releasesOfReceipts`), so anything
 * that moves the bill's net, its claim or its receipts — another receipt, a deduction entered later, the
 * client's certification — is followed here, in the same transaction. Releases recorded by hand carry no
 * receipt and are never touched.
 */

import type { DocumentReference, QueryDocumentSnapshot, Transaction } from 'firebase-admin/firestore';

import { subtractMoney, toPaise } from '../money.ts';
import { releasesOfReceipts } from '../retention-bill.ts';
import type { Bill, BillTrackingConfig, RetentionRelease } from '../types';
import { db, type BtContext } from './context';
import { BT_COLLECTIONS, clean, nowIso } from './store';

type StoredBill = Bill & { organizationId: string };
export type ReleaseDocs = Map<string, QueryDocumentSnapshot[]>;

/** The releases of these retention bills, by bill — read before the transaction writes anything. */
export async function readReleases(transaction: Transaction, bills: readonly StoredBill[]): Promise<ReleaseDocs> {
  const found: ReleaseDocs = new Map();
  for (const bill of bills) {
    if (!bill.isRetentionBill) continue;
    found.set(bill.id, (await transaction.get(db().collection(BT_COLLECTIONS.retention).where('retentionBillId', '==', bill.id))).docs);
  }
  return found;
}

/**
 * Brings the releases into line with `bill` as it will be stored: `added` is the receipt just verified
 * on it, which gets a release of its own. A bill that names the slab it releases passes that slab on
 * (head, rate and the head's kind); otherwise it is a project-level release of invoice retention.
 */
export function syncReleases(transaction: Transaction, context: BtContext, bill: StoredBill, docs: readonly QueryDocumentSnapshot[] | undefined, config: BillTrackingConfig, added?: { collectionId: string; receiptDate: string }): void {
  if (!bill.isRetentionBill) return;
  const verified = (bill.collections ?? []).filter((entry) => entry.status === 'verified');
  const wanted = releasesOfReceipts(bill, verified);
  const recorded = new Set<string>();
  for (const doc of docs ?? []) {
    const release = doc.data() as RetentionRelease;
    if (release.status !== 'active' || !release.collectionId) continue;
    recorded.add(release.collectionId);
    const amount = wanted.get(release.collectionId);
    if (amount !== undefined && toPaise(subtractMoney(amount, release.amount)) !== 0) transaction.update(doc.ref, { amount, updatedAt: nowIso() });
  }
  if (!added || recorded.has(added.collectionId)) return;
  const slab = bill.releasesRetention;
  // A head deleted from Settings since keeps its id and rate; only its kind falls back.
  const kind = (slab && config.deductionTypes.find((type) => type.id === slab.deductionTypeId)?.kind) || 'retention_invoice';
  const ref: DocumentReference = db().collection(BT_COLLECTIONS.retention).doc();
  const release: Omit<RetentionRelease, 'id'> & { organizationId: string } = clean({
    organizationId: context.organizationId,
    projectId: bill.projectId,
    projectNameSnapshot: bill.projectNameSnapshot,
    retentionBillId: bill.id,
    collectionId: added.collectionId,
    kind,
    deductionTypeId: slab?.deductionTypeId,
    rate: slab?.rate,
    releaseDate: added.receiptDate,
    amount: wanted.get(added.collectionId) ?? 0,
    remarks: `Receipt against retention bill ${bill.gstInvoiceNumber || bill.billSerialNumber || bill.id}`,
    status: 'active',
    createdBy: context.userId,
    createdByName: context.userName,
    createdAt: nowIso(),
  });
  transaction.set(ref, release);
}
