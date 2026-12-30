import 'server-only';

/**
 * The month's attendance and pay, taken from greytHR when somebody asks for it.
 *
 * Each pack keeps its own copy (`compliancePacks/{id}/data/attendance` and `…/pay`): what was fetched
 * stays what the registers were made from until it is fetched again, and the app's existing
 * attendance and salary records are only ever read. If greytHR cannot be reached, the attendance the
 * app has already stored for the month (`employeeSwipes`) is used, and the screen says so.
 */

import { fetchMuster, fetchSalaryStatement, isGreytHRConfigured } from '@/lib/greythr-client';
import { buildSwipeMonth, swipeDocId, swipeMonthRange, type EmployeeSwipeMonth } from '@/lib/greythr';
import { rawDays } from '../attendance';
import { payItemKey, type PayLine } from '../pay';
import { isLabourId, packId, type Deployment } from '../types';
import { clean, col, db, type ComplianceContext } from './context';
import { rememberSeen } from './setup';

export interface AttendanceCopy {
  /** Employee id → one `first|second` label per day. */
  days: Record<string, string[]>;
  from: 'greythr' | 'stored';
  at: string;
  byName: string;
}
export interface PayCopy {
  /** Employee id → their payslip lines. */
  lines: Record<string, PayLine[]>;
  at: string;
  byName: string;
}

export const packData = (orderId: string, month: string, part: 'attendance' | 'pay' | 'frozen') => col('packs').doc(packId(orderId, month)).collection('data').doc(part);

const reason = (error: unknown) => (error instanceof Error ? error.message : 'greytHR did not answer.');

async function readAttendance(context: ComplianceContext, month: string, employeeIds: readonly string[]): Promise<{ copy: AttendanceCopy | null; problem: string | null }> {
  const wanted = new Set(employeeIds);
  const stamp = { at: context.now, byName: context.userName };
  let problem: string | null = null;
  if (isGreytHRConfigured()) {
    try {
      const range = swipeMonthRange(month, new Date(context.now));
      const { rows, complete } = await fetchMuster(range.start, range.end);
      if (!complete) throw new Error('greytHR sent only part of the attendance.');
      const days: AttendanceCopy['days'] = {};
      for (const row of rows) {
        const id = String(row.employeeId);
        if (wanted.has(id)) days[id] = rawDays(buildSwipeMonth(row, { month, periodStart: range.start, periodEnd: range.end }).days, month);
      }
      return { copy: { days, from: 'greythr', ...stamp }, problem: null };
    } catch (error) {
      problem = reason(error);
    }
  } else problem = 'greytHR is not set up on this server.';

  const days: AttendanceCopy['days'] = {};
  if (employeeIds.length) {
    const refs = employeeIds.map((id) => db().collection('employeeSwipes').doc(swipeDocId(id, month)));
    for (const doc of await db().getAll(...refs)) {
      const stored = doc.data() as EmployeeSwipeMonth | undefined;
      if (stored) days[String(stored.employeeId)] = rawDays(stored.days ?? [], month);
    }
  }
  return { copy: Object.keys(days).length ? { days, from: 'stored', ...stamp } : null, problem };
}

async function readPay(context: ComplianceContext, month: string, deployments: readonly Deployment[]): Promise<{ copy: PayCopy | null; problem: string | null }> {
  if (!isGreytHRConfigured()) return { copy: null, problem: 'greytHR is not set up on this server.' };
  try {
    const { rows, complete } = await fetchSalaryStatement(month);
    if (!complete) throw new Error('greytHR sent only part of the salary statement.');
    const byNumber = new Map(deployments.map((entry) => [entry.employeeNo.trim().toUpperCase(), entry.employeeId]));
    const lines: PayCopy['lines'] = {};
    for (const row of rows) {
      const id = byNumber.get(String(row.employeeNo ?? '').trim().toUpperCase());
      if (id) (lines[id] ??= []).push({ itemName: String(row.itemName ?? ''), description: String(row.description ?? ''), amount: Number(row.amount) || 0, type: String(row.type ?? '') });
    }
    return { copy: { lines, at: context.now, byName: context.userName }, problem: null };
  } catch (error) {
    return { copy: null, problem: reason(error) };
  }
}

export interface RefreshResult { attendance: { people: number; from: AttendanceCopy['from'] | null; problem: string | null }; pay: { people: number; problem: string | null } }

/** Fetch both, for the employees: greytHR has no labourers. Whichever fails leaves the pack's previous copy in place. */
export async function refreshCopies(context: ComplianceContext, orderId: string, month: string, everyone: readonly Deployment[]): Promise<RefreshResult> {
  const deployments = everyone.filter((entry) => !isLabourId(entry.employeeId));
  const employeeIds = [...new Set(deployments.map((entry) => entry.employeeId))];
  // One after the other: greytHR has no published rate limit, so the app never sends it two at once.
  const attendance = await readAttendance(context, month, employeeIds);
  const pay = await readPay(context, month, deployments);
  await Promise.all([
    attendance.copy && packData(orderId, month, 'attendance').set(clean(attendance.copy)),
    pay.copy && packData(orderId, month, 'pay').set(clean(pay.copy)),
  ]);
  const codes = new Set(Object.values(attendance.copy?.days ?? {}).flat().flatMap((day) => day.split('|')).filter(Boolean));
  const items = Object.fromEntries(Object.values(pay.copy?.lines ?? {}).flat().map((line) => [payItemKey(line), line.type.toUpperCase()]).filter(([key]) => key));
  if (codes.size || Object.keys(items).length) await rememberSeen(context, items, [...codes]);
  return {
    attendance: { people: Object.keys(attendance.copy?.days ?? {}).length, from: attendance.copy?.from ?? null, problem: attendance.problem },
    pay: { people: Object.keys(pay.copy?.lines ?? {}).length, problem: pay.problem },
  };
}
