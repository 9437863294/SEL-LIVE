import {
  arrayUnion,
  collection,
  doc,
  getDoc,
  getDocs,
  query,
  setDoc,
  Timestamp,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import { getDownloadURL, ref, uploadBytes } from 'firebase/storage';
import { subDays } from 'date-fns';
import { db } from './firebase';
import { storage } from './firebase-storage';
import { calculateDeadline, getAssigneeForStep } from './workflow-utils';
import { logUserActivity } from './activity-logger';
import { ACTIVITY_MODULES } from './activity-modules';
import type {
  ActionLog, InsuranceLicence, InsuranceLicenceType, InsurancePolicy, InsuranceTask, InsuredAsset, ProjectInsurancePolicy, WorkflowStep,
} from './types';
import { DUE_SOON_DAYS, normalisePolicyNo, taskCheckId, type TaskReason } from './insurance';
import { licenceTypeRules, STANDARD_LICENCE_TYPES, type LicenceTypeRules } from './insurance-licences';
import { staleTaskReason, taskCandidates, type TaskRecords } from './insurance-tasks';

/**
 * Firestore side of the insurance module: the task sync, closing tasks when a premium is paid, and
 * the integrity checks the forms need.
 *
 * The sync used to be a server action. It called the browser Firebase SDK from the server, where no
 * user is signed in, so it ran unauthenticated against rules that expect a user — and when it
 * failed, the My Tasks page never loaded its tasks at all. It runs in the browser now, as the
 * signed-in user, like every other write in the module.
 */

export const PERSONAL_POLICIES = 'insurance_policies';
export const PROJECT_POLICIES = 'project_insurance_policies';
export const INSURANCE_TASKS = 'insuranceTasks';
export const LICENCES = 'insuranceLicences';
export const LICENCE_TYPES = 'insuranceLicenceTypes';
/** One document, `reminders`: who is reminded and how far ahead (insurance-reminders.ts). */
export const INSURANCE_SETTINGS = 'insuranceSettings';
const WORKFLOW_DOC = doc(db, 'workflows', 'insurance-workflow');

export const OPEN_TASK_STATUSES: InsuranceTask['status'][] = ['Pending', 'In Progress', 'Needs Review'];

export interface SyncResult {
  created: number;
  existing: number;
  /** Open tasks closed because their policy or licence was paid, closed, moved or deleted. */
  closed: number;
  unassigned: string[];
}

/**
 * Raise a workflow task for everything that is due (`taskCandidates`), unless one was raised for that
 * date before, and close the open ones that have nothing left to do.
 */
export async function syncInsuranceTasks(actor: { id: string; name?: string | null }): Promise<SyncResult> {
  const workflowSnap = await getDoc(WORKFLOW_DOC);
  const steps = (workflowSnap.exists() ? workflowSnap.data()?.steps : null) as WorkflowStep[] | null;
  const firstStep = steps?.[0];
  if (!firstStep) throw new Error('The insurance workflow is not configured. Set it up under Insurance → Settings → Workflow.');

  const [personalSnap, projectSnap, licenceSnap, assetsSnap, tasksSnap] = await Promise.all([
    getDocs(collection(db, PERSONAL_POLICIES)),
    getDocs(collection(db, PROJECT_POLICIES)),
    // Somebody whose rights do not reach the licences still gets the policy tasks.
    getDocs(collection(db, LICENCES)).catch(() => null),
    getDocs(collection(db, 'insuredAssets')),
    getDocs(collection(db, INSURANCE_TASKS)),
  ]);
  const personal = personalSnap.docs.map((d) => ({ id: d.id, ...d.data() } as InsurancePolicy));
  const project = projectSnap.docs.map((d) => ({ id: d.id, ...d.data() } as ProjectInsurancePolicy));
  const licences = licenceSnap ? licenceSnap.docs.map((d) => ({ id: d.id, ...d.data() } as InsuranceLicence)) : null;
  const tasks = tasksSnap.docs.map((d) => ({ id: d.id, ...d.data() } as InsuranceTask));
  const existing = new Set(tasks.map((t) => t.uniqueCheckId));
  const assets = new Map(assetsSnap.docs.map((d) => [d.id, { id: d.id, ...d.data() } as InsuredAsset]));

  const now = new Date();
  const candidates = taskCandidates({
    personal, project, licences: licences ?? [],
    projectOfAsset: (id) => { const asset = assets.get(id); return asset?.type === 'Project' ? asset.projectId || '' : ''; },
  }, now);

  let created = 0;
  let already = 0;
  const unassigned: string[] = [];
  const deadline = Timestamp.fromDate(await calculateDeadline(now, firstStep.tat));

  // Asked of the server once per project and amount, not once per policy.
  const assigneesFor = new Map<string, string[]>();
  for (const c of candidates) {
    if (existing.has(c.checkId)) { already++; continue; }
    const key = `${c.projectId}|${c.amount}`;
    const assignees = assigneesFor.get(key)
      ?? await getAssigneeForStep(firstStep, { projectId: c.projectId, departmentId: '', amount: c.amount });
    assigneesFor.set(key, assignees);
    if (assignees.length === 0) { unassigned.push(c.policyNo); continue; }

    // Back-date creation to 09:30 thirty days before the due date, so the task's age reads from
    // when it became actionable rather than from whenever someone first opened My Tasks.
    const becameDue = subDays(c.dueDate, DUE_SOON_DAYS);
    becameDue.setHours(9, 30, 0, 0);
    const createdAt = becameDue > now ? now : becameDue;

    // The key is also the document's id: two people opening My Tasks at once used to raise it twice.
    const taskRef = doc(db, INSURANCE_TASKS, c.checkId);
    const task = {
      uniqueCheckId: c.checkId,
      policyId: c.policyId,
      policyNo: c.policyNo,
      insuredPerson: c.insuredPerson,
      dueDate: Timestamp.fromDate(c.dueDate),
      status: 'Pending',
      assignees,
      createdAt: Timestamp.fromDate(createdAt),
      // When the task really appeared; the escalation job times the first step from here.
      raisedAt: Timestamp.now(),
      taskType: c.taskType,
      currentStepId: firstStep.id,
      currentStage: firstStep.name,
      deadline,
      projectId: c.projectId,
      policyKind: c.policyKind,
      amount: c.amount,
      history: [],
    };
    try {
      await setDoc(taskRef, task);
      created++;
    } catch (error) {
      // Refused because somebody else has just raised it; anything else is a real failure.
      if (!(await getDoc(taskRef).then((d) => d.exists(), () => false))) throw error;
      already++;
    }
    existing.add(c.checkId);
  }

  // Only the caller's own: the rules let an assignee close a task, and each person's list is tidied
  // when they open it (the daily job does the rest).
  const byId = <T extends { id: string }>(rows: T[]) => new Map(rows.map((r) => [r.id, r]));
  const records: TaskRecords = { personal: byId(personal), project: byId(project), ...(licences ? { licence: byId(licences) } : {}) };
  let closed = 0;
  for (const t of tasks) {
    if (!OPEN_TASK_STATUSES.includes(t.status) || !t.assignees?.includes(actor.id)) continue;
    const reason = staleTaskReason(t, records);
    if (!reason) continue;
    await closeTask(t, actor, `Closed automatically. ${reason}`)
      .then(() => { closed++; }, (e) => console.warn('Could not close a finished insurance task:', e));
  }

  return { created, existing: already, closed, unassigned };
}

/** Mark one task completed, with a line in its history saying who closed it and why. */
function closeTask(task: Pick<InsuranceTask, 'id' | 'currentStage'>, actor: { id: string; name?: string | null }, note: string): Promise<void> {
  const log: ActionLog = {
    action: 'Complete',
    comment: note,
    userId: actor.id,
    userName: actor.name || '',
    timestamp: Timestamp.now(),
    stepName: task.currentStage || 'Completed',
  };
  return updateDoc(doc(db, INSURANCE_TASKS, task.id), {
    status: 'Completed',
    currentStage: 'Completed',
    currentStepId: null,
    assignees: [],
    deadline: null,
    history: arrayUnion(log),
  });
}

/**
 * Close the open task raised for a policy's due date once the premium is actually paid (or the
 * policy renewed), so nobody keeps chasing a premium that has been settled.
 */
export async function completeTasksForDue(
  policyId: string,
  dueDate: Date,
  actor: { id: string; name?: string | null },
  note: string,
  kind: TaskReason = 'premium',
): Promise<number> {
  return closeOpenTasks(where('uniqueCheckId', '==', taskCheckId(policyId, dueDate, kind)), actor, note);
}

/** Close every open task of a policy or licence that is deleted, closed or marked not required. */
export function completeAllTasks(policyId: string, actor: { id: string; name?: string | null }, note: string): Promise<number> {
  return closeOpenTasks(where('policyId', '==', policyId), actor, note);
}

async function closeOpenTasks(which: ReturnType<typeof where>, actor: { id: string; name?: string | null }, note: string): Promise<number> {
  const snap = await getDocs(query(collection(db, INSURANCE_TASKS), which));
  const open = snap.docs.map((d) => ({ id: d.id, ...d.data() } as InsuranceTask)).filter((t) => OPEN_TASK_STATUSES.includes(t.status));
  await Promise.all(open.map((t) => closeTask(t, actor, note)));
  return open.length;
}

/**
 * Record what was done in the application's audit trail. Never throws: a premium that was saved must
 * not be reported as failed because its log line was not.
 */
export async function logInsurance(
  user: { id: string; name?: string | null; email?: string | null },
  action: string,
  record: { id: string; ref: string },
  details: Record<string, unknown> = {},
): Promise<void> {
  try {
    await logUserActivity({
      userId: user.id, userName: user.name ?? undefined, userEmail: user.email ?? undefined,
      module: ACTIVITY_MODULES.INSURANCE, action, recordId: record.id, recordRef: record.ref, details,
    });
  } catch (error) {
    console.warn('Insurance activity was not logged:', error);
  }
}

/** The company's licence types, or the standard ones while it has none of its own. */
export async function loadLicenceTypes(): Promise<{ types: (LicenceTypeRules & { id: string | null; status: InsuranceLicenceType['status'] })[]; standard: boolean }> {
  const snap = await getDocs(collection(db, LICENCE_TYPES));
  if (snap.empty) return { types: STANDARD_LICENCE_TYPES.map((t) => ({ ...t, id: null, status: 'Active' as const })), standard: true };
  const types = snap.docs.map((d) => {
    const row = d.data() as InsuranceLicenceType;
    return { ...licenceTypeRules(row), id: d.id, status: row.status === 'Inactive' ? 'Inactive' as const : 'Active' as const };
  });
  return { types: types.sort((a, b) => a.name.localeCompare(b.name)), standard: false };
}

/**
 * Whether another policy in the collection already carries this number with the same insurer.
 * Rules cannot enforce uniqueness, so the form checks before it writes.
 */
export async function findDuplicatePolicy(
  collectionName: typeof PERSONAL_POLICIES | typeof PROJECT_POLICIES,
  policyNo: string,
  company: string,
  excludeId?: string,
): Promise<string | null> {
  const wanted = normalisePolicyNo(policyNo);
  if (!wanted) return null;
  const snap = await getDocs(collection(db, collectionName));
  const hit = snap.docs.find((d) => {
    if (d.id === excludeId) return false;
    const data = d.data() as { policy_no?: string; insurance_company?: string };
    return normalisePolicyNo(data.policy_no || '') === wanted && (data.insurance_company || '') === company;
  });
  return hit ? hit.id : null;
}

/**
 * Upload files under a folder and return them as attachments. Names are prefixed with the upload
 * time: two documents called "policy.pdf" used to overwrite each other in Storage while both
 * attachment rows kept pointing at whichever was written last.
 */
export async function uploadInsuranceFiles(folder: string, files: File[]): Promise<{ name: string; url: string }[]> {
  const out: { name: string; url: string }[] = [];
  for (const file of files) {
    const safe = file.name.replace(/[^\w.\-]+/g, '_');
    const storageRef = ref(storage, `${folder}/${Date.now()}-${safe}`);
    await uploadBytes(storageRef, file);
    out.push({ name: file.name, url: await getDownloadURL(storageRef) });
  }
  return out;
}

/**
 * Carry a master's new name onto the policies that use it: they hold the name, not an id. Returns how
 * many were renamed. Each book is its own batch run, so a book the person may not change is reported
 * by name instead of undoing the other.
 */
export async function renameOnPolicies(
  field: 'insurance_company' | 'policy_category' | 'assetId',
  match: string,
  changes: Record<string, string>,
): Promise<{ renamed: number; refused: string[] }> {
  const books: { book: string; name: string; by: string; set: Record<string, string> }[] = field === 'assetId'
    ? [
        { book: 'project', name: PROJECT_POLICIES, by: field, set: changes },
        // A property's licences carry its name too; a project's take theirs from the project list.
        ...(changes.assetType === 'Property' ? [{ book: 'licence', name: LICENCES, by: 'scope_id', set: { scope_name: changes.assetName } }] : []),
      ]
    : [{ book: 'personal', name: PERSONAL_POLICIES, by: field, set: changes }, { book: 'project', name: PROJECT_POLICIES, by: field, set: changes }];
  let renamed = 0;
  const refused: string[] = [];
  for (const { book, name, by, set } of books) {
    try {
      const linked = await getDocs(query(collection(db, name), where(by, '==', match)));
      for (let i = 0; i < linked.docs.length; i += 400) {
        const batch = writeBatch(db);
        const part = linked.docs.slice(i, i + 400);
        part.forEach((d) => batch.update(d.ref, set));
        await batch.commit();
        renamed += part.length;
      }
    } catch (error) {
      console.warn(`Could not rename on ${book} records:`, error);
      refused.push(book);
    }
  }
  return { renamed, refused };
}

/**
 * How many policies, personal and project, refer to a master record by the given field. Masters are
 * referenced by name, so deleting one that is in use would leave policies pointing at nothing.
 */
export async function countPolicyReferences(
  field: 'insured_person' | 'insurance_company' | 'policy_category' | 'assetId',
  value: string,
): Promise<number> {
  if (!value) return 0;
  const targets = field === 'insured_person' ? [PERSONAL_POLICIES] : field === 'assetId' ? [PROJECT_POLICIES] : [PERSONAL_POLICIES, PROJECT_POLICIES];
  const snaps = await Promise.all(targets.map((c) => getDocs(query(collection(db, c), where(field, '==', value)))));
  return snaps.reduce((n, s) => n + s.size, 0);
}
