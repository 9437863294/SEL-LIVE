'use client';

/** What opens from the calendar: one payment with its actions, one planned cycle, or a whole day. */

import type { ReactNode } from 'react';
import Link from 'next/link';
import { ExternalLink, Repeat2, Upload, WalletCards } from 'lucide-react';
import { StatusBadge } from '@/components/shared/status-badge';
import { Button } from '@/components/ui/button';
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { currency } from '@/lib/recurring-payments';
import { formatDay } from '@/lib/recurring-payments-analytics';
import { masterHref, paymentHref, type DueItem } from '../route-reports/due-items';
import type { WhoHolds, WorkingDays } from '../route-reports/use-due-data';
import { DayList } from './calendar-parts';
import { dayTitle, type CalendarDay } from './calendar-model';

function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="min-w-0">
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="mt-0.5 min-w-0 break-words text-sm font-medium">{children}</dd>
    </div>
  );
}

export function EventDialog({ item, who, userId, onClose, canRecord, canOpenMasters }: { item: DueItem | null; who: WhoHolds; userId?: string; onClose: () => void; canRecord: boolean; canOpenMasters: boolean }) {
  const payment = item?.payment;
  const cycle = item?.cycle;
  // "Overdue" is laid over the stored status, and it is the stored one that says what may be done:
  // an overdue bill still needs uploading and paying.
  const stored = payment?.rawStatus ?? payment?.status ?? '';
  // A step's queue opens only for the people assigned at it, whatever their role allows, so the
  // button is theirs: for anyone else it led to a page saying they have no task there.
  const isMine = Boolean(userId && payment?.assignees?.includes(userId));
  return (
    <Dialog open={Boolean(item)} onOpenChange={(open) => !open && onClose()}>
      <DialogContent size="md" className="gap-4">
        <DialogHeader>
          <DialogTitle>{item?.title}</DialogTitle>
          <DialogDescription>{item ? `${item.vendorName || 'Vendor not recorded'}, due ${formatDay(item.dueDate)}` : ''}</DialogDescription>
        </DialogHeader>
        {item && (
          <DialogBody>
            <dl className="grid grid-cols-2 gap-x-4 gap-y-3">
              <Fact label={payment?.billAmount ? 'Bill amount' : 'Expected amount'}>{currency(item.amount)}</Fact>
              <Fact label="Status"><StatusBadge status={item.status} className={item.planned ? 'border-dashed' : undefined} /></Fact>
              {payment && <Fact label="Still owed">{currency(item.owed)}</Fact>}
              {payment && <Fact label="With">{who.holderText(payment)}</Fact>}
              {cycle && <Fact label="Will be raised on">{formatDay(cycle.generationDate)}</Fact>}
              {cycle && <Fact label="Billing period">{formatDay(cycle.billingPeriodStart)} to {formatDay(cycle.billingPeriodEnd)}</Fact>}
              <Fact label="Owner">{who.personName(item.assignedTo) || 'No owner'}</Fact>
              <Fact label="Category">{item.category || 'Not recorded'}</Fact>
              <Fact label="Project">{item.projectName || item.branchName || 'Whole organization'}</Fact>
              <Fact label="Department">{item.department || 'Not recorded'}</Fact>
            </dl>
          </DialogBody>
        )}
        <DialogFooter className="flex-wrap gap-2 sm:space-x-0">
          {payment && isMine && ['Awaiting Bill', 'Generated'].includes(stored) && payment.currentStepId && (
            <Button asChild variant="outline">
              <Link href={`/recurring-payments/stage/${payment.currentStepId}`}><Upload className="mr-2 h-4 w-4" aria-hidden="true" />Upload bill</Link>
            </Button>
          )}
          {payment && (canRecord || isMine) && ['Approved', 'Payment Processing', 'Partially Paid'].includes(stored) && (
            <Button asChild variant="outline">
              <Link href={`${paymentHref(payment.id)}/record-payment`}><WalletCards className="mr-2 h-4 w-4" aria-hidden="true" />Record payment</Link>
            </Button>
          )}
          {payment && (
            <Button asChild>
              <Link href={paymentHref(payment.id)}><ExternalLink className="mr-2 h-4 w-4" aria-hidden="true" />View payment</Link>
            </Button>
          )}
          {cycle && canOpenMasters && (
            <Button asChild>
              <Link href={masterHref(cycle.masterId)}><Repeat2 className="mr-2 h-4 w-4" aria-hidden="true" />View master</Link>
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function DayDialog({ day, today, calendar, ownerOf, onOpen, onClose }: { day: CalendarDay | null; today: string; calendar: WorkingDays; ownerOf: (id?: string) => string; onOpen: (item: DueItem) => void; onClose: () => void }) {
  const holiday = day && calendar.holidayOn(day.date);
  return (
    <Dialog open={Boolean(day)} onOpenChange={(open) => !open && onClose()}>
      <DialogContent size="xl" className="gap-4">
        <DialogHeader>
          <DialogTitle>{day ? dayTitle(day.date) : ''}</DialogTitle>
          <DialogDescription>
            {day ? `${day.items.length} payment${day.items.length === 1 ? '' : 's'}, ${currency(day.total)}${holiday ? `. Holiday: ${holiday}` : ''}` : ''}
          </DialogDescription>
        </DialogHeader>
        {day && (
          <DialogBody>
            <DayList days={[day]} today={today} calendar={calendar} ownerOf={ownerOf} onOpen={onOpen} headings={false} />
          </DialogBody>
        )}
      </DialogContent>
    </Dialog>
  );
}
