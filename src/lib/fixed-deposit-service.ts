'use client';

/**
 * Everything that changes a fixed deposit. Each action is asked for, decided and finished here, and
 * goes the same way whether or not it needs approval: with approval off, asking does at once what an
 * approver would have done.
 */

import {
  collection,
  doc,
  getDoc,
  getDocs,
  query,
  runTransaction,
  setDoc,
  Timestamp,
  where,
  writeBatch,
  type DocumentReference,
  type Transaction,
} from 'firebase/firestore';
import { db } from '@/lib/firebase';
import {
  dateWindowProblem,
  isNamed,
  namesNobody,
  type BGPeople,
  type BGPlanStage,
} from '@/lib/bank-guarantee-config';
import {
  ACTIVE_ASSIGNMENT_STATUSES,
  CLOSED_FD_STATUSES,
  FD_COLLECTIONS,
  FD_PERMISSION_MODULE,
  FD_SETTINGS_PATH,
  RESERVED_ASSIGNMENT_STATUSES,
  addTenure,
  assignmentOutstanding,
  calculateAvailableAmount,
  calculateEligibleValue,
  calculateMaturity,
  daysBetween,
  deriveOperationalStatus,
  fdFigures,
  fdHeldBack,
  fdOpening,
  fdOrgCode,
  fdStatusLabel,
  fdToday,
  financialYearForDate,
  formatFdCurrency,
  sameBank,
  toDateInput,
  type FDApprovalRecord,
  type FDAssignment,
  type FDAuditEntry,
  type FDClosure,
  type FDInterestReceipt,
  type FDReleaseRequest,
  type FDRenewal,
  type FDReplacementRequest,
  type FixedDeposit,
} from '@/lib/fixed-deposit';
import {
  FD_DETAIL_FIELDS,
  FD_STEP_NAMES,
  assignmentFindings,
  fdApprovalPlan,
  fdChangeRule,
  needsApproval,
  normaliseFDSettings,
  type FDDocumentStep,
  type FDNoticeKey,
  type FDSettings,
  type FDStep,
} from '@/lib/fixed-deposit-config';
import { missingFDFields, type FDFormKey } from '@/lib/fixed-deposit-fields';
import { requestPushDelivery } from '@/lib/notifications';

export type FDActor = {
  userId: string;
  userName: string;
  role?: string;
  organizationId: string;
  organizationName?: string;
};

const round = (value: number) => Number(Number(value || 0).toFixed(2));
const now = () => Timestamp.now();
const isBoss = (actor: FDActor) => actor.role === 'Super Admin';
const HOLDING = [...ACTIVE_ASSIGNMENT_STATUSES, ...RESERVED_ASSIGNMENT_STATUSES];
const stamped = (actor: FDActor) => ({ updatedBy: actor.userId, updatedByName: actor.userName, updatedAt: now() });
const at = (day: string, what: string) => {
  const date = new Date(`${day}T12:00:00`);
  if (!day || Number.isNaN(date.getTime())) throw new Error(`${what} is not a date.`);
  return Timestamp.fromDate(date);
};
const fdRef = (id: string) => doc(db, FD_COLLECTIONS.deposits, id);

function assertOrganization(organizationId: string, actor: FDActor) {
  if (organizationId !== actor.organizationId && !isBoss(actor))
    throw new Error('You cannot act on another organization’s fixed deposit.');
}
function assertFields(settings: FDSettings, form: FDFormKey, values: Record<string, unknown>, only?: readonly string[]) {
  const missing = missingFDFields(settings.fields, form, values, only);
  if (missing.length) throw new Error(`Fill in: ${missing.join(', ')}.`);
}
function assertWindow(settings: FDSettings, what: string, day: string) {
  const problem = dateWindowProblem(settings.data, what, day, fdToday());
  if (problem) throw new Error(problem);
}

/* ── settings ───────────────────────────────────────────────────────────────────────────────── */

export async function loadFDSettings(organizationId: string): Promise<FDSettings> {
  const snapshot = await getDoc(doc(db, ...FD_SETTINGS_PATH));
  return normaliseFDSettings(snapshot.data(), organizationId);
}

/** Changes these settings and leaves the rest, and records who changed which. */
export async function saveFDSettings(changes: Partial<FDSettings>, actor: FDActor) {
  const current = await loadFDSettings(actor.organizationId);
  // Written whole, not merged: a field put back to its standard must leave the stored document.
  await setDoc(doc(db, ...FD_SETTINGS_PATH), {
    ...current,
    ...changes,
    updatedBy: actor.userId,
    updatedByName: actor.userName,
    updatedAt: now(),
  });
  const keys = Object.keys(changes) as Array<keyof FDSettings>;
  const changed = keys.filter((key) => JSON.stringify(current[key]) !== JSON.stringify(changes[key]));
  if (!changed.length) return;
  await setDoc(doc(collection(db, FD_COLLECTIONS.audit)), {
    organizationId: actor.organizationId,
    module: FD_PERMISSION_MODULE,
    recordType: 'SETTINGS',
    recordId: 'fixedDeposit',
    action:
      changes.approvalRequired !== undefined && changes.approvalRequired !== current.approvalRequired
        ? changes.approvalRequired
          ? 'FD_APPROVAL_TURNED_ON'
          : 'FD_APPROVAL_TURNED_OFF'
        : 'SETTINGS_UPDATED',
    summary: `Fixed Deposit settings changed: ${changed.join(', ')}`,
    previousValue: Object.fromEntries(changed.map((key) => [key, current[key]])),
    newValue: Object.fromEntries(changed.map((key) => [key, changes[key]])),
    userId: actor.userId,
    userName: actor.userName,
    userRole: actor.role || '',
    page: '/fixed-deposit/settings',
    createdAt: now(),
  });
}

/* ── what every change writes ───────────────────────────────────────────────────────────────── */

function audit(
  transaction: Transaction,
  actor: FDActor,
  input: Omit<FDAuditEntry, 'id' | 'organizationId' | 'module' | 'userId' | 'userName' | 'userRole' | 'createdAt'>,
) {
  transaction.set(doc(collection(db, FD_COLLECTIONS.audit)), {
    organizationId: actor.organizationId,
    module: FD_PERMISSION_MODULE,
    ...input,
    userId: actor.userId,
    userName: actor.userName,
    userRole: actor.role || '',
    createdAt: now(),
  } satisfies Omit<FDAuditEntry, 'id'>);
}

/** Writes the notices with the change itself; gives their ids, for push once the change is saved. */
function notify(
  transaction: Transaction,
  actor: FDActor,
  settings: FDSettings,
  notice: { kind: FDNoticeKey; title: string; message: string; tell: BGPeople; link: string; recordId: string },
): string[] {
  if (!settings.data.notices[notice.kind]) return [];
  const write = (fields: Record<string, unknown>) => {
    const reference = doc(collection(db, FD_COLLECTIONS.notifications));
    transaction.set(reference, {
      organizationId: actor.organizationId,
      module: FD_PERMISSION_MODULE,
      title: notice.title,
      severity: 'INFO',
      recordId: notice.recordId,
      read: false,
      createdBy: actor.userId,
      createdAt: now(),
      ...fields,
    });
    return reference.id;
  };
  const people = [...new Set(notice.tell.userIds)].filter((id) => id && id !== actor.userId);
  return [
    ...people.map((userId) =>
      write({ userId, type: 'fixed_deposit', body: notice.message, itemId: notice.recordId, link: notice.link }),
    ),
    ...(notice.tell.roles.length
      ? [
          write({
            type: 'FIXED_DEPOSIT',
            message: notice.message,
            targetRoles: notice.tell.roles,
            pageUrl: notice.link,
            channels: ['IN_APP', 'DASHBOARD'],
            status: 'ACTIVE',
          }),
        ]
      : []),
  ];
}

/** Moves what a deposit has in use and on hold, and what is free and its status with them. */
function moveFd(
  transaction: Transaction,
  actor: FDActor,
  fd: FixedDeposit,
  by: { bg?: number; lc?: number; reserved?: number },
  more: Record<string, unknown> = {},
) {
  const eligible = fdFigures(fd).eligible;
  const plus = (value: number, change = 0) => Math.max(0, round(Number(value || 0) + change));
  const bgUtilizedAmount = plus(fd.bgUtilizedAmount, by.bg);
  const lcUtilizedAmount = plus(fd.lcUtilizedAmount, by.lc);
  const reservedAmount = plus(fd.reservedAmount, by.reserved);
  const next = {
    bgUtilizedAmount,
    lcUtilizedAmount,
    reservedAmount,
    eligibleValue: eligible,
    totalUtilizedAmount: round(bgUtilizedAmount + lcUtilizedAmount + reservedAmount),
    availableAmount: calculateAvailableAmount(eligible, bgUtilizedAmount, lcUtilizedAmount, reservedAmount),
  };
  transaction.update(fdRef(fd.id), {
    ...next,
    status: deriveOperationalStatus({ ...fd, ...next }),
    ...more,
    ...stamped(actor),
  });
}
const used = (assignment: Pick<FDAssignment, 'instrumentType'>, amount: number) =>
  assignment.instrumentType === 'BG' ? { bg: amount } : { lc: amount };
/** Back in force as its dates and what it holds say, after a renewal or closure that did not happen. */
const inForceAgain = (fd: FixedDeposit) => deriveOperationalStatus({ ...fd, status: 'ACTIVE' });

async function getFd(transaction: Transaction, id: string, actor: FDActor) {
  const snapshot = await transaction.get(fdRef(id));
  if (!snapshot.exists() || snapshot.data().isDeleted) throw new Error('The fixed deposit was not found.');
  const fd = { ...snapshot.data(), id: snapshot.id } as FixedDeposit;
  assertOrganization(fd.organizationId, actor);
  return fd;
}
async function getRecord<T>(transaction: Transaction, name: string, id: string, what: string, actor: FDActor) {
  const ref = doc(db, name, id);
  const snapshot = await transaction.get(ref);
  if (!snapshot.exists()) throw new Error(`${what} was not found.`);
  const record = { ...snapshot.data(), id: snapshot.id } as unknown as T & { organizationId: string };
  assertOrganization(record.organizationId, actor);
  return { ref, record };
}
const rowsOf = async <T>(name: string, field: string, value: string) =>
  (await getDocs(query(collection(db, name), where(field, '==', value)))).docs.map(
    (entry) => ({ ...entry.data(), id: entry.id }) as T,
  );

/** Refuses while a document this step needs is not on the deposit. */
async function assertDocuments(settings: FDSettings, step: FDDocumentStep, fdId: string) {
  const needed = settings.documents[step];
  if (!needed.length) return;
  const [fd, rows] = await Promise.all([
    getDoc(fdRef(fdId)),
    rowsOf<{ documentType: string; status?: string }>(FD_COLLECTIONS.documents, 'fdId', fdId),
  ]);
  const there = new Set(rows.filter((row) => row.status !== 'ARCHIVED').map((row) => row.documentType));
  if (fd.data()?.fdReceiptUrl) there.add('FD_RECEIPT');
  if (fd.data()?.bankAdviceUrl) there.add('BANK_DEBIT_ADVICE');
  const missing = needed.filter((type) => !there.has(type));
  if (missing.length) throw new Error(`Add to the FD's documents first: ${missing.map(fdStatusLabel).join(', ')}.`);
}

/* ── approval ───────────────────────────────────────────────────────────────────────────────── */

/** Who to tell about a stage: the people it names, or the role it is routed to. */
const stagePeople = (stage: BGPlanStage): BGPeople =>
  namesNobody(stage.approvers) && stage.routeRole ? { userIds: [], roles: [stage.routeRole] } : stage.approvers;

type Asked = {
  step: FDStep;
  recordId: string;
  organizationId: string;
  fdId: string;
  amount: number;
  /** What is asked for, in words: it is all the approvals list shows. */
  summary: string;
  by: { userId: string; userName: string };
};
/** Puts a request before one stage of its plan. */
function raise(
  transaction: Transaction,
  actor: FDActor,
  settings: FDSettings,
  asked: Asked,
  plan: BGPlanStage[],
  index = 0,
): { approvalId: string; told: string[] } {
  const stage = plan[index];
  const who = stagePeople(stage);
  const reference = doc(collection(db, FD_COLLECTIONS.approvals));
  transaction.set(reference, {
    organizationId: asked.organizationId,
    module: FD_PERMISSION_MODULE,
    recordType: asked.step,
    recordId: asked.recordId,
    fdId: asked.fdId,
    amount: asked.amount,
    summary: asked.summary,
    requiredRole: who.roles[0] || '',
    approvers: stage.approvers,
    stage: stage.name,
    plan,
    stageIndex: index,
    requestedBy: asked.by.userId,
    requestedByName: asked.by.userName,
    requestedAt: now(),
    status: 'PENDING',
  } satisfies Omit<FDApprovalRecord, 'id'>);
  const told = notify(transaction, actor, settings, {
    kind: 'waiting',
    title: `FD approval: ${FD_STEP_NAMES[asked.step]}`,
    message: asked.summary,
    tell: who,
    link: '/fixed-deposit/approvals',
    recordId: asked.recordId,
  });
  return { approvalId: reference.id, told };
}

/** A request being decided: what it is, and what a yes and a no write. All its reads are done. */
interface Opened {
  ref: DocumentReference;
  organizationId: string;
  fdId: string;
  fdNumber: string;
  amount: number;
  exception: boolean;
  summary: string;
  createdBy: string;
  createdByName: string;
  approvalId?: string;
  approve: (comments: string) => void;
  refuse: (outcome: 'REJECTED' | 'RETURNED' | 'CANCELLED', comments: string) => void;
}
const joined = (...notes: Array<string | undefined>) => notes.filter(Boolean).join('\n');
const notWaiting = (what: string) => new Error(`${what} is no longer waiting. Refresh the page.`);

const OPEN: Record<
  FDStep,
  (transaction: Transaction, id: string, actor: FDActor, withdrawing: boolean) => Promise<Opened>
> = {
  FD: async (transaction, id, actor) => {
    const fd = await getFd(transaction, id, actor);
    if (fd.approvalStatus !== 'PENDING') throw notWaiting('This FD');
    return {
      ...fd,
      ref: fdRef(id),
      fdId: fd.id,
      amount: fd.principalAmount,
      exception: false,
      summary: fdSummary(fd),
      approve: (comments) => activate(transaction, actor, fd, true, comments),
      refuse: (outcome, comments) =>
        transaction.update(fdRef(id), {
          status: 'DRAFT',
          approvalStatus: outcome === 'CANCELLED' ? 'DRAFT' : outcome,
          approvalComments: comments,
          approvalId: '',
          workflowStage: 'DRAFT',
          ...stamped(actor),
        }),
    };
  },
  ASSIGNMENT: async (transaction, id, actor) => {
    const { ref, record } = await getRecord<FDAssignment>(transaction, FD_COLLECTIONS.assignments, id, 'The assignment', actor);
    if (!RESERVED_ASSIGNMENT_STATUSES.includes(record.status)) throw notWaiting('This assignment');
    const fd = await getFd(transaction, record.fdId, actor);
    const amount = assignmentOutstanding(record);
    const hold = (status: 'CONVERTED' | 'CANCELLED', remarks: string) => {
      if (record.reservationId)
        transaction.set(
          doc(db, FD_COLLECTIONS.reservations, record.reservationId),
          { status, releasedAt: now(), releasedBy: actor.userId, remarks },
          { merge: true },
        );
    };
    return {
      ...record,
      ref,
      amount,
      exception: Boolean(record.exceptionApproved),
      summary: assignmentSummary(record),
      approve: (comments) => {
        if (!fdFigures(fd).inForce) throw new Error(`FD ${fd.fdNumber} cannot be used now: ${(fdHeldBack(fd) ?? 'not active').toLowerCase()}.`);
        transaction.update(ref, { status: 'ACTIVE', approvalId: '', remarks: joined(record.remarks, comments), ...stamped(actor) });
        moveFd(transaction, actor, fd, { ...used(record, amount), reserved: -amount });
        hold('CONVERTED', record.remarks || '');
      },
      refuse: (outcome, comments) => {
        transaction.update(ref, {
          status: outcome === 'REJECTED' ? 'REJECTED' : 'CANCELLED',
          activeAmount: 0,
          approvalId: '',
          remarks: joined(record.remarks, comments),
          ...stamped(actor),
        });
        moveFd(transaction, actor, fd, { reserved: -amount });
        hold('CANCELLED', comments);
      },
    };
  },
  RELEASE: async (transaction, id, actor) => {
    const { ref, record } = await getRecord<FDReleaseRequest>(transaction, FD_COLLECTIONS.releases, id, 'The release', actor);
    if (!['PENDING_APPROVAL', 'REQUESTED'].includes(record.status)) throw notWaiting('This release');
    const { record: assignment } = await getRecord<FDAssignment>(transaction, FD_COLLECTIONS.assignments, record.assignmentId, 'The assignment', actor);
    // By the assignment, not the request: a renewal since then moved it to another FD.
    const fd = await getFd(transaction, assignment.fdId, actor);
    return {
      ...record,
      ref,
      amount: record.releaseAmount,
      exception: record.authorizedOverride,
      summary: releaseSummary(record),
      approve: (comments) => {
        applyRelease(transaction, actor, fd, assignment, record, comments);
        transaction.update(ref, { status: 'COMPLETED', approvedBy: actor.userId, approvedByName: actor.userName, approvedAt: now(), comments });
      },
      refuse: (outcome, comments) =>
        transaction.update(ref, { status: outcome === 'REJECTED' ? 'REJECTED' : 'CANCELLED', approvedBy: actor.userId, approvedByName: actor.userName, approvedAt: now(), comments }),
    };
  },
  RENEWAL: async (transaction, id, actor, withdrawing) => {
    const { ref, record } = await getRecord<FDRenewal>(transaction, FD_COLLECTIONS.renewals, id, 'The renewal', actor);
    if (!(withdrawing ? ['PENDING_APPROVAL', 'REQUESTED', 'SUBMITTED_TO_BANK'] : ['PENDING_APPROVAL', 'REQUESTED']).includes(record.status)) throw notWaiting('This renewal');
    const fd = await getFd(transaction, record.oldFdId, actor);
    return {
      ...record,
      ref,
      fdId: record.oldFdId,
      fdNumber: record.oldFdNumber,
      amount: record.renewalPrincipalAmount,
      exception: false,
      summary: renewalSummary(record),
      approve: (comments) => {
        transaction.update(ref, { status: 'SUBMITTED_TO_BANK', bankSubmissionDate: now(), approvedBy: actor.userId, approvedByName: actor.userName, approvedAt: now(), remarks: joined(record.remarks, comments) });
        transaction.update(fdRef(fd.id), { renewalStatus: 'SUBMITTED_TO_BANK', ...stamped(actor) });
      },
      refuse: (outcome, comments) => {
        const status = outcome === 'REJECTED' ? 'REJECTED' : 'CANCELLED';
        transaction.update(ref, { status, remarks: joined(record.remarks, comments) });
        transaction.update(fdRef(fd.id), { renewalStatus: status, status: inForceAgain(fd), ...stamped(actor) });
      },
    };
  },
  CLOSURE: async (transaction, id, actor, withdrawing) => {
    const { ref, record } = await getRecord<FDClosure>(transaction, FD_COLLECTIONS.closures, id, 'The closure', actor);
    if (!(withdrawing ? ['PENDING_APPROVAL', 'REQUESTED', ...AT_BANK] : ['PENDING_APPROVAL', 'REQUESTED']).includes(record.status)) throw notWaiting('This closure');
    const fd = await getFd(transaction, record.fdId, actor);
    return {
      ...record,
      ref,
      amount: record.principalAmount,
      exception: record.closureType === 'PREMATURE',
      summary: closureSummary(record),
      approve: (comments) => {
        assertUnused(fd);
        transaction.update(ref, { status: 'SUBMITTED_TO_BANK', approvedBy: actor.userId, approvedByName: actor.userName, approvedAt: now(), approvalNote: comments });
        transaction.update(fdRef(fd.id), { closureStatus: 'SUBMITTED_TO_BANK', ...stamped(actor) });
      },
      refuse: (outcome, comments) => {
        const status = outcome === 'REJECTED' ? 'REJECTED' : 'CANCELLED';
        transaction.update(ref, { status, approvalNote: comments });
        transaction.update(fdRef(fd.id), { closureStatus: status, status: inForceAgain(fd), ...stamped(actor) });
      },
    };
  },
  REPLACEMENT: async (transaction, id, actor, withdrawing) => {
    const { ref, record } = await getRecord<FDReplacementRequest>(transaction, FD_COLLECTIONS.replacements, id, 'The replacement', actor);
    if (!(withdrawing ? ['PENDING_APPROVAL', 'REQUESTED', 'APPROVED'] : ['PENDING_APPROVAL', 'REQUESTED']).includes(record.status)) throw notWaiting('This replacement');
    return {
      ...record,
      ref,
      fdId: record.oldFdId,
      fdNumber: record.oldFdNumber,
      amount: record.replacementAmount,
      exception: Boolean(record.exceptionReason),
      summary: replacementSummary(record),
      approve: () => transaction.update(ref, { status: 'APPROVED', approvedBy: actor.userId, approvedAt: now(), updatedAt: now() }),
      refuse: (outcome) => transaction.update(ref, { status: outcome === 'REJECTED' ? 'REJECTED' : 'CANCELLED', updatedAt: now() }),
    };
  },
};

export type FDDecision = 'APPROVE' | 'RETURN' | 'REJECT' | 'WITHDRAW';
const OUTCOME = { RETURN: 'RETURNED', REJECT: 'REJECTED', WITHDRAW: 'CANCELLED' } as const;

/** Decides one request at the stage it stands at. "NEXT": approved there, and gone on to the next. */
export async function decideFDRequest(
  step: FDStep,
  id: string,
  action: FDDecision,
  comments: string,
  actor: FDActor,
  {
    forOthers = false,
    approvalId,
  }: {
    /** Withdrawing for somebody else: for those who may finish such requests. */
    forOthers?: boolean;
    /** The approval the person was looking at: a yes to one stage must not count for the next. */
    approvalId?: string;
  } = {},
): Promise<'NEXT' | 'DONE'> {
  if (['RETURN', 'REJECT'].includes(action) && !comments.trim()) throw new Error('Give a reason.');
  const settings = await loadFDSettings(actor.organizationId);
  if (step === 'FD' && action === 'APPROVE') await assertDocuments(settings, 'activate', id);
  let told: string[] = [];
  let backing = '';
  const done = await runTransaction(db, async (transaction) => {
    told = [];
    backing = '';
    const opened = await OPEN[step](transaction, id, actor, action === 'WITHDRAW');
    if (approvalId && opened.approvalId !== approvalId) throw new Error('This has moved on since you opened it. Refresh the page.');
    const approvalRef = opened.approvalId ? doc(db, FD_COLLECTIONS.approvals, opened.approvalId) : null;
    const snapshot = approvalRef ? await transaction.get(approvalRef) : null;
    const waiting = snapshot?.exists() ? (snapshot.data() as FDApprovalRecord) : null;
    const plan = waiting?.plan?.length ? waiting.plan : fdApprovalPlan(settings, opened.amount, opened.exception);
    const index = Math.min(Number(waiting?.stageIndex || 0), plan.length - 1);
    const stage = plan[index];
    // A draft may be typed in by one person and sent by another: both have asked.
    const by = { userId: waiting?.requestedBy || opened.createdBy, userName: waiting?.requestedByName || opened.createdByName };
    const own = [opened.createdBy, by.userId].includes(actor.userId);
    if (action === 'WITHDRAW') {
      if (!own && !forOthers && !isBoss(actor)) throw new Error('Only the person who asked for it can withdraw it.');
    } else if (!isBoss(actor) && (waiting || needsApproval(settings, step))) {
      // An amount only set aside, with approval off, waits for nobody: whoever may assign puts it to use.
      if (own && !settings.allowSelfApproval) throw new Error('You cannot decide your own request.');
      if (!isNamed(stage.approvers, actor)) throw new Error(`This waits for ${stage.name}, and you are not one of its approvers.`);
    }
    const page = `/fixed-deposit/${opened.fdId}`;
    const settle = (status: FDApprovalRecord['status']) => {
      if (approvalRef && waiting?.status === 'PENDING')
        transaction.update(approvalRef, { status, decidedBy: actor.userId, decidedByName: actor.userName, decidedAt: now(), comments });
    };
    if (action === 'APPROVE' && waiting && index < plan.length - 1) {
      settle('APPROVED');
      const next = raise(
        transaction,
        actor,
        settings,
        { step, recordId: id, organizationId: opened.organizationId, fdId: opened.fdId, amount: opened.amount, summary: opened.summary, by },
        plan,
        index + 1,
      );
      told = next.told;
      transaction.update(opened.ref, { approvalId: next.approvalId });
      audit(transaction, actor, { recordType: step, recordId: id, fdId: opened.fdId, action: `${step}_STAGE_APPROVED`, summary: `${opened.summary}: ${stage.name} given`, reason: comments, page });
      return 'NEXT' as const;
    }
    settle(action === 'APPROVE' ? 'APPROVED' : OUTCOME[action]);
    if (action === 'APPROVE') {
      opened.approve(comments);
      if (step === 'ASSIGNMENT') backing = (opened as unknown as FDAssignment).instrumentType === 'BG' ? (opened as unknown as FDAssignment).instrumentId : '';
    } else opened.refuse(OUTCOME[action], comments);
    const said = action === 'APPROVE' ? 'approved' : action === 'RETURN' ? 'sent back' : action === 'REJECT' ? 'refused' : 'withdrawn';
    audit(transaction, actor, { recordType: step, recordId: id, fdId: opened.fdId, action: `${step}_${action}`, summary: `${opened.summary}: ${said}`, reason: comments, page });
    if (action !== 'WITHDRAW')
      told = notify(transaction, actor, settings, {
        kind: 'decided',
        title: `FD ${FD_STEP_NAMES[step].replace('New FD', 'request').toLowerCase()} ${said}`,
        message: comments.trim() ? `${opened.summary}. ${comments.trim()}` : opened.summary,
        tell: { userIds: [by.userId], roles: [] },
        link: page,
        recordId: id,
      });
    return 'DONE' as const;
  });
  await requestPushDelivery(told);
  if (backing) await linkMarginToBg(backing, actor);
  return done;
}

/* ── a deposit ──────────────────────────────────────────────────────────────────────────────── */

/** The form's values, with what the chosen bank account and project are called. */
export interface FDInput {
  fdType: string;
  bankId: string;
  bankName: string;
  branchName?: string;
  ifsc?: string;
  accountNumber?: string;
  fdNumber: string;
  holderName: string;
  holderType: string;
  jointHolderName: string;
  nomineeName: string;
  pan: string;
  beneficialOwner: string;
  projectId: string;
  projectName?: string;
  purpose: string;
  sourceOfFunds: string;
  principalAmount: number;
  currency: string;
  valueDate: string;
  tenureMonths: number;
  tenureDays: number;
  maturityDate: string;
  interestRate: number;
  interestCalculationMethod: string;
  interestPaymentFrequency: string;
  /** Only when the bank gives it. */
  maturityAmount: number;
  eligibleMarginPercentage: number;
  prematureClosurePenalty: number;
  autoRenewal: boolean;
  lienMarked: boolean;
  lienHolder: string;
  lienDate: string;
  lienAmount: number;
  lienPurpose: string;
  bankConfirmationReference: string;
  remarks: string;
}

/** Interest, TDS and the amount at maturity, from the days the deposit really runs. */
export function fdProjection(
  input: Pick<FDInput, 'principalAmount' | 'interestRate' | 'valueDate' | 'maturityDate' | 'tenureMonths' | 'tenureDays' | 'interestCalculationMethod' | 'interestPaymentFrequency' | 'maturityAmount'>,
  tdsPercentage: number,
) {
  const months = Number(input.tenureMonths || 0);
  // Whole months count as months; anything else by its days.
  const byMonths = months > 0 && !input.tenureDays && addTenure(input.valueDate, months) === input.maturityDate;
  const days = input.valueDate && input.maturityDate ? daysBetween(input.valueDate, input.maturityDate) : 0;
  return calculateMaturity({
    principal: input.principalAmount,
    annualRate: input.interestRate,
    ...(byMonths ? { tenureMonths: months } : { tenureDays: Math.max(0, days) }),
    method: input.interestCalculationMethod,
    frequency: input.interestPaymentFrequency,
    manualMaturityAmount: input.maturityAmount,
    tdsPercentage,
  });
}

const fdSummary = (fd: Pick<FixedDeposit, 'fdNumber' | 'bankName' | 'principalAmount' | 'currency'>) =>
  `FD ${fd.fdNumber}, ${fd.bankName}, ${formatFdCurrency(fd.principalAmount, fd.currency || 'INR')}`;
const uniqueRef = (organizationId: string, bankId: string, fdNumber: string) =>
  doc(db, 'fdUniqueKeys', `${organizationId}_${bankId}_${fdNumber.trim().toLowerCase()}`.replace(/[^A-Za-z0-9_-]/g, '_'));
const claimNumber = (transaction: Transaction, organizationId: string, bankId: string, fdNumber: string, fdId: string) =>
  transaction.set(uniqueRef(organizationId, bankId, fdNumber), { organizationId, bankId, fdNumber: fdNumber.trim(), fdId, released: false, createdAt: now() });
/** Refuses an FD number this bank already has here, under any of its accounts. */
async function assertNewNumber(organizationId: string, bank: { bankId: string; bankName: string }, fdNumber: string, except: string[] = []) {
  const there = (await rowsOf<FixedDeposit>(FD_COLLECTIONS.deposits, 'fdNumber', fdNumber.trim())).find(
    (fd) => fd.organizationId === organizationId && !fd.isDeleted && !except.includes(fd.id) && sameBank(fd, bank),
  );
  if (there) throw new Error(`FD ${fdNumber.trim()} of ${bank.bankName} is already in the register.`);
}

function assertDeposit(settings: FDSettings, input: FDInput) {
  assertFields(settings, 'deposit', { ...input });
  if (!(input.principalAmount > 0)) throw new Error('The principal amount must be more than zero.');
  if (daysBetween(input.valueDate, input.maturityDate) <= 0) throw new Error('The maturity date must be after the deposit date.');
  if (input.eligibleMarginPercentage < 0 || input.eligibleMarginPercentage > 100) throw new Error('What is usable as margin must be between 0 and 100%.');
}
/** The values as they are stored. */
function depositFields(settings: FDSettings, input: FDInput) {
  const eligibleValue = calculateEligibleValue(input.principalAmount, input.eligibleMarginPercentage);
  return {
    fdNumber: input.fdNumber.trim(),
    bankId: input.bankId,
    bankName: input.bankName,
    branchId: input.bankId,
    branchName: input.branchName || '',
    ifsc: input.ifsc || '',
    sourceAccountId: input.bankId,
    sourceAccountNumber: input.accountNumber || '',
    holderName: input.holderName.trim(),
    fdType: input.fdType,
    currency: input.currency || settings.defaultCurrency,
    principalAmount: round(input.principalAmount),
    interestRate: Number(input.interestRate || 0),
    interestCalculationMethod: input.interestCalculationMethod,
    interestPaymentFrequency: input.interestPaymentFrequency,
    tenureDays: Number(input.tenureDays || 0),
    tenureMonths: Number(input.tenureMonths || 0),
    creationDate: at(input.valueDate, 'The deposit date'),
    valueDate: at(input.valueDate, 'The deposit date'),
    maturityDate: at(input.maturityDate, 'The maturity date'),
    ...fdProjection(input, settings.tdsPercentage),
    eligibleMarginPercentage: input.eligibleMarginPercentage,
    eligibleValue,
    ...detailFields(input),
  };
}
const detailFields = (input: FDInput) => ({
  holderType: input.holderType || '',
  jointHolderName: input.jointHolderName.trim(),
  nomineeName: input.nomineeName.trim(),
  pan: input.pan.trim().toUpperCase(),
  beneficialOwner: input.beneficialOwner.trim(),
  projectId: input.projectId || '',
  projectName: input.projectId ? input.projectName || '' : '',
  purpose: input.purpose,
  sourceOfFunds: input.sourceOfFunds || '',
  autoRenewal: Boolean(input.autoRenewal),
  prematureClosurePenalty: Number(input.prematureClosurePenalty || 0),
  lienMarked: Boolean(input.lienMarked),
  lienHolder: input.lienHolder.trim(),
  lienDate: input.lienDate ? at(input.lienDate, 'The lien date') : null,
  lienAmount: round(input.lienAmount),
  lienPurpose: input.lienPurpose.trim(),
  bankConfirmationReference: input.bankConfirmationReference.trim(),
  remarks: input.remarks.trim(),
});

/** Adds a deposit as a draft. Its documents go on it next, and then it is submitted. */
export async function createFixedDeposit(input: FDInput, actor: FDActor) {
  const settings = await loadFDSettings(actor.organizationId);
  assertDeposit(settings, input);
  if (settings.data.dateWindow.applyToNew) assertWindow(settings, 'The deposit date', input.valueDate);
  await assertNewNumber(actor.organizationId, input, input.fdNumber);
  const financialYear = financialYearForDate(at(input.valueDate, 'The deposit date'));
  const counterRef = doc(db, 'fdCounters', `${actor.organizationId}_${financialYear}`.replace(/[^A-Za-z0-9_-]/g, '_'));
  const reference = doc(collection(db, FD_COLLECTIONS.deposits));
  return runTransaction(db, async (transaction) => {
    const counter = await transaction.get(counterRef);
    const taken = await transaction.get(uniqueRef(actor.organizationId, input.bankId, input.fdNumber));
    // The key of a deleted FD, or of one whose saving never finished, holds nothing.
    const holder = taken.exists() && !taken.data().released ? await transaction.get(fdRef(String(taken.data().fdId))) : null;
    if (holder?.exists() && !holder.data().isDeleted) throw new Error(`FD ${input.fdNumber.trim()} of ${input.bankName} is already in the register.`);
    const sequence = Number(counter.data()?.nextSequence || 1);
    const organizationName = actor.organizationName || 'Default Organization';
    const referenceNumber = `${settings.referencePrefix}/${fdOrgCode(organizationName)}/${financialYear}/${String(sequence).padStart(4, '0')}`;
    const fields = depositFields(settings, input);
    transaction.set(counterRef, { organizationId: actor.organizationId, financialYear, nextSequence: sequence + 1, updatedAt: now() }, { merge: true });
    claimNumber(transaction, actor.organizationId, input.bankId, input.fdNumber, reference.id);
    transaction.set(reference, {
      organizationId: actor.organizationId,
      organizationName,
      referenceNumber,
      ...fields,
      interestReceived: 0,
      bgUtilizedAmount: 0,
      lcUtilizedAmount: 0,
      reservedAmount: 0,
      totalUtilizedAmount: 0,
      availableAmount: fields.eligibleValue,
      status: 'DRAFT',
      renewalStatus: '',
      closureStatus: '',
      documentComplete: false,
      approvalStatus: 'DRAFT',
      approvalComments: '',
      workflowStage: 'DRAFT',
      createdBy: actor.userId,
      createdByName: actor.userName,
      createdAt: now(),
      ...stamped(actor),
      isDeleted: false,
    } satisfies Omit<FixedDeposit, 'id'>);
    audit(transaction, actor, { recordType: 'FD', recordId: reference.id, fdId: reference.id, action: 'FD_CREATED', summary: `${referenceNumber} added: ${fdSummary(fields)}`, newValue: { fdNumber: fields.fdNumber, principalAmount: fields.principalAmount }, page: `/fixed-deposit/${reference.id}` });
    return { id: reference.id, referenceNumber };
  });
}

function activate(transaction: Transaction, actor: FDActor, fd: FixedDeposit, approved: boolean, comments = '') {
  const eligibleValue = calculateEligibleValue(fd.principalAmount, fd.eligibleMarginPercentage);
  const next = {
    ...fd,
    eligibleValue,
    availableAmount: calculateAvailableAmount(eligibleValue, fd.bgUtilizedAmount, fd.lcUtilizedAmount, fd.reservedAmount),
  };
  transaction.update(fdRef(fd.id), {
    status: inForceAgain(next),
    approvalStatus: 'APPROVED',
    // Kept apart from the status: BG and LC offer only FDs that read as approved.
    approvalNeeded: approved,
    approvalComments: comments,
    approvalId: '',
    workflowStage: 'COMPLETED',
    eligibleValue,
    availableAmount: next.availableAmount,
    approvedBy: approved ? actor.userId : '',
    approvedByName: approved ? actor.userName : '',
    approvedAt: now(),
    ...stamped(actor),
  });
}

/** Sends a draft for approval, or makes it active at once when none is needed. */
export async function submitFixedDeposit(fdId: string, actor: FDActor): Promise<'PENDING' | 'ACTIVE'> {
  const settings = await loadFDSettings(actor.organizationId);
  await assertDocuments(settings, 'activate', fdId);
  let told: string[] = [];
  const outcome = await runTransaction(db, async (transaction) => {
    told = [];
    const fd = await getFd(transaction, fdId, actor);
    if (!['DRAFT', 'REJECTED', 'RETURNED'].includes(fd.approvalStatus)) throw new Error('Only a draft can be submitted.');
    if (!needsApproval(settings, 'FD')) {
      activate(transaction, actor, fd, false);
      audit(transaction, actor, { recordType: 'FD', recordId: fd.id, fdId: fd.id, action: 'FD_ACTIVATED', summary: `${fdSummary(fd)}: active, no approval needed`, page: `/fixed-deposit/${fd.id}` });
      return 'ACTIVE' as const;
    }
    const asked = raise(
      transaction,
      actor,
      settings,
      { step: 'FD', recordId: fd.id, organizationId: fd.organizationId, fdId: fd.id, amount: fd.principalAmount, summary: fdSummary(fd), by: actor },
      fdApprovalPlan(settings, fd.principalAmount),
    );
    told = asked.told;
    // Whoever sends it is who asks: the one who typed it in may be somebody else.
    transaction.update(fdRef(fd.id), { status: 'PENDING_APPROVAL', approvalStatus: 'PENDING', workflowStage: 'AUTHORIZED_APPROVAL', currentAssigneeIds: [], approvalId: asked.approvalId, ...stamped(actor) });
    audit(transaction, actor, { recordType: 'FD', recordId: fd.id, fdId: fd.id, action: 'FD_SUBMITTED', summary: `${fdSummary(fd)}: sent for approval`, page: `/fixed-deposit/${fd.id}` });
    return 'PENDING' as const;
  });
  await requestPushDelivery(told);
  return outcome;
}

/** Whether anything has been done to a deposit since it was added. */
export async function fdHasHistory(fdId: string) {
  const [assignments, renewals, closures] = await Promise.all([
    rowsOf<FDAssignment>(FD_COLLECTIONS.assignments, 'fdId', fdId),
    rowsOf<FDRenewal>(FD_COLLECTIONS.renewals, 'oldFdId', fdId),
    rowsOf<FDClosure>(FD_COLLECTIONS.closures, 'fdId', fdId),
  ]);
  const ended = ['REJECTED', 'CANCELLED', 'EXPIRED'];
  return [...assignments, ...renewals, ...closures].some((row) => !ended.includes(row.status));
}

/** Corrects a deposit, as far as Data Control lets it be. */
export async function updateFixedDeposit(
  fdId: string,
  input: FDInput,
  actor: FDActor,
  /** What the form let be changed. Approved or used meanwhile, the FD allows less than was typed. */
  offered?: 'all' | 'details',
) {
  const [settings, history] = await Promise.all([loadFDSettings(actor.organizationId), fdHasHistory(fdId)]);
  await assertNewNumber(actor.organizationId, input, input.fdNumber, [fdId]);
  return runTransaction(db, async (transaction) => {
    const fd = await getFd(transaction, fdId, actor);
    const rule = fdChangeRule(settings.data, fd, history || Boolean(fd.interestReceipts?.length), fdToday());
    if (!rule.edit) throw new Error(rule.why);
    if (offered && offered !== rule.edit) throw new Error('This FD has changed since you opened it. Refresh the page.');
    // Whoever approves must see what is there, so a changed FD is asked for anew.
    const waiting = fd.approvalStatus === 'PENDING';
    const approvalRef = waiting && fd.approvalId ? doc(db, FD_COLLECTIONS.approvals, fd.approvalId) : null;
    const approval = approvalRef ? await transaction.get(approvalRef) : null;
    const before = Object.fromEntries(
      (rule.edit === 'all' ? ['fdNumber', 'bankName', 'principalAmount', 'interestRate', 'maturityDate'] : ['projectName', 'purpose', 'autoRenewal', 'lienMarked', 'remarks']).map((key) => [key, fd[key as keyof FixedDeposit] ?? '']),
    );
    if (rule.edit === 'details') {
      assertFields(settings, 'deposit', { ...input }, FD_DETAIL_FIELDS);
      transaction.update(fdRef(fdId), { ...detailFields(input), ...stamped(actor) });
    } else {
      assertDeposit(settings, input);
      const fields = depositFields(settings, input);
      const next = { ...fd, ...fields, availableAmount: calculateAvailableAmount(fields.eligibleValue, fd.bgUtilizedAmount, fd.lcUtilizedAmount, fd.reservedAmount) } as FixedDeposit;
      const moved = fd.bankId !== input.bankId || fd.fdNumber.trim().toLowerCase() !== input.fdNumber.trim().toLowerCase();
      if (moved) {
        transaction.set(uniqueRef(fd.organizationId, fd.bankId, fd.fdNumber), { released: true }, { merge: true });
        claimNumber(transaction, fd.organizationId, input.bankId, input.fdNumber, fd.id);
      }
      transaction.update(fdRef(fdId), {
        ...fields,
        availableAmount: next.availableAmount,
        ...(fd.approvalStatus === 'APPROVED' ? { status: fd.status === 'ON_HOLD' ? 'ON_HOLD' : inForceAgain(next) } : {}),
        ...(waiting ? { status: 'DRAFT', approvalStatus: 'DRAFT', approvalId: '', workflowStage: 'DRAFT' } : {}),
        ...stamped(actor),
      });
      if (approvalRef && approval?.exists() && approval.data().status === 'PENDING')
        transaction.update(approvalRef, { status: 'CANCELLED', decidedBy: actor.userId, decidedByName: actor.userName, decidedAt: now(), comments: 'The FD was changed' });
    }
    audit(transaction, actor, { recordType: 'FD', recordId: fd.id, fdId: fd.id, action: 'FD_UPDATED', summary: `${fd.referenceNumber} corrected`, previousValue: before, page: `/fixed-deposit/${fd.id}` });
  });
}

/** Takes a deposit out of the register. Its history keeps who did it and why. */
export async function deleteFixedDeposit(fdId: string, reason: string, actor: FDActor) {
  if (!reason.trim()) throw new Error('Give a reason.');
  const [settings, history] = await Promise.all([loadFDSettings(actor.organizationId), fdHasHistory(fdId)]);
  await runTransaction(db, async (transaction) => {
    const fd = await getFd(transaction, fdId, actor);
    const rule = fdChangeRule(settings.data, fd, history || Boolean(fd.interestReceipts?.length), fdToday());
    if (fd.approvalStatus === 'PENDING') throw new Error('It is waiting for approval. Withdraw it first.');
    if (!rule.remove) throw new Error(rule.why || 'This FD cannot be deleted.');
    transaction.set(uniqueRef(fd.organizationId, fd.bankId, fd.fdNumber), { released: true }, { merge: true });
    transaction.update(fdRef(fdId), { isDeleted: true, deletedByName: actor.userName, deletionReason: reason.trim(), ...stamped(actor) });
    audit(transaction, actor, { recordType: 'FD', recordId: fd.id, fdId: fd.id, action: 'FD_DELETED', summary: `${fdSummary(fd)}: deleted`, reason, page: '/fixed-deposit/register' });
  });
}

/** Puts a deposit on hold, so that nothing more is assigned from it, or takes it off again. */
export async function setFixedDepositHold(fdId: string, hold: boolean, reason: string, actor: FDActor) {
  if (hold && !reason.trim()) throw new Error('Give a reason.');
  await runTransaction(db, async (transaction) => {
    const fd = await getFd(transaction, fdId, actor);
    if (hold ? !fdFigures(fd).inForce : fd.status !== 'ON_HOLD' || fd.approvalStatus !== 'APPROVED')
      throw new Error(hold ? 'Only an active FD can be put on hold.' : 'This FD is not on hold.');
    transaction.update(fdRef(fdId), { status: hold ? 'ON_HOLD' : inForceAgain(fd), holdReason: hold ? reason.trim() : '', ...stamped(actor) });
    audit(transaction, actor, { recordType: 'FD', recordId: fd.id, fdId: fd.id, action: hold ? 'FD_ON_HOLD' : 'FD_HOLD_ENDED', summary: `FD ${fd.fdNumber} ${hold ? 'put on hold' : 'taken off hold'}`, reason, page: `/fixed-deposit/${fd.id}` });
  });
}

/**
 * Corrects what was in use before the deposit was entered here: when the bank has let it go, or once
 * the BG or LC behind it is entered as an assignment of its own.
 */
export async function setFdOpening(fdId: string, input: { bg: number; lc: number }, reason: string, actor: FDActor) {
  if (!reason.trim()) throw new Error('Give a reason.');
  const next = { bg: round(input.bg), lc: round(input.lc) };
  if (!(next.bg >= 0 && next.lc >= 0)) throw new Error('An amount cannot be less than zero.');
  const linked = await rowsOf<FDAssignment>(FD_COLLECTIONS.assignments, 'fdId', fdId);
  await runTransaction(db, async (transaction) => {
    const fd = await getFd(transaction, fdId, actor);
    if (CLOSED_FD_STATUSES.includes(fd.status)) throw new Error('This FD is closed.');
    const was = fdOpening(fd, linked);
    const by = { bg: round(next.bg - was.bg), lc: round(next.lc - was.lc) };
    const { eligible, used: inUse } = fdFigures(fd);
    if (inUse + by.bg + by.lc > eligible) throw new Error(`That is more than the ${formatFdCurrency(eligible, fd.currency)} usable as margin.`);
    moveFd(transaction, actor, fd, by, { openingBgAmount: next.bg, openingLcAmount: next.lc });
    audit(transaction, actor, { recordType: 'FD', recordId: fd.id, fdId: fd.id, action: 'FD_OPENING_CORRECTED', summary: `Opening amounts of FD ${fd.fdNumber} corrected`, previousValue: was, newValue: next, reason: reason.trim(), page: `/fixed-deposit/${fd.id}` });
  });
}

/** Records interest the bank has paid. */
export async function recordFdInterest(
  fdId: string,
  input: { date: string; amount: number; tdsAmount: number; bankReference: string; remarks: string },
  actor: FDActor,
) {
  const settings = await loadFDSettings(actor.organizationId);
  assertFields(settings, 'interest', { ...input });
  assertWindow(settings, 'The date', input.date);
  if (!(input.amount > 0) || input.tdsAmount < 0 || input.tdsAmount > input.amount) throw new Error('TDS cannot be more than the interest.');
  await runTransaction(db, async (transaction) => {
    const fd = await getFd(transaction, fdId, actor);
    if (fd.approvalStatus !== 'APPROVED') throw new Error('Interest is recorded on an active FD.');
    const receipt: FDInterestReceipt = {
      id: doc(collection(db, FD_COLLECTIONS.deposits)).id,
      date: at(input.date, 'The date'),
      amount: round(input.amount),
      tdsAmount: round(input.tdsAmount),
      bankReference: input.bankReference.trim(),
      remarks: input.remarks.trim(),
      addedBy: actor.userId,
      addedByName: actor.userName,
      addedAt: now(),
    };
    transaction.update(fdRef(fdId), {
      interestReceipts: [...(fd.interestReceipts ?? []), receipt],
      interestReceived: round(Number(fd.interestReceived || 0) + receipt.amount),
      tdsDeducted: round(Number(fd.tdsDeducted || 0) + receipt.tdsAmount),
      ...stamped(actor),
    });
    audit(transaction, actor, { recordType: 'FD', recordId: fd.id, fdId: fd.id, action: 'FD_INTEREST_RECEIVED', summary: `Interest of ${formatFdCurrency(receipt.amount, fd.currency)} received on FD ${fd.fdNumber}`, page: `/fixed-deposit/${fd.id}` });
  });
}
export async function removeFdInterest(fdId: string, receiptId: string, actor: FDActor) {
  await runTransaction(db, async (transaction) => {
    const fd = await getFd(transaction, fdId, actor);
    const receipt = fd.interestReceipts?.find((entry) => entry.id === receiptId);
    if (!receipt) throw new Error('This receipt was already removed.');
    transaction.update(fdRef(fdId), {
      interestReceipts: fd.interestReceipts!.filter((entry) => entry.id !== receiptId),
      interestReceived: Math.max(0, round(Number(fd.interestReceived || 0) - receipt.amount)),
      tdsDeducted: Math.max(0, round(Number(fd.tdsDeducted || 0) - receipt.tdsAmount)),
      ...stamped(actor),
    });
    audit(transaction, actor, { recordType: 'FD', recordId: fd.id, fdId: fd.id, action: 'FD_INTEREST_REMOVED', summary: `Interest of ${formatFdCurrency(receipt.amount, fd.currency)} taken off FD ${fd.fdNumber}`, page: `/fixed-deposit/${fd.id}` });
  });
}

/* ── assignments ────────────────────────────────────────────────────────────────────────────── */

export type AssignmentInstrumentInput = {
  instrumentType: 'BG' | 'LC';
  instrumentId?: string;
  instrumentNumber: string;
  bankId: string;
  bankName: string;
  projectId?: string;
  projectName?: string;
  partyName?: string;
  instrumentAmount: number;
  marginPercentage: number;
  requiredMarginAmount: number;
  /** What other deposits already give the same BG or LC. */
  alreadyHeld?: number;
  assignmentDate: string;
  obligationEndDate: string;
  expectedReleaseDate: string;
  purpose?: string;
  remarks?: string;
  exceptionApproved?: boolean;
  exceptionReason?: string;
  /** Only set aside, whether or not approval is needed. */
  reserveOnly?: boolean;
  items: Array<{ fdId: string; amount: number }>;
};

const assignmentSummary = (item: Pick<FDAssignment, 'fdNumber' | 'instrumentType' | 'instrumentNumber' | 'assignmentAmount'>) =>
  `${formatFdCurrency(item.assignmentAmount)} of FD ${item.fdNumber} to ${item.instrumentType} ${item.instrumentNumber}`;

/** What deposits hold for one BG or LC now, on hold or in use. */
export const heldForInstrument = (assignments: FDAssignment[]) =>
  round(assignments.filter((item) => HOLDING.includes(item.status)).reduce((sum, item) => sum + assignmentOutstanding(item), 0));

/** An assignment entered in this module: held to Field Control, Data Control and the checks. */
export async function assignFixedDeposits(input: AssignmentInstrumentInput, actor: FDActor) {
  const settings = await loadFDSettings(actor.organizationId);
  assertFields(settings, 'assignment', { ...input });
  assertWindow(settings, 'The assignment date', input.assignmentDate);
  if (input.exceptionApproved) {
    if (!settings.allowExceptions) throw new Error('Exceptions are turned off in Data Control.');
    if (!input.exceptionReason?.trim()) throw new Error('Give the reason for the exception.');
  }
  const alreadyHeld = input.instrumentId
    ? heldForInstrument(await rowsOf<FDAssignment>(FD_COLLECTIONS.assignments, 'instrumentId', input.instrumentId))
    : 0;
  const ids = await createFdAssignments({ ...input, alreadyHeld }, actor);
  const bgShowsIt = input.instrumentType !== 'BG' || !input.instrumentId || (await linkMarginToBg(input.instrumentId, actor));
  return { ids, bgShowsIt, waiting: needsApproval(settings, 'ASSIGNMENT') };
}

/** Holds deposits for a BG or LC, or puts them to use at once. Bank Guarantee and Letter of Credit call it too. */
export async function createFdAssignments(input: AssignmentInstrumentInput, actor: FDActor) {
  const settings = await loadFDSettings(actor.organizationId);
  if (!input.instrumentNumber.trim()) throw new Error(`The ${input.instrumentType} number is needed.`);
  if (!input.bankId || !input.assignmentDate || !input.obligationEndDate) throw new Error('The bank, the assignment date and the date it is needed until are needed.');
  const items = input.items.map((item) => ({ fdId: item.fdId, amount: round(item.amount) }));
  if (!items.length) throw new Error('Choose at least one fixed deposit.');
  if (new Set(items.map((item) => item.fdId)).size !== items.length) throw new Error('The same FD cannot be chosen twice.');
  const approval = needsApproval(settings, 'ASSIGNMENT');
  const status: FDAssignment['status'] = input.reserveOnly || approval ? 'RESERVED' : 'ACTIVE';
  let told: string[] = [];
  const created = await runTransaction(db, async (transaction) => {
    told = [];
    const chosen: Array<{ fd: FixedDeposit; amount: number }> = [];
    for (const item of items) chosen.push({ fd: await getFd(transaction, item.fdId, actor), amount: item.amount });
    for (const { fd, amount } of chosen) {
      const why = fdHeldBack(fd);
      if (why) throw new Error(`Nothing can be assigned from FD ${fd.fdNumber}: ${why.toLowerCase()}.`);
      if (!(amount > 0)) throw new Error(`Enter how much to assign from FD ${fd.fdNumber}.`);
      const { available } = fdFigures(fd);
      if (amount > available) throw new Error(`FD ${fd.fdNumber} has only ${formatFdCurrency(available, fd.currency)} available.`);
    }
    const stops = assignmentFindings(
      settings,
      { instrumentType: input.instrumentType, bankId: input.bankId, bankName: input.bankName, until: input.obligationEndDate, required: input.requiredMarginAmount, alreadyHeld: input.alreadyHeld },
      chosen,
    ).filter((finding) => finding.level === 'stop');
    if (stops.length && !input.exceptionApproved) throw new Error(stops.map((finding) => finding.text).join(' '));
    return chosen.map(({ fd, amount }) => {
      const reference = doc(collection(db, FD_COLLECTIONS.assignments));
      const hold = status === 'RESERVED' ? doc(collection(db, FD_COLLECTIONS.reservations)) : null;
      const instrument = {
        instrumentType: input.instrumentType,
        instrumentId: input.instrumentId || input.instrumentNumber.trim(),
        instrumentNumber: input.instrumentNumber.trim(),
      };
      const summary = assignmentSummary({ ...instrument, fdNumber: fd.fdNumber, assignmentAmount: amount });
      const asked = approval
        ? raise(
            transaction,
            actor,
            settings,
            { step: 'ASSIGNMENT', recordId: reference.id, organizationId: fd.organizationId, fdId: fd.id, amount, summary, by: actor },
            fdApprovalPlan(settings, amount, Boolean(input.exceptionApproved)),
          )
        : null;
      if (asked) told.push(...asked.told);
      transaction.set(reference, {
        organizationId: fd.organizationId,
        fdId: fd.id,
        fdNumber: fd.fdNumber,
        ...instrument,
        bankId: input.bankId,
        bankName: input.bankName,
        projectId: input.projectId || '',
        projectName: input.projectName || '',
        partyName: input.partyName || '',
        assignmentAmount: amount,
        releasedAmount: 0,
        activeAmount: amount,
        assignmentDate: at(input.assignmentDate, 'The assignment date'),
        obligationEndDate: at(input.obligationEndDate, 'The date it is needed until'),
        expectedReleaseDate: input.expectedReleaseDate ? at(input.expectedReleaseDate, 'The expected release') : null,
        actualReleaseDate: null,
        marginPercentage: input.marginPercentage,
        purpose: input.purpose || '',
        status,
        approvalId: asked?.approvalId ?? '',
        reservationId: hold?.id ?? '',
        remarks: input.remarks || '',
        exceptionApproved: Boolean(input.exceptionApproved),
        exceptionReason: input.exceptionReason || '',
        createdBy: actor.userId,
        createdByName: actor.userName,
        createdAt: now(),
        ...stamped(actor),
      } satisfies Omit<FDAssignment, 'id'>);
      if (hold) {
        const expiry = new Date();
        expiry.setDate(expiry.getDate() + settings.reservationExpiryDays);
        transaction.set(hold, {
          organizationId: fd.organizationId,
          fdId: fd.id,
          fdNumber: fd.fdNumber,
          assignmentId: reference.id,
          ...instrument,
          amount,
          reservedAt: now(),
          expiryDate: Timestamp.fromDate(expiry),
          status: 'ACTIVE',
          createdBy: actor.userId,
          createdByName: actor.userName,
          remarks: input.remarks || '',
        });
      }
      moveFd(transaction, actor, fd, status === 'RESERVED' ? { reserved: amount } : used(input, amount));
      audit(transaction, actor, {
        recordType: 'ASSIGNMENT',
        recordId: reference.id,
        fdId: fd.id,
        action: status === 'RESERVED' ? 'ASSIGNMENT_RESERVED' : 'ASSIGNMENT_ACTIVATED',
        summary: `${summary}: ${approval ? 'held until it is approved' : status === 'RESERVED' ? 'set aside' : 'assigned'}`,
        newValue: { amount, status, instrumentType: input.instrumentType, instrumentNumber: input.instrumentNumber },
        reason: input.exceptionReason || input.remarks || '',
        page: `/fixed-deposit/${fd.id}`,
      });
      return reference.id;
    });
  });
  await requestPushDelivery(told);
  return created;
}

/**
 * An issued BG shows what deposits hold for it as its FD margin. The assignment is saved by now, so a
 * failure here must not read as one of the assignment: somebody would make it a second time.
 */
export async function linkMarginToBg(bgId: string, actor: FDActor): Promise<boolean> {
  try {
    await copyMarginToBg(bgId, actor);
    return true;
  } catch (error) {
    console.error('[fixed-deposit] margin of BG', bgId, error);
    return false;
  }
}
async function copyMarginToBg(bgId: string, actor: FDActor) {
  const linked = heldForInstrument(await rowsOf<FDAssignment>(FD_COLLECTIONS.assignments, 'instrumentId', bgId));
  await runTransaction(db, async (transaction) => {
    const ref = doc(db, FD_COLLECTIONS.bg, bgId);
    const snapshot = await transaction.get(ref);
    if (!snapshot.exists()) return;
    // The amount typed in when it was added may already include this deposit.
    if (linked > Number(snapshot.data().fdMarginAmount || 0))
      transaction.update(ref, { fdMarginAmount: linked, ...stamped(actor) });
  });
}

/* ── releases ───────────────────────────────────────────────────────────────────────────────── */

const releaseSummary = (item: Pick<FDReleaseRequest, 'fdNumber' | 'instrumentType' | 'instrumentNumber' | 'releaseAmount'>) =>
  `${formatFdCurrency(item.releaseAmount)} of FD ${item.fdNumber} back from ${item.instrumentType} ${item.instrumentNumber}`;

function applyRelease(
  transaction: Transaction,
  actor: FDActor,
  fd: FixedDeposit,
  assignment: FDAssignment,
  release: Pick<FDReleaseRequest, 'releaseAmount' | 'effectiveReleaseDate' | 'bankConfirmationReference'>,
  comments: string,
) {
  const held = assignmentOutstanding(assignment);
  if (!ACTIVE_ASSIGNMENT_STATUSES.includes(assignment.status) || release.releaseAmount > held)
    throw new Error(`Only ${formatFdCurrency(ACTIVE_ASSIGNMENT_STATUSES.includes(assignment.status) ? held : 0)} is still assigned.`);
  const left = round(held - release.releaseAmount);
  transaction.update(doc(db, FD_COLLECTIONS.assignments, assignment.id), {
    releasedAmount: round(Number(assignment.releasedAmount || 0) + release.releaseAmount),
    activeAmount: left,
    actualReleaseDate: release.effectiveReleaseDate,
    status: left > 0 ? 'PARTIALLY_RELEASED' : 'RELEASED',
    releasedBy: actor.userId,
    releasedByName: actor.userName,
    releaseReference: release.bankConfirmationReference || comments,
    ...stamped(actor),
  });
  moveFd(transaction, actor, fd, used(assignment, -release.releaseAmount));
}

export async function requestAssignmentRelease(
  input: { assignmentId: string; amount: number; effectiveDate: string; reason: string; bankConfirmationReference: string; authorizedOverride: boolean },
  actor: FDActor,
): Promise<'PENDING' | 'DONE'> {
  const [settings, others] = await Promise.all([
    loadFDSettings(actor.organizationId),
    rowsOf<FDReleaseRequest>(FD_COLLECTIONS.releases, 'assignmentId', input.assignmentId),
  ]);
  assertFields(settings, 'release', { ...input });
  assertWindow(settings, 'The release date', input.effectiveDate);
  const override = input.authorizedOverride && settings.allowReleaseOverride;
  if (settings.requireReleaseReference && !input.bankConfirmationReference.trim() && !override)
    throw new Error(settings.allowReleaseOverride ? 'Enter the bank’s reference, or release without it as an exception.' : 'Enter the bank’s reference.');
  const asking = round(others.filter((item) => item.status === 'PENDING_APPROVAL').reduce((sum, item) => sum + item.releaseAmount, 0));
  const amount = round(input.amount);
  let told: string[] = [];
  const outcome = await runTransaction(db, async (transaction) => {
    told = [];
    const { record: assignment } = await getRecord<FDAssignment>(transaction, FD_COLLECTIONS.assignments, input.assignmentId, 'The assignment', actor);
    const fd = await getFd(transaction, assignment.fdId, actor);
    if (!ACTIVE_ASSIGNMENT_STATUSES.includes(assignment.status)) throw new Error('Only an active assignment can be released.');
    const held = assignmentOutstanding(assignment);
    const free = round(held - asking);
    if (!(amount > 0) || amount > free)
      throw new Error(`Enter up to ${formatFdCurrency(free)}${asking ? `: ${formatFdCurrency(asking)} more is waiting for approval` : ''}.`);
    const reference = doc(collection(db, FD_COLLECTIONS.releases));
    const release = {
      organizationId: assignment.organizationId,
      assignmentId: assignment.id,
      fdId: assignment.fdId,
      fdNumber: assignment.fdNumber,
      instrumentType: assignment.instrumentType,
      instrumentNumber: assignment.instrumentNumber,
      releaseType: amount === held ? ('FULL' as const) : ('PARTIAL' as const),
      releaseAmount: amount,
      requestDate: now(),
      effectiveReleaseDate: at(input.effectiveDate, 'The release date'),
      reason: input.reason.trim(),
      bankConfirmationReference: input.bankConfirmationReference.trim(),
      authorizedOverride: override && !input.bankConfirmationReference.trim(),
      createdBy: actor.userId,
      createdByName: actor.userName,
      createdAt: now(),
    };
    const approval = needsApproval(settings, 'RELEASE');
    const summary = releaseSummary(release);
    const asked = approval
      ? raise(transaction, actor, settings, { step: 'RELEASE', recordId: reference.id, organizationId: release.organizationId, fdId: release.fdId, amount, summary, by: actor }, fdApprovalPlan(settings, amount, release.authorizedOverride))
      : null;
    told = asked?.told ?? [];
    transaction.set(reference, { ...release, status: approval ? 'PENDING_APPROVAL' : 'COMPLETED', approvalId: asked?.approvalId ?? '' } satisfies Omit<FDReleaseRequest, 'id'>);
    if (!approval) applyRelease(transaction, actor, fd, assignment, release, release.reason);
    audit(transaction, actor, { recordType: 'RELEASE', recordId: reference.id, fdId: release.fdId, action: approval ? 'RELEASE_REQUESTED' : 'ASSIGNMENT_RELEASED', summary: `${summary}: ${approval ? 'asked for' : 'released'}`, reason: release.reason, page: '/fixed-deposit/releases' });
    return approval ? ('PENDING' as const) : ('DONE' as const);
  });
  await requestPushDelivery(told);
  return outcome;
}

/* ── renewals ───────────────────────────────────────────────────────────────────────────────── */

const renewalSummary = (item: Pick<FDRenewal, 'oldFdNumber' | 'renewalPrincipalAmount' | 'newInterestRate' | 'newMaturityDate'>) =>
  `Renew FD ${item.oldFdNumber} with ${formatFdCurrency(item.renewalPrincipalAmount)} at ${item.newInterestRate}%`;

/** Whether a deposit can be renewed or closed now, in words when it cannot. */
export function fdCannotEnd(fd: FixedDeposit): string | null {
  if (fd.approvalStatus === 'PENDING') return 'It is waiting for approval.';
  if (fd.approvalStatus !== 'APPROVED') return 'It is still a draft.';
  if (CLOSED_FD_STATUSES.includes(fd.status)) return 'It is already closed.';
  if (fd.status === 'ON_HOLD') return 'It is on hold.';
  if (fd.status === 'RENEWAL_PENDING') return 'It is already being renewed.';
  if (fd.status === 'CLOSURE_PENDING') return 'It is already being closed.';
  return null;
}
function assertCanEnd(fd: FixedDeposit) {
  const why = fdCannotEnd(fd);
  if (why) throw new Error(`FD ${fd.fdNumber}: ${why}`);
}
function assertUnused(fd: FixedDeposit) {
  const inUse = fdFigures(fd).used;
  if (inUse > 0) throw new Error(`${formatFdCurrency(inUse, fd.currency)} of FD ${fd.fdNumber} is still assigned. Release or replace it first${fd.source === 'excel_import' || fd.openingBgAmount || fd.openingLcAmount ? ', or correct its opening amounts on its page' : ''}.`);
}

export type RenewalRequestInput = {
  fdId: string;
  newFdNumber: string;
  newValueDate: string;
  newMaturityDate: string;
  interestReceived: number;
  tdsAmount: number;
  additionalDepositAmount: number;
  withdrawalAmount: number;
  renewalPrincipalAmount: number;
  newInterestRate: number;
  newMaturityAmount: number;
  renewalReason: string;
};

export async function requestFdRenewal(input: RenewalRequestInput, actor: FDActor): Promise<'PENDING' | 'DONE'> {
  const settings = await loadFDSettings(actor.organizationId);
  assertFields(settings, 'renewal', { ...input });
  if (daysBetween(input.newValueDate, input.newMaturityDate) <= 0) throw new Error('The new maturity date must be after the day it is renewed from.');
  let told: string[] = [];
  const outcome = await runTransaction(db, async (transaction) => {
    told = [];
    const fd = await getFd(transaction, input.fdId, actor);
    assertCanEnd(fd);
    const { used: carried } = fdFigures(fd);
    const covers = calculateEligibleValue(input.renewalPrincipalAmount, fd.eligibleMarginPercentage);
    if (covers < carried) throw new Error(`The renewed FD would cover ${formatFdCurrency(covers, fd.currency)}, but ${formatFdCurrency(carried, fd.currency)} is assigned. Release some first, or renew with more.`);
    const reference = doc(collection(db, FD_COLLECTIONS.renewals));
    const approval = needsApproval(settings, 'RENEWAL');
    const renewal = {
      organizationId: fd.organizationId,
      oldFdId: fd.id,
      oldFdNumber: fd.fdNumber,
      newFdNumber: input.newFdNumber.trim(),
      oldPrincipalAmount: fd.principalAmount,
      oldMaturityAmount: fd.maturityAmount,
      interestReceived: round(input.interestReceived),
      tdsAmount: round(input.tdsAmount),
      renewalPrincipalAmount: round(input.renewalPrincipalAmount),
      additionalDepositAmount: round(input.additionalDepositAmount),
      withdrawalAmount: round(input.withdrawalAmount),
      newInterestRate: Number(input.newInterestRate || 0),
      newValueDate: at(input.newValueDate, 'The day it is renewed from'),
      newMaturityDate: at(input.newMaturityDate, 'The new maturity date'),
      newMaturityAmount: round(input.newMaturityAmount),
      renewalRequestDate: now(),
      // What the old FD backs goes with it: a closed FD cannot back anything.
      assignmentsTransferred: carried > 0,
      renewalReason: input.renewalReason.trim(),
      remarks: input.renewalReason.trim(),
      createdBy: actor.userId,
      createdByName: actor.userName,
      createdAt: now(),
    };
    const summary = renewalSummary(renewal);
    const asked = approval
      ? raise(transaction, actor, settings, { step: 'RENEWAL', recordId: reference.id, organizationId: fd.organizationId, fdId: fd.id, amount: renewal.renewalPrincipalAmount, summary, by: actor }, fdApprovalPlan(settings, renewal.renewalPrincipalAmount))
      : null;
    told = asked?.told ?? [];
    const status = approval ? ('PENDING_APPROVAL' as const) : ('SUBMITTED_TO_BANK' as const);
    transaction.set(reference, { ...renewal, status, approvalId: asked?.approvalId ?? '', ...(approval ? {} : { bankSubmissionDate: now() }) } satisfies Omit<FDRenewal, 'id'>);
    transaction.update(fdRef(fd.id), { status: 'RENEWAL_PENDING', renewalStatus: status, ...stamped(actor) });
    audit(transaction, actor, { recordType: 'RENEWAL', recordId: reference.id, fdId: fd.id, action: 'RENEWAL_REQUESTED', summary, reason: renewal.renewalReason, page: `/fixed-deposit/${fd.id}` });
    return approval ? ('PENDING' as const) : ('DONE' as const);
  });
  await requestPushDelivery(told);
  return outcome;
}

/** The bank has renewed it: the new deposit takes over, with everything the old one backs. */
export async function completeFdRenewal(renewalId: string, input: { newFdNumber: string; bankReference: string }, actor: FDActor) {
  if (!input.newFdNumber.trim()) throw new Error('Enter the number of the new FD.');
  if (!input.bankReference.trim()) throw new Error('Enter the bank’s reference.');
  const outside = await getDoc(doc(db, FD_COLLECTIONS.renewals, renewalId));
  if (!outside.exists()) throw new Error('The renewal was not found.');
  const oldFdId = String(outside.data().oldFdId);
  const [settings, linked, oldFd] = await Promise.all([
    loadFDSettings(actor.organizationId),
    rowsOf<FDAssignment>(FD_COLLECTIONS.assignments, 'fdId', oldFdId),
    getDoc(fdRef(oldFdId)),
  ]);
  await assertDocuments(settings, 'renewal', oldFdId);
  // Banks often keep the number, so the old deposit's own is not a repeat.
  if (oldFd.exists()) await assertNewNumber(String(oldFd.data().organizationId), oldFd.data() as FixedDeposit, input.newFdNumber, [oldFdId]);
  const held = linked.filter((item) => HOLDING.includes(item.status)).map((item) => item.id);
  return runTransaction(db, async (transaction) => {
    const { ref, record: renewal } = await getRecord<FDRenewal>(transaction, FD_COLLECTIONS.renewals, renewalId, 'The renewal', actor);
    if (renewal.status !== 'SUBMITTED_TO_BANK') throw notWaiting('This renewal');
    const fd = await getFd(transaction, renewal.oldFdId, actor);
    const assignments: FDAssignment[] = [];
    for (const id of held) assignments.push((await getRecord<FDAssignment>(transaction, FD_COLLECTIONS.assignments, id, 'An assignment', actor)).record);
    const moving = assignments.filter((item) => HOLDING.includes(item.status) && item.fdId === fd.id);
    const opening = fdOpening(fd, moving);
    const reference = doc(collection(db, FD_COLLECTIONS.deposits));
    const fdNumber = input.newFdNumber.trim();
    const value = toDateInput(renewal.newValueDate) || fdToday();
    const matures = toDateInput(renewal.newMaturityDate);
    const eligibleValue = calculateEligibleValue(renewal.renewalPrincipalAmount, fd.eligibleMarginPercentage);
    const projected = fdProjection(
      { principalAmount: renewal.renewalPrincipalAmount, interestRate: renewal.newInterestRate, valueDate: value, maturityDate: matures, tenureMonths: 0, tenureDays: 0, maturityAmount: renewal.newMaturityAmount, interestPaymentFrequency: fd.interestPaymentFrequency, interestCalculationMethod: renewal.newMaturityAmount > 0 ? 'BANK_PROVIDED' : fd.interestCalculationMethod },
      settings.tdsPercentage,
    );
    const renewalNumber = Number(fd.renewalNumber || 0) + 1;
    const next = {
      organizationId: fd.organizationId,
      organizationName: fd.organizationName || '',
      referenceNumber: `${(fd.referenceNumber || 'FD').replace(/\/R\d+$/, '')}/R${renewalNumber}`,
      fdNumber,
      ...Object.fromEntries(
        (['bankId', 'bankName', 'branchId', 'branchName', 'ifsc', 'sourceAccountId', 'sourceAccountNumber', 'relationshipManager', 'relationshipManagerPhone', 'relationshipManagerEmail', 'projectId', 'projectName', 'holderName', 'holderType', 'jointHolderName', 'nomineeName', 'pan', 'beneficialOwner', 'fdType', 'depositCategory', 'purpose', 'currency', 'interestCalculationMethod', 'interestPaymentFrequency', 'prematureClosurePenalty', 'eligibleMarginPercentage', 'lienMarked', 'lienHolder', 'lienDate', 'lienAmount', 'lienPurpose', 'autoRenewal'] as const)
          .filter((key) => fd[key] !== undefined)
          .map((key) => [key, fd[key]]),
      ),
      openingBgAmount: opening.bg,
      openingLcAmount: opening.lc,
      sourceOfFunds: 'Renewal',
      bankConfirmationReference: input.bankReference.trim(),
      principalAmount: renewal.renewalPrincipalAmount,
      interestRate: renewal.newInterestRate,
      tenureDays: daysBetween(value, matures),
      tenureMonths: 0,
      creationDate: at(value, 'The day it is renewed from'),
      valueDate: at(value, 'The day it is renewed from'),
      maturityDate: renewal.newMaturityDate,
      ...projected,
      interestReceived: 0,
      eligibleValue,
      bgUtilizedAmount: fd.bgUtilizedAmount,
      lcUtilizedAmount: fd.lcUtilizedAmount,
      reservedAmount: fd.reservedAmount,
      totalUtilizedAmount: round(fd.bgUtilizedAmount + fd.lcUtilizedAmount + fd.reservedAmount),
      availableAmount: calculateAvailableAmount(eligibleValue, fd.bgUtilizedAmount, fd.lcUtilizedAmount, fd.reservedAmount),
      renewalStatus: '',
      closureStatus: '',
      renewalNumber,
      previousFdId: fd.id,
      previousFdNumber: fd.fdNumber,
      documentComplete: false,
      approvalStatus: 'APPROVED',
      approvalNeeded: Boolean(renewal.approvedBy),
      approvalComments: '',
      workflowStage: 'COMPLETED',
      approvedBy: renewal.approvedBy || '',
      approvedByName: renewal.approvedByName || '',
      approvedAt: now(),
      remarks: renewal.renewalReason || '',
      createdBy: actor.userId,
      createdByName: actor.userName,
      createdAt: now(),
      ...stamped(actor),
      isDeleted: false,
    } as unknown as FixedDeposit;
    transaction.set(reference, { ...next, status: inForceAgain(next) });
    claimNumber(transaction, fd.organizationId, fd.bankId, fdNumber, reference.id);
    moving.forEach((item) => {
      transaction.update(doc(db, FD_COLLECTIONS.assignments, item.id), { previousFdId: fd.id, fdId: reference.id, fdNumber, ...stamped(actor) });
      // The hold follows, or its running out would be taken off the old FD.
      if (item.reservationId && RESERVED_ASSIGNMENT_STATUSES.includes(item.status))
        transaction.set(doc(db, FD_COLLECTIONS.reservations, item.reservationId), { fdId: reference.id, fdNumber }, { merge: true });
    });
    transaction.update(fdRef(fd.id), {
      status: 'RENEWED',
      renewalStatus: 'RENEWED',
      renewedAsFdId: reference.id,
      renewedAsFdNumber: fdNumber,
      bgUtilizedAmount: 0,
      lcUtilizedAmount: 0,
      reservedAmount: 0,
      totalUtilizedAmount: 0,
      availableAmount: 0,
      interestReceived: round(Number(fd.interestReceived || 0) + renewal.interestReceived),
      tdsDeducted: round(Number(fd.tdsDeducted || 0) + renewal.tdsAmount),
      ...stamped(actor),
    });
    transaction.update(ref, { newFdId: reference.id, newFdNumber: fdNumber, status: 'RENEWED', bankConfirmationDate: now(), bankConfirmationReference: input.bankReference.trim(), assignmentsTransferred: moving.length > 0 });
    audit(transaction, actor, { recordType: 'RENEWAL', recordId: renewal.id, fdId: fd.id, action: 'RENEWAL_COMPLETED', summary: `FD ${fd.fdNumber} renewed as ${fdNumber}${moving.length ? `, with ${moving.length} assignment${moving.length === 1 ? '' : 's'}` : ''}`, newValue: { newFdId: reference.id }, approvalReference: input.bankReference.trim(), page: `/fixed-deposit/${reference.id}` });
    return reference.id;
  });
}

/* ── closures ───────────────────────────────────────────────────────────────────────────────── */

const AT_BANK = ['SUBMITTED_TO_BANK', 'BANK_CONFIRMED', 'AMOUNT_RECEIVED'];
export const CLOSURE_TYPES = [
  ['NORMAL_MATURITY', 'At maturity'],
  ['PREMATURE', 'Before maturity'],
  ['PARTIAL', 'Part of it'],
] as const;
export const closureTypeLabel = (type: string) =>
  CLOSURE_TYPES.find(([value]) => value === type)?.[1] ?? fdStatusLabel(type);
const closureSummary = (item: Pick<FDClosure, 'fdNumber' | 'principalAmount' | 'closureType'>) =>
  `Close FD ${item.fdNumber}, ${formatFdCurrency(item.principalAmount)}, ${closureTypeLabel(item.closureType).toLowerCase()}`;
export const closureNet = (item: { principalAmount: number; actualInterest: number; tdsAmount: number; penaltyAmount: number; otherCharges: number }) =>
  round(item.principalAmount + item.actualInterest - item.tdsAmount - item.penaltyAmount - item.otherCharges);

export type ClosureRequestInput = {
  fdId: string;
  closureType: FDClosure['closureType'];
  proposedDate: string;
  principalAmount: number;
  actualInterest: number;
  tdsAmount: number;
  penaltyAmount: number;
  otherCharges: number;
  creditAccountId: string;
  creditAccountName?: string;
  reason: string;
};

export async function requestFdClosure(input: ClosureRequestInput, actor: FDActor): Promise<'PENDING' | 'DONE'> {
  const settings = await loadFDSettings(actor.organizationId);
  assertFields(settings, 'closure', { ...input });
  let told: string[] = [];
  const outcome = await runTransaction(db, async (transaction) => {
    told = [];
    const fd = await getFd(transaction, input.fdId, actor);
    assertCanEnd(fd);
    assertUnused(fd);
    const partial = input.closureType === 'PARTIAL';
    const principalAmount = partial ? round(input.principalAmount) : fd.principalAmount;
    if (partial && !(principalAmount > 0 && principalAmount < fd.principalAmount)) throw new Error(`Enter a part of the principal, less than ${formatFdCurrency(fd.principalAmount, fd.currency)}.`);
    const amounts = { principalAmount, actualInterest: round(input.actualInterest), tdsAmount: round(input.tdsAmount), penaltyAmount: round(input.penaltyAmount), otherCharges: round(input.otherCharges) };
    const netProceeds = closureNet(amounts);
    if (netProceeds < 0) throw new Error('The deductions are more than what is paid out.');
    const expectedInterest = round(fd.expectedInterest * (principalAmount / fd.principalAmount));
    const reference = doc(collection(db, FD_COLLECTIONS.closures));
    const approval = needsApproval(settings, 'CLOSURE');
    const status = approval ? ('PENDING_APPROVAL' as const) : ('SUBMITTED_TO_BANK' as const);
    const summary = closureSummary({ fdNumber: fd.fdNumber, principalAmount, closureType: input.closureType });
    const asked = approval
      ? raise(transaction, actor, settings, { step: 'CLOSURE', recordId: reference.id, organizationId: fd.organizationId, fdId: fd.id, amount: principalAmount, summary, by: actor }, fdApprovalPlan(settings, principalAmount, input.closureType === 'PREMATURE'))
      : null;
    told = asked?.told ?? [];
    transaction.set(reference, {
      organizationId: fd.organizationId,
      fdId: fd.id,
      fdNumber: fd.fdNumber,
      closureType: input.closureType,
      requestDate: now(),
      proposedClosureDate: at(input.proposedDate, 'The closing date'),
      actualClosureDate: null,
      ...amounts,
      expectedInterest,
      netProceeds,
      creditAccountId: input.creditAccountId,
      creditAccountName: input.creditAccountName || '',
      activeAssignmentCount: 0,
      blockingAssignmentAmount: 0,
      status,
      approvalId: asked?.approvalId ?? '',
      remarks: input.reason.trim(),
      financialLoss: Math.max(0, round(principalAmount + expectedInterest - netProceeds)),
      createdBy: actor.userId,
      createdByName: actor.userName,
      createdAt: now(),
    } satisfies Omit<FDClosure, 'id'> & { creditAccountName: string });
    transaction.update(fdRef(fd.id), { status: 'CLOSURE_PENDING', closureStatus: status, ...stamped(actor) });
    audit(transaction, actor, { recordType: 'CLOSURE', recordId: reference.id, fdId: fd.id, action: 'CLOSURE_REQUESTED', summary, newValue: { netProceeds }, reason: input.reason.trim(), page: `/fixed-deposit/${fd.id}` });
    return approval ? ('PENDING' as const) : ('DONE' as const);
  });
  await requestPushDelivery(told);
  return outcome;
}

export async function completeFdClosure(
  closureId: string,
  input: { bankReference: string; actualDate: string; actualInterest: number; tdsAmount: number; penaltyAmount: number; otherCharges: number },
  actor: FDActor,
) {
  if (!input.bankReference.trim()) throw new Error('Enter the bank’s reference.');
  const settings = await loadFDSettings(actor.organizationId);
  assertWindow(settings, 'The closing date', input.actualDate);
  const outside = await getDoc(doc(db, FD_COLLECTIONS.closures, closureId));
  if (outside.exists()) await assertDocuments(settings, 'closure', String(outside.data().fdId));
  return runTransaction(db, async (transaction) => {
    const { ref, record: closure } = await getRecord<FDClosure>(transaction, FD_COLLECTIONS.closures, closureId, 'The closure', actor);
    if (!AT_BANK.includes(closure.status)) throw notWaiting('This closure');
    const fd = await getFd(transaction, closure.fdId, actor);
    assertUnused(fd);
    const amounts = { principalAmount: closure.principalAmount, actualInterest: round(input.actualInterest), tdsAmount: round(input.tdsAmount), penaltyAmount: round(input.penaltyAmount), otherCharges: round(input.otherCharges) };
    const netProceeds = closureNet(amounts);
    if (netProceeds < 0) throw new Error('The deductions are more than what is paid out.');
    transaction.update(ref, { ...amounts, status: 'COMPLETED', actualClosureDate: at(input.actualDate, 'The closing date'), netProceeds, bankReference: input.bankReference.trim(), financialLoss: Math.max(0, round(closure.principalAmount + closure.expectedInterest - netProceeds)) });
    const paid = { interestReceived: round(Number(fd.interestReceived || 0) + amounts.actualInterest), tdsDeducted: round(Number(fd.tdsDeducted || 0) + amounts.tdsAmount) };
    let status: FixedDeposit['status'] = closure.closureType === 'PREMATURE' ? 'PREMATURELY_CLOSED' : 'CLOSED';
    if (closure.closureType === 'PARTIAL') {
      const principalAmount = round(fd.principalAmount - closure.principalAmount);
      const share = principalAmount / fd.principalAmount;
      const expectedInterest = round(fd.expectedInterest * share);
      const expectedTds = round(fd.expectedTds * share);
      const eligibleValue = calculateEligibleValue(principalAmount, fd.eligibleMarginPercentage);
      const next = { principalAmount, expectedInterest, expectedTds, maturityAmount: round(principalAmount + expectedInterest), expectedNetProceeds: round(principalAmount + expectedInterest - expectedTds), eligibleValue, availableAmount: eligibleValue };
      status = inForceAgain({ ...fd, ...next });
      transaction.update(fdRef(fd.id), { ...next, ...paid, status, closureStatus: 'COMPLETED', ...stamped(actor) });
    } else transaction.update(fdRef(fd.id), { ...paid, status, closureStatus: 'COMPLETED', availableAmount: 0, ...stamped(actor) });
    audit(transaction, actor, { recordType: 'CLOSURE', recordId: closure.id, fdId: fd.id, action: 'CLOSURE_COMPLETED', summary: `${closureSummary(closure)}: ${formatFdCurrency(netProceeds, fd.currency)} received`, newValue: { netProceeds, status }, approvalReference: input.bankReference.trim(), page: `/fixed-deposit/${fd.id}` });
  });
}

/* ── replacements ───────────────────────────────────────────────────────────────────────────── */

const replacementSummary = (item: Pick<FDReplacementRequest, 'oldFdNumber' | 'replacementFdNumber' | 'replacementAmount'>) =>
  `${formatFdCurrency(item.replacementAmount)} from FD ${item.oldFdNumber} to FD ${item.replacementFdNumber}`;
function assertReplacement(settings: FDSettings, assignment: FDAssignment, fd: FixedDeposit, amount: number, exception: boolean) {
  if (!ACTIVE_ASSIGNMENT_STATUSES.includes(assignment.status)) throw new Error('Only an active assignment can be moved to another FD.');
  if (fd.id === assignment.fdId) throw new Error('Choose another FD.');
  const why = fdHeldBack(fd);
  if (why) throw new Error(`Nothing can be assigned from FD ${fd.fdNumber}: ${why.toLowerCase()}.`);
  const most = Math.min(assignmentOutstanding(assignment), fdFigures(fd).available);
  if (!(amount > 0) || amount > most) throw new Error(`Enter up to ${formatFdCurrency(most)}.`);
  const stops = assignmentFindings(settings, { instrumentType: assignment.instrumentType, bankId: assignment.bankId, bankName: assignment.bankName, until: toDateInput(assignment.obligationEndDate), required: 0 }, [{ fd, amount }]).filter((finding) => finding.level === 'stop');
  if (stops.length && !exception) throw new Error(stops.map((finding) => finding.text).join(' '));
}

export async function requestFdReplacement(input: { assignmentId: string; replacementFdId: string; amount: number; reason: string; exceptionReason?: string }, actor: FDActor): Promise<'PENDING' | 'DONE'> {
  const settings = await loadFDSettings(actor.organizationId);
  const exceptionReason = input.exceptionReason?.trim() || '';
  if (exceptionReason && !settings.allowExceptions) throw new Error('Exceptions are turned off in Data Control.');
  assertFields(settings, 'replacement', { ...input });
  const amount = round(input.amount);
  let told: string[] = [];
  const outcome = await runTransaction(db, async (transaction) => {
    told = [];
    const { record: assignment } = await getRecord<FDAssignment>(transaction, FD_COLLECTIONS.assignments, input.assignmentId, 'The assignment', actor);
    const fd = await getFd(transaction, input.replacementFdId, actor);
    assertReplacement(settings, assignment, fd, amount, Boolean(exceptionReason));
    const reference = doc(collection(db, FD_COLLECTIONS.replacements));
    const approval = needsApproval(settings, 'REPLACEMENT');
    const replacement = { organizationId: assignment.organizationId, oldFdId: assignment.fdId, oldFdNumber: assignment.fdNumber, oldAssignmentId: assignment.id, replacementFdId: fd.id, replacementFdNumber: fd.fdNumber, replacementAmount: amount, reason: input.reason.trim(), exceptionReason, createdBy: actor.userId, createdByName: actor.userName, createdAt: now(), updatedAt: now() };
    const summary = `${replacementSummary(replacement)}, for ${assignment.instrumentType} ${assignment.instrumentNumber}`;
    const asked = approval
      ? raise(transaction, actor, settings, { step: 'REPLACEMENT', recordId: reference.id, organizationId: assignment.organizationId, fdId: assignment.fdId, amount, summary, by: actor }, fdApprovalPlan(settings, amount, Boolean(exceptionReason)))
      : null;
    told = asked?.told ?? [];
    transaction.set(reference, { ...replacement, status: approval ? 'PENDING_APPROVAL' : 'APPROVED', approvalId: asked?.approvalId ?? '' } satisfies Omit<FDReplacementRequest, 'id'>);
    audit(transaction, actor, { recordType: 'REPLACEMENT', recordId: reference.id, fdId: assignment.fdId, action: 'REPLACEMENT_REQUESTED', summary, reason: replacement.reason, page: '/fixed-deposit/assignments' });
    return approval ? ('PENDING' as const) : ('DONE' as const);
  });
  await requestPushDelivery(told);
  return outcome;
}

/** The bank has taken the new FD: it backs the BG or LC from now, and the old one is free. */
export async function completeFdReplacement(replacementId: string, bankReference: string, actor: FDActor) {
  if (!bankReference.trim()) throw new Error('Enter the bank’s reference.');
  const settings = await loadFDSettings(actor.organizationId);
  await runTransaction(db, async (transaction) => {
    const { ref, record: replacement } = await getRecord<FDReplacementRequest>(transaction, FD_COLLECTIONS.replacements, replacementId, 'The replacement', actor);
    if (!['APPROVED', 'BANK_CONFIRMED'].includes(replacement.status)) throw notWaiting('This replacement');
    const { ref: assignmentRef, record: assignment } = await getRecord<FDAssignment>(transaction, FD_COLLECTIONS.assignments, replacement.oldAssignmentId, 'The assignment', actor);
    const oldFd = await getFd(transaction, assignment.fdId, actor);
    const newFd = await getFd(transaction, replacement.replacementFdId, actor);
    const amount = replacement.replacementAmount;
    assertReplacement(settings, assignment, newFd, amount, Boolean(replacement.exceptionReason));
    const reference = doc(collection(db, FD_COLLECTIONS.assignments));
    const { id: _id, ...carried } = assignment;
    transaction.set(reference, { ...carried, fdId: newFd.id, fdNumber: newFd.fdNumber, assignmentAmount: amount, releasedAmount: 0, activeAmount: amount, status: 'ACTIVE', previousFdId: oldFd.id, previousAssignmentId: assignment.id, approvalId: '', reservationId: '', exceptionApproved: Boolean(replacement.exceptionReason), exceptionReason: replacement.exceptionReason || '', assignmentDate: now(), releaseReference: '', createdBy: actor.userId, createdByName: actor.userName, createdAt: now(), ...stamped(actor) });
    moveFd(transaction, actor, newFd, used(assignment, amount));
    moveFd(transaction, actor, oldFd, used(assignment, -amount));
    const left = round(assignmentOutstanding(assignment) - amount);
    transaction.update(assignmentRef, { activeAmount: left, releasedAmount: round(Number(assignment.releasedAmount || 0) + amount), status: left > 0 ? 'PARTIALLY_RELEASED' : 'REPLACED', actualReleaseDate: now(), releaseReference: bankReference.trim(), releasedBy: actor.userId, releasedByName: actor.userName, ...stamped(actor) });
    transaction.update(ref, { status: 'COMPLETED', bankConfirmationReference: bankReference.trim(), updatedAt: now(), newAssignmentId: reference.id });
    audit(transaction, actor, { recordType: 'REPLACEMENT', recordId: replacement.id, fdId: oldFd.id, action: 'REPLACEMENT_COMPLETED', summary: `${replacementSummary(replacement)}: done`, newValue: { newAssignmentId: reference.id, amount }, approvalReference: bankReference.trim(), page: `/fixed-deposit/${newFd.id}` });
  });
}

/* ── checking the balances ──────────────────────────────────────────────────────────────────── */

/** Works out again, from the assignments, what every deposit has in use. Gives how many were wrong. */
export async function recalculateFdUtilization(organizationId: string, actor: FDActor) {
  assertOrganization(organizationId, actor);
  const [deposits, assignments] = await Promise.all([
    rowsOf<FixedDeposit>(FD_COLLECTIONS.deposits, 'organizationId', organizationId),
    rowsOf<FDAssignment>(FD_COLLECTIONS.assignments, 'organizationId', organizationId),
  ]);
  const wrong = deposits.flatMap((fd) => {
    if (fd.isDeleted) return [];
    const linked = assignments.filter((item) => item.fdId === fd.id);
    // Nothing else records what was in use before the FD was entered, so it must not be wiped out.
    const opening = fdOpening(fd, linked);
    const sum = (statuses: string[], type?: 'BG' | 'LC') =>
      linked.filter((item) => statuses.includes(item.status) && (!type || item.instrumentType === type)).reduce((total, item) => total + assignmentOutstanding(item), 0);
    const closed = CLOSED_FD_STATUSES.includes(fd.status);
    const bgUtilizedAmount = closed ? 0 : round(sum(ACTIVE_ASSIGNMENT_STATUSES, 'BG') + opening.bg);
    const lcUtilizedAmount = closed ? 0 : round(sum(ACTIVE_ASSIGNMENT_STATUSES, 'LC') + opening.lc);
    const reservedAmount = closed ? 0 : round(sum(RESERVED_ASSIGNMENT_STATUSES));
    const { eligible } = fdFigures(fd);
    const next = {
      bgUtilizedAmount,
      lcUtilizedAmount,
      reservedAmount,
      totalUtilizedAmount: round(bgUtilizedAmount + lcUtilizedAmount + reservedAmount),
      eligibleValue: eligible,
      availableAmount: closed ? 0 : calculateAvailableAmount(eligible, bgUtilizedAmount, lcUtilizedAmount, reservedAmount),
    };
    const status = deriveOperationalStatus({ ...fd, ...next });
    const same = status === fd.status && (Object.keys(next) as Array<keyof typeof next>).every((key) => Math.abs(Number(fd[key] ?? NaN) - next[key]) < 0.005);
    return same ? [] : [{ id: fd.id, changes: { ...next, status } }];
  });
  // A batch takes 500 writes.
  for (let start = 0; start < wrong.length; start += 400) {
    const batch = writeBatch(db);
    wrong.slice(start, start + 400).forEach(({ id, changes }) => batch.update(fdRef(id), { ...changes, ...stamped(actor) }));
    await batch.commit();
  }
  return wrong.length;
}
