'use client';

/** Labour Compliance: one card per PO for a wage month, the most urgent first. */

import Link from 'next/link';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { AlertTriangle, CalendarClock, CheckCircle2, FileStack, IndianRupee, Settings2, Users } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { addMonths, isMonth, monthLabel } from '@/lib/compliance/dates';
import { packId } from '@/lib/compliance/types';
import { HrHeroBanner } from '../hr-hero';
import { HrEmptyState, HrField, HrLoader, HrMeter, Money } from '../hr-ui';
import { useHrPermissions } from '../use-hr-config';
import { useLoad, type Dashboard, type DashboardCard } from './api';
import { COMPLIANCE_EYEBROW, count, day, BANNER_INK, DueBadge, LoadError, MonthPicker, PackStatusBadge, thisMonth } from './kit';

/** The wage month being prepared now is last month's. */
const startMonth = () => addMonths(thisMonth(), -1);
export const packHref = (orderId: string, month: string) => `/hr/compliance/${orderId}/${month}`;

export default function ComplianceDashboard() {
  const router = useRouter();
  const pathname = usePathname() ?? '/hr/compliance';
  const asked = useSearchParams()?.get('month') ?? '';
  const month = isMonth(asked) ? asked : startMonth();
  const { can } = useHrPermissions();
  const { data, error, loading, reload } = useLoad<Dashboard>(`dashboard?month=${month}`);
  const cards = data?.month === month ? data.cards : [];
  const waiting = cards.filter((card) => card.dueState !== 'done');
  const canSetUp = can('Manage Setup', 'Labour Compliance');

  return (
    <div>
      <HrHeroBanner
        eyebrow={COMPLIANCE_EYEBROW}
        title="Labour Compliance"
        subtitle="The monthly statutory registers and challans for each purchase order."
        actions={
          <>
            <MonthPicker value={month} onChange={(next) => router.replace(`${pathname}?month=${next}`)} />
            {canSetUp && <Button asChild variant="outline" className="gap-2 bg-white"><Link href="/hr/compliance/orders"><Settings2 className="h-4 w-4" /> Purchase orders</Link></Button>}
          </>
        }
        className={BANNER_INK}
        stats={!data ? undefined : [
          { label: 'Orders', value: cards.length, icon: FileStack, tone: 'purple' },
          { label: 'Still to submit', value: waiting.length, icon: CalendarClock, tone: 'amber' },
          { label: 'Overdue', value: cards.filter((card) => card.dueState === 'overdue').length, icon: AlertTriangle, tone: 'rose' },
          { label: 'Submitted', value: cards.length - waiting.length, icon: CheckCircle2, tone: 'green' },
          { label: 'Worked', value: cards.reduce((total, card) => total + card.totals.worked, 0), icon: Users, tone: 'blue' },
          { label: 'Gross wages', value: <Money value={cards.reduce((total, card) => total + card.totals.gross, 0)} exact className="text-sm sm:text-base" />, icon: IndianRupee, tone: 'teal' },
        ]}
      />
      {loading && !cards.length ? <HrLoader label={`Loading ${monthLabel(month)}…`} /> : error ? <LoadError message={error} onRetry={reload} /> : !cards.length ? (
        <HrEmptyState
          icon={FileStack}
          title={`No purchase order covers ${monthLabel(month)}`}
          description="Choose another month, or add the purchase order and the people deployed on it."
          action={canSetUp ? <Button asChild size="sm"><Link href="/hr/compliance/orders">Purchase orders</Link></Button> : undefined}
        />
      ) : (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">{cards.map((card) => <PackCard key={card.orderId} card={card} month={month} />)}</div>
      )}
    </div>
  );
}

function PackCard({ card, month }: { card: DashboardCard; month: string }) {
  return (
    <Card id={packId(card.orderId, month)} className="border-white/60 bg-white/80 shadow-sm backdrop-blur-sm transition-shadow hover:shadow-md">
      <CardContent className="p-0">
        <Link href={packHref(card.orderId, month)} className="block space-y-3 rounded-[inherit] p-4 focus-visible:outline focus-visible:outline-[3px] focus-visible:outline-[#a99af1]">
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <h2 className="truncate text-base font-semibold text-slate-800">{card.shortName}</h2>
              <p className="truncate text-xs text-muted-foreground">{card.title}</p>
            </div>
            <PackStatusBadge status={card.status} />
          </div>
          <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
            <span>{card.submittedOn ? `Submitted ${day(card.submittedOn)}` : `Due ${day(card.due)}`}</span>
            <DueBadge state={card.dueState} daysLeft={card.daysLeft} />
          </div>
          <HrMeter label="Checklist" percent={card.progress.total ? (card.progress.done / card.progress.total) * 100 : 100} hint={`${card.progress.done} of ${card.progress.total} required items ready`} />
          <div className="grid grid-cols-3 gap-3">
            <HrField label="Worked">{`${card.totals.worked} of ${card.totals.head}`}</HrField>
            <HrField label="Gross"><Money value={card.totals.gross} exact /></HrField>
            <HrField label="PO number">{card.poNumber}</HrField>
          </div>
          {card.warnings > 0 && (
            <p className={card.serious ? 'text-xs font-medium text-rose-700' : 'text-xs font-medium text-amber-700'}>{count(card.warnings, 'open warning')}</p>
          )}
        </Link>
      </CardContent>
    </Card>
  );
}
