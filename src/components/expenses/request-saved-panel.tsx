'use client';

/**
 * What New Request shows once a request is saved: its number, what was asked for, and what can be
 * done next. The form is cleared underneath, so nothing on this panel can be saved a second time.
 */

import { useState } from 'react';
import Link from 'next/link';
import { CheckCircle2, Eye, Plus, Printer, UserRound } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { ExpenseDetailsDialog, printExpenseRequest } from '@/components/expenses/expense-details-dialog';
import { useToast } from '@/hooks/use-toast';
import { formatInr } from '@/lib/bank-balance-ledger';
import { MY_REQUESTS_PATH, copyRequestHref } from '@/lib/expenses-my-requests';
import type { ExpenseRequest } from '@/lib/types';

function Fact({ label, value }: { label: string; value: string }) {
  return (
    <div className="min-w-0">
      <dt className="text-[10.5px] font-bold uppercase tracking-wide text-muted-foreground">{label}</dt>
      <dd className="break-words text-sm font-semibold">{value || '—'}</dd>
    </div>
  );
}

export function RequestSavedPanel({
  request,
  projectName,
  onRaiseAnother,
}: {
  request: ExpenseRequest;
  projectName: string;
  onRaiseAnother: () => void;
}) {
  const { toast } = useToast();
  const [detailsOpen, setDetailsOpen] = useState(false);

  const print = () => {
    const opened = printExpenseRequest({
      expense: request,
      projectName,
      requisition: undefined,
      unavailable: false,
      raisedBy: `Raised by ${request.generatedByDepartment} · ${request.generatedByUser}`,
    });
    if (!opened) {
      toast({
        title: 'Could not open the print window',
        description: 'Allow pop-ups for this site, then try again.',
        variant: 'destructive',
      });
    }
  };

  return (
    <Card className="border-emerald-500/40" role="status">
      <CardContent className="space-y-5 px-4 py-6 sm:px-6">
        <div className="flex items-start gap-3">
          <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-emerald-500/10">
            <CheckCircle2 className="h-5 w-5 text-emerald-600 dark:text-emerald-400" aria-hidden="true" />
          </span>
          <div className="min-w-0">
            <p className="text-sm text-muted-foreground">Request saved</p>
            <h2 className="break-words text-xl font-extrabold leading-tight">{request.requestNo}</h2>
          </div>
        </div>

        <dl className="grid grid-cols-2 gap-x-5 gap-y-3 lg:grid-cols-4">
          <Fact label="Party" value={request.partyName} />
          <Fact label="Project" value={projectName} />
          <Fact label="Amount" value={formatInr(request.amount)} />
          <Fact label="Net payable" value={formatInr(request.statutory?.netPayable ?? request.amount)} />
        </dl>

        <div className="flex flex-wrap gap-2 border-t pt-4">
          <Button type="button" size="sm" className="gap-1.5" onClick={onRaiseAnother}>
            <Plus className="h-3.5 w-3.5" aria-hidden="true" /> Raise another
          </Button>
          <Button type="button" variant="outline" size="sm" className="gap-1.5" onClick={() => setDetailsOpen(true)}>
            <Eye className="h-3.5 w-3.5" aria-hidden="true" /> Open
          </Button>
          <Button type="button" variant="outline" size="sm" className="gap-1.5" onClick={print}>
            <Printer className="h-3.5 w-3.5" aria-hidden="true" /> Print
          </Button>
          <Button asChild variant="outline" size="sm" className="gap-1.5">
            <Link href={MY_REQUESTS_PATH}>
              <UserRound className="h-3.5 w-3.5" aria-hidden="true" /> My requests
            </Link>
          </Button>
        </div>
      </CardContent>

      <ExpenseDetailsDialog
        expense={request}
        projectName={projectName}
        open={detailsOpen}
        onOpenChange={setDetailsOpen}
        copyHref={copyRequestHref(request.id)}
      />
    </Card>
  );
}
