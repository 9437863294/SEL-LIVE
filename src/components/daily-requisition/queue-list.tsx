'use client';

/**
 * What every Daily Requisition queue shares — a finance stage's page, an approval step's, and what
 * was handed to one person — so a requisition reads and is worked the same way on each: its number
 * opens its details, when it is due comes from the step's own turnaround, and its actions are a
 * button or two, the rest as icons or under "More" (all of them as buttons on a phone's card).
 *
 * Its table fits a laptop: the party, department and project share the width the other columns leave,
 * and the actions are pinned to the right edge, so they are in view however far the rest scrolls.
 */

import type { LucideIcon } from 'lucide-react';
import { MoreHorizontal } from 'lucide-react';

import { Button } from '@/components/ui/button';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { TableCell } from '@/components/ui/table';
import { dueText } from '@/components/daily-requisition/step-deadline';
import { cn } from '@/lib/utils';

/** The table: tight rows, one line each, whatever the Table rows setting. */
export const QUEUE_TABLE = '[--table-cell-px:0.5rem] [--table-cell-py:0.375rem] [--table-head-h:2.25rem]';

/**
 * Its rows: striped like Bill Tracking's registers, a ticked one tinted green instead. Every fill is
 * solid, in dark mode too (where the shared greens are see-through), because the pinned cell takes
 * its colour from its row and has to cover what scrolls under it.
 */
export const QUEUE_ROW = 'border-slate-100 bg-card even:bg-slate-50 hover:bg-emerald-50 dark:hover:bg-[#1b3931]';
export const QUEUE_ROW_PICKED = 'border-slate-100 bg-emerald-50 hover:bg-emerald-50 dark:bg-[#1b302c] dark:hover:bg-[#1b302c]';

/** The pinned column's heading (a `TableCard` already pins it to the top, on a solid band) and cells. */
export const PINNED_HEAD = 'right-0 !z-20 text-right shadow-[-1px_0_0_0_hsl(var(--border))]';
export const PINNED_CELL = 'sticky right-0 z-[5] whitespace-nowrap bg-inherit text-right shadow-[-1px_0_0_0_hsl(var(--border))]';

const TEXT_COLUMNS = {
  party: 'w-[26%] min-w-[9rem] max-w-0',
  department: 'w-[16%] min-w-[6.5rem] max-w-0',
  project: 'w-[20%] min-w-[6.5rem] max-w-0',
} as const;

/** A name in one of the columns that share the spare width: one line, cut short, whole on hover. */
export function QueueTextCell({ column, text }: { column: keyof typeof TEXT_COLUMNS; text: string | undefined }) {
  return (
    <TableCell className={TEXT_COLUMNS[column]}>
      <span className="block truncate" title={text || undefined}>
        {text || '—'}
      </span>
    </TableCell>
  );
}

/** A requisition's number, as the way into its details: reachable by keyboard, on a row or a card. */
export function OpenRequisitionButton({ receptionNo, onOpen, className }: { receptionNo?: string; onOpen: () => void; className?: string }) {
  return (
    <button
      type="button"
      onClick={(event) => {
        event.stopPropagation();
        onOpen();
      }}
      className={cn(
        'rounded-sm text-left font-medium text-foreground underline-offset-4 hover:text-emerald-700 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
        className,
      )}
      title="Open its details"
    >
      {receptionNo || 'No number'}
    </button>
  );
}

/**
 * When it is due at this step, red once it is late and amber in its last hours. `short` for a column
 * headed Due, the whole of it on hover.
 */
export function DueText({ deadline, now, short = false }: { deadline: Date | null; now: Date; short?: boolean }) {
  if (!deadline) return <span className="text-muted-foreground">—</span>;
  const due = dueText(deadline, now);
  const at = deadline.toLocaleString('en-IN', { weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });
  return (
    <span
      className={cn('whitespace-nowrap tabular-nums', due.late ? 'font-medium text-red-600' : due.soon ? 'font-medium text-amber-700' : 'text-foreground')}
      title={due.late ? `${due.text} · was due ${at}` : at}
    >
      {short ? due.short : due.text}
    </span>
  );
}

/** One thing that can be done to a requisition from its row. */
export interface QueueAction {
  key: string;
  label: string;
  /** Its label on a row's button, where the whole one is too wide; the whole one shows on hover. */
  short?: string;
  icon?: LucideIcon;
  onSelect: () => void;
  tone?: 'primary' | 'plain' | 'danger';
  disabled?: boolean;
}

const variantOf = (tone: QueueAction['tone']) => (tone === 'primary' ? 'default' : 'outline');
const dangerClass = 'text-rose-700 hover:bg-rose-50 hover:text-rose-800';

function ActionButton({ action, disabled, className, short }: { action: QueueAction; disabled?: boolean; className?: string; short?: boolean }) {
  return (
    <Button
      size="sm"
      variant={variantOf(action.tone)}
      className={cn(className, action.tone === 'danger' && dangerClass)}
      disabled={disabled || action.disabled}
      title={short && action.short ? action.label : undefined}
      onClick={action.onSelect}
    >
      {action.icon ? <action.icon className="mr-1 h-3.5 w-3.5" aria-hidden="true" /> : null}
      {(short && action.short) || action.label}
    </Button>
  );
}

/** An action as its icon alone, named on hover and for a screen reader. */
function IconAction({ action, receptionNo, disabled }: { action: QueueAction & { icon: LucideIcon }; receptionNo?: string; disabled?: boolean }) {
  return (
    <Button
      variant="outline"
      size="icon"
      className={cn('h-7 w-7', action.tone === 'danger' && dangerClass)}
      disabled={disabled || action.disabled}
      title={action.label}
      aria-label={`${action.label} — ${receptionNo || 'this requisition'}`}
      onClick={action.onSelect}
    >
      <action.icon className="h-3.5 w-3.5" aria-hidden="true" />
    </Button>
  );
}

const hasIcon = (action: QueueAction): action is QueueAction & { icon: LucideIcon } => action.icon !== undefined;

/**
 * A row's actions: the first `inline` as worded buttons, then the rest as icon buttons — or all of
 * the rest under "More", when there are more than `icons` of them or one has no icon.
 */
export function RowActions({
  actions,
  receptionNo,
  inline = 1,
  icons = 3,
  disabled,
}: {
  actions: readonly QueueAction[];
  receptionNo?: string;
  inline?: number;
  icons?: number;
  disabled?: boolean;
}) {
  if (actions.length === 0) return <span className="text-xs text-muted-foreground">—</span>;
  const shown = actions.slice(0, inline);
  const rest = actions.slice(inline);
  const asIcons = rest.length <= icons ? rest.filter(hasIcon) : [];
  const more = asIcons.length === rest.length ? [] : rest;
  return (
    <div className="flex items-center justify-end gap-1">
      {shown.map((action) => (
        <ActionButton key={action.key} action={action} disabled={disabled} className="h-7 px-2.5" short />
      ))}
      {more.length === 0 && asIcons.map((action) => <IconAction key={action.key} action={action} receptionNo={receptionNo} disabled={disabled} />)}
      {more.length > 0 && (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="ghost" size="icon" className="h-7 w-7" disabled={disabled} aria-label={`More actions for ${receptionNo || 'this requisition'}`}>
              <MoreHorizontal className="h-4 w-4" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            {more.map((action) => (
              <DropdownMenuItem
                key={action.key}
                disabled={action.disabled}
                onSelect={() => action.onSelect()}
                className={action.tone === 'danger' ? 'text-destructive' : undefined}
              >
                {action.icon ? <action.icon className="mr-2 h-4 w-4" aria-hidden="true" /> : null}
                {action.label}
              </DropdownMenuItem>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>
      )}
    </div>
  );
}

/** The same actions on a phone's card, every one a button; null (no empty footer) when there is none. */
export function cardActions(actions: readonly QueueAction[], disabled?: boolean) {
  if (actions.length === 0) return null;
  return (
    <>
      {actions.map((action) => (
        <ActionButton key={action.key} action={action} disabled={disabled} />
      ))}
    </>
  );
}
