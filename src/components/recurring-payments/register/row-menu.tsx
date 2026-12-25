'use client';

import type { ReactNode } from 'react';
import Link from 'next/link';
import { BellRing, ClipboardCheck, Eye, IndianRupee, MoreHorizontal, Pencil, Repeat2, Trash2, UserRoundCog, type LucideIcon } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { CONCLUDED_PAYMENT_STATUSES, isObligationEditable, isOpenObligation, type PaymentObligation, type PaymentStatus } from '@/lib/recurring-payments';
import { paymentHref } from './columns';
import type { RegisterRow } from './register-model';

/** What the signed-in user may do from the register. */
export interface RegisterRights {
  userId: string;
  edit: boolean;
  remove: boolean;
  record: boolean;
  reassign: boolean;
  remind: boolean;
  viewMaster: boolean;
}

/**
 * Whether a transaction may be recorded straight from the register: only on a payment that is not in
 * a workflow, judged on its stored status rather than the Overdue overlay. A Draft has not been
 * raised yet, and a concluded one has nothing left to pay — recording against a Rejected payment
 * used to flip it to Paid.
 */
export const acceptsDirectPayment = (payment: Pick<PaymentObligation, 'currentStepId'>, storedStatus: PaymentStatus) =>
  !payment.currentStepId && storedStatus !== 'Draft' && !CONCLUDED_PAYMENT_STATUSES.includes(storedStatus);

function LinkItem({ href, icon: Icon, children }: { href: string; icon: LucideIcon; children: ReactNode }) {
  return (
    <DropdownMenuItem asChild>
      <Link href={href}>
        <Icon className="mr-2 h-4 w-4" aria-hidden="true" />
        {children}
      </Link>
    </DropdownMenuItem>
  );
}

function ActionItem({ onSelect, icon: Icon, destructive, children }: { onSelect: () => void; icon: LucideIcon; destructive?: boolean; children: ReactNode }) {
  return (
    <DropdownMenuItem onSelect={onSelect} className={destructive ? 'text-destructive focus:text-destructive' : undefined}>
      <Icon className="mr-2 h-4 w-4" aria-hidden="true" />
      {children}
    </DropdownMenuItem>
  );
}

export function RowMenu({ row, rights, onRecord, onReassign, onRemind, onDelete }: {
  row: RegisterRow;
  rights: RegisterRights;
  onRecord: () => void;
  onReassign: () => void;
  onRemind: () => void;
  onDelete: () => void;
}) {
  const open = isOpenObligation(row);
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button type="button" size="icon" variant="ghost" className="h-8 w-8 shrink-0" aria-label={`Actions for ${row.title}`}>
          <MoreHorizontal className="h-4 w-4" aria-hidden="true" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-56">
        <LinkItem href={paymentHref(row.id)} icon={Eye}>Open</LinkItem>
        {/* Only for whoever holds the step: its page shows a person nothing but their own tasks. */}
        {row.currentStepId && (row.assignees || []).includes(rights.userId) && (
          <LinkItem href={`/recurring-payments/stage/${row.currentStepId}`} icon={ClipboardCheck}>Open workflow step</LinkItem>
        )}
        {/* The stored status: "Overdue" is laid over it, and a late bill can still be corrected. */}
        {rights.edit && isObligationEditable({ status: row.rawStatus, deleted: row.deleted }) && (
          <LinkItem href={`${paymentHref(row.id)}/edit`} icon={Pencil}>Edit</LinkItem>
        )}
        {rights.record && acceptsDirectPayment(row, row.rawStatus) && <ActionItem onSelect={onRecord} icon={IndianRupee}>Record payment</ActionItem>}
        {rights.reassign && open && <ActionItem onSelect={onReassign} icon={UserRoundCog}>Reassign</ActionItem>}
        {rights.remind && open && <ActionItem onSelect={onRemind} icon={BellRing}>Send reminder</ActionItem>}
        {rights.viewMaster && row.masterId && <LinkItem href={`/recurring-payments/masters/${row.masterId}`} icon={Repeat2}>Open its master</LinkItem>}
        {rights.remove && (
          <>
            <DropdownMenuSeparator />
            <ActionItem onSelect={onDelete} icon={Trash2} destructive>Delete</ActionItem>
          </>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
