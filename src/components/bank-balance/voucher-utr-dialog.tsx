'use client';

/**
 * UTR numbers for a transfer already issued: one box per payee, saved together through
 * `/api/bank-balance/voucher-utrs` (which says why it is a route). Nothing else can be changed here.
 */

import { useState } from 'react';
import { Loader2, Save } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { useToast } from '@/hooks/use-toast';
import { auth } from '@/lib/firebase';
import { formatInr } from '@/lib/bank-balance-ledger';
import type { BankPaymentVoucher } from '@/lib/bank-payments';
import { cleanUtr, planUtrs } from '@/lib/bank-voucher';

export function VoucherUtrDialog({ voucher, onClose, onSaved }: { voucher: BankPaymentVoucher; onClose: () => void; onSaved: () => void }) {
  const { toast } = useToast();
  const lines = voucher.lines || [];
  const [utrs, setUtrs] = useState<Record<string, string>>(() => Object.fromEntries(lines.map((line) => [line.lineId, line.utrNumber || ''])));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const changed = lines.some((line) => cleanUtr(utrs[line.lineId]) && cleanUtr(utrs[line.lineId]) !== cleanUtr(line.utrNumber));

  const save = async () => {
    if (busy) return;
    const wanted = lines.map((line) => ({ lineId: line.lineId, utrNumber: utrs[line.lineId] || '' }));
    const plan = planUtrs(voucher, wanted);
    if (!plan.ok) {
      setError(plan.error);
      return;
    }
    setBusy(true);
    setError('');
    try {
      const token = await auth.currentUser?.getIdToken();
      if (!token) throw new Error('Your session has expired. Please sign in again.');
      const response = await fetch('/api/bank-balance/voucher-utrs', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        // Only what changed: a UTR someone else entered meanwhile is not written over with an old one.
        body: JSON.stringify({ voucherId: voucher.id, utrs: plan.changes.map((change) => ({ lineId: change.lineId, utrNumber: change.to })) }),
      });
      const data = (await response.json().catch(() => ({}))) as { saved?: number; error?: unknown };
      if (!response.ok) throw new Error(typeof data.error === 'string' ? data.error : 'The UTR numbers could not be saved. Please try again.');
      toast({ title: 'UTR numbers saved', description: `${data.saved ?? plan.changes.length} of ${lines.length} on ${voucher.voucherNo}.` });
      onSaved();
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'The UTR numbers could not be saved. Please try again.');
      setBusy(false);
    }
  };

  return (
    <Dialog open onOpenChange={(open) => { if (!open && !busy) onClose(); }}>
      <DialogContent size="lg" className="hr-mobile-dialog gap-4">
        <DialogHeader className="hr-dialog-header pr-8">
          <DialogTitle>UTR numbers for {voucher.voucherNo}</DialogTitle>
          <DialogDescription>From the bank statement or the transfer confirmation. A blank one is left as it is.</DialogDescription>
        </DialogHeader>
        <form
          id="voucher-utrs"
          className="hr-dialog-body min-h-0 space-y-3 overflow-y-auto"
          onSubmit={(event) => {
            event.preventDefault();
            void save();
          }}
        >
          {lines.map((line, index) => (
            <label key={line.lineId} className="grid grid-cols-1 items-center gap-1.5 sm:grid-cols-[minmax(0,1fr)_8rem_15rem] sm:gap-3">
              <span className="min-w-0 break-words text-sm font-medium">
                {index + 1}. {line.partyName || '—'}
              </span>
              <span className="text-sm tabular-nums text-muted-foreground sm:text-right">{formatInr(line.amount)}</span>
              <Input
                aria-label={`UTR number for ${line.partyName || `payee ${index + 1}`}`}
                placeholder="UTR number"
                className="font-mono uppercase placeholder:normal-case"
                value={utrs[line.lineId] || ''}
                autoComplete="off"
                disabled={busy}
                onChange={(event) => {
                  setError('');
                  setUtrs((prev) => ({ ...prev, [line.lineId]: event.target.value }));
                }}
              />
            </label>
          ))}
          {error && (
            <p role="alert" className="text-sm text-destructive">
              {error}
            </p>
          )}
        </form>
        <DialogFooter className="hr-dialog-footer gap-2 sm:gap-0">
          <Button type="button" variant="outline" onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          <Button type="submit" form="voucher-utrs" disabled={busy || !changed}>
            {busy ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Save className="mr-2 h-4 w-4" />}
            Save
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
