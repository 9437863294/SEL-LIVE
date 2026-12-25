'use client';

/**
 * The Expenses dashboard's charts: departments (each opens its register), month by month, where the
 * requests stand, and how long the unpaid ones have waited. Presentational; the figures come from
 * src/lib/expenses-figures.ts, as the consolidated register's do.
 */

import { useState, type CSSProperties, type ReactNode } from 'react';
import Link from 'next/link';
import { Building2, CalendarRange, ChevronRight, Hourglass, ListChecks } from 'lucide-react';
import { InsightCard, PALETTE, TONE_ACCENT, cx, type AccentPair } from '@/components/expenses/consolidated-insights';
import { InfoTip } from '@/components/shared/info-tip';

import { formatInr } from '@/lib/bank-balance-ledger';
import type { DepartmentTally, MonthFigure, RegisterFigures, StageGroup, Tally } from '@/lib/expenses-figures';
import { STAGE_FILTERS } from '@/lib/expenses-progress';
import { formatReportMonth } from '@/lib/expenses-reports';
import type { ProgressTone } from '@/lib/requisition-progress';
import { cn } from '@/lib/utils';
import styles from './expense-dashboard.module.css';

export { styles as dash };

const rupees = (value: number) => formatInr(value, 0);
const requests = (count: number) => `${count} request${count === 1 ? '' : 's'}`;

function Bar({ value, max, accent }: { value: number; max: number; accent: AccentPair }) {
  const width = max > 0 ? (Math.max(0, value) / max) * 100 : 0;
  return (
    <span className={styles.track} aria-hidden="true">
      <i className={cn(styles.fill, width <= 0 && styles.fillNone)} style={{ '--bar': accent[1], width: `${width}%` } as CSSProperties} />
    </span>
  );
}

/** Departments by what they raised. A row is the way into that department's register. */
export function DepartmentsCard({ items, dueKnown }: { items: readonly DepartmentTally[]; dueKnown: boolean }) {
  const max = Math.max(0, ...items.map(item => item.amount));
  return (
    <InsightCard icon={Building2} accent={PALETTE.violet} title="Departments" note="Open one to see its register">
      <div className={cn(styles.row, styles.rowOpen, styles.caption)} aria-hidden="true">
        <span>Department</span>
        <span className={styles.captionBar} />
        <span className={styles.number}>Nos.</span>
        <span className={styles.number}>Raised</span>
        <span className={cn(styles.number, styles.due)}>Balance</span>
        <span />
      </div>
      <div className={styles.rows}>
        {items.map(item => {
          const cells = (
            <>
              <span className={styles.name} title={item.name}>{item.name}</span>
              <Bar value={item.amount} max={max} accent={PALETTE.violet} />
              <span className={styles.number}>{item.count}</span>
              <b className={cn(styles.number, styles.amount)}>{rupees(item.amount)}</b>
              <span className={cn(styles.number, styles.due)}>{dueKnown ? rupees(item.due) : '—'}</span>
            </>
          );
          // A request whose department was deleted has no register to open.
          return item.departmentId ? (
            <Link
              key={item.name}
              href={`/expenses/${item.departmentId}`}
              className={cn(styles.row, styles.rowOpen)}
              aria-label={`Open the ${item.name} register: ${requests(item.count)}, ${rupees(item.amount)} raised`}
            >
              {cells}
              <ChevronRight className={styles.go} aria-hidden="true" />
            </Link>
          ) : (
            <div key={item.name} className={cn(styles.row, styles.rowOpen)}>
              {cells}
              <span />
            </div>
          );
        })}
      </div>
    </InsightCard>
  );
}

/**
 * What was raised each month, beside how much of it has been paid. The line above the columns gives
 * one month's figures: the one under the mouse, tapped or reached by keyboard, else this month.
 */
export function MonthsCard({ months, paidKnown }: { months: readonly MonthFigure[]; paidKnown: boolean }) {
  const [picked, setPicked] = useState<string | null>(null);
  const shown = months.find(month => month.key === picked) ?? months[months.length - 1];
  const max = Math.max(0, ...months.map(month => Math.max(month.raised.amount, paidKnown ? month.paid : 0)));
  const height = (value: number) => (max > 0 ? `${(Math.max(0, value) / max) * 100}%` : '0%');
  return (
    <InsightCard
      icon={CalendarRange}
      accent={PALETTE.blue}
      title={
        <>
          Month by month
          <InfoTip label="About month by month">
            The last 12 months by the date a request was raised. Paid is what has been paid so far on that month&apos;s requests,
            whenever the payment was made. Cancelled requests are left out.
          </InfoTip>
        </>
      }
      note="Raised, and how much of it is paid"
    >
      {shown && (
        <div className={styles.legend} aria-hidden="true">
          <b>{formatReportMonth(shown.key)}</b>
          <span><i className={styles.raised} /> Raised {rupees(shown.raised.amount)}</span>
          {paidKnown && <span><i className={styles.paid} /> Paid so far {rupees(shown.paid)}</span>}
          <span>{requests(shown.raised.count)}</span>
        </div>
      )}
      <div className={styles.months} onMouseLeave={() => setPicked(null)}>
        {months.map(month => {
          const [name, year] = month.label.split(' ');
          return (
            <button
              key={month.key}
              type="button"
              className={cn(styles.month, month.key === picked && styles.monthOn)}
              onMouseEnter={() => setPicked(month.key)}
              onFocus={() => setPicked(month.key)}
              onClick={() => setPicked(month.key)}
              aria-label={`${formatReportMonth(month.key)}: ${requests(month.raised.count)}, ${rupees(month.raised.amount)} raised${paidKnown ? `, ${rupees(month.paid)} paid so far` : ''}`}
            >
              <span className={styles.columns}>
                <span className={cn(styles.column, styles.raised)} style={{ height: height(month.raised.amount) }} />
                {paidKnown && <span className={cn(styles.column, styles.paid)} style={{ height: height(month.paid) }} />}
              </span>
              <span className={styles.monthLabel}>
                {name}
                {year && <small>20{year}</small>}
              </span>
            </button>
          );
        })}
      </div>
    </InsightCard>
  );
}

function TallyCard({
  icon,
  accent,
  title,
  note,
  rows,
  empty,
}: {
  icon: typeof Hourglass;
  accent: AccentPair;
  title: ReactNode;
  note: string;
  rows: ReadonlyArray<Tally & { key: string; label: string; accent: AccentPair }>;
  empty: string;
}) {
  const max = Math.max(0, ...rows.map(row => row.amount));
  return (
    <InsightCard icon={icon} accent={accent} title={title} note={note}>
      {rows.every(row => row.count === 0) ? (
        <p className={cx.empty}>{empty}</p>
      ) : (
        <div className={styles.rows}>
          {rows.map(row => (
            <div key={row.key} className={cn(styles.row, styles.rowUnder)}>
              <span className={styles.name} title={row.label}>{row.label}</span>
              <Bar value={row.amount} max={max} accent={row.accent} />
              <span className={styles.number} title={requests(row.count)}>{row.count}</span>
              <b className={cn(styles.number, styles.amount)}>{rupees(row.amount)}</b>
            </div>
          ))}
        </div>
      )}
    </InsightCard>
  );
}

const STAGE_TONE: Record<StageGroup, ProgressTone> = {
  'not-received': 'neutral',
  'in-workflow': 'info',
  'awaiting-payment': 'progress',
  'part-paid': 'warning',
  paid: 'success',
  cancelled: 'danger',
};

/** Requests at each stage, by the amount requested. */
export function StagesCard({ stages }: { stages: RegisterFigures['stages'] }) {
  return (
    <TallyCard
      icon={ListChecks}
      accent={PALETTE.emerald}
      title="Where they stand"
      note="By amount requested"
      empty="No requests in this period."
      rows={STAGE_FILTERS.flatMap(option =>
        option.value === 'all'
          ? []
          : [{ key: option.value, label: option.label, accent: TONE_ACCENT[STAGE_TONE[option.value]], ...stages[option.value] }],
      )}
    />
  );
}

/** Unpaid requests by the days since they were raised. */
export function AgeingCard({ bands }: { bands: ReadonlyArray<Tally & { label: string }> }) {
  return (
    <TallyCard
      icon={Hourglass}
      accent={PALETTE.amber}
      title="Waiting to be paid"
      note="Balance, by days since raised"
      empty="Nothing is waiting to be paid."
      rows={bands.map(band => ({ key: band.label, accent: PALETTE.amber, ...band }))}
    />
  );
}
