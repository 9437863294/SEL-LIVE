'use client';

import { useState } from 'react';
import { doc, Timestamp, updateDoc } from 'firebase/firestore';
import { db } from '@/lib/firebase';
import { useAuth } from '@/components/auth/AuthProvider';
import { useToast } from '@/hooks/use-toast';
import { actorFromUser, withUpdateAudit } from '@/lib/audit-fields';
import { daysUntil, formatDay, toDate } from '@/lib/insurance';
import { licenceExpiry } from '@/lib/insurance-licences';
import { completeTasksForDue, LICENCES, logInsurance, uploadInsuranceFiles } from '@/lib/insurance-service';
import type { Attachment, InsuranceLicence, LicenceApplication } from '@/lib/types';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { FormDialog } from '@/components/shared/form-dialog';
import { AttachmentList, DateField, PendingFiles } from '@/components/insurance/insurance-ui';

/**
 * Record that a licence's renewal has been applied for, or correct what was recorded. The licence
 * then reads Renewal Applied and stops being chased, until the renewed licence itself is recorded.
 * Mounted only while open.
 */
export function LicenceApplicationDialog({ licence, onClose, onSaved }: { licence: InsuranceLicence; onClose: () => void; onSaved: () => void }) {
  const { toast } = useToast();
  const { user } = useAuth();
  const existing = licence.application ?? null;
  const expiry = licenceExpiry(licence);

  const [isSaving, setIsSaving] = useState(false);
  const [appliedOn, setAppliedOn] = useState<Date | undefined>(() => toDate(existing?.applied_on) ?? new Date());
  const [applicationNo, setApplicationNo] = useState(existing?.application_no ?? '');
  const [fee, setFee] = useState(existing?.fee != null ? String(existing.fee) : '');
  const [remarks, setRemarks] = useState(existing?.remarks ?? '');
  const [documents, setDocuments] = useState<Attachment[]>(existing?.documents ?? []);
  const [files, setFiles] = useState<File[]>([]);

  const late = !!appliedOn && !!expiry && daysUntil(appliedOn, expiry) > 0;

  const save = async () => {
    const actor = actorFromUser(user);
    const fail = (description: string) => { toast({ title: 'Check the details', description, variant: 'destructive' }); };
    if (!user || !actor) return fail('Sign in again to save.');
    if (!appliedOn) return fail('Enter the date the renewal was applied for.');
    if (appliedOn > new Date()) return fail('The application date cannot be in the future.');
    const paid = fee.trim() === '' ? null : Number(fee);
    if (paid !== null && (!Number.isFinite(paid) || paid < 0)) return fail('The fee must be a positive amount.');

    setIsSaving(true);
    try {
      const uploaded = files.length ? await uploadInsuranceFiles(`insurance-licences/${licence.id}/application`, files) : [];
      const application: LicenceApplication = {
        applied_on: Timestamp.fromDate(appliedOn),
        application_no: applicationNo.trim() || null,
        fee: paid,
        remarks: remarks.trim() || null,
        documents: [...documents, ...uploaded],
        recordedBy: actor.userId,
        recordedByName: actor.userName ?? null,
        recordedAt: Timestamp.now(),
      };
      await updateDoc(doc(db, LICENCES, licence.id), { application, ...withUpdateAudit(actor) });
      // Applied for in time: the renewal is with the authority, and nobody is left to chase.
      if (expiry && !late) {
        await completeTasksForDue(licence.id, expiry, user, `Renewal applied for on ${formatDay(appliedOn)}.`, 'licence')
          .catch((e) => console.warn('Application saved, but its task could not be closed:', e));
      }
      await logInsurance(user, existing ? 'Update Licence Application' : 'Apply for Licence Renewal', { id: licence.id, ref: licence.licence_no }, {
        type: licence.licence_type, for: licence.scope_name, appliedOn: formatDay(appliedOn), applicationNo: application.application_no,
      });
      toast({ title: 'Application recorded', description: `${licence.licence_type} for ${licence.scope_name}: applied on ${formatDay(appliedOn)}.` });
      onSaved();
      onClose();
    } catch (error) {
      console.error('Error saving licence application:', error);
      toast({ title: 'Error', description: 'Failed to save the application.', variant: 'destructive' });
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <FormDialog
      open
      onOpenChange={(o) => { if (!o) onClose(); }}
      size="md"
      title={existing ? 'Edit Renewal Application' : 'Record Renewal Application'}
      description={`${licence.licence_type} · ${licence.scope_name}${expiry ? ` · valid until ${formatDay(expiry)}` : ''}`}
      onSubmit={save}
      submitting={isSaving}
      submitLabel="Save Application"
    >
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <div className="space-y-2">
          <Label>Applied On</Label>
          <DateField value={appliedOn} onChange={setAppliedOn} disabled={isSaving} maxDate={new Date()} />
        </div>
        <div className="space-y-2">
          <Label htmlFor="licence-app-no">Application No.</Label>
          <Input id="licence-app-no" value={applicationNo} onChange={(e) => setApplicationNo(e.target.value)} disabled={isSaving} autoComplete="off" />
        </div>
        {late && (
          <p className="text-xs text-amber-600 sm:col-span-2">
            Applied after the licence ran out on {formatDay(expiry)}, so it stays Expired until the renewed licence is recorded.
          </p>
        )}
        <div className="space-y-2">
          <Label htmlFor="licence-app-fee">Fee Paid (₹)</Label>
          <Input id="licence-app-fee" type="number" inputMode="decimal" min={0} value={fee} onChange={(e) => setFee(e.target.value)} disabled={isSaving} />
        </div>
        <div className="space-y-2 sm:col-span-2">
          <Label htmlFor="licence-app-files">Application Documents</Label>
          {documents.length > 0 && <AttachmentList attachments={documents} onRemove={(i) => setDocuments((d) => d.filter((_, j) => j !== i))} />}
          <Input
            id="licence-app-files"
            type="file"
            multiple
            onChange={(e) => { const picked = Array.from(e.target.files ?? []); setFiles((f) => [...f, ...picked]); e.target.value = ''; }}
            disabled={isSaving}
          />
          <PendingFiles files={files} onRemove={(i) => setFiles((f) => f.filter((_, j) => j !== i))} />
        </div>
        <div className="space-y-2 sm:col-span-2">
          <Label htmlFor="licence-app-remarks">Remarks</Label>
          <Textarea id="licence-app-remarks" rows={2} value={remarks} onChange={(e) => setRemarks(e.target.value)} disabled={isSaving} />
        </div>
      </div>
    </FormDialog>
  );
}
