'use client';

import { useEffect, useMemo, useState } from 'react';
import { collection, doc, getDocs, query, runTransaction, Timestamp, where } from 'firebase/firestore';
import { addDays, differenceInCalendarDays, startOfDay } from 'date-fns';
import { Loader2 } from 'lucide-react';
import { db } from '@/lib/firebase';
import { useAuth } from '@/components/auth/AuthProvider';
import { useToast } from '@/hooks/use-toast';
import { actorFromUser, withUpdateAudit } from '@/lib/audit-fields';
import type { InsuranceCompany, ProjectInsurancePolicy } from '@/lib/types';
import { coverEndDate, dayKey, formatDay, formatInr, normalisePolicyNo, PAYMENT_MODES, projectPeriodMonths, toDate } from '@/lib/insurance';
import { completeTasksForDue, findDuplicatePolicy, logInsurance, PROJECT_POLICIES, uploadInsuranceFiles } from '@/lib/insurance-service';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Textarea } from '@/components/ui/textarea';
import { DateField, PendingFiles } from '@/components/insurance/insurance-ui';

interface ProjectRenewalDialogProps {
  isOpen: boolean;
  onOpenChange: (isOpen: boolean) => void;
  policy: ProjectInsurancePolicy;
  onSuccess: () => void;
}

/**
 * Renew a project policy for a new period.
 *
 * The outgoing period is archived to the policy's history and the policy document takes the new
 * period's terms. A renewal also puts the policy back to Active — a policy stored as Expired used to
 * stay Expired after renewal — and closes the task raised for the expiry it answers. The insurer can
 * change at renewal, as it often does when cover is re-quoted. The history entry also keeps what was
 * bought and how it was paid, so the period after it can show its own premium and receipt.
 */
export function ProjectRenewalDialog({ isOpen, onOpenChange, policy, onSuccess }: ProjectRenewalDialogProps) {
  const { toast } = useToast();
  const { user } = useAuth();
  const [isSaving, setIsSaving] = useState(false);
  const [companies, setCompanies] = useState<string[]>([]);
  const [renewalCopy, setRenewalCopy] = useState<File[]>([]);

  const oldEnd = toDate(policy.insured_until);
  const [policyNo, setPolicyNo] = useState('');
  const [company, setCompany] = useState('');
  const [premium, setPremium] = useState('');
  const [sumInsured, setSumInsured] = useState('');
  const [startDate, setStartDate] = useState<Date | undefined>();
  const [years, setYears] = useState('1');
  const [months, setMonths] = useState('0');
  const [paymentDate, setPaymentDate] = useState<Date | undefined>();
  const [paymentMode, setPaymentMode] = useState('');
  const [referenceNo, setReferenceNo] = useState('');
  const [remarks, setRemarks] = useState('');

  useEffect(() => {
    if (!isOpen) return;
    setPolicyNo(policy.policy_no);
    setCompany(policy.insurance_company);
    setPremium(String(policy.premium ?? ''));
    setSumInsured(String(policy.sum_insured ?? ''));
    setStartDate(oldEnd ? addDays(oldEnd, 1) : new Date());
    // Older rows carry no period of their own; it is worked back from their dates.
    const period = projectPeriodMonths(policy);
    setYears(String(Math.floor(period / 12)));
    setMonths(String(period % 12));
    setPaymentDate(undefined);
    setPaymentMode('');
    setReferenceNo('');
    setRemarks('');
    setRenewalCopy([]);
    getDocs(query(collection(db, 'insuranceCompanies'), where('status', '==', 'Active')))
      .then((snap) => setCompanies(snap.docs.map((d) => (d.data() as InsuranceCompany).name).sort()))
      .catch(() => setCompanies([]));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen, policy.id]);

  const y = Number(years) || 0;
  const m = Number(months) || 0;
  const newEnd = useMemo(() => (startDate ? coverEndDate(startDate, y, m) ?? undefined : undefined), [startDate, y, m]);
  const companyOptions = company && !companies.includes(company) ? [company, ...companies] : companies;
  /** Days without cover between the old end and the new start. */
  const gapDays = oldEnd && startDate ? differenceInCalendarDays(startDate, oldEnd) - 1 : 0;

  const handleSave = async () => {
    const actor = actorFromUser(user);
    const prem = Number(premium);
    const sum = Number(sumInsured);
    if (!user || !actor) {
      toast({ title: 'Not signed in', description: 'Sign in again to renew.', variant: 'destructive' });
      return;
    }
    if (!policyNo.trim() || !company || !startDate || !newEnd || !Number.isFinite(prem) || prem < 0 || !Number.isFinite(sum) || sum < 0 || m > 11) {
      toast({ title: 'Missing details', description: 'Enter the policy number, insurer, premium, sum insured and a period (months 0–11).', variant: 'destructive' });
      return;
    }
    if (oldEnd && startOfDay(startDate) <= startOfDay(oldEnd)) {
      toast({ title: 'Check the period', description: `The new period must start after the current one ends on ${formatDay(oldEnd)}.`, variant: 'destructive' });
      return;
    }
    if (!!paymentDate !== !!paymentMode) {
      toast({ title: 'Check the payment', description: 'Enter both the payment date and the payment mode, or leave both blank.', variant: 'destructive' });
      return;
    }
    if (paymentDate && paymentDate > new Date()) {
      toast({ title: 'Check the date', description: 'The payment date cannot be in the future.', variant: 'destructive' });
      return;
    }

    setIsSaving(true);
    try {
      const newNo = policyNo.trim();
      if (normalisePolicyNo(newNo) !== normalisePolicyNo(policy.policy_no || '') || company !== policy.insurance_company) {
        if (await findDuplicatePolicy(PROJECT_POLICIES, newNo, company, policy.id)) {
          toast({ title: 'Policy number in use', description: `${newNo} is already recorded with ${company}.`, variant: 'destructive' });
          return;
        }
      }
      const [copy] = renewalCopy.length ? await uploadInsuranceFiles(`project-renewals/${policy.id}`, renewalCopy) : [];
      const policyRef = doc(db, PROJECT_POLICIES, policy.id);

      await runTransaction(db, async (tx) => {
        const fresh = await tx.get(policyRef);
        const freshEnd = toDate(fresh.data()?.insured_until);
        if (!fresh.exists() || (oldEnd && freshEnd && dayKey(freshEnd) !== dayKey(oldEnd))) throw new Error('ALREADY_RENEWED');

        // What is archived and kept is the policy as it is stored now, not as this page last read it:
        // a premium corrected or a document added meanwhile would otherwise be lost.
        const now = fresh.data() as ProjectInsurancePolicy;
        tx.set(doc(collection(db, PROJECT_POLICIES, policy.id, 'history')), {
          renewalDate: Timestamp.now(),
          renewedBy: user.id,
          renewedByName: user.name ?? null,
          policyNo: now.policy_no ?? null,
          insuranceCompany: now.insurance_company ?? null,
          premium: now.premium ?? null,
          sumInsured: now.sum_insured ?? null,
          startDate: now.insurance_start_date ?? null,
          endDate: now.insured_until ?? null,
          renewalCopyUrl: copy?.url ?? null,
          newPolicyNo: newNo,
          newInsuranceCompany: company,
          newPremium: prem,
          newSumInsured: sum,
          newStartDate: Timestamp.fromDate(startDate),
          newEndDate: Timestamp.fromDate(newEnd),
          paymentDate: paymentDate ? Timestamp.fromDate(paymentDate) : null,
          paymentMode: paymentMode || null,
          referenceNo: referenceNo.trim() || null,
          remarks: remarks.trim() || null,
        });
        tx.update(policyRef, {
          policy_no: newNo,
          insurance_company: company,
          premium: prem,
          sum_insured: sum,
          insurance_start_date: Timestamp.fromDate(startDate),
          insured_until: Timestamp.fromDate(newEnd),
          tenure_years: y,
          tenure_months: m,
          status: 'Active',
          ...(copy ? { attachments: [...(now.attachments ?? []), { name: `Renewal ${formatDay(startDate)} — ${copy.name}`, url: copy.url }] } : {}),
          ...withUpdateAudit(actor),
        });
      });

      if (oldEnd) {
        await completeTasksForDue(policy.id, oldEnd, user, `Renewed to ${formatDay(newEnd)} at ${formatInr(prem)}.`)
          .catch((e) => console.warn('Renewal saved, but its task could not be closed:', e));
      }
      await logInsurance(user, 'Renew Project Policy', { id: policy.id, ref: newNo }, {
        asset: policy.assetName, category: policy.policy_category, insurer: company, premium: prem, previousPremium: policy.premium ?? null,
        coverFrom: formatDay(startDate), coverUntil: formatDay(newEnd),
      });

      toast({ title: 'Policy renewed', description: `Cover now runs to ${formatDay(newEnd)}.` });
      onSuccess();
      onOpenChange(false);
    } catch (error) {
      const already = error instanceof Error && error.message === 'ALREADY_RENEWED';
      console.error('Error renewing policy:', error);
      toast({
        title: already ? 'Already renewed' : 'Error',
        description: already ? 'Someone has renewed this policy meanwhile. Refresh to see the latest.' : 'Failed to renew the policy.',
        variant: 'destructive',
      });
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <Dialog open={isOpen} onOpenChange={(open) => !isSaving && onOpenChange(open)}>
      <DialogContent size="md" className="overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Renew Project Policy</DialogTitle>
          <DialogDescription>
            {policy.assetName} · {policy.policy_category} · current cover ends {formatDay(oldEnd)}
          </DialogDescription>
        </DialogHeader>
        <div className="grid grid-cols-1 gap-4 py-2 sm:grid-cols-2">
          <div className="space-y-2">
            <Label htmlFor="renew-no">New Policy No.</Label>
            <Input id="renew-no" value={policyNo} onChange={(e) => setPolicyNo(e.target.value)} disabled={isSaving} />
          </div>
          <div className="space-y-2">
            <Label>Insurer</Label>
            <Select value={company} onValueChange={setCompany} disabled={isSaving}>
              <SelectTrigger aria-label="Insurer" className="text-left [&>span]:truncate"><SelectValue placeholder="Select insurer" /></SelectTrigger>
              <SelectContent>{companyOptions.map((c) => <SelectItem key={c} value={c}>{c}</SelectItem>)}</SelectContent>
            </Select>
          </div>
          <div className="space-y-2">
            <Label htmlFor="renew-premium">Premium (₹)</Label>
            <Input id="renew-premium" type="number" inputMode="decimal" min={0} value={premium} onChange={(e) => setPremium(e.target.value)} disabled={isSaving} />
            {Number(premium) > 0 && policy.premium > 0 && Number(premium) !== policy.premium && (
              <p className="text-xs text-muted-foreground">
                {Number(premium) > policy.premium ? '+' : ''}
                {(((Number(premium) - policy.premium) / policy.premium) * 100).toFixed(1)}% vs {formatInr(policy.premium)}
              </p>
            )}
          </div>
          <div className="space-y-2">
            <Label htmlFor="renew-sum">Sum Insured (₹)</Label>
            <Input id="renew-sum" type="number" inputMode="decimal" min={0} value={sumInsured} onChange={(e) => setSumInsured(e.target.value)} disabled={isSaving} />
          </div>
          <div className="space-y-2">
            <Label>New Start Date</Label>
            <DateField value={startDate} onChange={setStartDate} disabled={isSaving} />
          </div>
          <div className="flex items-end gap-2">
            <div className="flex-1 space-y-2">
              <Label htmlFor="renew-years">Years</Label>
              <Input id="renew-years" type="number" inputMode="numeric" min={0} value={years} onChange={(e) => setYears(e.target.value)} disabled={isSaving} />
            </div>
            <div className="flex-1 space-y-2">
              <Label htmlFor="renew-months">Months</Label>
              <Input id="renew-months" type="number" inputMode="numeric" min={0} max={11} value={months} onChange={(e) => setMonths(e.target.value)} disabled={isSaving} />
            </div>
          </div>
          <div className="space-y-2 sm:col-span-2">
            <Label>Cover Until</Label>
            <Input value={newEnd ? formatDay(newEnd) : '—'} readOnly className="bg-muted/40" />
            {gapDays > 0 && (
              <p className="text-xs text-amber-600">
                No cover for {gapDays} day{gapDays === 1 ? '' : 's'} between the old end date and the new start.
              </p>
            )}
          </div>
          <div className="space-y-2">
            <Label>Payment Date</Label>
            <DateField value={paymentDate} onChange={setPaymentDate} disabled={isSaving} toYear={new Date().getFullYear()} />
          </div>
          <div className="space-y-2">
            <Label>Payment Mode</Label>
            <Select value={paymentMode} onValueChange={setPaymentMode} disabled={isSaving}>
              <SelectTrigger aria-label="Payment mode"><SelectValue placeholder="Select payment mode" /></SelectTrigger>
              <SelectContent>{PAYMENT_MODES.map((mode) => <SelectItem key={mode} value={mode}>{mode}</SelectItem>)}</SelectContent>
            </Select>
          </div>
          <div className="space-y-2 sm:col-span-2">
            <Label htmlFor="renew-ref">Transaction / Receipt No.</Label>
            <Input id="renew-ref" value={referenceNo} onChange={(e) => setReferenceNo(e.target.value)} disabled={isSaving} autoComplete="off" />
          </div>
          <div className="space-y-2 sm:col-span-2">
            <Label htmlFor="renew-copy">Renewed Policy Copy</Label>
            <Input id="renew-copy" type="file" onChange={(e) => { setRenewalCopy(Array.from(e.target.files ?? []).slice(0, 1)); e.target.value = ''; }} disabled={isSaving} />
            <PendingFiles files={renewalCopy} onRemove={() => setRenewalCopy([])} />
          </div>
          <div className="space-y-2 sm:col-span-2">
            <Label htmlFor="renew-remarks">Remarks</Label>
            <Textarea id="renew-remarks" rows={2} value={remarks} onChange={(e) => setRemarks(e.target.value)} disabled={isSaving} />
          </div>
        </div>
        <DialogFooter>
          <Button type="button" variant="outline" onClick={() => onOpenChange(false)} disabled={isSaving}>Cancel</Button>
          <Button type="button" onClick={handleSave} disabled={isSaving}>
            {isSaving && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
            Save Renewal
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
