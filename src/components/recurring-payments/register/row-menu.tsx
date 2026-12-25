'use client';

import type { ReactNode } from 'react';
import Link from 'next/link';
import { BellRing, ClipboardCheck, Eye, MoreHorizontal, Pencil, Repeat2, Send, Trash2, UserRoundCog, type LucideIcon } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { isObligationEditable, isOpenObligation } from '@/lib/recurring-payments';
import { expenseLockOf } from '@/lib/recurring-payments-action-rules';
import { paymentHref } from './columns';
import { isSendablePlace } from './expense-place';
import type { RegisterRow } from './register-model';

/** What the signed-in user may do from the register. */
export interface RegisterRights {
  userId: string;
  edit: boolean;
  remove: boolean;
  /** Raise its request in Expenses. */
  send: boolean;
  reassign: boolean;
  remind: boolean;
  viewMaster: boolean;
}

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

function ActionItem({ onSelect, icon: Icon, destructive, disabled, children }: { onSelect?: () => void; icon: LucideIcon; destructive?: boolean; disabled?: boolean; children: ReactNode }) {
  return (
    <DropdownMenuItem onSelect={onSelect} disabled={disabled} className={destructive ? 'text-destructive focus:text-destructive' : undefined}>
      <Icon className="mr-2 h-4 w-4" aria-hidden="true" />
      {children}
    </DropdownMenuItem>
  );
}

export function RowMenu({ row, rights, onSend, onReassign, onRemind, onDelete }: {
  row: RegisterRow;
  rights: RegisterRights;
  onSend: () => void;
  onReassign: () => void;
  onRemind: () => void;
  onDelete: () => void;
}) {
  const open = isOpenObligation(row);
  // While Expenses has it, nothing about it changes here. The reason stands in the menu itself: a
  // disabled item can show no hint of its own.
  const locked = expenseLockOf(row);
  const holds = Boolean(row.currentStepId && row.place === 'bill' && (row.assignees || []).includes(rights.userId));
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
        {holds && (
          <LinkItem href={`/recurring-payments/stage/${row.currentStepId}`} icon={ClipboardCheck}>Open workflow step</LinkItem>
        )}
        {/* The stored status: "Overdue" is laid over it, and a late bill can still be corrected. */}
        {rights.send && isSendablePlace(row.place) && <ActionItem onSelect={onSend} icon={Send}>Send to Expenses</ActionItem>}
        {rights.edit && !locked && isObligationEditable({ status: row.rawStatus, deleted: row.deleted }) && (
          <LinkItem href={`${paymentHref(row.id)}/edit`} icon={Pencil}>Edit</LinkItem>
        )}
        {rights.edit && locked && open && <ActionItem icon={Pencil} disabled>Edit</ActionItem>}
        {rights.reassign && open && <ActionItem onSelect={onReassign} icon={UserRoundCog} disabled={Boolean(locked)}>Reassign</ActionItem>}
        {/* Reminders go to people here; Expenses and Daily Requisition send their own. */}
        {rights.remind && open && !locked && <ActionItem onSelect={onRemind} icon={BellRing}>Send reminder</ActionItem>}
        {rights.viewMaster && row.masterId && <LinkItem href={`/recurring-payments/masters/${row.masterId}`} icon={Repeat2}>Open its master</LinkItem>}
        {rights.remove && (
          <>
            <DropdownMenuSeparator />
            <ActionItem onSelect={onDelete} icon={Trash2} destructive disabled={Boolean(locked)}>Delete</ActionItem>
          </>
        )}
        {locked && (rights.remove || (open && (rights.edit || rights.reassign))) && <p className="max-w-full px-2 py-1.5 text-xs text-muted-foreground">{locked}</p>}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
