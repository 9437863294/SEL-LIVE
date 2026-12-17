/**
 * Deleting HR records: soft, permission-based, and refused while it would leave something hanging.
 *
 * A deleted record is marked (`isDeleted`, who, when, why), never removed: every list in the module
 * hides it, HR Settings › Deleted records shows it, and a holder of that screen's Delete permission
 * can restore it. The trail of who deleted what stays answerable.
 *
 * Dependency-free (the service does the reads and writes), so `tests/hr-delete.test.mjs` checks the
 * rules directly.
 */

export type HrDeletableKind =
  | 'requirement'
  | 'manpowerPlan'
  | 'candidate'
  | 'application'
  | 'talentPool'
  | 'interview'
  | 'selection'
  | 'offer'
  | 'joining'
  | 'referral'
  | 'agency'
  | 'cost';

export interface HrDeletableSpec {
  /** Firestore collection (HR_COLLECTIONS). */
  collection: string;
  label: string;
  /** The HR permission page and the actions on it that allow deleting. */
  page: string;
  actions: string[];
  /** The field that names the record in lists and messages. */
  refField: string;
}

export const HR_DELETABLE: Record<HrDeletableKind, HrDeletableSpec> = {
  requirement: { collection: 'hrRequirements', label: 'Requirement', page: 'Requirements', actions: ['Delete'], refField: 'requirementNumber' },
  manpowerPlan: { collection: 'hrManpowerPlans', label: 'Manpower plan line', page: 'Manpower Planning', actions: ['Delete'], refField: 'designation' },
  candidate: { collection: 'candidates', label: 'Candidate', page: 'Candidates', actions: ['Delete'], refField: 'name' },
  application: { collection: 'candidateApplications', label: 'Pipeline entry', page: 'Pipeline', actions: ['Delete'], refField: 'candidateName' },
  talentPool: { collection: 'talentPools', label: 'Talent pool entry', page: 'Talent Pool', actions: ['Remove', 'Delete'], refField: 'candidateName' },
  interview: { collection: 'interviews', label: 'Interview', page: 'Interviews', actions: ['Delete'], refField: 'interviewNumber' },
  selection: { collection: 'selectionProposals', label: 'Selection proposal', page: 'Selection', actions: ['Delete'], refField: 'proposalNumber' },
  offer: { collection: 'offers', label: 'Offer', page: 'Offers', actions: ['Delete'], refField: 'offerNumber' },
  joining: { collection: 'joiningRecords', label: 'Joining record', page: 'Joining', actions: ['Delete'], refField: 'joiningNumber' },
  referral: { collection: 'hrReferrals', label: 'Referral', page: 'Referrals', actions: ['Delete'], refField: 'candidateName' },
  agency: { collection: 'recruitmentAgencies', label: 'Agency', page: 'Agencies', actions: ['Delete'], refField: 'name' },
  cost: { collection: 'hrRecruitmentCosts', label: 'Recruitment cost', page: 'Recruitment Cost', actions: ['Delete'], refField: 'head' },
};

export const HR_DELETABLE_KINDS = Object.keys(HR_DELETABLE) as HrDeletableKind[];

/** True for a record that has been deleted (and not restored). */
export const isHrDeleted = (record: { isDeleted?: boolean | null } | null | undefined) => record?.isDeleted === true;

/** Records that still count — what lists, counters and checks read. */
export const liveHrRecords = <T extends { isDeleted?: boolean | null }>(records: readonly T[]): T[] =>
  records.filter(record => !isHrDeleted(record));

/** A record's name in a message: its number or name, else its kind. */
export function hrRecordRef(kind: HrDeletableKind, record: Record<string, unknown> | null | undefined): string {
  const value = record?.[HR_DELETABLE[kind].refField];
  return typeof value === 'string' && value.trim() ? value.trim() : HR_DELETABLE[kind].label;
}

type Row = { status?: string; stage?: string; isDeleted?: boolean | null; compensationApprovalStatus?: string };

/** What depends on a record, read by the service before it deletes. Only what applies is passed. */
export interface HrDeleteRelated {
  applications?: Row[];
  interviews?: Row[];
  selections?: Row[];
  offers?: Row[];
  joinings?: Row[];
}

const plural = (count: number, one: string, many: string) => `${count} ${count === 1 ? one : many}`;

/** The pipeline's side exits (PIPELINE_EXITS in hr-policy.ts): an entry here is finished with. */
const FINISHED_STAGES = ['REJECTED', 'WITHDRAWN', 'NO_RESPONSE', 'ON_HOLD', 'OFFER_REJECTED', 'NO_SHOW', 'TALENT_POOL'];

/** A pipeline entry that left the board — rejected, withdrawn, parked — rather than one still moving. */
export const isFinishedApplication = (row: { stage?: string }) => FINISHED_STAGES.includes(row.stage || '');

/**
 * What goes with a deleted requirement or candidate: its finished pipeline entries (and, for a
 * candidate, their talent-pool entries), which nobody can open on their own once the parent is gone.
 * Marked `deletedWith`, so restoring the parent brings them back too.
 */
export const deletedWithMarker = (kind: HrDeletableKind, id: string) => `${kind}:${id}`;
const LIVE_INTERVIEW = ['SCHEDULED', 'RESCHEDULED'];
const CANDIDATE_HOLDS_OFFER = ['SENT', 'VIEWED', 'ACCEPTED'];
const SETTLED_SELECTION = ['REJECTED', 'WITHDRAWN'];

/**
 * Why a record cannot be deleted yet, or null. Each answer says what to do first, so deleting never
 * strands a candidate's offer, a scheduled interview (and its Office Hub meeting) or a joined
 * employee's record.
 */
export function hrDeleteBlocker(kind: HrDeletableKind, record: Row, related: HrDeleteRelated = {}): string | null {
  const applications = liveHrRecords(related.applications ?? []);
  const interviews = liveHrRecords(related.interviews ?? []);
  const selections = liveHrRecords(related.selections ?? []);
  const offers = liveHrRecords(related.offers ?? []);
  const joinings = liveHrRecords(related.joinings ?? []);

  switch (kind) {
    case 'requirement': {
      // Finished entries (rejected, withdrawn…) go with it; only candidates still moving hold it.
      const active = applications.filter(row => !isFinishedApplication(row));
      return active.length
        ? `${plural(active.length, 'candidate is', 'candidates are')} still moving through its pipeline. Move them out or delete them first, or cancel the requirement instead.`
        : null;
    }
    case 'candidate': {
      const active = applications.filter(row => !isFinishedApplication(row));
      return active.length
        ? `This candidate is still moving through ${plural(active.length, 'requirement’s pipeline', 'requirements’ pipelines')}. Move them out or delete those entries first.`
        : null;
    }
    case 'application':
      if (joinings.length) return 'A joining record depends on it. It cannot be deleted.';
      if (offers.length) return 'It has an offer. Withdraw or delete the offer first.';
      if (interviews.some(row => LIVE_INTERVIEW.includes(row.status || ''))) return 'It has a scheduled interview. Cancel the interview first.';
      if (selections.some(row => !SETTLED_SELECTION.includes(row.status || ''))) return 'It has an open selection proposal. Withdraw it first.';
      return null;
    case 'interview':
      return LIVE_INTERVIEW.includes(record.status || '')
        ? 'It is still scheduled. Cancel it first — that also cancels its Office Hub meeting and tells the panel.'
        : null;
    case 'selection':
      if (offers.length) return 'An offer was made from it. Delete the offer first.';
      if (record.compensationApprovalStatus === 'PENDING') return 'Its compensation approval is still pending.';
      return null;
    case 'offer':
      if (joinings.length) return 'A joining record was made from it. It cannot be deleted.';
      if (CANDIDATE_HOLDS_OFFER.includes(record.status || '')) {
        return record.status === 'ACCEPTED'
          ? 'The candidate has accepted it. It cannot be deleted.'
          : 'The candidate has it. Withdraw it first.';
      }
      return null;
    case 'joining':
      return record.status === 'JOINED' ? 'The candidate has joined; their employee record depends on it.' : null;
    default:
      return null;
  }
}

/** The parents a restored record needs back first, or null when it can be restored. */
export function hrRestoreBlocker(
  kind: HrDeletableKind,
  parents: { requirement?: Row | null; candidate?: Row | null; application?: Row | null } = {},
): string | null {
  if (kind === 'application') {
    if (isHrDeleted(parents.requirement)) return 'Its requirement is deleted. Restore the requirement first.';
    if (isHrDeleted(parents.candidate)) return 'Its candidate is deleted. Restore the candidate first.';
  }
  if (['interview', 'selection', 'offer', 'joining'].includes(kind) && isHrDeleted(parents.application)) {
    return 'Its pipeline entry is deleted. Restore that first.';
  }
  return null;
}
