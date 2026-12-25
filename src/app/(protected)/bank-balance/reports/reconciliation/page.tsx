'use client';
export const dynamic = 'force-dynamic';

/**
 * Requisition Check — where Expenses, Daily Requisition and Bank Balance disagree about a payment.
 *
 * The comparison is `checkPayments` (src/lib/payment-reconciliation.ts): this page reads the three
 * registers, cuts the findings to a period, and shows them check by check with what to do about
 * each. It reads records of all three modules, so it opens only for someone who may see the reports
 * of all three; requests are read only for the departments they may open in Expenses. It writes
 * nothing.
 */

import { useEffect, useMemo, useState, type ReactNode } from 'react';
import type { DateRange } from 'react-day-picker';
import { collection, getDocs, query, where, type DocumentData, type QueryDocumentSnapshot } from 'firebase/firestore';
import { format } from 'date-fns';
import { AlertTriangle, CircleCheck, Download, ListChecks, RefreshCw } from 'lucide-react';

import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { DataList, CellLink, type ListColumn } from '@/components/shared/data-list';
import { FilterBar } from '@/components/shared/filter-bar';
import { InfoTip } from '@/components/shared/info-tip';
import { PageHeader } from '@/components/shared/page-header';
import { TableCard } from '@/components/shared/table-card';
import {
  BANK_PAGE,
  BankAccessDenied,
  BankBalanceBackground,
  BankDateRangeFilter,
  BankPageSkeleton,
} from '@/components/bank-balance/page-kit';
import { DprStat, DprStatStrip } from '@/components/project-management/dpr/reports-parts';
import { useExpensesActor } from '@/components/expenses/use-expenses-actor';
import { useAuthorization } from '@/hooks/useAuthorization';
import { useToast } from '@/hooks/use-toast';
import { formatDay, formatInr } from '@/lib/bank-balance-ledger';
import { getDateRangeFromPreset, type DateRangePreset } from '@/lib/date-range-presets';
import { db } from '@/lib/firebase';
import {
  PAYMENT_CHECKS,
  checkPayments,
  checkSheets,
  type CheckDebit,
  type CheckInfo,
  type CheckKey,
  type CheckRequest,
  type CheckRequisition,
  type Finding,
} from '@/lib/payment-reconciliation';
import { exportWorkbook } from '@/lib/report-excel';
import { requisitionHref, voucherHref } from '@/lib/requisition-progress';
import { cn } from '@/lib/utils';

const TITLE = 'Requisition Check';
const DEFAULT_PRESET: DateRangePreset = 'thisMonth';
/** Rows shown under a check before "Show all": enough to work through, quick to draw on an old PC. */
const FIRST_ROWS = 50;
/** Firestore's cap on the values of one `in` filter. */
const IN_LIMIT = 30;

interface Registers {
  requests: CheckRequest[];
  requisitions: CheckRequisition[];
  debits: CheckDebit[];
  departments: Map<string, string>;
  projects: Map<string, string>;
  /** Departments whose requests were read, or null when every one was. */
  limitedTo: number | null;
}

const rowsOf = <T,>(docs: QueryDocumentSnapshot<DocumentData>[]) => docs.map((entry) => ({ ...entry.data(), id: entry.id }) as unknown as T);
const namesOf = (docs: QueryDocumentSnapshot<DocumentData>[], field: string) =>
  new Map(docs.map((entry) => [entry.id, String(entry.data()[field] ?? '').trim()]));

/** The three registers and the names in them. All or nothing: a part would report false differences. */
async function readRegisters(everyDepartment: boolean, mayOpen: (departmentId: string) => boolean): Promise<Registers> {
  const [departments, projects] = await Promise.all([getDocs(collection(db, 'departments')), getDocs(collection(db, 'projects'))]);
  const openIds = everyDepartment ? [] : departments.docs.map((entry) => entry.id).filter(mayOpen);
  const chunks: string[][] = [];
  for (let at = 0; at < openIds.length; at += IN_LIMIT) chunks.push(openIds.slice(at, at + IN_LIMIT));

  const [requests, requisitions, debits] = await Promise.all([
    everyDepartment
      ? getDocs(collection(db, 'expenseRequests')).then((snap) => snap.docs)
      : Promise.all(chunks.map((ids) => getDocs(query(collection(db, 'expenseRequests'), where('departmentId', 'in', ids))))).then((snaps) =>
          snaps.flatMap((snap) => snap.docs),
        ),
    getDocs(collection(db, 'dailyRequisitions')),
    getDocs(query(collection(db, 'bankExpenses'), where('type', '==', 'Debit'))),
  ]);
  return {
    requests: rowsOf<CheckRequest>(requests),
    requisitions: rowsOf<CheckRequisition>(requisitions.docs),
    debits: rowsOf<CheckDebit>(debits.docs),
    departments: namesOf(departments.docs, 'name'),
    projects: namesOf(projects.docs, 'projectName'),
    limitedTo: everyDepartment ? null : openIds.length,
  };
}

const Dash = () => <span className="text-muted-foreground">—</span>;

/** One side of a finding: rupees, a name, or nothing recorded there. */
function Side({ value }: { value: Finding['left'] }) {
  if (value === null || value === '') return <Dash />;
  if (typeof value === 'number') return <span className="whitespace-nowrap tabular-nums">{formatInr(value)}</span>;
  return (
    <span className="block max-w-[14rem] truncate" title={value}>
      {value}
    </span>
  );
}

function RecordNo({ value, href }: { value: string; href: string | null }) {
  if (!value) return <Dash />;
  if (!href) return <span className="whitespace-nowrap">{value}</span>;
  return (
    <CellLink href={href} className="whitespace-nowrap font-medium text-primary hover:underline">
      {value}
    </CellLink>
  );
}

/** One check with findings: what it found, and what to do. */
function CheckCard({ check, findings, columns }: { check: CheckInfo; findings: Finding[]; columns: Array<ListColumn<Finding>> }) {
  const [showAll, setShowAll] = useState(false);
  const shown = showAll ? findings : findings.slice(0, FIRST_ROWS);
  return (
    <TableCard
      title={check.title}
      description={check.about}
      descriptionAs="info"
      icon={AlertTriangle}
      count={findings.length}
      noun="record"
      scroll="natural"
      toolbar={
        <p className="text-sm leading-relaxed">
          <span className="font-semibold">What to do: </span>
          {check.action}
        </p>
      }
      footer={
        findings.length > FIRST_ROWS ? (
          <Button type="button" variant="ghost" size="sm" onClick={() => setShowAll((open) => !open)}>
            {showAll ? `Show the first ${FIRST_ROWS}` : `Show all ${findings.length}`}
          </Button>
        ) : undefined
      }
    >
      <div className="p-3 sm:p-0">
        <DataList rows={shown} columns={columns} dense frameless />
      </div>
    </TableCard>
  );
}

function Notice({ children, action }: { children: ReactNode; action?: ReactNode }) {
  return (
    <Card className="flex flex-col items-center gap-3 px-4 py-10 text-center text-sm text-muted-foreground">
      {children}
      {action}
    </Card>
  );
}

export default function RequisitionCheckPage() {
  const { toast } = useToast();
  const { can, isLoading: authLoading } = useAuthorization();
  const { may, canViewDepartment, seesEveryDepartment, isLoading: actorLoading } = useExpensesActor();
  const ready = !authLoading && !actorLoading;
  const canView =
    ready && can('View', 'Bank Balance.Reports') && can('View', 'Daily Requisition.Reports') && may('view-reports').allowed;
  const canOpenRequisition = can('View', 'Daily Requisition.Entry Sheet');
  const canOpenVoucher = can('View', 'Bank Balance.Expenses');

  const [refreshCount, setRefreshCount] = useState(0);
  const [registers, setRegisters] = useState<Registers | null>(null);
  const [failed, setFailed] = useState(false);
  // One object per load; the page is loading while the last one asked for has not settled.
  const request = useMemo(
    () => (canView ? { refreshCount, seesEveryDepartment, canViewDepartment } : null),
    [canView, refreshCount, seesEveryDepartment, canViewDepartment],
  );
  const [settled, setSettled] = useState<object | null>(null);
  const isBusy = request !== null && settled !== request;

  useEffect(() => {
    if (!request) return;
    // An older answer must not replace a newer one.
    let stale = false;
    readRegisters(request.seesEveryDepartment, request.canViewDepartment)
      .then((next) => {
        if (stale) return;
        setRegisters(next);
        setFailed(false);
        setSettled(request);
      })
      .catch((error) => {
        if (stale) return;
        console.error('Requisition Check could not read the registers:', error);
        setFailed(true);
        setSettled(request);
      });
    return () => {
      stale = true;
    };
  }, [request]);

  const [preset, setPreset] = useState<DateRangePreset>(DEFAULT_PRESET);
  const [range, setRange] = useState<DateRange | undefined>(() => getDateRangeFromPreset(DEFAULT_PRESET as Exclude<DateRangePreset, 'custom'>));
  const [search, setSearch] = useState('');
  const [checkFilter, setCheckFilter] = useState<CheckKey | 'all'>('all');
  const [departmentFilter, setDepartmentFilter] = useState('all');

  const from = range?.from ? format(range.from, 'yyyy-MM-dd') : '';
  const to = range?.to ? format(range.to, 'yyyy-MM-dd') : from;

  const result = useMemo(
    () =>
      registers &&
      checkPayments({
        requests: registers.requests,
        requisitions: registers.requisitions,
        debits: registers.debits,
        from,
        to,
        names: { department: (id) => registers.departments.get(id), project: (id) => registers.projects.get(id) },
      }),
    [registers, from, to],
  );

  const findings = useMemo(() => {
    const wanted = search.trim().toLowerCase();
    return (result?.findings ?? []).filter(
      (finding) =>
        (checkFilter === 'all' || finding.check === checkFilter) &&
        (departmentFilter === 'all' || finding.departmentId === departmentFilter) &&
        (!wanted ||
          [finding.receptionNo, finding.requestNo, finding.voucherNo, finding.partyName, finding.problem].some((value) =>
            value.toLowerCase().includes(wanted),
          )),
    );
  }, [result, search, checkFilter, departmentFilter]);

  /** The departments that have findings in this period, by name. */
  const departmentChoices = useMemo(() => {
    const ids = new Set((result?.findings ?? []).map((finding) => finding.departmentId).filter(Boolean));
    if (departmentFilter !== 'all') ids.add(departmentFilter);
    return [...ids].map((id) => ({ id, name: registers?.departments.get(id) || 'Not in the list' })).sort((a, b) => a.name.localeCompare(b.name));
  }, [result, registers, departmentFilter]);

  if (!ready || (canView && !registers && !failed)) return <BankPageSkeleton kpis={4} blocks={2} />;
  if (!canView) {
    return <BankAccessDenied title={TITLE} what="this check. It needs View on the reports of Expenses, Daily Requisition and Bank Balance" />;
  }

  const departmentName = (id: string) => registers?.departments.get(id) || 'Not in the list';
  const all = result?.findings ?? [];
  const serious = all.filter((finding) => PAYMENT_CHECKS.find((check) => check.key === finding.check)?.level === 'bad').length;
  const withFindings = PAYMENT_CHECKS.filter((check) => findings.some((finding) => finding.check === check.key));
  const clean = PAYMENT_CHECKS.filter((check) => !all.some((finding) => finding.check === check.key));
  const activeCount = (preset !== DEFAULT_PRESET ? 1 : 0) + (checkFilter !== 'all' ? 1 : 0) + (departmentFilter !== 'all' ? 1 : 0);

  const columnsFor = (check: CheckInfo, own: Finding[]): Array<ListColumn<Finding>> => {
    const align = own.every((finding) => typeof finding.left !== 'string' && typeof finding.right !== 'string') ? ('right' as const) : undefined;
    return [
      { header: 'Date', cell: (finding) => <span className="whitespace-nowrap">{finding.date ? formatDay(finding.date) : 'Not recorded'}</span> },
      {
        header: 'Reception No.',
        mobile: 'title',
        cell: (finding) => (
          <RecordNo
            value={finding.receptionNo}
            href={canOpenRequisition && finding.requisitionId && finding.receptionNo ? requisitionHref(finding.receptionNo) : null}
          />
        ),
      },
      { header: 'Request No.', cell: (finding) => <RecordNo value={finding.requestNo} href={null} /> },
      ...(own.some((finding) => finding.voucherNo)
        ? [
            {
              header: 'Voucher No.',
              cell: (finding: Finding) => (
                <RecordNo value={finding.voucherNo} href={canOpenVoucher && finding.bankPaymentId ? voucherHref(finding.bankPaymentId) : null} />
              ),
            },
          ]
        : []),
      {
        header: 'Party',
        cell: (finding) =>
          finding.partyName ? (
            <span className="block max-w-[16rem] truncate" title={finding.partyName}>
              {finding.partyName}
            </span>
          ) : (
            <Dash />
          ),
      },
      {
        header: 'Department',
        cell: (finding) => (finding.departmentId ? <span className="whitespace-nowrap">{departmentName(finding.departmentId)}</span> : <Dash />),
      },
      { header: check.key === 'differs' ? 'What differs' : 'Problem', mobile: 'title', cell: (finding) => <span className="block sm:min-w-[220px]">{finding.problem}</span> },
      { header: check.left, align, cell: (finding) => <Side value={finding.left} /> },
      ...(check.right ? [{ header: check.right, align, cell: (finding: Finding) => <Side value={finding.right} /> }] : []),
    ];
  };

  const exportExcel = async () => {
    try {
      await exportWorkbook(`${TITLE} ${from || 'start'} to ${to || 'today'}.xlsx`, checkSheets(findings, departmentName));
    } catch (error) {
      console.error('Error exporting the requisition check:', error);
      toast({ title: 'Export failed', description: 'The workbook could not be built.', variant: 'destructive' });
    }
  };

  const refresh = () => setRefreshCount((count) => count + 1);

  return (
    <>
      <BankBalanceBackground tone="amber" />
      <div className={BANK_PAGE}>
        <PageHeader
          title={TITLE}
          icon={ListChecks}
          backHref="/bank-balance"
          backLabel="Back to dashboard"
          actions={
            <Button variant="outline" size="sm" onClick={refresh} disabled={isBusy}>
              <RefreshCw className={cn('mr-2 h-4 w-4', isBusy && 'animate-spin')} />
              Refresh
            </Button>
          }
        />

        {failed && (
          <Notice
            action={
              <Button variant="outline" size="sm" onClick={refresh} disabled={isBusy}>
                Try again
              </Button>
            }
          >
            <AlertTriangle className="h-8 w-8 text-amber-500" aria-hidden="true" />
            <p>
              {registers
                ? 'The registers could not be read again. What is shown below is from the last time they were.'
                : 'The registers could not be read, so nothing was checked.'}
            </p>
          </Notice>
        )}

        {registers && result && (
          <>
            <DprStatStrip label="What was checked in this period" columns={4}>
              <DprStat
                label="To look at"
                value={all.length.toLocaleString('en-IN')}
                detail={all.length ? `${serious.toLocaleString('en-IN')} could affect a payment` : 'Everything agrees'}
                accent={serious ? '#e11d48' : all.length ? '#d97706' : '#059669'}
                valueClassName={serious ? 'text-rose-700' : all.length ? 'text-amber-700' : undefined}
              />
              <DprStat label="Payments" value={result.checked.payments.toLocaleString('en-IN')} detail="By payment date" accent="#dc2626" />
              <DprStat label="Requisitions" value={result.checked.requisitions.toLocaleString('en-IN')} detail="By reception date" accent="#7c3aed" />
              <DprStat label="Requests" value={result.checked.requests.toLocaleString('en-IN')} detail="By date raised" accent="#0284c7" />
            </DprStatStrip>

            <Card className="px-4 py-3 sm:px-5">
              <FilterBar
                search={{ value: search, onChange: setSearch, placeholder: 'Number or party…', label: 'Search the findings' }}
                activeCount={activeCount}
                onClear={() => {
                  setSearch('');
                  setPreset(DEFAULT_PRESET);
                  setRange(getDateRangeFromPreset(DEFAULT_PRESET as Exclude<DateRangePreset, 'custom'>));
                  setCheckFilter('all');
                  setDepartmentFilter('all');
                }}
                actions={
                  <Button size="sm" variant="outline" onClick={() => void exportExcel()} disabled={findings.length === 0}>
                    <Download className="mr-1.5 h-3.5 w-3.5" />
                    Export
                  </Button>
                }
              >
                <BankDateRangeFilter
                  range={range}
                  preset={preset}
                  onChange={(nextRange, nextPreset) => {
                    setRange(nextRange);
                    setPreset(nextPreset);
                  }}
                />
                <Select value={checkFilter} onValueChange={(value) => setCheckFilter(value as CheckKey | 'all')}>
                  <SelectTrigger className="text-left sm:w-60" aria-label="Check">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">All checks</SelectItem>
                    {PAYMENT_CHECKS.map((check) => (
                      <SelectItem key={check.key} value={check.key}>
                        {check.title}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <Select value={departmentFilter} onValueChange={setDepartmentFilter}>
                  <SelectTrigger className="text-left sm:w-48" aria-label="Department">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">All departments</SelectItem>
                    {departmentChoices.map((department) => (
                      <SelectItem key={department.id} value={department.id}>
                        {department.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </FilterBar>
            </Card>

            {registers.limitedTo !== null && (
              <p className="rounded-md bg-sky-50 px-3 py-2 text-sm text-sky-800">
                Requests were checked only for the {registers.limitedTo === 1 ? 'department' : `${registers.limitedTo} departments`} you can open in Expenses.
              </p>
            )}

            {withFindings.map((check) => {
              const own = findings.filter((finding) => finding.check === check.key);
              return <CheckCard key={check.key} check={check} findings={own} columns={columnsFor(check, own)} />;
            })}

            {all.length > 0 && findings.length === 0 && <Notice>Nothing found matches these filters.</Notice>}

            {clean.length > 0 && (
              <Card className="px-4 py-3 sm:px-5">
                <h2 className="text-[15px] font-semibold">{all.length ? 'Nothing found in this period' : 'The three modules agree for this period'}</h2>
                <ul className="mt-2 grid grid-cols-1 gap-x-6 gap-y-1.5 text-sm sm:grid-cols-2 xl:grid-cols-3">
                  {clean.map((check) => (
                    <li key={check.key} className="flex min-w-0 items-center gap-2">
                      <CircleCheck className="h-4 w-4 shrink-0 text-emerald-600" aria-hidden="true" />
                      <span className="min-w-0 truncate" title={check.title}>
                        {check.title}
                      </span>
                      <InfoTip label={`About “${check.title}”`}>{check.about}</InfoTip>
                    </li>
                  ))}
                </ul>
              </Card>
            )}
          </>
        )}
      </div>
    </>
  );
}
