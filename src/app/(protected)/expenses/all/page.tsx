'use client';

/**
 * Consolidated Expenses — every department's requests in one register.
 *
 * The top of the page answers "where is the money going": the hero's figures, then by department
 * (pick one to filter), by head of A/c, and what in the register is worth a second look. Below it,
 * the register itself — searchable, filterable, sortable by any column, groupable by department,
 * project or stage, and exportable as it stands.
 *
 * Which columns show, and in what order, is module configuration (Expenses › Settings › Table &
 * Field Configuration), not a per-user toggle. Where a request has got to is read live from Daily
 * Requisition through src/lib/requisition-progress.ts, as every module does.
 */

import { Fragment, Suspense, useEffect, useMemo, useState, type CSSProperties } from 'react';
import { useSearchParams } from 'next/navigation';
import Link from 'next/link';
import { format, formatDistanceStrict } from 'date-fns';
import {
  ArrowDown,
  ArrowLeft,
  ArrowUp,
  ArrowUpDown,
  Building2,
  CopyCheck,
  Download,
  FileText,
  FlaskConical,
  HandCoins,
  Hourglass,
  Inbox,
  IndianRupee,
  Layers,
  List,
  MessageSquareWarning,
  Receipt,
  Search,
  ShieldAlert,
  SlidersHorizontal,
  TrendingUp,
  UserRound,
  X,
} from 'lucide-react';
import { collection, getDocs } from 'firebase/firestore';
import { Skeleton } from '@/components/ui/skeleton';
import { Card, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { PageHeader } from '@/components/shared/page-header';
import { useAuth } from '@/components/auth/AuthProvider';
import { useAuthorization } from '@/hooks/useAuthorization';
import { useToast } from '@/hooks/use-toast';
import { db } from '@/lib/firebase';
import type { DailyRequisitionEntry, Department, ExpenseRequest, Project } from '@/lib/types';
import {
  ExpenseDetailsDialog,
  RemarksCell,
  STAGE_FILTERS,
  formatReceptionDate,
  receptionOf,
  requisitionOf,
  type StageFilter,
} from '@/components/expenses/expense-details-dialog';
import { RegisterCards } from '@/components/expenses/register-cards';
import { DescriptionCell, NameCell, RegisterCell, TimestampCell, exportRegister } from '@/components/expenses/register-cells';
import { LoadError } from '@/components/expenses/load-error';
import {
  ByDepartmentCard,
  ByHeadCard,
  DEPARTMENT_ACCENTS,
  KpiTile,
  PALETTE,
  Segmented,
  TONE_ACCENT,
  WorthALookCard,
  accentVars,
  cx,
  departmentCode,
  type AccentPair,
  type DepartmentShare,
  type RegisterFlag,
} from '@/components/expenses/consolidated-insights';
import { useExpensesSettings } from '@/components/expenses/use-expenses-settings';
import { useLiveRequisitions } from '@/components/expenses/use-live-requisitions';
import { useIsPhone } from '@/components/expenses/use-phone';
import { applyColumnSettings } from '@/lib/expenses-settings';
import {
  figureRow,
  foldHeads,
  periodStart as startOfPeriod,
  registerFigures,
  type FigurePeriod,
  type FigureRow,
  type StageGroup,
} from '@/lib/expenses-figures';
import { DESCENDING_FIRST_COLUMNS, MONEY_COLUMNS, registerColumnTotal, registerValue } from '@/lib/expenses-register';
import { formatInr } from '@/lib/bank-balance-ledger';
import { requisitionsByRequestNo, type ProgressStage, type ProgressTone } from '@/lib/requisition-progress';
import { cn } from '@/lib/utils';

/* ── the register's rows ───────────────────────────────────────────────────────────────────────── */

type GroupBy = 'none' | 'department' | 'project' | 'stage';

/** A request with everything the page reads about it worked out once (src/lib/expenses-figures.ts). */
type RegisterRow = FigureRow<ExpenseRequest, DailyRequisitionEntry>;

const EMPTY_FILTERS = {
  requestNo: '',
  partyName: '',
  projectName: 'all',
  departmentName: 'all',
  stage: 'all' as StageFilter,
};

const DAY = 86_400_000;

/** Columns that sort largest / newest first on the first click. */
const DESCENDING_FIRST = new Set(DESCENDING_FIRST_COLUMNS);
const RIGHT_ALIGNED = new Set(MONEY_COLUMNS);

/** What a phone sorts by: its cards have no column headings to press. */
const PHONE_SORTS: { value: string; label: string; column: string; dir: 1 | -1 }[] = [
  { value: 'newest', label: 'Newest first', column: 'Timestamp', dir: -1 },
  { value: 'oldest', label: 'Oldest first', column: 'Timestamp', dir: 1 },
  { value: 'amount', label: 'Largest amount', column: 'Amount', dir: -1 },
  { value: 'balance', label: 'Largest balance', column: 'Balance', dir: -1 },
  { value: 'party', label: 'Party A to Z', column: 'Name of the party', dir: 1 },
];

/** Workflow order, for sorting by Stage. */
const STAGE_ORDER: ProgressStage[] = [
  'not-received',
  'pending',
  'received',
  'needs-review',
  'verified',
  'awaiting-payment',
  'part-paid',
  'paid',
  'cancelled',
];

const STAGE_GROUP_TONE: Record<StageGroup, ProgressTone> = {
  'not-received': 'neutral',
  'in-workflow': 'info',
  'awaiting-payment': 'progress',
  'part-paid': 'warning',
  paid: 'success',
  cancelled: 'danger',
};

const STAGE_LABEL = new Map<string, string>(STAGE_FILTERS.map(option => [option.value, option.label]));

const collator = new Intl.Collator('en-IN', { numeric: true, sensitivity: 'base' });
const uniqueSorted = (values: string[]) => [...new Set(values)].sort(collator.compare);
const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;
const sumOf = (rows: RegisterRow[]) => rows.reduce((total, row) => total + row.amount, 0);


/**
 * Same party, same amount, raised within a month of each other — each set, largest first. Monthly
 * site funds of a fixed amount are a month apart, so they do not trip it.
 */
function possibleDuplicates(rows: RegisterRow[]): RegisterRow[][] {
  const byKey = new Map<string, RegisterRow[]>();
  for (const row of rows) {
    const party = (row.expense.partyName || '').trim().toLowerCase();
    if (!party || row.amount <= 0 || row.stageGroup === 'cancelled') continue;
    const key = `${party}|${row.amount.toFixed(2)}`;
    const list = byKey.get(key);
    if (list) list.push(row);
    else byKey.set(key, [row]);
  }
  const sets: RegisterRow[][] = [];
  for (const list of byKey.values()) {
    if (list.length < 2) continue;
    const byTime = [...list].sort((a, b) => a.createdMs - b.createdMs);
    const close = byTime.filter(
      (row, i) =>
        (i > 0 && row.createdMs - byTime[i - 1].createdMs < 28 * DAY) ||
        (i < byTime.length - 1 && byTime[i + 1].createdMs - row.createdMs < 28 * DAY),
    );
    if (close.length > 1) sets.push(close);
  }
  return sets.sort((a, b) => b[0].amount - a[0].amount);
}

/** What a column sorts by. A cell with nothing in it sorts below every one that has something. */
function sortValue(column: string, row: RegisterRow): string | number {
  if (column === 'Timestamp') return row.createdMs;
  if (column === 'Stage') return STAGE_ORDER.indexOf(row.progress.stage);
  const value = registerValue(column, row);
  if (MONEY_COLUMNS.includes(column)) return typeof value === 'number' ? value : -Infinity;
  if (column === 'Reception Date') return value instanceof Date ? value.getTime() : 0;
  return typeof value === 'string' ? value : '';
}

const compareValues = (a: string | number, b: string | number) =>
  typeof a === 'number' && typeof b === 'number' ? (a === b ? 0 : a < b ? -1 : 1) : collator.compare(String(a), String(b));

/* ── small cells ───────────────────────────────────────────────────────────────────────────────── */

function StageChip({ row, unavailable }: { row: RegisterRow; unavailable: boolean }) {
  if (unavailable) {
    return (
      <span className={cx.muted} title="Daily Requisition could not be loaded">
        —
      </span>
    );
  }
  const { requisition, progress } = row;
  return (
    <span
      className={cx.stageChip}
      style={accentVars(TONE_ACCENT[progress.tone])}
      title={
        requisition
          ? `${requisition.receptionNo || 'Requisition'} · ${requisition.status || 'Pending'}`
          : 'Not yet received in Daily Requisition'
      }
    >
      <i aria-hidden="true" />
      {progress.label}
    </span>
  );
}


/* ── the page ──────────────────────────────────────────────────────────────────────────────────── */

/** A link from another module opens the list on one request (`?q=<request no>`). */
export default function AllExpensesPage() {
  return (
    <Suspense>
      <LinkedExpenses />
    </Suspense>
  );
}

/** Keyed by the number, so a second link followed from here opens on its own request. */
function LinkedExpenses() {
  const requestNo = (useSearchParams()?.get('q') ?? '').trim();
  return <AllExpenses key={requestNo} requestNo={requestNo} />;
}

function AllExpenses({ requestNo }: { requestNo: string }) {
  const { toast } = useToast();
  const { loading: isAuthLoading } = useAuth();
  const { can } = useAuthorization();
  const { settings } = useExpensesSettings();
  const isPhone = useIsPhone();

  const [projects, setProjects] = useState<Project[]>([]);
  const [departments, setDepartments] = useState<Department[]>([]);
  const [expenses, setExpenses] = useState<ExpenseRequest[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [loadFailed, setLoadFailed] = useState(false);
  /** Goes up by one each time "Try again" is pressed. */
  const [attempt, setAttempt] = useState(0);
  const [isExporting, setIsExporting] = useState(false);
  const [detailsExpense, setDetailsExpense] = useState<ExpenseRequest | null>(null);

  const [filters, setFilters] = useState(() => ({ ...EMPTY_FILTERS, requestNo }));
  const [period, setPeriod] = useState<FigurePeriod>('all');
  const [hideTests, setHideTests] = useState(false);
  const [groupBy, setGroupBy] = useState<GroupBy>('none');
  const [sort, setSort] = useState<{ column: string; dir: 1 | -1 }>({ column: 'Timestamp', dir: -1 });
  const [now] = useState(() => new Date());

  const canViewPage = can('View All', 'Expenses.Expense Requests');
  const canConfigure = can('View', 'Expenses.Settings');
  // Where each request has got to lives in Daily Requisition — read live, so a request received or
  // moved on there since this page opened shows its stage now rather than "Not received". Someone
  // who cannot read it still gets the register; only its progress goes blank.
  const {
    requisitions,
    unavailable: requisitionsUnavailable,
    loaded: requisitionsLoaded,
  } = useLiveRequisitions(!isAuthLoading && canViewPage);

  const setFilter = <K extends keyof typeof EMPTY_FILTERS>(field: K, value: (typeof EMPTY_FILTERS)[K]) =>
    setFilters(prev => ({ ...prev, [field]: value }));

  useEffect(() => {
    // Nothing to fetch for someone who may not see the page; the render shows Access Denied.
    if (isAuthLoading || !canViewPage) return;

    const fetchData = async () => {
      setIsLoading(true);
      try {
        const [projectsSnap, expensesSnap, deptsSnap] = await Promise.all([
          getDocs(collection(db, 'projects')),
          getDocs(collection(db, 'expenseRequests')),
          getDocs(collection(db, 'departments')),
        ]);
        setProjects(projectsSnap.docs.map(doc => ({ id: doc.id, ...doc.data() } as Project)));
        setDepartments(deptsSnap.docs.map(doc => ({ id: doc.id, ...doc.data() } as Department)));
        setExpenses(expensesSnap.docs.map(doc => ({ id: doc.id, ...doc.data() } as ExpenseRequest)));
        setLoadFailed(false);
      } catch (error: unknown) {
        console.error('Error fetching data:', error);
        setLoadFailed(true);
      }
      setIsLoading(false);
    };
    fetchData();
  }, [isAuthLoading, canViewPage, attempt]);

  /* ── rows ── */

  /** Each request's requisition, by Request No = Dep No — the link every module uses. */
  const requisitionByRequestNo = useMemo(() => requisitionsByRequestNo(requisitions), [requisitions]);
  const projectNameById = useMemo(() => new Map(projects.map(p => [p.id, p.projectName])), [projects]);
  const projectNameOf = (projectId: string) => projectNameById.get(projectId) || 'Unknown Project';

  const rows = useMemo<RegisterRow[]>(() => {
    const names = { projects: projectNameById, departments: new Map(departments.map(d => [d.id, d.name])) };
    return expenses.map(expense => figureRow(expense, requisitionOf(requisitionByRequestNo, expense), names));
  }, [expenses, requisitionByRequestNo, projectNameById, departments]);

  /** Departments take colours in name order, so each keeps its own whatever is filtered. */
  const departmentAccent = useMemo(() => {
    const names = uniqueSorted([...departments.map(d => d.name), ...rows.map(r => r.department)]);
    return new Map(names.map((name, i) => [name, DEPARTMENT_ACCENTS[i % DEPARTMENT_ACCENTS.length]]));
  }, [departments, rows]);
  const accentOf = (department: string): AccentPair => departmentAccent.get(department) ?? PALETTE.slate;

  const projectOptions = useMemo(() => uniqueSorted(rows.map(r => r.project)), [rows]);
  const departmentOptions = useMemo(() => uniqueSorted(rows.map(r => r.department)), [rows]);

  const periodStart = startOfPeriod(period, now);
  const periodLabel = period === 'week' ? 'This week' : period === 'month' ? format(now, 'MMMM') : 'All time';

  const filtered = useMemo(() => {
    const requestNo = filters.requestNo.trim().toLowerCase();
    const party = filters.partyName.trim().toLowerCase();
    return rows.filter(
      row =>
        (!requestNo || (row.expense.requestNo || '').toLowerCase().includes(requestNo)) &&
        (!party || (row.expense.partyName || '').toLowerCase().includes(party)) &&
        (filters.projectName === 'all' || row.project === filters.projectName) &&
        (filters.departmentName === 'all' || row.department === filters.departmentName) &&
        (requisitionsUnavailable || filters.stage === 'all' || row.stageGroup === filters.stage) &&
        (!hideTests || !row.test) &&
        (!periodStart || row.createdMs >= periodStart),
    );
  }, [rows, filters, hideTests, periodStart, requisitionsUnavailable]);

  const sorted = useMemo(
    () =>
      [...filtered].sort(
        (a, b) =>
          compareValues(sortValue(sort.column, a), sortValue(sort.column, b)) * sort.dir || b.createdMs - a.createdMs,
      ),
    [filtered, sort],
  );

  /* ── figures, from the requests in view ── */

  const figures = useMemo(() => {
    const worked = registerFigures(filtered);
    const departmentShares: DepartmentShare[] = worked.departments.map(({ name, amount, count }) => ({
      name,
      code: departmentCode(name),
      accent: departmentAccent.get(name) ?? PALETTE.slate,
      amount,
      count,
    }));
    return {
      total: worked.raised.amount,
      largest: worked.largest,
      unpaidCount: worked.unpaid.count,
      unpaidAmount: worked.unpaid.amount,
      departmentShares,
      heads: foldHeads(worked.heads),
    };
  }, [filtered, departmentAccent]);

  /* ── worth a look, across the whole register ── */

  const flags = useMemo<RegisterFlag[]>(() => {
    const out: RegisterFlag[] = [];
    const tests = rows.filter(r => r.test);
    // Test entries are their own flag; they are left out of the rest.
    const real = rows.filter(r => !r.test);

    if (tests.length) {
      out.push({
        key: 'tests',
        accent: PALETTE.amber,
        icon: FlaskConical,
        title: `${tests.length} look${tests.length === 1 ? 's' : ''} like test entr${tests.length === 1 ? 'y' : 'ies'}`,
        detail: `${formatInr(sumOf(tests), 0)} — the project, party or description says "test"`,
        action: { label: hideTests ? 'Show them' : 'Hide them', onClick: () => setHideTests(value => !value) },
      });
    }

    if (!requisitionsUnavailable) {
      const cutoff = now.getTime() - 7 * DAY;
      const waiting = real.filter(r => r.stageGroup === 'not-received' && r.createdMs > 0 && r.createdMs < cutoff);
      if (waiting.length) {
        const oldest = Math.min(...waiting.map(r => r.createdMs));
        out.push({
          key: 'not-received',
          accent: PALETTE.cyan,
          icon: Inbox,
          title: `${plural(waiting.length, 'request')} not received by finance after a week`,
          detail: `${formatInr(sumOf(waiting), 0)} · oldest raised ${formatDistanceStrict(oldest, now)} ago`,
          action: {
            label: 'Show them',
            onClick: () => {
              setPeriod('all');
              setFilters(prev => ({ ...prev, stage: 'not-received' }));
            },
          },
        });
      }
    }

    const duplicates = possibleDuplicates(real);
    if (duplicates.length) {
      const [first] = duplicates;
      const party = (first[0].expense.partyName || '').trim();
      out.push({
        key: 'duplicates',
        accent: PALETTE.violet,
        icon: CopyCheck,
        title: duplicates.length === 1 ? 'Possible duplicate' : `${duplicates.length} possible duplicates`,
        detail: `${first.length} requests to ${party} for ${formatInr(first[0].amount)} within weeks of each other${
          duplicates.length > 1 ? `, and ${duplicates.length - 1} more like it` : ''
        }`,
        action: {
          label: 'Show',
          onClick: () => {
            setPeriod('all');
            setHideTests(false);
            setFilters({ ...EMPTY_FILTERS, partyName: party });
          },
        },
      });
    }

    if (!requisitionsUnavailable) {
      const review = real.filter(r => r.progress.stage === 'needs-review');
      if (review.length) {
        out.push({
          key: 'needs-review',
          accent: PALETTE.rose,
          icon: MessageSquareWarning,
          title: `${plural(review.length, 'request')} marked "Needs review"`,
          detail: `${formatInr(sumOf(review), 0)} · flagged in Daily Requisition`,
          action: { label: review.length === 1 ? 'Open it' : 'Open first', onClick: () => setDetailsExpense(review[0].expense) },
        });
      }
      const partPaid = real.filter(r => r.stageGroup === 'part-paid');
      if (partPaid.length) {
        out.push({
          key: 'part-paid',
          accent: PALETTE.emerald,
          icon: HandCoins,
          title: `${plural(partPaid.length, 'request')} part paid`,
          detail: `${formatInr(partPaid.reduce((sum, r) => sum + r.progress.balance, 0), 0)} balance still due`,
          action: {
            label: 'Show them',
            onClick: () => {
              setPeriod('all');
              setFilters(prev => ({ ...prev, stage: 'part-paid' }));
            },
          },
        });
      }
    }
    return out.slice(0, 4);
  }, [rows, hideTests, requisitionsUnavailable, now]);

  /* ── table layout ── */

  const columns = useMemo(() => {
    const { order, visibility } = applyColumnSettings(settings.registers.all);
    return order.filter(key => visibility[key]);
  }, [settings]);
  const maxAmount = Math.max(0, ...filtered.map(r => r.amount));

  const groups = useMemo(() => {
    if (groupBy === 'none') return null;
    const byKey = new Map<string, RegisterRow[]>();
    for (const row of sorted) {
      const key = groupBy === 'department' ? row.department : groupBy === 'project' ? row.project : row.stageGroup;
      const list = byKey.get(key);
      if (list) list.push(row);
      else byKey.set(key, [row]);
    }
    return [...byKey.entries()]
      .map(([key, list]) => ({
        key,
        label: groupBy === 'stage' ? STAGE_LABEL.get(key) ?? key : key,
        accent:
          groupBy === 'department'
            ? departmentAccent.get(key) ?? PALETTE.slate
            : groupBy === 'stage'
              ? TONE_ACCENT[STAGE_GROUP_TONE[key as StageGroup]]
              : PALETTE.teal,
        rows: list,
        total: sumOf(list),
      }))
      .sort((a, b) => b.total - a.total);
  }, [groupBy, sorted, departmentAccent]);

  const toggleSort = (column: string) =>
    setSort(prev =>
      prev.column === column
        ? { column, dir: prev.dir === 1 ? -1 : 1 }
        : { column, dir: DESCENDING_FIRST.has(column) ? -1 : 1 },
    );

  /* ── filters shown as pills ── */

  const pills: { key: string; label: string; accent: AccentPair; clear: () => void }[] = [];
  if (period !== 'all') pills.push({ key: 'period', label: periodLabel, accent: PALETTE.indigo, clear: () => setPeriod('all') });
  if (filters.requestNo) pills.push({ key: 'requestNo', label: `Request: ${filters.requestNo}`, accent: PALETTE.violet, clear: () => setFilter('requestNo', '') });
  if (filters.partyName) pills.push({ key: 'partyName', label: `Party: ${filters.partyName}`, accent: PALETTE.blue, clear: () => setFilter('partyName', '') });
  if (filters.projectName !== 'all') pills.push({ key: 'projectName', label: filters.projectName, accent: PALETTE.teal, clear: () => setFilter('projectName', 'all') });
  if (filters.departmentName !== 'all') pills.push({ key: 'departmentName', label: filters.departmentName, accent: accentOf(filters.departmentName), clear: () => setFilter('departmentName', 'all') });
  if (filters.stage !== 'all' && !requisitionsUnavailable) pills.push({ key: 'stage', label: STAGE_LABEL.get(filters.stage) ?? filters.stage, accent: PALETTE.amber, clear: () => setFilter('stage', 'all') });
  if (hideTests) pills.push({ key: 'hideTests', label: 'Test entries hidden', accent: PALETTE.slate, clear: () => setHideTests(false) });

  const clearAll = () => {
    setFilters(EMPTY_FILTERS);
    setHideTests(false);
    setPeriod('all');
  };

  /* ── export ── */

  const exportRows = async () => {
    setIsExporting(true);
    try {
      const fileName = await exportRegister({
        name: 'Consolidated Expenses',
        columns,
        entries: sorted,
        unavailable: requisitionsUnavailable,
      });
      toast({ title: 'Exported', description: `${plural(sorted.length, 'request')} saved to ${fileName}.` });
    } catch (error) {
      console.error('Could not export the register:', error);
      toast({ title: 'Not exported', description: 'The Excel file could not be made. Try again.', variant: 'destructive' });
    } finally {
      setIsExporting(false);
    }
  };

  /* ── loading and access ── */

  if (isAuthLoading || (canViewPage && (isLoading || !requisitionsLoaded))) {
    return (
      <div className="w-full space-y-3.5">
        <Skeleton className="h-[184px] w-full rounded-[22px]" />
        <div className="grid gap-3.5 lg:grid-cols-3">
          {Array.from({ length: 3 }).map((_, i) => (
            <Skeleton key={i} className="h-56 rounded-[18px]" />
          ))}
        </div>
        <Skeleton className="h-96 w-full rounded-[18px]" />
      </div>
    );
  }

  if (!canViewPage) {
    return (
      <div className="w-full">
        <PageHeader icon={Layers} title="Consolidated Expenses" backHref="/expenses" />
        <Card className="border-destructive/30">
          <CardHeader className="pb-2 text-center">
            <div className="mx-auto mb-3 flex h-14 w-14 items-center justify-center rounded-full bg-destructive/10">
              <ShieldAlert className="h-7 w-7 text-destructive" />
            </div>
            <CardTitle>Access Denied</CardTitle>
            <CardDescription>You do not have permission to view this page.</CardDescription>
          </CardHeader>
        </Card>
      </div>
    );
  }

  if (loadFailed) {
    return (
      <div className="w-full space-y-4">
        <PageHeader icon={Layers} title="Consolidated Expenses" backHref="/expenses" />
        <LoadError what="The consolidated register" onRetry={() => setAttempt(n => n + 1)} />
      </div>
    );
  }

  /* ── the register's rows ── */

  const testTag = (row: RegisterRow) =>
    row.test ? (
      <span className={cx.testTag} title="Looks like a test entry">
        TEST?
      </span>
    ) : null;

  const renderCell = (column: string, row: RegisterRow) => {
    const e = row.expense;
    switch (column) {
      case 'Request No':
        // The row as a whole opens the details; this button is the keyboard's way in, so the
        // row keeps its table semantics.
        return (
          <button
            type="button"
            className={cx.reqNo}
            onClick={() => setDetailsExpense(e)}
            aria-label={`View full details of expense request ${e.requestNo}`}
          >
            {e.requestNo || '—'}
          </button>
        );
      case 'Timestamp':
        return <TimestampCell value={e.createdAt} />;
      case 'Department':
        return (
          <span className={cx.dchip}>
            <i aria-hidden="true" />
            {row.department}
          </span>
        );
      case 'Project Name':
        // Two lines, the rest on hover: on one line a long name put Paid and Balance off the screen.
        return (
          <NameCell text={row.project} className={cn(cx.strong, 'sm:max-w-[10.5rem]')}>
            {testTag(row)}
          </NameCell>
        );
      case 'Amount':
        return (
          <div className={cn(cx.amt, cx.num)}>
            {formatInr(row.amount)}
            <div className={cx.amtBar} aria-hidden="true">
              <i style={{ width: `${maxAmount > 0 ? (Math.max(0, row.amount) / maxAmount) * 100 : 0}%` }} />
            </div>
          </div>
        );
      case 'Remarks':
        return <RemarksCell remarks={e.remarks} />;
      case 'Description':
        return <DescriptionCell text={e.description} />;
      case 'Name of the party':
        return <NameCell text={e.partyName} className={cx.strong} />;
      case 'Reception No':
        return receptionOf(e, row.requisition).receptionNo || <span className={cx.muted}>—</span>;
      case 'Reception Date':
        return formatReceptionDate(receptionOf(e, row.requisition).receptionDate);
      case 'Stage':
        return <StageChip row={row} unavailable={requisitionsUnavailable} />;
      default:
        return <RegisterCell column={column} entry={row} unavailable={requisitionsUnavailable} />;
    }
  };

  const renderRow = (row: RegisterRow) => (
    <tr
      key={row.expense.id}
      className={cx.row}
      style={{ '--dc': accentOf(row.department)[1] } as CSSProperties}
      onClick={() => setDetailsExpense(row.expense)}
    >
      {columns.map(column => (
        <td key={column} className={cn(RIGHT_ALIGNED.has(column) && cx.right)}>
          {renderCell(column, row)}
        </td>
      ))}
    </tr>
  );

  /** A phone's cards. A group's heading stands above them, so each group is a list of its own. */
  const renderCards = (list: RegisterRow[]) => (
    <RegisterCards
      rows={list}
      visible={columns}
      unavailable={requisitionsUnavailable}
      onOpen={setDetailsExpense}
      projectNote={testTag}
    />
  );
  const phoneSort = PHONE_SORTS.find(option => option.column === sort.column && option.dir === sort.dir);

  const totals = new Map(
    columns
      .filter(column => RIGHT_ALIGNED.has(column) && column !== 'Amount')
      .map(column => [column, registerColumnTotal(column, sorted, requisitionsUnavailable)]),
  );
  const amountIndex = columns.indexOf('Amount');
  const totalLabelIndex = amountIndex === 0 ? 1 : 0;
  const departmentsInView = figures.departmentShares;
  const sortNote =
    sort.column === 'Timestamp'
      ? sort.dir === -1
        ? 'Newest first'
        : 'Oldest first'
      : `Sorted by ${sort.column}, ${sort.dir === 1 ? 'ascending' : 'descending'}`;

  return (
    <div className={cx.scope}>
      {/* ── hero ── */}
      <section className={cx.hero}>
        <div className={cx.heroTop}>
          <div className={cx.heroTitleBlock}>
            <Link href="/expenses" className={cx.back} aria-label="Back to Expenses" title="Back">
              <ArrowLeft aria-hidden="true" />
            </Link>
            <span className={cx.logo} aria-hidden="true">
              <Layers />
            </span>
            <div className="min-w-0">
              <p className={cx.eyebrow}>Expenses · All departments</p>
              <h1 className={cx.title}>Consolidated Expenses</h1>
            </div>
          </div>
          <div className={cx.heroActions}>
            <Segmented
              hero
              label="Period"
              value={period}
              onChange={setPeriod}
              options={[
                { value: 'week', label: 'This week' },
                { value: 'month', label: format(now, 'MMMM') },
                { value: 'all', label: 'All' },
              ]}
            />
            <button type="button" className={cx.heroBtn} onClick={() => void exportRows()} disabled={!sorted.length || isExporting}>
              <Download aria-hidden="true" />
              Export
            </button>
            {canConfigure && (
              <Link
                href="/expenses/settings/field-control"
                className={cn(cx.heroBtn, cx.heroBtnSolid)}
                title="Which columns show, and in what order — Expenses › Settings"
              >
                <SlidersHorizontal aria-hidden="true" />
                Columns
              </Link>
            )}
          </div>
        </div>

        {/* Whole rupees up here; the rows carry the paise. */}
        <div className={cx.kpis}>
          <KpiTile
            icon={FileText}
            accent={PALETTE.blue}
            label="Total requests"
            value={filtered.length}
            note={filtered.length !== rows.length ? `of ${rows.length} in the register` : 'in the register'}
          />
          <KpiTile
            icon={IndianRupee}
            accent={PALETTE.emerald}
            label="Total amount"
            value={formatInr(figures.total, 0)}
            note={filtered.length ? `across ${plural(departmentsInView.length, 'department')}` : '—'}
          />
          <KpiTile
            icon={Building2}
            accent={PALETTE.violet}
            label="Departments"
            value={departmentsInView.length}
            note={departmentsInView.map(d => d.code).join(' · ') || '—'}
          />
          <KpiTile
            icon={TrendingUp}
            accent={PALETTE.amber}
            label="Avg per request"
            value={filtered.length ? formatInr(figures.total / filtered.length, 0) : '—'}
            note={filtered.length ? `largest ${formatInr(figures.largest, 0)}` : '—'}
          />
          <KpiTile
            icon={Hourglass}
            accent={PALETTE.rose}
            label="Not yet paid"
            value={requisitionsUnavailable ? '—' : figures.unpaidCount}
            note={
              requisitionsUnavailable
                ? 'Daily Requisition unavailable'
                : !filtered.length
                  ? '—'
                  : figures.unpaidCount
                    ? `${formatInr(figures.unpaidAmount, 0)} still to pay`
                    : 'all settled'
            }
          />
        </div>
      </section>

      {/* ── insights ── */}
      <div className={cx.insights}>
        <ByDepartmentCard
          items={departmentsInView}
          total={figures.total}
          selected={filters.departmentName}
          onSelect={name => setFilter('departmentName', filters.departmentName === name ? 'all' : name)}
        />
        <ByHeadCard items={figures.heads} />
        <WorthALookCard flags={flags} />
      </div>

      {/* ── register ── */}
      <section className={cx.card}>
        <div className={cx.cardHead}>
          <span className={cx.cardIcon} style={accentVars(PALETTE.blue)} aria-hidden="true">
            <List />
          </span>
          <div className={cx.cardTitleBlock}>
            <h2 className={cx.cardTitle}>
              Expense requests
              <span className={cx.countChip}>
                {sorted.length !== rows.length ? `${sorted.length} of ${rows.length}` : plural(rows.length, 'request')}
              </span>
            </h2>
            <p className={cx.cardNote}>
              {sortNote} · {isPhone ? 'tap a request number' : 'click a row'} for details
            </p>
          </div>
          <span className={cx.spacer} />
          <span className={cx.groupLabel}>Group by</span>
          <Segmented
            label="Group by"
            value={groupBy}
            onChange={setGroupBy}
            options={[
              { value: 'none', label: 'None' },
              { value: 'department', label: 'Department' },
              { value: 'project', label: 'Project' },
              { value: 'stage', label: 'Stage', disabled: requisitionsUnavailable },
            ]}
          />
        </div>

        <div className={cx.filters}>
          <label className={cx.search} style={accentVars(PALETTE.violet)}>
            <Search aria-hidden="true" />
            <input
              value={filters.requestNo}
              onChange={event => setFilter('requestNo', event.target.value)}
              placeholder="Search request no…"
              aria-label="Search request no"
            />
          </label>
          <label className={cx.search} style={accentVars(PALETTE.blue)}>
            <UserRound aria-hidden="true" />
            <input
              value={filters.partyName}
              onChange={event => setFilter('partyName', event.target.value)}
              placeholder="Search party name…"
              aria-label="Search party name"
            />
          </label>
          <Select value={filters.projectName} onValueChange={value => setFilter('projectName', value)}>
            <SelectTrigger
              aria-label="Project"
              className={cn(cx.sel, filters.projectName !== 'all' && cx.selSet)}
              style={accentVars(PALETTE.teal)}
            >
              <SelectValue placeholder="All projects" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All projects</SelectItem>
              {projectOptions.map(name => (
                <SelectItem key={name} value={name}>
                  {name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Select value={filters.departmentName} onValueChange={value => setFilter('departmentName', value)}>
            <SelectTrigger
              aria-label="Department"
              className={cn(cx.sel, filters.departmentName !== 'all' && cx.selSet)}
              style={accentVars(PALETTE.violet)}
            >
              <SelectValue placeholder="All departments" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All departments</SelectItem>
              {departmentOptions.map(name => (
                <SelectItem key={name} value={name}>
                  {name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Select
            value={filters.stage}
            onValueChange={value => setFilter('stage', value as StageFilter)}
            disabled={requisitionsUnavailable}
          >
            <SelectTrigger
              aria-label="Stage"
              className={cn(cx.sel, filters.stage !== 'all' && cx.selSet)}
              style={accentVars(PALETTE.amber)}
            >
              <SelectValue placeholder="All stages" />
            </SelectTrigger>
            <SelectContent>
              {STAGE_FILTERS.map(option => (
                <SelectItem key={option.value} value={option.value}>
                  {option.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          {isPhone && (
            <Select
              value={phoneSort?.value ?? ''}
              onValueChange={value => {
                const option = PHONE_SORTS.find(candidate => candidate.value === value);
                if (option) setSort({ column: option.column, dir: option.dir });
              }}
            >
              <SelectTrigger aria-label="Sort" className={cx.sel} style={accentVars(PALETTE.blue)}>
                <SelectValue placeholder="Sort by" />
              </SelectTrigger>
              <SelectContent>
                {PHONE_SORTS.map(option => (
                  <SelectItem key={option.value} value={option.value}>
                    {option.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          )}
          <span className={cx.spacer} />
          <label className={cx.check}>
            <input type="checkbox" checked={hideTests} onChange={event => setHideTests(event.target.checked)} />
            Hide test entries
          </label>
        </div>

        {pills.length > 0 && (
          <div className={cx.pills}>
            {pills.map(pill => (
              <span key={pill.key} className={cx.pill} style={accentVars(pill.accent)}>
                <span>{pill.label}</span>
                <button type="button" className={cx.pillX} onClick={pill.clear} aria-label={`Remove filter: ${pill.label}`}>
                  <X aria-hidden="true" />
                </button>
              </span>
            ))}
            <button type="button" className={cx.plainBtn} onClick={clearAll}>
              Clear all
            </button>
          </div>
        )}

        {requisitionsUnavailable && (
          <p className={cx.unavailable}>Stage and payments could not be loaded from Daily Requisition.</p>
        )}

        {isPhone ? (
          <div className={cx.phoneList}>
            {sorted.length === 0 ? (
              <div className="flex flex-col items-center gap-2 py-8 text-center text-sm text-muted-foreground">
                <Receipt className="h-8 w-8 opacity-40" aria-hidden="true" />
                <p>{rows.length ? 'No requests match these filters.' : 'No expense requests yet.'}</p>
                {pills.length > 0 && (
                  <button type="button" className={cx.plainBtn} onClick={clearAll}>
                    Clear filters
                  </button>
                )}
              </div>
            ) : groups ? (
              groups.map(group => (
                <section key={`${groupBy}-${group.key}`} style={{ '--dc': group.accent[1] } as CSSProperties}>
                  <h3 className={cx.phoneGroup}>
                    {group.label}
                    <small>
                      {plural(group.rows.length, 'request')} · {formatInr(group.total)}
                    </small>
                  </h3>
                  {renderCards(group.rows)}
                </section>
              ))
            ) : (
              <div>{renderCards(sorted)}</div>
            )}
          </div>
        ) : (
        <div className={cx.tableBox}>
          <table className={cx.table}>
            <thead>
              <tr>
                {columns.map(column => {
                  const on = sort.column === column;
                  const SortIcon = on ? (sort.dir === 1 ? ArrowUp : ArrowDown) : ArrowUpDown;
                  return (
                    <th
                      key={column}
                      scope="col"
                      className={cn(RIGHT_ALIGNED.has(column) && cx.right, on && cx.thOn)}
                      aria-sort={on ? (sort.dir === 1 ? 'ascending' : 'descending') : 'none'}
                    >
                      <button type="button" className={cx.thBtn} onClick={() => toggleSort(column)}>
                        {column}
                        <SortIcon aria-hidden="true" />
                      </button>
                    </th>
                  );
                })}
              </tr>
            </thead>
            <tbody>
              {sorted.length === 0 ? (
                <tr className={cx.emptyRow}>
                  <td colSpan={columns.length}>
                    <Receipt aria-hidden="true" />
                    <p>{rows.length ? 'No requests match these filters.' : 'No expense requests yet.'}</p>
                    {pills.length > 0 && (
                      <button type="button" className={cx.plainBtn} onClick={clearAll}>
                        Clear filters
                      </button>
                    )}
                  </td>
                </tr>
              ) : groups ? (
                groups.map(group => (
                  <Fragment key={group.key}>
                    <tr className={cx.groupRow} style={{ '--dc': group.accent[1] } as CSSProperties}>
                      <td colSpan={columns.length}>
                        {group.label}
                        <small>
                          {plural(group.rows.length, 'request')} · {formatInr(group.total)}
                        </small>
                      </td>
                    </tr>
                    {group.rows.map(renderRow)}
                  </Fragment>
                ))
              ) : (
                sorted.map(renderRow)
              )}
            </tbody>
            {sorted.length > 0 && (
              <tfoot>
                <tr>
                  {columns.map((column, i) =>
                    i === amountIndex ? (
                      <td key={column} className={cn(cx.right, cx.num, cx.totalAmt)}>
                        {formatInr(figures.total)}
                      </td>
                    ) : RIGHT_ALIGNED.has(column) && i !== totalLabelIndex ? (
                      <td key={column} className={cn(cx.right, cx.num)}>
                        {totals.get(column) == null ? '' : formatInr(totals.get(column) ?? 0)}
                      </td>
                    ) : i === totalLabelIndex ? (
                      <td key={column}>Total · {plural(sorted.length, 'request')}</td>
                    ) : (
                      <td key={column} />
                    ),
                  )}
                </tr>
              </tfoot>
            )}
          </table>
        </div>
        )}

        <div className={cx.foot}>
          <span>
            Showing {sorted.length} of {rows.length} · {isPhone ? formatInr(figures.total) : plural(columns.length, 'column')}
          </span>
          <span className={cx.spacer} />
          <span>
            Columns follow Expenses › Settings
            {canConfigure && (
              <>
                {' · '}
                <Link href="/expenses/settings/field-control">Change</Link>
              </>
            )}
          </span>
        </div>
      </section>

      <ExpenseDetailsDialog
        expense={detailsExpense}
        projectName={detailsExpense ? projectNameOf(detailsExpense.projectId) : ''}
        requisition={detailsExpense ? requisitionOf(requisitionByRequestNo, detailsExpense) : undefined}
        requisitionsUnavailable={requisitionsUnavailable}
        open={!!detailsExpense}
        onOpenChange={open => { if (!open) setDetailsExpense(null); }}
      />
    </div>
  );
}
