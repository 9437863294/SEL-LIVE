'use client';

/** One workflow step: what it does on one line, and its settings when opened. */

import { useId, useState, type ReactNode } from 'react';
import { AlertTriangle, ArrowDown, ArrowUp, ChevronDown, Clock, Paperclip, Plus, Trash2, UserRound, XCircle } from 'lucide-react';
import { StatusBadge } from '@/components/shared/status-badge';
import { SwitchRow } from '@/components/settings/settings-ui';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Textarea } from '@/components/ui/textarea';
import { currency, stepStatus, type RecurringAmountAssignee, type RecurringWorkflowStep } from '@/lib/recurring-payments';
import { cn } from '@/lib/utils';
import { PeopleList, PersonSelect, useStaff } from './people';
import { RpField } from './settings-frame';
import { plural } from './settings-summary';
import { masterPersonFor, stepProblem, stepWarnings } from './workflow-checks';

const ACTIONS: Array<{ name: string; does: string }> = [
  { name: 'Submit Bill', does: 'Enters the bill and sends the payment on' },
  { name: 'Verify', does: 'Confirms the bill and sends the payment on' },
  { name: 'Approve', does: 'Approves and sends the payment on' },
  { name: 'Record Payment', does: 'Enters the payment; goes on once paid in full' },
  { name: 'Close', does: 'Finishes the payment' },
  { name: 'Create Expense Request', does: 'Raises a request in Expenses and sends the payment on' },
  { name: 'Return for Correction', does: 'Sends it back one step' },
  { name: 'Reject', does: 'Ends the payment, unpaid' },
  { name: 'Dispute', does: 'Marks it disputed; it stays here' },
  { name: 'On Hold', does: 'Pauses it; it stays here' },
  { name: 'Payment Failed', does: 'Marks the failure; it stays here' },
];

/** The words a step's name is read for (`stepStatus`, `resolveAssignees`, the router). */
const NAME_WORDS: Array<[string, string]> = [
  ['bill collection', 'payments here read “Awaiting Bill”'],
  ['verification', '“Under Verification”'],
  ['approval', '“Pending Approval”; the approval rules decide who holds it'],
  ['processing', '“Payment Processing”'],
  ['receipt or closure', '“Paid”; skipped when the approval rule needs no accounts check'],
];

export interface StepCardProps {
  step: RecurringWorkflowStep;
  index: number;
  steps: RecurringWorkflowStep[];
  /** Open payments at the step now; undefined until they load. */
  waiting?: number;
  canEdit: boolean;
  open: boolean;
  onToggle: () => void;
  onChange: (patch: Partial<RecurringWorkflowStep>) => void;
  onMove: (by: number) => void;
  onRemove: () => void;
}

export function WorkflowStepCard({ step, index, steps, waiting, canEdit, open, onToggle, onChange, onMove, onRemove }: StepCardProps) {
  const id = useId();
  const staff = useStaff();
  const problem = stepProblem(step);
  const warnings = stepWarnings(step, steps);
  const people = peopleOf(step);
  const gone = people.filter(staff.isGone);
  if (gone.length) warnings.push(`${gone.map(staff.nameOf).join(', ')} cannot sign in. Give the step to somebody else.`);

  const named = step.assignmentType === 'Payment-owner' ? 'The payment’s owner' : people.length ? people.map(staff.nameOf).join(', ') : masterPersonFor(step) ?? 'Nobody';
  // An approval rule's own approvers come before anybody set on the step.
  const holder = step.name.toLowerCase().includes('approval') ? `Approval rules, else ${named.startsWith('The ') ? `t${named.slice(1)}` : named}` : named;
  const title = step.name.trim() || 'Unnamed step';

  return (
    <Card className="min-w-0">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2 px-3 py-2.5 sm:px-4">
        <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-muted text-sm font-semibold tabular-nums" aria-hidden="true">{index + 1}</span>
        <h2 className="min-w-0 flex-1 basis-40 text-sm font-semibold">
          <button
            type="button"
            className="flex w-full min-w-0 items-center gap-2 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            aria-expanded={open}
            aria-controls={`${id}-body`}
            onClick={onToggle}
          >
            <span className="min-w-0 truncate" title={title}><span className="sr-only">Step {index + 1}: </span>{title}</span>
            {problem ? <XCircle className="h-4 w-4 shrink-0 text-rose-600" aria-label="Needs correcting" /> : warnings.length ? <AlertTriangle className="h-4 w-4 shrink-0 text-amber-600" aria-label="Worth checking" /> : null}
            <ChevronDown className={cn('ml-auto h-4 w-4 shrink-0 text-muted-foreground transition-transform', open && 'rotate-180')} aria-hidden="true" />
          </button>
        </h2>
        <div className="flex w-full min-w-0 flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground lg:w-auto lg:max-w-[60%]">
          <Fact icon={<UserRound className="h-3.5 w-3.5" aria-hidden="true" />} label="Held by" title={holder}>{holder}</Fact>
          <Fact icon={<Clock className="h-3.5 w-3.5" aria-hidden="true" />} label="Time allowed">{plural(step.tat, 'hour')}</Fact>
          <Fact icon={<Paperclip className="h-3.5 w-3.5" aria-hidden="true" />} label="Document">{step.uploadRequired ? 'Document needed' : 'No document'}</Fact>
          {waiting !== undefined && <StatusBadge tone={waiting ? 'info' : 'neutral'}>{waiting ? `${plural(waiting, 'payment')} here` : 'Empty'}</StatusBadge>}
        </div>
      </div>

      {open && (
        <div id={`${id}-body`} className="space-y-4 border-t px-3 py-4 sm:px-4">
          {(problem || warnings.length > 0) && (
            <ul className="space-y-1 text-sm">
              {problem && <li className="text-rose-700">{problem}</li>}
              {warnings.map((warning) => <li key={warning} className="text-amber-800">{warning}</li>)}
            </ul>
          )}
          <div className="grid grid-cols-1 gap-x-6 gap-y-4 lg:grid-cols-2">
            <div className="min-w-0 space-y-4">
              <RpField
                label="Step name"
                htmlFor={`${id}-name`}
                required
                info={
                  <>
                    <p className="mb-1.5">The name does more than label the step. The app looks for these words in it, in this order:</p>
                    <ul className="list-disc space-y-1 pl-4">
                      {NAME_WORDS.map(([word, effect]) => <li key={word}><span className="font-semibold">{word}</span>: {effect}</li>)}
                    </ul>
                    <p className="mt-1.5">With none of them, payments here read “Generated”.</p>
                  </>
                }
              >
                <Input id={`${id}-name`} value={step.name} onChange={(event) => onChange({ name: event.target.value })} disabled={!canEdit} aria-describedby={`${id}-status`} />
                <p id={`${id}-status`} className="mt-1 flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground" aria-live="polite">
                  Payments at this step read “{stepStatus(step)}”
                  {stepStatus(step) === 'Generated' ? ', because the name has none of the words the app looks for.' : '.'}
                </p>
              </RpField>
              <RpField label="Instructions" htmlFor={`${id}-description`} info="Shown to the people working the step.">
                <Textarea id={`${id}-description`} rows={3} value={step.description} onChange={(event) => onChange({ description: event.target.value })} disabled={!canEdit} />
              </RpField>
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <RpField label="Time allowed (hours)" htmlFor={`${id}-tat`} info="Working hours, from the moment the payment reaches the step. After that it reads as late in the queue and the reports.">
                  <Input id={`${id}-tat`} type="number" min="1" value={step.tat} onChange={(event) => onChange({ tat: Math.max(1, Math.round(Number(event.target.value)) || 1) })} disabled={!canEdit} />
                </RpField>
                <RpField label="Held by" htmlFor={`${id}-assignment`}>
                  <Select
                    value={step.assignmentType}
                    disabled={!canEdit}
                    onValueChange={(assignmentType) => onChange({ assignmentType: assignmentType as RecurringWorkflowStep['assignmentType'], assignedTo: [] })}
                  >
                    <SelectTrigger id={`${id}-assignment`}><SelectValue /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value="Payment-owner">The payment’s owner</SelectItem>
                      <SelectItem value="User-based">Chosen people</SelectItem>
                      <SelectItem value="Amount-based">Depends on the amount</SelectItem>
                    </SelectContent>
                  </Select>
                </RpField>
              </div>
              <SwitchRow
                label="A document is needed"
                description="A file or its reference must be given before the payment can go on."
                checked={step.uploadRequired}
                disabled={!canEdit}
                onCheckedChange={(uploadRequired) => onChange({ uploadRequired })}
              />
            </div>
            <div className="min-w-0 space-y-4">
              <Holders id={id} step={step} disabled={!canEdit} onChange={(assignedTo) => onChange({ assignedTo })} />
              <fieldset>
                <legend className="mb-1.5 text-sm font-medium">What they may do</legend>
                <div className="grid grid-cols-1 gap-x-4 sm:grid-cols-2">
                  {ACTIONS.map((action) => (
                    <label key={action.name} className="flex cursor-pointer items-start gap-2 py-1.5 text-sm" title={action.does}>
                      <Checkbox
                        className="mt-0.5"
                        checked={step.actions.includes(action.name)}
                        disabled={!canEdit}
                        onCheckedChange={(checked) =>
                          onChange({ actions: checked === true ? [...new Set([...step.actions, action.name])] : step.actions.filter((item) => item !== action.name) })
                        }
                      />
                      <span className="min-w-0">
                        {action.name}
                        <span className="block text-xs text-muted-foreground">{action.does}</span>
                      </span>
                    </label>
                  ))}
                </div>
              </fieldset>
            </div>
          </div>
          {canEdit && (
            <div className="flex flex-wrap items-center gap-2 border-t pt-3">
              <Button type="button" variant="outline" size="sm" disabled={index === 0} onClick={() => onMove(-1)}><ArrowUp className="mr-1.5 h-4 w-4" aria-hidden="true" /> Move up</Button>
              <Button type="button" variant="outline" size="sm" disabled={index === steps.length - 1} onClick={() => onMove(1)}><ArrowDown className="mr-1.5 h-4 w-4" aria-hidden="true" /> Move down</Button>
              {steps.length > 1 && (
                <Button type="button" variant="outline" size="sm" className="ml-auto text-destructive" onClick={onRemove}><Trash2 className="mr-1.5 h-4 w-4" aria-hidden="true" /> Remove step</Button>
              )}
            </div>
          )}
        </div>
      )}
    </Card>
  );
}

function Fact({ icon, label, title, children }: { icon: ReactNode; label: string; title?: string; children: ReactNode }) {
  return (
    <span className="inline-flex min-w-0 max-w-full items-center gap-1.5">
      {icon}
      <span className="sr-only">{label}: </span>
      <span className="min-w-0 truncate sm:max-w-[18rem]" title={title}>{children}</span>
    </span>
  );
}

/** Everyone a step's own setting names. */
export function peopleOf(step: RecurringWorkflowStep): string[] {
  if (step.assignmentType === 'User-based') return (step.assignedTo as string[]).filter(Boolean);
  if (step.assignmentType === 'Amount-based')
    return [...new Set((step.assignedTo as RecurringAmountAssignee[]).flatMap((range) => [range.userId, range.alternativeUserId || '']).filter(Boolean))];
  return [];
}

function Holders({ id, step, disabled, onChange }: { id: string; step: RecurringWorkflowStep; disabled: boolean; onChange: (value: string[] | RecurringAmountAssignee[]) => void }) {
  const [draftFor, setDraftFor] = useState<string | null>(null);
  if (step.assignmentType === 'Payment-owner')
    return (
      <p className="rounded-lg border bg-muted/40 px-3 py-2.5 text-sm">
        The owner chosen on the recurring master holds this step, or the backup owner when there is none.
      </p>
    );
  if (step.assignmentType === 'User-based')
    return (
      <RpField label="People" htmlFor={`${id}-people`} required info="Everyone listed gets the task. The first to act completes it.">
        <PeopleList id={`${id}-people`} label="People" value={(step.assignedTo as string[]).filter(Boolean)} onChange={onChange} disabled={disabled} empty="Nobody chosen yet." />
      </RpField>
    );
  const ranges = step.assignedTo as RecurringAmountAssignee[];
  const change = (rangeId: string, patch: Partial<RecurringAmountAssignee>) => onChange(ranges.map((range) => (range.id === rangeId ? { ...range, ...patch } : range)));
  return (
    <div>
      <div className="mb-1.5 flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm font-medium">People by amount</p>
        {!disabled && (
          <Button type="button" size="sm" variant="outline" onClick={() => {
            const range = { id: crypto.randomUUID(), minAmount: nextMinimum(ranges), maxAmount: null, userId: '' };
            onChange([...ranges, range]);
            setDraftFor(range.id);
          }}>
            <Plus className="mr-1.5 h-4 w-4" aria-hidden="true" /> Add range
          </Button>
        )}
      </div>
      {!ranges.length && <p className="rounded-lg border border-dashed px-3 py-2.5 text-sm text-muted-foreground">No range yet.</p>}
      <ul className="space-y-2">
        {ranges.map((range, index) => (
          <li key={range.id} className="space-y-2 rounded-lg border p-3">
            <div className="flex items-end gap-2">
              <RpField label="From" htmlFor={`${range.id}-min`} className="min-w-0 flex-1">
                <Input id={`${range.id}-min`} type="number" min="0" autoFocus={draftFor === range.id} value={range.minAmount} disabled={disabled} onChange={(event) => change(range.id, { minAmount: Number(event.target.value) })} />
              </RpField>
              <RpField label="To" htmlFor={`${range.id}-max`} className="min-w-0 flex-1">
                {/* 0 is stored as "no limit": read as a limit of nothing, the range matched no payment. */}
                <Input id={`${range.id}-max`} type="number" min="0" placeholder="No limit" value={range.maxAmount ?? ''} disabled={disabled} onChange={(event) => change(range.id, { maxAmount: Number(event.target.value) > 0 ? Number(event.target.value) : null })} />
              </RpField>
              {!disabled && (
                <Button type="button" variant="ghost" size="icon" onClick={() => onChange(ranges.filter((item) => item.id !== range.id))} aria-label={`Remove the range from ${currency(range.minAmount)}`}>
                  <Trash2 className="h-4 w-4" aria-hidden="true" />
                </Button>
              )}
            </div>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              <RpField label="Person" htmlFor={`${range.id}-user`} required>
                <PersonSelect id={`${range.id}-user`} value={range.userId} exclude={[range.alternativeUserId || '']} disabled={disabled} onChange={(userId) => change(range.id, { userId })} />
              </RpField>
              <RpField label="Second person" htmlFor={`${range.id}-second`} info={index === 0 ? 'Gets the task as well. The first to act completes it.' : undefined}>
                <PersonSelect id={`${range.id}-second`} value={range.alternativeUserId || ''} exclude={[range.userId]} clearable disabled={disabled} placeholder="Nobody" onChange={(alternativeUserId) => change(range.id, { alternativeUserId })} />
              </RpField>
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** Where the next range should start: just above the highest limit so far. */
function nextMinimum(ranges: readonly RecurringAmountAssignee[]) {
  const limits = ranges.map((range) => Number(range.maxAmount || 0));
  return limits.length && Math.max(...limits) > 0 ? Math.max(...limits) + 1 : 0;
}
