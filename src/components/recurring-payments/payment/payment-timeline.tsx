'use client';

import { useMemo, useState } from 'react';
import { collection, doc, serverTimestamp, writeBatch } from 'firebase/firestore';
import { ArrowRightLeft, BellRing, History, Loader2, MessageSquare, PencilLine, Send, WalletCards, type LucideIcon } from 'lucide-react';
import { useAuth } from '@/components/auth/AuthProvider';
import { useAuthorization } from '@/hooks/useAuthorization';
import { useToast } from '@/hooks/use-toast';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import { ACTIVITY_MODULES } from '@/lib/activity-modules';
import { db } from '@/lib/firebase';
import { dispatchNotification } from '@/lib/notifications';
import { RP_COLLECTIONS, type PaymentObligation, type RecurringPaymentAuditLog } from '@/lib/recurring-payments';
import { REMINDER_AUDIT_ACTION, mentionedIn, millisOf } from '@/lib/recurring-payments-action-rules';
import { logRecurringActivity } from '@/lib/recurring-payments-activity';
import { PersonPicker } from '../masters/person-picker';
import { RpEmpty, RpPanel } from '../rp-ui';
import { dateTime } from './format';
import type { PaymentComment, QueuedReminder } from './use-payment-record';

type Kind = 'comment' | 'workflow' | 'payment' | 'reminder' | 'change';

interface Entry {
  id: string;
  kind: Kind;
  title: string;
  who: string;
  text: string;
  at: number;
}

const KINDS: Record<Kind, { label: string; icon: LucideIcon }> = {
  comment: { label: 'Comments', icon: MessageSquare },
  workflow: { label: 'Workflow', icon: ArrowRightLeft },
  payment: { label: 'Payments', icon: WalletCards },
  reminder: { label: 'Reminders', icon: BellRing },
  change: { label: 'Changes', icon: PencilLine },
};

/** A workflow action as something that happened. The last four are no longer offered, but histories hold them. */
const DONE: Record<string, string> = {
  'Submit Bill': 'Bill submitted',
  Verify: 'Verified',
  Approve: 'Approved',
  Reject: 'Rejected',
  'Return for Correction': 'Returned for correction',
  Dispute: 'Disputed',
  'On Hold': 'Put on hold',
  'Payment Failed': 'Payment failed',
  'Record Payment': 'Payment recorded',
  Close: 'Closed',
  'Create Expense Request': 'Expense request created',
};
const PAYMENT_ACTIONS = ['Payment transaction recorded', 'Transaction edited', 'Transaction reversed', 'Receipt uploaded', 'Paid', 'Part paid', 'Payment reversed'];
const WORKFLOW_ACTIONS = [
  'Step handed over', 'Payment reopened', 'Workflow action blocked', 'Workflow activation skipped', 'Payment cancelled', 'Workflow finished',
  // On its way through Expenses and Daily Requisition.
  'Sent to Expenses', 'Linked to a request', 'Request unlinked', 'Payment progress', 'Payment cancelled in Daily Requisition',
];

function kindOf(action: string): Kind {
  if (action === 'Record Payment' || PAYMENT_ACTIONS.includes(action)) return 'payment';
  if (DONE[action] || WORKFLOW_ACTIONS.includes(action)) return 'workflow';
  return action === REMINDER_AUDIT_ACTION ? 'reminder' : 'change';
}

function auditText(item: RecurringPaymentAuditLog): string {
  if (!DONE[item.action]) return item.summary || '';
  const { fromStep, destination, comment, source } = (item.metadata || {}) as Record<string, string | undefined>;
  const moved = destination && destination !== fromStep ? `${fromStep || 'Moved'} → ${destination}.` : fromStep ? `At ${fromStep}.` : '';
  // The summary of a workflow step repeats its name, except where it carries an amount or a number.
  const figures = ['Record Payment', 'Create Expense Request', 'Submit Bill'].includes(item.action) ? (item.summary || '').replace(/^.*: Submit Bill\s*/, '') : '';
  return [figures, moved, source === 'E-Approval' ? 'Given in E-Approval.' : '', comment].filter(Boolean).join(' ');
}

/** Comments, the audit trail and automatic reminders as one list, newest first. */
function buildEntries(payment: PaymentObligation, audit: RecurringPaymentAuditLog[], comments: PaymentComment[], reminders: QueuedReminder[]): Entry[] {
  const entries: Entry[] = comments.map((item) => ({ id: `c-${item.id}`, kind: 'comment', title: 'Comment', who: item.userName, text: item.message, at: millisOf(item.createdAt) || Date.now() }));
  for (const item of audit) {
    // Every comment is in the trail as well.
    if (item.action === 'Comment added') continue;
    entries.push({ id: `a-${item.id}`, kind: kindOf(item.action), title: DONE[item.action] || item.action, who: item.userName, text: auditText(item), at: millisOf(item.createdAt) || Date.now() });
  }
  // The trail holds each workflow action too; the payment's own history stands in only where the
  // trail could not be read.
  if (!audit.length) {
    (payment.workflowHistory || []).forEach((item, index) => entries.push({
      id: `w-${index}`, kind: item.action === 'Record Payment' ? 'payment' : 'workflow', title: DONE[item.action] || item.action, who: item.userName,
      text: [item.stepName ? `At ${item.stepName}.` : '', item.comment].filter(Boolean).join(' '), at: millisOf(item.timestamp),
    }));
  }
  const channel: Record<string, string> = { inApp: 'in the app', push: 'on the phone', email: 'by email', sms: 'by SMS' };
  for (const item of reminders) {
    const sent = item.status === 'Sent';
    entries.push({
      id: `r-${item.id}`, kind: 'reminder', title: sent ? 'Automatic reminder sent' : `Automatic reminder: ${(item.status || 'Pending').toLowerCase()}`, who: 'Automation',
      text: (item.channels || []).map((name) => channel[name] || name).join(' and '), at: millisOf(item.createdAt),
    });
  }
  return entries.sort((a, b) => b.at - a.at);
}

const PAGE = 15;

export function PaymentTimeline({ payment, audit, comments, reminders }: { payment: PaymentObligation; audit: RecurringPaymentAuditLog[]; comments: PaymentComment[]; reminders: QueuedReminder[] }) {
  const { can } = useAuthorization();
  const [filter, setFilter] = useState<Kind | 'all'>('all');
  const [showAll, setShowAll] = useState(false);
  const entries = useMemo(() => buildEntries(payment, audit, comments, reminders), [payment, audit, comments, reminders]);
  const countOf = (kind: Kind) => entries.filter((entry) => entry.kind === kind).length;
  const rows = filter === 'all' ? entries : entries.filter((entry) => entry.kind === filter);
  const shown = showAll ? rows : rows.slice(0, PAGE);
  const filters: Array<{ key: Kind | 'all'; label: string; count: number }> = [
    { key: 'all', label: 'All', count: entries.length },
    ...(Object.keys(KINDS) as Kind[]).map((key) => ({ key, label: KINDS[key].label, count: countOf(key) })).filter((item) => item.count > 0),
  ];

  return (
    <RpPanel title="Comments and history" icon={History}>
      {can('Add Comment', 'Recurring Payments.Payments') && <CommentBox payment={payment} />}
      <div role="group" aria-label="Show" className="mb-3 flex flex-wrap gap-1.5">
        {filters.map((item) => (
          <Button key={item.key} type="button" size="sm" variant={filter === item.key ? 'secondary' : 'ghost'} aria-pressed={filter === item.key} className="h-8 px-2.5" onClick={() => { setFilter(item.key); setShowAll(false); }}>
            {item.label} <span className="ml-1 tabular-nums text-muted-foreground">{item.count}</span>
          </Button>
        ))}
      </div>
      {shown.length ? (
        <ol className="divide-y">
          {shown.map((entry) => {
            const Icon = KINDS[entry.kind].icon;
            return (
              <li key={entry.id} className="flex gap-3 py-2.5 text-sm">
                <span className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-muted text-muted-foreground" aria-hidden="true"><Icon className="h-3.5 w-3.5" /></span>
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-baseline justify-between gap-x-3">
                    <p className="min-w-0 font-medium">{entry.kind === 'comment' ? entry.who : entry.title}</p>
                    <time className="shrink-0 text-xs text-muted-foreground" dateTime={entry.at ? new Date(entry.at).toISOString() : undefined}>{dateTime(entry.at)}</time>
                  </div>
                  {entry.text && <p className={entry.kind === 'comment' ? 'mt-0.5 whitespace-pre-wrap [overflow-wrap:anywhere]' : 'mt-0.5 text-muted-foreground [overflow-wrap:anywhere]'}>{entry.text}</p>}
                  {entry.kind !== 'comment' && <p className="text-xs text-muted-foreground">{entry.who}</p>}
                </div>
              </li>
            );
          })}
        </ol>
      ) : <RpEmpty className="min-h-20">Nothing here yet.</RpEmpty>}
      {rows.length > shown.length && <Button type="button" variant="outline" size="sm" className="mt-3" onClick={() => setShowAll(true)}>Show all {rows.length}</Button>}
    </RpPanel>
  );
}

function CommentBox({ payment }: { payment: PaymentObligation }) {
  const { user, users } = useAuth();
  const { toast } = useToast();
  const [text, setText] = useState('');
  const [saving, setSaving] = useState(false);

  async function add() {
    const message = text.trim();
    if (!user || !message || saving) return;
    const mentioned = mentionedIn(message, users).filter((person) => person.id !== user.id);
    const paymentRef = doc(db, RP_COLLECTIONS.payments, payment.id);
    const page = `/recurring-payments/payments/${payment.id}`;
    setSaving(true);
    try {
      const batch = writeBatch(db);
      const shared = { organizationId: payment.organizationId, paymentId: payment.id, userId: user.id, userName: user.name, createdAt: serverTimestamp() };
      batch.set(doc(collection(paymentRef, RP_COLLECTIONS.comments)), { ...shared, message, mentions: mentioned.map((person) => person.id) });
      batch.set(doc(collection(paymentRef, RP_COLLECTIONS.auditLogs)), { ...shared, action: 'Comment added', summary: message, page, recordId: payment.id });
      await batch.commit();
      logRecurringActivity(user, 'Add Payment Comment', { comment: message, mentions: mentioned.length || undefined }, { recordId: payment.id, recordRef: payment.title });
      setText('');
      toast({ title: 'Comment added', description: mentioned.length ? `Told ${mentioned.map((person) => person.name).join(', ')}.` : undefined });
      // Never throws, and the comment is already saved.
      void dispatchNotification({ userIds: mentioned.map((person) => person.id) }, {
        type: 'recurring_payment_comment', title: `${user.name} mentioned you`, body: `${payment.title}: ${message.slice(0, 200)}`,
        module: ACTIVITY_MODULES.RECURRING_PAYMENTS, itemId: payment.id, itemRef: payment.title, link: page,
      });
    } catch (error) {
      toast({ title: 'The comment was not added', description: error instanceof Error ? error.message : 'Try again.', variant: 'destructive' });
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="mb-4 space-y-2">
      <Textarea aria-label="Add a comment" value={text} onChange={(event) => setText(event.target.value)} rows={2} placeholder="Add a comment" />
      <div className="flex flex-wrap items-center justify-between gap-2">
        {/* Puts the name in the text, which is where the mention is read from. */}
        <PersonPicker label="Mention" placeholder="Mention someone" users={users} value="" className="w-full sm:w-56" onChange={(id) => {
          const person = users.find((item) => item.id === id);
          if (person) setText((current) => `${current}${current && !/\s$/.test(current) ? ' ' : ''}@${person.name} `);
        }} />
        <Button type="button" onClick={add} disabled={saving || !text.trim()}>
          {saving ? <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden="true" /> : <Send className="mr-2 h-4 w-4" aria-hidden="true" />}Add comment
        </Button>
      </div>
    </div>
  );
}
