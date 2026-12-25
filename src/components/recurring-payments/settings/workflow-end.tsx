'use client';

/** What follows the workflow's last step. Shown so the steps read to their end; nothing here is edited. */

import Link from 'next/link';
import { ArrowRight, BadgeCheck, ClipboardList, Lock, Send, type LucideIcon } from 'lucide-react';
import { InfoTip } from '@/components/shared/info-tip';
import { Card } from '@/components/ui/card';
import { useRpSettings } from '../use-rp-data';
import { RP_SETTINGS_HREF } from './settings-frame';

export function WorkflowEnd() {
  const { settings, loading } = useRpSettings();
  const stops: Array<{ name: string; does: string; icon: LucideIcon }> = [
    { name: 'Expense request', does: loading ? 'Raised in Expenses' : settings.expense.autoSend ? 'Raised in Expenses by itself' : 'Sent by hand from Expense Requests', icon: Send },
    { name: 'Daily Requisition', does: 'Received, checked and sent for payment', icon: ClipboardList },
    { name: 'Paid', does: 'Comes back with the voucher and date', icon: BadgeCheck },
  ];
  return (
    <Card className="min-w-0 border-dashed bg-muted/40 px-3 py-3 shadow-none sm:px-4">
      <div className="mb-2.5 flex flex-wrap items-center gap-x-2 gap-y-1">
        <Lock className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />
        <h2 className="text-sm font-semibold">After the last step</h2>
        <InfoTip label="About what follows the last step">
          The same for every payment. The people and approvals in Daily Requisition are set in that module. Nothing is recorded here by hand: when the voucher is made, the payment turns Paid by itself.
        </InfoTip>
        <Link href={`${RP_SETTINGS_HREF}/expenses`} className="ml-auto text-sm font-medium text-primary underline-offset-2 hover:underline">Expense settings</Link>
      </div>
      <ol className="flex flex-col gap-2 md:flex-row md:items-stretch">
        {stops.map(({ name, does, icon: Icon }, index) => (
          <li key={name} className="flex min-w-0 flex-1 items-center gap-2">
            {index > 0 && <ArrowRight className="hidden h-4 w-4 shrink-0 text-muted-foreground md:block" aria-hidden="true" />}
            <span className="flex h-full min-w-0 flex-1 items-center gap-2.5 rounded-lg border bg-card px-3 py-2">
              <Icon className="h-4 w-4 shrink-0 text-primary" aria-hidden="true" />
              <span className="min-w-0">
                <span className="block text-sm font-medium">{name}</span>
                <span className="block text-xs text-muted-foreground">{does}</span>
              </span>
            </span>
          </li>
        ))}
      </ol>
    </Card>
  );
}
