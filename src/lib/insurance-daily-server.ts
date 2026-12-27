import 'server-only';

import { FieldValue, Timestamp } from 'firebase-admin/firestore';
import { subDays } from 'date-fns';
import { ACTIVITY_MODULES } from '@/lib/activity-modules';
import { logServerActivity, SYSTEM_LOG_ACTOR } from '@/lib/activity-logger-server';
import { day, local } from '@/lib/app-data/kit';
import { getFirebaseAdminFirestore } from '@/lib/firebase-admin';
import { dayKey, DUE_SOON_DAYS } from '@/lib/insurance';
import { dueReminders, reminderSettings } from '@/lib/insurance-reminders';
import { staleTaskReason, taskCandidates } from '@/lib/insurance-tasks';
import { dispatchNotificationOnce } from '@/lib/notifications-server';
import type { InsuranceLicence, InsurancePolicy, InsuranceTask, InsuredAsset, ProjectInsurancePolicy, WorkflowStep } from '@/lib/types';
import { calculateDeadline, getAssigneeForStep } from '@/lib/workflow-utils';

/**
 * The insurance module's daily run: remind people of what falls due, raise the workflow tasks that
 * would otherwise wait for somebody to open My Tasks, and close the ones with nothing left to do.
 *
 * Safe to run twice: a reminder's key and a task's document id are both made from the record and its
 * due date.
 */

const OPEN = ['Pending', 'In Progress', 'Needs Review'];

/**
 * A stored document with each date as the calendar day it is in India. The forms save midnight in
 * India, which on this server's clock is the evening before, so the shared rules (which read the
 * machine's own calendar) would call everything due a day early and key its task differently from
 * the browser's.
 */
function inIndia<T>(data: FirebaseFirestore.DocumentData): T {
  const read = (value: unknown): unknown => {
    if (value instanceof Timestamp) return local(value.toDate());
    if (value instanceof Date) return local(value);
    if (value && typeof value === 'object' && !Array.isArray(value) && Object.getPrototypeOf(value) === Object.prototype) {
      return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, read(v)]));
    }
    return value;
  };
  return read(data) as T;
}

export interface InsuranceDailyResult {
  date: string;
  reminders: number;
  tasksRaised: number;
  tasksClosed: number;
  /** Policy or licence numbers with nobody to give their task to. */
  unassigned: string[];
  problems: string[];
}

export async function runInsuranceDaily(at: Date = new Date()): Promise<InsuranceDailyResult> {
  const db = getFirebaseAdminFirestore();
  const date = day(at)!;
  const today = local(date)!;
  const result: InsuranceDailyResult = { date, reminders: 0, tasksRaised: 0, tasksClosed: 0, unassigned: [], problems: [] };

  const read = async <T>(name: string): Promise<T[]> =>
    (await db.collection(name).get()).docs.map((d) => ({ ...inIndia<T>(d.data()), id: d.id }));
  const [stored, personal, project, licences] = await Promise.all([
    db.collection('insuranceSettings').doc('reminders').get(),
    read<InsurancePolicy>('insurance_policies'),
    read<ProjectInsurancePolicy>('project_insurance_policies'),
    read<InsuranceLicence>('insuranceLicences'),
  ]);
  const settings = reminderSettings(stored.data());

  for (const reminder of dueReminders({ personal, project, licences }, settings, today)) {
    result.reminders += await dispatchNotificationOnce(
      { userIds: reminder.userIds },
      {
        type: 'insurance_reminder',
        module: ACTIVITY_MODULES.INSURANCE,
        title: reminder.title,
        body: reminder.body,
        severity: reminder.severity,
        itemId: reminder.recordId,
        link: reminder.link,
      },
      reminder.key,
    );
  }

  if (settings.raiseTasks) {
    // A company that has not set the workflow up still gets its reminders.
    await tasks().catch((error) => {
      console.error('[insurance-daily] tasks:', error);
      result.problems.push(error instanceof Error ? error.message : String(error));
    });
  }

  await logServerActivity({
    ...SYSTEM_LOG_ACTOR,
    module: ACTIVITY_MODULES.INSURANCE,
    action: 'Daily Insurance Check',
    source: 'cron',
    details: { ...result },
  });
  return result;

  async function tasks() {
    const col = db.collection('insuranceTasks');
    const [workflow, assets, taskSnap] = await Promise.all([
      db.collection('workflows').doc('insurance-workflow').get(),
      read<InsuredAsset>('insuredAssets'),
      col.get(),
    ]);
    const all = taskSnap.docs.map((d) => ({ ...inIndia<InsuranceTask>(d.data()), id: d.id }));

    const byId = <T extends { id: string }>(rows: T[]) => new Map(rows.map((r) => [r.id, r]));
    const records = { personal: byId(personal), project: byId(project), licence: byId(licences) };
    for (const task of all) {
      if (!OPEN.includes(task.status)) continue;
      const reason = staleTaskReason(task, records);
      if (!reason) continue;
      await col.doc(task.id).update({
        status: 'Completed', currentStage: 'Completed', currentStepId: null, assignees: [], deadline: null,
        history: FieldValue.arrayUnion({
          action: 'Complete', comment: `Closed automatically. ${reason}`, userId: 'system', userName: 'Daily check',
          timestamp: Timestamp.now(), stepName: task.currentStage || 'Completed',
        }),
      });
      result.tasksClosed++;
    }

    const first = (workflow.data()?.steps as WorkflowStep[] | undefined)?.[0];
    if (!first) throw new Error('The insurance workflow is not set up, so no tasks were raised.');
    const existing = new Set(all.map((t) => t.uniqueCheckId));
    const projectOf = new Map(assets.map((a) => [a.id, a.type === 'Project' ? a.projectId || '' : '']));
    const fresh = taskCandidates({ personal, project, licences, projectOfAsset: (id) => projectOf.get(id) ?? '' }, today)
      .filter((c) => !existing.has(c.checkId));
    if (fresh.length === 0) return;

    const deadline = Timestamp.fromDate(await calculateDeadline(at, first.tat));
    for (const c of fresh) {
      const assignees = await getAssigneeForStep(first, { projectId: c.projectId, departmentId: '', amount: c.amount });
      if (assignees.length === 0) { result.unassigned.push(c.policyNo); continue; }
      // Written as India's clock reads, the way the forms and My Tasks store them.
      const inIndiaAt = (date: Date, time: string) => new Date(`${dayKey(date)}T${time}+05:30`);
      const becameDue = inIndiaAt(subDays(c.dueDate, DUE_SOON_DAYS), '09:30:00');
      const task = {
        uniqueCheckId: c.checkId, policyId: c.policyId, policyNo: c.policyNo, insuredPerson: c.insuredPerson,
        dueDate: Timestamp.fromDate(inIndiaAt(c.dueDate, '00:00:00')),
        status: 'Pending', assignees, createdAt: Timestamp.fromDate(becameDue > at ? at : becameDue), raisedAt: Timestamp.fromDate(at),
        taskType: c.taskType, currentStepId: first.id, currentStage: first.name, deadline,
        projectId: c.projectId, policyKind: c.policyKind, amount: c.amount, history: [],
      };
      try {
        // `create` refuses a document that is already there: somebody opened My Tasks meanwhile.
        await col.doc(c.checkId).create(task);
      } catch (error) {
        if ((error as { code?: number }).code === 6) continue;
        throw error;
      }
      result.tasksRaised++;
      await dispatchNotificationOnce(
        { userIds: [...new Set([...assignees, ...(first.notifyUserIds ?? [])])] },
        {
          type: 'step_entry', module: ACTIVITY_MODULES.INSURANCE, title: `${first.name}: ${c.policyNo}`, body: `${c.taskType} · ${c.insuredPerson}`,
          itemId: c.checkId, itemRef: c.policyNo, stepName: first.name, link: '/insurance/my-tasks',
        },
        `insurance_task_${c.checkId}`,
      );
    }
  }
}
