'use client';

import { addDoc, collection, doc, serverTimestamp, updateDoc } from 'firebase/firestore';
import { db } from '@/lib/firebase';
import { logRecurringActivity } from '@/lib/recurring-payments-activity';
import { RP_COLLECTIONS, type RecurringPaymentMaster } from '@/lib/recurring-payments';
import { activationBlockers } from './master-utils';

/**
 * What may be done to a master from its row, its page or a ticked selection. One implementation, so
 * the same action checks, writes and audits the same way wherever it is pressed.
 *
 * Each writes the master, then its own trail (`auditLogs` under it), then the app-wide log.
 */

export interface MasterActor {
  id: string;
  name?: string | null;
  email?: string | null;
}

export type FieldChanges = Record<string, { from: unknown; to: unknown }>;

const masterRef = (id: string) => doc(db, RP_COLLECTIONS.masters, id);

function addMasterAudit(
  masterId: string,
  organizationId: string,
  actor: MasterActor,
  entry: { action: string; summary: string; changes?: FieldChanges; newValue?: Record<string, unknown> },
) {
  return addDoc(collection(masterRef(masterId), RP_COLLECTIONS.auditLogs), {
    organizationId,
    masterId,
    ...entry,
    userId: actor.id,
    userName: actor.name || '',
    createdAt: serverTimestamp(),
  });
}

/**
 * Switches a master on or pauses it. Activating refuses a master the form would not have let
 * through; the reason comes back as the error's message.
 */
export async function setMasterStatus(
  master: RecurringPaymentMaster,
  next: 'Active' | 'Paused',
  organizationId: string,
  actor: MasterActor,
): Promise<void> {
  if (master.deleted) throw new Error('This master is archived.');
  if (master.status === next) return;
  if (next === 'Active') {
    const missing = activationBlockers(master);
    if (missing.length) throw new Error(`Missing ${missing.join(', ')}. Open Edit to fill it in.`);
  }
  await updateDoc(masterRef(master.id), { status: next, updatedAt: serverTimestamp(), updatedBy: actor.id });
  await addMasterAudit(master.id, organizationId, actor, {
    action: `Master ${next.toLowerCase()}`,
    summary: `Status changed from ${master.status} to ${next}`,
    changes: { status: { from: master.status, to: next } },
  });
  const verb = next === 'Paused' ? 'Pause' : master.status === 'Paused' ? 'Resume' : 'Activate';
  logRecurringActivity(actor, `${verb} Master`, { from: master.status, to: next }, { recordId: master.id, recordRef: master.title });
}

/** Archives a master: it leaves the register and automation; its payments and history stay. */
export async function archiveMaster(master: RecurringPaymentMaster, from: 'master register' | 'master details', organizationId: string, actor: MasterActor): Promise<void> {
  await updateDoc(masterRef(master.id), {
    deleted: true,
    status: 'Inactive',
    deletionReason: `Archived from ${from}`,
    deletedAt: serverTimestamp(),
    deletedBy: actor.id,
  });
  await addMasterAudit(master.id, organizationId, actor, {
    action: 'Master archived',
    summary: `Archived from ${from}; generated payments retained`,
  });
  logRecurringActivity(actor, 'Archive Master', { from }, { recordId: master.id, recordRef: master.title });
}

/** Makes a draft copy and returns its id. None of the original's archive markers come with it. */
export async function duplicateMaster(master: RecurringPaymentMaster, organizationId: string, actor: MasterActor): Promise<string> {
  const copy: Record<string, unknown> = { ...master };
  for (const key of ['id', 'createdAt', 'updatedAt', 'deleted', 'deletedAt', 'deletedBy', 'deletionReason']) delete copy[key];
  const title = `${master.title} (Copy)`;
  const created = await addDoc(collection(db, RP_COLLECTIONS.masters), {
    ...copy,
    title,
    status: 'Draft',
    deleted: false,
    createdAt: serverTimestamp(),
    createdBy: actor.id,
    updatedAt: serverTimestamp(),
    updatedBy: actor.id,
  });
  // The copy exists either way; a missing first line of its history is not a failed copy.
  await addMasterAudit(created.id, organizationId, actor, {
    action: 'Master created',
    summary: `Draft copied from ${master.title}`,
    newValue: { status: 'Draft', amount: Number(master.amount || 0), baseAmount: Number(master.amount || 0), frequency: master.frequency || '' },
  }).catch(() => undefined);
  logRecurringActivity(actor, 'Duplicate Master', { copiedFrom: master.id, copyId: created.id }, { recordId: created.id, recordRef: title });
  return created.id;
}

/** Hands a master to a new owner. Payments already raised keep the owner they were raised with. */
export async function changeMasterOwner(
  master: RecurringPaymentMaster,
  to: { id: string; name: string },
  previousName: string,
  organizationId: string,
  actor: MasterActor,
): Promise<void> {
  if (master.assignedTo === to.id) return;
  await updateDoc(masterRef(master.id), { assignedTo: to.id, assignedToName: to.name, updatedAt: serverTimestamp(), updatedBy: actor.id });
  await addMasterAudit(master.id, organizationId, actor, {
    action: 'Owner changed',
    summary: `Payment owner changed from ${previousName || 'nobody'} to ${to.name}`,
    changes: { assignedTo: { from: previousName || null, to: to.name } },
  });
  logRecurringActivity(actor, 'Change Master Owner', { from: previousName || null, to: to.name }, { recordId: master.id, recordRef: master.title });
}

export interface MasterBulkResult {
  done: number;
  failed: Array<{ title: string; reason: string }>;
}

/** Runs one action over several masters; one that cannot be done is reported and the rest carry on. */
export async function forEachMaster(masters: RecurringPaymentMaster[], action: (master: RecurringPaymentMaster) => Promise<void>): Promise<MasterBulkResult> {
  const result: MasterBulkResult = { done: 0, failed: [] };
  for (const master of masters) {
    try {
      await action(master);
      result.done += 1;
    } catch (error) {
      result.failed.push({ title: master.title, reason: error instanceof Error ? error.message : 'Please try again.' });
    }
  }
  return result;
}
