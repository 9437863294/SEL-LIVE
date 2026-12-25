'use client';

import Link from 'next/link';
import { Archive, Copy, Eye, MoreHorizontal, Pencil, Power, UserRound } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import type { RecurringPaymentMaster } from '@/lib/recurring-payments';

export type MasterRowAction = 'status' | 'owner' | 'duplicate' | 'archive';

/** What can be done to one master from its row. */
export function MasterRowMenu({
  master,
  canEdit,
  canDelete,
  onAction,
}: {
  master: RecurringPaymentMaster;
  canEdit: boolean;
  canDelete: boolean;
  onAction: (action: MasterRowAction, master: RecurringPaymentMaster) => void;
}) {
  const href = `/recurring-payments/masters/${master.id}`;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        {/* The default icon button is 2.5rem tall and would set the row height on its own. */}
        <Button size="icon" variant="ghost" className="h-7 w-7" aria-label={`Actions for ${master.title}`}>
          <MoreHorizontal className="h-4 w-4" aria-hidden="true" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuItem asChild>
          <Link href={href}><Eye className="mr-2 h-4 w-4" aria-hidden="true" />View and generate</Link>
        </DropdownMenuItem>
        {canEdit && (
          <>
            <DropdownMenuItem asChild>
              <Link href={`${href}/edit`}><Pencil className="mr-2 h-4 w-4" aria-hidden="true" />Edit</Link>
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={() => onAction('status', master)}>
              <Power className="mr-2 h-4 w-4" aria-hidden="true" />
              {master.status === 'Active' ? 'Pause' : 'Activate'}
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={() => onAction('owner', master)}>
              <UserRound className="mr-2 h-4 w-4" aria-hidden="true" />Change owner
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={() => onAction('duplicate', master)}>
              <Copy className="mr-2 h-4 w-4" aria-hidden="true" />Duplicate as draft
            </DropdownMenuItem>
          </>
        )}
        {canDelete && (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuItem className="text-destructive" onSelect={() => onAction('archive', master)}>
              <Archive className="mr-2 h-4 w-4" aria-hidden="true" />Archive
            </DropdownMenuItem>
          </>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
