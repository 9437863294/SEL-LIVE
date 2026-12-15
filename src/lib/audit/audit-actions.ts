/**
 * The action type of an event: CREATE, UPDATE, APPROVE and the rest.
 *
 * Version-2 events store their type. Every event written before that holds only free text
 * ("Add Vehicle", "Verify SAS Budget Allocation", "FD_IMPORT_UPDATED"), so the type is read from
 * the words. The patterns were written against the 186 action names the modules log, and the tests
 * pin them (`tests/application-update-status.test.mjs`).
 *
 * Order matters. "Submit PO for Issue Approval" is a submission before it is an approval;
 * "Delete Requisition Attachment" is attachment work before it is a deletion; "Record Inspection
 * Result" is a verification before it is a new record.
 */

import { isActionType, type ActionType, type TypeCounts } from './audit-types.ts';

const words = (action: string): string =>
  action
    .replace(/[_]+/g, ' ')
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();

const SYSTEM_TEXT = /\b(scheduled|auto[- ]?sweep|controls run|automation run|cron)\b/;
const PERMISSION = /\b(grant|granted|revoke|revoked|permissions?|roles?|access|reactivate user|deactivate user|switch user)\b/;
const RESTORE = /\b(restore|restored|undelete|undeleted|recover|recovered)\b/;
const IMPORT = /\b(import|imported|imports|seed|seeded|sync from|synced from|bulk upload)\b/;
const EXPORT = /\b(export|exported|download|downloaded|print|printed)\b/;
const ATTACHMENT_NOUN = /\b(attachments?|photos?|images?|files?|documents?|letterhead image|scan|scans)\b/;
const ATTACHMENT_VERB = /\b(upload|uploaded|replace|replaced|remove|removed|delete|deleted|set|add|added|attach|attached|update|updated)\b/;
const UPLOAD = /\b(upload|uploaded)\b/;
const REJECT = /\b(reject|rejected|bounced|decline|declined)\b/;
const RETURN = /\b(return|returned|sent back|send back|revise|revised|clarification)\b/;
const SUBMIT = /\b(submit|submitted|resubmit|resubmitted|send for|sent for|forward|forwarded|hand over|handed over|raise|raised)\b/;
const APPROVE = /\b(approve|approved|approval|sanction|sanctioned|authori[sz]e|authori[sz]ed)\b/;
const VERIFY = /\b(verify|verified|verification|certify|certified|inspection result|checked)\b/;
const DELETE = /\b(delete|deleted|remove|removed|discard|discarded|purge|purged|trash|trashed)\b/;
const CREATE = /\b(create|created|add|added|new|record|recorded|insert|inserted|issue|issued|generate|generated|request|requested|log|logged|book|booked)\b/;
const UPDATE =
  /\b(update|updated|edit|edited|change|changed|rename|renamed|modify|modified|set|save|saved|mark|marked|reopen|reopened|reorder|cancel|cancelled|canceled|clear|cleared|take|taken|link|linked|unlink|separate|manage|activate|activated|deactivate|enable|enabled|disable|disabled|close|closed|complete|completed|hold|release|released|pay|paid|receive|received|move|moved|assign|assigned|unassign|unassigned|rejoin|correct|corrected|adjust|adjusted|run|ran|skipped)\b/;

/** Sources whose events nobody clicked for. */
const AUTOMATED_SOURCES = new Set(['cron', 'webhook']);

export interface ClassifyOptions {
  /** The stored type, which wins when it is a valid one. */
  stored?: unknown;
  source?: string | null;
  userId?: string | null;
}

/** The action type of one event. */
export function classifyAction(action: string | null | undefined, options: ClassifyOptions = {}): ActionType {
  if (isActionType(options.stored)) return options.stored;
  if ((options.source && AUTOMATED_SOURCES.has(options.source)) || options.userId === 'system') return 'SYSTEM';

  const a = words(action ?? '');
  if (!a) return 'OTHER';
  if (SYSTEM_TEXT.test(a)) return 'SYSTEM';
  if (PERMISSION.test(a)) return 'PERMISSION';
  if (RESTORE.test(a)) return 'RESTORE';
  if (IMPORT.test(a)) return 'IMPORT';
  if (EXPORT.test(a)) return 'EXPORT';
  if ((ATTACHMENT_NOUN.test(a) && ATTACHMENT_VERB.test(a) && !/\bstatus\b/.test(a)) || UPLOAD.test(a)) return 'ATTACHMENT';
  if (REJECT.test(a)) return 'REJECT';
  if (RETURN.test(a)) return 'RETURN';
  if (SUBMIT.test(a)) return 'SUBMIT';
  if (APPROVE.test(a)) return 'APPROVE';
  if (VERIFY.test(a)) return 'VERIFY';
  // Among the plain verbs the first one wins: "Mark PO as Issued" is a status change, not a new PO.
  return earliest(a, [
    ['DELETE', DELETE],
    ['CREATE', CREATE],
    ['UPDATE', UPDATE],
  ]) ?? 'OTHER';
}

const earliest = (text: string, candidates: Array<[ActionType, RegExp]>): ActionType | null => {
  let best: { type: ActionType; index: number } | null = null;
  for (const [type, pattern] of candidates) {
    const match = pattern.exec(text);
    if (match && (!best || match.index < best.index)) best = { type, index: match.index };
  }
  return best?.type ?? null;
};

export type ActionTone = 'emerald' | 'sky' | 'red' | 'teal' | 'green' | 'rose' | 'indigo' | 'violet' | 'amber' | 'cyan' | 'slate' | 'orange' | 'fuchsia' | 'zinc';

export interface ActionTypeMeta {
  /** Singular label for a pill: "Created". */
  label: string;
  /** Plural label for a figure: "Records created". */
  figure: string;
  tone: ActionTone;
}

export const ACTION_TYPE_META: Record<ActionType, ActionTypeMeta> = {
  CREATE: { label: 'Created', figure: 'Records created', tone: 'emerald' },
  UPDATE: { label: 'Updated', figure: 'Records updated', tone: 'sky' },
  DELETE: { label: 'Deleted', figure: 'Records deleted', tone: 'red' },
  RESTORE: { label: 'Restored', figure: 'Records restored', tone: 'teal' },
  APPROVE: { label: 'Approved', figure: 'Approvals', tone: 'green' },
  REJECT: { label: 'Rejected', figure: 'Rejections', tone: 'rose' },
  VERIFY: { label: 'Verified', figure: 'Verifications', tone: 'indigo' },
  SUBMIT: { label: 'Submitted', figure: 'Submissions', tone: 'violet' },
  RETURN: { label: 'Returned', figure: 'Returned for correction', tone: 'amber' },
  IMPORT: { label: 'Imported', figure: 'Imports', tone: 'cyan' },
  EXPORT: { label: 'Exported', figure: 'Exports', tone: 'slate' },
  ATTACHMENT: { label: 'Attachment', figure: 'Attachment changes', tone: 'orange' },
  PERMISSION: { label: 'Permission', figure: 'Permission changes', tone: 'fuchsia' },
  SYSTEM: { label: 'System', figure: 'Automated updates', tone: 'zinc' },
  OTHER: { label: 'Other', figure: 'Other activity', tone: 'slate' },
};

/** Light-theme pill classes per tone. The dark-mode compat layer remaps these utilities. */
export const ACTION_TONE_CLASSES: Record<ActionTone, string> = {
  emerald: 'border-emerald-200 bg-emerald-50 text-emerald-700',
  sky: 'border-sky-200 bg-sky-50 text-sky-700',
  red: 'border-red-200 bg-red-50 text-red-700',
  teal: 'border-teal-200 bg-teal-50 text-teal-700',
  green: 'border-green-200 bg-green-50 text-green-700',
  rose: 'border-rose-200 bg-rose-50 text-rose-700',
  indigo: 'border-indigo-200 bg-indigo-50 text-indigo-700',
  violet: 'border-violet-200 bg-violet-50 text-violet-700',
  amber: 'border-amber-200 bg-amber-50 text-amber-800',
  cyan: 'border-cyan-200 bg-cyan-50 text-cyan-700',
  slate: 'border-slate-200 bg-slate-50 text-slate-700',
  orange: 'border-orange-200 bg-orange-50 text-orange-700',
  fuchsia: 'border-fuchsia-200 bg-fuchsia-50 text-fuchsia-700',
  zinc: 'border-zinc-200 bg-zinc-100 text-zinc-700',
};

/** The approvals figure counts approvals and verifications: both are sign-offs on a record. */
export const APPROVAL_TYPES: readonly ActionType[] = ['APPROVE', 'VERIFY'];

export const countOf = (byType: TypeCounts, ...types: ActionType[]): number =>
  types.reduce((sum, type) => sum + (byType[type] ?? 0), 0);

/** Types counted as a record added: new records and imported ones. */
export const ADDED_TYPES: readonly ActionType[] = ['CREATE', 'IMPORT'];

/**
 * Types counted as a record updated. Workflow moves (approvals, submissions, returns…) are here
 * because each of them changed the record too, so Added + Updated + Deleted never quietly drops an
 * event a person would call an edit. Restores, exports and unclassified events stand apart.
 */
export const UPDATED_TYPES: readonly ActionType[] = ['UPDATE', 'ATTACHMENT', 'SUBMIT', 'RETURN', 'APPROVE', 'REJECT', 'VERIFY', 'PERMISSION', 'SYSTEM'];

/** The three figures every card leads with, the same way everywhere. */
export function headlineCounts(byType: TypeCounts): { added: number; updated: number; deleted: number } {
  return {
    added: countOf(byType, ...ADDED_TYPES),
    updated: countOf(byType, ...UPDATED_TYPES),
    deleted: countOf(byType, 'DELETE'),
  };
}
