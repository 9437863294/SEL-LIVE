'use client';

/**
 * Hand over, remind, approve and reopen: the dialogs over `recurring-payments-actions.ts`, shared by
 * the register, the payment page and the approval centre. Each shows what it is about to do to which
 * payments, and names the ones it could not.
 */

import { useState, type ReactNode } from 'react';
import { AlertTriangle } from 'lucide-react';
import { useAuth } from '@/components/auth/AuthProvider';
import { useAuthorization } from '@/hooks/useAuthorization';
import { useToast } from '@/hooks/use-toast';
import { FormDialog } from '@/components/shared/form-dialog';
import { Label } from '@/components/ui/label';
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Textarea } from '@/components/ui/textarea';
import { currency, obligationAmountOf, outstandingAmountOf, type PaymentObligation } from '@/lib/recurring-payments';
import {
  approvePayments,
  isAtApproval,
  reassignPayments,
  remindPayments,
  reopenPayment,
  type RpBulkResult,
  type RpReassignTarget,
} from '@/lib/recurring-payments-actions';
import {
  bulkApprovalBlock,
  dueText,
  millisOf,
  planReassignment,
  planReopen,
  reopenBlock,
  reminderBlock,
  reminderRecipients,
  type RpActionFields,
} from '@/lib/recurring-payments-action-rules';
import { PersonPicker } from './masters/person-picker';
import { useRpSettings, useToday, useWorkflowSteps } from './use-rp-data';

export interface PaymentActionDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  payments: PaymentObligation[];
  onDone?: (result: RpBulkResult) => void;
}

/* ── shared ─────────────────────────────────────────────────────────────────────────────────── */

const LISTED = 4;
const countOf = (count: number, noun = 'payment') => `${count} ${noun}${count === 1 ? '' : 's'}`;

/** The reason a pure rule gives for refusing, or `null` when it allows the change. */
function refusalOf(plan: () => unknown): string | null {
  try {
    plan();
    return null;
  } catch (error) {
    return error instanceof Error ? error.message : 'Not possible.';
  }
}

/** Names of the people holding or owning a payment, from the signed-in user's directory. */
function useNames() {
  const { users } = useAuth();
  const nameOf = (userId?: string) => (userId ? users.find((person) => person.id === userId)?.name || 'Former user' : '');
  const namesOf = (userIds: string[] = []) => userIds.map(nameOf).filter(Boolean).join(', ');
  return { users, nameOf, namesOf };
}

interface Affected {
  payment: PaymentObligation;
  detail: string;
  blocked: string | null;
}

/** The first few payments with one fact each, then the ones that will be left out and why. */
function AffectedPayments({ rows, label }: { rows: Affected[]; label: string }) {
  const going = rows.filter((row) => !row.blocked);
  const left = rows.filter((row) => row.blocked);
  return (
    <div className="space-y-3">
      {going.length > 0 && (
        <section aria-label={label}>
          <p className="mb-1.5 text-xs font-medium text-muted-foreground">{label}</p>
          <ul className="divide-y rounded-lg border">
            {going.slice(0, LISTED).map(({ payment, detail }) => (
              <li key={payment.id} className="flex items-baseline justify-between gap-3 px-3 py-2 text-sm">
                <span className="min-w-0 truncate font-medium" title={payment.title}>{payment.title}</span>
                <span className="shrink-0 text-xs tabular-nums text-muted-foreground">{detail}</span>
              </li>
            ))}
            {going.length > LISTED && <li className="px-3 py-2 text-xs text-muted-foreground">and {going.length - LISTED} more</li>}
          </ul>
        </section>
      )}
      {left.length > 0 && (
        <section aria-label="Left out" className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900">
          <p className="flex items-center gap-2 font-medium">
            <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" />
            {countOf(left.length)} will be left out
          </p>
          <ul className="mt-1.5 space-y-1 text-xs">
            {left.slice(0, LISTED).map(({ payment, blocked }) => (
              <li key={payment.id} className="[overflow-wrap:anywhere]"><span className="font-medium">{payment.title}:</span> {blocked}</li>
            ))}
            {left.length > LISTED && <li>and {left.length - LISTED} more</li>}
          </ul>
        </section>
      )}
    </div>
  );
}

function Field({ label, htmlFor, required, children }: { label: string; htmlFor?: string; required?: boolean; children: ReactNode }) {
  return (
    <div className="min-w-0 space-y-1.5">
      <Label htmlFor={htmlFor}>{label}{required && <span className="text-destructive"> *</span>}</Label>
      {children}
    </div>
  );
}

/**
 * Runs a bulk action with its busy state and one toast: how many were done, the requests that raised,
 * and the name and reason of each that was not done or not sent. Resolves to `null` when nothing could even start.
 */
function useBulkAction(onOpenChange: (open: boolean) => void, onDone?: (result: RpBulkResult) => void) {
  const { toast } = useToast();
  const [busy, setBusy] = useState(false);
  async function run(work: () => Promise<RpBulkResult>, doneText: (count: number) => string, failedTitle: string) {
    if (busy) return;
    setBusy(true);
    try {
      const result = await work();
      const listed = (items: RpBulkResult['failed']) =>
        `${items.slice(0, 3).map((item) => `${item.title}: ${item.reason}`).join(' ')}${items.length > 3 ? ` And ${items.length - 3} more.` : ''}`;
      const requestNos = result.requestNos ?? [];
      const notes = result.notes ?? [];
      const lines = [
        requestNos.length ? `Sent to Expenses as ${requestNos.slice(0, 3).join(', ')}${requestNos.length > 3 ? ` and ${requestNos.length - 3} more` : ''}.` : '',
        notes.length ? `${countOf(notes.length)} not sent to Expenses yet. ${listed(notes)}` : '',
        result.failed.length ? `${result.done.length ? `${countOf(result.failed.length)} left out. ` : ''}${listed(result.failed)}` : '',
      ].filter(Boolean);
      toast({
        title: result.done.length ? doneText(result.done.length) : failedTitle,
        description: lines.length ? lines.join(' ') : undefined,
        variant: result.done.length ? undefined : 'destructive',
      });
      // Nothing went through: the dialog stays, so the choice or the message is not lost.
      if (result.done.length) onOpenChange(false);
      onDone?.(result);
    } catch (error) {
      toast({ title: failedTitle, description: error instanceof Error ? error.message : 'Try again.', variant: 'destructive' });
    } finally {
      setBusy(false);
    }
  }
  return { busy, run };
}

/* ── hand over ──────────────────────────────────────────────────────────────────────────────── */

const TARGETS: Array<{ value: RpReassignTarget; label: string; hint: string }> = [
  { value: 'step', label: 'The current step only', hint: 'The owner stays the same. The next step goes to its usual people.' },
  { value: 'owner', label: 'The owner', hint: 'For good. If the owner holds the current step, it moves too.' },
  { value: 'backup', label: 'The backup', hint: 'Who stands in when a payment has no owner.' },
];

/** Mounted only while open, so every opening starts clean. */
export function ReassignDialog(props: PaymentActionDialogProps & { target?: RpReassignTarget }) {
  return props.open ? <ReassignForm {...props} /> : null;
}

function ReassignForm({ open, onOpenChange, payments, onDone, target: preselected }: PaymentActionDialogProps & { target?: RpReassignTarget }) {
  const { user } = useAuth();
  const { can } = useAuthorization();
  const { users, nameOf, namesOf } = useNames();
  const steps = useWorkflowSteps();
  const { busy, run } = useBulkAction(onOpenChange, onDone);
  // "Delegate" on its own hands over one's own approval; changing other people's work, or who owns a
  // payment, takes "Reassign" or "Bulk Assign".
  const mayReassign = can('Reassign', 'Recurring Payments.Payments') || can('Bulk Assign', 'Recurring Payments.Payments');
  const [target, setTarget] = useState<RpReassignTarget>(mayReassign ? preselected ?? 'owner' : 'step');
  const [personId, setPersonId] = useState('');
  const [reason, setReason] = useState('');
  const person = users.find((item) => item.id === personId);
  const actorId = user?.id || '';

  const rows: Affected[] = payments.map((payment) => {
    const now = target === 'owner' ? nameOf(payment.assignedTo) : target === 'backup' ? nameOf(payment.backupAssignedTo) : namesOf(payment.assignees);
    const notMine = !mayReassign && !(payment.assignees || []).includes(actorId) ? 'You can hand over only what is waiting for you.' : null;
    return {
      payment,
      detail: now ? `Now ${now}` : 'Now nobody',
      blocked: notMine ?? refusalOf(() => planReassignment(payment, steps, { target, to: { id: personId || '-', name: person?.name || 'This person' }, actorId })),
    };
  });
  const going = rows.filter((row) => !row.blocked);
  const mirrored = target === 'step' && going.some(({ payment }) => payment.eApproval?.requestId && !payment.eApproval.detachedAt && isAtApproval(payment, steps));
  const options = mayReassign ? TARGETS : TARGETS.filter((item) => item.value === 'step');

  return (
    <FormDialog
      open={open}
      onOpenChange={onOpenChange}
      size="lg"
      title={payments.length === 1 ? 'Reassign payment' : `Reassign ${countOf(payments.length)}`}
      submitLabel={going.length > 1 ? `Reassign ${going.length}` : 'Reassign'}
      submitting={busy}
      submitDisabled={!person || !reason.trim() || !going.length}
      onSubmit={() => {
        if (!user || !person) return;
        return run(
          () => reassignPayments(going.map((row) => row.payment), { target, to: { id: person.id, name: person.name }, reason }, user),
          (count) => `${countOf(count)} ${count === 1 ? 'is' : 'are'} now with ${person.name}`,
          'Nothing was reassigned',
        );
      }}
    >
      {options.length > 1 && (
        <fieldset className="space-y-2">
          <legend className="mb-1.5 text-sm font-medium">What changes hands</legend>
          <RadioGroup value={target} onValueChange={(value) => setTarget(value as RpReassignTarget)} className="gap-2">
            {options.map((option) => (
              <label key={option.value} htmlFor={`reassign-${option.value}`} className="flex cursor-pointer items-start gap-3 rounded-lg border px-3 py-2">
                <RadioGroupItem id={`reassign-${option.value}`} value={option.value} className="mt-0.5" />
                <span className="min-w-0 text-sm">
                  <span className="font-medium">{option.label}</span>
                  <span className="block text-xs text-muted-foreground">{option.hint}</span>
                </span>
              </label>
            ))}
          </RadioGroup>
        </fieldset>
      )}
      <Field label="New person" htmlFor="reassign-person" required>
        <PersonPicker id="reassign-person" label="New person" value={personId} onChange={setPersonId} users={users} />
      </Field>
      <Field label="Reason" htmlFor="reassign-reason" required>
        <Textarea id="reassign-reason" value={reason} onChange={(event) => setReason(event.target.value)} rows={2} placeholder="On leave until Monday" />
      </Field>
      {mirrored && (
        <p className="flex gap-2 rounded-lg border border-amber-300 bg-amber-50 p-3 text-xs text-amber-900">
          <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" />
          E-Approval keeps showing the earlier approver, who can still decide there. The new approver approves in Recurring Payments.
        </p>
      )}
      <AffectedPayments rows={rows} label={going.length === 1 ? 'Payment' : 'Payments'} />
    </FormDialog>
  );
}

/* ── remind ─────────────────────────────────────────────────────────────────────────────────── */

export function ReminderDialog(props: PaymentActionDialogProps) {
  return props.open ? <ReminderForm {...props} /> : null;
}

function ReminderForm({ open, onOpenChange, payments, onDone }: PaymentActionDialogProps) {
  const { user } = useAuth();
  const { namesOf } = useNames();
  const steps = useWorkflowSteps();
  const { today } = useToday();
  const { busy, run } = useBulkAction(onOpenChange, onDone);
  const [message, setMessage] = useState('');
  const [openedAt] = useState(() => Date.now());
  const rows: Affected[] = payments.map((payment) => ({
    payment,
    detail: `${dueText(payment, today)} · ${namesOf(reminderRecipients(payment)) || 'nobody'}`,
    blocked: reminderBlock(payment, user?.id || '', millisOf((payment as RpActionFields).lastReminderAt), openedAt, steps),
  }));
  const going = rows.filter((row) => !row.blocked);
  return (
    <FormDialog
      open={open}
      onOpenChange={onOpenChange}
      size="lg"
      title={payments.length === 1 ? 'Send a reminder' : `Send ${countOf(payments.length, 'reminder')}`}
      submitLabel={going.length > 1 ? `Send ${going.length} reminders` : 'Send reminder'}
      submitting={busy}
      submitDisabled={!going.length}
      onSubmit={() => {
        if (!user) return;
        return run(
          () => remindPayments(going.map((row) => row.payment), { message }, user),
          (count) => `${countOf(count, 'reminder')} sent`,
          'No reminder was sent',
        );
      }}
    >
      <AffectedPayments rows={rows} label="Goes to whoever holds the payment now" />
      <Field label="Message (optional)" htmlFor="reminder-message">
        <Textarea id="reminder-message" value={message} onChange={(event) => setMessage(event.target.value)} rows={2} maxLength={400} placeholder="Added after the due date and the amount" />
      </Field>
    </FormDialog>
  );
}

/* ── approve ────────────────────────────────────────────────────────────────────────────────── */

export function BulkApproveDialog(props: PaymentActionDialogProps) {
  return props.open ? <BulkApproveForm {...props} /> : null;
}

function BulkApproveForm({ open, onOpenChange, payments, onDone }: PaymentActionDialogProps) {
  const { user } = useAuth();
  const steps = useWorkflowSteps();
  const { settings } = useRpSettings();
  const { busy, run } = useBulkAction(onOpenChange, onDone);
  const [comment, setComment] = useState('');
  const actorId = user?.id || '';
  const blockOf = (payment: PaymentObligation, withComment: string) => bulkApprovalBlock(payment, steps, settings.controls, actorId, withComment);
  // Judged as if a comment were there, so the ones that only need a comment stay on the list and the
  // comment field asks for it.
  const rows: Affected[] = payments.map((payment) => ({ payment, detail: currency(obligationAmountOf(payment)), blocked: blockOf(payment, 'given') }));
  const going = rows.filter((row) => !row.blocked);
  const needComment = going.filter((row) => row.payment.varianceWarning).length;
  const total = going.reduce((sum, row) => sum + obligationAmountOf(row.payment), 0);
  return (
    <FormDialog
      open={open}
      onOpenChange={onOpenChange}
      size="lg"
      title={payments.length === 1 ? 'Approve payment' : `Approve ${countOf(payments.length)}`}
      submitLabel={going.length ? `Approve ${countOf(going.length)}` : 'Approve'}
      submitting={busy}
      submitDisabled={!going.length || (needComment > 0 && !comment.trim())}
      onSubmit={() => {
        if (!user) return;
        return run(
          () => approvePayments(going.map((row) => row.payment), { comment }, user),
          (count) => `${countOf(count)} approved`,
          'Nothing was approved',
        );
      }}
    >
      {going.length > 0 && (
        <p className="flex items-baseline justify-between gap-3 rounded-lg bg-muted px-3 py-2 text-sm">
          <span>{countOf(going.length)} to approve</span>
          <span className="text-base font-semibold tabular-nums">{currency(total)}</span>
        </p>
      )}
      <AffectedPayments rows={rows} label="To approve" />
      <Field label={needComment ? 'Comment' : 'Comment (optional)'} htmlFor="approve-comment" required={needComment > 0}>
        <Textarea id="approve-comment" value={comment} onChange={(event) => setComment(event.target.value)} rows={2} aria-describedby={needComment ? 'approve-comment-why' : undefined} />
        {needComment > 0 && (
          <p id="approve-comment-why" className="flex gap-1.5 text-xs text-amber-800">
            <AlertTriangle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            {needComment === 1 ? 'One amount differs' : `${needComment} amounts differ`} from earlier bills. The comment is kept with {going.length === 1 ? 'the approval' : 'every approval'}.
          </p>
        )}
      </Field>
    </FormDialog>
  );
}

/* ── reopen ─────────────────────────────────────────────────────────────────────────────────── */

export function ReopenDialog(props: { open: boolean; onOpenChange: (open: boolean) => void; payment: PaymentObligation | null; onDone?: () => void }) {
  return props.open && props.payment ? <ReopenForm {...props} payment={props.payment} /> : null;
}

function ReopenForm({ open, onOpenChange, payment, onDone }: { open: boolean; onOpenChange: (open: boolean) => void; payment: PaymentObligation; onDone?: () => void }) {
  const { user } = useAuth();
  const { can } = useAuthorization();
  const { toast } = useToast();
  const { namesOf } = useNames();
  const steps = useWorkflowSteps();
  const { settings, loading } = useRpSettings();
  const [stepId, setStepId] = useState('');
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);

  const allowed = settings.controls.allowAuthorizedReopen && can('Reopen', 'Recurring Payments.Payments');
  // With Expenses, or never finished: no step to choose would change that.
  const blocked = reopenBlock(payment);
  const refusal = stepId && !blocked ? refusalOf(() => planReopen(payment, steps, stepId)) : null;
  const plan = stepId && !blocked && !refusal ? planReopen(payment, steps, stepId) : null;
  const settled = Number(payment.settledAmount || payment.paidAmount || 0);

  async function submit() {
    if (!user || !plan || busy) return;
    setBusy(true);
    try {
      await reopenPayment(payment, { stepId, reason }, user);
      toast({ title: `Reopened at ${plan.step.name}`, description: `Now with ${namesOf(plan.patch.assignees)}.` });
      onOpenChange(false);
      onDone?.();
    } catch (error) {
      toast({ title: 'The payment was not reopened', description: error instanceof Error ? error.message : 'Try again.', variant: 'destructive' });
    } finally {
      setBusy(false);
    }
  }

  return (
    <FormDialog open={open} onOpenChange={onOpenChange} title="Reopen payment" description={payment.title} submitLabel="Reopen" submitting={busy} submitDisabled={!allowed || !plan || !reason.trim()} onSubmit={submit}>
      {!loading && !allowed && (
        <p className="flex gap-2 rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900" role="alert">
          <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" />
          {settings.controls.allowAuthorizedReopen ? 'Your role does not allow reopening a payment.' : 'Reopening is switched off in Settings › Organization.'}
        </p>
      )}
      {allowed && blocked && (
        <p className="flex gap-2 rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900" role="alert">
          <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" />{blocked}
        </p>
      )}
      <Field label="Back to" htmlFor="reopen-step" required>
        <Select value={stepId} onValueChange={setStepId} disabled={Boolean(blocked)}>
          <SelectTrigger id="reopen-step"><SelectValue placeholder="Choose a step" /></SelectTrigger>
          <SelectContent>
            {steps.map((step) => <SelectItem key={step.id} value={step.id}>{step.name}</SelectItem>)}
          </SelectContent>
        </Select>
        {refusal && <p className="text-xs text-destructive" role="alert">{refusal}</p>}
        {plan && <p className="text-xs text-muted-foreground">Goes to {namesOf(plan.patch.assignees)}. Status becomes {plan.patch.status}.</p>}
      </Field>
      <Field label="Reason" htmlFor="reopen-reason" required>
        <Textarea id="reopen-reason" value={reason} onChange={(event) => setReason(event.target.value)} rows={2} />
      </Field>
      {settled > 0 && (
        <p className="rounded-lg bg-muted px-3 py-2 text-xs text-muted-foreground">
          {currency(settled)} already paid stays counted. {outstandingAmountOf(payment) > 0.01 ? `After the last step the remaining ${currency(outstandingAmountOf(payment))} goes to Expenses.` : 'Nothing is outstanding.'}
        </p>
      )}
    </FormDialog>
  );
}
