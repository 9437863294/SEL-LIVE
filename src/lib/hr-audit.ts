/**
 * HR & Recruitment in the central audit trail (`userLogs`, read by Application Update Status and
 * Settings › Audit Logs).
 *
 * HR keeps its own activity trail (`hrActivities`, the requirement's Activity tab and the documents
 * page read it). Every entry written there is also written to the audit trail, through the two
 * writers that exist — `logHrActivity` in the browser, `recordHrActivity` on the server — so no
 * screen or route has to remember to log twice. This file turns one HR activity into the audit
 * event's fields; it is pure (no Firebase) so both sides and the tests share it.
 */

import { ACTIVITY_MODULES } from './activity-modules';
import { diffRecords } from './audit/audit-diff';
import type { ActionType } from './audit/audit-types';
import { HR_COLLECTIONS, type HrEntityType } from './hr-requirement';

export const HR_AUDIT_MODULE = ACTIVITY_MODULES.HR_RECRUITMENT;

/** Where each kind of HR record lives, so an audit event points at its document. */
export const HR_ENTITY_COLLECTIONS: Record<HrEntityType, string> = {
  requirement: HR_COLLECTIONS.requirements,
  manpowerPlan: HR_COLLECTIONS.manpowerPlans,
  candidate: HR_COLLECTIONS.candidates,
  application: HR_COLLECTIONS.applications,
  interview: HR_COLLECTIONS.interviews,
  feedback: HR_COLLECTIONS.interviewFeedback,
  selection: HR_COLLECTIONS.selectionProposals,
  compensation: HR_COLLECTIONS.compensationApprovals,
  offer: HR_COLLECTIONS.offers,
  preJoining: HR_COLLECTIONS.preJoining,
  joining: HR_COLLECTIONS.joiningRecords,
  agency: HR_COLLECTIONS.agencies,
  referral: HR_COLLECTIONS.referrals,
  jobDescription: HR_COLLECTIONS.jobDescriptions,
  settings: HR_COLLECTIONS.settings,
};

/**
 * HR's action names the audit module's wording rules read wrongly — "Offer sent" is not "Other",
 * "Interview scheduled" is not an automated system event. Anything not listed is classified from
 * its words as every other module's actions are.
 */
const HR_ACTION_TYPES: Record<string, ActionType> = {
  'Interview scheduled': 'CREATE',
  'Interview rescheduled': 'UPDATE',
  'Requirement held': 'UPDATE',
  'Requirement resumed': 'UPDATE',
  'Candidate selected': 'UPDATE',
  'CTC entered': 'UPDATE',
  'Offer sent': 'UPDATE',
  'Offer accepted': 'UPDATE',
  'Offer withdrawn': 'UPDATE',
  'Offer expired': 'UPDATE',
  'Candidate joined': 'UPDATE',
  'Joining postponed': 'UPDATE',
  'Offer emailed': 'OTHER',
  'Offer email failed': 'OTHER',
  'Appointment letter emailed': 'OTHER',
  'Appointment letter email failed': 'OTHER',
  'Document link emailed': 'OTHER',
  'Document link email failed': 'OTHER',
  'Offer accepted via portal': 'UPDATE',
  'Document requested': 'CREATE',
  'Document request changed': 'UPDATE',
  'Document request removed': 'DELETE',
  'Document checklist added': 'CREATE',
  'Document link created': 'CREATE',
  'Document link replaced': 'UPDATE',
  'Document link closed': 'UPDATE',
  'Document link reopened': 'UPDATE',
  'Document link changed': 'UPDATE',
  // AI & automation (HR Settings › AI & automation).
  'JD revised': 'UPDATE',
  'JD archived': 'UPDATE',
  // A draft changed in the Draft with AI dialog saves nothing, like "JD drafted with AI".
  'JD draft changed with AI': 'OTHER',
  'Vacancy published': 'UPDATE',
  'Application received': 'CREATE',
  'Resume analysed': 'UPDATE',
  'Screening link created': 'CREATE',
  'Screening link sent': 'OTHER',
  'Screening link failed': 'OTHER',
};

export const hrAuditActionType = (action: string): ActionType | undefined => HR_ACTION_TYPES[action.trim()];

/** "HR-REQ-2026-00007", "HR-OFR-…", "HR-INT-…", "HR-JN-…" — the reference a summary names first. */
const HR_REFERENCE = /\bHR-[A-Z]{2,4}-\d{4}-\d{3,}\b/;
const REFERENCE_KEYS = ['requirementNumber', 'offerNumber', 'interviewNumber', 'joiningNumber', 'referenceNo', 'candidateName', 'name'] as const;

const recordOf = (value: unknown): Record<string, unknown> | null =>
  value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : null;

/** The record's human reference: one the caller gave, a number in its values, else the first HR number in the summary. */
export function hrRecordRef(input: { recordRef?: string | null; summary: string; oldValue?: unknown; newValue?: unknown }): string | null {
  if (input.recordRef?.trim()) return input.recordRef.trim();
  for (const values of [recordOf(input.newValue), recordOf(input.oldValue)]) {
    if (!values) continue;
    for (const key of REFERENCE_KEYS) {
      const value = values[key];
      if (typeof value === 'string' && value.trim()) return value.trim();
    }
  }
  return HR_REFERENCE.exec(input.summary)?.[0] ?? null;
}

export interface HrActivityForAudit {
  entityType: HrEntityType;
  entityId: string;
  requirementId?: string | null;
  action: string;
  summary: string;
  oldValue?: Record<string, unknown> | null;
  newValue?: Record<string, unknown> | null;
  remarks?: string;
  /** The record's reference when the caller knows it; worked out otherwise. */
  recordRef?: string | null;
  projectId?: string | null;
}

/** The audit event fields for one HR activity — everything but who did it and from where. */
export function hrActivityAuditFields(input: HrActivityForAudit) {
  const oldValue = recordOf(input.oldValue);
  const newValue = recordOf(input.newValue);
  // Field-level changes when the activity carries a before and after; plain values otherwise.
  const changes = oldValue && newValue ? diffRecords(oldValue, newValue, { mode: 'full' }) : null;
  const failed = /\bfailed\b/i.test(input.action);
  const collectionName = HR_ENTITY_COLLECTIONS[input.entityType] ?? null;
  const projectId = input.projectId ?? (typeof newValue?.projectId === 'string' ? newValue.projectId : null) ?? (typeof oldValue?.projectId === 'string' ? oldValue.projectId : null);

  return {
    module: HR_AUDIT_MODULE,
    action: input.action,
    actionType: hrAuditActionType(input.action),
    details: {
      summary: input.summary,
      entityType: input.entityType,
      entityId: input.entityId,
      ...(input.requirementId ? { requirementId: input.requirementId } : {}),
      ...(input.remarks ? { remarks: input.remarks } : {}),
      ...(changes && Object.keys(changes).length ? { changes } : {}),
      ...(!changes && oldValue ? { from: oldValue } : {}),
      ...(!changes && newValue ? { to: newValue } : {}),
    },
    recordId: input.entityId,
    recordRef: hrRecordRef(input) ?? undefined,
    collectionName,
    documentPath: collectionName && input.entityId ? `${collectionName}/${input.entityId}` : null,
    projectId: projectId || null,
    status: failed ? ('failed' as const) : ('success' as const),
    errorMessage: failed ? input.summary : null,
  };
}

/** Candidates act through their portals without an SEL login; the audit trail names them apart from users. */
export const hrCandidateAuditUserId = (candidateId: string) => (candidateId.startsWith('candidate:') ? candidateId : `candidate:${candidateId}`);
