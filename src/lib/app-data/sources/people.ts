/** E-Approval, Office Hub, HR & Recruitment, Tour & Travel and the employee directory: who has what, and where it stands. */

import {
  activeEApprovalSteps, canViewEApproval, describeEApprovalAssignment, isOpenEApprovalStatus, E_APPROVAL_STATUSES,
  type EApprovalActor, type EApprovalDelegation, type EApprovalRequestState, type EApprovalStepRecord,
} from '../../e-approval-policy.ts';
import { hasExited, isWorkingState, overlayLiveRosterState, type SyncedEmployee } from '../../greythr.ts';
import {
  hrStatusLabel, interviewMeetingSlot, isOpenRequirementStatus, isPipelineExit, summarizeRequirementFill,
  INTERVIEW_MODE_LABELS, INTERVIEW_ROUNDS, JOINING_STATUSES, OFFER_STATUSES, PENDING_APPROVAL_STATUSES, REQUIREMENT_PRIORITIES, type InterviewMode,
} from '../../hr-policy.ts';
import {
  DECISION_STATUSES, MEETING_MODES, MEETING_STATUSES, OFFICE_HUB_PRIORITIES, TASK_STATUSES,
  type DecisionStatus, type MeetingStatus, type MomStage, type OfficeHubDecision, type OfficeHubMeeting, type OfficeHubTask, type TaskStatus,
} from '../../office-hub-model.ts';
import {
  canViewDecision, canViewMeeting, canViewTask, isMeetingOrganizer, isMeetingParticipant, resolveOfficeHubCapabilities,
  type OfficeHubCapabilities, type OfficeHubViewer,
} from '../../office-hub-permissions.ts';
import { MINUTES_LABEL, minutesState } from '../../office-hub-register.ts';
import { isOpenDecisionStatus, isTaskClosed } from '../../office-hub-rules.ts';
import { buildEmployeeFactsIndex, employeeFactsFor, onePerPerson, type EmployeeFacts } from '../../people-directory.ts';
import { ADVANCE_STATUSES, CLAIM_STATUSES, TERMINAL_TOUR_STATUSES, TOUR_STATUSES, TOUR_TYPES, travelStatusLabel, type TourStatus } from '../../tour-travel.ts';
import { at, day, daysLeft, filled, list, namesIn, namesOf, num, text } from '../kit.ts';
import type { DataRow, DataSource, DataViewer, RawDoc, Reader } from '../types.ts';

const DAYS_LEFT = { key: 'days_left', label: 'Days left', type: 'number' } as const;

const names = (people: unknown, userId: string) => (people as unknown[]).includes(userId);
/** Every row of the person's own company that they hold the register for (`all`), and the rows that name them. */
const companyRows = (viewer: DataViewer, all: (row: DataRow) => boolean) => (row: DataRow) =>
  row.scope.organizationId === viewer.organizationId && (all(row) || names(row.scope.people, viewer.userId));

/**
 * The signed-in person's own role, job title and department, joined as people-directory.ts does.
 * Its last resort, matching by email, is left out: emails are not read, so somebody whose login has
 * no employee number sees less here than on the screen.
 */
async function ownFacts(viewer: DataViewer, read: Reader) {
  const fields = ['employeeId', 'employeeNo', 'department', 'designation'];
  const [users, roster, mirror] = await Promise.all([read.all('users', ['role', 'employeeId', 'employeeNo']), read.all('greythrCurrentRoster', fields), read.all('employees', fields)]);
  const facts = (docs: RawDoc[]) => docs.map(({ id, data }) => ({ ...data, id }) as EmployeeFacts);
  const me: Record<string, unknown> = users.find(({ id }) => id === viewer.userId)?.data ?? {};
  return {
    role: text(me.role) ?? undefined,
    designation: text(employeeFactsFor(me, buildEmployeeFactsIndex(facts(roster), facts(mirror)))?.designation) ?? undefined,
    /** Office Hub reads the department off `employees` alone. */
    department: text(employeeFactsFor(me, buildEmployeeFactsIndex(facts(mirror)))?.department),
  };
}

/* ── E-Approval ──────────────────────────────────────────────────────────────────────────────── */

const EA = 'E-Approval';
/** Most logins and their records carry no organisation: they belong to the default one. */
const companyOf = (data: Record<string, unknown>) => text(data.organizationId) ?? 'default';

/** `loadEApprovalActorContext` (e-approval-service.ts): the departments and projects a person stands for, and who they cover. */
async function approvalActor(viewer: DataViewer, read: Reader): Promise<EApprovalActor> {
  const [facts, departments, projects, delegations, master] = await Promise.all([
    ownFacts(viewer, read),
    read.all('eApprovalDepartmentRouting', ['organizationId', 'departmentId', 'headUserId', 'memberUserIds', 'active']),
    read.all('eApprovalProjectRouting', ['organizationId', 'projectId', 'headUserId', 'memberUserIds', 'roleHolders', 'active']),
    read.all('eApprovalDelegations', ['organizationId', 'fromUserId', 'toUserId', 'fromDate', 'toDate', 'approvalTypeIds', 'active']),
    read.all('departments', ['head']),
  ]);
  const live = (docs: RawDoc[]) => docs.filter(({ data }) => data.active !== false && companyOf(data) === viewer.organizationId);
  const mine = ({ data }: RawDoc) => data.headUserId === viewer.userId || list(data.memberUserIds).includes(viewer.userId);
  const holdsPost = ({ data }: RawDoc) => Array.isArray(data.roleHolders) && data.roleHolders.some((holder) => at(holder, 'userId') === viewer.userId);
  return {
    userId: viewer.userId,
    role: facts.role,
    designation: facts.designation,
    departmentIds: [
      ...live(departments).filter(mine).flatMap(({ data }) => text(data.departmentId) ?? []),
      ...master.filter(({ data }) => data.head === viewer.userId).map(({ id }) => id),
    ],
    projectIds: live(projects).filter((doc) => mine(doc) || holdsPost(doc)).flatMap(({ data }) => text(data.projectId) ?? []),
    delegations: live(delegations).map(({ id, data }) => ({ ...data, id }) as unknown as EApprovalDelegation),
  };
}

const approvals: DataSource = {
  id: 'approval_requests',
  module: EA,
  title: 'E-Approval requests (note-sheets)',
  about: 'Every note-sheet raised for approval: subject, who raised it, amount, status, which step it is at, who it waits with and since when. Use for "where is my approval", "what is pending with <person or department>", "status of EA/…". Some mirror a recurring payment and carry its amount.',
  name: 'subject',
  fields: [
    { key: 'reference', label: 'Reference number', type: 'text', about: 'Empty on a draft' },
    { key: 'subject', label: 'Subject', type: 'text' },
    { key: 'type', label: 'Approval type', type: 'text' },
    { key: 'requested_by', label: 'Raised by', type: 'text' },
    { key: 'department', label: 'Department', type: 'text' },
    { key: 'project', label: 'Project', type: 'text' },
    { key: 'vendor', label: 'Vendor', type: 'text' },
    { key: 'amount', label: 'Amount asked for', type: 'money' },
    { key: 'approved_amount', label: 'Amount approved so far', type: 'money' },
    { key: 'status', label: 'Status', type: 'text', values: E_APPROVAL_STATUSES },
    { key: 'open', label: 'Still to be decided', type: 'yesno', about: 'False for drafts and for approved, rejected, cancelled or closed requests' },
    { key: 'step', label: 'Workflow step now', type: 'text' },
    { key: 'waiting_with', label: 'Waiting with', type: 'list', about: 'People as "Name (Designation)", or the department, project or designation the step is addressed to' },
    { key: 'waiting_since', label: 'Waiting since', type: 'date' },
    { key: 'days_waiting', label: 'Days waiting', type: 'number', about: 'Days the present step has been waiting' },
    { key: 'act_by', label: 'To be acted on by', type: 'date', about: 'The deadline of the present step' },
    { ...DAYS_LEFT, about: 'Days to act_by; negative when overdue' },
    { key: 'priority', label: 'Priority', type: 'text', values: ['Low', 'Normal', 'High', 'Urgent'] },
    { key: 'submitted_on', label: 'Submitted on', type: 'date' },
    { key: 'completed_on', label: 'Completed on', type: 'date' },
    { key: 'required_by', label: 'Required by', type: 'date' },
  ],
  brief: ['reference', 'subject', 'requested_by', 'department', 'amount', 'status', 'step', 'waiting_with', 'waiting_since', 'days_left'],
  // The module's own gate (useEApprovalPermissions in components/e-approval/hooks.tsx).
  open: (viewer) => viewer.can('View Module', EA) || viewer.can('View', `${EA}.Dashboard`) || viewer.can('View', `${EA}.Inbox`),
  async load(read, today) {
    const [docs, steps] = await Promise.all([
      read.all('eApprovalRequests', [
        'organizationId', 'referenceNo', 'subject', 'approvalTypeId', 'approvalTypeName', 'requesterId', 'requesterName', 'departmentId', 'departmentName', 'projectName', 'vendorName',
        'amount', 'approvedAmount', 'status', 'currentStepName', 'currentDueAt', 'priority', 'submittedAt', 'completedAt', 'requiredBy', 'confidential', 'ccUserIds', 'participantUserIds', 'isDeleted',
      ]),
      read.all('eApprovalSteps', ['approvalId', 'status', 'assignment', 'startedAt', 'pausedAt', 'actedByUserId', 'delegatedToUserId', 'delegatedToName', 'ownedByUserId', 'ownedByName']),
    ]);
    const byRequest = new Map<unknown, EApprovalStepRecord[]>();
    for (const { id, data } of steps) {
      const step = { ...data, id, assignment: data.assignment ?? {} } as unknown as EApprovalStepRecord;
      byRequest.set(data.approvalId, [...(byRequest.get(data.approvalId) ?? []), step]);
    }
    return docs.filter(({ data }) => data.isDeleted !== true).map(({ id, data }) => {
      const chain = byRequest.get(id) ?? [];
      const status = text(data.status) ?? '';
      const open = status !== '' && isOpenEApprovalStatus(status);
      const requester = text(data.requesterName);
      // Who holds it: the active and held steps, or the requester once it is returned (`refreshEApprovalPointers`).
      const held = open ? [...activeEApprovalSteps(chain), ...chain.filter((step) => step.status === 'On Hold')] : [];
      const holders = held.flatMap((step) => [step.assignment.kind === 'Requester' ? requester ?? 'Requester' : describeEApprovalAssignment(step.assignment), step.delegatedToName, step.ownedByName]);
      if (open && !held.length && status === 'Returned') holders.push(requester ?? undefined);
      const since = held.flatMap((step) => day(step.status === 'On Hold' ? step.pausedAt ?? step.startedAt : step.startedAt) ?? []).sort()[0] ?? null;
      const actBy = open ? day(data.currentDueAt) : null;
      return {
        id,
        href: `/e-approval/${id}`,
        scope: { organizationId: companyOf(data), draft: status === 'Draft', request: { ...data, ccUserIds: list(data.ccUserIds), participantUserIds: list(data.participantUserIds) }, steps: chain },
        values: filled({
          reference: text(data.referenceNo), subject: text(data.subject), type: text(data.approvalTypeName), requested_by: requester, department: text(data.departmentName),
          project: text(data.projectName), vendor: text(data.vendorName), amount: num(data.amount), approved_amount: num(data.approvedAmount), status, open,
          step: open ? text(data.currentStepName) : null, waiting_with: [...new Set(holders.filter((name): name is string => Boolean(name)))],
          waiting_since: since, days_waiting: since ? 0 - daysLeft(since, today)! : null, act_by: actBy, days_left: daysLeft(actBy, today), priority: text(data.priority),
          submitted_on: day(data.submittedAt), completed_on: day(data.completedAt), required_by: day(data.requiredBy),
        }),
      };
    });
  },
  async visible(viewer, read) {
    const actor = await approvalActor(viewer, read);
    const may = (action: string) => viewer.can(action, `${EA}.Requests`);
    const rights = { viewAll: may('View All'), viewDepartment: may('View Department'), viewConfidential: may('View Confidential') };
    // The rule of the request's own page. The registers list a little more: confidential requests, and the
    // drafts of others in All Approvals. A draft is its requester's working copy, so here it stays theirs.
    return ({ scope }) => {
      const request = scope.request as EApprovalRequestState;
      if (scope.organizationId !== viewer.organizationId) return false;
      return scope.draft ? request.requesterId === viewer.userId : canViewEApproval(request, scope.steps as EApprovalStepRecord[], actor, rights);
    };
  },
};

/* ── Office Hub ──────────────────────────────────────────────────────────────────────────────── */

const OH = 'Office Hub';
const officeRights = (viewer: DataViewer, who?: OfficeHubViewer) => resolveOfficeHubCapabilities(viewer.permissions as Record<string, string[]>, who);
/** `canViewModule`: the layout's gate, and `ohViewer` in the rules. */
const officeOpen = (viewer: DataViewer) => officeRights(viewer).canViewModule;

/** `loadOfficeHubViewerContext` (office-hub-service.ts): the person's department, the ones they head, and their teams. */
async function officeViewer(viewer: DataViewer, read: Reader): Promise<{ who: OfficeHubViewer; may: OfficeHubCapabilities }> {
  const [facts, departments, teams] = await Promise.all([
    ownFacts(viewer, read),
    read.all('departments', ['name', 'head']),
    read.all('officeHubTeams', ['memberUserIds', 'leaderId', 'status']),
  ]);
  const mine = teams.filter(({ data }) => data.status === 'Active' && list(data.memberUserIds).includes(viewer.userId));
  const own = facts.department?.toLowerCase();
  const who: OfficeHubViewer = {
    userId: viewer.userId,
    name: '',
    departmentId: (own && departments.find(({ data }) => text(data.name)?.toLowerCase() === own)?.id) || null,
    headsDepartmentIds: departments.filter(({ data }) => data.head === viewer.userId).map(({ id }) => id),
    teamIds: mine.map(({ id }) => id),
    leadsTeamIds: mine.filter(({ data }) => data.leaderId === viewer.userId).map(({ id }) => id),
  };
  return { who, may: officeRights(viewer, who) };
}

const MEETING_SCOPE = ['organizerId', 'scheduledById', 'participantUserIds', 'departmentIds', 'teamIds', 'status', 'isDeleted'] as const;
const meetingScope = (data: Record<string, unknown>) =>
  ({
    organizerId: data.organizerId, scheduledById: data.scheduledById, status: data.status,
    participantUserIds: list(data.participantUserIds), departmentIds: list(data.departmentIds), teamIds: list(data.teamIds),
  }) as Pick<OfficeHubMeeting, 'organizerId' | 'scheduledById' | 'status' | 'participantUserIds' | 'departmentIds' | 'teamIds'>;
type MeetingScope = ReturnType<typeof meetingScope>;

/** The rule of the meeting's own page. A draft has not been sent out, so it stays with whoever is arranging it. */
const seesMeeting = (meeting: MeetingScope, who: OfficeHubViewer, may: OfficeHubCapabilities) =>
  (meeting.status !== 'Draft' || isMeetingOrganizer(meeting, who)) && canViewMeeting(meeting, who, may);

/** Meeting id → who may see it, for the decisions and action items raised in it. */
async function meetingScopes(read: Reader): Promise<Map<unknown, MeetingScope>> {
  const docs = await read.all('officeHubMeetings', MEETING_SCOPE);
  return new Map(docs.filter(({ data }) => data.isDeleted !== true).map(({ id, data }) => [id, meetingScope(data)]));
}

const meetings: DataSource = {
  id: 'meetings',
  module: OH,
  title: 'Meetings',
  about: 'Office Hub meetings: date, time, place, organiser, who is invited, status, and whether the minutes are done. Times are in India. Use for "my meetings today", "when is the <subject> meeting", "minutes pending".',
  name: 'title',
  fields: [
    { key: 'title', label: 'Meeting', type: 'text' },
    { key: 'type', label: 'Meeting type', type: 'text' },
    { key: 'date', label: 'Date', type: 'date' },
    { ...DAYS_LEFT, about: 'Days to the meeting, only while it is still to be held' },
    { key: 'starts', label: 'Starts at', type: 'text' },
    { key: 'ends', label: 'Ends at', type: 'text' },
    { key: 'mode', label: 'Mode', type: 'text', values: MEETING_MODES },
    { key: 'place', label: 'Place', type: 'text', about: 'The room or venue, or the platform of an online meeting' },
    { key: 'organiser', label: 'Organiser', type: 'text' },
    { key: 'invited', label: 'People invited', type: 'list' },
    { key: 'departments', label: 'Departments', type: 'list' },
    { key: 'project', label: 'Project', type: 'text' },
    { key: 'priority', label: 'Priority', type: 'text', values: OFFICE_HUB_PRIORITIES },
    { key: 'status', label: 'Status', type: 'text', values: MEETING_STATUSES },
    { key: 'minutes', label: 'Minutes', type: 'text', values: Object.values(MINUTES_LABEL), about: '"Minutes due": it was held and nobody has started them' },
  ],
  brief: ['title', 'date', 'starts', 'ends', 'place', 'organiser', 'status', 'minutes'],
  open: officeOpen,
  async load(read, today) {
    const [docs, person, department] = await Promise.all([
      read.all('officeHubMeetings', [
        ...MEETING_SCOPE, 'title', 'meetingType', 'date', 'startTime', 'endTime', 'mode', 'onlinePlatform', 'location', 'room', 'organizerName', 'projectName', 'priority', 'momStage',
      ]),
      namesOf(read, 'users'),
      namesOf(read, 'departments'),
    ]);
    return docs.filter(({ data }) => data.isDeleted !== true).map(({ id, data }) => {
      const date = day(data.date);
      const status = data.status as MeetingStatus;
      return {
        id,
        href: `/office-hub/meetings/${id}`,
        scope: { meeting: meetingScope(data) },
        values: filled({
          title: text(data.title), type: text(data.meetingType), date, days_left: status === 'Scheduled' || status === 'In Progress' ? daysLeft(date, today) : null,
          starts: text(data.startTime), ends: text(data.endTime), mode: text(data.mode),
          place: data.mode === 'Online' ? text(data.onlinePlatform) ?? 'Online' : text([text(data.location), text(data.room)].filter(Boolean).join(', ')),
          organiser: text(data.organizerName), invited: namesIn(data.participantUserIds, person), departments: namesIn(data.departmentIds, department),
          project: text(data.projectName), priority: text(data.priority), status: text(status), minutes: MINUTES_LABEL[minutesState({ status, momStage: data.momStage as MomStage })],
        }),
      };
    });
  },
  async visible(viewer, read) {
    const { who, may } = await officeViewer(viewer, read);
    return ({ scope }) => seesMeeting(scope.meeting as MeetingScope, who, may);
  },
};

const officeTasks: DataSource = {
  id: 'office_tasks',
  module: OH,
  title: 'Tasks',
  about: 'Office Hub tasks: who has each one, when it is due, status and progress. Use for "my tasks", "overdue tasks", "what is <person> working on". Tasks agreed in a meeting may also be in action_items.',
  name: 'title',
  fields: [
    { key: 'reference', label: 'Task number', type: 'text' },
    { key: 'title', label: 'Task', type: 'text' },
    { key: 'assignee', label: 'Assigned to', type: 'text' },
    { key: 'team', label: 'Team', type: 'text' },
    { key: 'department', label: 'Department', type: 'text' },
    { key: 'project', label: 'Project', type: 'text' },
    { key: 'start_date', label: 'Start date', type: 'date' },
    { key: 'due_date', label: 'Due date', type: 'date' },
    { ...DAYS_LEFT, about: 'Only while the task is open; negative when overdue' },
    { key: 'priority', label: 'Priority', type: 'text', values: OFFICE_HUB_PRIORITIES },
    { key: 'status', label: 'Status', type: 'text', values: TASK_STATUSES },
    { key: 'open', label: 'Still open', type: 'yesno', about: 'False when completed or cancelled' },
    { key: 'progress', label: 'Progress %', type: 'number' },
    { key: 'meeting', label: 'From the meeting', type: 'text' },
    { key: 'raised_by', label: 'Raised by', type: 'text' },
    { key: 'completed_on', label: 'Completed on', type: 'date' },
  ],
  brief: ['reference', 'title', 'assignee', 'due_date', 'days_left', 'priority', 'status', 'progress'],
  open: officeOpen,
  async load(read, today) {
    const docs = await read.all('officeHubTasks', [
      'reference', 'title', 'assigneeId', 'assigneeName', 'teamId', 'teamName', 'departmentId', 'departmentName', 'projectName', 'startDate', 'dueDate', 'priority', 'status', 'progress',
      'meetingTitle', 'createdBy', 'createdByName', 'watcherUserIds', 'completedAt', 'isDeleted',
    ]);
    return docs.filter(({ data }) => data.isDeleted !== true).map(({ id, data }) => {
      const open = !isTaskClosed(data.status as TaskStatus);
      const due = day(data.dueDate);
      return {
        id,
        href: `/office-hub/tasks/${id}`,
        scope: { task: { assigneeId: data.assigneeId, createdBy: data.createdBy, teamId: data.teamId, departmentId: data.departmentId, watcherUserIds: list(data.watcherUserIds) } },
        values: filled({
          reference: text(data.reference), title: text(data.title), assignee: text(data.assigneeName), team: text(data.teamName), department: text(data.departmentName), project: text(data.projectName),
          start_date: day(data.startDate), due_date: due, days_left: open ? daysLeft(due, today) : null, priority: text(data.priority), status: text(data.status), open,
          progress: num(data.progress), meeting: text(data.meetingTitle), raised_by: text(data.createdByName), completed_on: day(data.completedAt),
        }),
      };
    });
  },
  async visible(viewer, read) {
    const { who, may } = await officeViewer(viewer, read);
    return ({ scope }) => canViewTask(scope.task as OfficeHubTask, who, may);
  },
};

const actionItems: DataSource = {
  id: 'action_items',
  module: OH,
  title: 'Meeting action items',
  about: 'What was agreed in a meeting to be done, by whom and by when. Use for "action items from the <subject> meeting", "action items pending with <person>".',
  name: 'title',
  fields: [
    { key: 'reference', label: 'Number', type: 'text' },
    { key: 'title', label: 'Action item', type: 'text' },
    { key: 'responsible', label: 'Responsible', type: 'text', about: 'A person or a team' },
    { key: 'department', label: 'Department', type: 'text' },
    { key: 'meeting', label: 'Meeting', type: 'text' },
    { key: 'meeting_date', label: 'Meeting date', type: 'date' },
    { key: 'due_date', label: 'Due date', type: 'date' },
    { ...DAYS_LEFT, about: 'Only while it is open; negative when overdue' },
    { key: 'priority', label: 'Priority', type: 'text', values: OFFICE_HUB_PRIORITIES },
    { key: 'status', label: 'Status', type: 'text', values: DECISION_STATUSES },
    { key: 'open', label: 'Still open', type: 'yesno' },
    { key: 'has_task', label: 'Made into a task', type: 'yesno', about: 'If so the task is in office_tasks' },
    { key: 'completed_on', label: 'Completed on', type: 'date' },
  ],
  brief: ['reference', 'title', 'responsible', 'meeting', 'due_date', 'days_left', 'status'],
  open: officeOpen,
  async load(read, today) {
    const [docs, meetingOf] = await Promise.all([
      read.all('officeHubActionItems', [
        'reference', 'title', 'responsibleUserId', 'responsibleUserName', 'responsibleTeamName', 'departmentName', 'meetingId', 'meetingTitle', 'meetingDate', 'dueDate', 'priority', 'status',
        'taskId', 'completedAt', 'isDeleted',
      ]),
      meetingScopes(read),
    ]);
    return docs.filter(({ data }) => data.isDeleted !== true).map(({ id, data }) => {
      const open = isOpenDecisionStatus(data.status as DecisionStatus);
      const due = day(data.dueDate);
      return {
        id,
        href: '/office-hub/action-items',
        scope: { responsible: data.responsibleUserId, meeting: meetingOf.get(data.meetingId) },
        values: filled({
          reference: text(data.reference), title: text(data.title), responsible: text(data.responsibleUserName) ?? text(data.responsibleTeamName), department: text(data.departmentName),
          meeting: text(data.meetingTitle), meeting_date: day(data.meetingDate), due_date: due, days_left: open ? daysLeft(due, today) : null, priority: text(data.priority),
          status: text(data.status), open, has_task: text(data.taskId) !== null, completed_on: day(data.completedAt),
        }),
      };
    });
  },
  async visible(viewer, read) {
    const { who, may } = await officeViewer(viewer, read);
    // The Action Items page: every item, or your own. A meeting's page lists its items to all who may open it.
    const all = may.canViewActionItems && (may.canViewAllMeetings || may.canEditAnyActionItem);
    return ({ scope }) => all || (may.canViewModule && scope.responsible === viewer.userId) || (scope.meeting !== undefined && seesMeeting(scope.meeting as MeetingScope, who, may));
  },
};

const decisions: DataSource = {
  id: 'decisions',
  module: OH,
  title: 'Decision register',
  about: 'Decisions taken, in a meeting or outside one: who owns each, when it is to be carried out and whether it has been.',
  name: 'title',
  fields: [
    { key: 'reference', label: 'Decision number', type: 'text' },
    { key: 'title', label: 'Decision', type: 'text' },
    { key: 'decided_on', label: 'Decided on', type: 'date' },
    { key: 'owner', label: 'Owner', type: 'text' },
    { key: 'department', label: 'Department', type: 'text' },
    { key: 'project', label: 'Project', type: 'text' },
    { key: 'meeting', label: 'Meeting', type: 'text' },
    { key: 'due_date', label: 'Due date', type: 'date' },
    { ...DAYS_LEFT, about: 'Only while it is open; negative when overdue' },
    { key: 'priority', label: 'Priority', type: 'text', values: OFFICE_HUB_PRIORITIES },
    { key: 'status', label: 'Status', type: 'text', values: DECISION_STATUSES },
    { key: 'open', label: 'Still open', type: 'yesno' },
    { key: 'closed_on', label: 'Closed on', type: 'date' },
  ],
  brief: ['reference', 'title', 'decided_on', 'owner', 'due_date', 'days_left', 'status'],
  open: officeOpen,
  async load(read, today) {
    const [docs, meetingOf] = await Promise.all([
      read.all('officeHubDecisions', [
        'reference', 'title', 'decisionDate', 'ownerId', 'ownerName', 'createdBy', 'departmentId', 'departmentName', 'projectName', 'meetingId', 'meetingTitle', 'dueDate', 'priority', 'status', 'closedAt', 'isDeleted',
      ]),
      meetingScopes(read),
    ]);
    return docs.filter(({ data }) => data.isDeleted !== true).map(({ id, data }) => {
      const open = isOpenDecisionStatus(data.status as DecisionStatus);
      const due = day(data.dueDate);
      return {
        id,
        href: `/office-hub/decisions/${id}`,
        scope: { decision: { ownerId: data.ownerId, createdBy: data.createdBy, departmentId: data.departmentId, meetingId: data.meetingId }, meeting: meetingOf.get(data.meetingId) },
        values: filled({
          reference: text(data.reference), title: text(data.title), decided_on: day(data.decisionDate), owner: text(data.ownerName), department: text(data.departmentName), project: text(data.projectName),
          meeting: text(data.meetingTitle), due_date: due, days_left: open ? daysLeft(due, today) : null, priority: text(data.priority), status: text(data.status), open, closed_on: day(data.closedAt),
        }),
      };
    });
  },
  async visible(viewer, read) {
    const { who, may } = await officeViewer(viewer, read);
    return ({ scope }) => {
      const decision = scope.decision as OfficeHubDecision;
      const meeting = scope.meeting as MeetingScope | undefined;
      // My Work lists a person's own decisions to them without the register's right.
      return (may.canViewModule && decision.ownerId === viewer.userId) || canViewDecision(decision, who, may, { participantOfMeeting: meeting !== undefined && isMeetingParticipant(meeting, who) });
    };
  },
};

/* ── HR & Recruitment ────────────────────────────────────────────────────────────────────────── */

// The rules let the whole module read all of it; the screens ask for each page's View. Those named on a
// record as approver or interviewer see that one. No pay, contact detail, score or reason is read.
const HR = 'HR & Recruitment';
const hrOpen = (viewer: DataViewer) => viewer.can('View Module', HR);
const hrPage = (viewer: DataViewer, page: string) => viewer.can('View', `${HR}.${page}`);
const hrLabel = (status: unknown) => text(hrStatusLabel(text(status) ?? ''));
const kept = ({ data }: RawDoc) => data.isDeleted !== true;

const requirements: DataSource = {
  id: 'manpower_requirements',
  module: HR,
  title: 'Manpower requirements (vacancies)',
  about: 'Each request to hire: position, project, department, how many are needed, filled and still to fill, status and who it waits with. Use for "open vacancies", "how many are we hiring for <project>", "requirements pending approval". Applicants are in candidates.',
  name: 'position',
  fields: [
    { key: 'number', label: 'Requirement number', type: 'text' },
    { key: 'position', label: 'Position', type: 'text' },
    { key: 'department', label: 'Department', type: 'text' },
    { key: 'project', label: 'Project', type: 'text' },
    { key: 'location', label: 'Location', type: 'text' },
    { key: 'type', label: 'Requirement type', type: 'text' },
    { key: 'needed', label: 'People needed', type: 'number', about: 'Positions withdrawn are taken off' },
    { key: 'filled', label: 'Joined', type: 'number' },
    { key: 'to_fill', label: 'Still to join', type: 'number' },
    { key: 'offers_accepted', label: 'Offers accepted, not yet joined', type: 'number' },
    { key: 'applications', label: 'Candidates in the pipeline', type: 'number' },
    { key: 'priority', label: 'Priority', type: 'text', values: REQUIREMENT_PRIORITIES },
    { key: 'status', label: 'Status', type: 'text', about: 'Draft, Pending … approval, Open, Sourcing, Screening, Interviewing, Offer in progress, Partially filled, Filled, On hold, Rejected, Cancelled, Closed' },
    { key: 'open', label: 'Approved and still being filled', type: 'yesno' },
    { key: 'step', label: 'Approval step now', type: 'text' },
    { key: 'waiting_with', label: 'Approval waiting with', type: 'list' },
    { key: 'raised_by', label: 'Requesting manager', type: 'text' },
    { key: 'recruiter', label: 'Recruiter', type: 'text' },
    { key: 'raised_on', label: 'Requirement date', type: 'date' },
    { key: 'needed_by', label: 'Joining needed by', type: 'date' },
    { key: 'close_by', label: 'Target closure date', type: 'date' },
    { ...DAYS_LEFT, about: 'Days to close_by while the requirement is open' },
  ],
  brief: ['number', 'position', 'department', 'project', 'needed', 'filled', 'to_fill', 'status', 'waiting_with', 'needed_by'],
  open: hrOpen,
  async load(read, today) {
    const [docs, person] = await Promise.all([
      read.all('hrRequirements', [
        'organizationId', 'requirementNumber', 'designation', 'departmentName', 'projectName', 'location', 'requirementType', 'requestedQuantity', 'cancelledPositions', 'joinedCount', 'offerAcceptedCount',
        'offeredCount', 'applicationCount', 'priority', 'status', 'currentApprovalStageLabel', 'pendingApproverIds', 'requestingManagerName', 'primaryRecruiterName', 'requirementDate', 'requiredJoiningDate',
        'targetClosureDate', 'isDeleted',
      ]),
      namesOf(read, 'users'),
    ]);
    return docs.filter(kept).map(({ id, data }) => {
      const status = text(data.status) ?? '';
      const pending = (PENDING_APPROVAL_STATUSES as string[]).includes(status);
      const open = isOpenRequirementStatus(status);
      const closeBy = day(data.targetClosureDate);
      const fill = summarizeRequirementFill({
        requestedQuantity: num(data.requestedQuantity) ?? 0, cancelledPositions: num(data.cancelledPositions) ?? 0, joinedCount: num(data.joinedCount) ?? 0,
        offerAcceptedCount: num(data.offerAcceptedCount) ?? 0, offeredCount: num(data.offeredCount) ?? 0, inPipelineCount: num(data.applicationCount) ?? 0,
      });
      return {
        id,
        href: `/hr/requirements/${id}`,
        scope: { organizationId: data.organizationId, pending, people: pending ? list(data.pendingApproverIds) : [] },
        values: filled({
          number: text(data.requirementNumber), position: text(data.designation), department: text(data.departmentName), project: text(data.projectName), location: text(data.location), type: text(data.requirementType),
          needed: fill.effectiveRequired, filled: fill.joined, to_fill: fill.balance, offers_accepted: fill.offerAccepted, applications: fill.inPipeline, priority: text(data.priority),
          status: hrLabel(status), open, step: pending ? text(data.currentApprovalStageLabel) : null, waiting_with: pending ? namesIn(data.pendingApproverIds, person) : [],
          raised_by: text(data.requestingManagerName), recruiter: text(data.primaryRecruiterName), raised_on: day(data.requirementDate), needed_by: day(data.requiredJoiningDate),
          close_by: closeBy, days_left: open ? daysLeft(closeBy, today) : null,
        }),
      };
    });
  },
  visible(viewer) {
    if (!hrOpen(viewer)) return () => false;
    const register = hrPage(viewer, 'Requirements');
    // The Approval Inbox has a tab of everything pending.
    const inbox = hrPage(viewer, 'Approvals');
    return companyRows(viewer, ({ scope }) => register || (inbox && scope.pending === true));
  },
};

const NO_APPLICATION = 'No application yet';

const candidates: DataSource = {
  id: 'candidates',
  module: HR,
  title: 'Candidates and their applications',
  about: 'One row per application: the candidate, the position and the stage reached; and one per candidate who has not been put forward for a position yet. Use for "status of candidate <name>", "how many candidates for <position>". requirement_no is `number` in manpower_requirements.',
  name: 'candidate',
  fields: [
    { key: 'candidate', label: 'Candidate', type: 'text' },
    { key: 'candidate_no', label: 'Candidate number', type: 'text' },
    { key: 'application_no', label: 'Application number', type: 'text' },
    { key: 'position', label: 'Position applied for', type: 'text' },
    { key: 'requirement_no', label: 'Requirement number', type: 'text' },
    { key: 'department', label: 'Department', type: 'text' },
    { key: 'project', label: 'Project', type: 'text' },
    { key: 'stage', label: 'Stage', type: 'text', about: `New, Screening, Shortlisted, Interview round 1, Interview round 2, Final interview, Selected, Compensation approval, Offered, Offer accepted, Pre-joining, Joined; or Rejected, Withdrawn, No response, On hold, Offer rejected, No show, Talent pool; or ${NO_APPLICATION}` },
    { key: 'in_progress', label: 'Still in the running', type: 'yesno', about: 'False once joined or out of the pipeline' },
    { key: 'stage_since', label: 'At this stage since', type: 'date' },
    { key: 'applied_on', label: 'Applied on', type: 'date' },
    { key: 'source', label: 'Source', type: 'text' },
    { key: 'recruiter', label: 'Recruiter', type: 'text' },
  ],
  brief: ['candidate', 'position', 'requirement_no', 'project', 'stage', 'stage_since', 'recruiter'],
  open: hrOpen,
  async load(read) {
    const [applications, people, department, project] = await Promise.all([
      read.all('candidateApplications', [
        'organizationId', 'applicationNumber', 'requirementNumber', 'candidateId', 'candidateName', 'designation', 'departmentId', 'projectId', 'stage', 'stageChangedAt', 'source', 'recruiterName', 'appliedAt', 'createdAt', 'isDeleted',
      ]),
      read.all('candidates', ['organizationId', 'candidateNumber', 'name', 'source', 'ownerRecruiterName', 'isDeleted']),
      namesOf(read, 'departments'),
      namesOf(read, 'projects', 'projectName'),
    ]);
    const live = applications.filter(kept);
    const applied = new Set(live.map(({ data }) => data.candidateId));
    const numberOf = new Map(people.map(({ id, data }) => [id as unknown, text(data.candidateNumber)]));
    return [
      ...live.map(({ id, data }): DataRow => {
        const stage = text(data.stage) ?? '';
        return {
          id,
          href: text(data.candidateId) ? `/hr/candidates/${text(data.candidateId)}` : '/hr/pipeline',
          scope: { organizationId: data.organizationId, application: true, people: [] },
          values: filled({
            candidate: text(data.candidateName), candidate_no: numberOf.get(data.candidateId), application_no: text(data.applicationNumber), position: text(data.designation), requirement_no: text(data.requirementNumber),
            department: department(data.departmentId), project: project(data.projectId), stage: hrLabel(stage), in_progress: stage !== '' && stage !== 'JOINED' && !isPipelineExit(stage),
            stage_since: day(data.stageChangedAt), applied_on: day(data.appliedAt) ?? day(data.createdAt), source: text(data.source), recruiter: text(data.recruiterName),
          }),
        };
      }),
      ...people.filter((doc) => kept(doc) && !applied.has(doc.id)).map(({ id, data }): DataRow => ({
        id,
        href: `/hr/candidates/${id}`,
        scope: { organizationId: data.organizationId, application: false, people: [] },
        values: filled({ candidate: text(data.name), candidate_no: text(data.candidateNumber), stage: NO_APPLICATION, in_progress: false, source: text(data.source), recruiter: text(data.ownerRecruiterName) }),
      })),
    ];
  },
  visible(viewer) {
    if (!hrOpen(viewer)) return () => false;
    const database = hrPage(viewer, 'Candidates');
    const pipeline = hrPage(viewer, 'Pipeline');
    return companyRows(viewer, ({ scope }) => database || (pipeline && scope.application === true));
  },
};

const INTERVIEW_STATUSES = ['SCHEDULED', 'RESCHEDULED', 'COMPLETED', 'CANCELLED', 'NO_SHOW', 'FEEDBACK_PENDING'];

const interviews: DataSource = {
  id: 'interviews',
  module: HR,
  title: 'Interviews',
  about: 'Each interview: candidate, position, round, date and time, the interviewers and its status. Use for "interviews today", "who is interviewing <name>", "my interviews". Feedback and scores are not here.',
  name: 'candidate',
  fields: [
    { key: 'number', label: 'Interview number', type: 'text' },
    { key: 'candidate', label: 'Candidate', type: 'text' },
    { key: 'position', label: 'Position', type: 'text' },
    { key: 'requirement_no', label: 'Requirement number', type: 'text' },
    { key: 'round', label: 'Round', type: 'text', values: INTERVIEW_ROUNDS },
    { key: 'date', label: 'Date', type: 'date' },
    { ...DAYS_LEFT, about: 'Days to the interview while it is still to be held' },
    { key: 'starts', label: 'Starts at', type: 'text' },
    { key: 'ends', label: 'Ends at', type: 'text' },
    { key: 'mode', label: 'Mode', type: 'text', values: Object.values(INTERVIEW_MODE_LABELS) },
    { key: 'interviewers', label: 'Interviewers', type: 'list' },
    { key: 'status', label: 'Status', type: 'text', values: INTERVIEW_STATUSES.map(hrStatusLabel) },
  ],
  brief: ['candidate', 'position', 'round', 'date', 'starts', 'mode', 'interviewers', 'status'],
  open: hrOpen,
  async load(read, today) {
    const [docs, person] = await Promise.all([
      read.all('interviews', [
        'organizationId', 'interviewNumber', 'candidateName', 'designation', 'requirementNumber', 'round', 'scheduledAt', 'durationMinutes', 'mode', 'interviewerIds', 'interviewerNames', 'status', 'isDeleted',
      ]),
      namesOf(read, 'users'),
    ]);
    return docs.filter(kept).map(({ id, data }) => {
      // `scheduledAt` is the clock time in India with no zone, so it is read as text and not as an instant.
      const slot = interviewMeetingSlot(text(data.scheduledAt) ?? '', num(data.durationMinutes) ?? undefined);
      const panel = list(data.interviewerNames);
      return {
        id,
        href: '/hr/interviews',
        // My Interviews leaves out the cancelled ones.
        scope: { organizationId: data.organizationId, people: data.status === 'CANCELLED' ? [] : list(data.interviewerIds) },
        values: filled({
          number: text(data.interviewNumber), candidate: text(data.candidateName), position: text(data.designation), requirement_no: text(data.requirementNumber), round: text(data.round),
          date: slot?.date, days_left: slot && (data.status === 'SCHEDULED' || data.status === 'RESCHEDULED') ? daysLeft(slot.date, today) : null, starts: slot?.startTime, ends: slot?.endTime,
          mode: INTERVIEW_MODE_LABELS[data.mode as InterviewMode] ?? text(data.mode), interviewers: panel.length ? panel : namesIn(data.interviewerIds, person), status: hrLabel(data.status),
        }),
      };
    });
  },
  visible(viewer) {
    if (!hrOpen(viewer)) return () => false;
    const register = hrPage(viewer, 'Interviews');
    return companyRows(viewer, () => register);
  },
};

const offers: DataSource = {
  id: 'job_offers',
  module: HR,
  title: 'Job offers',
  about: 'Each offer made to a candidate: position, status, when it was sent, until when it is valid and the joining date. Never says what pay was offered. Once accepted, the joining is in joinings.',
  name: 'candidate',
  fields: [
    { key: 'number', label: 'Offer number', type: 'text' },
    { key: 'candidate', label: 'Candidate', type: 'text' },
    { key: 'position', label: 'Position', type: 'text' },
    { key: 'department', label: 'Department', type: 'text' },
    { key: 'project', label: 'Project', type: 'text' },
    { key: 'location', label: 'Location', type: 'text' },
    { key: 'requirement_no', label: 'Requirement number', type: 'text' },
    { key: 'status', label: 'Status', type: 'text', values: OFFER_STATUSES.map(hrStatusLabel) },
    { key: 'waiting_with', label: 'Approval waiting with', type: 'list' },
    { key: 'sent_on', label: 'Sent on', type: 'date' },
    { key: 'valid_until', label: 'Valid until', type: 'date' },
    { ...DAYS_LEFT, about: 'Days the offer is still valid while no answer has come; negative when it has lapsed' },
    { key: 'answered_on', label: 'Candidate answered on', type: 'date' },
    { key: 'joining_date', label: 'Joining date', type: 'date' },
  ],
  brief: ['number', 'candidate', 'position', 'project', 'status', 'sent_on', 'valid_until', 'joining_date'],
  open: hrOpen,
  async load(read, today) {
    const [docs, person] = await Promise.all([
      read.all('offers', [
        'organizationId', 'offerNumber', 'candidateName', 'designation', 'departmentName', 'projectName', 'location', 'requirementNumber', 'status', 'pendingApproverIds', 'sentAt', 'validUntil', 'respondedAt', 'joiningDate', 'isDeleted',
      ]),
      namesOf(read, 'users'),
    ]);
    return docs.filter(kept).map(({ id, data }) => {
      const pending = data.status === 'PENDING_APPROVAL' ? list(data.pendingApproverIds) : [];
      const until = day(data.validUntil);
      return {
        id,
        href: '/hr/offers',
        scope: { organizationId: data.organizationId, people: pending },
        values: filled({
          number: text(data.offerNumber), candidate: text(data.candidateName), position: text(data.designation), department: text(data.departmentName), project: text(data.projectName), location: text(data.location),
          requirement_no: text(data.requirementNumber), status: hrLabel(data.status), waiting_with: namesIn(pending, person), sent_on: day(data.sentAt), valid_until: until,
          days_left: data.status === 'SENT' || data.status === 'VIEWED' ? daysLeft(until, today) : null, answered_on: day(data.respondedAt), joining_date: day(data.joiningDate),
        }),
      };
    });
  },
  visible(viewer) {
    if (!hrOpen(viewer)) return () => false;
    const register = hrPage(viewer, 'Offers');
    return companyRows(viewer, () => register);
  },
};

const joinings: DataSource = {
  id: 'joinings',
  module: HR,
  title: 'Joinings',
  about: 'Selected candidates due to join, and those who have: joining date, position, project and status. Use for "who is joining this month", "has <name> joined".',
  name: 'candidate',
  fields: [
    { key: 'number', label: 'Joining number', type: 'text' },
    { key: 'candidate', label: 'Candidate', type: 'text' },
    { key: 'position', label: 'Position', type: 'text' },
    { key: 'department', label: 'Department', type: 'text' },
    { key: 'project', label: 'Project', type: 'text' },
    { key: 'location', label: 'Location', type: 'text' },
    { key: 'reporting_to', label: 'Reporting to', type: 'text' },
    { key: 'requirement_no', label: 'Requirement number', type: 'text' },
    { key: 'status', label: 'Status', type: 'text', values: JOINING_STATUSES.map(hrStatusLabel) },
    { key: 'joining_date', label: 'Planned joining date', type: 'date', about: 'The revised date when it was postponed' },
    { ...DAYS_LEFT, about: 'Days to the planned date until they join; negative when it has passed' },
    { key: 'joined_on', label: 'Joined on', type: 'date' },
    { key: 'employee_code', label: 'Employee code', type: 'text', about: 'Given on joining' },
  ],
  brief: ['candidate', 'position', 'department', 'project', 'status', 'joining_date', 'days_left', 'joined_on'],
  open: hrOpen,
  async load(read, today) {
    const docs = await read.all('joiningRecords', [
      'organizationId', 'joiningNumber', 'candidateName', 'designation', 'departmentName', 'projectName', 'location', 'reportingToName', 'requirementNumber', 'status', 'plannedJoiningDate', 'revisedJoiningDate', 'actualJoiningDate', 'employeeCode', 'isDeleted',
    ]);
    return docs.filter(kept).map(({ id, data }) => {
      const date = day(data.revisedJoiningDate) ?? day(data.plannedJoiningDate);
      const over = ['JOINED', 'NOT_JOINED', 'OFFER_CANCELLED'].includes(text(data.status) ?? '');
      return {
        id,
        href: '/hr/joining',
        scope: { organizationId: data.organizationId, people: [] },
        values: filled({
          number: text(data.joiningNumber), candidate: text(data.candidateName), position: text(data.designation), department: text(data.departmentName), project: text(data.projectName), location: text(data.location),
          reporting_to: text(data.reportingToName), requirement_no: text(data.requirementNumber), status: hrLabel(data.status), joining_date: date, days_left: over ? null : daysLeft(date, today),
          joined_on: day(data.actualJoiningDate), employee_code: text(data.employeeCode),
        }),
      };
    });
  },
  visible(viewer) {
    if (!hrOpen(viewer)) return () => false;
    // Pre-Joining is the same list, opened for its documents.
    const register = hrPage(viewer, 'Joining') || hrPage(viewer, 'Pre-Joining');
    return companyRows(viewer, () => register);
  },
};

/* ── Tour & Travel ───────────────────────────────────────────────────────────────────────────── */

// The rules leave these collections to anybody signed in, so the screens decide: My Travel shows a person
// their own tours, advances and claims with no more than View Module; the registers ask for their page.
const TT = 'Tour, Travel & Expense';
const ttOpen = (viewer: DataViewer) => viewer.can('View Module', TT);
const ttMay = (viewer: DataViewer, action: string, page: string) => viewer.can(action, `${TT}.${page}`);
const ttLabel = (status: unknown) => text(travelStatusLabel(text(status) ?? ''));

const tourRequests: DataSource = {
  id: 'tour_requests',
  module: TT,
  title: 'Tour requests',
  about: 'Each official tour: who travels, where, when, the estimate, and where its approval stands. Its money is in tour_advances and tour_claims, by tour_no.',
  name: 'number',
  fields: [
    { key: 'number', label: 'Tour number', type: 'text' },
    { key: 'traveller', label: 'Traveller', type: 'text' },
    { key: 'department', label: 'Department', type: 'text' },
    { key: 'project', label: 'Project', type: 'text' },
    { key: 'tour_type', label: 'Tour type', type: 'text', values: TOUR_TYPES },
    { key: 'purpose', label: 'Purpose', type: 'text' },
    { key: 'places', label: 'Places', type: 'list', about: 'The cities in order, from the start' },
    { key: 'departure', label: 'Departure', type: 'date' },
    { key: 'return', label: 'Return', type: 'date' },
    { ...DAYS_LEFT, about: 'Days to the departure; negative once it has passed' },
    { key: 'days', label: 'Days on tour', type: 'number' },
    { key: 'estimate', label: 'Estimated cost', type: 'money' },
    { key: 'approved_amount', label: 'Approved amount', type: 'money', about: 'Only when an approver changed the estimate' },
    { key: 'advance_asked', label: 'Advance asked for', type: 'money' },
    { key: 'status', label: 'Status', type: 'text', values: TOUR_STATUSES.map(travelStatusLabel) },
    { key: 'open', label: 'Not yet closed', type: 'yesno', about: 'False for drafts and for closed, rejected or cancelled tours' },
    { key: 'step', label: 'Approval step now', type: 'text' },
    { key: 'waiting_with', label: 'Approval waiting with', type: 'list' },
    { key: 'claim_raised', label: 'Expense claim raised', type: 'yesno' },
    { key: 'requested_on', label: 'Requested on', type: 'date' },
  ],
  brief: ['number', 'traveller', 'project', 'places', 'departure', 'return', 'estimate', 'status', 'waiting_with'],
  open: ttOpen,
  async load(read, today) {
    const [docs, person] = await Promise.all([
      read.all('travelRequests', [
        'organizationId', 'referenceNumber', 'employeeUserId', 'employeeName', 'departmentName', 'projectName', 'tourType', 'purpose', 'itinerary', 'departureDate', 'returnDate', 'durationDays', 'estimate.total',
        'approvedAmount', 'advanceRequestedAmount', 'status', 'approvalStages', 'currentStageIndex', 'currentApprovers', 'claimId', 'requestDate', 'createdBy', 'deleted',
      ]),
      namesOf(read, 'users'),
    ]);
    return docs.filter(({ data }) => data.deleted !== true).map(({ id, data }) => {
      const status = text(data.status) ?? '';
      const pending = status === 'SUBMITTED' || status === 'UNDER_APPROVAL';
      const departure = day(data.departureDate);
      const legs = Array.isArray(data.itinerary) ? data.itinerary : [];
      const places = [at(legs[0], 'fromCity'), ...legs.map((leg) => at(leg, 'toCity'))].flatMap((city) => text(city) ?? []);
      const stages = Array.isArray(data.approvalStages) ? data.approvalStages : [];
      return {
        id,
        href: `/tour-travel/requests/${id}`,
        scope: { organizationId: data.organizationId, people: [data.employeeUserId, data.createdBy, ...list(data.currentApprovers)] },
        values: filled({
          number: text(data.referenceNumber), traveller: text(data.employeeName), department: text(data.departmentName), project: text(data.projectName), tour_type: text(data.tourType), purpose: text(data.purpose),
          places, departure, return: day(data.returnDate), days_left: daysLeft(departure, today), days: num(data.durationDays), estimate: num(at(data, 'estimate.total')), approved_amount: num(data.approvedAmount),
          advance_asked: num(data.advanceRequestedAmount), status: ttLabel(status), open: status !== 'DRAFT' && !TERMINAL_TOUR_STATUSES.includes(status as TourStatus),
          step: pending ? text(at(stages[num(data.currentStageIndex) ?? 0], 'stageName')) : null, waiting_with: pending ? namesIn(data.currentApprovers, person) : [],
          claim_raised: text(data.claimId) !== null, requested_on: day(data.requestDate),
        }),
      };
    });
  },
  visible(viewer) {
    if (!ttOpen(viewer)) return () => false;
    const register = ttMay(viewer, 'View', 'Tour Requests') && ttMay(viewer, 'View All', 'Tour Requests');
    return companyRows(viewer, () => register);
  },
};

const tourAdvances: DataSource = {
  id: 'tour_advances',
  module: TT,
  title: 'Travel advances',
  about: 'Money advanced to an employee for a tour, how much a claim has settled, and what is still unsettled. Use for "unsettled advances", "advance outstanding with <person>".',
  name: 'number',
  fields: [
    { key: 'number', label: 'Advance number', type: 'text' },
    { key: 'tour_no', label: 'Tour number', type: 'text' },
    { key: 'employee', label: 'Employee', type: 'text' },
    { key: 'project', label: 'Project', type: 'text' },
    { key: 'requested', label: 'Requested', type: 'money' },
    { key: 'approved', label: 'Approved', type: 'money' },
    { key: 'paid', label: 'Paid', type: 'money' },
    { key: 'settled', label: 'Settled by claims', type: 'money' },
    { key: 'unsettled', label: 'Unsettled', type: 'money', about: 'Paid to the employee and not yet accounted for' },
    { key: 'paid_on', label: 'Paid on', type: 'date' },
    { key: 'days_held', label: 'Days since paid', type: 'number', about: 'Only while something is unsettled' },
    { key: 'status', label: 'Status', type: 'text', values: ADVANCE_STATUSES.map(travelStatusLabel) },
    { key: 'requested_on', label: 'Requested on', type: 'date' },
  ],
  brief: ['number', 'tour_no', 'employee', 'project', 'paid', 'unsettled', 'paid_on', 'days_held', 'status'],
  open: ttOpen,
  async load(read, today) {
    const docs = await read.all('travelAdvances', [
      'organizationId', 'referenceNumber', 'travelRequestNumber', 'employeeUserId', 'employeeName', 'projectName', 'requestedAmount', 'approvedAmount', 'paidAmount', 'settledAmount', 'paidOn', 'status', 'requestedAt',
    ]);
    return docs.map(({ id, data }) => {
      const unsettled = Math.max(0, num((num(data.paidAmount) ?? 0) - (num(data.settledAmount) ?? 0)) ?? 0);
      const paidOn = day(data.paidOn);
      return {
        id,
        href: '/tour-travel/advances',
        scope: { organizationId: data.organizationId, people: [data.employeeUserId] },
        values: filled({
          number: text(data.referenceNumber), tour_no: text(data.travelRequestNumber), employee: text(data.employeeName), project: text(data.projectName), requested: num(data.requestedAmount), approved: num(data.approvedAmount),
          paid: num(data.paidAmount), settled: num(data.settledAmount), unsettled, paid_on: paidOn, days_held: unsettled > 0 && paidOn ? 0 - daysLeft(paidOn, today)! : null, status: ttLabel(data.status), requested_on: day(data.requestedAt),
        }),
      };
    });
  },
  visible(viewer) {
    if (!ttOpen(viewer)) return () => false;
    const register = ttMay(viewer, 'View', 'Advances');
    return companyRows(viewer, () => register);
  },
};

const tourClaims: DataSource = {
  id: 'tour_claims',
  module: TT,
  title: 'Travel expense claims',
  about: 'What an employee claimed after a tour, what was approved, and what is still to be paid to them or recovered from them. Use for "status of my travel claim", "claims pending", "reimbursement due".',
  name: 'number',
  fields: [
    { key: 'number', label: 'Claim number', type: 'text' },
    { key: 'tour_no', label: 'Tour number', type: 'text' },
    { key: 'employee', label: 'Employee', type: 'text' },
    { key: 'department', label: 'Department', type: 'text' },
    { key: 'project', label: 'Project', type: 'text' },
    { key: 'claim_date', label: 'Claim date', type: 'date' },
    { key: 'claimed', label: 'Claimed', type: 'money' },
    { key: 'approved', label: 'Approved', type: 'money' },
    { key: 'disallowed', label: 'Disallowed', type: 'money' },
    { key: 'paid_by_company', label: 'Already paid by the company', type: 'money' },
    { key: 'advance_taken', label: 'Advance taken', type: 'money' },
    { key: 'to_pay', label: 'Still to pay to the employee', type: 'money', about: 'Known once the claim is approved' },
    { key: 'to_recover', label: 'To recover from the employee', type: 'money', about: 'Known once the claim is approved, before anything recovered in part' },
    { key: 'status', label: 'Status', type: 'text', values: CLAIM_STATUSES.map(travelStatusLabel) },
    { key: 'open', label: 'Not yet settled', type: 'yesno', about: 'False when paid, settled or rejected' },
    { key: 'waiting_with', label: 'Waiting with', type: 'text' },
    { key: 'submitted_on', label: 'Submitted on', type: 'date' },
    { key: 'approved_on', label: 'Approved on', type: 'date' },
  ],
  brief: ['number', 'tour_no', 'employee', 'claim_date', 'claimed', 'approved', 'to_pay', 'to_recover', 'status', 'waiting_with'],
  open: ttOpen,
  async load(read) {
    const [docs, person] = await Promise.all([
      read.all('travelClaims', [
        'organizationId', 'referenceNumber', 'travelRequestNumber', 'employeeUserId', 'employeeName', 'departmentName', 'projectName', 'claimDate', 'totalClaimed', 'totalApproved', 'totalDisallowed', 'companyPaid', 'advancePaid',
        'netPayable', 'netRecoverable', 'status', 'reportingManagerId', 'submittedAt', 'approvedAt',
      ]),
      namesOf(read, 'users'),
    ]);
    return docs.map(({ id, data }) => {
      const status = text(data.status) ?? '';
      const over = ['PAID', 'SETTLED', 'REJECTED'].includes(status);
      const decided = ['APPROVED', 'PAYMENT_PENDING', 'RECOVERY_PENDING'].includes(status);
      const review = status === 'MANAGER_REVIEW';
      return {
        id,
        href: `/tour-travel/claims/${id}`,
        scope: { organizationId: data.organizationId, people: [data.employeeUserId], manager: data.reportingManagerId, review },
        values: filled({
          number: text(data.referenceNumber), tour_no: text(data.travelRequestNumber), employee: text(data.employeeName), department: text(data.departmentName), project: text(data.projectName), claim_date: day(data.claimDate),
          claimed: num(data.totalClaimed), approved: num(data.totalApproved), disallowed: num(data.totalDisallowed), paid_by_company: num(data.companyPaid), advance_taken: num(data.advancePaid),
          to_pay: over ? 0 : decided ? num(data.netPayable) : null, to_recover: over ? 0 : decided ? num(data.netRecoverable) : null, status: ttLabel(status), open: !over,
          waiting_with: review ? person(data.reportingManagerId) ?? 'Reporting manager' : status === 'FINANCE_REVIEW' ? 'Finance' : status === 'DRAFT' || status === 'CORRECTION_REQUIRED' ? text(data.employeeName) : null,
          submitted_on: day(data.submittedAt), approved_on: day(data.approvedAt),
        }),
      };
    });
  },
  visible(viewer) {
    if (!ttOpen(viewer)) return () => false;
    const page = ttMay(viewer, 'View', 'Claims');
    const register = page && (ttMay(viewer, 'View All', 'Claims') || ttMay(viewer, 'Verify', 'Claims'));
    // Their reporting manager: on the register, and in the Approvals inbox while it is theirs to review.
    const inbox = ttMay(viewer, 'View', 'Approvals');
    return companyRows(viewer, ({ scope }) => register || (scope.manager === viewer.userId && (page || (inbox && scope.review === true))));
  },
};

/* ── Employees ───────────────────────────────────────────────────────────────────────────────── */

const STANDING = ['Working', 'Left', 'Not known'];

const employeeDirectory: DataSource = {
  id: 'employee_directory',
  module: 'Employee',
  title: 'Employee directory',
  about: 'Everybody on the employee roll: code, designation, department, location, reporting manager, and whether they still work here. Use for "who is <name>", "who reports to <name>", "how many people in <department>". Holds no contact, pay or personal details.',
  name: 'name',
  fields: [
    { key: 'name', label: 'Name', type: 'text' },
    { key: 'code', label: 'Employee code', type: 'text' },
    { key: 'designation', label: 'Designation', type: 'text' },
    { key: 'department', label: 'Department', type: 'text' },
    { key: 'location', label: 'Location', type: 'text' },
    { key: 'reporting_manager', label: 'Reporting manager', type: 'text' },
    { key: 'standing', label: 'Working or left', type: 'text', values: STANDING, about: 'Use Working for "how many people"; the roll keeps those who left' },
  ],
  brief: ['name', 'code', 'designation', 'department', 'location', 'reporting_manager', 'standing'],
  // The right the employee register and the reporting structure ask for, on the page and in their API.
  open: (viewer) => viewer.can('View', 'Settings.Employee Management'),
  async load(read) {
    const fields = ['employeeId', 'employeeNo', 'name', 'designation', 'department', 'location', 'employmentState', 'exitDate', 'leavingDate', 'dateOfJoin', 'reportingManagerEmployeeId', 'reportingManagerName'];
    const [mirror, roster] = await Promise.all([read.all('employees', fields), read.all('greythrCurrentRoster', fields)]);
    const keyOf = ({ id, data }: RawDoc) => text(data.employeeId) ?? id;
    const current = new Map(roster.flatMap((doc) => [[keyOf(doc), doc.data], [`no ${text(doc.data.employeeNo)}`, doc.data]] as const));
    const liveOf = (doc: RawDoc) => current.get(keyOf(doc)) ?? current.get(`no ${text(doc.data.employeeNo)}`);
    // `employees` also holds one pay row per person per month (`isEmployeeMasterRecord`): those carry no employee number.
    const master = mirror.filter(({ data }) => text(data.employeeNo) !== null);
    const known = new Set(master.flatMap((doc) => [keyOf(doc), `no ${text(doc.data.employeeNo)}`]));
    const joined = roster.filter((doc) => text(doc.data.employeeNo) !== null && !known.has(keyOf(doc)) && !known.has(`no ${text(doc.data.employeeNo)}`));
    const people = onePerPerson([...master, ...joined].map((doc) => {
      const live = liveOf(doc);
      const { employmentState } = overlayLiveRosterState(doc.data as Partial<SyncedEmployee>, live !== undefined);
      const own = (field: string) => text(live?.[field]) ?? text(doc.data[field]);
      return {
        id: keyOf(doc), name: own('name'), employeeNo: text(doc.data.employeeNo), designation: own('designation'), department: own('department'), location: own('location'),
        manager: text(doc.data.reportingManagerName), managerId: text(doc.data.reportingManagerEmployeeId), standing: isWorkingState(employmentState) ? 'Working' : hasExited(employmentState) ? 'Left' : 'Not known',
      };
    }));
    const nameOf = new Map(people.map((person) => [person.id, person.name]));
    return people.map((person) => ({
      id: person.id,
      href: `/employee/${encodeURIComponent(person.id)}`,
      scope: {},
      values: filled({
        name: person.name, code: person.employeeNo, designation: person.designation, department: person.department, location: person.location,
        reporting_manager: person.manager ?? (person.managerId ? nameOf.get(person.managerId) : null), standing: person.standing,
      }),
    }));
  },
  visible: () => () => true,
};

export const PEOPLE_SOURCES: readonly DataSource[] = [
  approvals, meetings, officeTasks, actionItems, decisions, requirements, candidates, interviews, offers, joinings, tourRequests, tourAdvances, tourClaims, employeeDirectory,
];
