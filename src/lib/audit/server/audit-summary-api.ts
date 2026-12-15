import 'server-only';

/** Small pieces the summary and coverage routes share. */

import { clampPeriod, isPeriodPreset, periodRange, type Period } from '../audit-time';
import type { SummaryCell } from '../audit-types';
import { visibleToViewer, type AuditViewerContext, type Directory } from './audit-viewer';

/** The period a request asks for: a preset, or a custom from/to, clamped. Today by default. */
export function summaryPeriod(params: URLSearchParams, now: number = Date.now()): Period {
  const preset = params.get('preset');
  if (isPeriodPreset(preset) && preset !== 'custom') return periodRange(preset, now);
  if (params.get('from') || params.get('to')) return clampPeriod(params.get('from'), params.get('to'), now);
  return periodRange('today', now);
}

/** The viewer's access as a cell filter, narrowed to one department's people when asked. */
export function auditApiCellFilter(viewer: AuditViewerContext, departmentUsers: ReadonlySet<string> | null) {
  return (cell: SummaryCell) =>
    visibleToViewer(viewer, { userId: cell.u, module: cell.m, projectId: cell.j || null }) && (!departmentUsers || departmentUsers.has(cell.u));
}

export interface PersonInfo {
  name: string | null;
  employeeId: string | null;
  designation: string | null;
  department: string | null;
}

/** Directory facts for the people a response names. */
export function peopleFor(directory: Directory | null, userIds: readonly string[]): Record<string, PersonInfo> {
  const out: Record<string, PersonInfo> = {};
  if (!directory) return out;
  for (const id of new Set(userIds)) {
    const person = directory.people.get(id);
    if (person) out[id] = { name: person.name, employeeId: person.employeeId, designation: person.designation, department: person.department };
  }
  return out;
}
