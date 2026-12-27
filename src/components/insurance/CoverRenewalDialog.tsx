'use client';

import { useState } from 'react';
import { collection, doc, runTransaction, Timestamp, updateDoc } from 'firebase/firestore';
import { differenceInCalendarDays, startOfDay } from 'date-fns';
import { ExternalLink, Loader2 } from 'lucide-react';
import { db } from '@/lib/firebase';
import { useAuth } from '@/components/auth/AuthProvider';
import { useToast } from '@/hooks/use-toast';
import { actorFromUser, withUpdateAudit } from '@/lib/audit-fields';
import type { InsurancePolicy, PolicyRenewal } from '@/lib/types';
import {
  coverEndDate,
  coverPeriodFrequency,
  coverPeriodYears,
  dayKey,
  formatDay,
  formatInr,
  MAX_COVER_YEARS,
  nextCoverPeriod,
  normalisePolicyNo,
  PAYMENT_MODES,
  personalNextDue,
  toDate,
} from '@/lib/insurance';
import { completeTasksForDue, findDuplicatePolicy, logInsurance, PERSONAL_POLICIES, uploadInsuranceFiles } from '@/lib/insurance-service';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Textarea } from '@/components/ui/textarea';
import { DateField, PendingFiles } from '@/components/insurance/insurance-ui';

interface CoverRenewalDialogProps {
  isOpen: boolean;
  onOpenChange: (isOpen: boolean) => void;
  policy: InsurancePolicy;
  onSuccess: () => void;
  /** A recorded renewal to correct — its payment details and policy copy. Omitted to renew the policy. */
  renewal?: PolicyRenewal | null;
}

/**
 * Renew renewable cover (health, motor) for its next period, or correct a recorded renewal.
 *
 * A renewal buys a new policy period: it can come with a new policy number, sum insured and premium,
 * all of which become the policy's own, and the renewal falls due again when the new period ends.
 * Like a premium payment, the write is a transaction on the due date, so two people renewing the
 * same policy cannot both move it on, and the renewal's open task is closed once it is in.
 */
export function CoverRenewalDialog({ isOpen, onOpenChange, policy, onSuccess, renewal }: CoverRenewalDialogProps) {
  const [isSaving, setIsSaving] = useState(false);
  return (
    <Dialog open={isOpen} onOpenChange={(open) => !isSaving && onOpenChange(open)}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-xl">
        {/* Mounted only while open, so every opening starts from the policy as it is now. */}
        <RenewalForm
          policy={policy}
          renewal={renewal ?? null}
          onOpenChange={onOpenChange}
          onSuccess={onSuccess}
          isSaving={isSaving}
          setIsSaving={setIsSaving}
        />
      </DialogContent>
    </Dialog>
  );
}

/** What the fields start from: the recorded renewal being corrected, or the period after the current one. */
function startValues(policy: InsurancePolicy, renewal: PolicyRenewal | null) {
  if (renewal) {
    return {
      expiry: null, from: undefined, years: 1, until: undefined, policyNo: '', sumInsured: '',
      amount: String(renewal.amount ?? ''),
      paymentDate: toDate(renewal.paymentDate) ?? undefined,
      paymentMode: renewal.paymentType || '',
      referenceNo: renewal.referenceNo || '',
      remarks: renewal.remarks || '',
    };
  }
  const expiry = personalNextDue(policy);
  const years = coverPeriodYears(policy);
  const today = startOfDay(new Date());
  const next = expiry ? nextCoverPeriod(expiry, years) : { from: today, until: coverEndDate(today, years, 0) ?? undefined };
  return {
    expiry,
    from: next.from as Date | undefined,
    years,
    until: next.until as Date | undefined,
    policyNo: policy.policy_no || '',
    sumInsured: String(policy.sum_insured ?? ''),
    amount: String(policy.premium || ''),
    paymentDate: new Date() as Date | undefined,
    paymentMode: policy.auto_debit ? 'Auto Debit' : '',
    referenceNo: '',
    remarks: '',
  };
}

interface RenewalFormProps {
  policy: InsurancePolicy;
  renewal: PolicyRenewal | null;
  onOpenChange: (isOpen: boolean) => void;
  onSuccess: () => void;
  isSaving: boolean;
  setIsSaving: (saving: boolean) => void;
}

function RenewalForm({ policy, renewal, onOpenChange, onSuccess, isSaving, setIsSaving }: RenewalFormProps) {
  const { toast } = useToast();
  const { user } = useAuth();
  const [start] = useState(() => startValues(policy, renewal));

  const isEdit = !!renewal;
  /** The expiry being renewed — what the policy was waiting on when the dialog opened. */
  const expiry = start.expiry;
  const [from, setFrom] = useState<Date | undefined>(start.from);
  const [years, setYears] = useState(start.years);
  const [until, setUntil] = useState<Date | undefined>(start.until);
  const [policyNo, setPolicyNo] = useState(start.policyNo);
  const [sumInsured, setSumInsured] = useState(start.sumInsured);
  const [amount, setAmount] = useState(start.amount);
  const [paymentDate, setPaymentDate] = useState<Date | undefined>(start.paymentDate);
  const [paymentMode, setPaymentMode] = useState(start.paymentMode);
  const [referenceNo, setReferenceNo] = useState(start.referenceNo);
  const [remarks, setRemarks] = useState(start.remarks);
  const [copy, setCopy] = useState<File[]>([]);

  const redate = (start: Date | undefined, y: number) => {
    if (start) setUntil(coverEndDate(start, y, 0) ?? undefined);
  };

  /** Days without cover between the old expiry and the new start — a break the insurer may treat as a fresh policy. */
  const gapDays = !isEdit && expiry && from ? differenceInCalendarDays(from, expiry) - 1 : 0;

  const handleSave = async () => {
    const actor = actorFromUser(user);
    const paid = Number(amount);
    if (!paymentDate || !paymentMode || !Number.isFinite(paid) || paid <= 0) {
      toast({ title: 'Missing details', description: 'Enter the premium paid, payment date and payment mode.', variant: 'destructive' });
      return;
    }
    if (paymentDate > new Date()) {
      toast({ title: 'Check the date', description: 'The payment date cannot be in the future.', variant: 'destructive' });
      return;
    }
    if (!user || !actor) {
      toast({ title: 'Not signed in', description: 'Sign in again to record the renewal.', variant: 'destructive' });
      return;
    }

    if (isEdit && renewal) {
      setIsSaving(true);
      try {
        const [file] = copy.length ? await uploadInsuranceFiles(`insurance-renewals/${policy.id}`, copy) : [];
        await updateDoc(doc(db, PERSONAL_POLICIES, policy.id, 'renewals', renewal.id), {
          amount: paid,
          paymentDate: Timestamp.fromDate(paymentDate),
          receiptDate: Timestamp.fromDate(paymentDate),
          paymentType: paymentMode,
          referenceNo: referenceNo.trim() || null,
          remarks: remarks.trim(),
          ...(file ? { renewalCopyUrl: file.url } : {}),
          ...withUpdateAudit(actor),
        });
        toast({ title: 'Renewal updated', description: 'The renewal details have been saved.' });
        onSuccess();
        onOpenChange(false);
      } catch (error) {
        console.error('Error updating renewal:', error);
        toast({ title: 'Error', description: 'Failed to update the renewal.', variant: 'destructive' });
      } finally {
        setIsSaving(false);
      }
      return;
    }

    const sum = Number(sumInsured);
    const newNo = policyNo.trim();
    if (!from || !until || !newNo || !Number.isFinite(sum) || sum < 0) {
      toast({ title: 'Missing details', description: 'Enter the new policy period, policy number and sum insured.', variant: 'destructive' });
      return;
    }
    if (until <= from) {
      toast({ title: 'Check the period', description: 'The new period must end after it starts.', variant: 'destructive' });
      return;
    }
    if (expiry && startOfDay(from) <= startOfDay(expiry)) {
      toast({ title: 'Check the period', description: `The new period must start after the current one ends on ${formatDay(expiry)}.`, variant: 'destructive' });
      return;
    }

    setIsSaving(true);
    try {
      if (normalisePolicyNo(newNo) !== normalisePolicyNo(policy.policy_no || '')) {
        const duplicate = await findDuplicatePolicy(PERSONAL_POLICIES, newNo, policy.insurance_company, policy.id);
        if (duplicate) {
          toast({ title: 'Policy number in use', description: `${newNo} is already recorded with ${policy.insurance_company}.`, variant: 'destructive' });
          return;
        }
      }

      const [file] = copy.length ? await uploadInsuranceFiles(`insurance-renewals/${policy.id}`, copy) : [];
      const policyRef = doc(db, PERSONAL_POLICIES, policy.id);
      await runTransaction(db, async (tx) => {
        const fresh = await tx.get(policyRef);
        if (!fresh.exists()) throw new Error('ALREADY_RECORDED');
        const freshDue = personalNextDue(fresh.data() as InsurancePolicy);
        if ((expiry ? dayKey(expiry) : null) !== (freshDue ? dayKey(freshDue) : null)) throw new Error('ALREADY_RECORDED');

        const record: Omit<PolicyRenewal, 'id'> = {
          policyId: policy.id,
          renewalDate: Timestamp.now(),
          paymentDate: Timestamp.fromDate(paymentDate),
          receiptDate: Timestamp.fromDate(paymentDate),
          paymentType: paymentMode,
          remarks: remarks.trim(),
          renewalCopyUrl: file?.url ?? null,
          renewedBy: user.id,
          renewedByName: user.name ?? null,
          instalmentDueDate: expiry ? Timestamp.fromDate(expiry) : null,
          amount: paid,
          referenceNo: referenceNo.trim() || null,
          periodFrom: Timestamp.fromDate(from),
          periodTo: Timestamp.fromDate(until),
          policyNo: newNo,
          sumInsured: sum,
        };
        tx.set(doc(collection(db, PERSONAL_POLICIES, policy.id, 'renewals')), record);
        tx.update(policyRef, {
          cover_type: 'renewal',
          cover_from: Timestamp.fromDate(from),
          cover_until: Timestamp.fromDate(until),
          due_date: Timestamp.fromDate(until),
          payment_type: coverPeriodFrequency(years),
          premium: paid,
          sum_insured: sum,
          policy_no: newNo,
          last_renewed_at: Timestamp.now(),
          last_payment_type: paymentMode,
          ...withUpdateAudit(actor),
        });
      });

      if (expiry) {
        await completeTasksForDue(policy.id, expiry, user, `Renewed for ${formatDay(from)} – ${formatDay(until)}; premium ${formatInr(paid)} paid on ${formatDay(paymentDate)} (${paymentMode}).`)
          .catch((e) => console.warn('Renewal saved, but its task could not be closed:', e));
      }

      await logInsurance(user, 'Renew Personal Policy', { id: policy.id, ref: newNo }, {
        insuredPerson: policy.insured_person, category: policy.policy_category, coverFrom: formatDay(from), coverUntil: formatDay(until), premium: paid,
      });
      toast({ title: 'Policy renewed', description: `Covered until ${formatDay(until)}. The next renewal is due then.` });
      onSuccess();
      onOpenChange(false);
    } catch (error) {
      const already = error instanceof Error && error.message === 'ALREADY_RECORDED';
      const refused = (error as { code?: string })?.code === 'permission-denied';
      console.error('Error renewing policy:', error);
      toast({
        title: already ? 'Already renewed' : refused ? 'Not allowed' : 'Error',
        description: already ? 'Someone has already renewed this policy. Refresh to see the latest.'
          : refused ? 'Your role may not change this policy\'s cover period. Ask somebody who may edit personal policies to renew it.'
          : 'Failed to record the renewal.',
        variant: 'destructive',
      });
    } finally {
      setIsSaving(false);
    }
  };

  const periodText = renewal
    ? toDate(renewal.periodFrom) && toDate(renewal.periodTo)
      ? `${formatDay(renewal.periodFrom)} – ${formatDay(renewal.periodTo)}`
      : `renewal due ${formatDay(renewal.instalmentDueDate ?? renewal.paymentDate)}`
    : null;

  return (
    <>
      <DialogHeader>
        <DialogTitle>{isEdit ? 'Edit Renewal' : 'Renew Policy'}</DialogTitle>
        <DialogDescription>
          {policy.policy_no} · {policy.insured_person}
          {isEdit ? ` · ${periodText}` : expiry ? ` · current cover ends ${formatDay(expiry)}` : ''}
        </DialogDescription>
      </DialogHeader>
      <div className="grid grid-cols-1 gap-4 py-2 md:grid-cols-2">
        {!isEdit && (
          <>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-3 md:col-span-2">
              <div className="space-y-2">
                <Label>New Period From</Label>
                <DateField value={from} onChange={(d) => { setFrom(d); redate(d, years); }} disabled={isSaving} />
              </div>
              <div className="space-y-2">
                <Label>Policy Period</Label>
                <Select value={String(years)} onValueChange={(v) => { const y = Number(v); setYears(y); redate(from, y); }} disabled={isSaving}>
                  <SelectTrigger aria-label="Policy period"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    {Array.from({ length: MAX_COVER_YEARS }, (_, i) => i + 1).map((y) => (
                      <SelectItem key={y} value={String(y)}>{y === 1 ? '1 Year' : `${y} Years`}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-2">
                <Label>New Period Until</Label>
                <DateField value={until} onChange={setUntil} disabled={isSaving} />
              </div>
              {gapDays > 0 && (
                <p className="text-xs text-amber-600 sm:col-span-3">
                  No cover for {gapDays} day{gapDays === 1 ? '' : 's'} between the old expiry and the new start — the insurer may treat
                  this as a break in continuity.
                </p>
              )}
            </div>
            <div className="space-y-2">
              <Label htmlFor="renew-policy-no">Policy No. for the New Period</Label>
              <Input id="renew-policy-no" value={policyNo} onChange={(e) => setPolicyNo(e.target.value)} disabled={isSaving} autoComplete="off" />
            </div>
            <div className="space-y-2">
              <Label htmlFor="renew-sum">Sum Insured (₹)</Label>
              <Input id="renew-sum" type="number" inputMode="decimal" min={0} value={sumInsured} onChange={(e) => setSumInsured(e.target.value)} disabled={isSaving} />
            </div>
          </>
        )}
        <div className="space-y-2">
          <Label htmlFor="renew-amount">Premium Paid (₹)</Label>
          <Input id="renew-amount" type="number" inputMode="decimal" min={0} value={amount} onChange={(e) => setAmount(e.target.value)} disabled={isSaving} />
        </div>
        <div className="space-y-2">
          <Label>Payment Mode</Label>
          <Select value={paymentMode} onValueChange={setPaymentMode} disabled={isSaving}>
            <SelectTrigger aria-label="Payment mode"><SelectValue placeholder="Select payment mode" /></SelectTrigger>
            <SelectContent>{PAYMENT_MODES.map((m) => <SelectItem key={m} value={m}>{m}</SelectItem>)}</SelectContent>
          </Select>
        </div>
        <div className="space-y-2">
          <Label>Date of Payment</Label>
          <DateField value={paymentDate} onChange={setPaymentDate} disabled={isSaving} toYear={new Date().getFullYear()} />
        </div>
        <div className="space-y-2">
          <Label htmlFor="renew-ref">Transaction / Receipt No.</Label>
          <Input id="renew-ref" value={referenceNo} onChange={(e) => setReferenceNo(e.target.value)} disabled={isSaving} autoComplete="off" />
        </div>
        <div className="space-y-2 md:col-span-2">
          <Label htmlFor="renew-copy">Renewed Policy Copy</Label>
          <Input
            id="renew-copy"
            type="file"
            onChange={(e) => { setCopy(Array.from(e.target.files ?? []).slice(0, 1)); e.target.value = ''; }}
            disabled={isSaving}
          />
          <PendingFiles files={copy} onRemove={() => setCopy([])} />
          {renewal?.renewalCopyUrl && (
            <p className="text-xs text-muted-foreground">
              <a href={renewal.renewalCopyUrl} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-primary hover:underline">
                Current copy <ExternalLink className="h-3 w-3" />
              </a>
              {' '}— choose a file to replace it.
            </p>
          )}
        </div>
        <div className="space-y-2 md:col-span-2">
          <Label htmlFor="renew-remarks">Remarks</Label>
          <Textarea id="renew-remarks" rows={2} value={remarks} onChange={(e) => setRemarks(e.target.value)} disabled={isSaving} />
        </div>
      </div>
      <DialogFooter>
        <Button type="button" variant="outline" onClick={() => onOpenChange(false)} disabled={isSaving}>Cancel</Button>
        <Button type="button" onClick={handleSave} disabled={isSaving}>
          {isSaving && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
          {isEdit ? 'Save Changes' : 'Renew Policy'}
        </Button>
      </DialogFooter>
    </>
  );
}
