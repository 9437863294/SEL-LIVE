/**
 * Editing a candidate's profile (Candidates › Edit): which fields the edit may change, what actually
 * changed, how an emptied field is written, and what the activity trail records.
 *
 * Pure (type-only imports), so it runs under `node --test` (tests/hr-candidate-edit.test.mjs).
 */
import type { Candidate } from './hr-requirement';

/**
 * The profile fields the Edit dialog changes. Everything else on a candidate has a step of its own
 * (do-not-hire needs a reason, talent pool and counts follow the pipeline, the number never moves),
 * so an edit cannot reach it.
 */
export const CANDIDATE_EDITABLE_FIELDS = [
  'name',
  'mobile',
  'email',
  'dateOfBirth',
  'address',
  'currentCompany',
  'currentDesignation',
  'currentLocation',
  'noticePeriodDays',
  'totalExperienceYears',
  'relevantExperienceYears',
  'currentCtc',
  'expectedCtc',
  'qualification',
  'specialization',
  'skills',
  'resumeUrl',
  'resumeFileId',
  'resumeFileName',
  'resumeFileSize',
  'resumeContentType',
  'source',
  'sourceDetail',
] as const satisfies ReadonlyArray<keyof Candidate>;

export type CandidateEditableField = (typeof CANDIDATE_EDITABLE_FIELDS)[number];
export type CandidateProfilePatch = Partial<Pick<Candidate, CandidateEditableField>>;

/** Fields every candidate document carries as text: emptied, they are stored blank, never removed. */
const ALWAYS_PRESENT: ReadonlySet<CandidateEditableField> = new Set(['name', 'mobile', 'email', 'source']);

/** Pay figures: the trail names them but never records the amounts, as it is readable app-wide. */
const PRIVATE_VALUES: ReadonlySet<CandidateEditableField> = new Set(['currentCtc', 'expectedCtc']);

/** How the activity trail names each field; the resume's file and link are one "Resume". */
const FIELD_LABELS: Record<CandidateEditableField, string> = {
  name: 'Name',
  mobile: 'Mobile',
  email: 'Email',
  dateOfBirth: 'Date of birth',
  address: 'Address',
  currentCompany: 'Current company',
  currentDesignation: 'Current designation',
  currentLocation: 'Current location',
  noticePeriodDays: 'Notice period',
  totalExperienceYears: 'Total experience',
  relevantExperienceYears: 'Relevant experience',
  currentCtc: 'Current CTC',
  expectedCtc: 'Expected CTC',
  qualification: 'Qualification',
  specialization: 'Specialization',
  skills: 'Skills',
  resumeUrl: 'Resume',
  resumeFileId: 'Resume',
  resumeFileName: 'Resume',
  resumeFileSize: 'Resume',
  resumeContentType: 'Resume',
  source: 'Source',
  sourceDetail: 'Source detail',
};

const isBlank = (value: unknown) =>
  value === undefined || value === null || value === '' || (Array.isArray(value) && value.length === 0);

const sameValue = (a: unknown, b: unknown) => (isBlank(a) && isBlank(b)) || JSON.stringify(a) === JSON.stringify(b);

/** The editable fields the patch really changes; a field the patch leaves out is never touched. */
export function candidateProfileChanges(current: Partial<Candidate>, patch: CandidateProfilePatch): CandidateEditableField[] {
  return CANDIDATE_EDITABLE_FIELDS.filter(key => key in patch && !sameValue(current[key], patch[key]));
}

/** Why the edited profile cannot be saved, or null: the same floor as adding a candidate. */
export function candidateProfileProblem(next: { name?: string; mobile?: string; email?: string }): string | null {
  if (!next.name?.trim()) return "Enter the candidate's name.";
  if (!next.mobile?.trim() && !next.email?.trim()) return 'Enter a mobile number or an email address for the candidate.';
  return null;
}

/**
 * The document update for the changed fields. An emptied optional field is removed (`removed`, the
 * caller's `deleteField()`), as on a candidate added without it; name, mobile, email and source stay
 * as text.
 */
export function candidateProfileWrite<T>(
  patch: CandidateProfilePatch,
  changes: CandidateEditableField[],
  removed: T,
): Record<string, unknown> {
  return Object.fromEntries(
    changes.map(key => [key, !isBlank(patch[key]) ? patch[key] : ALWAYS_PRESENT.has(key) ? '' : removed]),
  );
}

/** The trail entry: what changed by name, with before and after values except pay. */
export function candidateChangeSummary(
  current: Partial<Candidate>,
  patch: CandidateProfilePatch,
  changes: CandidateEditableField[],
): { summary: string; oldValue: Record<string, unknown>; newValue: Record<string, unknown> } {
  const labels = Array.from(new Set(changes.map(key => FIELD_LABELS[key])));
  const oldValue: Record<string, unknown> = {};
  const newValue: Record<string, unknown> = {};
  for (const key of changes) {
    if (PRIVATE_VALUES.has(key)) continue;
    oldValue[key] = current[key] ?? null;
    newValue[key] = patch[key] ?? null;
  }
  return { summary: `Updated ${labels.join(', ')}`, oldValue, newValue };
}
