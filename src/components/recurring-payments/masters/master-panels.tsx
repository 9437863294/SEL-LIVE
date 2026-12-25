'use client';

import Link from 'next/link';
import type { ReactNode } from 'react';
import { AlertTriangle, ArrowDownRight, ArrowUpRight, ExternalLink, FileText } from 'lucide-react';
import { ClampedText } from '@/components/shared/clamped-text';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import {
  buildRecurringCycleSchedule,
  currency,
  maskAccount,
  recurringDateOnly,
  recurringObligationId,
  type RecurrenceOptions,
  type RecurringPaymentMaster,
} from '@/lib/recurring-payments';
import { formatDay } from '@/lib/recurring-payments-analytics';
import type { User } from '@/lib/types';
import { RpEmpty, RpPanel } from '../rp-ui';
import { categoryValueText, type CategoryField } from './category-fields';
import type { ExpenseBooking } from './expense-booking';
import { amountHistory, auditDate, MASTER_FIELD_LABELS, type MasterAuditRecord } from './master-history';
import { masterScope, personLine, scheduleLines } from './master-utils';

/** The parts of a master's page. */

const localDate = (value: string) => new Date(`${value}T00:00:00`);

const stamp = (value: unknown) => auditDate(value)?.toLocaleString('en-IN', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }) ?? 'Just now';

/* ── schedule ───────────────────────────────────────────────────────────────────────────────── */

const CYCLES_SHOWN = 6;

export function SchedulePanel({
  master,
  organizationId,
  raised,
  today,
  isWorkingDay,
}: {
  master: RecurringPaymentMaster;
  organizationId: string;
  /** Every payment ever raised from the master: id → whether it was deleted since. */
  raised: ReadonlyMap<string, boolean>;
  today: string;
  isWorkingDay: RecurrenceOptions['isWorkingDay'];
}) {
  // Begins at the oldest cycle automation would still raise, then drops the ones that are over.
  const cycles = master.startDate
    ? buildRecurringCycleSchedule(master, { from: localDate(today), count: CYCLES_SHOWN + 6, isWorkingDay })
        .map((cycle) => ({ cycle, id: recurringObligationId(organizationId, master.id, cycle.key) }))
        .filter(({ cycle, id }) => cycle.dueDate >= today || !raised.has(id))
        .slice(0, CYCLES_SHOWN)
    : [];
  const running = master.status === 'Active' && !master.deleted;
  const automatic = master.autoGenerationEnabled !== false;

  function state(id: string, generationDate: string): ReactNode {
    const deleted = raised.get(id);
    if (deleted === true) return <span className="text-muted-foreground">Raised, then deleted</span>;
    if (deleted === false) return <Link className="text-primary hover:underline" href={`/recurring-payments/payments/${id}`}>Raised</Link>;
    if (!running) return <span className="text-muted-foreground">Not while {master.deleted ? 'archived' : (master.status || 'Draft').toLowerCase()}</span>;
    if (!automatic) return 'To be raised by hand';
    if (generationDate < today) return <span className="inline-flex items-center gap-1 font-medium text-rose-700"><AlertTriangle className="h-3.5 w-3.5" aria-hidden="true" />Missing</span>;
    return generationDate === today ? 'Raised today' : `From ${formatDay(generationDate)}`;
  }

  return (
    <RpPanel
      title="Schedule"
      info="The next cycles by this master’s own rules. “Missing” means the day to raise the payment has passed and there is none; the nightly run or Generate now raises it."
      className="lg:col-span-3"
      bodyClassName="space-y-4"
    >
      {master.startDate ? (
        <ul className="list-disc space-y-0.5 pl-5 text-sm marker:text-muted-foreground">
          {scheduleLines(master).map((line) => <li key={line}>{line}</li>)}
        </ul>
      ) : (
        <p className="text-sm text-amber-700">No start date is set, so nothing can be scheduled.</p>
      )}
      {cycles.length > 0 ? (
        <div className="-mx-4 border-t sm:-mx-5">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Cycle</TableHead>
                <TableHead>Bill expected</TableHead>
                <TableHead>Payment due</TableHead>
                <TableHead>Payment raised</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {cycles.map(({ cycle, id }) => (
                <TableRow key={cycle.key} className="whitespace-nowrap">
                  <TableCell className="font-medium" title={`${formatDay(cycle.billingPeriodStart)} to ${formatDay(cycle.billingPeriodEnd)}`}>{cycle.label}</TableCell>
                  <TableCell>{formatDay(cycle.expectedBillDate)}</TableCell>
                  <TableCell>{formatDay(cycle.dueDate)}</TableCell>
                  <TableCell>{state(id, cycle.generationDate)}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      ) : (
        master.startDate && <RpEmpty>{master.endDate && master.endDate < today ? `The agreement ended on ${formatDay(master.endDate)}. No cycles are left.` : 'No cycles are left between the start and end dates.'}</RpEmpty>
      )}
    </RpPanel>
  );
}

/* ── facts and people ───────────────────────────────────────────────────────────────────────── */

function Facts({ items }: { items: Array<[label: string, value: ReactNode]> }) {
  return (
    <dl className="divide-y text-sm">
      {items.map(([label, value]) => (
        <div key={label} className="flex items-baseline justify-between gap-4 py-1.5">
          <dt className="shrink-0 text-muted-foreground">{label}</dt>
          <dd className="min-w-0 break-words text-right font-medium">{value || <span className="font-normal text-muted-foreground">Not recorded</span>}</dd>
        </div>
      ))}
    </dl>
  );
}

export function DetailsPanel({ master, categoryFields, users }: { master: RecurringPaymentMaster; categoryFields: CategoryField[]; users: User[] }) {
  const yesNo = (value: boolean | undefined) => (value ? 'Yes' : 'No');
  return (
    <RpPanel title="Details" bodyClassName="space-y-3">
      {master.description && <p className="text-sm"><ClampedText text={master.description} /></p>}
      <Facts
        items={[
          ['Category', master.category],
          ['Vendor', master.vendorName],
          ['Account number', maskAccount(master.accountNumber)],
          ['Project or branch', masterScope(master)],
          ['Department', master.department],
          ['Start date', master.startDate ? formatDay(master.startDate) : ''],
          ['End date', master.endDate ? formatDay(master.endDate) : 'No end date'],
          ['Automatic generation', master.autoGenerationEnabled === false ? 'Off' : 'On'],
          ['Amount type', master.amountType || 'Fixed'],
          ['Maximum amount', Number(master.maximumAmount) > 0 ? currency(Number(master.maximumAmount)) : 'No limit'],
          ['Tax on each bill', Number(master.taxAmount) > 0 ? currency(Number(master.taxAmount)) : ''],
          ['Variance tolerance', `${master.varianceTolerancePercent ?? 20}%`],
          ['TDS applicable', yesNo(master.tdsApplicable)],
          ['GST applicable', yesNo(master.gstApplicable)],
          ['Cost centre', master.costCentre],
          ['Ledger', master.ledger],
          ['Budget head', master.budgetHead],
          ['Internal reference', master.internalReference],
          ...categoryFields.map((field): [string, ReactNode] => {
            const value = master.categoryDetails?.[field.id];
            if (field.type === 'File upload' && value)
              return [field.label, <a key={field.id} href={String(value)} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-primary hover:underline">Open file<ExternalLink className="h-3.5 w-3.5" aria-hidden="true" /></a>];
            return [field.label, categoryValueText(field, value, users)];
          }),
        ]}
      />
    </RpPanel>
  );
}

const DEPARTMENT_FROM = { expense: '', department: 'the master’s department', settings: 'the default in Settings' } as const;
const HEAD_FROM = { master: '', category: 'its category', settings: 'the default in Settings' } as const;

/** What the expense request of each bill will say, and where that comes from when it is not set on the master. */
export function BookingPanel({ master, booking, departmentName, projectName }: { master: RecurringPaymentMaster; booking: ExpenseBooking; departmentName: string; projectName: string }) {
  const known = (value: string, from: string | null | undefined): ReactNode =>
    value ? (
      <>
        {value}
        {from && <span className="block text-xs font-normal text-muted-foreground">From {from}</span>}
      </>
    ) : (
      <span className="inline-flex items-center gap-1 text-amber-700"><AlertTriangle className="h-3.5 w-3.5" aria-hidden="true" />Not known</span>
    );
  return (
    <RpPanel title="In Expenses" info="What the expense request of each bill will be booked to. Set it on this master, or leave it blank to use its category’s heads and the defaults in Settings › Payment through Expenses.">
      <Facts
        items={[
          ['Department', known(departmentName, booking.departmentFrom && DEPARTMENT_FROM[booking.departmentFrom])],
          ['Head of account', known(booking.headOfAccount, booking.headFrom && HEAD_FROM[booking.headFrom])],
          ['Sub-head of account', known(booking.subHeadOfAccount, '')],
          ['Project', known(projectName, '')],
          ['Party', master.vendorName],
        ]}
      />
    </RpPanel>
  );
}

export function PeoplePanel({ master, users }: { master: RecurringPaymentMaster; users: User[] }) {
  const person = (id: string | undefined, fallback?: string) => {
    if (!id) return '';
    const user = users.find((item) => item.id === id);
    return user ? personLine(user) : fallback || 'Unknown person';
  };
  return (
    <RpPanel title="People">
      <Facts
        items={[
          ['Payment owner', person(master.assignedTo, master.assignedToName)],
          ['Backup owner', person(master.backupAssignedTo)],
          ['Verifier', person(master.verifierId)],
          ['Approver', person(master.approverId)],
          ['Accounts processor', person(master.accountsProcessorId)],
          ['Escalation authority', person(master.escalationAuthorityId)],
        ]}
      />
    </RpPanel>
  );
}

/* ── amount over time ───────────────────────────────────────────────────────────────────────── */

export function AmountHistoryPanel({ records }: { records: MasterAuditRecord[] }) {
  const steps = amountHistory(records);
  return (
    <RpPanel
      title="Amount changes"
      info="Each time the expected amount of this master was changed. Entries made before 25 Dec 2026 recorded the amount with tax added."
    >
      {steps.length ? (
        <ol className="space-y-2.5 text-sm">
          {steps.map((step) => {
            const up = step.from !== null && step.to > step.from;
            const Arrow = up ? ArrowUpRight : ArrowDownRight;
            const percent = step.from ? ((step.to - step.from) / step.from) * 100 : null;
            return (
              <li key={step.id} className="flex items-start justify-between gap-3">
                <span className="min-w-0">
                  <span className="block font-medium tabular-nums">{step.from === null ? currency(step.to) : `${currency(step.from)} to ${currency(step.to)}`}</span>
                  <span className="block text-xs text-muted-foreground">{step.date ? formatDay(recurringDateOnly(step.date)) : 'Just now'}{step.by ? `, ${step.by}` : ''}</span>
                </span>
                {step.from === null ? (
                  <span className="shrink-0 text-xs text-muted-foreground">First recorded</span>
                ) : (
                  <span className="inline-flex shrink-0 items-center gap-0.5 text-xs font-medium tabular-nums">
                    <Arrow className="h-3.5 w-3.5" aria-label={up ? 'Up' : 'Down'} />
                    {percent === null ? 'New' : `${Math.abs(percent).toFixed(1)}%`}
                  </span>
                )}
              </li>
            );
          })}
        </ol>
      ) : (
        <RpEmpty>No amount change is recorded.</RpEmpty>
      )}
    </RpPanel>
  );
}

/* ── documents and history ──────────────────────────────────────────────────────────────────── */

export function DocumentsPanel({ master, users }: { master: RecurringPaymentMaster; users: User[] }) {
  const documents = master.masterDocuments || [];
  return (
    <RpPanel title="Documents" info="Agreements and other standing papers kept with the master. Bills and receipts are on each payment.">
      {documents.length ? (
        <ul className="divide-y text-sm">
          {[...documents].reverse().map((document, index) => (
            <li key={`${document.reference}-${index}`} className="flex flex-wrap items-center gap-x-4 gap-y-1 py-2.5">
              <a className="flex min-w-0 flex-1 basis-56 items-center gap-2 font-medium text-primary hover:underline" href={document.reference} target="_blank" rel="noreferrer">
                <FileText className="h-4 w-4 shrink-0" aria-hidden="true" />
                <span className="truncate" title={document.fileName}>{document.fileName || document.documentType}</span>
              </a>
              <span className="text-muted-foreground">Version {document.version}</span>
              <span className="text-muted-foreground">{users.find((user) => user.id === document.uploadedBy)?.name || 'Unknown person'}</span>
              <span className="text-muted-foreground">{stamp(document.uploadedAt)}</span>
            </li>
          ))}
        </ul>
      ) : (
        <RpEmpty>No documents are kept with this master.</RpEmpty>
      )}
    </RpPanel>
  );
}

function changeText(value: unknown): string {
  if (value === null || value === undefined || value === '') return 'blank';
  if (typeof value === 'boolean') return value ? 'Yes' : 'No';
  if (Array.isArray(value)) return value.length ? value.join(', ') : 'blank';
  if (typeof value === 'object') return Object.values(value).map(changeText).join(', ') || 'blank';
  return String(value);
}

export function HistoryPanel({ records }: { records: MasterAuditRecord[] }) {
  return (
    <RpPanel title="History" info="What was done to this master, newest first. From 25 Dec 2026 an edit also lists what it changed.">
      {records.length ? (
        <ol className="divide-y text-sm">
          {records.map((record) => (
            <li key={record.id} className="space-y-1 py-2.5">
              <div className="flex flex-wrap items-baseline justify-between gap-x-4">
                <span className="font-medium">{record.action}</span>
                <span className="text-xs text-muted-foreground">{record.userName || 'Unknown person'}, {stamp(record.createdAt)}</span>
              </div>
              {record.summary && <p className="text-muted-foreground">{record.summary}</p>}
              {record.changes && Object.keys(record.changes).some((key) => key !== 'status') && (
                <ul className="space-y-0.5 text-xs">
                  {Object.entries(record.changes).map(([key, change]) => (
                    <li key={key} className="break-words">
                      <span className="text-muted-foreground">{MASTER_FIELD_LABELS[key] ?? key}: </span>
                      {changeText(change.from)} → {changeText(change.to)}
                    </li>
                  ))}
                </ul>
              )}
            </li>
          ))}
        </ol>
      ) : (
        <RpEmpty>No history is recorded for this master.</RpEmpty>
      )}
    </RpPanel>
  );
}
