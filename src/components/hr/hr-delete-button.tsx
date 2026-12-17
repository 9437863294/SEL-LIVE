'use client';

import { useRef, useState } from 'react';
import { Loader2, Trash2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { useAuth } from '@/components/auth/AuthProvider';
import { useToast } from '@/hooks/use-toast';
import { HR_DELETABLE, type HrDeletableKind } from '@/lib/hr-delete';
import { HrControlError, deleteHrRecord } from '@/lib/hr-requirement-service';
import { cn } from '@/lib/utils';
import { hrDialog } from './hr-ui';
import { hrOrganizationId, useHrPermissions } from './use-hr-config';

/**
 * Delete, for any HR record: shown only to holders of that screen's Delete permission, confirmed
 * with an optional reason, refused with a reason of its own while something still depends on the
 * record. Deleting is soft — HR Settings › Deleted records can restore it.
 *
 * Self-contained (its own dialog state), so it is safe in a list cell that renders twice (phone card
 * and desktop row); clicks stop at the button, so a clickable row underneath does not open too.
 */
export function HrDeleteButton({
  kind,
  id,
  name,
  variant = 'icon',
  className,
  onDeleted,
}: {
  kind: HrDeletableKind;
  id: string;
  /** How the record is named in the dialog: its number or name. */
  name?: string;
  variant?: 'icon' | 'text';
  className?: string;
  onDeleted?: () => void;
}) {
  const { toast } = useToast();
  const { user } = useAuth();
  const permissions = useHrPermissions();
  const spec = HR_DELETABLE[kind];
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);

  if (!spec.actions.some(action => permissions.can(action, spec.page))) return null;

  const confirm = async () => {
    if (busyRef.current || !user?.id) return;
    busyRef.current = true;
    setBusy(true);
    try {
      await deleteHrRecord(
        kind,
        id,
        { userId: user.id, userName: user.name || user.email || 'User', organizationId: hrOrganizationId(user) },
        reason,
      );
      toast({ title: `${spec.label} deleted`, description: 'It can be restored from HR Settings › Deleted records.' });
      setOpen(false);
      setReason('');
      onDeleted?.();
    } catch (error) {
      toast({
        title: 'Not deleted',
        description: error instanceof HrControlError || error instanceof Error ? error.message : 'Something went wrong.',
        variant: 'destructive',
      });
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  };

  const stop = (event: React.SyntheticEvent) => {
    event.stopPropagation();
    event.preventDefault();
  };

  return (
    <>
      {variant === 'icon' ? (
        <Button
          type="button"
          size="icon"
          variant="ghost"
          className={cn('h-8 w-8 shrink-0 text-rose-700 hover:bg-rose-50', className)}
          aria-label={`Delete ${spec.label.toLowerCase()}${name ? ` ${name}` : ''}`}
          title={`Delete ${spec.label.toLowerCase()}`}
          onClick={event => {
            stop(event);
            setOpen(true);
          }}
        >
          <Trash2 className="h-4 w-4" />
        </Button>
      ) : (
        <Button
          type="button"
          size="sm"
          variant="outline"
          className={cn('gap-1.5 text-rose-700', className)}
          onClick={event => {
            stop(event);
            setOpen(true);
          }}
        >
          <Trash2 className="h-3.5 w-3.5" /> Delete
        </Button>
      )}

      <Dialog open={open} onOpenChange={next => !busy && setOpen(next)}>
        <DialogContent className={cn(hrDialog.content, 'gap-4')} onClick={event => event.stopPropagation()}>
          <DialogHeader className={hrDialog.header}>
            <DialogTitle>Delete {spec.label.toLowerCase()}{name ? ` — ${name}` : ''}?</DialogTitle>
            <DialogDescription>It disappears from every list. It can be restored from HR Settings › Deleted records.</DialogDescription>
          </DialogHeader>
          <div className={hrDialog.body}>
            <div>
              <Label className="text-xs">Reason (optional)</Label>
              <Textarea rows={2} value={reason} onChange={event => setReason(event.target.value)} placeholder="e.g. Duplicate entry" />
            </div>
          </div>
          <DialogFooter className={hrDialog.footer}>
            <Button variant="outline" disabled={busy} onClick={() => setOpen(false)}>
              Cancel
            </Button>
            <Button variant="destructive" disabled={busy} onClick={() => void confirm()} className="gap-2">
              {busy && <Loader2 className="h-4 w-4 animate-spin" />} Delete
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
