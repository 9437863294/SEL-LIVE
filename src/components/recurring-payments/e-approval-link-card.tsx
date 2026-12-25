'use client';

import Link from 'next/link';
import { useState } from 'react';
import { AlertTriangle, ExternalLink, Link2Off, Loader2, RefreshCw, ShieldCheck } from 'lucide-react';
import { useAuth } from '@/components/auth/AuthProvider';
import { useAuthorization } from '@/hooks/useAuthorization';
import { useToast } from '@/hooks/use-toast';
import { Badge } from '@/components/ui/badge';
import { ConfirmDialog } from '@/components/shared/confirm-dialog';
import { StatusBadge } from '@/components/shared/status-badge';
import { Button } from '@/components/ui/button';
import type { PaymentObligation } from '@/lib/recurring-payments';
import { isRecurringMirrorClosed, recurringMirrorLabel } from '@/lib/recurring-payments-e-approval';
import {
  detachRecurringPaymentApproval,
  recurringPaymentEApprovalActor,
  syncRecurringPaymentApproval,
} from '@/lib/recurring-payments-e-approval-service';

/**
 * The payment's view of its mirrored approval.
 *
 * Shown wherever somebody might be about to act on the payment — the workflow queue's dialog and the
 * payment detail screen — because the single most confusing thing about a mirror is not knowing one
 * exists. An approver who has already signed in E-Approval and then finds the payment apparently
 * untouched will sign again; a colleague who sees "pending with Finance" here and cannot find it in
 * their own queue needs to be told where it actually is.
 *
 * Both sides remain actionable. This card does not stop anybody working the payment here — it says
 * where the other copy is and who is holding it, and offers the two operations a person might
 * genuinely need: force a re-sync, and break the link when a mirror has gone wrong.
 */
export function PaymentEApprovalCard({
  payment,
  compact = false,
  onChanged,
}: {
  payment: PaymentObligation;
  /** Trimmed down for the workflow action dialog, where space is tight. */
  compact?: boolean;
  onChanged?: () => void;
}) {
  const { user } = useAuth();
  const { can } = useAuthorization();
  const { toast } = useToast();
  // Breaking a mirror changes how the payment is governed, so it takes the same right as changing
  // the bridge itself.
  const canUnlink = can('Edit', 'Recurring Payments.Settings');
  const [busy, setBusy] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const mirror = payment.eApproval;
  if (!mirror?.requestId) return null;

  const detached = Boolean(mirror.detachedAt);
  const isClosed = isRecurringMirrorClosed(mirror);
  // The payment module's own word for where the mirror stands — the step name while the workflow is
  // running, 'Completed' once every step is done. E-Approval's "Approved" is true of the approval
  // and misleading on a payment that still has four steps to go.
  const label = recurringMirrorLabel(mirror);

  async function resync() {
    const actor = recurringPaymentEApprovalActor(user);
    if (!actor) return;
    setBusy(true);
    try {
      const result = await syncRecurringPaymentApproval(payment.id, actor);
      toast(
        result.error
          ? { title: 'The approval could not be synchronised', description: result.error, variant: 'destructive' }
          : { title: result.summary || 'Already in step', description: result.summary ? undefined : 'The payment and its approval agree.' },
      );
      onChanged?.();
    } finally {
      setBusy(false);
    }
  }

  async function detach() {
    const actor = recurringPaymentEApprovalActor(user);
    if (!actor || !canUnlink) return;
    setBusy(true);
    try {
      await detachRecurringPaymentApproval(payment.id, `Detached by ${actor.userName}.`, actor);
      toast({ title: 'Approval unlinked', description: 'The payment now runs on its own workflow. The approval keeps its record.' });
      onChanged?.();
    } catch (error) {
      toast({ title: 'Could not unlink', description: error instanceof Error ? error.message : undefined, variant: 'destructive' });
    } finally {
      setBusy(false);
    }
  }

  const note = detached
    ? mirror.detachedReason || 'This payment no longer follows its approval.'
    : isClosed
      ? 'The request is finished. Nothing more happens to it.'
      : mirror.mode === 'Visibility'
        ? `This step needs details only the payment's own form collects, so E-Approval shows it without a decision. ${mirror.pendingLabel || ''}`.trim()
        : mirror.pendingLabel || 'It can be decided here or there. Whichever moves first moves the other.';

  return (
    <div className={`rounded-xl border p-3 ${detached ? 'border-dashed bg-muted' : 'bg-card'}`}>
      <div className="flex flex-wrap items-start gap-3">
        <ShieldCheck className={`mt-0.5 h-5 w-5 shrink-0 ${detached ? 'text-muted-foreground' : 'text-primary'}`} aria-hidden="true" />
        <div className="min-w-0 flex-1 basis-56">
          <div className="flex flex-wrap items-center gap-2">
            <p className="text-sm font-semibold">{detached ? 'Unlinked from E-Approval' : 'Also in E-Approval'}</p>
            {mirror.referenceNo && <Badge variant="outline" className="font-mono">{mirror.referenceNo}</Badge>}
            {label && <StatusBadge status={label} />}
            {mirror.mode === 'Visibility' && !detached && !isClosed && <Badge variant="outline">Complete it here</Badge>}
          </div>
          <p className="mt-1 text-xs text-muted-foreground">{note}</p>
          {mirror.lastError && (
            <p className="mt-1 flex items-start gap-1.5 text-xs text-amber-800">
              <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              {mirror.lastError}
            </p>
          )}
        </div>
        <div className="flex shrink-0 flex-wrap gap-1.5">
          <Button asChild size="sm" variant="outline" className="h-8 gap-1.5">
            <Link href={`/e-approval/${mirror.requestId}`}><ExternalLink className="h-3.5 w-3.5" aria-hidden="true" /> Open</Link>
          </Button>
          {!compact && !detached && (
            <>
              <Button size="sm" variant="outline" className="h-8 gap-1.5" onClick={resync} disabled={busy}>
                {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" /> : <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />} Sync
              </Button>
              {canUnlink && (
                <Button size="sm" variant="ghost" className="h-8 gap-1.5 text-muted-foreground" onClick={() => setConfirming(true)} disabled={busy}>
                  <Link2Off className="h-3.5 w-3.5" aria-hidden="true" /> Unlink
                </Button>
              )}
            </>
          )}
        </div>
      </div>
      <ConfirmDialog
        open={confirming}
        onOpenChange={setConfirming}
        title="Unlink from E-Approval?"
        description="Both records are kept. From then on each runs on its own, and an action on one no longer moves the other."
        confirmLabel="Unlink"
        onConfirm={detach}
      />
    </div>
  );
}
