'use client';

import Link from 'next/link';
import dynamic from 'next/dynamic';
import React, { Suspense, useState, useEffect, useMemo, useRef } from 'react';
import { useParams, useSearchParams } from 'next/navigation';
import {
  ShieldAlert,
  Pencil,
  RotateCcw,
  XCircle,
  Check,
  Loader2,
  AlertTriangle,
  Download,
  Search,
  SlidersHorizontal,
  X,
  ArrowRightLeft,
} from 'lucide-react';

import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { Table, TableBody, TableCell, TableEmpty, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { TableCard } from '@/components/shared/table-card';
import { DataList, type ListColumn } from '@/components/shared/data-list';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Sheet, SheetContent, SheetDescription, SheetFooter, SheetHeader, SheetTitle } from '@/components/ui/sheet';
import { Skeleton } from '@/components/ui/skeleton';
// Bill Tracking's filter toolbar, so this list filters exactly like the Bill Register.
import { BtToolbar, DrawerInput, DrawerSelect, ToolbarSelect } from '@/components/bill-tracking/bt-toolbar';
import { useToast } from '@/hooks/use-toast';
import { useIsMobile } from '@/hooks/use-mobile';
import { db } from '@/lib/firebase';
import {
  collection,
  getDocs,
  doc,
  onSnapshot,
  runTransaction,
  Timestamp,
  query,
  where,
  type DocumentReference,
  type QueryDocumentSnapshot,
} from 'firebase/firestore';
import type { DailyFlowEvent, DailyRequisitionEntry, Department, Project, User, WorkflowStep } from '@/lib/types';
import { formatINRCompact } from '@/lib/bill-tracking/money';
import { cn } from '@/lib/utils';
import { balanceOf, isPaymentLocked, paidOf, payRequisitionsHref, voucherHref } from '@/lib/requisition-progress';
import { useActivityLogger } from '@/hooks/useActivityLogger';
import { diffFields, type FieldChange } from '@/lib/activity-logger';
import { ACTIVITY_MODULES } from '@/lib/activity-modules';
import { format, formatDistanceToNowStrict } from 'date-fns';
import { useAuthorization } from '@/hooks/useAuthorization';
import { useAuth } from '@/components/auth/AuthProvider';
import { Checkbox } from '@/components/ui/checkbox';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { GstTdsVerificationDialog } from '@/components/daily-requisition/GstTdsVerificationDialog';
import { useDailyRequisitionWorkflowSteps } from '@/components/daily-requisition/nav';
import {
  cardActions,
  DueText,
  OpenRequisitionButton,
  PINNED_CELL,
  PINNED_HEAD,
  QUEUE_ROW,
  QUEUE_ROW_PICKED,
  QUEUE_TABLE,
  QueueTextCell,
  RowActions,
  type QueueAction,
} from '@/components/daily-requisition/queue-list';
import { useNow, useStepDeadlines } from '@/components/daily-requisition/step-deadline';
import {
  dailyPageContainerClass,
  dailyQueueStatClass,
  dailyQueueTabClass,
  dailyQueueTabListClass,
  dailySurfaceCardClass,
} from '@/components/daily-requisition/module-shell';
import { PageHeader } from '@/components/shared/page-header';
import { sendPaymentNotices, type PaymentNotice } from '@/lib/payment-notices';
import { dailyStepSlug, PAYMENT_PAGE_SLUG } from '@/lib/daily-requisition-settings';
import {
  allowsHandOver,
  arrivalNotices,
  assignedStageOf,
  figuresMoved,
  heldStep,
  holdForMove,
  isHeld,
  longestWaitingFirst,
  noticeRequisition,
  PAYMENT_PAGE_NAME,
  placeSteps,
  planReviseToApproval,
  receivedStampOn,
  resolveStepAssignees,
  ROLE_PERMISSION_PAGE,
  shortHolders,
  stageOfStatus,
  stagePermissionPage,
  stepNameAt,
  stepNamesUser,
  stepNamesUserFor,
  stepWorkLabel,
  takeSourcesOf,
  verifiesGst,
  waitingSince,
  type StageRole,
} from '@/lib/daily-requisition-flow';
import {
  HandOverDialog,
  StageAssignedView,
  TakeEarlyPanel,
  VerificationStepView,
} from '@/components/daily-requisition/workflow-flow';

// Loaded when a requisition is first opened: most visits only work the list.
const ViewDailyRequisitionDialog = dynamic(() => import('@/components/daily-requisition/ViewDailyRequisitionDialog'), {
  ssr: false,
});

/* ──────────────────── helpers ──────────────────── */

/**
 * The slug a stage is reached at. One definition (src/lib/daily-requisition-settings.ts), shared
 * with the menus and Workflow Configuration — a second copy here is one stage rename away from a
 * page the menu links to but this function cannot resolve.
 */
const toSlug = dailyStepSlug;

/**
 * The payment page, which is no workflow step: always there after the last one, at its own address
 * (PAYMENT_PAGE_SLUG). It pays — by hand, or through Bank Balance vouchers — for whoever holds the
 * Processed for Payment permissions; nobody is named on it.
 */
const PAYMENT_PAGE_STEP = {
  id: 'payment',
  key: 'payment-page',
  name: PAYMENT_PAGE_NAME,
  tat: 0,
  assignmentType: 'User-based',
  assignedTo: [],
  actions: ['Mark as Received for Payment'],
  upload: 'Not Required',
} as WorkflowStep;

const formatCurrency = (amount: number) =>
  new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR' }).format(amount);

const DAY_MS = 24 * 60 * 60 * 1000;
/** Where the step sets no turnaround (the payment page), a requisition waiting longer than this is overdue. */
const OVERDUE_DAYS = 30;
/** The Age filter's choices: waiting more than this many days. */
const AGE_OPTIONS = [7, 15, 30, 60, 90];

/** The selection bar's tint. */
const SELECTION_BAR = 'bg-emerald-50';
/** A keyboard shortcut's key, on a button or in the search box; a phone has no keyboard to press it on. */
const KBD = 'max-sm:hidden rounded border px-1.5 font-mono text-[11px] leading-4';

/** Keeps a click on a cell's own controls (tick box, buttons, links) from also opening the row. */
const stopRowOpen = (event: React.MouseEvent) => event.stopPropagation();

/** The Indian financial year (April–March) a day falls in, by the year it starts. */
const fyStartOf = (date: Date) => (date.getMonth() >= 3 ? date.getFullYear() : date.getFullYear() - 1);
/** "FY 26-27". */
const fyLabel = (start: number) => `FY ${String(start % 100).padStart(2, '0')}-${String((start + 1) % 100).padStart(2, '0')}`;
const startOfDay = (date: Date) => new Date(date.getFullYear(), date.getMonth(), date.getDate());
const asDate = (value: unknown): Date | undefined => {
  const maybe = value as { toDate?: () => Date } | null | undefined;
  if (maybe && typeof maybe.toDate === 'function') return maybe.toDate();
  if (typeof value === 'string' || typeof value === 'number') {
    const parsed = new Date(value);
    return Number.isNaN(parsed.getTime()) ? undefined : parsed;
  }
  return undefined;
};

/**
 * How long a stage's queue has waited, as a ring: up to a week in green, then amber to a month,
 * overdue in red. Saturated colours, legible on either theme; the figures are also given in text.
 */
function WaitRing({ fresh, aging, overdue }: { fresh: number; aging: number; overdue: number }) {
  const total = fresh + aging + overdue;
  // r = 100 / 2π: the circumference is 100, so a share is its own dash length.
  const r = 15.9155;
  let offset = 25; // start at the top
  const arcs = [
    { value: fresh, color: '#14b8a6' },
    { value: aging, color: '#f59e0b' },
    { value: overdue, color: '#ef4444' },
  ]
    .filter((arc) => arc.value > 0)
    .map((arc) => {
      const share = total ? (arc.value / total) * 100 : 0;
      const out = { ...arc, share, offset };
      offset -= share;
      return out;
    });
  return (
    <svg viewBox="0 0 36 36" className="h-11 w-11 shrink-0" aria-hidden="true">
      <circle cx="18" cy="18" r={r} fill="none" stroke="hsl(var(--muted))" strokeWidth="4.5" />
      {arcs.map((arc) => (
        <circle
          key={arc.color}
          cx="18"
          cy="18"
          r={r}
          fill="none"
          stroke={arc.color}
          strokeWidth="4.5"
          strokeDasharray={`${arc.share} ${100 - arc.share}`}
          strokeDashoffset={arc.offset}
        />
      ))}
    </svg>
  );
}

/** Whether the list is in step with the database right now. */
function LiveBadge({ live }: { live: boolean }) {
  return (
    <span
      className={cn(
        'inline-flex items-center gap-1.5 rounded-full border px-2 py-0.5 text-xs font-medium',
        live ? 'border-emerald-200 bg-emerald-50 text-emerald-700' : 'border-slate-200 bg-slate-50 text-slate-600',
      )}
      title={live ? 'Changes made by anyone show here as they happen.' : 'Not connected — the list may be out of date.'}
    >
      <span className={cn('h-1.5 w-1.5 rounded-full', live ? 'animate-pulse bg-emerald-500' : 'bg-slate-400')} aria-hidden="true" />
      {live ? 'Live' : 'Offline'}
    </span>
  );
}

/**
 * Only a requisition awaiting payment with nothing paid on it yet can be marked Paid by hand. Once a
 * voucher has paid part of it, the rest has to be paid by voucher too.
 */
const isManuallyPayable = (entry: Pick<DailyRequisitionEntry, 'status' | 'paidAmount' | 'payments'>) =>
  entry.status === 'Received for Payment' && !isPaymentLocked(entry);

/** Requisitions per transaction. Each can write itself and its expense request, within the limit of 500. */
const MOVE_CHUNK = 200;

/** Reception Nos for an activity log's record reference: the first few, then how many more. */
const REF_CAP = 10;
const refList = (receptionNos: string[]) =>
  receptionNos.length > REF_CAP
    ? `${receptionNos.slice(0, REF_CAP).join(', ')} +${receptionNos.length - REF_CAP} more`
    : receptionNos.join(', ');

/** An expense request's `receptionDate` (`yyyy-MM-dd`) for a requisition, as the entry sheet writes it. */
function receptionDateOf(entry: { date?: unknown; createdAt?: unknown }): string {
  const asDate = (value: any): Date | null =>
    value?.toDate instanceof Function
      ? value.toDate()
      : typeof value === 'string' || typeof value === 'number'
        ? new Date(value)
        : null;
  const date = asDate(entry.date) ?? asDate(entry.createdAt);
  return format(date && !Number.isNaN(date.getTime()) ? date : new Date(), 'yyyy-MM-dd');
}

interface MoveOptions {
  /** Extra fields, worked out from the requisition as it stands when the write happens. */
  fields?: (current: DailyRequisitionEntry) => Record<string, unknown>;
  /** Leave alone any requisition with money paid against it. Used when sending back or cancelling. */
  refusePaid?: boolean;
  /** Cancelling frees the linked expense request. Returning a cancelled requisition takes it back. */
  expenseLink?: 'release' | 'restore';
  /** It goes back to be worked again, so the people it goes back to are told. */
  sentBack?: boolean;
  /** Why it was sent back or cancelled: kept in the activity log and told to whoever is notified. */
  reason?: string;
  /** Added to the activity log's details. */
  logDetails?: Record<string, string | number | boolean>;
}

/** What a move did to one requisition, for its own audit log row. */
interface MovedRecord {
  entry: EnrichedEntry;
  /** Its status as the transaction read it. */
  from: string;
  /** Fields besides status the move rewrote (e.g. a cleared verification), as from/to. */
  changes: Record<string, FieldChange>;
  requestsReleased: number;
  requestsRelinked: number;
  /** The Verification step it landed at, when the move handed it into one. */
  heldAtName?: string;
  /** Who to tell about it once the move is saved. */
  notices: PaymentNotice[];
}

/** A move that is asked about, with its reason, before it is saved. */
interface Asking {
  kind: 'cancel' | 'return' | 'reopen';
  /** As they were when it was asked: the save re-reads each and leaves out any that has changed. */
  entries: EnrichedEntry[];
}

interface MoveSkips {
  /** Money has been paid against it. */
  paid: number;
  /** Its status changed after this page loaded, or it is gone. */
  changed: number;
  /** A cancelled entry whose expense request has since been received as another requisition. */
  reReceived: number;
  /** For the toast: the last such request, and the Reception No it is linked to now. */
  reReceivedAs?: { depNo: string; receptionNo: string };
}

/** The toast after a move: what moved, and how many were skipped and why. */
function moveToast(
  targets: Array<{ receptionNo: string }>,
  movedCount: number,
  to: string,
  skipped: MoveSkips,
  failed: boolean,
): { title: string; description: string; variant?: 'destructive' } {
  const skippedCount = skipped.paid + skipped.changed + skipped.reReceived;

  // A single row that was refused: name it and say why.
  if (targets.length === 1 && skippedCount === 1) {
    const no = targets[0].receptionNo;
    const description = skipped.paid
      ? `${no} has payments against it, so it was left as it is. Reverse its voucher in the Bank Balance Cheque Register first.`
      : skipped.reReceived
        ? skipped.reReceivedAs
          ? `DEP ${skipped.reReceivedAs.depNo} was received again as ${skipped.reReceivedAs.receptionNo} — cannot restore ${no}.`
          : `${no} can't be reopened: its expense request has been received again as another requisition.`
        : `${no} was left as it is: it changed after this page loaded.`;
    return { title: 'Not updated', description, variant: 'destructive' };
  }

  const reasons = [
    skipped.paid ? `${skipped.paid} with payments against ${skipped.paid === 1 ? 'it' : 'them'} (reverse the voucher in the Cheque Register first)` : '',
    skipped.changed ? `${skipped.changed} changed after this page loaded` : '',
    skipped.reReceived ? `${skipped.reReceived} whose expense request has been received again` : '',
  ].filter(Boolean);
  const skippedText = skippedCount > 0 ? `Skipped ${skippedCount}: ${reasons.join('; ')}.` : '';
  const movedText =
    movedCount === 0
      ? ''
      : targets.length === 1
        ? `${targets[0].receptionNo} updated to "${to}".`
        : `${movedCount} ${movedCount === 1 ? 'entry' : 'entries'} updated to "${to}".`;
  const sentence = (...parts: string[]) => parts.filter(Boolean).join(' ');

  if (failed) {
    return {
      title: 'Error',
      description: sentence('Failed to update entries.', movedCount > 0 ? `${movedCount} were updated before the error.` : '', skippedText),
      variant: 'destructive',
    };
  }
  if (movedCount === 0) return { title: 'Nothing updated', description: skippedText, variant: 'destructive' };
  return { title: skippedCount > 0 ? 'Partly updated' : 'Success', description: sentence(movedText, skippedText) };
}

function StepPageSkeleton() {
  return (
    <div className={`${dailyPageContainerClass} space-y-3`}>
      <Skeleton className="h-44 w-full rounded-xl" />
      <Skeleton className="h-9 w-full sm:w-96" />
      <Skeleton className="h-96 w-full rounded-xl" />
    </div>
  );
}

/* ──────────────────── tab / status config per step position ──────────────────── */

interface TabDef {
  key: string;
  label: string;
  statuses: string[];
  showBulkCheckbox?: boolean;
}

interface StepConfig {
  queryStatuses: string[];
  tabs: TabDef[];
  bulkAction?: {
    tabKey: string;
    label: string;
    newStatus: string;
    extraFields?: Record<string, any>;
    /** The key that runs it on the selection (lower case). */
    shortcut: string;
  };
  /** What "done today" means at this stage, beside the tabs. */
  doneTodayLabel: string;
  /** Step descriptions shown in the page header */
  description: string;
  /** Metric hints per tab index */
  metricHints: string[];
}

/**
 * Returns the status config for a dynamic step position.
 * `dynamicIndex` is 0-based starting from the **first dynamic step** (Entry Sheet is excluded).
 */
/** A stage's works in their order, as `dynamicIndex` numbers them (0 receiving, 1 GST & TDS, 2 payment). */
const JOB_ORDER: readonly StageRole[] = ['receiving', 'gst', 'payment'];

function getStepConfig(dynamicIndex: number, options: { verifies?: boolean } = {}): StepConfig {
  // GST & TDS work on a stage that sends for payment without verifying: it sends what was received.
  if (dynamicIndex === 1 && options.verifies === false) {
    return {
      queryStatuses: ['Received', 'Verified', 'Needs Review'],
      tabs: [
        { key: 'verified', label: 'Ready for payment', statuses: ['Received', 'Verified'], showBulkCheckbox: true },
        { key: 'needs-review', label: 'Needs Review', statuses: ['Needs Review'] },
      ],
      bulkAction: { tabKey: 'verified', label: 'Send for Payment', newStatus: 'Received for Payment', shortcut: 's' },
      doneTodayLabel: 'Sent today',
      description: 'Send received entries on for payment.',
      metricHints: ['Ready to be sent for payment', 'Mismatch or follow-up required'],
    };
  }
  switch (dynamicIndex) {
    case 0: // e.g., "Receiving at Finance"
      return {
        queryStatuses: ['Pending', 'Received', 'Cancelled'],
        tabs: [
          { key: 'pending', label: 'Pending', statuses: ['Pending'], showBulkCheckbox: true },
          { key: 'received', label: 'Received', statuses: ['Received'] },
          { key: 'cancelled', label: 'Cancelled', statuses: ['Cancelled'] },
        ],
        bulkAction: { tabKey: 'pending', label: 'Mark as Received', newStatus: 'Received', shortcut: 'r' },
        doneTodayLabel: 'Received today',
        description: 'Receive incoming entries, keep exceptions visible, and pass the right set forward to verification.',
        metricHints: ['Waiting to be received', 'Ready for verification', 'Requires follow-up'],
      };
    case 1: // e.g., "GST & TDS Verification"
      return {
        queryStatuses: ['Received', 'Verified', 'Needs Review'],
        tabs: [
          { key: 'pending', label: 'Pending Verification', statuses: ['Received'] },
          { key: 'verified', label: 'Verified', statuses: ['Verified'], showBulkCheckbox: true },
          { key: 'needs-review', label: 'Needs Review', statuses: ['Needs Review'] },
        ],
        bulkAction: { tabKey: 'verified', label: 'Send for Payment', newStatus: 'Received for Payment', shortcut: 's' },
        doneTodayLabel: 'Verified today',
        description: 'Validate deductions, rework mismatches, and hand verified entries to the payment stage.',
        metricHints: ['Awaiting verification', 'Ready for payment', 'Mismatch or follow-up required'],
      };
    case 2: // e.g., "Processed for Payment"
      return {
        queryStatuses: ['Received for Payment', 'Partially Paid', 'Paid'],
        tabs: [
          // 'Partially Paid' is set by Bank Balance payment vouchers; the rest is still due, so it stays pending.
          { key: 'pending', label: 'Pending', statuses: ['Received for Payment', 'Partially Paid'], showBulkCheckbox: true },
          { key: 'paid', label: 'Paid', statuses: ['Paid'] },
        ],
        bulkAction: { tabKey: 'pending', label: 'Mark as Paid', newStatus: 'Paid', shortcut: 'p' },
        doneTodayLabel: 'Paid today',
        description: 'Manage verified entries that are waiting for final payment and keep paid items visible for traceability.',
        metricHints: ['Awaiting final confirmation', 'Completed disbursements'],
      };
    default:
      return {
        queryStatuses: ['Pending'],
        tabs: [{ key: 'all', label: 'All Entries', statuses: ['Pending'] }],
        doneTodayLabel: 'Done today',
        description: 'View and manage entries at this workflow stage.',
        metricHints: ['Total entries'],
      };
  }
}

/* ──────────────────── enriched entry type ──────────────────── */

type EnrichedEntry = DailyRequisitionEntry & {
  id: string;
  projectName: string;
  departmentName: string;
  receivedByName?: string;
  dateText: string;
  /** Its date as a local yyyy-MM-dd, for the date filter; '' without one. */
  dateKey: string;
  receivedAtText?: string;
  verifiedAtText?: string;
  paidAtText?: string;
  /** Whole days it has waited at this stage, or null once it has left it. */
  ageDays: number | null;
  /** Since when it has waited at this stage, in ms (waitingSince), or null once it has left it. */
  since: number | null;
  /** The financial year its date falls in, by the year it starts; null without a date. */
  fyStart: number | null;
  /** When this stage's own step was done today (received, verified, paid). */
  doneToday: boolean;
  /** Who it was handed to at this stage, by name; '' when it is with the stage as a whole. */
  assignedNames: string;
  /** The same in a column's width: "Ramesh +2", "You +1". */
  assignedShort: string;
  /** Handed to the signed-in person at this stage. */
  assignedToMe: boolean;
};

/** The Assigned filter: anyone, handed to me, handed to someone, or with the stage as a whole. */
type AssignedFilter = '' | 'me' | 'assigned' | 'unassigned';

/** Names for the ids a requisition carries. */
interface Lookups {
  projects: Map<string, string>;
  departments: Map<string, string>;
  users: Map<string, string>;
}

/* ══════════════════════════════════════════════════════════════
   MAIN COMPONENT
   ══════════════════════════════════════════════════════════════ */

function DynamicWorkflowStepContent() {
  const params = useParams();
  const stepSlug = (params?.step as string) ?? '';
  const searchParams = useSearchParams();
  const { toast } = useToast();
  const { user } = useAuth();
  const { can, isLoading: isAuthLoading } = useAuthorization();
  const { log } = useActivityLogger(ACTIVITY_MODULES.DAILY_REQUISITION);

  /* ── workflow, live: a change saved in Workflow Configuration reaches a page already open ── */
  const { steps: workflowSteps, isLoading: workflowLoading } = useDailyRequisitionWorkflowSteps();
  /** The step this address names. A stage does the works its buttons claim (placeSteps). */
  const located = useMemo(() => {
    // The payment page: always there, after the last step, whatever the workflow holds.
    if (stepSlug === PAYMENT_PAGE_SLUG) return { step: PAYMENT_PAGE_STEP, index: -1, jobs: [2], isVerification: false };
    const index = workflowSteps.findIndex((step) => toSlug(step.name) === stepSlug);
    if (index < 0) return null;
    const placed = placeSteps(workflowSteps)[index];
    return {
      step: workflowSteps[index],
      index,
      jobs: placed.roles.map((role) => JOB_ORDER.indexOf(role)),
      isVerification: placed.role === 'verification',
    };
  }, [stepSlug, workflowSteps]);
  const currentStep: WorkflowStep | null = located?.step ?? null;
  /** The step's position in the whole workflow, Verification steps included. */
  const stepIndex = located?.index ?? -1;
  /** Set when the slug names a Verification step, which has a page of its own. */
  const verificationIndex = located?.isVerification ? located.index : null;
  /** The built-in works this stage does (its ticked buttons decide), as job positions: 0 receiving, 1 GST & TDS, 2 payment. */
  const jobs = located?.jobs ?? [];
  const workflowNotFound = !workflowLoading && !located;

  /* ── entries state ── */
  const [lookups, setLookups] = useState<Lookups | null>(null);
  const [requisitionDocs, setRequisitionDocs] = useState<QueryDocumentSnapshot[] | null>(null);
  /** In step with the database right now (not from the offline cache) — the Live badge. */
  const [isLive, setIsLive] = useState(false);
  const [today] = useState(() => startOfDay(new Date()));
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [isUpdating, setIsUpdating] = useState(false);
  const [isMarkPaidOpen, setIsMarkPaidOpen] = useState(false);
  /** A cancel or a return being asked about (its dialog is open while set), and the reason typed. */
  const [asking, setAsking] = useState<Asking | null>(null);
  const [askReason, setAskReason] = useState('');
  /** The requisition whose details are open. */
  const [viewing, setViewing] = useState<EnrichedEntry | null>(null);
  const [isExporting, setIsExporting] = useState(false);
  const [activeTab, setActiveTab] = useState('');
  /** A requisition Finance is sending back with Revise (the dialog is open while set), and its note. */
  const [revising, setRevising] = useState<EnrichedEntry | null>(null);
  const [reviseNote, setReviseNote] = useState('');
  const isMobile = useIsMobile();
  const now = useNow();

  /* ── filters ── */
  const [fyFilter, setFyFilter] = useState('all');
  const [ageFilter, setAgeFilter] = useState<number | null>(null);
  const [dueFilter, setDueFilter] = useState('');
  const [projectFilter, setProjectFilter] = useState('');
  const [departmentFilter, setDepartmentFilter] = useState('');
  // Behind "More filters": the requisition's date range and its net amount.
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [minAmount, setMinAmount] = useState('');
  const [maxAmount, setMaxAmount] = useState('');
  const [isMoreFiltersOpen, setIsMoreFiltersOpen] = useState(false);
  const [assignedFilter, setAssignedFilter] = useState<AssignedFilter>('');
  /** Requisitions being handed over (the hand-over dialog is open while set). */
  const [handOverEntries, setHandOverEntries] = useState<EnrichedEntry[] | null>(null);
  const searchRef = useRef<HTMLInputElement>(null);

  // A `?q=` in the URL, from a link in another module, fills the search. A later link to this page
  // with a different `?q=` replaces it. This is adjusted during render, not in an effect.
  const urlQuery = searchParams?.get('q') ?? '';
  /** `?job=receiving|gst|payment`: which of the stage's works to open. */
  const jobParam = searchParams?.get('job') ?? '';
  const [searchTerm, setSearchTerm] = useState(urlQuery);
  const [appliedUrlQuery, setAppliedUrlQuery] = useState(urlQuery);
  if (appliedUrlQuery !== urlQuery) {
    setAppliedUrlQuery(urlQuery);
    setSearchTerm(urlQuery);
  }

  /* ── which of the stage's works is open ── */
  /** The work chosen on a stage that does several, until another link names one with `?job=`. */
  const [chosenJob, setChosenJob] = useState<{ link: string; job: number } | null>(null);
  const linkKey = `${stepSlug}|${jobParam}`;
  const linkedJob = JOB_ORDER.indexOf(jobParam as StageRole);
  /** The stage's position among the built-in stages (0 receiving, 1 GST & TDS, 2 payment); -1 for none. */
  const dynamicIndex =
    !located || located.isVerification
      ? -1
      : chosenJob?.link === linkKey && located.jobs.includes(chosenJob.job)
        ? chosenJob.job
        : located.jobs.includes(linkedJob)
          ? linkedJob
          : (located.jobs[0] ?? -1);
  /** The built-in stage this page is, by what it does. */
  const stageRole: StageRole | null = JOB_ORDER[dynamicIndex] ?? null;
  /** The step's own time limit, in working hours; 0 where it sets none. */
  const tatHours = Number(currentStep?.tat) || 0;
  const timed = tatHours > 0;
  const deadlineOf = useStepDeadlines(tatHours);

  /* ── GST dialog state ── */
  const [isVerifyDialogOpen, setIsVerifyDialogOpen] = useState(false);
  const [selectedEntry, setSelectedEntry] = useState<EnrichedEntry | null>(null);

  // Whether the stage verifies GST & TDS itself, or only sends on what was received (getStepConfig).
  // Re-verify alone re-checks nothing: without Verify, nothing is verified here.
  const verifiesHere = verifiesGst(currentStep);
  const stepConfig = useMemo(
    () => (dynamicIndex >= 0 ? getStepConfig(dynamicIndex, { verifies: verifiesHere }) : null),
    [dynamicIndex, verifiesHere],
  );

  /* ── permission scope ── */
  // A built-in stage's permissions follow its position, whatever it is named (as the Firestore rules do).
  const permissionScope = currentStep
    ? `Daily Requisition.${stagePermissionPage(dynamicIndex >= 0 ? dynamicIndex : null, currentStep.name)}`
    : '';
  const canViewByRole = permissionScope ? can('View', permissionScope) : false;
  /**
   * Named on this stage in Workflow Configuration, without the stage's permissions: being assigned
   * is the authority (as at a Verification step, and as the Firestore rules allow through the
   * workflow's `stageMembers`). They open the stage and do its work, on the requisitions of the
   * projects and departments the stage names them for.
   */
  const isStageAssignee =
    Boolean(currentStep) && dynamicIndex >= 0 && dynamicIndex <= 2 && stepNamesUser(currentStep as WorkflowStep, user?.id);
  const viaAssignment = !canViewByRole && isStageAssignee;
  const canViewPage = canViewByRole || viaAssignment;

  /* ──────────── 1 ─ entries, live ──────────── */

  const canLoad = !workflowLoading && !isAuthLoading && canViewPage && Boolean(stepConfig);

  // Names for projects, departments and users, read once.
  useEffect(() => {
    if (!canLoad) return;
    let active = true;
    (async () => {
      try {
        const [projectsSnap, departmentsSnap, usersSnap] = await Promise.all([
          getDocs(collection(db, 'projects')),
          getDocs(collection(db, 'departments')),
          getDocs(collection(db, 'users')),
        ]);
        if (!active) return;
        setLookups({
          projects: new Map(projectsSnap.docs.map((d) => [d.id, (d.data() as Project).projectName])),
          departments: new Map(departmentsSnap.docs.map((d) => [d.id, (d.data() as Department).name])),
          users: new Map(
            usersSnap.docs.map((d) => {
              const u = d.data() as User;
              return [d.id, u.name || u.email || d.id];
            }),
          ),
        });
      } catch (error) {
        console.error('Error loading names:', error);
        // The list still shows, with ids where names would be.
        if (active) setLookups({ projects: new Map(), departments: new Map(), users: new Map() });
      }
    })();
    return () => {
      active = false;
    };
  }, [canLoad]);

  // The stage's requisitions, live: a change anyone makes — here, on the Entry Sheet, or a voucher
  // in Bank Balance — shows without a reload. Metadata changes too, so the badge knows when the
  // list is only the offline cache.
  useEffect(() => {
    if (!canLoad || !stepConfig) return;
    const statuses = stepConfig.queryStatuses;
    const source =
      statuses.length <= 10
        ? query(collection(db, 'dailyRequisitions'), where('status', 'in', statuses))
        : collection(db, 'dailyRequisitions');
    return onSnapshot(
      source,
      { includeMetadataChanges: true },
      (snap) => {
        setRequisitionDocs(snap.docs);
        setIsLive(!snap.metadata.fromCache);
      },
      (error) => {
        console.error('Error fetching entries:', error);
        setIsLive(false);
        setRequisitionDocs((current) => current ?? []);
        if (error.code === 'failed-precondition') {
          toast({
            title: 'Database Index Required',
            description: 'This query requires a composite index. Check your Firebase console.',
            variant: 'destructive',
            duration: 10000,
          });
        } else {
          toast({ title: 'Error', description: 'Failed to fetch entries.', variant: 'destructive' });
        }
      },
    );
  }, [canLoad, stepConfig, toast]);

  const isLoading = canLoad && (!requisitionDocs || !lookups);

  const entries = useMemo<EnrichedEntry[]>(() => {
    if (!requisitionDocs || !lookups || !stepConfig) return [];
    const queryStatuses = stepConfig.queryStatuses;
    const todayMs = today.getTime();
    const isToday = (date: Date | undefined) => Boolean(date) && startOfDay(date as Date).getTime() === todayMs;
    const placed = placeSteps(workflowSteps);

    const data: EnrichedEntry[] = requisitionDocs
      .filter((d) => queryStatuses.includes((d.data() as any).status))
      // Held at a Verification step before this stage: it is that step's until verified — before
      // Finance too, where it is still Pending. (Receiving at Finance still lists what it received,
      // wherever it went next.)
      .filter((d) => {
        const raw = d.data() as DailyRequisitionEntry;
        if (!isHeld(workflowSteps, raw)) return true;
        return dynamicIndex === 0 && (raw.status || 'Pending') !== 'Pending';
      })
      // Here by assignment alone: only what the stage names this person for, and what was handed to them.
      .filter((d) => {
        if (!viaAssignment || !currentStep) return true;
        const raw = d.data() as DailyRequisitionEntry;
        const me = user?.id ?? '';
        return (
          resolveStepAssignees(currentStep, raw).includes(me) ||
          (stepIndex >= 0 && assignedStageOf(placed, raw)?.index === stepIndex && (raw.assignedTo ?? []).includes(me))
        );
      })
      .map((d) => {
        const raw = d.data() as DailyRequisitionEntry;
        const dateTs = asDate(raw.date) ?? asDate(raw.createdAt);
        const receivedAtTs = asDate(raw.receivedAt);
        const verifiedAtTs = asDate(raw.verifiedAt);
        const paidAtTs = asDate(raw.paidAt) ?? asDate(raw.lastPaidAt);

        // How long it has waited at this stage, by the rule every queue uses (waitingSince); nothing
        // on a tab whose requisitions have left it.
        const since = stageOfStatus(raw.status) === stageRole ? waitingSince(placed, raw) : null;
        // Handed to someone at this stage (an assignment elsewhere, or one that has lapsed, is not shown).
        const assignedHere = stepIndex >= 0 && assignedStageOf(placed, raw)?.index === stepIndex ? raw.assignedTo ?? [] : [];
        const assignedTo = assignedHere.map((id) => lookups.users.get(id) || id);
        const assignedToMe = Boolean(user?.id) && assignedHere.includes(user?.id ?? '');
        const doneAt = dynamicIndex === 0 ? receivedAtTs : dynamicIndex === 1 ? verifiedAtTs : paidAtTs;

        return {
          ...raw,
          id: d.id,
          projectName: lookups.projects.get(raw.projectId) || 'N/A',
          departmentName: lookups.departments.get(raw.departmentId) || raw.departmentId || '(No department)',
          receivedByName: raw.receivedById ? lookups.users.get(raw.receivedById) : undefined,
          dateText: dateTs ? format(dateTs, 'dd MMM, yyyy') : raw.date ? String(raw.date) : '',
          dateKey: dateTs ? format(dateTs, 'yyyy-MM-dd') : '',
          receivedAtText: receivedAtTs ? format(receivedAtTs, 'PPpp') : undefined,
          verifiedAtText: verifiedAtTs ? format(verifiedAtTs, 'PPpp') : undefined,
          paidAtText: asDate(raw.paidAt) ? format(asDate(raw.paidAt) as Date, 'dd MMM, yyyy HH:mm') : undefined,
          ageDays: since === null ? null : Math.max(0, Math.round((todayMs - startOfDay(new Date(since)).getTime()) / DAY_MS)),
          since,
          fyStart: dateTs ? fyStartOf(dateTs) : null,
          doneToday: isToday(doneAt),
          assignedNames: assignedTo.join(', '),
          assignedShort: shortHolders(assignedTo, assignedToMe),
          assignedToMe,
        };
      });

    // Most recent first: paid, verified, received or created, whichever is latest to have happened.
    const latest = (entry: EnrichedEntry) =>
      (asDate(entry.paidAt) ?? asDate(entry.verifiedAt) ?? asDate(entry.receivedAt) ?? asDate(entry.createdAt))?.getTime() ?? 0;
    data.sort((a, b) => latest(b) - latest(a));
    return data;
  }, [requisitionDocs, lookups, stepConfig, dynamicIndex, stageRole, today, workflowSteps, stepIndex, user?.id, viaAssignment, currentStep]);

  /* ──────────── 2 ─ what each tab shows ──────────── */

  // The FY picker scopes the whole page: the tabs, their figures and the header's.
  const scoped = useMemo(
    () => (fyFilter === 'all' ? entries : entries.filter((entry) => String(entry.fyStart) === fyFilter)),
    [entries, fyFilter],
  );
  const fyOptions = useMemo(
    () => [...new Set(entries.map((entry) => entry.fyStart).filter((fy): fy is number => fy !== null))].sort((a, b) => b - a),
    [entries],
  );
  // The projects and departments the stage holds, for Add filter.
  const projectOptions = useMemo(
    () =>
      [...new Map(scoped.map((entry) => [entry.projectId, entry.projectName])).entries()]
        .filter(([id]) => Boolean(id))
        .sort((a, b) => a[1].localeCompare(b[1])),
    [scoped],
  );
  const departmentOptions = useMemo(
    () =>
      [...new Map(scoped.map((entry) => [entry.departmentId, entry.departmentName])).entries()]
        .filter(([id]) => Boolean(id))
        .sort((a, b) => a[1].localeCompare(b[1])),
    [scoped],
  );

  const tabEntries = useMemo(() => {
    if (!stepConfig) return {};
    const map: Record<string, EnrichedEntry[]> = {};
    const t = searchTerm.trim().toLowerCase();
    const min = minAmount === '' ? null : Number(minAmount);
    const max = maxAmount === '' ? null : Number(maxAmount);
    const isLate = (entry: EnrichedEntry) => {
      const deadline = deadlineOf(entry.since);
      return deadline !== null && deadline < now;
    };
    const passesFilters = (entry: EnrichedEntry) =>
      (ageFilter === null || (entry.ageDays ?? 0) > ageFilter) &&
      (!timed || dueFilter === '' || (entry.since !== null && isLate(entry) === (dueFilter === 'overdue'))) &&
      (!projectFilter || entry.projectId === projectFilter) &&
      (!departmentFilter || entry.departmentId === departmentFilter) &&
      // An undated requisition only shows while no date range is set.
      (!dateFrom || (Boolean(entry.dateKey) && entry.dateKey >= dateFrom)) &&
      (!dateTo || (Boolean(entry.dateKey) && entry.dateKey <= dateTo)) &&
      (min === null || Number.isNaN(min) || (Number(entry.netAmount) || 0) >= min) &&
      (max === null || Number.isNaN(max) || (Number(entry.netAmount) || 0) <= max) &&
      (assignedFilter === '' ||
        (assignedFilter === 'me' && entry.assignedToMe) ||
        (assignedFilter === 'assigned' && entry.assignedNames !== '') ||
        (assignedFilter === 'unassigned' && entry.assignedNames === ''));

    stepConfig.tabs.forEach((tab) => {
      const found = scoped.filter(
        (entry) =>
          tab.statuses.includes(entry.status) &&
          passesFilters(entry) &&
          ((entry.receptionNo || '').toLowerCase().includes(t) ||
            // The Expenses request no., so a link from a request finds its requisition.
            (entry.depNo || '').toLowerCase().includes(t) ||
            entry.projectName.toLowerCase().includes(t) ||
            (entry.partyName || '').toLowerCase().includes(t) ||
            entry.departmentName.toLowerCase().includes(t) ||
            (entry.receivedByName || '').toLowerCase().includes(t) ||
            (entry.payments ?? []).some((payment) => (payment.voucherNo || '').toLowerCase().includes(t)))
      );
      // What still waits here, longest waiting first; what has left the stage, latest first.
      map[tab.key] = tab.statuses.some((status) => stageOfStatus(status) === stageRole) ? found.sort(longestWaitingFirst) : found;
    });
    return map;
  }, [scoped, stepConfig, stageRole, searchTerm, ageFilter, timed, dueFilter, deadlineOf, now, projectFilter, departmentFilter, dateFrom, dateTo, minAmount, maxAmount, assignedFilter]);

  /** Every filter set, wherever it is set. */
  const activeFilterCount = [
    fyFilter !== 'all',
    projectFilter,
    departmentFilter,
    timed && dueFilter,
    ageFilter !== null,
    searchTerm.trim(),
    assignedFilter,
    dateFrom,
    dateTo,
    minAmount,
    maxAmount,
  ].filter(Boolean).length;

  // The open tab: the first until one is chosen.
  const tabValue = stepConfig?.tabs.some((tab) => tab.key === activeTab) ? activeTab : (stepConfig?.tabs[0]?.key ?? '');
  const openTab = stepConfig?.tabs.find((tab) => tab.key === tabValue);
  const visibleEntries = useMemo(() => tabEntries[tabValue] ?? [], [tabEntries, tabValue]);

  /* ──────────── 3 ─ who may do what, requisition by requisition ──────────── */

  const stepActions = useMemo(() => new Set(currentStep?.actions || []), [currentStep]);

  // Each button the stage offers (Workflow Configuration), for whoever holds its permission, on any
  // requisition; or for whoever the stage names for the requisition's own project or department
  // (being assigned is the authority to do its work, and only there); or, for the stage's own work,
  // whoever it was handed to. Revise is the stage's Return to Pending under another name, Reject its
  // Cancel; each shows as it was ticked.
  const holds = (...actions: string[]) => Boolean(permissionScope) && actions.some((action) => can(action, permissionScope));
  const ticked = (...names: string[]) => names.some((name) => stepActions.has(name));
  const named = (entry: EnrichedEntry) => isStageAssignee && stepNamesUserFor(currentStep, entry, user?.id);
  const withMe = (entry: EnrichedEntry) => entry.assignedToMe && stageOfStatus(entry.status) === stageRole;

  const canReceiveEntry = (entry: EnrichedEntry) =>
    entry.status === 'Pending' && ticked('Mark as Received') && (holds('Mark as Received') || named(entry) || withMe(entry));
  const canReturnEntry = (entry: EnrichedEntry) =>
    ticked('Return to Pending', 'Revise') && !isPaymentLocked(entry) && (holds('Return to Pending') || named(entry));
  const returnLabel = stepActions.has('Return to Pending') ? 'Return to Pending' : 'Revise';
  // Cancelling is granted as Cancel or as Reject, on the stage's own page or on Receiving at Finance's.
  const cancelByRole = holds('Cancel', 'Reject') || ['Cancel', 'Reject'].some((action) => can(action, `Daily Requisition.${ROLE_PERMISSION_PAGE.receiving}`));
  const canCancelEntry = (entry: EnrichedEntry) =>
    entry.status !== 'Cancelled' && ticked('Cancel', 'Reject') && !isPaymentLocked(entry) && (cancelByRole || named(entry));
  const cancelLabel = stepActions.has('Cancel') ? 'Cancel' : 'Reject';
  const canVerifyEntry = (entry: EnrichedEntry) => ticked('Verify', 'Verified') && (holds('Verify') || named(entry) || withMe(entry));
  const canReverifyEntry = (entry: EnrichedEntry) => ticked('Re-verify') && (holds('Re-verify') || named(entry) || withMe(entry));
  /** Finance's Revise (or Send Back) on what it has not received: back to the last step before Finance (planReviseToApproval). */
  const reviseLabel = stepActions.has('Revise') ? 'Revise' : 'Send Back';
  const revisesBack =
    dynamicIndex === 0 && ticked('Revise', 'Send Back') && placeSteps(workflowSteps).some((p) => p.role === 'verification' && p.segment === 0);
  const canReviseEntry = (entry: EnrichedEntry) =>
    revisesBack && entry.status === 'Pending' && (holds('Return to Pending') || named(entry));
  const canSendEntry = (entry: EnrichedEntry) =>
    stepActions.has('Send for Payment') &&
    (can('Mark as Received for Payment', `Daily Requisition.${ROLE_PERMISSION_PAGE.payment}`) ||
      named(entry) ||
      // Handed over, it is sent on once verified (as the Firestore rules have it).
      (withMe(entry) && entry.status === 'Verified'));
  const canPayEntry = (entry: EnrichedEntry) =>
    isManuallyPayable(entry) &&
    stepActions.has('Mark as Received for Payment') &&
    (holds('Mark as Received for Payment') || named(entry) || withMe(entry));
  const canPayViaVoucher = can('Add', 'Bank Balance.Expenses');
  /** Set to take requisitions early (Workflow Configuration), and allowed to (`Take Early` on this stage). */
  const showTakeEarly = useMemo(
    () => stepIndex >= 0 && takeSourcesOf(placeSteps(workflowSteps), stepIndex).length > 0,
    [workflowSteps, stepIndex],
  );
  const canTakeEarly = holds('Take Early');

  /** Workflow Configuration lets this stage hand requisitions to someone. */
  const handOverOn = Boolean(currentStep && stageRole && allowsHandOver(currentStep));
  /** May hand it over whoever it is with: by the stage's `Hand Over`, or named on the stage for it. */
  const canHandOverAny = (entry: EnrichedEntry) => holds('Hand Over') || named(entry);
  const canHandOverEntry = (entry: EnrichedEntry) =>
    handOverOn && stageOfStatus(entry.status) === stageRole && !isPaymentLocked(entry) && (canHandOverAny(entry) || entry.assignedToMe);

  /* ── what is ticked ── */

  const isBulkTab = Boolean(stepConfig?.bulkAction && openTab && stepConfig.bulkAction.tabKey === openTab.key);
  /** The tab's own action (Mark as Received, Send for Payment, Mark as Paid) on this requisition. */
  const canDoBulk = (entry: EnrichedEntry) =>
    dynamicIndex === 0 ? canReceiveEntry(entry) : dynamicIndex === 1 ? canSendEntry(entry) : dynamicIndex === 2 ? canPayEntry(entry) : false;
  /** Only what the person can do something with can be ticked. */
  const selectable = (entry: EnrichedEntry) =>
    canDoBulk(entry) ||
    (dynamicIndex === 0 && canCancelEntry(entry)) ||
    // A part-paid one can still be paid by voucher.
    (dynamicIndex === 2 && canPayViaVoucher && balanceOf(entry) > 0) ||
    canHandOverEntry(entry);
  const selectableEntries = isBulkTab ? visibleEntries.filter(selectable) : [];
  /** The ticked rows the list shows. A bulk action takes only these — never a row a filter hides. */
  const selectedEntries = selectableEntries.filter((entry) => selectedIds.has(entry.id));
  /** Those of them the tab's own action takes. */
  const bulkTargets = selectedEntries.filter(canDoBulk);
  /** The selected rows Mark as Paid would take. Part-paid ones stay selectable for Pay via voucher. */
  const markPaidTargets = dynamicIndex === 2 ? bulkTargets : [];
  const cancelTargets = dynamicIndex === 0 ? selectedEntries.filter(canCancelEntry) : [];
  const allTicked = selectableEntries.length > 0 && selectedEntries.length === selectableEntries.length;
  const tickState = allTicked ? true : selectedEntries.length > 0 ? ('indeterminate' as const) : false;
  const tickAll = (checked: boolean | 'indeterminate') =>
    setSelectedIds(checked === true ? new Set(selectableEntries.map((entry) => entry.id)) : new Set());

  /* ──────────── 4 ─ action handlers ──────────── */

  /** Fields a move to `status` always stamps. */
  const stampFor = (status: string, current: DailyRequisitionEntry): Record<string, unknown> => {
    const received = receivedStampOn(current.status, status);
    if (received === 'set') return { receivedAt: Timestamp.now(), receivedById: user?.id ?? null };
    if (received === 'clear') return { receivedAt: null, receivedById: null };
    if (status === 'Paid') return { paidAt: Timestamp.now() };
    return {};
  };

  /** The expense requests these requisitions were raised from (`requestNo` = `depNo`), by depNo. */
  const expenseRequestsFor = async (targets: EnrichedEntry[]) => {
    const depNos = [...new Set(targets.map((entry) => entry.depNo).filter((depNo) => Boolean(depNo?.trim())))];
    const snaps = await Promise.all(
      depNos.map((depNo) => getDocs(query(collection(db, 'expenseRequests'), where('requestNo', '==', depNo)))),
    );
    return new Map<string, DocumentReference[]>(depNos.map((depNo, i) => [depNo, snaps[i].docs.map((d) => d.ref)]));
  };

  /**
   * Every status change on this page goes through here. Each requisition is re-read inside a
   * transaction, so an out-of-date page can't overwrite what has happened since it loaded. A
   * requisition whose status, project, department or — going for payment — amounts have changed is
   * left alone. With `refusePaid`, so is one with money paid against it, since a voucher may have
   * paid it in the meantime. The toast says how many were skipped and why, the move is written to
   * the activity log, and the people it concerns are told. False when the save itself failed.
   */
  const moveRequisitions = async (targets: EnrichedEntry[], to: string, options: MoveOptions = {}): Promise<boolean> => {
    if (targets.length === 0 || isUpdating) return false;
    setIsUpdating(true);
    const moved: EnrichedEntry[] = [];
    const movedRecords: MovedRecord[] = [];
    const skipped: MoveSkips = { paid: 0, changed: 0, reReceived: 0 };
    const requests = { released: 0, relinked: 0 };
    let failed = false;
    // Someone working the stage by assignment may not be able to read Expenses: the move still goes
    // through, leaving the requests as they are, and the toast says so.
    let requestsUnread = false;
    try {
      const requestsByDepNo = options.expenseLink
        ? await expenseRequestsFor(targets).catch((error) => {
            console.warn('Could not read the expense requests these requisitions came from:', error);
            requestsUnread = true;
            return new Map<string, DocumentReference[]>();
          })
        : new Map<string, DocumentReference[]>();

      for (let start = 0; start < targets.length; start += MOVE_CHUNK) {
        const chunk = targets.slice(start, start + MOVE_CHUNK);
        const result = await runTransaction(db, async (tx) => {
          const out = {
            moved: [] as EnrichedEntry[],
            records: [] as MovedRecord[],
            paid: 0,
            changed: 0,
            reReceived: 0,
            reReceivedAs: undefined as MoveSkips['reReceivedAs'],
            released: 0,
            relinked: 0,
          };

          // Every read comes before any write, as a transaction requires.
          const requisitionSnaps = await Promise.all(chunk.map((entry) => tx.get(doc(db, 'dailyRequisitions', entry.id))));
          const requestRefs = new Map<string, DocumentReference>();
          chunk.forEach((entry) => (requestsByDepNo.get(entry.depNo) ?? []).forEach((ref) => requestRefs.set(ref.path, ref)));
          const requestSnaps = await Promise.all([...requestRefs.values()].map((ref) => tx.get(ref)));
          // Each expense request's Reception No, as this transaction leaves it.
          const linkOf = new Map<string, string>();
          requestSnaps.forEach((snap) => {
            if (snap.exists()) linkOf.set(snap.ref.path, String(snap.data().receptionNo ?? '').trim());
          });

          chunk.forEach((entry, i) => {
            const snap = requisitionSnaps[i];
            const current = snap.exists() ? (snap.data() as DailyRequisitionEntry) : null;
            // A Verification step may have taken it since this page loaded; past Receiving it is that step's now.
            if (
              !current ||
              current.status !== entry.status ||
              // Who may act on it, and who works it next, goes by these.
              (current.projectId ?? '') !== (entry.projectId ?? '') ||
              (current.departmentId ?? '') !== (entry.departmentId ?? '') ||
              // Sent for payment, or paid, on the amounts that were on screen.
              ((to === 'Received for Payment' || to === 'Paid') && figuresMoved(entry, current) !== null) ||
              (isHeld(workflowSteps, current) && (dynamicIndex >= 1 || (current.status || 'Pending') === 'Pending'))
            ) {
              out.changed += 1;
              return;
            }
            if (options.refusePaid && isPaymentLocked(current)) {
              out.paid += 1;
              return;
            }

            const receptionNo = (current.receptionNo || '').trim();
            const linkedRequests = (requestsByDepNo.get(entry.depNo) ?? []).filter((ref) => linkOf.has(ref.path));
            const requestUpdates: Array<[DocumentReference, { receptionNo: string; receptionDate: string }]> = [];
            if (options.expenseLink === 'release') {
              linkedRequests
                .filter((ref) => linkOf.get(ref.path) === receptionNo)
                .forEach((ref) => requestUpdates.push([ref, { receptionNo: '', receptionDate: '' }]));
            } else if (options.expenseLink === 'restore' && linkedRequests.length > 0) {
              const links = linkedRequests.map((ref) => linkOf.get(ref.path) ?? '');
              if (!links.includes(receptionNo)) {
                // Received again as another requisition since this one was cancelled. Reopening
                // this one would give the request two live requisitions.
                if (links.some(Boolean)) {
                  out.reReceived += 1;
                  out.reReceivedAs = { depNo: entry.depNo, receptionNo: links.find(Boolean) ?? '' };
                  return;
                }
                requestUpdates.push([linkedRequests[0], { receptionNo, receptionDate: receptionDateOf(current) }]);
              }
            }

            const extraFields = options.fields?.(current) ?? {};
            // Received at Finance, or sent for payment, with a Verification step next: it waits
            // there. Any other move releases a hold it had.
            const hold = holdForMove(workflowSteps, current, to, Timestamp.now());
            const heldAtName = hold.heldAt
              ? (heldStep(placeSteps(workflowSteps), { ...current, status: to as DailyRequisitionEntry['status'], heldAt: hold.heldAt })?.step.name ?? '')
              : '';
            const update: Record<string, any> = { status: to, ...stampFor(to, current), ...hold, ...extraFields };
            tx.update(snap.ref, update);
            const after = { ...current, ...update, id: entry.id } as DailyRequisitionEntry & { id: string };
            const why = options.reason ? { reason: options.reason } : {};
            const nowAt = options.sentBack ? stepNameAt(workflowSteps, after) : '';
            const notices: PaymentNotice[] = [
              ...(to === 'Cancelled' ? [{ event: 'cancelled' as const, requisition: noticeRequisition(after), ...why }] : []),
              ...(options.sentBack
                ? [{ event: 'sent-back' as const, requisition: noticeRequisition(after), ...(nowAt ? { stepName: nowAt } : {}), ...why }]
                : []),
              ...arrivalNotices(workflowSteps, current, after),
            ];
            let released = 0;
            let relinked = 0;
            requestUpdates.forEach(([ref, data]) => {
              tx.update(ref, data);
              linkOf.set(ref.path, data.receptionNo);
              if (data.receptionNo) relinked += 1;
              else released += 1;
            });
            out.released += released;
            out.relinked += relinked;
            out.moved.push(entry);
            out.records.push({
              entry,
              from: current.status ?? '',
              changes: diffFields(current as Record<string, any>, extraFields as Record<string, any>),
              requestsReleased: released,
              requestsRelinked: relinked,
              ...(heldAtName ? { heldAtName } : {}),
              notices,
            });
          });
          return out;
        });

        moved.push(...result.moved);
        movedRecords.push(...result.records);
        skipped.paid += result.paid;
        skipped.changed += result.changed;
        skipped.reReceived += result.reReceived;
        if (result.reReceivedAs) skipped.reReceivedAs = result.reReceivedAs;
        requests.released += result.released;
        requests.relinked += result.relinked;
      }
    } catch (error) {
      console.error('Error updating entries:', error);
      failed = true;
    }

    const skippedCount = skipped.paid + skipped.changed + skipped.reReceived;
    // One row per requisition, so each record's history shows its own move; a multi-entry move
    // also gets one summary row (no recordId) saying what the bulk action was.
    movedRecords.forEach((record) => {
      void log(
        'Update Requisition Status',
        {
          step: currentStep?.name ?? '',
          receptionNo: record.entry.receptionNo ?? null,
          partyName: record.entry.partyName ?? null,
          from: record.from,
          to,
          ...(movedRecords.length > 1 ? { bulk: true, batchCount: movedRecords.length } : {}),
          ...(Object.keys(record.changes).length > 0 ? { changes: record.changes } : {}),
          ...(record.requestsReleased > 0 ? { expenseRequestsReleased: record.requestsReleased } : {}),
          ...(record.requestsRelinked > 0 ? { expenseRequestsRelinked: record.requestsRelinked } : {}),
          ...(record.heldAtName ? { waitingAtVerificationStep: record.heldAtName } : {}),
          ...(options.reason ? { reason: options.reason } : {}),
          ...(options.logDetails ?? {}),
        },
        { recordId: record.entry.id, recordRef: record.entry.receptionNo || undefined },
      );
    });
    if (moved.length > 1) {
      void log(
        'Bulk Update Requisition Status',
        {
          step: currentStep?.name ?? '',
          from: [...new Set(movedRecords.map((record) => record.from))].join(' / '),
          to,
          count: moved.length,
          receptionNos: moved.map((entry) => entry.receptionNo || entry.id),
          ...(skippedCount > 0 ? { skipped: skippedCount } : {}),
          ...(requests.released > 0 ? { expenseRequestsReleased: requests.released } : {}),
          ...(requests.relinked > 0 ? { expenseRequestsRelinked: requests.relinked } : {}),
          ...(options.reason ? { reason: options.reason } : {}),
          ...(options.logDetails ?? {}),
        },
        { recordRef: refList(moved.map((entry) => entry.receptionNo)) },
      );
    }

    const done = moveToast(targets, moved.length, to, skipped, failed);
    if (requestsUnread && moved.length > 0) {
      done.description = `${done.description} Their expense requests could not be read from here, so they were left as they are.`;
    }
    // Say where they went when a Verification step now holds them, so nobody looks for them at the next stage.
    const heldNames = [...new Set(movedRecords.map((record) => record.heldAtName).filter(Boolean))];
    const heldCount = movedRecords.filter((record) => record.heldAtName).length;
    if (heldCount > 0) {
      done.description = `${done.description} ${heldCount === 1 && movedRecords.length === 1 ? 'It is' : `${heldCount} ${heldCount === 1 ? 'is' : 'are'}`} now waiting at ${heldNames.map((name) => `"${name}"`).join(', ')} for verification.`;
    }
    toast(done);
    void sendPaymentNotices(
      movedRecords.flatMap((record) => record.notices),
      { id: user?.id ?? '', name: user?.name || user?.email || '' },
    );
    setSelectedIds(new Set());
    setIsUpdating(false);
    // No reload: the live list already shows the move.
    return !failed;
  };

  /** The step's bulk action (Mark as Received, Send for Payment) on the selected rows of its tab. */
  const handleBulkAction = () => {
    const bulk = stepConfig?.bulkAction;
    if (bulk) void moveRequisitions(bulkTargets, bulk.newStatus);
  };

  /** Manual Mark as Paid, once confirmed: paid outside Bank Balance, so no bank entry is made. */
  const handleMarkPaid = () =>
    void moveRequisitions(markPaidTargets, 'Paid', {
      refusePaid: true,
      fields: (current) => ({
        paidAmount: Number(current.netAmount) || 0,
        manualPaid: true,
        paidById: user?.id ?? null,
        paidByName: user?.name ?? null,
      }),
      logDetails: { manualPaid: true },
    });

  /** Ask before a cancel or a return: its reason goes with it. */
  const ask = (kind: Asking['kind'], entries: EnrichedEntry[]) => {
    if (entries.length === 0) return;
    setAskReason('');
    setAsking({ kind, entries });
  };
  const closeAsking = () => {
    setAsking(null);
    setAskReason('');
  };
  /** Where a return takes it: a received one to Finance's Pending list, a verified one to be verified again. */
  const returnsTo = (entry: EnrichedEntry) => (entry.status === 'Verified' || entry.status === 'Needs Review' ? 'Received' : 'Pending');
  const confirmAsking = async () => {
    if (!asking) return;
    const { kind, entries: targets } = asking;
    const reason = askReason.trim() ? { reason: askReason.trim() } : {};
    const saved =
      kind === 'cancel'
        ? // Frees its expense request, to be received again.
          await moveRequisitions(targets, 'Cancelled', { refusePaid: true, expenseLink: 'release', ...reason })
        : kind === 'reopen'
          ? // Cancelling freed its expense request, so reopening takes the request back.
            await moveRequisitions(targets, 'Pending', { refusePaid: true, expenseLink: 'restore', ...reason })
          : await moveRequisitions(targets, returnsTo(targets[0]), {
              refusePaid: true,
              sentBack: true,
              // No longer verified, but what was worked out stays on it: whoever verifies it again
              // starts from those figures, not from nothing.
              ...(returnsTo(targets[0]) === 'Received' ? { fields: () => ({ verifiedAt: null }) } : {}),
              ...reason,
            });
    // Left open when it could not be saved, with what was typed.
    if (saved) closeAsking();
  };

  /**
   * Revise, on a requisition Finance has not received: back to the last step before Finance that
   * names someone for it (planReviseToApproval), re-read in a transaction, the note on its trail.
   */
  const handleReviseBack = async (entry: EnrichedEntry, note: string) => {
    if (!user || !currentStep || isUpdating) return;
    setIsUpdating(true);
    try {
      const result = await runTransaction(db, async (tx) => {
        const ref = doc(db, 'dailyRequisitions', entry.id);
        const snap = await tx.get(ref);
        if (!snap.exists()) return { ok: false as const, reason: 'It no longer exists.' };
        const current = snap.data() as DailyRequisitionEntry;
        if (isPaymentLocked(current)) return { ok: false as const, reason: 'Payments have been made against it.' };
        const now = Timestamp.now();
        const plan = planReviseToApproval(workflowSteps, current, now);
        if (!plan.ok) return { ok: false as const, reason: plan.reason };
        const event: DailyFlowEvent = {
          action: 'Sent back',
          stepKey: placeSteps(workflowSteps)[stepIndex]?.key ?? '',
          stepName: currentStep.name,
          userId: user.id,
          userName: user.name || user.email || user.id,
          at: now,
          toStep: plan.toName,
          ...(note.trim() ? { comment: note.trim() } : {}),
        };
        const update = { ...plan.update, flowTrail: [...(current.flowTrail ?? []), event] };
        tx.update(ref, update);
        const after = { ...current, ...update, id: entry.id } as DailyRequisitionEntry & { id: string };
        const notices: PaymentNotice[] = [
          {
            event: 'sent-back',
            requisition: noticeRequisition(after),
            stepName: plan.toName,
            ...(note.trim() ? { reason: note.trim() } : {}),
          },
          ...arrivalNotices(workflowSteps, current, after),
        ];
        return { ok: true as const, toName: plan.toName, notices };
      });
      if (result.ok) {
        void sendPaymentNotices(result.notices, { id: user.id, name: user.name || user.email || '' });
        void log(
          'Revise Requisition',
          {
            step: currentStep.name,
            receptionNo: entry.receptionNo ?? null,
            partyName: entry.partyName ?? null,
            sentBackTo: result.toName,
            ...(note.trim() ? { note: note.trim() } : {}),
          },
          { recordId: entry.id, recordRef: entry.receptionNo || undefined },
        );
        toast({ title: 'Sent back', description: `${entry.receptionNo || 'The requisition'} is back at ${result.toName}.` });
      } else {
        toast({ title: 'Not sent back', description: `${entry.receptionNo || entry.id}: ${result.reason}`, variant: 'destructive' });
      }
    } catch (error) {
      console.error('Error sending the requisition back:', error);
      toast({ title: 'Not sent back', description: 'It could not be saved.', variant: 'destructive' });
    }
    setIsUpdating(false);
    setRevising(null);
    setReviseNote('');
  };

  /** Open GST/TDS verification dialog */
  const handleOpenVerifyDialog = (entry: EnrichedEntry) => {
    setSelectedEntry(entry);
    setIsVerifyDialogOpen(true);
  };

  /** What can be done to one requisition from its row, its card or the menu beside it. */
  const actionsFor = (entry: EnrichedEntry): QueueAction[] => {
    const cancel: QueueAction[] = canCancelEntry(entry)
      ? [{ key: 'cancel', label: `${cancelLabel}…`, icon: XCircle, tone: 'danger', onSelect: () => ask('cancel', [entry]) }]
      : [];
    if (dynamicIndex === 0) {
      return [
        ...(canReviseEntry(entry) ? [{ key: 'revise', label: `${reviseLabel}…`, icon: Pencil, onSelect: () => setRevising(entry) }] : []),
        ...(entry.status === 'Received' && canReturnEntry(entry)
          ? [{ key: 'return', label: `${returnLabel}…`, icon: RotateCcw, onSelect: () => ask('return', [entry]) }]
          : []),
        ...(entry.status === 'Cancelled' && canReturnEntry(entry)
          ? [{ key: 'reopen', label: 'Return to Pending…', icon: RotateCcw, onSelect: () => ask('reopen', [entry]) }]
          : []),
        ...cancel,
      ];
    }
    if (dynamicIndex === 1) {
      return [
        ...(entry.status === 'Verified'
          ? canReverifyEntry(entry)
            ? [{ key: 'reverify', label: 'Re-verify', onSelect: () => handleOpenVerifyDialog(entry) }]
            : []
          : canVerifyEntry(entry)
            ? [
                {
                  key: 'verify',
                  label: entry.status === 'Received' ? 'Verify' : 'Review & Verify',
                  short: 'Verify',
                  tone: 'primary' as const,
                  onSelect: () => handleOpenVerifyDialog(entry),
                },
              ]
            : []),
        ...(canReturnEntry(entry) ? [{ key: 'return', label: `${returnLabel}…`, icon: RotateCcw, onSelect: () => ask('return', [entry]) }] : []),
        ...cancel,
      ];
    }
    return [];
  };

  /** Everything that can be done to one row: the stage's own work, then handing it over, Cancel last. */
  const rowActionsFor = (entry: EnrichedEntry): QueueAction[] => {
    const own = actionsFor(entry);
    if (!canHandOverEntry(entry)) return own;
    const last = own.filter((action) => action.key === 'cancel');
    return [
      ...own.filter((action) => action.key !== 'cancel'),
      { key: 'hand', label: 'Hand over', icon: ArrowRightLeft, onSelect: () => setHandOverEntries([entry]) },
      ...last,
    ];
  };
  // Keyboard: `/` to search; on the bulk tab, with rows ticked, the stage's own key (R, S or P) for
  // its action and C to cancel. Never while typing, in a menu or in a dialog. Re-bound each render,
  // so it always acts on what is ticked now.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey) return;
      const target = event.target as HTMLElement | null;
      const busy = target?.closest('input, textarea, select, [contenteditable="true"], [role="dialog"], [role="alertdialog"], [role="menu"], [role="listbox"]');
      if (busy) return;
      if (event.key === '/') {
        event.preventDefault();
        searchRef.current?.focus();
        return;
      }
      const bulk = stepConfig?.bulkAction;
      if (!bulk || !isBulkTab || isUpdating || selectedEntries.length === 0) return;
      const key = event.key.toLowerCase();
      if (key === 'c' && cancelTargets.length > 0) {
        event.preventDefault();
        ask('cancel', cancelTargets);
      } else if (key === bulk.shortcut && bulkTargets.length > 0) {
        event.preventDefault();
        if (dynamicIndex === 2) setIsMarkPaidOpen(true);
        else handleBulkAction();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  /* ──────────── 5 ─ table render ──────────── */

  /**
   * The bar under the filters on the bulk tab: what is ticked out of what the list shows, and its
   * amount; then the stage's actions, each with its key.
   */
  const renderSelectionBar = () => {
    const bulk = stepConfig?.bulkAction;
    if (!bulk || !isBulkTab) return null;
    const isPaymentStep = dynamicIndex === 2;
    // On the payment step a selection can hold part-paid rows. Pay via voucher takes them, but
    // Mark as Paid doesn't.
    const voucherIds = isPaymentStep ? selectedEntries.filter((entry) => balanceOf(entry) > 0).map((entry) => entry.id) : [];
    const voucherOnly = isPaymentStep ? selectedEntries.filter((entry) => !isManuallyPayable(entry)).length : 0;
    const amount = selectedEntries.reduce((sum, entry) => sum + (isPaymentStep ? balanceOf(entry) : Number(entry.netAmount) || 0), 0);
    const actionIcon = isUpdating ? <Loader2 className="mr-1.5 h-4 w-4 animate-spin" /> : <Check className="mr-1.5 h-4 w-4" />;
    const shortcutKey = bulk.shortcut.toUpperCase();
    const handOverTargets = selectedEntries.filter(canHandOverEntry);

    return (
      <div className={cn('flex flex-col gap-2 border-t px-4 py-2 print:hidden sm:flex-row sm:flex-wrap sm:items-center sm:px-5', SELECTION_BAR)}>
        <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 text-sm">
          <Checkbox
            aria-label={allTicked ? 'Untick every row shown' : 'Tick every row shown'}
            disabled={selectableEntries.length === 0}
            checked={tickState}
            onCheckedChange={tickAll}
          />
          <span>
            <span className="font-semibold tabular-nums">{selectedEntries.length.toLocaleString('en-IN')}</span>
            <span className="text-muted-foreground"> of {visibleEntries.length.toLocaleString('en-IN')} selected · </span>
            <span className="font-mono font-semibold tabular-nums">{formatCurrency(amount)}</span>
          </span>
          {!allTicked && selectableEntries.length > 0 ? (
            <button
              type="button"
              className="font-medium text-emerald-700 hover:underline"
              onClick={() => tickAll(true)}
            >
              Select all {selectableEntries.length.toLocaleString('en-IN')}
            </button>
          ) : null}
          {selectedEntries.length > 0 ? (
            <>
              <span className="h-4 w-px bg-border" aria-hidden="true" />
              <button type="button" className="text-muted-foreground hover:text-foreground" onClick={() => tickAll(false)}>
                Clear
              </button>
            </>
          ) : null}
          {voucherOnly > 0 && <span className="text-xs text-muted-foreground">{voucherOnly} part paid, voucher only</span>}
        </div>

        <div className="flex flex-wrap items-center gap-2 sm:ml-auto">
          {selectableEntries.some(canHandOverEntry) ? (
            <Button
              size="sm"
              variant="outline"
              className="bg-card"
              onClick={() => setHandOverEntries(handOverTargets)}
              disabled={handOverTargets.length === 0 || isUpdating}
            >
              <ArrowRightLeft className="mr-1.5 h-4 w-4" /> Hand over…
            </Button>
          ) : null}
          {dynamicIndex === 0 && selectableEntries.some(canCancelEntry) ? (
            <Button
              size="sm"
              variant="outline"
              className="bg-card"
              onClick={() => ask('cancel', cancelTargets)}
              disabled={cancelTargets.length === 0 || isUpdating}
            >
              {cancelLabel}…
              <kbd className={cn(KBD, 'ml-2 border-border text-muted-foreground')}>C</kbd>
            </Button>
          ) : null}
          {isPaymentStep ? (
            <>
              {/* Paid outside Bank Balance. No bank entry is made, so it is confirmed first. */}
              <Button
                size="sm"
                variant="outline"
                className="bg-card"
                onClick={() => setIsMarkPaidOpen(true)}
                disabled={markPaidTargets.length === 0 || isUpdating}
              >
                {actionIcon}
                Mark as Paid ({markPaidTargets.length})
                <kbd className={cn(KBD, 'ml-2 border-border text-muted-foreground')}>{shortcutKey}</kbd>
              </Button>
              {/* Pay through a Bank Balance voucher (cheque / e-cheque / RTGS), in full or in part */}
              {canPayViaVoucher && (
                <Button size="sm" asChild>
                  <Link href={payRequisitionsHref(voucherIds)}>
                    {voucherIds.length > 0 ? `Pay selected via voucher (${voucherIds.length})` : 'Pay via voucher'}
                  </Link>
                </Button>
              )}
            </>
          ) : (
            <Button size="sm" onClick={handleBulkAction} disabled={bulkTargets.length === 0 || isUpdating}>
              {actionIcon}
              {bulk.label}
              {bulkTargets.length > 0 ? ` (${bulkTargets.length})` : ''}
              <kbd className={cn(KBD, 'ml-2 border-white/40 text-white/90')}>{shortcutKey}</kbd>
            </Button>
          )}
        </div>
      </div>
    );
  };

  const tickBox = (entry: EnrichedEntry) => (
    <Checkbox
      aria-label={`Select ${entry.receptionNo || 'this requisition'}`}
      disabled={!selectable(entry)}
      checked={selectedIds.has(entry.id) && selectable(entry)}
      onCheckedChange={(checked) => {
        const next = new Set(selectedIds);
        if (checked === true) next.add(entry.id);
        else next.delete(entry.id);
        setSelectedIds(next);
      }}
    />
  );
  const waitingText = (entry: EnrichedEntry) => (entry.since === null ? '—' : formatDistanceToNowStrict(entry.since));
  /** Without a time limit of its own, the stage goes by OVERDUE_DAYS. */
  const isLongWait = (entry: EnrichedEntry) => !timed && (entry.ageDays ?? 0) > OVERDUE_DAYS;
  const withText = (entry: EnrichedEntry) => (entry.assignedToMe ? 'You' : entry.assignedNames || '—');

  const renderTable = (tabKey: string) => {
    const data = tabEntries[tabKey] || [];
    const isVerificationStep = dynamicIndex === 1;
    const isPaymentStep = dynamicIndex === 2;
    const showCheckbox = stepConfig?.bulkAction?.tabKey === tabKey;
    // How long each has waited and when it is due, who it was handed to: on the tabs that hold what
    // is still at this stage.
    const tabDef = stepConfig?.tabs.find((tab) => tab.key === tabKey);
    const stillHere = Boolean(tabDef?.statuses.some((status) => stageOfStatus(status) === stageRole));
    const showDue = stillHere && timed;
    const showWith = handOverOn && stillHere;
    const showPaidVia = isPaymentStep && tabKey === 'paid';
    // "Received By" for the GST step and the non-pending tabs of step 0
    const showReceivedBy = isVerificationStep || (dynamicIndex === 0 && tabKey !== 'pending');
    const showRowActions = data.some((entry) => rowActionsFor(entry).length > 0);
    const dateHeader = isPaymentStep && tabKey === 'paid' ? 'Paid At' : tabKey === 'pending' && dynamicIndex === 0 ? 'Date' : 'Received At';
    const dateOf = (entry: EnrichedEntry) =>
      isPaymentStep && tabKey === 'paid'
        ? entry.paidAtText || 'Not recorded'
        : tabKey === 'pending' && dynamicIndex === 0
          ? entry.dateText || 'Not recorded'
          : (entry.receivedAtText ?? '—');
    /** In the table: when it was received to the day, the time on hover. */
    const dateCell = (entry: EnrichedEntry) => {
      const text = dateOf(entry);
      const received = text === entry.receivedAtText ? asDate(entry.receivedAt) : undefined;
      return (
        <TableCell className="whitespace-nowrap" title={received ? text : undefined}>
          {received ? format(received, 'dd MMM, yyyy') : text}
        </TableCell>
      );
    };
    const emptyText = activeFilterCount > 0 ? 'Nothing here matches these filters.' : 'No entries found.';

    const columnCount =
      6 +
      (showCheckbox ? 1 : 0) +
      (stillHere ? 1 : 0) +
      (showDue ? 1 : 0) +
      (showPaidVia ? 1 : 0) +
      (showReceivedBy ? 1 : 0) +
      (showWith ? 1 : 0) +
      (isPaymentStep ? 2 : 0) +
      (showRowActions ? 1 : 0);

    /** The same row on a phone: a card. */
    const cardColumns: Array<ListColumn<EnrichedEntry>> = [
      {
        header: 'Reception No.',
        mobile: 'title',
        cell: (entry) => (
          <span className="flex items-center gap-2">
            {showCheckbox ? tickBox(entry) : null}
            <OpenRequisitionButton receptionNo={entry.receptionNo} onOpen={() => setViewing(entry)} />
          </span>
        ),
      },
      { header: 'Party', mobile: 'title', cell: (entry) => entry.partyName || '—' },
      { header: 'Net Amount', mobile: 'aside', cell: (entry) => <span className="text-sm font-semibold tabular-nums">{formatCurrency(entry.netAmount)}</span> },
      { header: dateHeader, cell: dateOf },
      ...(stillHere
        ? [{ header: 'Waiting', cell: (entry: EnrichedEntry) => <span className={cn(isLongWait(entry) && 'font-medium text-red-600')}>{waitingText(entry)}</span> }]
        : []),
      ...(showDue ? [{ header: 'Due', cell: (entry: EnrichedEntry) => <DueText deadline={deadlineOf(entry.since)} now={now} /> }] : []),
      { header: 'Department', cell: (entry) => entry.departmentName },
      { header: 'Project', cell: (entry) => entry.projectName },
      ...(showReceivedBy ? [{ header: 'Received By', cell: (entry: EnrichedEntry) => entry.receivedByName || 'Not recorded' }] : []),
      ...(showWith ? [{ header: 'With', cell: withText }] : []),
      ...(isPaymentStep
        ? [
            { header: 'Paid', cell: (entry: EnrichedEntry) => (paidOf(entry) ? formatCurrency(paidOf(entry)) : '—') },
            { header: 'Balance', cell: (entry: EnrichedEntry) => formatCurrency(balanceOf(entry)) },
          ]
        : []),
      ...(showPaidVia ? [{ header: 'Paid via', cell: (entry: EnrichedEntry) => <PaidVia entry={entry} /> }] : []),
      {
        header: 'Actions',
        mobile: 'footer',
        cell: (entry) =>
          cardActions(rowActionsFor(entry), isUpdating),
      },
    ];

    return (
      <>
        {isMobile && (
          <DataList
            rows={data}
            columns={cardColumns}
            cardsOnly
            rowClassName={(entry) => (showCheckbox && selectedIds.has(entry.id) ? 'border-emerald-300 bg-emerald-50' : undefined)}
            empty={<p className="rounded-xl border border-dashed bg-card p-8 text-center text-sm text-muted-foreground sm:hidden">{emptyText}</p>}
          />
        )}
        {/* No title or strip of its own: the card above names the list and holds its filters and actions. */}
        <TableCard className="hidden sm:block">
          <Table className={QUEUE_TABLE}>
            <TableHeader>
              <TableRow>
                {/* Checkbox column */}
                {showCheckbox && (
                  <TableHead className="w-9">
                    <Checkbox
                      aria-label={allTicked ? 'Untick every row shown' : 'Tick every row shown'}
                      disabled={selectableEntries.length === 0}
                      checked={tickState}
                      onCheckedChange={tickAll}
                    />
                  </TableHead>
                )}
                <TableHead>Reception No.</TableHead>
                <TableHead>Party Name</TableHead>
                <TableHead className="text-right">Net Amount</TableHead>
                {isPaymentStep && (
                  <>
                    <TableHead className="text-right">Paid</TableHead>
                    <TableHead className="text-right">Balance</TableHead>
                  </>
                )}
                {stillHere && <TableHead>Waiting</TableHead>}
                {showDue && <TableHead>Due</TableHead>}
                {showPaidVia && <TableHead>Paid via</TableHead>}
                {/* How long it has waited says it on the tabs of what is still here; its date goes last there. */}
                {!stillHere && <TableHead>{dateHeader}</TableHead>}
                <TableHead>Department</TableHead>
                <TableHead>Project</TableHead>
                {showWith && <TableHead>With</TableHead>}
                {stillHere && <TableHead>{dateHeader}</TableHead>}
                {showReceivedBy && <TableHead>Received By</TableHead>}
                {showRowActions && <TableHead className={PINNED_HEAD}>Actions</TableHead>}
              </TableRow>
            </TableHeader>

            <TableBody>
              {data.length > 0 ? (
                data.map((entry) => (
                  <TableRow
                    key={entry.id}
                    className={cn('cursor-pointer', showCheckbox && selectedIds.has(entry.id) ? QUEUE_ROW_PICKED : QUEUE_ROW)}
                    onClick={() => setViewing(entry)}
                  >
                    {/* Checkbox cell */}
                    {showCheckbox && <TableCell onClick={stopRowOpen}>{tickBox(entry)}</TableCell>}
                    <TableCell className="whitespace-nowrap">
                      <OpenRequisitionButton receptionNo={entry.receptionNo} onOpen={() => setViewing(entry)} />
                    </TableCell>
                    <QueueTextCell column="party" text={entry.partyName} />
                    <TableCell className="whitespace-nowrap text-right tabular-nums">{formatCurrency(entry.netAmount)}</TableCell>
                    {isPaymentStep && (
                      <>
                        {/* Paid through Bank Balance vouchers (paidAmount), or marked Paid here in full. */}
                        <TableCell className="whitespace-nowrap text-right tabular-nums">{paidOf(entry) ? formatCurrency(paidOf(entry)) : '—'}</TableCell>
                        <TableCell className="whitespace-nowrap text-right tabular-nums">
                          {entry.status === 'Partially Paid' && <span className="mr-1.5 text-[11px] text-sky-700">Part paid</span>}
                          {formatCurrency(balanceOf(entry))}
                        </TableCell>
                      </>
                    )}
                    {stillHere && (
                      <TableCell className={cn('whitespace-nowrap tabular-nums', isLongWait(entry) && 'font-medium text-red-600')}>
                        {waitingText(entry)}
                      </TableCell>
                    )}
                    {showDue && (
                      <TableCell>
                        <DueText deadline={deadlineOf(entry.since)} now={now} short />
                      </TableCell>
                    )}
                    {showPaidVia && (
                      <TableCell className="whitespace-nowrap" onClick={stopRowOpen}>
                        <PaidVia entry={entry} />
                      </TableCell>
                    )}
                    {!stillHere && dateCell(entry)}
                    <QueueTextCell column="department" text={entry.departmentName} />
                    <QueueTextCell column="project" text={entry.projectName} />
                    {showWith && (
                      <TableCell
                        className={cn('whitespace-nowrap', entry.assignedToMe ? 'font-medium text-violet-700' : !entry.assignedNames && 'text-muted-foreground')}
                        title={entry.assignedNames || undefined}
                      >
                        {entry.assignedShort || '—'}
                      </TableCell>
                    )}
                    {stillHere && dateCell(entry)}
                    {showReceivedBy && <TableCell className="whitespace-nowrap">{entry.receivedByName || 'Not recorded'}</TableCell>}

                    {/* Verification's own work keeps its word; the rest are icons, always in view at the right edge. */}
                    {showRowActions && (
                      <TableCell className={PINNED_CELL} onClick={stopRowOpen}>
                        <RowActions
                          actions={rowActionsFor(entry)}
                          receptionNo={entry.receptionNo}
                          inline={isVerificationStep && (canVerifyEntry(entry) || canReverifyEntry(entry)) ? 1 : 0}
                          disabled={isUpdating}
                        />
                      </TableCell>
                    )}
                  </TableRow>
                ))
              ) : (
                <TableEmpty colSpan={columnCount}>{emptyText}</TableEmpty>
              )}
            </TableBody>
          </Table>
        </TableCard>
      </>
    );
  };

  /* ══════════════════════════════════════════════════════════════
     RENDER
     ══════════════════════════════════════════════════════════════ */

  // A Verification step: its own page, worked by its assignees (src/components/daily-requisition/workflow-flow.tsx).
  if (!workflowLoading && !isAuthLoading && verificationIndex !== null) {
    // A link with another `?q=` starts it afresh on that search.
    return <VerificationStepView key={`${stepSlug}|${urlQuery}`} steps={workflowSteps} index={verificationIndex} initialSearch={urlQuery} />;
  }

  // Loading skeleton
  if (workflowLoading || isAuthLoading || (isLoading && canViewPage && stepConfig)) {
    return <StepPageSkeleton />;
  }

  // A stage whose buttons claim no work: say so, and how to give it some.
  if (!workflowNotFound && currentStep && verificationIndex === null && jobs.length === 0) {
    return (
      <div className={dailyPageContainerClass}>
        <PageHeader backHref="/daily-requisition" eyebrow="Daily Requisition" title={currentStep.name} />
        <Card className={dailySurfaceCardClass}>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <AlertTriangle className="h-5 w-5 text-amber-500" /> Nothing to do here yet
            </CardTitle>
            <CardDescription>
              A step does the work its actions give it, and another step already does what &quot;{currentStep.name}&quot; has ticked.
              Open Settings → Workflow Configuration and save the workflow: it shows what to change, and a step with no finance
              actions becomes an approval step.
            </CardDescription>
          </CardHeader>
        </Card>
      </div>
    );
  }

  // Workflow step not found
  if (workflowNotFound || !currentStep || !stepConfig) {
    return (
      <div className={dailyPageContainerClass}>
        <PageHeader backHref="/daily-requisition" eyebrow="Daily Requisition"
          title="Step Not Found"
          description="This workflow step does not exist or the workflow has not been configured yet."
        />
        <Card className={dailySurfaceCardClass}>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <AlertTriangle className="h-5 w-5 text-amber-500" /> No Workflow Step
            </CardTitle>
            <CardDescription>
              {`The URL slug "${stepSlug}" doesn't match any step in the Daily Requisition workflow. `}
              Please configure your workflow in Settings → Workflow Configuration.
            </CardDescription>
          </CardHeader>
        </Card>
      </div>
    );
  }

  // Access denied — unless requisitions were handed to this person here, which they may work.
  if (!canViewPage) {
    return (
      <StageAssignedView
        steps={workflowSteps}
        index={stepIndex}
        fallback={
      <div className={dailyPageContainerClass}>
        <PageHeader backHref="/daily-requisition" eyebrow="Daily Requisition" title={currentStep.name} description={stepConfig.description} />
        <Card className={dailySurfaceCardClass}>
          <CardHeader>
            <CardTitle>Access Denied</CardTitle>
            <CardDescription>You do not have permission to view this page.</CardDescription>
          </CardHeader>
          <CardContent className="flex justify-center p-8">
            <ShieldAlert className="h-16 w-16 text-destructive" />
          </CardContent>
        </Card>
      </div>
        }
      />
    );
  }

  // What each tab holds in rupees. On the payment step's Pending tab that is what is still due,
  // since part-paid requisitions sit there too.
  const tabAmount = (tabKey: string) =>
    (tabEntries[tabKey] || []).reduce((sum, entry) => {
      if (dynamicIndex === 2 && tabKey === 'pending') return sum + balanceOf(entry);
      return sum + (entry.netAmount || 0);
    }, 0);

  const markPaidTotal = markPaidTargets.reduce((sum, entry) => sum + (entry.netAmount || 0), 0);
  const markPaidLeftOut = selectedEntries.filter(
    (entry) => entry.status === 'Partially Paid' || (entry.status === 'Received for Payment' && !isManuallyPayable(entry)),
  ).length;

  // The header's figures read the stage's own queue — its first tab — in the chosen FY, whatever
  // the search and filters show.
  const queueTab = stepConfig.tabs[0];
  const queue = scoped.filter((entry) => queueTab?.statuses.includes(entry.status));
  const waits = queue.map((entry) => entry.ageDays).filter((days): days is number => days !== null);
  // Overdue is past the step's own turnaround, in working hours; by days waited where it sets none,
  // or while the working hours have not been read.
  const deadlines = queue.map((entry) => deadlineOf(entry.since)).filter((deadline): deadline is Date => deadline !== null);
  const byDeadline = deadlines.length > 0;
  const overdueCount = byDeadline ? deadlines.filter((deadline) => deadline < now).length : waits.filter((days) => days > OVERDUE_DAYS).length;
  const agingCount = byDeadline
    ? deadlines.filter((deadline) => deadline >= now && deadline.getTime() - now.getTime() <= DAY_MS).length
    : waits.filter((days) => days > 7 && days <= OVERDUE_DAYS).length;
  const freshCount = (byDeadline ? deadlines.length : waits.length) - overdueCount - agingCount;
  const overduePct = queue.length ? Math.round((overdueCount / queue.length) * 100) : 0;
  const ringTitle = byDeadline
    ? `Waiting in ${queueTab?.label ?? 'the queue'}: ${freshCount} in time · ${agingCount} due within a day · ${overdueCount} past the step's ${tatHours} working ${tatHours === 1 ? 'hour' : 'hours'}`
    : `Waiting in ${queueTab?.label ?? 'the queue'}: ${freshCount} up to 7 days · ${agingCount} for 8–${OVERDUE_DAYS} days · ${overdueCount} for more than ${OVERDUE_DAYS} days`;
  const avgWait = waits.length ? Math.round(waits.reduce((sum, days) => sum + days, 0) / waits.length) : null;
  const largestWaiting = queue.reduce((max, entry) => Math.max(max, dynamicIndex === 2 ? balanceOf(entry) : Number(entry.netAmount) || 0), 0);
  const doneTodayCount = scoped.filter((entry) => entry.doneToday).length;

  // What "More filters" holds, as removable chips under the toolbar, so nothing filters the list unseen.
  const moreChips = [
    ...(timed && ageFilter !== null ? [{ key: 'age', label: 'Waiting', value: `More than ${ageFilter} days`, onRemove: () => setAgeFilter(null) }] : []),
    ...(dateFrom ? [{ key: 'from', label: 'Date from', value: format(new Date(`${dateFrom}T00:00`), 'dd MMM yyyy'), onRemove: () => setDateFrom('') }] : []),
    ...(dateTo ? [{ key: 'to', label: 'Date to', value: format(new Date(`${dateTo}T00:00`), 'dd MMM yyyy'), onRemove: () => setDateTo('') }] : []),
    ...(minAmount ? [{ key: 'min', label: 'Net ≥', value: formatCurrency(Number(minAmount) || 0), onRemove: () => setMinAmount('') }] : []),
    ...(maxAmount ? [{ key: 'max', label: 'Net ≤', value: formatCurrency(Number(maxAmount) || 0), onRemove: () => setMaxAmount('') }] : []),
  ];
  const clearFilters = () => {
    setSearchTerm('');
    setFyFilter('all');
    setProjectFilter('');
    setAgeFilter(null);
    setDueFilter('');
    setDepartmentFilter('');
    setDateFrom('');
    setDateTo('');
    setMinAmount('');
    setMaxAmount('');
    setAssignedFilter('');
  };

  const askMany = (asking?.entries.length ?? 0) > 1;
  const askTitle = !asking
    ? ''
    : askMany
      ? `${cancelLabel} ${asking.entries.length} requisitions (${formatCurrency(asking.entries.reduce((sum, entry) => sum + (Number(entry.netAmount) || 0), 0))})?`
      : `${asking.kind === 'cancel' ? cancelLabel : asking.kind === 'reopen' ? 'Return to Pending' : returnLabel} ${asking.entries[0].receptionNo || 'this requisition'}?`;
  const viewed = viewing ? (entries.find((entry) => entry.id === viewing.id) ?? viewing) : null;

  /** The open tab's list, as shown — search and filters applied — to Excel. */
  const exportList = async () => {
    if (isExporting || !openTab) return;
    setIsExporting(true);
    try {
      // Loaded on demand: most visits never export.
      const ExcelJS = (await import('exceljs')).default;
      const isPaymentStep = dynamicIndex === 2;
      const wb = new ExcelJS.Workbook();
      const ws = wb.addWorksheet(openTab.label.slice(0, 31));
      ws.columns = [
        { header: 'Reception No', key: 'receptionNo', width: 16 },
        { header: 'Request No', key: 'depNo', width: 16 },
        { header: 'Date', key: 'date', width: 14 },
        { header: 'Waiting (days)', key: 'age', width: 14 },
        ...(timed ? [{ header: 'Due', key: 'due', width: 20 }] : []),
        { header: 'Project', key: 'project', width: 30 },
        { header: 'Department', key: 'department', width: 22 },
        { header: 'Party', key: 'party', width: 30 },
        { header: 'Status', key: 'status', width: 20 },
        { header: 'Net (INR)', key: 'net', width: 16 },
        ...(isPaymentStep
          ? [
              { header: 'Paid (INR)', key: 'paid', width: 16 },
              { header: 'Balance (INR)', key: 'balance', width: 16 },
            ]
          : []),
      ];
      visibleEntries.forEach((entry) => {
        const due = deadlineOf(entry.since);
        ws.addRow({
          receptionNo: entry.receptionNo || '',
          depNo: entry.depNo || '',
          date: entry.dateText,
          age: entry.ageDays ?? '',
          due: due ? format(due, 'dd MMM yyyy, HH:mm') : '',
          project: entry.projectName,
          department: entry.departmentName,
          party: entry.partyName || '',
          status: entry.status,
          net: Number(entry.netAmount) || 0,
          paid: paidOf(entry),
          balance: balanceOf(entry),
        });
      });
      const buffer = await wb.xlsx.writeBuffer();
      const url = URL.createObjectURL(new Blob([buffer], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }));
      const a = document.createElement('a');
      a.href = url;
      a.download = `${stepSlug}-${openTab.key}-${format(new Date(), 'yyyy-MM-dd')}.xlsx`;
      a.click();
      URL.revokeObjectURL(url);
    } catch (error) {
      console.error('Export failed:', error);
      toast({ title: 'Export failed', description: 'The list could not be exported.', variant: 'destructive' });
    } finally {
      setIsExporting(false);
    }
  };

  return (
    <>
      <div className={dailyPageContainerClass}>
        <Tabs
          value={tabValue}
          onValueChange={(value) => {
            setActiveTab(value);
            setSelectedIds(new Set());
          }}
          className="space-y-3"
        >
          {/* One card: the stage and how long its queue has waited; its tabs and today's figures;
              search and filters; then, on the bulk tab, the selection and its actions. */}
          <section className="overflow-hidden rounded-xl border bg-card shadow-sm">
            {/* A `space-y-*` parent: globals.css then drops the header's own bottom margin. */}
            <div className="space-y-0 px-4 pb-1 pt-3 sm:px-5 sm:pt-4">
              <PageHeader
                backHref="/daily-requisition"
                breadcrumbs={[{ label: 'Daily Requisition', href: '/daily-requisition' }, { label: currentStep.name }]}
                title={currentStep.name}
                badge={<LiveBadge live={isLive} />}
                actions={
                  <>
                    {/* A row of its own on a phone, where the header's actions otherwise share one. */}
                    <div
                      className="flex min-w-0 items-center gap-3 rounded-xl border bg-card px-3 py-1.5 shadow-sm max-sm:!min-w-full"
                      title={ringTitle}
                    >
                      <WaitRing fresh={freshCount} aging={agingCount} overdue={overdueCount} />
                      <div className="min-w-0 leading-tight">
                        {queue.length ? (
                          <>
                            <p className="text-sm font-semibold text-foreground">{overduePct}% overdue</p>
                            <p className="mt-0.5 whitespace-nowrap text-xs text-muted-foreground">
                              <span className="font-semibold text-red-600">{overdueCount.toLocaleString('en-IN')}</span>{' '}
                              {byDeadline
                                ? `of ${queue.length.toLocaleString('en-IN')} past due`
                                : `${overdueCount === 1 ? 'entry' : 'entries'} waiting >${OVERDUE_DAYS} days`}
                            </p>
                          </>
                        ) : (
                          <p className="text-sm font-semibold text-foreground">Nothing waiting</p>
                        )}
                      </div>
                    </div>
                    <Button
                      size="sm"
                      variant="outline"
                      className="h-9 gap-1.5 bg-white shadow-sm"
                      onClick={() => void exportList()}
                      disabled={isExporting || visibleEntries.length === 0}
                      title="The list shown, to Excel"
                    >
                      {isExporting ? <Loader2 className="h-4 w-4 animate-spin" /> : <Download className="h-4 w-4" />}
                      Export
                    </Button>
                  </>
                }
              />
            </div>

            {/* A stage that does more than one work (its ticked buttons decide): one section each. */}
            {jobs.length > 1 && (
              <div className="flex flex-wrap items-center gap-1.5 px-4 pb-3 sm:px-5" role="group" aria-label={`What ${currentStep.name} does`}>
                {jobs.map((job) => (
                  <Button
                    key={job}
                    size="sm"
                    variant={job === dynamicIndex ? 'default' : 'outline'}
                    className="h-8"
                    aria-pressed={job === dynamicIndex}
                    onClick={() => {
                      if (job === dynamicIndex) return;
                      setChosenJob({ link: linkKey, job });
                      setActiveTab('');
                      setSelectedIds(new Set());
                    }}
                  >
                    {stepWorkLabel(currentStep, JOB_ORDER[job])}
                  </Button>
                ))}
              </div>
            )}

            {/* The tabs and today's figures, as one row of cells across the card: the tabs a little
                wider, for their amounts. On narrower screens the figures take a row of their own. */}
            <div className="grid grid-cols-1 gap-px border-y bg-border lg:grid-cols-[3fr_2fr]">
              <TabsList
                indicator={false}
                className={dailyQueueTabListClass}
                style={{ gridTemplateColumns: `repeat(${stepConfig.tabs.length}, minmax(0, 1fr))` }}
              >
                {stepConfig.tabs.map((tab, i) => {
                  const amount = tabAmount(tab.key);
                  return (
                    <TabsTrigger key={tab.key} value={tab.key} className={dailyQueueTabClass} title={stepConfig.metricHints[i] || undefined}>
                      <span className="flex max-w-full items-center gap-2">
                        <span className="truncate text-sm font-medium text-muted-foreground group-data-[state=active]/tab:text-primary">{tab.label}</span>
                        <span className="shrink-0 rounded-full bg-muted px-2 text-xs font-semibold leading-5 tabular-nums text-foreground group-data-[state=active]/tab:bg-[image:var(--sel-tab-gradient)] group-data-[state=active]/tab:text-[color:var(--sel-tab-on)]">
                          {(tabEntries[tab.key] || []).length.toLocaleString('en-IN')}
                        </span>
                      </span>
                      {/* To the paisa from `sm`; shortened on a phone, where a third of the width can't hold it. */}
                      <span
                        className="max-w-full truncate font-mono text-base font-semibold leading-tight tabular-nums text-muted-foreground group-data-[state=active]/tab:text-foreground"
                        title={formatCurrency(amount)}
                      >
                        <span className="sm:hidden">{formatINRCompact(amount)}</span>
                        <span className="hidden sm:inline">{formatCurrency(amount)}</span>
                      </span>
                    </TabsTrigger>
                  );
                })}
              </TabsList>
              <dl className="grid grid-cols-3 gap-px">
                {[
                  { label: stepConfig.doneTodayLabel, value: doneTodayCount.toLocaleString('en-IN') },
                  { label: 'Avg. wait', value: avgWait === null ? '—' : `${avgWait} d` },
                  {
                    label: dynamicIndex === 2 ? 'Largest due' : 'Largest pending',
                    value: queue.length ? <span title={formatCurrency(largestWaiting)}>{formatINRCompact(largestWaiting)}</span> : '—',
                  },
                ].map((stat) => (
                  <div key={stat.label} className={dailyQueueStatClass}>
                    <dt className="truncate text-[11px] font-medium uppercase tracking-wide text-muted-foreground">{stat.label}</dt>
                    <dd className="mt-1 truncate font-mono text-base font-semibold leading-tight tabular-nums text-foreground">{stat.value}</dd>
                  </div>
                ))}
              </dl>
            </div>

            {/* Bill Tracking's filter toolbar, as on the Bill Register: search, FY, project, department
                and when it is due inline; dates and amount behind More filters, as chips once set. On a
                phone the dropdowns fold behind "Filters". */}
            <div className="bg-muted/40 px-4 py-2.5 sm:px-5">
              <BtToolbar
                framed={false}
                search={
              <div className="relative min-w-0 flex-1 sm:w-72 sm:flex-none">
                <Search className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
                <input
                  ref={searchRef}
                  type="search"
                  value={searchTerm}
                  onChange={(event) => setSearchTerm(event.target.value)}
                  placeholder="Search number, project, department, party"
                  aria-label="Search number, project, department, party"
                  aria-keyshortcuts="/"
                  className="h-9 w-full rounded-md border border-input bg-white pl-8 pr-9 text-sm shadow-sm outline-none transition placeholder:text-muted-foreground focus-visible:border-emerald-500 focus-visible:ring-2 focus-visible:ring-emerald-500/20 [&::-webkit-search-cancel-button]:hidden"
                />
                {searchTerm ? (
                  <button
                    type="button"
                    onClick={() => setSearchTerm('')}
                    aria-label="Clear search"
                    className="absolute right-1.5 top-1/2 flex h-6 w-6 -translate-y-1/2 items-center justify-center rounded text-muted-foreground hover:bg-muted hover:text-foreground"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                ) : (
                  <kbd className={cn(KBD, 'pointer-events-none absolute right-2 top-1/2 -translate-y-1/2 border-border bg-card text-muted-foreground')} aria-hidden="true">
                    /
                  </kbd>
                )}
              </div>
                }
                controls={
                  <>
                    <ToolbarSelect
                      label="FY"
                      value={fyFilter === 'all' ? '' : fyFilter}
                      onChange={(value) => setFyFilter(value || 'all')}
                      options={fyOptions.map((fy) => ({ value: String(fy), label: fyLabel(fy) }))}
                      allLabel="All years"
                    />
                    <ToolbarSelect
                      label="Project"
                      value={projectFilter}
                      onChange={setProjectFilter}
                      options={projectOptions.map(([value, label]) => ({ value, label }))}
                      allLabel="All projects"
                    />
                    <ToolbarSelect
                      label="Department"
                      value={departmentFilter}
                      onChange={setDepartmentFilter}
                      options={departmentOptions.map(([value, label]) => ({ value, label }))}
                      allLabel="All departments"
                    />
                    {/* By the step's own turnaround where it has one; by days waited where it has none. */}
                    {timed ? (
                      <ToolbarSelect
                        label="Due"
                        value={dueFilter}
                        onChange={setDueFilter}
                        options={[
                          { value: 'overdue', label: 'Overdue' },
                          { value: 'in-time', label: 'Still in time' },
                        ]}
                        allLabel="Any"
                      />
                    ) : (
                      <ToolbarSelect
                        label="Age"
                        value={ageFilter === null ? '' : String(ageFilter)}
                        onChange={(value) => setAgeFilter(value ? Number(value) : null)}
                        options={AGE_OPTIONS.map((days) => ({ value: String(days), label: `More than ${days} days` }))}
                        allLabel="Any age"
                      />
                    )}
                    {handOverOn ? (
                      <ToolbarSelect
                        label="With"
                        value={assignedFilter}
                        onChange={(value) => setAssignedFilter(value as AssignedFilter)}
                        options={[
                          { value: 'me', label: 'Handed to me' },
                          { value: 'assigned', label: 'Handed to someone' },
                          { value: 'unassigned', label: 'Not handed over' },
                        ]}
                        allLabel="Anyone"
                      />
                    ) : null}
                  </>
                }
                chips={moreChips}
                activeCount={activeFilterCount}
                onClear={clearFilters}
                actions={
                  <Button variant="outline" size="sm" className="h-9 gap-1.5 bg-white shadow-sm" onClick={() => setIsMoreFiltersOpen(true)}>
                    <SlidersHorizontal className="h-4 w-4" /> More filters
                    {moreChips.length ? (
                      <span className="rounded-full bg-emerald-600 px-1.5 text-[11px] font-semibold leading-4 text-white">{moreChips.length}</span>
                    ) : null}
                  </Button>
                }
              />
            </div>

            {renderSelectionBar()}
          </section>

          {showTakeEarly && canTakeEarly && <TakeEarlyPanel steps={workflowSteps} targetIndex={stepIndex} canTake />}

          {stepConfig.tabs.map((tab) => (
            <TabsContent key={tab.key} value={tab.key} className="mt-0">
              {renderTable(tab.key)}
            </TabsContent>
          ))}
        </Tabs>
      </div>

      {/* Revise: Finance sends an unreceived requisition back to the last step before it, with a note. */}
      <AlertDialog
        open={revising !== null}
        onOpenChange={(open) => {
          if (!open && !isUpdating) {
            setRevising(null);
            setReviseNote('');
          }
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{reviseLabel} {revising?.receptionNo}?</AlertDialogTitle>
            <AlertDialogDescription>It goes back to the last approval step before Finance, which works it again.</AlertDialogDescription>
          </AlertDialogHeader>
          <div className="space-y-1.5">
            <Label htmlFor="revise-note">What needs fixing</Label>
            <Textarea
              id="revise-note"
              rows={2}
              value={reviseNote}
              onChange={(e) => setReviseNote(e.target.value)}
              placeholder="What the approver should look at"
              className="resize-none"
            />
          </div>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={isUpdating}>Cancel</AlertDialogCancel>
            <AlertDialogAction
              disabled={isUpdating || !reviseNote.trim()}
              onClick={(event) => {
                event.preventDefault();
                if (revising) void handleReviseBack(revising, reviseNote);
              }}
            >
              {isUpdating ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <RotateCcw className="mr-2 h-4 w-4" />}
              {reviseLabel}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* GST/TDS Verification Dialog (only shown for verification step) */}
      {dynamicIndex === 1 && (
        <GstTdsVerificationDialog
          isOpen={isVerifyDialogOpen}
          onOpenChange={setIsVerifyDialogOpen}
          entry={selectedEntry}
          // Nothing to reload: the live list shows the verification as soon as it is saved.
          onSuccess={() => undefined}
          stepName={currentStep?.name}
          path={{ done: 'Received', current: 'Verify', next: ['Send for payment', 'Payment'] }}
          // Not verified yet: it can go back to Finance's Pending list from here.
          sendBack={
            selectedEntry && selectedEntry.status === 'Received' && canReturnEntry(selectedEntry)
              ? { label: returnLabel, onClick: () => ask('return', [selectedEntry]) }
              : undefined
          }
        />
      )}

      {/* Hand over to someone else (Workflow Configuration's "Allow hand over" on this stage). */}
      {handOverOn && (
        <HandOverDialog
          steps={workflowSteps}
          index={stepIndex}
          entries={handOverEntries}
          // Each was checked before it could be picked; the dialog re-checks those that are only with this person.
          canHandOverAny={Boolean(handOverEntries?.some(canHandOverAny))}
          onClose={() => {
            setHandOverEntries(null);
            setSelectedIds(new Set());
          }}
        />
      )}

      {/* More filters, as on the Bill Register: a drawer, its choices shown as chips once set. */}
      <Sheet open={isMoreFiltersOpen} onOpenChange={setIsMoreFiltersOpen}>
        <SheetContent side="right" className="flex w-full flex-col gap-0 p-0 sm:max-w-md">
          <SheetHeader className="border-b border-slate-100 px-5 py-4">
            <SheetTitle>More filters</SheetTitle>
            <SheetDescription>Applied to the list, the tab figures, the selection and any export.</SheetDescription>
          </SheetHeader>
          <div className="flex-1 space-y-5 overflow-y-auto px-5 py-4">
            {timed && (
              <fieldset className="space-y-3">
                <legend className="mb-1 text-[11px] font-semibold uppercase tracking-wide text-slate-400">Waiting</legend>
                <DrawerSelect
                  label="Waiting for"
                  value={ageFilter === null ? '' : String(ageFilter)}
                  onChange={(value) => setAgeFilter(value ? Number(value) : null)}
                  options={AGE_OPTIONS.map((days) => ({ value: String(days), label: `More than ${days} days` }))}
                  placeholder="Any length of time"
                />
              </fieldset>
            )}
            <fieldset className="space-y-3">
              <legend className="mb-1 text-[11px] font-semibold uppercase tracking-wide text-slate-400">Requisition date</legend>
              <div className="grid grid-cols-2 gap-3">
                <DrawerInput label="Date from" type="date" value={dateFrom} max={dateTo || undefined} onChange={(event) => setDateFrom(event.target.value)} />
                <DrawerInput label="Date to" type="date" value={dateTo} min={dateFrom || undefined} onChange={(event) => setDateTo(event.target.value)} />
              </div>
            </fieldset>
            <fieldset className="space-y-3">
              <legend className="mb-1 text-[11px] font-semibold uppercase tracking-wide text-slate-400">Net amount</legend>
              <div className="grid grid-cols-2 gap-3">
                <DrawerInput label="At least (₹)" type="number" inputMode="decimal" min={0} value={minAmount} onChange={(event) => setMinAmount(event.target.value)} />
                <DrawerInput label="At most (₹)" type="number" inputMode="decimal" min={0} value={maxAmount} onChange={(event) => setMaxAmount(event.target.value)} />
              </div>
            </fieldset>
          </div>
          <SheetFooter className="flex-row justify-end gap-2 border-t border-slate-100 px-5 py-3">
            <Button variant="outline" onClick={clearFilters}>
              Reset all
            </Button>
            <Button onClick={() => setIsMoreFiltersOpen(false)}>Done</Button>
          </SheetFooter>
        </SheetContent>
      </Sheet>

      {/* Cancel or return, one or many: asked first, with the reason that goes with it. */}
      <AlertDialog
        open={asking !== null}
        onOpenChange={(open) => {
          if (!open && !isUpdating) closeAsking();
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{askTitle}</AlertDialogTitle>
            <AlertDialogDescription>
              {asking?.kind === 'cancel'
                ? `${askMany ? 'They are marked Cancelled and their expense requests are' : 'It is marked Cancelled and its expense request is'} released, to be received again. Return to Pending on the Cancelled tab undoes this, unless a request has been received again by then.`
                : asking?.kind === 'reopen'
                  ? 'It goes back to Pending and takes its expense request back, unless that has been received again since.'
                  : asking && returnsTo(asking.entries[0]) === 'Received'
                    ? 'It goes back to be verified again. When it was received and its GST and TDS figures stay on it.'
                    : 'It goes back to Pending at Finance, as not received yet.'}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <div className="space-y-1.5">
            <Label htmlFor="ask-reason">
              {asking?.kind === 'cancel' ? 'Why' : asking?.kind === 'reopen' ? 'Why (optional)' : 'What needs fixing'}
            </Label>
            <Textarea
              id="ask-reason"
              rows={2}
              value={askReason}
              onChange={(e) => setAskReason(e.target.value)}
              placeholder="Kept in its history"
              className="resize-none"
            />
          </div>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={isUpdating}>Close</AlertDialogCancel>
            <AlertDialogAction
              disabled={isUpdating || (asking?.kind !== 'reopen' && !askReason.trim())}
              className={asking?.kind === 'cancel' ? 'bg-destructive text-destructive-foreground hover:bg-destructive/90' : undefined}
              onClick={(event) => {
                event.preventDefault();
                void confirmAsking();
              }}
            >
              {isUpdating ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : null}
              {asking?.kind === 'cancel' ? `${cancelLabel}${askMany ? ` ${asking.entries.length}` : ' requisition'}` : asking?.kind === 'reopen' ? 'Return to Pending' : returnLabel}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* The whole requisition: its bill, papers, payments, history and where it is. */}
      {viewing && (
        <ViewDailyRequisitionDialog
          isOpen
          onOpenChange={(open) => !open && setViewing(null)}
          // The live copy while the stage lists it; the one clicked once it has moved on.
          entry={viewed}
          projects={[...(lookups?.projects ?? new Map<string, string>())].map(([id, projectName]) => ({ id, projectName }) as Project)}
          departments={[...(lookups?.departments ?? new Map<string, string>())].map(([id, name]) => ({ id, name }) as Department)}
          // The list is live: whatever the dialog changes arrives through the listener.
          onActionComplete={() => undefined}
          stepActions={
            viewed
              ? {
                  ...(dynamicIndex === 1 && viewed.status !== 'Verified' && canVerifyEntry(viewed)
                    ? { gstVerify: { label: viewed.status === 'Received' ? 'Verify' : 'Review & Verify', onClick: () => handleOpenVerifyDialog(viewed) } }
                    : {}),
                  ...(canHandOverEntry(viewed) ? { handOver: { label: 'Hand over', onClick: () => setHandOverEntries([viewed]) } } : {}),
                }
              : undefined
          }
        />
      )}

      {/* Manual Mark as Paid (payment step): no bank entry is made, so it is confirmed first */}
      {dynamicIndex === 2 && (
        <AlertDialog open={isMarkPaidOpen} onOpenChange={setIsMarkPaidOpen}>
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>
                Mark {markPaidTargets.length} {markPaidTargets.length === 1 ? 'requisition' : 'requisitions'} as paid (
                {formatCurrency(markPaidTotal)})?
              </AlertDialogTitle>
              <AlertDialogDescription>
                Marked paid outside Bank Balance — no bank entry is made. Use Pay via voucher to pay from a bank account.
              </AlertDialogDescription>
              {markPaidLeftOut > 0 && (
                <p className="text-sm text-muted-foreground">
                  {markPaidLeftOut} selected {markPaidLeftOut === 1 ? 'requisition has' : 'requisitions have'} already been
                  part paid by voucher and {markPaidLeftOut === 1 ? 'is' : 'are'} left out. The rest can only be paid by
                  voucher.
                </p>
              )}
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel>Cancel</AlertDialogCancel>
              <AlertDialogAction onClick={handleMarkPaid} disabled={markPaidTargets.length === 0 || isUpdating}>
                Mark as Paid ({markPaidTargets.length})
              </AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      )}
    </>
  );
}

/** How a paid requisition was paid: by voucher (the first linked, then how many more), or marked paid by hand. */
function PaidVia({ entry }: { entry: Pick<DailyRequisitionEntry, 'payments' | 'manualPaid' | 'paidByName'> }) {
  // One voucher can pay a requisition over several lines. Count vouchers, not lines.
  const vouchers = [...new Map((entry.payments ?? []).map((payment) => [payment.bankPaymentId, payment])).values()];
  if (vouchers.length > 0) {
    const [first, ...more] = vouchers;
    return (
      <span className="inline-flex items-center gap-1.5">
        <span className="text-muted-foreground">Voucher</span>
        <Link href={voucherHref(first.bankPaymentId)} className="font-medium text-primary underline-offset-4 hover:underline">
          {first.voucherNo || 'View'}
        </Link>
        {more.length > 0 && (
          <span className="text-xs text-muted-foreground" title={more.map((payment) => payment.voucherNo).filter(Boolean).join(', ')}>
            +{more.length}
          </span>
        )}
      </span>
    );
  }
  if (entry.manualPaid) {
    return (
      <span>
        Marked paid
        {entry.paidByName && <span className="ml-1 text-[11px] text-muted-foreground">by {entry.paidByName}</span>}
      </span>
    );
  }
  return (
    <span className="text-muted-foreground" title="No voucher on record">
      —
    </span>
  );
}

/** `useSearchParams` (for the `?q=` search) needs a Suspense boundary above it. */
export default function DynamicWorkflowStepPage() {
  return (
    <Suspense fallback={<StepPageSkeleton />}>
      <DynamicWorkflowStepContent />
    </Suspense>
  );
}
