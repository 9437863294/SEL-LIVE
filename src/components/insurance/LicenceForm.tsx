'use client';

import { useEffect, useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import * as z from 'zod';
import { collection, doc, getDocs, query, setDoc, Timestamp, updateDoc, where } from 'firebase/firestore';
import { Loader2, Save } from 'lucide-react';
import { db } from '@/lib/firebase';
import { useAuth } from '@/components/auth/AuthProvider';
import { useCompanyProfile } from '@/hooks/use-company-profile';
import { useToast } from '@/hooks/use-toast';
import { actorFromUser, withCreateAudit, withUpdateAudit } from '@/lib/audit-fields';
import { dayKey, formatDay, toDate } from '@/lib/insurance';
import {
  applyBy,
  DEFAULT_LEAD_DAYS,
  DEPOSIT_STATUSES,
  duplicateLicence,
  LICENCE_LIFECYCLE,
  LICENCE_SCOPE_LABEL,
  LICENCE_SCOPES,
  MAX_LEAD_DAYS,
  validityEnd,
  workersOver,
  type LicenceTypeRules,
} from '@/lib/insurance-licences';
import { completeAllTasks, LICENCES, loadLicenceTypes, logInsurance, uploadInsuranceFiles } from '@/lib/insurance-service';
import { GST_STATES } from '@/lib/statutory';
import type { Attachment, InsuranceLicence, InsuredAsset, Project } from '@/lib/types';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Form, FormControl, FormDescription, FormField, FormItem, FormLabel, FormMessage } from '@/components/ui/form';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Switch } from '@/components/ui/switch';
import { Textarea } from '@/components/ui/textarea';
import { InfoTip } from '@/components/shared/info-tip';
import { PageHeader } from '@/components/shared/page-header';
import { AttachmentList, DateField, PendingFiles } from '@/components/insurance/insurance-ui';

const NONE = '__none__';
const STATES = Object.entries(GST_STATES).filter(([code]) => !['28', '97', '99'].includes(code)).map(([, name]) => name).sort();

const optionalAmount = (what: string) => z.union([z.literal(''), z.coerce.number().min(0, `${what} cannot be negative`)]);
const optionalCount = z.union([z.literal(''), z.coerce.number().int('Whole numbers only').min(0, 'Cannot be negative')]);

const schema = z
  .object({
    licence_type: z.string().min(1, 'Select the licence type'),
    licence_no: z.string().trim().min(1, 'Licence number is required'),
    held_by: z.string().trim().min(1, 'Enter who holds the licence'),
    scope_type: z.enum(LICENCE_SCOPES),
    scope_id: z.string(),
    authority: z.string().trim(),
    state: z.string(),
    principal_employer: z.string().trim(),
    work_order_no: z.string().trim(),
    status: z.enum(LICENCE_LIFECYCLE),
    issue_date: z.date().optional(),
    no_expiry: z.boolean(),
    valid_from: z.date().optional(),
    valid_until: z.date().optional(),
    renew_before_days: z.coerce.number().int('Whole days only').min(0, 'Cannot be negative').max(MAX_LEAD_DAYS, `At most ${MAX_LEAD_DAYS} days`),
    workers_permitted: optionalCount,
    workers_deployed: optionalCount,
    licence_fee: optionalAmount('The fee'),
    security_deposit: optionalAmount('The deposit'),
    deposit_status: z.string(),
    consultant_name: z.string().trim(),
    consultant_contact: z.string().trim(),
    remarks: z.string().trim(),
  })
  .superRefine((v, ctx) => {
    const issue = (path: string, message: string) => ctx.addIssue({ code: 'custom', path: [path], message });
    if (v.scope_type !== 'Company' && !v.scope_id) issue('scope_id', `Select the ${v.scope_type.toLowerCase()}`);
    if (!v.no_expiry) {
      if (!v.valid_from) issue('valid_from', 'Enter when the licence is valid from');
      if (!v.valid_until) issue('valid_until', 'Enter when the licence is valid until');
      if (v.valid_from && v.valid_until && v.valid_until <= v.valid_from) issue('valid_until', 'Must be after the start date');
    }
    if (v.issue_date && v.valid_until && !v.no_expiry && v.issue_date > v.valid_until) issue('issue_date', 'Issued after it ran out');
  });

type FormValues = z.infer<typeof schema>;

function valuesFrom(licence: InsuranceLicence | undefined, heldBy: string): FormValues {
  return {
    licence_type: licence?.licence_type ?? '',
    licence_no: licence?.licence_no ?? '',
    held_by: licence?.held_by ?? heldBy,
    scope_type: licence?.scope_type ?? 'Project',
    scope_id: licence?.scope_id ?? '',
    authority: licence?.authority ?? '',
    state: licence?.state ?? '',
    principal_employer: licence?.principal_employer ?? '',
    work_order_no: licence?.work_order_no ?? '',
    status: licence?.status ?? 'Active',
    issue_date: toDate(licence?.issue_date) ?? undefined,
    no_expiry: licence?.no_expiry ?? false,
    valid_from: toDate(licence?.valid_from) ?? undefined,
    valid_until: toDate(licence?.valid_until) ?? undefined,
    renew_before_days: licence?.renew_before_days ?? DEFAULT_LEAD_DAYS,
    workers_permitted: licence?.workers_permitted ?? '',
    workers_deployed: licence?.workers_deployed ?? '',
    licence_fee: licence?.licence_fee ?? '',
    security_deposit: licence?.security_deposit ?? '',
    deposit_status: licence?.deposit_status ?? '',
    consultant_name: licence?.consultant_name ?? '',
    consultant_contact: licence?.consultant_contact ?? '',
    remarks: licence?.remarks ?? '',
  };
}

/** A label with its explanation behind an (i). */
function Labelled({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex h-6 items-center gap-1.5 [.flex-col>&]:h-3.5">
      <FormLabel>{label}</FormLabel>
      <InfoTip label={`About ${label.toLowerCase()}`}>{children}</InfoTip>
    </div>
  );
}

/**
 * Add or edit a licence. The chosen type decides what is asked: worker numbers for a labour licence,
 * a deposit where one is paid, no dates for a registration that never runs out.
 */
export function LicenceForm({ licence }: { licence?: InsuranceLicence }) {
  const router = useRouter();
  const { toast } = useToast();
  const { user } = useAuth();
  const { profile } = useCompanyProfile();
  const isEdit = !!licence;

  const [types, setTypes] = useState<LicenceTypeRules[]>([]);
  const [projects, setProjects] = useState<Project[]>([]);
  const [properties, setProperties] = useState<InsuredAsset[]>([]);
  const [attachments, setAttachments] = useState<Attachment[]>(licence?.attachments ?? []);
  const [newFiles, setNewFiles] = useState<File[]>([]);
  const [isSaving, setIsSaving] = useState(false);

  const form = useForm<FormValues>({ resolver: zodResolver(schema), defaultValues: valuesFrom(licence, profile.legalName) });

  useEffect(() => {
    (async () => {
      try {
        const [t, p, a] = await Promise.all([
          loadLicenceTypes(),
          getDocs(collection(db, 'projects')),
          // The property list belongs to project insurance; without a right to it only projects are offered.
          getDocs(query(collection(db, 'insuredAssets'), where('type', '==', 'Property'))).catch(() => null),
        ]);
        setTypes(t.types.filter((x) => x.status === 'Active' || x.name === licence?.licence_type));
        setProjects(p.docs.map((d) => ({ id: d.id, ...d.data() } as Project)).filter((x) => x.status !== 'Inactive' || x.id === licence?.scope_id)
          .sort((x, y) => (x.projectName || '').localeCompare(y.projectName || '')));
        setProperties((a?.docs ?? []).map((d) => ({ id: d.id, ...d.data() } as InsuredAsset)).filter((x) => x.status !== 'Inactive' || x.id === licence?.scope_id)
          .sort((x, y) => x.name.localeCompare(y.name)));
      } catch (error) {
        console.error('Error loading licence masters:', error);
        toast({ title: 'Error', description: 'Could not load licence types and projects.', variant: 'destructive' });
      }
    })();
  }, [licence?.licence_type, licence?.scope_id, toast]);

  const typeName = form.watch('licence_type');
  const scopeType = form.watch('scope_type');
  const noExpiry = form.watch('no_expiry');
  const until = form.watch('valid_until');
  const lead = Number(form.watch('renew_before_days')) || 0;
  const permitted = form.watch('workers_permitted');
  const deployed = form.watch('workers_deployed');
  const rules = types.find((t) => t.name === typeName);
  // A figure already recorded stays editable when the type stops asking for it.
  const showWorkers = !!rules?.tracks_workers || permitted !== '' || deployed !== '';
  const showDeposit = !!rules?.tracks_deposit || form.watch('security_deposit') !== '';
  const over = workersOver({ workers_permitted: permitted === '' ? null : Number(permitted), workers_deployed: deployed === '' ? null : Number(deployed) });

  const typeNames = useMemo(() => {
    const names = types.map((t) => t.name);
    return typeName && !names.includes(typeName) ? [typeName, ...names] : names;
  }, [types, typeName]);
  const scopeOptions = useMemo(() => {
    const list = scopeType === 'Project' ? projects.map((p) => ({ id: p.id, name: p.projectName })) : properties.map((a) => ({ id: a.id, name: a.name }));
    // The place a licence was recorded for stays selectable after its master record is gone.
    return licence?.scope_id && licence.scope_type === scopeType && !list.some((o) => o.id === licence.scope_id)
      ? [{ id: licence.scope_id, name: licence.scope_name }, ...list] : list;
  }, [scopeType, projects, properties, licence]);

  /** What a type usually means for the rest of the form. Only a new licence is filled in; an edit keeps its own. */
  const chooseType = (name: string) => {
    const next = types.find((t) => t.name === name);
    const before = types.find((t) => t.name === form.getValues('licence_type'));
    form.setValue('licence_type', name, { shouldValidate: form.formState.isSubmitted });
    if (!next || isEdit) return;
    const authority = form.getValues('authority');
    if (!authority || authority === before?.authority) form.setValue('authority', next.authority);
    form.setValue('no_expiry', next.no_expiry);
    form.setValue('renew_before_days', next.lead_days);
    const from = form.getValues('valid_from');
    if (from && !next.no_expiry) form.setValue('valid_until', validityEnd(from, next.validity_months));
  };

  const onSubmit = async (data: FormValues) => {
    const actor = actorFromUser(user);
    if (!user || !actor) {
      toast({ title: 'Not signed in', description: 'Sign in again to save.', variant: 'destructive' });
      return;
    }
    const scope = data.scope_type === 'Company' ? { id: null, name: LICENCE_SCOPE_LABEL.Company } : scopeOptions.find((o) => o.id === data.scope_id);
    if (!scope) {
      form.setError('scope_id', { message: `Select the ${data.scope_type.toLowerCase()}` });
      return;
    }
    setIsSaving(true);
    try {
      const existing = await getDocs(collection(db, LICENCES));
      const twin = duplicateLicence(existing.docs.map((d) => ({ id: d.id, ...d.data() } as InsuranceLicence)), data.licence_no, data.licence_type, licence?.id);
      if (twin) {
        form.setError('licence_no', { message: `This number is already recorded for ${twin.scope_name}.` });
        return;
      }
      const ref = licence ? doc(db, LICENCES, licence.id) : doc(collection(db, LICENCES));
      const uploaded = newFiles.length ? await uploadInsuranceFiles(`insurance-licences/${ref.id}`, newFiles) : [];
      const ts = (d: Date | undefined) => (d ? Timestamp.fromDate(d) : null);
      const amount = (v: number | '') => (v === '' ? null : v);
      const record = {
        licence_type: data.licence_type,
        licence_no: data.licence_no,
        held_by: data.held_by,
        scope_type: data.scope_type,
        scope_id: scope.id,
        scope_name: scope.name,
        authority: data.authority,
        state: data.state,
        principal_employer: data.principal_employer,
        work_order_no: data.work_order_no,
        status: data.status,
        issue_date: ts(data.issue_date),
        no_expiry: data.no_expiry,
        valid_from: ts(data.valid_from),
        valid_until: data.no_expiry ? null : ts(data.valid_until),
        renew_before_days: data.renew_before_days,
        workers_permitted: amount(data.workers_permitted),
        workers_deployed: amount(data.workers_deployed),
        licence_fee: amount(data.licence_fee),
        security_deposit: amount(data.security_deposit),
        deposit_status: (data.deposit_status || null) as InsuranceLicence['deposit_status'],
        consultant_name: data.consultant_name,
        consultant_contact: data.consultant_contact,
        remarks: data.remarks,
        attachments: [...attachments, ...uploaded],
      };

      if (licence) {
        const oldUntil = licence.no_expiry ? null : toDate(licence.valid_until);
        const newUntil = data.no_expiry ? null : data.valid_until ?? null;
        await updateDoc(ref, { ...record, ...(answersApplication ? { application: null } : {}), ...withUpdateAudit(actor) });
        const moved = !!oldUntil && (!newUntil || dayKey(oldUntil) !== dayKey(newUntil));
        if (record.status !== 'Active' || moved) {
          const note = record.status !== 'Active' ? `Licence marked ${record.status}.` : newUntil ? `Validity corrected; it now runs to ${formatDay(newUntil)}.` : 'The licence does not expire any more.';
          await completeAllTasks(licence.id, user, note).catch((e) => console.warn('Licence saved, but its tasks could not be closed:', e));
        }
        toast({ title: 'Licence updated', description: answersApplication ? `${record.licence_no} has been saved and its renewal application closed.` : `${record.licence_no} has been saved.` });
      } else {
        await setDoc(ref, { ...record, application: null, ...withCreateAudit(actor) });
        toast({ title: 'Licence added', description: `${record.licence_no} is now being tracked.` });
      }
      await logInsurance(user, licence ? 'Update Licence' : 'Add Licence', { id: ref.id, ref: record.licence_no }, {
        type: record.licence_type, for: record.scope_name, status: record.status, validUntil: data.no_expiry ? 'No expiry' : formatDay(data.valid_until),
        workersPermitted: record.workers_permitted,
      });
      router.push(`/insurance/licences/${ref.id}`);
    } catch (error) {
      console.error('Error saving licence:', error);
      toast({ title: 'Error', description: 'Failed to save the licence.', variant: 'destructive' });
    } finally {
      setIsSaving(false);
    }
  };

  // A later expiry typed here is the renewal the application asked for. Left on the licence, the
  // application would keep it reading Renewal Applied through the whole of its next period.
  const recordedUntil = licence && !licence.no_expiry ? toDate(licence.valid_until) : null;
  const answersApplication = !!licence?.application && (noExpiry || (!!until && !!recordedUntil && dayKey(until) > dayKey(recordedUntil)));

  const submit = form.handleSubmit(onSubmit);
  const applyFrom = until && !noExpiry ? applyBy({ valid_until: until, renew_before_days: lead }) : null;

  return (
    <div className="w-full space-y-4">
      <PageHeader
        title={isEdit ? 'Edit Licence' : 'Add Licence'}
        backHref={licence ? `/insurance/licences/${licence.id}` : '/insurance/licences'}
        backLabel={licence ? 'Back to licence' : 'Back to licences'}
        actions={
          <Button type="button" onClick={submit} disabled={isSaving}>
            {isSaving ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Save className="mr-2 h-4 w-4" />}
            {isEdit ? 'Save Changes' : 'Save Licence'}
          </Button>
        }
      />
      <Form {...form}>
        <form onSubmit={submit} className="space-y-4">
          <Card>
            <CardHeader><CardTitle>Licence Details</CardTitle></CardHeader>
            <CardContent className="grid grid-cols-1 gap-5 md:grid-cols-2 lg:grid-cols-3">
              <FormField control={form.control} name="licence_type" render={({ field }) => (
                <FormItem>
                  <FormLabel>Licence Type</FormLabel>
                  <Select onValueChange={chooseType} value={field.value}>
                    <FormControl><SelectTrigger className="text-left [&>span]:truncate"><SelectValue placeholder="Labour licence, Fire NOC…" /></SelectTrigger></FormControl>
                    <SelectContent>{typeNames.map((n) => <SelectItem key={n} value={n}>{n}</SelectItem>)}</SelectContent>
                  </Select>
                  <FormMessage />
                </FormItem>
              )} />
              <FormField control={form.control} name="licence_no" render={({ field }) => (
                <FormItem><FormLabel>Licence / Registration No.</FormLabel><FormControl><Input {...field} autoComplete="off" /></FormControl><FormMessage /></FormItem>
              )} />
              <FormField control={form.control} name="held_by" render={({ field }) => (
                <FormItem>
                  <Labelled label="Held By">
                    The company named on the licence. For a contractor&apos;s own licence that you keep track of, enter the contractor.
                  </Labelled>
                  <FormControl><Input {...field} /></FormControl>
                  <FormMessage />
                </FormItem>
              )} />
              <FormField control={form.control} name="scope_type" render={({ field }) => (
                <FormItem>
                  <FormLabel>Applies To</FormLabel>
                  <Select onValueChange={(v) => { field.onChange(v); form.setValue('scope_id', ''); }} value={field.value}>
                    <FormControl><SelectTrigger><SelectValue /></SelectTrigger></FormControl>
                    <SelectContent>{LICENCE_SCOPES.map((s) => <SelectItem key={s} value={s}>{LICENCE_SCOPE_LABEL[s]}</SelectItem>)}</SelectContent>
                  </Select>
                  <FormMessage />
                </FormItem>
              )} />
              {scopeType !== 'Company' && (
                <FormField control={form.control} name="scope_id" render={({ field }) => (
                  <FormItem>
                    <FormLabel>{scopeType}</FormLabel>
                    <Select onValueChange={field.onChange} value={field.value}>
                      <FormControl><SelectTrigger className="text-left [&>span]:truncate"><SelectValue placeholder={`Select a ${scopeType.toLowerCase()}`} /></SelectTrigger></FormControl>
                      <SelectContent>{scopeOptions.map((o) => <SelectItem key={o.id} value={o.id}>{o.name}</SelectItem>)}</SelectContent>
                    </Select>
                    {scopeType === 'Property' && scopeOptions.length === 0 && <FormDescription>Add properties under Settings → Projects &amp; Properties.</FormDescription>}
                    <FormMessage />
                  </FormItem>
                )} />
              )}
              <FormField control={form.control} name="state" render={({ field }) => (
                <FormItem>
                  <FormLabel>State</FormLabel>
                  <Select onValueChange={(v) => field.onChange(v === NONE ? '' : v)} value={field.value || NONE}>
                    <FormControl><SelectTrigger><SelectValue /></SelectTrigger></FormControl>
                    <SelectContent>
                      <SelectItem value={NONE}>Not specified</SelectItem>
                      {STATES.map((s) => <SelectItem key={s} value={s}>{s}</SelectItem>)}
                    </SelectContent>
                  </Select>
                  <FormMessage />
                </FormItem>
              )} />
              <FormField control={form.control} name="authority" render={({ field }) => (
                <FormItem><FormLabel>Issuing Authority</FormLabel><FormControl><Input {...field} /></FormControl><FormMessage /></FormItem>
              )} />
              <FormField control={form.control} name="principal_employer" render={({ field }) => (
                <FormItem>
                  <Labelled label="Principal Employer">The client the workers are engaged for, as named on a labour licence.</Labelled>
                  <FormControl><Input {...field} /></FormControl>
                  <FormMessage />
                </FormItem>
              )} />
              <FormField control={form.control} name="work_order_no" render={({ field }) => (
                <FormItem><FormLabel>Work Order / Contract No.</FormLabel><FormControl><Input {...field} /></FormControl><FormMessage /></FormItem>
              )} />
              <FormField control={form.control} name="status" render={({ field }) => (
                <FormItem>
                  <Labelled label="Status">
                    Renewal Due and Expired are worked out from the dates. Choose Surrendered, Not Required or Closed to stop tracking the licence.
                  </Labelled>
                  <Select onValueChange={field.onChange} value={field.value}>
                    <FormControl><SelectTrigger><SelectValue /></SelectTrigger></FormControl>
                    <SelectContent>{LICENCE_LIFECYCLE.map((s) => <SelectItem key={s} value={s}>{s}</SelectItem>)}</SelectContent>
                  </Select>
                  <FormMessage />
                </FormItem>
              )} />
            </CardContent>
          </Card>

          <Card>
            <CardHeader><CardTitle>Validity</CardTitle></CardHeader>
            <CardContent className="grid grid-cols-1 items-start gap-5 md:grid-cols-2 lg:grid-cols-3">
              <FormField control={form.control} name="issue_date" render={({ field }) => (
                <FormItem className="flex flex-col"><FormLabel>Issue Date</FormLabel><DateField value={field.value} onChange={field.onChange} /><FormMessage /></FormItem>
              )} />
              <FormField control={form.control} name="valid_from" render={({ field }) => (
                <FormItem className="flex flex-col">
                  <FormLabel>Valid From</FormLabel>
                  <DateField
                    value={field.value}
                    onChange={(d) => { field.onChange(d); if (d && !form.getValues('no_expiry')) form.setValue('valid_until', validityEnd(d, rules?.validity_months ?? 12), { shouldValidate: form.formState.isSubmitted }); }}
                  />
                  <FormMessage />
                </FormItem>
              )} />
              {!noExpiry && (
                <FormField control={form.control} name="valid_until" render={({ field }) => (
                  <FormItem className="flex flex-col">
                    <Labelled label="Valid Until">
                      Filled in from the start date and this type&apos;s usual validity. Change it to the date printed on the certificate.
                    </Labelled>
                    <DateField value={field.value} onChange={field.onChange} />
                    <FormMessage />
                  </FormItem>
                )} />
              )}
              {!noExpiry && (
                <FormField control={form.control} name="renew_before_days" render={({ field }) => (
                  <FormItem>
                    <Labelled label="Apply Before Expiry (days)">
                      How long before expiry the renewal should be applied for. From that day the licence reads Renewal Due and a task is raised.
                    </Labelled>
                    <FormControl><Input type="number" inputMode="numeric" min={0} max={MAX_LEAD_DAYS} {...field} /></FormControl>
                    {applyFrom && <FormDescription>Apply from {formatDay(applyFrom)}.</FormDescription>}
                    <FormMessage />
                  </FormItem>
                )} />
              )}
              <FormField control={form.control} name="no_expiry" render={({ field }) => (
                <FormItem className="flex flex-row items-center justify-between gap-3 rounded-lg border p-3 md:mt-7">
                  <FormLabel>Does Not Expire</FormLabel>
                  <FormControl><Switch checked={field.value} onCheckedChange={field.onChange} /></FormControl>
                </FormItem>
              )} />
            </CardContent>
          </Card>

          {answersApplication && (
            <div className="rounded-xl border border-amber-200 bg-amber-50/60 px-4 py-3 text-sm text-amber-800">
              Saving these dates closes the renewal application of {formatDay(licence?.application?.applied_on)}. To keep the old period in the licence&apos;s history, go back and use Record Renewal instead.
            </div>
          )}

          <Card>
            <CardHeader><CardTitle>{showWorkers ? 'Workers & Fees' : 'Fees & Contact'}</CardTitle></CardHeader>
            <CardContent className="grid grid-cols-1 items-start gap-5 md:grid-cols-2 lg:grid-cols-3">
              {showWorkers && (
                <FormField control={form.control} name="workers_permitted" render={({ field }) => (
                  <FormItem><FormLabel>Workers Permitted</FormLabel><FormControl><Input type="number" inputMode="numeric" min={0} {...field} /></FormControl><FormMessage /></FormItem>
                )} />
              )}
              {showWorkers && (
                <FormField control={form.control} name="workers_deployed" render={({ field }) => (
                  <FormItem>
                    <Labelled label="Workers Deployed">Workers on site under this licence now. The register warns when it passes the number permitted.</Labelled>
                    <FormControl><Input type="number" inputMode="numeric" min={0} {...field} /></FormControl>
                    {over > 0 && <p className="text-xs font-medium text-destructive">{over} more than the licence permits.</p>}
                    <FormMessage />
                  </FormItem>
                )} />
              )}
              <FormField control={form.control} name="licence_fee" render={({ field }) => (
                <FormItem><FormLabel>Licence Fee (₹)</FormLabel><FormControl><Input type="number" inputMode="decimal" min={0} {...field} /></FormControl><FormMessage /></FormItem>
              )} />
              {showDeposit && (
                <FormField control={form.control} name="security_deposit" render={({ field }) => (
                  <FormItem><FormLabel>Security Deposit (₹)</FormLabel><FormControl><Input type="number" inputMode="decimal" min={0} {...field} /></FormControl><FormMessage /></FormItem>
                )} />
              )}
              {showDeposit && (
                <FormField control={form.control} name="deposit_status" render={({ field }) => (
                  <FormItem>
                    <Labelled label="Deposit Status">A deposit is counted as recoverable until it is marked Refunded, even after the licence is surrendered.</Labelled>
                    <Select onValueChange={(v) => field.onChange(v === NONE ? '' : v)} value={field.value || NONE}>
                      <FormControl><SelectTrigger><SelectValue /></SelectTrigger></FormControl>
                      <SelectContent>
                        <SelectItem value={NONE}>Not specified</SelectItem>
                        {DEPOSIT_STATUSES.map((s) => <SelectItem key={s} value={s}>{s}</SelectItem>)}
                      </SelectContent>
                    </Select>
                    <FormMessage />
                  </FormItem>
                )} />
              )}
              <FormField control={form.control} name="consultant_name" render={({ field }) => (
                <FormItem><FormLabel>Consultant / Agent</FormLabel><FormControl><Input {...field} /></FormControl><FormMessage /></FormItem>
              )} />
              <FormField control={form.control} name="consultant_contact" render={({ field }) => (
                <FormItem><FormLabel>Consultant Contact</FormLabel><FormControl><Input {...field} inputMode="tel" /></FormControl><FormMessage /></FormItem>
              )} />
              <FormField control={form.control} name="remarks" render={({ field }) => (
                <FormItem className="md:col-span-2 lg:col-span-3"><FormLabel>Remarks</FormLabel><FormControl><Textarea rows={2} {...field} /></FormControl><FormMessage /></FormItem>
              )} />
            </CardContent>
          </Card>

          <Card>
            <CardHeader><CardTitle>Documents</CardTitle></CardHeader>
            <CardContent className="space-y-3">
              {isEdit && <AttachmentList attachments={attachments} onRemove={(i) => setAttachments((a) => a.filter((_, j) => j !== i))} />}
              <Input
                type="file"
                multiple
                aria-label="Upload documents"
                onChange={(e) => { const picked = Array.from(e.target.files ?? []); setNewFiles((f) => [...f, ...picked]); e.target.value = ''; }}
              />
              <PendingFiles files={newFiles} onRemove={(i) => setNewFiles((f) => f.filter((_, j) => j !== i))} />
            </CardContent>
          </Card>
        </form>
      </Form>
    </div>
  );
}
