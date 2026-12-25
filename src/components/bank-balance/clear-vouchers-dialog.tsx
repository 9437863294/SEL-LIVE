'use client';

/**
 * Ticks off several vouchers against a bank statement: one clearing date, any number of vouchers.
 * Each is cleared in its own transaction, so one that cannot be (cancelled meanwhile, say) stays in
 * the list with the reason and does not hold back the rest.
 */

import { useMemo, useState } from 'react';
import { CheckCircle2, Loader2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { clearVoucher } from '@/components/bank-balance/clear-voucher';
import { useToast } from '@/hooks/use-toast';
import { formatDay, formatInr } from '@/lib/bank-balance-ledger';
import { voucherTotal, type BankPaymentVoucher } from '@/lib/bank-payments';
import { clearProblem } from '@/lib/bank-voucher';
import { cn } from '@/lib/utils';

export function ClearVouchersDialog({
  vouchers,
  accounts,
  account: startAccount,
  today,
  by,
  onCleared,
  onClose,
}: {
  /** Issued and not yet cleared, whatever their date. */
  vouchers: BankPaymentVoucher[];
  /** The accounts to choose between, by id and name. */
  accounts: ReadonlyArray<{ id: string; name: string }>;
  /** The account chosen on the register, or 'all'. */
  account: string;
  /** yyyy-MM-dd */
  today: string;
  by: { id?: string; name?: string } | null | undefined;
  /** After each voucher that was cleared. */
  onCleared: (voucher: BankPaymentVoucher, clearedOn: string) => void;
  /** `changed` when at least one was cleared, so the register is read again. */
  onClose: (changed: boolean) => void;
}) {
  const { toast } = useToast();
  const [account, setAccount] = useState(startAccount);
  const [clearedOn, setClearedOn] = useState(today);
  const [ticked, setTicked] = useState<ReadonlySet<string>>(new Set());
  const [cleared, setCleared] = useState<ReadonlySet<string>>(new Set());
  const [failed, setFailed] = useState<Record<string, string>>({});
  /** How many are done of those being saved, or null. */
  const [progress, setProgress] = useState<{ done: number; of: number } | null>(null);
  const busy = progress !== null;

  const accountName = useMemo(() => new Map(accounts.map((entry) => [entry.id, entry.name])), [accounts]);
  const open = useMemo(() => vouchers.filter((v) => !cleared.has(v.id)), [vouchers, cleared]);
  const usedAccounts = accounts.filter((entry) => open.some((v) => v.accountId === entry.id));
  const listed = open
    .filter((v) => account === 'all' || v.accountId === account)
    .sort((a, b) => a.instrumentDate.localeCompare(b.instrumentDate) || a.voucherNo.localeCompare(b.voucherNo));
  // A voucher dated after the clearing date cannot have been paid by then.
  const possible = listed.filter((v) => !clearProblem(v, clearedOn, today));
  const later = listed.length - possible.length;
  const chosen = possible.filter((v) => ticked.has(v.id));
  const chosenTotal = voucherTotal(chosen.map((v) => v.total));

  const toggle = (id: string, on: boolean) =>
    setTicked((prev) => {
      const next = new Set(prev);
      if (on) next.add(id);
      else next.delete(id);
      return next;
    });

  const save = async () => {
    if (busy || !chosen.length) return;
    const day = clearedOn;
    const problems: Record<string, string> = {};
    let missing = 0;
    let done = 0;
    setFailed({});
    setProgress({ done: 0, of: chosen.length });
    for (const voucher of chosen) {
      try {
        const result = await clearVoucher(voucher.id, day, by);
        missing += result.missing;
        done += 1;
        setCleared((prev) => new Set(prev).add(voucher.id));
        onCleared(voucher, day);
      } catch (error) {
        problems[voucher.id] = error instanceof Error ? error.message : 'It could not be saved. Please try again.';
      }
      setProgress((prev) => (prev ? { ...prev, done: prev.done + 1 } : prev));
    }
    setProgress(null);
    const failures = Object.keys(problems).length;
    toast({
      title: failures ? (done ? 'Some were not cleared' : 'Not cleared') : 'Cleared',
      description: [
        done ? `${done} voucher${done === 1 ? '' : 's'} marked cleared on ${formatDay(day)}.` : '',
        failures ? `${failures} could not be; the reason is beside each.` : '',
        missing ? `${missing} bank entr${missing === 1 ? 'y was' : 'ies were'} missing and could not be stamped.` : '',
      ]
        .filter(Boolean)
        .join(' '),
      ...(failures ? { variant: 'destructive' as const } : {}),
    });
    if (failures) {
      setFailed(problems);
      setTicked(new Set(Object.keys(problems)));
    } else onClose(true);
  };

  const allTicked = possible.length > 0 && chosen.length === possible.length;

  return (
    <Dialog open onOpenChange={(isOpen) => { if (!isOpen && !busy) onClose(cleared.size > 0); }}>
      <DialogContent size="xl" className="hr-mobile-dialog gap-4">
        <DialogHeader className="hr-dialog-header pr-8">
          <DialogTitle>Clear vouchers</DialogTitle>
          <DialogDescription>Tick what the bank statement shows as paid on this date.</DialogDescription>
        </DialogHeader>
        <div className="hr-dialog-body flex min-h-0 flex-col gap-3 overflow-y-auto">
          <div className="grid grid-cols-2 gap-3 sm:max-w-md">
            <div className="min-w-0 space-y-1.5">
              <Label htmlFor="clear-several-date">Cleared on</Label>
              <Input id="clear-several-date" type="date" value={clearedOn} max={today} disabled={busy} onChange={(event) => setClearedOn(event.target.value)} />
            </div>
            <div className="min-w-0 space-y-1.5">
              <Label htmlFor="clear-several-account">Account</Label>
              <Select value={account} onValueChange={setAccount} disabled={busy}>
                <SelectTrigger id="clear-several-account" className="min-w-0 text-left [&>span]:truncate">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All accounts</SelectItem>
                  {usedAccounts.map((entry) => (
                    <SelectItem key={entry.id} value={entry.id}>
                      {entry.name}
                    </SelectItem>
                  ))}
                  {account !== 'all' && !usedAccounts.some((entry) => entry.id === account) && <SelectItem value={account}>{accountName.get(account) ?? 'This account'}</SelectItem>}
                </SelectContent>
              </Select>
            </div>
          </div>

          {possible.length === 0 ? (
            <p className="rounded-lg border py-10 text-center text-sm text-muted-foreground">
              {!clearedOn ? 'Choose the clearing date.' : later ? `Nothing here is dated on or before ${formatDay(clearedOn)}.` : 'Nothing is waiting to be cleared.'}
            </p>
          ) : (
            <div className="rounded-lg border">
              <label className="flex cursor-pointer items-center gap-3 border-b bg-muted/50 px-3 py-2 text-sm font-medium">
                <Checkbox
                  checked={allTicked ? true : chosen.length ? 'indeterminate' : false}
                  disabled={busy}
                  onCheckedChange={() => setTicked(allTicked ? new Set() : new Set(possible.map((v) => v.id)))}
                />
                All {possible.length}
              </label>
              <ul className="divide-y">
                {possible.map((voucher) => {
                  const payees = voucher.lines || [];
                  return (
                    <li key={voucher.id}>
                      <label className="grid cursor-pointer grid-cols-[1rem_minmax(0,1fr)_auto] items-center gap-x-3 gap-y-0.5 px-3 py-2 text-sm hover:bg-muted/40 sm:grid-cols-[1rem_minmax(0,1fr)_8.5rem_9rem_6.5rem_8.5rem]">
                        <Checkbox checked={ticked.has(voucher.id)} disabled={busy} onCheckedChange={(value) => toggle(voucher.id, value === true)} />
                        <span className="min-w-0 truncate font-medium" title={payees.map((line) => line.partyName).join(', ')}>
                          {payees[0]?.partyName || '—'}
                          {payees.length > 1 ? ` + ${payees.length - 1} more` : ''}
                        </span>
                        <span className="text-right font-semibold tabular-nums sm:order-last">{formatInr(voucher.total)}</span>
                        <span className="col-start-2 whitespace-nowrap font-mono text-xs text-muted-foreground sm:col-start-auto">{voucher.voucherNo}</span>
                        <span className="col-start-2 truncate text-xs text-muted-foreground sm:col-start-auto" title={`${voucher.mode} ${voucher.instrumentNo}`}>
                          {voucher.mode} <span className="font-mono">{voucher.instrumentNo}</span>
                        </span>
                        <span className="col-start-2 whitespace-nowrap text-xs text-muted-foreground sm:col-start-auto">{formatDay(voucher.instrumentDate)}</span>
                        {failed[voucher.id] && (
                          <span role="alert" className="col-start-2 col-end-[-1] text-xs text-destructive sm:order-last">
                            {failed[voucher.id]}
                          </span>
                        )}
                      </label>
                    </li>
                  );
                })}
              </ul>
            </div>
          )}
          {possible.length > 0 && later > 0 && (
            <p className="text-xs text-muted-foreground">
              {later} more {later === 1 ? 'is' : 'are'} dated after {formatDay(clearedOn)}.
            </p>
          )}
        </div>
        <DialogFooter className="hr-dialog-footer gap-2 sm:items-center sm:gap-0">
          <span className={cn('col-span-2 text-sm tabular-nums text-muted-foreground sm:mr-auto', chosen.length && 'text-foreground')} aria-live="polite">
            {progress ? `Saving ${Math.min(progress.done + 1, progress.of)} of ${progress.of}…` : `${chosen.length} ticked · ${formatInr(chosenTotal)}`}
          </span>
          <Button type="button" variant="outline" onClick={() => onClose(cleared.size > 0)} disabled={busy}>
            Close
          </Button>
          <Button type="button" onClick={() => void save()} disabled={busy || !chosen.length}>
            {busy ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <CheckCircle2 className="mr-2 h-4 w-4" />}
            Mark cleared
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
