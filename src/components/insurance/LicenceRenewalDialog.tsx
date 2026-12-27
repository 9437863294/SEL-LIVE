'use client';

import { useState } from 'react';
import { collection, doc, getDocs, runTransaction, Timestamp } from 'firebase/firestore';
import { differenceInCalendarDays, differenceInCalendarMonths, startOfDay } from 'date-fns';
import { db } from '@/lib/firebase';
import { useAuth } from '@/components/auth/AuthProvider';
import { useToast } from '@/hooks/use-toast';
import { actorFromUser, withUpdateAudit } from '@/lib/audit-fields';
import { dayKey, formatDay, formatInr, PAYMENT_MODES, toDate } from '@/lib/insurance';
import { appliedInTime, duplicateLicence, licenceExpiry, nextValidity, validityEnd } from '@/lib/insurance-licences';
import { completeTasksForDue, LICENCES, logInsurance, uploadInsuranceFiles } from '@/lib/insurance-service';
import type { InsuranceLicence, LicenceRenewal } from '@/lib/types';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Textarea } from '@/components/ui/textarea';
import { FormDialog } from '@/components/shared/form-dialog';
import { DateField, PendingFiles } from '@/components/insurance/insurance-ui';

interface Props {
  licence: InsuranceLicence;
  /** Usual validity of this type, used when the last period's own length is not known. */
  usualMonths: number;
  onClose: () => void;
  onSaved: () => void;
}

/** Months in the period the licence is on now: a five-year consent is offered five years again. */
function lastPeriodMonths(licence: InsuranceLicence): number | null {
  const from = toDate(licence.valid_from);
  const until = licenceExpiry(licence);
  if (!from || !until || until <= from) return null;
  return Math.max(1, differenceInCalendarMonths(new Date(until.getFullYear(), until.getMonth(), until.getDate() + 1), from));
}

const amountOf = (text: string) => (text.trim() === '' ? null : Number(text));

/**
 * Record a renewed licence: its new number, validity and strength, what was paid, and the
 * certificate. The outgoing period goes to the licence's history, the application it was renewed on
 * is closed with it, and the open renewal task is completed. Mounted only while open, so it always
 * starts from the licence as it is now.
 */
export function LicenceRenewalDialog({ licence, usualMonths, onClose, onSaved }: Props) {
  const { toast } = useToast();
  const { user } = useAuth();
  const expiry = licenceExpiry(licence);
  const application = licence.application ?? null;
  const [start] = useState(() => {
    const months = lastPeriodMonths(licence) ?? usualMonths;
    return { months, ...nextValidity(expiry, months) };
  });

  const [isSaving, setIsSaving] = useState(false);
  const [licenceNo, setLicenceNo] = useState(licence.licence_no);
  const [from, setFrom] = useState<Date | undefined>(start.from);
  const [months, setMonths] = useState(String(start.months));
  const [until, setUntil] = useState<Date | undefined>(start.until);
  const [workers, setWorkers] = useState(licence.workers_permitted != null ? String(licence.workers_permitted) : '');
  const [fee, setFee] = useState(application?.fee != null ? String(application.fee) : licence.licence_fee != null ? String(licence.licence_fee) : '');
  const [paymentDate, setPaymentDate] = useState<Date | undefined>();
  const [paymentMode, setPaymentMode] = useState('');
  const [referenceNo, setReferenceNo] = useState('');
  const [remarks, setRemarks] = useState('');
  const [certificate, setCertificate] = useState<File[]>([]);

  const redate = (date: Date | undefined, text: string) => {
    const n = Number(text);
    if (date && Number.isInteger(n) && n > 0) setUntil(validityEnd(date, n));
  };

  const gapDays = expiry && from ? differenceInCalendarDays(from, expiry) - 1 : 0;

  const save = async () => {
    const actor = actorFromUser(user);
    const fail = (description: string) => { toast({ title: 'Check the details', description, variant: 'destructive' }); };
    if (!user || !actor) return fail('Sign in again to record the renewal.');
    const newNo = licenceNo.trim();
    if (!newNo) return fail('Enter the licence number on the renewed licence.');
    if (!from || !until) return fail('Enter when the renewed licence is valid from and until.');
    if (until <= from) return fail('The licence must be valid until a day after it starts.');
    if (expiry && startOfDay(from) <= startOfDay(expiry)) return fail(`The new period must start after the current one ends on ${formatDay(expiry)}.`);
    const strength = amountOf(workers);
    if (strength !== null && (!Number.isInteger(strength) || strength < 0)) return fail('Workers permitted must be a whole number.');
    const paid = amountOf(fee);
    if (paid !== null && (!Number.isFinite(paid) || paid < 0)) return fail('The fee must be a positive amount.');
    if (!!paymentDate !== !!paymentMode) return fail('Enter both the payment date and the payment mode, or leave both blank.');
    if (paymentDate && paymentDate > new Date()) return fail('The payment date cannot be in the future.');

    setIsSaving(true);
    try {
      const others = await getDocs(collection(db, LICENCES));
      const twin = duplicateLicence(others.docs.map((d) => ({ id: d.id, ...d.data() } as InsuranceLicence)), newNo, licence.licence_type, licence.id);
      if (twin) { fail(`${newNo} is already recorded for ${twin.scope_name}.`); return; }

      const [copy] = certificate.length ? await uploadInsuranceFiles(`insurance-licences/${licence.id}/renewals`, certificate) : [];
      const ref = doc(db, LICENCES, licence.id);
      await runTransaction(db, async (tx) => {
        const fresh = await tx.get(ref);
        const freshExpiry = fresh.exists() ? licenceExpiry(fresh.data() as InsuranceLicence) : null;
        if (!fresh.exists() || (expiry ? dayKey(expiry) : null) !== (freshExpiry ? dayKey(freshExpiry) : null)) throw new Error('ALREADY_RENEWED');

        // What is archived and kept is the licence as it is stored now, not as this page last read it.
        const now = fresh.data() as InsuranceLicence;
        const entry: Omit<LicenceRenewal, 'id'> = {
          renewalDate: Timestamp.now(),
          renewedBy: user.id,
          renewedByName: user.name ?? null,
          licenceNo: now.licence_no,
          validFrom: now.valid_from ?? null,
          validUntil: now.valid_until ?? null,
          workersPermitted: now.workers_permitted ?? null,
          fee: now.licence_fee ?? null,
          newLicenceNo: newNo,
          newValidFrom: Timestamp.fromDate(from),
          newValidUntil: Timestamp.fromDate(until),
          newWorkersPermitted: strength,
          newFee: paid,
          paymentDate: paymentDate ? Timestamp.fromDate(paymentDate) : null,
          paymentMode: paymentMode || null,
          referenceNo: referenceNo.trim() || null,
          appliedOn: now.application?.applied_on ?? null,
          applicationNo: now.application?.application_no ?? null,
          remarks: remarks.trim() || null,
          certificateUrl: copy?.url ?? null,
        };
        tx.set(doc(collection(db, LICENCES, licence.id, 'renewals')), entry);
        tx.update(ref, {
          licence_no: newNo,
          valid_from: Timestamp.fromDate(from),
          valid_until: Timestamp.fromDate(until),
          workers_permitted: strength,
          licence_fee: paid,
          status: 'Active',
          application: null,
          ...(copy ? { attachments: [...(now.attachments ?? []), { name: `Renewal ${formatDay(from)} — ${copy.name}`, url: copy.url }] } : {}),
          ...withUpdateAudit(actor),
        });
      });

      if (expiry) {
        await completeTasksForDue(licence.id, expiry, user, `Renewed until ${formatDay(until)}.`, 'licence')
          .catch((e) => console.warn('Renewal saved, but its task could not be closed:', e));
      }
      await logInsurance(user, 'Renew Licence', { id: licence.id, ref: newNo }, {
        type: licence.licence_type, for: licence.scope_name, validFrom: formatDay(from), validUntil: formatDay(until), workersPermitted: strength, fee: paid,
      });
      toast({ title: 'Licence renewed', description: `${licence.licence_type} is now valid until ${formatDay(until)}.` });
      onSaved();
      onClose();
    } catch (error) {
      const already = error instanceof Error && error.message === 'ALREADY_RENEWED';
      console.error('Error renewing licence:', error);
      toast({
        title: already ? 'Already renewed' : 'Error',
        description: already ? 'Someone has renewed or changed this licence meanwhile. Refresh to see the latest.' : 'Failed to record the renewal.',
        variant: 'destructive',
      });
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <FormDialog
      open
      onOpenChange={(o) => { if (!o) onClose(); }}
      size="lg"
      title="Record Renewed Licence"
      description={`${licence.licence_type} · ${licence.scope_name}${expiry ? ` · ${expiry < startOfDay(new Date()) ? 'expired' : 'valid until'} ${formatDay(expiry)}` : ''}`}
      onSubmit={save}
      submitting={isSaving}
      submitLabel="Save Renewal"
    >
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <div className="space-y-2">
          <Label htmlFor="licence-renew-no">Licence No.</Label>
          <Input id="licence-renew-no" value={licenceNo} onChange={(e) => setLicenceNo(e.target.value)} disabled={isSaving} autoComplete="off" />
        </div>
        <div className="space-y-2">
          <Label htmlFor="licence-renew-workers">Workers Permitted</Label>
          <Input id="licence-renew-workers" type="number" inputMode="numeric" min={0} value={workers} onChange={(e) => setWorkers(e.target.value)} disabled={isSaving} />
        </div>
        <div className="grid grid-cols-1 gap-4 sm:col-span-2 sm:grid-cols-3">
          <div className="space-y-2">
            <Label>Valid From</Label>
            <DateField value={from} onChange={(d) => { setFrom(d); redate(d, months); }} disabled={isSaving} />
          </div>
          <div className="space-y-2">
            <Label htmlFor="licence-renew-months">Validity (months)</Label>
            <Input id="licence-renew-months" type="number" inputMode="numeric" min={1} value={months} onChange={(e) => { setMonths(e.target.value); redate(from, e.target.value); }} disabled={isSaving} />
          </div>
          <div className="space-y-2">
            <Label>Valid Until</Label>
            <DateField value={until} onChange={setUntil} disabled={isSaving} />
          </div>
          {gapDays > 0 && (
            <p className="text-xs text-amber-600 sm:col-span-3">
              {gapDays} day{gapDays === 1 ? '' : 's'} between the old expiry and the new start are not covered by either licence.
              {appliedInTime(licence) ? ' The renewal was applied for in time; check the start date on the certificate.' : ''}
            </p>
          )}
        </div>
        <div className="space-y-2">
          <Label htmlFor="licence-renew-fee">Renewal Fee (₹)</Label>
          <Input id="licence-renew-fee" type="number" inputMode="decimal" min={0} value={fee} onChange={(e) => setFee(e.target.value)} disabled={isSaving} />
          {licence.licence_fee != null && amountOf(fee) !== licence.licence_fee && (
            <p className="text-xs text-muted-foreground">Last time {formatInr(licence.licence_fee)}</p>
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
            <SelectContent>{PAYMENT_MODES.map((m) => <SelectItem key={m} value={m}>{m}</SelectItem>)}</SelectContent>
          </Select>
        </div>
        <div className="space-y-2">
          <Label htmlFor="licence-renew-ref">Challan / Receipt No.</Label>
          <Input id="licence-renew-ref" value={referenceNo} onChange={(e) => setReferenceNo(e.target.value)} disabled={isSaving} autoComplete="off" />
        </div>
        <div className="space-y-2 sm:col-span-2">
          <Label htmlFor="licence-renew-copy">Renewed Certificate</Label>
          <Input
            id="licence-renew-copy"
            type="file"
            onChange={(e) => { setCertificate(Array.from(e.target.files ?? []).slice(0, 1)); e.target.value = ''; }}
            disabled={isSaving}
          />
          <PendingFiles files={certificate} onRemove={() => setCertificate([])} />
        </div>
        <div className="space-y-2 sm:col-span-2">
          <Label htmlFor="licence-renew-remarks">Remarks</Label>
          <Textarea id="licence-renew-remarks" rows={2} value={remarks} onChange={(e) => setRemarks(e.target.value)} disabled={isSaving} />
        </div>
      </div>
    </FormDialog>
  );
}
