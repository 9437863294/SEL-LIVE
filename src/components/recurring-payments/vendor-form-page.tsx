'use client';

import { useEffect, useId, useState, type ReactNode } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { collection, doc, getDoc, serverTimestamp, writeBatch } from 'firebase/firestore';
import { AlertTriangle, Building2, Landmark, Loader2, Phone, Receipt, Save, Users, type LucideIcon } from 'lucide-react';
import { useAuth } from '@/components/auth/AuthProvider';
import { PageHeader, SectionHeader } from '@/components/shared/page-header';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Textarea } from '@/components/ui/textarea';
import { useAuthorization } from '@/hooks/useAuthorization';
import { useToast } from '@/hooks/use-toast';
import { ACTIVITY_MODULES } from '@/lib/activity-modules';
import { db } from '@/lib/firebase';
import { dispatchNotification } from '@/lib/notifications';
import { DEFAULT_PAYMENT_CATEGORIES, RP_COLLECTIONS, type RecurringPaymentMaster } from '@/lib/recurring-payments';
import { logRecurringActivity } from '@/lib/recurring-payments-activity';
import { ControlledField } from './controlled-field';
import { ReportErrorBanner } from './report-ui';
import { RpEmpty } from './rp-ui';
import { useFieldControl, validateFieldControlRequirements } from './use-field-control';
import { accountChanged, bankSnapshot, loadNameUsage, normalizeVendor, useVendors } from './vendors/vendor-data';
import { VendorRenameDialog, type VendorRename } from './vendors/vendor-rename-dialog';
import { cleanCode, codeProblem, findVendorMatches, namesAfterRename, panMismatch, panOf, type RecurringVendor } from './vendors/vendor-rules';

type VendorField = Exclude<keyof RecurringVendor, 'id' | 'organizationId' | 'previousNames' | 'documents'>;
/** A rename and its masters go in one batch, and Firestore takes 500 writes at a time. */
const MAX_MASTERS_IN_RENAME = 200;

export default function VendorFormPage({ vendorId }: { vendorId?: string }) {
  const router = useRouter();
  const params = useSearchParams();
  const formId = useId();
  const { user, users } = useAuth();
  const { can } = useAuthorization();
  const { toast } = useToast();
  const { field } = useFieldControl('vendor');
  const organizationId = user?.organizationId || 'default';
  const { rows: vendors } = useVendors();
  // `?name=` comes from the register's "not in this register" line.
  const [vendor, setVendor] = useState<Partial<RecurringVendor>>(() => ({ status: 'Active', ...(vendorId ? {} : { name: params?.get('name') ?? '' }) }));
  const [originalVendor, setOriginalVendor] = useState<Partial<RecurringVendor>>({});
  const [state, setState] = useState<'loading' | 'ready' | 'missing' | 'error'>(vendorId === undefined ? 'ready' : vendorId ? 'loading' : 'missing');
  const [saving, setSaving] = useState(false);
  const [renaming, setRenaming] = useState<{ rename: VendorRename; normalized: Partial<RecurringVendor>; masters: RecurringPaymentMaster[] } | null>(null);

  useEffect(() => {
    if (!vendorId) return;
    getDoc(doc(db, RP_COLLECTIONS.vendors, vendorId))
      .then((snapshot) => {
        const loaded = snapshot.exists() ? ({ id: snapshot.id, ...snapshot.data() } as RecurringVendor) : null;
        if (!loaded || loaded.organizationId !== organizationId) return setState('missing');
        setVendor(loaded);
        setOriginalVendor(loaded);
        setState('ready');
      })
      .catch(() => setState('error'));
  }, [vendorId, organizationId]);

  const set = (key: VendorField, value: string) => setVendor((current) => ({ ...current, [key]: value }));
  const isEdit = vendorId !== undefined;
  const canSave = isEdit ? can('Edit', 'Recurring Payments.Vendors') : can('Add', 'Recurring Payments.Vendors');
  const backHref = isEdit && vendorId ? `/recurring-payments/vendors/${vendorId}` : '/recurring-payments/vendors';
  const header = (
    <PageHeader
      icon={Users}
      backHref={backHref}
      backLabel={isEdit ? 'Back to vendor' : 'Back to vendors'}
      breadcrumbs={[{ label: 'Recurring Payments', href: '/recurring-payments' }, { label: 'Vendors', href: '/recurring-payments/vendors' }]}
      title={isEdit ? 'Edit vendor' : 'Add vendor'}
    />
  );

  async function save(event: React.FormEvent) {
    event.preventDefault();
    if (!user || saving) return;
    if (!canSave) return toast({ title: `You do not have permission to ${isEdit ? 'edit' : 'add'} vendors`, variant: 'destructive' });
    // Trimmed before the required check — a whitespace-only name used to pass it. Tax and bank
    // codes are upper-cased, and only the last four digits of the account number are ever stored.
    const normalized = normalizeVendor(vendor);
    const missingLabel = validateFieldControlRequirements('vendor', normalized, field) ?? (normalized.name ? null : field('name').label);
    if (missingLabel) return toast({ title: `${missingLabel} is required`, variant: 'destructive' });
    // Format-checked only when the field is shown (a hidden field can't be corrected) and its value
    // was actually changed — an untouched stored value, however old its format, never blocks a save.
    for (const code of ['gstin', 'pan', 'ifsc'] as const) {
      const problem = field(code).visible && normalized[code] !== cleanCode(originalVendor[code]) ? codeProblem(code, normalized[code]) : null;
      if (problem) return toast({ title: problem.title, description: problem.hint, variant: 'destructive' });
    }

    const renamed = isEdit && !!originalVendor.name && originalVendor.name.trim() !== normalized.name;
    if (!renamed) return void (await store(normalized, []));
    setSaving(true);
    try {
      const usage = await loadNameUsage(organizationId, originalVendor.name!);
      if (usage.masters.length || usage.payments.length) {
        setRenaming({ rename: { from: originalVendor.name!, to: normalized.name!, masters: usage.masters.length, payments: usage.payments.length }, normalized, masters: usage.masters });
        return;
      }
    } catch {
      toast({ title: 'The name was not changed', description: 'What still uses the old name could not be checked. Try again.', variant: 'destructive' });
      return;
    } finally {
      setSaving(false);
    }
    await store(normalized, []);
  }

  /** Writes the vendor, its history entry and any masters taking its new name, all or none. */
  async function store(normalized: Partial<RecurringVendor>, mastersToRename: RecurringPaymentMaster[]): Promise<boolean> {
    if (!user) return false;
    setSaving(true);
    try {
      const reference = vendorId ? doc(db, RP_COLLECTIONS.vendors, vendorId) : doc(collection(db, RP_COLLECTIONS.vendors));
      const previousBank = bankSnapshot(originalVendor);
      const nextBank = bankSnapshot(normalized);
      // Name and IFSC compare on the snapshot; the account on the raw typed value (see accountChanged).
      // The masked snapshots are still what is stored and written to the audit log.
      const bankChanged = !!vendorId && (
        previousBank.bankName !== nextBank.bankName
        || previousBank.ifsc !== nextBank.ifsc
        || accountChanged(originalVendor.maskedAccountNumber, vendor.maskedAccountNumber)
      );
      const renamedFrom = vendorId && originalVendor.name && originalVendor.name.trim() !== normalized.name ? originalVendor.name : '';
      // Omit `id` rather than setting it to `undefined` — Firestore's set()/update() rejects
      // any field whose value is `undefined`.
      const { id: _vendorId, ...vendorFields } = normalized;
      const payload = {
        ...vendorFields,
        organizationId,
        name: normalized.name,
        ...(renamedFrom ? { previousNames: namesAfterRename({ name: renamedFrom, previousNames: originalVendor.previousNames }, normalized.name!) } : {}),
        updatedAt: serverTimestamp(),
        updatedBy: user.id,
      };
      const batch = writeBatch(db);
      if (vendorId) batch.update(reference, payload);
      else batch.set(reference, { ...payload, createdAt: serverTimestamp(), createdBy: user.id });

      batch.set(doc(collection(reference, RP_COLLECTIONS.auditLogs)), {
        organizationId,
        vendorId: reference.id,
        action: vendorId ? 'Vendor updated' : 'Vendor created',
        summary: [
          bankChanged ? `${normalized.name} vendor record and banking information updated` : `${normalized.name} vendor record saved`,
          renamedFrom && `renamed from ${renamedFrom}${mastersToRename.length ? `, with ${mastersToRename.length} recurring master${mastersToRename.length === 1 ? '' : 's'}` : ''}`,
        ].filter(Boolean).join('; '),
        page: vendorId ? `/recurring-payments/vendors/${reference.id}/edit` : '/recurring-payments/vendors/new',
        recordId: reference.id,
        previousValue: vendorId ? previousBank : null,
        newValue: nextBank,
        bankChanged,
        userId: user.id,
        userName: user.name || '',
        createdAt: serverTimestamp(),
      });

      for (const master of mastersToRename) {
        const masterReference = doc(db, RP_COLLECTIONS.masters, master.id);
        batch.update(masterReference, { vendorName: normalized.name, updatedAt: serverTimestamp(), updatedBy: user.id });
        batch.set(doc(collection(masterReference, RP_COLLECTIONS.auditLogs)), {
          organizationId,
          masterId: master.id,
          action: 'Vendor renamed',
          summary: `Vendor name changed from ${renamedFrom} to ${normalized.name}`,
          userId: user.id,
          userName: user.name || '',
          createdAt: serverTimestamp(),
        });
      }

      await batch.commit();
      // Banking values go in masked, as they are stored; a change of account is fraud-relevant, so it is flagged.
      logRecurringActivity(user, vendorId ? 'Update Vendor' : 'Create Vendor', {
        bankChanged: bankChanged || undefined,
        previousBank: vendorId && bankChanged ? previousBank : undefined,
        newBank: bankChanged ? nextBank : undefined,
        gstin: normalized.gstin || undefined,
        renamedFrom: renamedFrom || undefined,
        mastersRenamed: mastersToRename.length || undefined,
      }, { recordId: reference.id, recordRef: normalized.name });

      if (bankChanged) {
        // Users with no organizationId belong to 'default', exactly as this page scopes them.
        const recipients = users.filter((item) => /admin|accounts/i.test(item.role || '') && (item.organizationId || 'default') === organizationId);
        // Dispatched after the commit rather than inside the batch: the dispatcher also sends the
        // mobile and web push, and a push about a banking change must not go out for a save that may
        // still roll back. In its own try: the vendor is already saved, so a failed alert must not
        // report a failed save.
        try {
          await dispatchNotification(
            { userIds: recipients.map((item) => item.id) },
            {
              type: 'vendor_bank_change',
              title: `Vendor banking information updated: ${normalized.name}`,
              body: 'Review the previous and new masked banking values in the vendor audit log.',
              module: ACTIVITY_MODULES.RECURRING_PAYMENTS,
              // Fraud-relevant: someone changing where money goes should not be a
              // notification anyone has to go looking for.
              severity: 'CRITICAL',
              itemId: reference.id,
              itemRef: normalized.name,
              link: `/recurring-payments/vendors/${reference.id}`,
            },
          );
        } catch {
          toast({ title: 'Bank-change alert not sent', description: 'The vendor was saved, but Admin/Accounts could not be notified. Let them know directly.', variant: 'destructive' });
        }
      }

      toast({ title: vendorId ? 'Vendor updated' : 'Vendor created' });
      router.push(`/recurring-payments/vendors/${reference.id}`);
      return true;
    } catch {
      toast({ title: 'Vendor could not be saved', variant: 'destructive' });
      return false;
    } finally {
      setSaving(false);
    }
  }

  if (state === 'loading') return <div className="flex min-h-[45vh] items-center justify-center"><Loader2 className="h-7 w-7 animate-spin text-muted-foreground" aria-label="Loading the vendor" /></div>;
  if (state === 'missing' || state === 'error') {
    return (
      <div className="space-y-4">
        {header}
        {state === 'error' ? <ReportErrorBanner message="The vendor could not be loaded. Check your connection, or that you still have access, and reload the page." /> : <RpEmpty>This vendor was not found.</RpEmpty>}
      </div>
    );
  }

  const matches = findVendorMatches({ id: vendorId || '', name: vendor.name, gstin: vendor.gstin, pan: vendor.pan }, vendors).slice(0, 3);
  const gstinPan = panOf({ gstin: vendor.gstin });
  const mismatch = panMismatch(vendor);
  const categories = [...new Set([...DEFAULT_PAYMENT_CATEGORIES, ...vendors.map((item) => item.category?.trim()).filter((name): name is string => Boolean(name))])].sort((a, b) => a.localeCompare(b));
  const visible = (...keys: VendorField[]) => keys.some((key) => field(key).visible);
  const text = (key: VendorField, input: React.ComponentProps<'input'> = {}, info?: ReactNode) => (
    <ControlledField setting={field(key)} info={info}>
      <Input value={vendor[key] || ''} onChange={(event) => set(key, event.target.value)} required={field(key).required} {...input} />
    </ControlledField>
  );

  return (
    <div className="mx-auto max-w-5xl space-y-4">
      {header}
      <form onSubmit={save} className="space-y-4">
        <FormSection title="Vendor" icon={Building2}>
          {text('name', { autoComplete: 'off' })}
          {text('code', { autoComplete: 'off' })}
          {text('category', { list: `${formId}-categories`, autoComplete: 'off' })}
          <ControlledField setting={field('status')} htmlFor={`${formId}-status`}>
            <Select value={vendor.status || 'Active'} onValueChange={(value) => set('status', value)}>
              <SelectTrigger id={`${formId}-status`}><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="Active">Active</SelectItem>
                <SelectItem value="Inactive">Inactive</SelectItem>
              </SelectContent>
            </Select>
          </ControlledField>
          <datalist id={`${formId}-categories`}>{categories.map((name) => <option key={name} value={name} />)}</datalist>
          {matches.length > 0 && (
            <div role="status" className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2.5 text-sm text-amber-900 sm:col-span-2 lg:col-span-3">
              <p className="flex items-center gap-2 font-medium"><AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" />This vendor may already be in the register</p>
              <ul className="mt-1.5 space-y-1 pl-6">
                {matches.map(({ vendor: match, reason }) => (
                  <li key={match.id}>
                    {reason}: <Link href={`/recurring-payments/vendors/${match.id}`} target="_blank" className="font-medium underline">{match.name}</Link>
                    {match.status === 'Inactive' ? ' (inactive)' : ''}
                    {reason === 'Same name' ? '. Payments are matched by name, so the two could not be told apart.' : ''}
                  </li>
                ))}
              </ul>
            </div>
          )}
        </FormSection>

        {visible('gstin', 'pan') && (
          <FormSection title="Tax" icon={Receipt}>
            {text('gstin', { autoCapitalize: 'characters', maxLength: 20 }, 'Write URP for a vendor without a GST registration.')}
            {text('pan', { autoCapitalize: 'characters', maxLength: 20 })}
            {field('pan').visible && gstinPan && !vendor.pan?.trim() && (
              <div className="flex items-end">
                <Button type="button" variant="outline" onClick={() => set('pan', gstinPan)}>Use {gstinPan} from the GSTIN</Button>
              </div>
            )}
            {mismatch && (
              <p role="status" className="flex items-start gap-2 text-sm text-amber-800 sm:col-span-2 lg:col-span-3">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                The PAN inside this GSTIN is {mismatch}. Check which of the two is right.
              </p>
            )}
          </FormSection>
        )}

        {visible('contactPerson', 'mobile', 'email', 'address') && (
          <FormSection title="Contact" icon={Phone}>
            {text('contactPerson')}
            {text('mobile', { type: 'tel' })}
            {text('email', { type: 'email' })}
            <ControlledField setting={field('address')} className="space-y-1.5 sm:col-span-2 lg:col-span-3">
              <Textarea value={vendor.address || ''} onChange={(event) => set('address', event.target.value)} />
            </ControlledField>
          </FormSection>
        )}

        {visible('paymentTerms', 'bankName', 'maskedAccountNumber', 'ifsc') && (
          <FormSection title="Payment and bank" icon={Landmark} info="A change to the bank details is recorded in the vendor's history, and Admin and Accounts are told about it.">
            {text('bankName')}
            {text('maskedAccountNumber', { placeholder: '••••1234', autoComplete: 'off' }, 'Only the last four digits are saved.')}
            {text('ifsc', { autoCapitalize: 'characters', maxLength: 20 })}
            {text('paymentTerms')}
          </FormSection>
        )}

        <div className="sticky bottom-0 z-10 flex flex-wrap items-center justify-end gap-2 rounded-xl border bg-card px-4 py-3 shadow-sm">
          {!canSave && <p className="mr-auto text-sm text-muted-foreground">You can view this form, but you do not have permission to save it.</p>}
          <Button asChild variant="outline"><Link href={backHref}>Cancel</Link></Button>
          <Button type="submit" disabled={saving || !canSave}>
            {saving ? <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden="true" /> : <Save className="mr-2 h-4 w-4" aria-hidden="true" />}
            Save vendor
          </Button>
        </div>
      </form>
      {renaming && (
        <VendorRenameDialog
          rename={renaming.rename}
          canEditMasters={can('Edit', 'Recurring Payments.Recurring Masters') && renaming.masters.length <= MAX_MASTERS_IN_RENAME}
          onCancel={() => setRenaming(null)}
          onConfirm={async (changeMasters) => {
            // Rejecting keeps the dialog open; `store` has already said what went wrong.
            if (!(await store(renaming.normalized, changeMasters ? renaming.masters : []))) throw new Error('not saved');
          }}
        />
      )}
    </div>
  );
}

function FormSection({ title, icon, info, children }: { title: string; icon: LucideIcon; info?: string; children: ReactNode }) {
  return (
    <Card className="p-4 sm:p-5">
      <SectionHeader title={title} icon={icon} description={info} descriptionAs="info" />
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">{children}</div>
    </Card>
  );
}
