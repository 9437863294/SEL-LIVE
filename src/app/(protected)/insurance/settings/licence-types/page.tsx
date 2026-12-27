'use client';

import { useCallback, useEffect, useState } from 'react';
import { collection, deleteDoc, doc, getDocs, query, setDoc, updateDoc, where, writeBatch } from 'firebase/firestore';
import { Edit, FileBadge, ListChecks, Loader2, Plus, Trash2 } from 'lucide-react';
import { db } from '@/lib/firebase';
import { useAuth } from '@/components/auth/AuthProvider';
import { useAuthorization } from '@/hooks/useAuthorization';
import { useToast } from '@/hooks/use-toast';
import { licenceTypeRules, MAX_LEAD_DAYS, STANDARD_LICENCE_TYPES, type LicenceTypeRules } from '@/lib/insurance-licences';
import { LICENCE_TYPES, LICENCES, loadLicenceTypes, logInsurance } from '@/lib/insurance-service';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Skeleton } from '@/components/ui/skeleton';
import { Switch } from '@/components/ui/switch';
import { ConfirmDialog } from '@/components/shared/confirm-dialog';
import { DataList, type ListColumn } from '@/components/shared/data-list';
import { FormDialog } from '@/components/shared/form-dialog';
import { InfoTip } from '@/components/shared/info-tip';
import { PageHeader } from '@/components/shared/page-header';
import { StatusBadge } from '@/components/shared/status-badge';
import { TableCard } from '@/components/shared/table-card';
import { AccessDenied, EmptyList, LoadFailed } from '@/components/insurance/insurance-ui';

type Row = LicenceTypeRules & { id: string; stored: boolean; status: 'Active' | 'Inactive' };
type Draft = Omit<LicenceTypeRules, 'validity_months' | 'lead_days'> & { id: string | null; validity_months: string; lead_days: string; status: 'Active' | 'Inactive' };

const EMPTY: Draft = { id: null, name: '', authority: '', validity_months: '12', lead_days: '60', no_expiry: false, tracks_workers: false, tracks_deposit: false, status: 'Active' };
const yesNo = (on: boolean) => (on ? 'Yes' : 'No');

/** The kinds of licence the company keeps, and how each one runs. */
export default function LicenceTypesPage() {
  const { toast } = useToast();
  const { user } = useAuth();
  const { can, isLoading: authLoading } = useAuthorization();
  const canView = can('View', 'Insurance.Settings.Licence Types');
  const canAdd = can('Add', 'Insurance.Settings.Licence Types');
  const canEdit = can('Edit', 'Insurance.Settings.Licence Types');
  const canDelete = can('Delete', 'Insurance.Settings.Licence Types');

  const [rows, setRows] = useState<Row[]>([]);
  /** True while the company has no list of its own and the standard types are offered in its place. */
  const [standard, setStandard] = useState(false);
  const [isLoading, setIsLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [deleting, setDeleting] = useState<Row | null>(null);
  const [isSaving, setIsSaving] = useState(false);

  const load = useCallback(async () => {
    try {
      const found = await loadLicenceTypes();
      setRows(found.types.map((t) => ({ ...t, id: t.id ?? t.name, stored: t.id !== null })));
      setStandard(found.standard);
    } catch (error) {
      console.error('Error loading licence types:', error);
      setFailed(true);
    } finally {
      setIsLoading(false);
    }
  }, []);
  /** Read again, with the page showing that it is loading. */
  const reload = useCallback(() => {
    setIsLoading(true);
    setFailed(false);
    return load();
  }, [load]);

  useEffect(() => {
    if (!authLoading && canView) load();
  }, [authLoading, canView, load]);

  if (!authLoading && !canView) return <AccessDenied what="view licence types" />;
  if (authLoading || isLoading) {
    return (
      <div className="space-y-4">
        <Skeleton className="h-24 w-full rounded-xl" />
        <Skeleton className="h-64 w-full rounded-xl" />
      </div>
    );
  }
  if (failed) return <LoadFailed what="licence types" onRetry={reload} />;

  const has = (name: string, exceptId?: string | null) => rows.some((r) => r.stored && r.id !== exceptId && r.name.toLowerCase() === name.toLowerCase());
  const missing = STANDARD_LICENCE_TYPES.filter((t) => !has(t.name));

  /** Writes the standard types the company does not have yet; ones already in its list are left as they are. */
  const addStandard = async () => {
    setIsSaving(true);
    try {
      const batch = writeBatch(db);
      missing.forEach((t) => batch.set(doc(collection(db, LICENCE_TYPES)), { ...t, status: 'Active' }));
      await batch.commit();
      if (user) await logInsurance(user, 'Add Standard Licence Types', { id: LICENCE_TYPES, ref: 'Licence Types' }, { added: missing.map((t) => t.name) });
      toast({ title: 'Types added', description: `${missing.length} standard licence type${missing.length === 1 ? '' : 's'} added. Check the validity of each for your states.` });
      reload();
    } catch (error) {
      console.error('Error adding standard licence types:', error);
      toast({ title: 'Error', description: 'Failed to add the standard types.', variant: 'destructive' });
    } finally {
      setIsSaving(false);
    }
  };

  const save = async () => {
    if (!draft || !user) return;
    const fail = (description: string) => { toast({ title: 'Check the details', description, variant: 'destructive' }); };
    const name = draft.name.trim();
    const months = Number(draft.validity_months);
    const lead = Number(draft.lead_days);
    if (!name) return fail('Enter the licence type.');
    if (has(name, draft.id)) return fail(`${name} is already in the list.`);
    if (!draft.no_expiry && (!Number.isInteger(months) || months < 1)) return fail('Validity must be a whole number of months.');
    if (!draft.no_expiry && (!Number.isInteger(lead) || lead < 0 || lead > MAX_LEAD_DAYS)) return fail(`Apply before expiry must be 0 to ${MAX_LEAD_DAYS} days.`);
    setIsSaving(true);
    try {
      const record = { ...licenceTypeRules({ ...draft, name, validity_months: months, lead_days: lead }), status: draft.status };
      const ref = draft.id ? doc(db, LICENCE_TYPES, draft.id) : doc(collection(db, LICENCE_TYPES));
      let renamed = 0;
      if (draft.id) {
        await updateDoc(ref, record);
        // Licences hold their type by name, so a rename has to follow through to them.
        const previous = rows.find((r) => r.id === draft.id)?.name;
        if (previous && previous !== name) {
          const linked = await getDocs(query(collection(db, LICENCES), where('licence_type', '==', previous)));
          const batch = writeBatch(db);
          linked.docs.forEach((d) => batch.update(d.ref, { licence_type: name }));
          if (!linked.empty) await batch.commit();
          renamed = linked.size;
        }
      } else {
        // The first type of its own replaces the standard list, so that list is saved with it.
        if (standard) {
          const batch = writeBatch(db);
          STANDARD_LICENCE_TYPES.filter((t) => t.name.toLowerCase() !== name.toLowerCase()).forEach((t) => batch.set(doc(collection(db, LICENCE_TYPES)), { ...t, status: 'Active' }));
          batch.set(ref, record);
          await batch.commit();
        } else {
          await setDoc(ref, record);
        }
      }
      await logInsurance(user, draft.id ? 'Update Licence Type' : 'Add Licence Type', { id: ref.id, ref: name }, { ...record });
      toast({ title: draft.id ? 'Licence type updated' : 'Licence type added', description: renamed ? `${renamed} licence${renamed === 1 ? '' : 's'} renamed with it.` : name });
      setDraft(null);
      reload();
    } catch (error) {
      console.error('Error saving licence type:', error);
      toast({ title: 'Error', description: 'Failed to save the licence type.', variant: 'destructive' });
    } finally {
      setIsSaving(false);
    }
  };

  const remove = async () => {
    if (!deleting || !user) return;
    const inUse = await getDocs(query(collection(db, LICENCES), where('licence_type', '==', deleting.name))).catch(() => null);
    if (!inUse || !inUse.empty) {
      toast({
        title: inUse ? 'Licence type in use' : 'Error',
        description: inUse ? `${deleting.name} is used by ${inUse.size} licence${inUse.size === 1 ? '' : 's'}. Mark it Inactive instead.` : 'Could not check whether the type is in use.',
        variant: 'destructive',
      });
      return;
    }
    try {
      await deleteDoc(doc(db, LICENCE_TYPES, deleting.id));
      await logInsurance(user, 'Delete Licence Type', { id: deleting.id, ref: deleting.name });
      toast({ title: 'Licence type deleted', description: deleting.name });
      reload();
    } catch (error) {
      console.error('Error deleting licence type:', error);
      toast({ title: 'Error', description: 'Failed to delete the licence type.', variant: 'destructive' });
      throw error;
    }
  };

  const columns: ListColumn<Row>[] = [
    { header: 'Licence Type', mobile: 'title', cell: (r) => <span className="font-medium">{r.name}</span> },
    { header: 'Issuing Authority', cell: (r) => r.authority || '—' },
    { header: 'Usual Validity', className: 'whitespace-nowrap', cell: (r) => (r.no_expiry ? 'No expiry' : `${r.validity_months} months`) },
    { header: 'Apply Before', className: 'whitespace-nowrap', cell: (r) => (r.no_expiry ? '—' : `${r.lead_days} days`) },
    { header: 'Workers', cell: (r) => yesNo(r.tracks_workers) },
    { header: 'Deposit', cell: (r) => yesNo(r.tracks_deposit) },
    { header: 'Status', mobile: 'aside', cell: (r) => <StatusBadge status={r.status} /> },
    ...(!standard && (canEdit || canDelete) ? [{
      header: 'Actions', align: 'right' as const, mobile: 'footer' as const,
      cell: (r: Row) => (
        <div className="flex justify-end gap-1">
          {canEdit && (
            <Button type="button" size="sm" variant="outline" className="h-7 gap-1 text-xs" onClick={() => setDraft({ ...r, validity_months: String(r.validity_months), lead_days: String(r.lead_days) })}>
              <Edit className="h-3 w-3" /> Edit
            </Button>
          )}
          {canDelete && (
            <Button type="button" size="sm" variant="ghost" className="h-7 gap-1 text-xs text-destructive hover:text-destructive" onClick={() => setDeleting(r)}>
              <Trash2 className="h-3 w-3" /> Delete
            </Button>
          )}
        </div>
      ),
    }] : []),
  ];

  const set = <K extends keyof Draft>(key: K, value: Draft[K]) => setDraft((d) => (d ? { ...d, [key]: value } : d));

  return (
    <div className="space-y-4">
      <PageHeader
        title="Licence Types"
        backHref="/insurance/settings"
        backLabel="Back to settings"
        actions={canAdd ? (
          <>
            {missing.length > 0 && (
              <Button size="sm" variant="outline" className="gap-1.5" onClick={addStandard} disabled={isSaving}>
                {isSaving && !draft ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <ListChecks className="h-3.5 w-3.5" />} Add Standard Types
              </Button>
            )}
            <Button size="sm" className="gap-1.5" onClick={() => setDraft(EMPTY)}><Plus className="h-3.5 w-3.5" /> Add Type</Button>
          </>
        ) : undefined}
      />
      {standard && (
        <div className="rounded-xl border border-amber-200 bg-amber-50/60 px-4 py-3 text-sm text-amber-800">
          These standard types are offered until you save a list of your own. Press Add Standard Types to make them yours, then change the validity and lead days to suit your states.
        </div>
      )}
      <TableCard title="Licence Types" icon={FileBadge} count={rows.length} noun="type">
        <div className="p-3 sm:p-0">
          <DataList rows={rows} columns={columns} frameless empty={<EmptyList icon={FileBadge}>No licence types yet.</EmptyList>} />
        </div>
      </TableCard>

      {draft && (
        <FormDialog
          open
          onOpenChange={(o) => { if (!o) setDraft(null); }}
          size="md"
          title={draft.id ? 'Edit Licence Type' : 'Add Licence Type'}
          onSubmit={save}
          submitting={isSaving}
        >
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div className="space-y-2 sm:col-span-2">
              <Label htmlFor="type-name">Licence Type</Label>
              <Input id="type-name" value={draft.name} onChange={(e) => set('name', e.target.value)} disabled={isSaving} />
            </div>
            <div className="space-y-2 sm:col-span-2">
              <Label htmlFor="type-authority">Issuing Authority</Label>
              <Input id="type-authority" value={draft.authority} onChange={(e) => set('authority', e.target.value)} disabled={isSaving} />
            </div>
            {!draft.no_expiry && (
              <>
                <div className="space-y-2">
                  <Label htmlFor="type-months">Usual Validity (months)</Label>
                  <Input id="type-months" type="number" inputMode="numeric" min={1} value={draft.validity_months} onChange={(e) => set('validity_months', e.target.value)} disabled={isSaving} />
                </div>
                <div className="space-y-2">
                  <div className="flex items-center gap-1.5">
                    <Label htmlFor="type-lead">Apply Before Expiry (days)</Label>
                    <InfoTip label="About apply before expiry">
                      Filled in on new licences of this type. From that many days before expiry the licence reads Renewal Due and a task is raised.
                      Licences already recorded keep their own number.
                    </InfoTip>
                  </div>
                  <Input id="type-lead" type="number" inputMode="numeric" min={0} max={MAX_LEAD_DAYS} value={draft.lead_days} onChange={(e) => set('lead_days', e.target.value)} disabled={isSaving} />
                </div>
              </>
            )}
            {([
              ['no_expiry', 'Does not expire', 'A registration that stays valid until it is surrendered, such as EPF or ESI.'],
              ['tracks_workers', 'Permits a number of workers', 'Asks for the workers permitted and deployed, and warns when more are deployed than permitted.'],
              ['tracks_deposit', 'Has a security deposit', 'Asks for the deposit and whether it has been refunded.'],
            ] as const).map(([key, label, tip]) => (
              <div key={key} className="flex items-center justify-between gap-3 rounded-lg border p-3 sm:col-span-2">
                <span className="flex items-center gap-1.5">
                  <Label htmlFor={`type-${key}`}>{label}</Label>
                  <InfoTip label={`About “${label}”`}>{tip}</InfoTip>
                </span>
                <Switch id={`type-${key}`} checked={draft[key]} onCheckedChange={(on) => set(key, on)} disabled={isSaving} />
              </div>
            ))}
            <div className="space-y-2">
              <Label>Status</Label>
              <Select value={draft.status} onValueChange={(v) => set('status', v as Draft['status'])} disabled={isSaving}>
                <SelectTrigger aria-label="Status"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="Active">Active</SelectItem>
                  <SelectItem value="Inactive">Inactive</SelectItem>
                </SelectContent>
              </Select>
            </div>
          </div>
        </FormDialog>
      )}
      <ConfirmDialog
        open={!!deleting}
        onOpenChange={(o) => { if (!o) setDeleting(null); }}
        destructive
        title={`Delete ${deleting?.name ?? 'the licence type'}?`}
        description="A type that any licence uses cannot be deleted; mark it Inactive instead."
        onConfirm={remove}
      />
    </div>
  );
}
