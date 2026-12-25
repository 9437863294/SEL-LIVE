'use client';

import { useId, useState } from 'react';
import { useAuth } from '@/components/auth/AuthProvider';
import { useAuthorization } from '@/hooks/useAuthorization';
import { useToast } from '@/hooks/use-toast';
import type { PaymentObligation, RecurringPaymentMaster } from '@/lib/recurring-payments';
import { reassignPayments } from '@/lib/recurring-payments-actions';
import { FormDialog } from '@/components/shared/form-dialog';
import { Checkbox } from '@/components/ui/checkbox';
import { Label } from '@/components/ui/label';
import { changeMasterOwner, forEachMaster } from './master-actions';
import { countOf } from './master-utils';
import { PersonPicker } from './person-picker';

/** Hands one or several masters to a new owner, and their unpaid payments too if that is wanted. */
export function ChangeOwnerDialog({
  open,
  onOpenChange,
  masters,
  openPayments,
  onDone,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  masters: RecurringPaymentMaster[];
  /** The unpaid payments of these masters. */
  openPayments: PaymentObligation[];
  onDone?: () => void;
}) {
  const { user, users } = useAuth();
  const { can } = useAuthorization();
  const { toast } = useToast();
  const pickerId = useId();
  const alsoId = useId();
  const [ownerId, setOwnerId] = useState('');
  const [alsoOpen, setAlsoOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const organizationId = user?.organizationId || 'default';
  const canReassign = can('Reassign', 'Recurring Payments.Payments') && openPayments.length > 0;

  const close = (next: boolean) => {
    if (!next) {
      setOwnerId('');
      setAlsoOpen(false);
    }
    onOpenChange(next);
  };

  async function submit() {
    const owner = users.find((item) => item.id === ownerId);
    if (!user || !owner) return;
    setSaving(true);
    try {
      const to = { id: owner.id, name: owner.name };
      const result = await forEachMaster(masters, (master) =>
        changeMasterOwner(master, to, master.assignedToName || users.find((item) => item.id === master.assignedTo)?.name || '', organizationId, user),
      );
      const problems = result.failed.map((item) => `${item.title}: ${item.reason}`);
      let moved = 0;
      if (canReassign && alsoOpen) {
        try {
          const reassigned = await reassignPayments(
            openPayments.filter((payment) => payment.assignedTo !== owner.id),
            { target: 'owner', to, reason: 'Owner of the recurring master changed' },
            { id: user.id, name: user.name, email: user.email },
          );
          moved = reassigned.done.length;
          problems.push(...reassigned.failed.map((item) => `${item.title}: ${item.reason}`));
        } catch (error) {
          problems.push(`Unpaid payments were not handed over: ${error instanceof Error ? error.message : 'please try again.'}`);
        }
      }
      toast({
        title: result.done ? `${countOf(result.done, 'master')} handed to ${owner.name}` : 'The owner was not changed',
        description: [moved ? `${countOf(moved, 'unpaid payment')} went with ${result.done === 1 ? 'it' : 'them'}.` : '', problems.slice(0, 3).join(' '), problems.length > 3 ? `And ${problems.length - 3} more.` : '']
          .filter(Boolean)
          .join(' ') || undefined,
        variant: problems.length ? 'destructive' : undefined,
      });
      if (result.done) {
        close(false);
        onDone?.();
      }
    } finally {
      setSaving(false);
    }
  }

  return (
    <FormDialog
      open={open}
      onOpenChange={close}
      title={masters.length === 1 ? `Change owner of ${masters[0].title}` : `Change owner of ${countOf(masters.length, 'master')}`}
      size="md"
      onSubmit={submit}
      submitLabel="Change owner"
      submitting={saving}
      submitDisabled={!ownerId}
    >
      <div className="space-y-1.5">
        <Label htmlFor={pickerId}>New payment owner</Label>
        <PersonPicker id={pickerId} label="New payment owner" value={ownerId} onChange={setOwnerId} users={users} />
      </div>
      {canReassign ? (
        <label htmlFor={alsoId} className="flex items-start gap-2 text-sm">
          <Checkbox id={alsoId} className="mt-0.5" checked={alsoOpen} onCheckedChange={(value) => setAlsoOpen(value === true)} />
          Also hand over {countOf(openPayments.length, 'unpaid payment')} already raised
        </label>
      ) : (
        openPayments.length > 0 && (
          <p className="text-sm text-muted-foreground">
            {countOf(openPayments.length, 'unpaid payment')} already raised {openPayments.length === 1 ? 'stays' : 'stay'} with the present owner.
          </p>
        )
      )}
    </FormDialog>
  );
}
