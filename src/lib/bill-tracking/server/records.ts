import 'server-only';

/**
 * The records that hang off a bill or a project: follow-ups (with payment commitments), comments,
 * documents, retention releases and collection targets.
 *
 * Follow-ups keep three rollups on the bill (last follow-up, next follow-up, next commitment) so the
 * outstanding register can filter and sort on them without reading every follow-up. The rollup is
 * recomputed from all of the bill's follow-ups inside the same transaction that writes one.
 *
 * Documents are stored with the Admin SDK under `bill-tracking/{organization}/{bill}/…` and served
 * only through the API, which checks the caller's access to the bill's project. The storage rules
 * deny that prefix to clients, so a guessed path is useless.
 */

import { FieldValue } from 'firebase-admin/firestore';

import { ACTIVITY_MODULES } from '@/lib/activity-modules';
import { getFirebaseAdminBucket } from '@/lib/firebase-admin';
import { dispatchNotificationServer } from '@/lib/notifications-server';

import { financialYearOf, isoWeekRange } from '../calculations.ts';
import { subtractMoney, sumBy, toPaise } from '../money.ts';
import { billedOnly, followUpRollup } from '../reports.ts';
import type { BtFinding } from '../checks.ts';
import type { Bill, BillComment, BillDocument, BillDocumentCategory, BillFollowUp, BillTrackingConfig, CollectionTarget, RetentionRelease } from '../types';
import { isInvolved, markUnraised } from '../workflow.ts';
import type { z } from 'zod';
import type { commitmentUpdateSchema, followUpInputSchema, retentionReleaseSchema, targetInputSchema } from '../schemas';
import { assertMonthOpen, retentionHead, roundSlabRate } from './bills';
import { enforceChecks } from './checks';
import { BtError, db, type BtContext } from './context';
import { billRecordRef, BT_COLLECTIONS, clean, loadBill, loadProject, loadConfig, logActivity, logActivityTx, nowIso, userName } from './store';

/* ── follow-ups ──────────────────────────────────────────────────────────── */

async function writeRollup(context: BtContext, billId: string, extra: { followUp?: Omit<BillFollowUp, 'id'> & { organizationId: string }; /** The new promise takes the place of those still open. */ replacesEarlier?: boolean; followUpId?: string; patch?: Record<string, unknown> }): Promise<string> {
  const firestore = db();
  const billRef = firestore.collection(BT_COLLECTIONS.bills).doc(billId);
  const newRef = extra.followUp ? firestore.collection(BT_COLLECTIONS.followUps).doc() : undefined;
  await firestore.runTransaction(async (transaction) => {
    const existing = await transaction.get(firestore.collection(BT_COLLECTIONS.followUps).where('billId', '==', billId));
    const billSnapshot = await transaction.get(billRef);
    // A promise given again replaces the one before it: left open, the earlier would stay the bill's next
    // commitment, and the new date would be neither reminded nor forecast.
    const replaced = new Set(
      extra.replacesEarlier && extra.followUp?.commitment
        ? existing.docs.filter((doc) => ['pending', 'partially_fulfilled'].includes((doc.data() as BillFollowUp).commitment?.status ?? '')).map((doc) => doc.id)
        : [],
    );
    for (const doc of existing.docs) if (replaced.has(doc.id)) transaction.update(doc.ref, { 'commitment.status': 'revised' });
    const followUps = existing.docs
      .map((doc) => ({ ...(doc.data() as BillFollowUp), id: doc.id }))
      .map((entry) => (replaced.has(entry.id) && entry.commitment ? { ...entry, commitment: { ...entry.commitment, status: 'revised' as const } } : entry))
      .map((entry) => (extra.followUpId === entry.id && extra.patch ? ({ ...entry, ...extra.patch } as BillFollowUp) : entry));
    if (extra.followUp && newRef) {
      transaction.set(newRef, clean(extra.followUp));
      followUps.push({ ...(extra.followUp as unknown as BillFollowUp), id: newRef.id });
    }
    if (extra.followUpId && extra.patch) transaction.update(firestore.collection(BT_COLLECTIONS.followUps).doc(extra.followUpId), clean(extra.patch));
    const rollup = followUpRollup(followUps, context.today);
    transaction.update(billRef, {
      lastFollowUpDate: rollup.lastFollowUpDate ?? FieldValue.delete(),
      // A new follow-up sets the next date; marking a promise met does not touch the one planned (it may
      // have been set for many bills at once, and is on no follow-up).
      ...(extra.followUp ? { nextFollowUpDate: rollup.nextFollowUpDate ?? FieldValue.delete() } : {}),
      nextCommitmentDate: rollup.nextCommitmentDate ?? FieldValue.delete(),
      nextCommitmentAmount: rollup.nextCommitmentAmount ?? FieldValue.delete(),
      version: (Number(billSnapshot.data()?.version) || 1) + 1,
      updatedAt: nowIso(),
    });
    logActivityTx(transaction, context, {
      entityType: 'followup',
      entityId: newRef?.id ?? extra.followUpId ?? billId,
      billId,
      projectId: String(billSnapshot.data()?.projectId ?? ''),
      recordRef: billRecordRef({ gstInvoiceNumber: billSnapshot.data()?.gstInvoiceNumber, billSerialNumber: billSnapshot.data()?.billSerialNumber }),
      action: extra.followUp ? (extra.followUp.commitment ? 'commitment_added' : 'followup_added') : 'commitment_updated',
      summary: extra.followUp
        ? `${extra.followUp.method} follow-up${extra.followUp.commitment ? ` · client committed ₹${extra.followUp.commitment.amount.toLocaleString('en-IN')} by ${extra.followUp.commitment.date}${replaced.size ? ', in place of an earlier promise' : ''}` : ''}`
        : `Commitment marked ${String((extra.patch?.commitment as { status?: string } | undefined)?.status ?? '').replace(/_/g, ' ')}`,
      next: extra.followUp ? { discussion: extra.followUp.discussion.slice(0, 200) } : extra.patch,
    });
  });
  return newRef?.id ?? extra.followUpId ?? '';
}

export async function addFollowUp(context: BtContext, billId: string, input: z.infer<typeof followUpInputSchema>): Promise<{ id: string }> {
  const bill = await loadBill(context, billId);
  context.require('Follow-ups', 'Add', bill.projectId);
  const ownerId = input.ownerId ?? bill.collectionOwnerId ?? context.userId;
  const followUp = clean({
    organizationId: context.organizationId,
    billId,
    projectId: bill.projectId,
    followUpDate: input.followUpDate,
    method: input.method,
    contactPerson: input.contactPerson,
    discussion: input.discussion,
    nextFollowUpDate: input.nextFollowUpDate,
    ownerId,
    ownerName: (await userName(ownerId)) ?? undefined,
    commitment: input.commitment ? { ...input.commitment, status: 'pending' as const } : undefined,
    status: 'open' as const,
    createdBy: context.userId,
    createdByName: context.userName,
    createdAt: nowIso(),
  });
  const id = await writeRollup(context, billId, { followUp, replacesEarlier: input.replacesEarlier !== false });
  return { id };
}

export async function updateCommitment(context: BtContext, billId: string, followUpId: string, input: z.infer<typeof commitmentUpdateSchema>): Promise<void> {
  const bill = await loadBill(context, billId);
  context.require('Follow-ups', 'Edit', bill.projectId);
  const snapshot = await db().collection(BT_COLLECTIONS.followUps).doc(followUpId).get();
  const followUp = snapshot.data() as BillFollowUp | undefined;
  if (!followUp || followUp.billId !== billId) throw new BtError('Follow-up not found.', 404);
  if (!followUp.commitment) throw new BtError('This follow-up has no commitment.', 409);
  const fulfilledAmount = input.fulfilledAmount ?? followUp.commitment.fulfilledAmount;
  if (input.status === 'partially_fulfilled' && !fulfilledAmount) throw new BtError('Enter the amount received against the commitment.');
  const commitment = clean({ ...followUp.commitment, status: input.status, fulfilledAmount, fulfilledDate: input.fulfilledDate ?? followUp.commitment.fulfilledDate });
  await writeRollup(context, billId, { followUpId, patch: { commitment, ...(input.closeFollowUp ? { status: 'closed' } : {}) } });
}

/* ── comments ────────────────────────────────────────────────────────────── */

export async function addComment(context: BtContext, billId: string, text: string, mentions: string[]): Promise<{ id: string }> {
  const bill = await loadBill(context, billId);
  context.require('Bills', 'View', bill.projectId);
  const ref = db().collection(BT_COLLECTIONS.comments).doc();
  const comment: Omit<BillComment, 'id'> & { organizationId: string; projectId: string } = {
    organizationId: context.organizationId,
    billId,
    projectId: bill.projectId,
    text,
    mentions,
    createdBy: context.userId,
    createdByName: context.userName,
    createdAt: nowIso(),
  };
  await ref.set(comment);
  await logActivity(context, { entityType: 'comment', entityId: ref.id, billId, projectId: bill.projectId, action: 'comment_added', recordRef: billRecordRef(bill), summary: `Comment: ${text.slice(0, 120)}` });
  const recipients = mentions.filter((id) => id !== context.userId);
  if (recipients.length) {
    try {
      await dispatchNotificationServer(
        { userIds: recipients },
        { type: 'record_assigned', module: ACTIVITY_MODULES.BILL_TRACKING, title: `${context.userName} mentioned you on a bill`, body: text.slice(0, 180), itemId: billId, itemRef: bill.gstInvoiceNumber || bill.billSerialNumber, link: `/bill-tracking/bills/${billId}`, organizationId: context.organizationId },
      );
    } catch {
      // Best-effort.
    }
  }
  return { id: ref.id };
}

/* ── documents ───────────────────────────────────────────────────────────── */

export const MAX_DOCUMENT_BYTES = 20 * 1024 * 1024;

const safeFileName = (name: string) => name.replace(/[^A-Za-z0-9._-]+/g, '_').slice(-120) || 'file';

/**
 * The attachment types accepted, by extension. The type stored and served is decided here, from the
 * name and the bytes — never the type the browser claimed, which whoever uploads controls.
 */
const DOCUMENT_TYPES: Readonly<Record<string, string>> = {
  pdf: 'application/pdf',
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  webp: 'image/webp',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  xls: 'application/vnd.ms-excel',
  csv: 'text/csv',
  doc: 'application/msword',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  txt: 'text/plain',
  zip: 'application/zip',
};

/** Types a browser may show in a tab (never HTML or SVG, which can carry script); everything else downloads. */
export const INLINE_DOCUMENT_TYPES: ReadonlySet<string> = new Set(['application/pdf', 'image/png', 'image/jpeg', 'image/webp']);

const startsWith = (bytes: Uint8Array, signature: readonly number[], offset = 0) => signature.every((byte, index) => bytes[offset + index] === byte);

/** Whether the bytes are what a type shown in a tab claims — a page renamed .pdf is not a PDF. */
function bytesMatch(contentType: string, bytes: Uint8Array): boolean {
  if (contentType === 'application/pdf') return startsWith(bytes, [0x25, 0x50, 0x44, 0x46]);
  if (contentType === 'image/png') return startsWith(bytes, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  if (contentType === 'image/jpeg') return startsWith(bytes, [0xff, 0xd8, 0xff]);
  if (contentType === 'image/webp') return startsWith(bytes, [0x52, 0x49, 0x46, 0x46]) && startsWith(bytes, [0x57, 0x45, 0x42, 0x50], 8);
  return true;
}

/** The type an attachment is stored and served as; anything not accepted is refused. */
export function documentContentType(fileName: string, bytes: Uint8Array): string {
  const extension = /\.([a-z0-9]+)$/.exec(fileName.toLowerCase())?.[1] ?? '';
  const contentType = DOCUMENT_TYPES[extension];
  if (!contentType) {
    throw new BtError(`${extension ? `.${extension} files` : 'Files without an extension'} cannot be attached. Attach a PDF, an image (PNG, JPG, WEBP), a spreadsheet (XLSX, XLS, CSV), a Word document, a text file or a ZIP.`, 415);
  }
  if (!bytesMatch(contentType, bytes)) throw new BtError(`${fileName} is not the ${extension.toUpperCase()} file its name says. Attach the original file.`, 415);
  return contentType;
}

export async function uploadDocument(context: BtContext, billId: string, file: File, category: BillDocumentCategory): Promise<{ id: string }> {
  const bill = await loadBill(context, billId);
  context.require('Bills', 'Edit', bill.projectId);
  if (file.size > MAX_DOCUMENT_BYTES) throw new BtError('Attachments are limited to 20 MB.', 413);
  const bytes = Buffer.from(await file.arrayBuffer());
  const contentType = documentContentType(file.name, bytes);
  const storagePath = `bill-tracking/${context.organizationId}/${billId}/${Date.now()}-${safeFileName(file.name)}`;
  await getFirebaseAdminBucket().file(storagePath).save(bytes, { contentType, resumable: false });
  const ref = db().collection(BT_COLLECTIONS.documents).doc();
  const document: Omit<BillDocument, 'id'> & { organizationId: string; projectId: string } = clean({
    organizationId: context.organizationId,
    billId,
    projectId: bill.projectId,
    category,
    fileName: file.name,
    contentType,
    size: file.size,
    storagePath,
    uploadedBy: context.userId,
    uploadedByName: context.userName,
    uploadedAt: nowIso(),
  });
  await ref.set(document);
  await logActivity(context, { entityType: 'document', entityId: ref.id, billId, projectId: bill.projectId, action: 'document_uploaded', recordRef: billRecordRef(bill), summary: `${category} uploaded: ${file.name}` });
  return { id: ref.id };
}

export async function readDocument(context: BtContext, documentId: string): Promise<{ document: BillDocument; data: Buffer }> {
  const snapshot = await db().collection(BT_COLLECTIONS.documents).doc(documentId).get();
  const document = snapshot.exists ? ({ ...(snapshot.data() as BillDocument & { organizationId: string }), id: snapshot.id }) : undefined;
  if (!document || (document as BillDocument & { organizationId: string }).organizationId !== context.organizationId || document.isDeleted) throw new BtError('Document not found.', 404);
  // Named on the bill's workflow is access to the bill, as on the bill page — and so to its attachments.
  const config = await loadConfig(context.organizationId);
  const involved = (bill: Pick<Bill, 'collectionOwnerId'>) => isInvolved(bill, config.settings, context.userId);
  const bill = await loadBill(context, document.billId, { includeDeleted: true, allow: involved });
  if (!involved(bill)) context.require('Bills', 'View', bill.projectId);
  const [data] = await getFirebaseAdminBucket().file(document.storagePath).download();
  return { document, data };
}

export async function removeDocument(context: BtContext, documentId: string): Promise<void> {
  const ref = db().collection(BT_COLLECTIONS.documents).doc(documentId);
  const snapshot = await ref.get();
  const document = snapshot.data() as (BillDocument & { organizationId: string }) | undefined;
  if (!document || document.organizationId !== context.organizationId) throw new BtError('Document not found.', 404);
  const bill = await loadBill(context, document.billId, { includeDeleted: true });
  context.require('Bills', 'Edit', bill.projectId);
  // The file is kept: financial attachments are evidence, and the audit trail refers to them.
  await ref.update({ isDeleted: true, deletedBy: context.userId, deletedAt: nowIso() });
  await logActivity(context, { entityType: 'document', entityId: documentId, billId: document.billId, projectId: bill.projectId, action: 'document_removed', recordRef: billRecordRef(bill), summary: `${document.category} removed from the bill: ${document.fileName}` });
}

/* ── retention releases ──────────────────────────────────────────────────── */

/** A release above what is still held: on the bill it names, else on the project (Settings → Checks). */
async function releaseFindings(context: BtContext, config: BillTrackingConfig, input: z.infer<typeof retentionReleaseSchema>, against: Bill | undefined): Promise<BtFinding[]> {
  const firestore = db();
  const ours = (doc: FirebaseFirestore.QueryDocumentSnapshot) => doc.data().organizationId === context.organizationId;
  const [releases, bills] = await Promise.all([
    firestore.collection(BT_COLLECTIONS.retention).where('projectId', '==', input.projectId).get(),
    firestore.collection(BT_COLLECTIONS.bills).where('organizationId', '==', context.organizationId).where('projectId', '==', input.projectId).where('isDeleted', '==', false).get(),
  ]);
  const active = releases.docs.filter(ours).map((doc) => doc.data() as RetentionRelease).filter((release) => release.status === 'active');
  const holding = billedOnly(markUnraised(bills.docs.map((doc) => ({ ...(doc.data() as Bill), id: doc.id })), config.settings));
  const rupees = (value: number) => `₹${value.toLocaleString('en-IN')}`;
  const onProject = subtractMoney(sumBy(holding, (bill) => bill.retentionDeducted), sumBy(active, (release) => release.amount));
  if (against) {
    const onBill = subtractMoney(against.retentionDeducted ?? 0, sumBy(active.filter((release) => release.againstBillId === against.id), (release) => release.amount));
    if (toPaise(input.amount) > toPaise(onBill)) return [{ check: 'releaseOverBalance', message: `${rupees(input.amount)} is more than the ${rupees(Math.max(0, onBill))} still held on ${against.gstInvoiceNumber || against.billSerialNumber || 'this bill'}.` }];
  }
  return toPaise(input.amount) > toPaise(onProject) ? [{ check: 'releaseOverBalance', message: `${rupees(input.amount)} is more than the ${rupees(Math.max(0, onProject))} still held on this project.` }] : [];
}

export async function addRetentionRelease(context: BtContext, input: z.infer<typeof retentionReleaseSchema>): Promise<{ id: string }> {
  context.require('Retention', 'Manage', input.projectId);
  const config = await loadConfig(context.organizationId);
  assertMonthOpen(context, config, [input.releaseDate], 'Recording a retention release dated in it');
  const project = await loadProject(input.projectId, config.projectProfiles);
  const against = input.againstBillId ? await loadBill(context, input.againstBillId) : undefined;
  if (against && against.projectId !== input.projectId) throw new BtError('The bill belongs to a different project.');
  // The release shows on the retention bill it names: that has to be a live retention bill of this project.
  if (input.retentionBillId) {
    const retentionBill = await loadBill(context, input.retentionBillId);
    if (retentionBill.projectId !== input.projectId) throw new BtError('The retention bill belongs to a different project.');
    if (!retentionBill.isRetentionBill && retentionBill.transactionType !== 'retention_bill') throw new BtError(`${retentionBill.gstInvoiceNumber || retentionBill.billSerialNumber || 'That bill'} is not a retention bill.`);
  }
  // The slab released: a named head sets the kind; a rate alone keeps the chosen kind (the slab of
  // that rate under a head of that kind). Neither = a project-level release, as before.
  const head = input.deductionTypeId ? retentionHead(config, input.deductionTypeId) : undefined;
  if (head && input.rate === undefined) throw new BtError(`Choose the rate of ${head.name} being released, or its fixed amounts.`);
  enforceChecks(config, await releaseFindings(context, config, input, against), input.acknowledged);
  const ref = db().collection(BT_COLLECTIONS.retention).doc();
  const release: Omit<RetentionRelease, 'id'> & { organizationId: string } = clean({
    organizationId: context.organizationId,
    projectId: project.id,
    projectNameSnapshot: project.name,
    againstBillId: against?.id,
    againstBillSerial: against ? against.gstInvoiceNumber || against.billSerialNumber : undefined,
    retentionBillId: input.retentionBillId,
    kind: head?.kind ?? input.kind,
    deductionTypeId: head?.id,
    // null (the head's fixed amounts) is kept; undefined is stripped by `clean`.
    rate: input.rate === undefined ? undefined : roundSlabRate(input.rate),
    releaseDate: input.releaseDate,
    amount: input.amount,
    remarks: input.remarks,
    status: 'active',
    createdBy: context.userId,
    createdByName: context.userName,
    createdAt: nowIso(),
  });
  await ref.set(release);
  await logActivity(context, { entityType: 'retention', entityId: ref.id, billId: against?.id, projectId: project.id, action: 'retention_released', recordRef: against ? billRecordRef(against) : project.name, summary: `Retention release ₹${input.amount.toLocaleString('en-IN')} recorded for ${project.name}` });
  return { id: ref.id };
}

export async function cancelRetentionRelease(context: BtContext, releaseId: string, reason: string): Promise<void> {
  const ref = db().collection(BT_COLLECTIONS.retention).doc(releaseId);
  const snapshot = await ref.get();
  const release = snapshot.data() as (RetentionRelease & { organizationId: string }) | undefined;
  if (!release || release.organizationId !== context.organizationId) throw new BtError('Release not found.', 404);
  context.require('Retention', 'Manage', release.projectId);
  if (release.collectionId) throw new BtError('This release came from a receipt on a retention bill; cancel that receipt instead.', 409);
  if (release.status === 'cancelled') return;
  assertMonthOpen(context, await loadConfig(context.organizationId), [release.releaseDate], 'Cancelling a retention release dated in it');
  await ref.update({ status: 'cancelled', cancelledBy: context.userId, cancelledAt: nowIso(), cancelReason: reason });
  await logActivity(context, { entityType: 'retention', entityId: releaseId, projectId: release.projectId, action: 'retention_release_cancelled', summary: `Retention release ₹${release.amount} cancelled`, reason });
}

/* ── targets ─────────────────────────────────────────────────────────────── */

/** Targets · Manage on a target's project; a company-wide target is All Projects work. */
function requireTargetManage(context: BtContext, projectId: string | undefined): void {
  if (projectId) context.require('Targets', 'Manage', projectId);
  else {
    context.require('Targets', 'Manage');
    if (context.scopeFor('Targets', 'Manage') !== null) throw new BtError('A company-wide target needs All Projects access; choose a project.', 403);
  }
}

export async function saveTarget(context: BtContext, input: z.infer<typeof targetInputSchema>, targetId?: string): Promise<{ id: string }> {
  requireTargetManage(context, input.projectId);
  const ref = targetId ? db().collection(BT_COLLECTIONS.targets).doc(targetId) : db().collection(BT_COLLECTIONS.targets).doc();
  const existing = targetId ? await ref.get() : null;
  if (targetId && (!existing?.exists || existing.data()?.organizationId !== context.organizationId)) throw new BtError('Target not found.', 404);
  // An edit answers to the project the target was for, too: nobody rewrites another project's target as their own.
  if (existing?.exists) requireTargetManage(context, existing.data()?.projectId as string | undefined);
  const config = await loadConfig(context.organizationId);
  const project = input.projectId ? await loadProject(input.projectId, config.projectProfiles) : undefined;
  if (input.billId) {
    const bill = await loadBill(context, input.billId);
    if (project && bill.projectId !== project.id) throw new BtError('The bill belongs to a different project.');
  }
  const weekRange = isoWeekRange(input.week);
  if (!weekRange) throw new BtError('Use an ISO week such as 2026-W41.');
  const target: Omit<CollectionTarget, 'id'> & { organizationId: string } = clean({
    organizationId: context.organizationId,
    // A week straddling 31 March belongs to the FY its Monday falls in.
    financialYear: financialYearOf(weekRange.from),
    week: input.week,
    projectId: project?.id,
    projectNameSnapshot: project?.name,
    billId: input.billId,
    amount: input.amount,
    responsibleId: input.responsibleId,
    responsibleName: await userName(input.responsibleId),
    probability: input.probability,
    expectedDate: input.expectedDate,
    remarks: input.remarks,
    createdBy: (existing?.data()?.createdBy as string | undefined) ?? context.userId,
    createdAt: (existing?.data()?.createdAt as string | undefined) ?? nowIso(),
    updatedAt: nowIso(),
  });
  await ref.set(target);
  await logActivity(context, { entityType: 'target', entityId: ref.id, projectId: project?.id, action: targetId ? 'target_updated' : 'target_set', recordRef: input.week, summary: `Collection target ₹${input.amount.toLocaleString('en-IN')} for ${input.week}${project ? ` · ${project.name}` : ''}` });
  return { id: ref.id };
}

export async function deleteTarget(context: BtContext, targetId: string): Promise<void> {
  const ref = db().collection(BT_COLLECTIONS.targets).doc(targetId);
  const snapshot = await ref.get();
  const target = snapshot.data() as (CollectionTarget & { organizationId: string }) | undefined;
  if (!target || target.organizationId !== context.organizationId) throw new BtError('Target not found.', 404);
  requireTargetManage(context, target.projectId);
  // Targets are plans, not financial records — removing one is allowed, and audited.
  await ref.delete();
  await logActivity(context, { entityType: 'target', entityId: targetId, projectId: target.projectId, action: 'target_removed', recordRef: target.week, summary: `Collection target ${target.week} (₹${target.amount}) removed`, previous: { amount: target.amount, week: target.week } });
}

export const commitmentShortfall = (commitment: NonNullable<BillFollowUp['commitment']>) => subtractMoney(commitment.amount, commitment.fulfilledAmount ?? 0);
