'use client';

import { useMemo, useRef, useState } from 'react';
import { Briefcase, Building, Building2, FileSignature, IndianRupee, Loader2, Pencil, Plus, RefreshCw } from 'lucide-react';
import { addDoc, collection, doc, serverTimestamp, updateDoc } from 'firebase/firestore';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Textarea } from '@/components/ui/textarea';
import { useToast } from '@/hooks/use-toast';
import { cn } from '@/lib/utils';
import { db } from '@/lib/firebase';
import { withCreateAudit, withUpdateAudit } from '@/lib/audit-fields';
import { HR_COLLECTIONS, hrStatusLabel, roundPercent, type HrSettings, type RecruitmentAgency } from '@/lib/hr-requirement';
import { logHrActivity, refreshAgencyPerformance, type HrActor } from '@/lib/hr-requirement-service';
import { AGENCY_FORM } from '@/lib/hr-fields/agency';
import { HrControlledField, useHrFormFields } from './hr-fields';
import { HrDeleteButton } from './hr-delete-button';
import {
  HR_DIALOG_FIELD,
  HR_DIALOG_PRIMARY,
  HrDialogAsideCard,
  HrDialogHint,
  HrDialogProfile,
  HrDialogSection,
  HrGlanceRow,
  HrThemedDialog,
} from './hr-dialog-kit';
import {
  HrDataList,
  HrEmptyState,
  HrLoader,
  Money,
  hrBadgeTone,
  type HrListColumn,
} from './hr-ui';
import { useHrCollection, useHrConfig, useHrPermissions } from './use-hr-config';
import { HrMultiPicker } from './hr-multi-picker';
import { HR_PURPLE, HrHeroBanner } from './hr-hero';
import { StatusBadge } from '@/components/shared/status-badge';
import { TableCard } from '@/components/shared/table-card';

/**
 * Recruitment agency management, spec section 47.
 *
 * The performance columns are what make this more than an address book: submitted, shortlisted,
 * interviewed, offered and joined per agency, plus the conversion between them. They are recomputed
 * from the applications each agency submitted rather than incremented, so an agency's "shortlisted"
 * figure cannot drift upwards while the pipeline it summarises moves the other way.
 */

export default function Agencies() {
  const { toast } = useToast();
  const { actor, settings, loading: configLoading } = useHrConfig();
  const permissions = useHrPermissions();
  const { rows: agencies, loading } = useHrCollection<RecruitmentAgency>(HR_COLLECTIONS.agencies);

  const [editing, setEditing] = useState<RecruitmentAgency | null>(null);
  const [creating, setCreating] = useState(false);
  const [refreshing, setRefreshing] = useState(false);

  const sorted = useMemo(
    () =>
      [...agencies].sort(
        (a, b) => (b.joinedCount || 0) - (a.joinedCount || 0) || (a.name || '').localeCompare(b.name || ''),
      ),
    [agencies],
  );

  const refreshAll = async () => {
    setRefreshing(true);
    try {
      await Promise.all(agencies.map(agency => refreshAgencyPerformance(agency.id)));
      toast({ title: 'Agency performance refreshed' });
    } catch {
      toast({ title: 'Could not refresh performance', variant: 'destructive' });
    } finally {
      setRefreshing(false);
    }
  };

  const columns: Array<HrListColumn<RecruitmentAgency>> = [
    {
      header: 'Agency',
      mobile: 'title',
      cell: row => (
        <div className="min-w-0">
          <p className="truncate font-medium text-slate-800">{row.name}</p>
          <p className="truncate text-xs text-muted-foreground">{row.contactPerson || '—'}</p>
        </div>
      ),
    },
    { header: 'Contact', className: 'hidden lg:table-cell', cell: row => row.mobile || row.email || '—' },
    {
      header: 'Fee',
      className: 'hidden xl:table-cell',
      cell: row =>
        row.feeType === 'Flat Fee'
          ? <Money value={row.flatFee} exact />
          : row.feePercent
            ? `${row.feePercent}% of CTC`
            : '—',
    },
    {
      header: 'Guarantee',
      align: 'right',
      className: 'hidden xl:table-cell',
      cell: row => (row.replacementGuaranteeDays ? `${row.replacementGuaranteeDays}d` : '—'),
    },
    { header: 'Submitted', align: 'right', cell: row => <span className="tabular-nums">{row.submittedCount || 0}</span> },
    { header: 'Shortlisted', align: 'right', className: 'hidden lg:table-cell', cell: row => <span className="tabular-nums">{row.shortlistedCount || 0}</span> },
    { header: 'Interviewed', align: 'right', className: 'hidden xl:table-cell', cell: row => <span className="tabular-nums">{row.interviewedCount || 0}</span> },
    { header: 'Offered', align: 'right', className: 'hidden lg:table-cell', cell: row => <span className="tabular-nums">{row.offeredCount || 0}</span> },
    { header: 'Joined', align: 'right', cell: row => <span className="font-medium tabular-nums">{row.joinedCount || 0}</span> },
    {
      header: 'Yield',
      align: 'right',
      cell: row => {
        const submitted = row.submittedCount || 0;
        if (submitted === 0) return <span className="text-xs text-muted-foreground">—</span>;
        const yieldPercent = roundPercent(((row.joinedCount || 0) / submitted) * 100);
        return <span className="tabular-nums">{yieldPercent}%</span>;
      },
    },
    {
      header: 'Status',
      mobile: 'aside',
      cell: row => {
        const status = row.status?.toUpperCase() || 'ACTIVE';
        return (
          <StatusBadge status={status} tone={hrBadgeTone(status)}>
            {hrStatusLabel(status)}
          </StatusBadge>
        );
      },
    },
    {
      header: 'Actions',
      mobile: 'footer',
      cell: row =>
        permissions.can('Edit', 'Agencies') || permissions.can('Delete', 'Agencies') ? (
          <div className="flex gap-1.5">
            {permissions.can('Edit', 'Agencies') && (
              <Button size="sm" variant="outline" className="gap-1" onClick={() => setEditing(row)}>
                <Pencil className="h-3.5 w-3.5" /> Edit
              </Button>
            )}
            <HrDeleteButton kind="agency" id={row.id} name={row.name} />
          </div>
        ) : (
          <span className="text-xs text-muted-foreground">—</span>
        ),
    },
  ];

  if (loading || configLoading) return <HrLoader label="Loading agencies…" />;

  return (
    <div>
      <HrHeroBanner
        eyebrow="PEOPLE & CULTURE · TALENT"
        title="Recruitment Agencies"
        subtitle="The agencies you recruit through, with their fees and results."
        actions={
          <>
            {permissions.can('Add', 'Agencies') && (
              <Button className="gap-2 text-white" style={{ background: HR_PURPLE }} onClick={() => setCreating(true)}>
                <Plus className="h-4 w-4" /> Add agency
              </Button>
            )}
            {permissions.can('View Performance', 'Agencies') && agencies.length > 0 && (
              <Button variant="outline" className="gap-2 bg-white" onClick={refreshAll} disabled={refreshing}>
                {refreshing ? <Loader2 className="h-4 w-4 animate-spin" /> : <RefreshCw className="h-4 w-4" />} Refresh performance
              </Button>
            )}
          </>
        }
      />

      <TableCard title="Agencies" count={sorted.length}>
        <div className="p-3 sm:p-0">
          <HrDataList
            frameless
            rows={sorted}
            columns={columns}
            empty={
              <HrEmptyState
                icon={Building}
                title="No agencies yet"
                description="Add the consultants and agencies you work with, with their fee structure and replacement guarantee."
                action={
                  permissions.can('Add', 'Agencies') ? (
                    <Button size="sm" className="gap-2" onClick={() => setCreating(true)}>
                      <Plus className="h-4 w-4" /> Add agency
                    </Button>
                  ) : undefined
                }
              />
            }
          />
        </div>
      </TableCard>

      {/*
        Keyed so the form starts from the agency being edited (or blank for a new one) each time it
        opens: its state is seeded once, and a field HR has hidden keeps that seeded value on save.
        Actor and settings come from here, so re-opening it does not reload the HR config.
      */}
      <AgencyDialog
        key={editing?.id || (creating ? 'new' : 'closed')}
        open={creating || Boolean(editing)}
        agency={editing}
        actor={actor}
        settings={settings}
        onClose={() => {
          setCreating(false);
          setEditing(null);
        }}
      />
    </div>
  );
}

function AgencyDialog({
  open,
  agency,
  actor,
  settings,
  onClose,
}: {
  open: boolean;
  agency: RecruitmentAgency | null;
  actor: HrActor | null;
  settings: HrSettings;
  onClose: () => void;
}) {
  const { toast } = useToast();
  const fields = useHrFormFields(settings, AGENCY_FORM);
  const [form, setForm] = useState({
    name: agency?.name || '',
    contactPerson: agency?.contactPerson || '',
    mobile: agency?.mobile || '',
    email: agency?.email || '',
    address: agency?.address || '',
    gstin: agency?.gstin || '',
    agreementRef: agency?.agreementRef || '',
    validFrom: agency?.validFrom || '',
    validUntil: agency?.validUntil || '',
    feeType: (agency?.feeType || 'Percentage of CTC') as NonNullable<RecruitmentAgency['feeType']>,
    feePercent: agency?.feePercent ? String(agency.feePercent) : '',
    flatFee: agency?.flatFee ? String(agency.flatFee) : '',
    replacementGuaranteeDays: agency?.replacementGuaranteeDays ? String(agency.replacementGuaranteeDays) : '',
    paymentTermsDays: agency?.paymentTermsDays ? String(agency.paymentTermsDays) : '',
    permittedRoles: (agency?.permittedRoles || []).join(', '),
    status: (agency?.status || 'Active') as RecruitmentAgency['status'],
    notes: agency?.notes || '',
  });
  const [saving, setSaving] = useState(false);
  // Stops a second click landing before `saving` has disabled the button from adding the agency twice.
  const busyRef = useRef(false);

  const set = <K extends keyof typeof form>(key: K, value: (typeof form)[K]) => setForm(prev => ({ ...prev, [key]: value }));

  if (!open) return null;

  const roles = form.permittedRoles
    .split(',')
    .map(entry => entry.trim())
    .filter(Boolean);
  const gap = fields.missing({
    contactPerson: form.contactPerson,
    mobile: form.mobile,
    email: form.email,
    gstin: form.gstin,
    agreementRef: form.agreementRef,
    validFrom: form.validFrom,
    validUntil: form.validUntil,
    feeType: form.feeType,
    // Only the fee field the fee type shows is asked for.
    ...(form.feeType === 'Flat Fee' ? { flatFee: form.flatFee } : { feePercent: form.feePercent }),
    replacementGuaranteeDays: form.replacementGuaranteeDays,
    paymentTermsDays: form.paymentTermsDays,
    status: form.status,
    permittedRoles: roles,
    address: form.address,
    notes: form.notes,
  });
  const name = form.name.trim();
  /** What still stands between the form and Save; null when it can be saved. */
  const blocker = !name ? `Enter the ${fields.field('name').label.toLowerCase()}.` : gap ? `${gap} is required.` : null;
  const anyShown = (...keys: Array<Parameters<typeof fields.shows>[0]>) => keys.some(key => fields.shows(key));

  /* The side summary. */
  const feeKey = form.feeType === 'Flat Fee' ? 'flatFee' : 'feePercent';
  const feeLine =
    form.feeType === 'Flat Fee'
      ? Number(form.flatFee)
        ? `₹${Number(form.flatFee).toLocaleString('en-IN')} flat`
        : ''
      : Number(form.feePercent)
        ? `${form.feePercent}% of CTC`
        : '';
  const days = (value: string) => (Number(value) ? `${Number(value)} days` : '');
  const day = (value: string) => {
    if (!value) return '…';
    const parsed = new Date(`${value}T00:00:00`);
    return Number.isNaN(parsed.getTime()) ? value : parsed.toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });
  };
  const validity = form.validFrom || form.validUntil ? `${day(form.validFrom)} – ${day(form.validUntil)}` : '';

  const submit = async () => {
    if (!actor) return;
    if (!form.name.trim()) {
      toast({ title: 'Enter the agency name', variant: 'destructive' });
      return;
    }
    if (gap) {
      toast({ title: `${gap} is required.`, variant: 'destructive' });
      return;
    }
    if (busyRef.current) return;
    busyRef.current = true;
    setSaving(true);
    try {
      const payload = {
        organizationId: actor.organizationId,
        name: form.name.trim(),
        contactPerson: form.contactPerson,
        mobile: form.mobile,
        email: form.email,
        address: form.address,
        gstin: form.gstin,
        agreementRef: form.agreementRef,
        validFrom: form.validFrom,
        validUntil: form.validUntil,
        feeType: form.feeType,
        feePercent: Number(form.feePercent) || 0,
        flatFee: Number(form.flatFee) || 0,
        replacementGuaranteeDays: Number(form.replacementGuaranteeDays) || 0,
        paymentTermsDays: Number(form.paymentTermsDays) || 0,
        permittedRoles: roles,
        status: form.status,
        notes: form.notes,
      };

      if (agency) {
        await updateDoc(doc(db, HR_COLLECTIONS.agencies, agency.id), { ...payload, ...withUpdateAudit(actor) });
        const before = Object.fromEntries(Object.keys(payload).map(key => [key, (agency as unknown as Record<string, unknown>)[key]]));
        await logHrActivity({
          actor,
          entityType: 'agency',
          entityId: agency.id,
          action: 'Agency updated',
          summary: `Agency ${payload.name} updated`,
          oldValue: before,
          newValue: payload,
          recordRef: payload.name,
        });
      } else {
        const created = await addDoc(collection(db, HR_COLLECTIONS.agencies), {
          ...payload,
          submittedCount: 0,
          shortlistedCount: 0,
          interviewedCount: 0,
          offeredCount: 0,
          joinedCount: 0,
          ...withCreateAudit(actor),
        });
        await logHrActivity({
          actor,
          entityType: 'agency',
          entityId: created.id,
          action: 'Agency added',
          summary: `Agency ${payload.name} added`,
          newValue: payload,
          recordRef: payload.name,
        });
      }

      toast({ title: agency ? 'Agency updated' : 'Agency added' });
      onClose();
    } catch {
      toast({ title: 'Could not save the agency', variant: 'destructive' });
    } finally {
      busyRef.current = false;
      setSaving(false);
    }
  };

  return (
    <HrThemedDialog
      open
      onOpenChange={onClose}
      eyebrow="PEOPLE & CULTURE · TALENT"
      title={agency ? 'Edit agency' : 'Add agency'}
      subtitle="Agreement, fee structure and replacement guarantee."
      size="lg"
      preventClose={saving}
      onSubmit={() => {
        if (saving || !form.name.trim()) return;
        void submit();
      }}
      message={blocker || (agency ? `Saves the changes to ${name}.` : `Adds ${name} to the agencies.`)}
      messageTone={blocker ? 'warn' : 'muted'}
      actions={
        <>
          <Button type="button" variant="outline" disabled={saving} onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" disabled={saving || !form.name.trim()} className={cn('gap-2', HR_DIALOG_PRIMARY)}>
            {saving && <Loader2 className="h-4 w-4 animate-spin" />} Save
          </Button>
        </>
      }
      aside={
        <>
          <HrDialogProfile name={form.name} line={form.contactPerson.trim() || undefined} placeholder={agency ? 'Agency' : 'New agency'} />
          <HrDialogAsideCard title="At a glance">
            {fields.shows(feeKey) && <HrGlanceRow label="Fee" value={feeLine} />}
            {fields.shows('replacementGuaranteeDays') && <HrGlanceRow label="Replacement guarantee" value={days(form.replacementGuaranteeDays)} />}
            {fields.shows('paymentTermsDays') && <HrGlanceRow label="Payment terms" value={days(form.paymentTermsDays)} />}
            {anyShown('validFrom', 'validUntil') && <HrGlanceRow label="Agreement valid" value={validity} />}
            {fields.shows('permittedRoles') && (
              <HrGlanceRow label="Roles permitted" value={roles.length ? `${roles.length} ${roles.length === 1 ? 'designation' : 'designations'}` : 'Any role'} />
            )}
            {fields.shows('status') && <HrGlanceRow label="Status" value={form.status} />}
            {agency && <HrGlanceRow label="Joined" value={`${agency.joinedCount || 0} of ${agency.submittedCount || 0} submitted`} />}
          </HrDialogAsideCard>
          <HrDialogHint title="Performance figures">
            Submitted, shortlisted, interviewed, offered and joined are worked out from the applications each agency
            submitted, so they are not typed in here.
          </HrDialogHint>
        </>
      }
    >
      <HrDialogSection tone="violet" icon={Building2} title="Agency & contact">
        <HrControlledField setting={fields.field('name')}>
          <Input className={HR_DIALOG_FIELD} value={form.name} onChange={event => set('name', event.target.value)} />
        </HrControlledField>
        <HrControlledField setting={fields.field('contactPerson')}>
          <Input className={HR_DIALOG_FIELD} value={form.contactPerson} onChange={event => set('contactPerson', event.target.value)} />
        </HrControlledField>
        <HrControlledField setting={fields.field('mobile')}>
          <Input className={HR_DIALOG_FIELD} value={form.mobile} onChange={event => set('mobile', event.target.value)} />
        </HrControlledField>
        <HrControlledField setting={fields.field('email')}>
          <Input type="email" className={HR_DIALOG_FIELD} value={form.email} onChange={event => set('email', event.target.value)} />
        </HrControlledField>
        <HrControlledField setting={fields.field('address')} className="sm:col-span-2">
          <Textarea rows={2} className={HR_DIALOG_FIELD} value={form.address} onChange={event => set('address', event.target.value)} />
        </HrControlledField>
      </HrDialogSection>

      <HrDialogSection
        tone="blue"
        icon={FileSignature}
        title="Agreement & status"
        hidden={!anyShown('gstin', 'agreementRef', 'validFrom', 'validUntil', 'status')}
      >
        <HrControlledField setting={fields.field('gstin')}>
          <Input className={HR_DIALOG_FIELD} value={form.gstin} onChange={event => set('gstin', event.target.value.toUpperCase())} />
        </HrControlledField>
        <HrControlledField setting={fields.field('agreementRef')}>
          <Input className={HR_DIALOG_FIELD} value={form.agreementRef} onChange={event => set('agreementRef', event.target.value)} />
        </HrControlledField>
        <HrControlledField setting={fields.field('validFrom')}>
          <Input type="date" className={HR_DIALOG_FIELD} value={form.validFrom} onChange={event => set('validFrom', event.target.value)} />
        </HrControlledField>
        <HrControlledField setting={fields.field('validUntil')}>
          <Input type="date" className={HR_DIALOG_FIELD} value={form.validUntil} onChange={event => set('validUntil', event.target.value)} />
        </HrControlledField>
        <HrControlledField setting={fields.field('status')}>
          <Select value={form.status} onValueChange={value => set('status', value as RecruitmentAgency['status'])}>
            <SelectTrigger className={cn(HR_DIALOG_FIELD, 'text-left [&>span]:truncate')}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="Active">Active</SelectItem>
              <SelectItem value="Inactive">Inactive</SelectItem>
              <SelectItem value="Blacklisted">Blacklisted</SelectItem>
            </SelectContent>
          </Select>
        </HrControlledField>
      </HrDialogSection>

      <HrDialogSection
        tone="amber"
        icon={IndianRupee}
        title="Fees & terms"
        hidden={!anyShown('feeType', feeKey, 'replacementGuaranteeDays', 'paymentTermsDays')}
      >
        <HrControlledField setting={fields.field('feeType')}>
          <Select value={form.feeType} onValueChange={value => set('feeType', value as typeof form.feeType)}>
            <SelectTrigger className={cn(HR_DIALOG_FIELD, 'text-left [&>span]:truncate')}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="Percentage of CTC">Percentage of CTC</SelectItem>
              <SelectItem value="Flat Fee">Flat fee</SelectItem>
            </SelectContent>
          </Select>
        </HrControlledField>
        {form.feeType === 'Percentage of CTC' ? (
          <HrControlledField setting={fields.field('feePercent')}>
            <Input type="number" inputMode="decimal" className={HR_DIALOG_FIELD} value={form.feePercent} onChange={event => set('feePercent', event.target.value)} />
          </HrControlledField>
        ) : (
          <HrControlledField setting={fields.field('flatFee')}>
            <Input type="number" inputMode="decimal" className={HR_DIALOG_FIELD} value={form.flatFee} onChange={event => set('flatFee', event.target.value)} />
          </HrControlledField>
        )}
        <HrControlledField setting={fields.field('replacementGuaranteeDays')}>
          <Input
            type="number"
            inputMode="decimal"
            className={HR_DIALOG_FIELD}
            value={form.replacementGuaranteeDays}
            onChange={event => set('replacementGuaranteeDays', event.target.value)}
          />
        </HrControlledField>
        <HrControlledField setting={fields.field('paymentTermsDays')}>
          <Input
            type="number"
            inputMode="decimal"
            className={HR_DIALOG_FIELD}
            value={form.paymentTermsDays}
            onChange={event => set('paymentTermsDays', event.target.value)}
          />
        </HrControlledField>
      </HrDialogSection>

      <HrDialogSection tone="mint" icon={Briefcase} title="Roles & notes" columns={1} hidden={!anyShown('permittedRoles', 'notes')}>
        <HrControlledField setting={fields.field('permittedRoles')}>
          {/* Picked from the designations (HR Settings › Masters); held as a list in the form. */}
          <HrMultiPicker
            options={Array.from(new Set([...settings.masters.designations, ...roles])).map(value => ({ value, label: value }))}
            value={roles}
            onChange={picked => set('permittedRoles', picked.join(', '))}
            placeholder="Add a designation…"
            emptyText="Any role."
          />
        </HrControlledField>
        <HrControlledField setting={fields.field('notes')}>
          <Textarea rows={2} className={HR_DIALOG_FIELD} value={form.notes} onChange={event => set('notes', event.target.value)} />
        </HrControlledField>
      </HrDialogSection>
    </HrThemedDialog>
  );
}
