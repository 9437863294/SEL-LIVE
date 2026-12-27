'use client';

/**
 * Bill Tracking settings (`/bill-tracking/settings`): module settings, the workflow, what is checked
 * before a save, ageing buckets, the bill-type, deduction-type and stage masters, per-project DGM office
 * / billing client / credit days, month closure, the post-migration data-quality list, a security-rules
 * check and the permission map.
 *
 * Everything here is configuration, so an administrator can add a deduction head or a bill type
 * without a code change. Deduction types can be deactivated but not deleted — the importer and old
 * bills refer to them by code.
 */

import { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { collection, getDocs, limit, query } from 'firebase/firestore';
import { BellRing, CalendarClock, Coins, Database, Hash, Lock, Plus, RotateCcw, Save, Scale, Settings, ShieldCheck, Trash2, Unlock } from 'lucide-react';

import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { Card, CardContent } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Switch } from '@/components/ui/switch';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Textarea } from '@/components/ui/textarea';
import { SettingsLeaveGuard } from '@/components/project-management/settings-unsaved';
import { ClampedText } from '@/components/shared/clamped-text';
import { ConfirmDialog } from '@/components/shared/confirm-dialog';
import { PageHeader, SectionHeader } from '@/components/shared/page-header';
import { StatusBadge } from '@/components/shared/status-badge';
import { useToast } from '@/hooks/use-toast';
import { db } from '@/lib/firebase';
import { financialYearMonths, isRetentionKind, monthLabel, validateAgeingBuckets } from '@/lib/bill-tracking/calculations';
import { btCheckLevels } from '@/lib/bill-tracking/checks';
import { formatBillNumber } from '@/lib/bill-tracking/defaults';
import { formatINR } from '@/lib/bill-tracking/money';
import { cn } from '@/lib/utils';
import {
  AGEING_BASIS_LABELS,
  DEDUCTION_KINDS,
  type BillTrackingConfig,
  type DeductionTypeMaster,
  type DeductionTypeOverride,
  type ValueBasisRule,
} from '@/lib/bill-tracking/types';

import { isEnabledForProject, validateCategoryConfig } from '@/lib/bill-tracking/categories';
import {
  deductionChangeWithDefault as changeWithDefault,
  deductionFieldText,
  describeDeductionChanges,
  differsFromMaster,
  ownSettingsCount,
  projectDeductionChanges,
  projectDeductionTypes,
  projectOverrides,
  projectsOverridingHead,
  projectsWithOwnDeductions,
  setOverride,
  type OverridableDeductionField,
} from '@/lib/bill-tracking/deduction-types';
import { describeTerms, normaliseValueBasisRules, projectBasisRules, valueBasisRulesProblem, valueHeads } from '@/lib/bill-tracking/value-basis';
import { normaliseNoteRules, noteRulesProblem } from '@/lib/bill-tracking/note-rules';

import { BillCategoriesEditor } from './bill-categories-settings';
import { ChecksSettings } from './checks-settings';
import { NoteRulesSettings } from './note-rules-settings';
import { ValueBasisSettings } from './value-basis-ui';
import { OwnSettingsOverview, ProjectOwnSettings } from './own-settings-overview';
import { WorkflowSettings } from './workflow-settings';
import { BtApiError, btFetch, useBt, useBtQuery, useLookups } from './bt-client';
import { SearchSelect, useProjectOptions } from './bt-pickers';
import { BtError, BtLoading, FySelect, InfoTip, Notice, BT_TAB, BT_TABS_LIST, FormField } from './bt-ui';

const KIND_LABELS: Record<string, string> = {
  statutory: 'Statutory (Cess / TDS)',
  mobilization_advance: 'Mobilisation advance',
  mobilization_interest: 'Interest on mobilisation advance',
  retention_cpbg: 'Retention — against CPBG',
  retention_invoice: 'Retention — against invoice',
  retention_time_extension: 'Retention — time extension',
  retention_other: 'Retention — other',
  lc_commission: 'LC commission',
  other: 'Other',
};

const newId = (prefix: string) => `${prefix}-${Math.random().toString(36).slice(2, 9)}`;

const SETTINGS_TABS = ['general', 'workflow', 'checks', 'ageing', 'billTypes', 'deductions', 'noteRules', 'stages', 'projects', 'months', 'quality', 'security'];

/**
 * Twelve tabs: from a tablet up they wrap, six to a row on a laptop, so none is out of sight; on a phone
 * the strip scrolls sideways as everywhere else.
 */
const TABS_LIST = cn(BT_TABS_LIST, 'md:flex-wrap md:overflow-visible');
const TAB = cn(BT_TAB, 'md:grow md:basis-[15%]');

/** An ageing bucket: from, to, name, remove. */
const BUCKET_ROW = 'grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)_minmax(0,1fr)_auto] items-center gap-2';

/** A typed number, or 0 for a blank or unreadable box (the server's range checks say what is wrong). */
const number = (value: string) => {
  const parsed = Number(value.trim());
  return value.trim() === '' || !Number.isFinite(parsed) ? 0 : parsed;
};

/**
 * What the server would refuse in this save, worded for the screen — so an empty name or a 0 that
 * must be at least 1 is caught here rather than as a schema path.
 */
function settingsProblem(config: BillTrackingConfig): string | null {
  const settings = config.settings;
  const whole = (value: number, min: number, max: number) => Number.isInteger(value) && value >= min && value <= max;
  if (!(settings.tolerance >= 0 && settings.tolerance <= 1000)) return 'The amount tolerance must be between ₹0 and ₹1,000.';
  if (!(settings.defaultGstRate >= 0 && settings.defaultGstRate <= 100)) return 'The default GST rate must be between 0 and 100%.';
  if (!whole(settings.defaultCreditDays, 0, 730)) return 'Default credit days must be a whole number from 0 to 730.';
  if (!whole(settings.oldOutstandingDays, 1, 3650)) return '“Old outstanding after” needs a whole number of days from 1 to 3,650.';
  if (!whole(settings.noFollowUpDays, 1, 365)) return 'The no-follow-up alert needs a whole number of days from 1 to 365.';
  if (!(settings.highValueThreshold >= 0)) return 'The high-value bill threshold cannot be negative.';
  if (!settings.numbering.pattern.trim()) return 'Give the bill-number pattern (it is kept even while numbering is off).';
  if (!whole(settings.numbering.padding, 1, 10)) return 'Sequence digits must be a whole number from 1 to 10.';
  const head = config.deductionTypes.findIndex((type) => !type.name.trim());
  if (head >= 0) return `Deduction type ${head + 1} needs a name.`;
  const rate = config.deductionTypes.find((type) => [type.defaultPercent, type.gstRate].some((value) => value !== undefined && !(value >= 0 && value <= 100)));
  if (rate) return `${rate.name}: its default % and GST % must be between 0 and 100.`;
  const order = [...config.deductionTypes, ...config.stages].find((row) => !Number.isInteger(row.sequence));
  if (order) return `${order.name || 'A row'}: the order must be a whole number.`;
  const stage = config.stages.findIndex((entry) => !entry.name.trim());
  if (stage >= 0) return `Stage ${stage + 1} needs a name.`;
  if (config.projectProfiles.some((profile) => profile.creditDays !== undefined && !whole(profile.creditDays, 0, 730))) return 'Project credit days must be whole numbers from 0 to 730.';
  // A project's own default % and GST %, under the same range as the master's.
  for (const profile of config.projectProfiles) {
    const own = profile.deductionTypes?.find((entry) => [entry.defaultPercent, entry.gstRate].some((value) => value !== undefined && value !== null && !(value >= 0 && value <= 100)));
    if (own) return `${config.deductionTypes.find((type) => type.id === own.deductionTypeId)?.name ?? 'A deduction'} (a project’s own setting): its default % and GST % must be between 0 and 100.`;
  }
  // Value basis rules, the default ones and each project's own.
  const basis = valueBasisRulesProblem(normaliseValueBasisRules(settings.valueBasisRules, config.billTypes), ' (all projects)');
  if (basis) return basis;
  for (const profile of config.projectProfiles) {
    const own = valueBasisRulesProblem(normaliseValueBasisRules(profile.valueBasisRules, config.billTypes), ' (a project’s own)');
    if (own) return own;
  }
  return null;
}

const copyOf = <T,>(value: T): T => JSON.parse(JSON.stringify(value)) as T;

/** What a save sends. Closed months are not in it: they are closed and reopened on their own. */
function payloadOf(config: BillTrackingConfig) {
  const { settings } = config;
  return {
    settings: {
      tolerance: settings.tolerance,
      roundNetToRupee: settings.roundNetToRupee,
      defaultGstRate: settings.defaultGstRate,
      roundDeductionsToRupee: settings.roundDeductionsToRupee,
      defaultCreditDays: settings.defaultCreditDays,
      defaultAgeingBasis: settings.defaultAgeingBasis,
      ageingBuckets: settings.ageingBuckets,
      noFollowUpDays: settings.noFollowUpDays,
      oldOutstandingDays: settings.oldOutstandingDays,
      highValueThreshold: settings.highValueThreshold,
      numbering: settings.numbering,
      certificationBeforeReceipt: settings.certificationBeforeReceipt,
      debitNoteCertification: settings.debitNoteCertification,
      workflowSteps: settings.workflowSteps,
      noteRules: settings.noteRules ?? [],
      valueBasisRules: settings.valueBasisRules ?? [],
      checks: btCheckLevels(settings.checks),
      countUnraised: Boolean(settings.countUnraised),
      balancesAllYears: settings.balancesAllYears !== false,
      piMarker: settings.piMarker,
    },
    billCategories: config.billCategories,
    billTypes: config.billTypes,
    deductionTypes: config.deductionTypes,
    stages: config.stages,
    projectProfiles: config.projectProfiles.filter((profile) => profile.dgmOffice || profile.clientId || profile.creditDays !== undefined || profile.deductionTypes?.length || profile.valueBasisRules?.length),
    projectMappings: config.projectMappings,
  };
}

/** The same as text, to tell whether anything was changed. An edited profile moves to the end of the list, which changes nothing. */
function savedAs(config: BillTrackingConfig): string {
  const payload = payloadOf(config);
  return JSON.stringify({ ...payload, projectProfiles: [...payload.projectProfiles].sort((a, b) => a.projectId.localeCompare(b.projectId)) });
}

/**
 * Settings start from the configuration as saved now, not the copy loaded when the module opened —
 * an import or another administrator may have changed it since, and a save sends whole lists.
 */
export default function SettingsPage() {
  const { reload } = useBt();
  /** 0 while loading; each fresh start from the saved settings is a new form. */
  const [round, setRound] = useState(0);
  useEffect(() => {
    let alive = true;
    void reload()
      .catch(() => undefined)
      .finally(() => {
        if (alive) setRound(1);
      });
    return () => {
      alive = false;
    };
  }, [reload]);
  const startAgain = async () => {
    await reload().catch(() => undefined);
    setRound((current) => current + 1);
  };
  return round ? <SettingsForm key={round} onStartAgain={startAgain} /> : <BtLoading label="Loading settings…" />;
}

function SettingsForm({ onStartAgain }: { onStartAgain: () => Promise<void> }) {
  const lookups = useLookups();
  const { can, reload } = useBt();
  const { toast } = useToast();
  /**
   * The settings as this form was opened with, its version (`updatedAt`) among them. A save names that
   * version, so the server can refuse it if somebody else saved since. Not read from `lookups` when
   * saving: closing a month refreshes those, and the other person's save would pass for one seen here.
   */
  const [opened, setOpened] = useState<BillTrackingConfig>(() => copyOf(lookups.config));
  const [config, setConfig] = useState<BillTrackingConfig>(() => copyOf(lookups.config));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [conflict, setConflict] = useState(false);
  const manage = can('Settings', 'Manage');
  const openedAs = useMemo(() => savedAs(opened), [opened]);
  const unsaved = useMemo(() => manage && savedAs(config) !== openedAs, [manage, config, openedAs]);
  const settings = config.settings;
  const clientOptions = lookups.clients.map((client) => ({ value: client.id, label: client.name }));
  const setSettings = (patch: Partial<BillTrackingConfig['settings']>) => setConfig((current) => ({ ...current, settings: { ...current.settings, ...patch } }));
  // `?tab=deductions&project=<id>` opens a project's deduction heads (the bill forms link here).
  const params = useSearchParams();
  const [tab, setTab] = useState(() => (SETTINGS_TABS.includes(params.get('tab') ?? '') ? (params.get('tab') as string) : 'general'));
  const [deductionScope, setDeductionScope] = useState(() => (params.get('tab') === 'deductions' && params.get('project')) || 'default');
  const ownDeductions = projectsWithOwnDeductions(config.projectProfiles);
  const openProjectDeductions = (projectId: string) => {
    setDeductionScope(projectId);
    setTab('deductions');
  };

  /** A month closed or reopened is saved at once, on its own: only that is taken into the form. */
  const takeClosedMonths = (closedMonths: string[]) => {
    const put = (current: BillTrackingConfig): BillTrackingConfig => ({ ...current, settings: { ...current.settings, closedMonths } });
    setOpened(put);
    setConfig(put);
  };

  const save = async () => {
    setConflict(false);
    const problem =
      settingsProblem(config) ??
      validateAgeingBuckets(settings.ageingBuckets) ??
      validateCategoryConfig(config.billCategories, config.billTypes) ??
      noteRulesProblem(normaliseNoteRules(settings.noteRules ?? [], config.billTypes, config.deductionTypes), config.billTypes);
    if (problem) {
      setError(problem);
      return;
    }
    setSaving(true);
    setError(null);
    try {
      // '' where nothing has been saved yet: a first save by somebody else in the meantime is refused too.
      const { config: stored } = await btFetch<{ config: BillTrackingConfig }>('config', { method: 'PUT', body: { ...payloadOf(config), expectedUpdatedAt: opened.settings.updatedAt ?? '' } });
      setOpened(copyOf(stored));
      setConfig(copyOf(stored));
      toast({ title: 'Settings saved' });
      await reload();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Could not save.');
      // A conflict (settings saved elsewhere since this page opened, or bills on a removed step) is
      // offered a fresh start from the saved settings.
      setConflict(caught instanceof BtApiError && caught.status === 409);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-4">
      <PageHeader
        icon={Settings}
        title="Bill Tracking settings"
        description="Tolerances, ageing, masters, project attributes and controls."
        actions={
          manage ? (
            <Button size="sm" className="gap-1.5" disabled={saving} onClick={() => void save()}>
              <Save className="h-4 w-4" /> {saving ? 'Saving…' : 'Save settings'}
            </Button>
          ) : null
        }
      />
      {!manage ? <Notice tone="blue">You can view these settings; changing them needs Bill Tracking · Settings · Manage.</Notice> : null}
      <BtError message={error} />
      {conflict ? (
        <Button variant="outline" size="sm" className="h-auto min-h-9 whitespace-normal" onClick={() => void onStartAgain()}>
          Open the saved settings again (these changes are lost)
        </Button>
      ) : null}
      <SettingsLeaveGuard when={unsaved && !saving} />

      {/* Held still while saving: what is typed meanwhile would be lost when the saved settings come back. */}
      <Tabs value={tab} onValueChange={setTab} inert={saving}>
        <TabsList className={TABS_LIST}>
          <TabsTrigger className={TAB} value="general">General</TabsTrigger>
          <TabsTrigger className={TAB} value="workflow">Workflow</TabsTrigger>
          <TabsTrigger className={TAB} value="checks">Checks</TabsTrigger>
          <TabsTrigger className={TAB} value="ageing">Ageing</TabsTrigger>
          <TabsTrigger className={TAB} value="billTypes">Bill categories</TabsTrigger>
          <TabsTrigger className={TAB} value="deductions">
            Deduction types
            {ownDeductions.length ? (
              <span className="rounded-full bg-amber-100 px-1.5 py-px text-[10px] font-semibold text-amber-800" title={`${ownDeductions.length} project${ownDeductions.length === 1 ? ' has its' : 's have their'} own deduction settings`}>
                {ownDeductions.length} own
              </span>
            ) : null}
          </TabsTrigger>
          <TabsTrigger className={TAB} value="noteRules">Note rules</TabsTrigger>
          <TabsTrigger className={TAB} value="stages">Stages</TabsTrigger>
          <TabsTrigger className={TAB} value="projects">Projects & DGM offices</TabsTrigger>
          <TabsTrigger className={TAB} value="months">Month closure</TabsTrigger>
          <TabsTrigger className={TAB} value="quality">Data quality</TabsTrigger>
          <TabsTrigger className={TAB} value="security">Security & permissions</TabsTrigger>
        </TabsList>

        {/*
          The groups a finance admin looks for — amounts and GST, due dates and ageing, what counts as
          owed, alerts, and numbering — each a list: what the setting does on the left, its control on
          the right, so a long explanation no longer pushes the grid out of line. Amounts, rates and days
          carry their unit beside the figure.
        */}
        <TabsContent value="general" className="space-y-4">
          <SettingsGroup icon={Coins} title="Amounts & GST" description="How bills are worked out and when a bill counts as paid.">
            <SettingRow title="Amount tolerance" description="Receipts within this of the net count as fully received; net mismatches within it are not flagged.">
              <AffixInput prefix="₹" inputMode="decimal" disabled={!manage} value={settings.tolerance} onChange={(value) => setSettings({ tolerance: number(value) })} aria-label="Amount tolerance" />
            </SettingRow>
            <SettingRow title="Default GST rate" description="The rate a new bill starts with. CGST and SGST each take half; IGST the whole.">
              <AffixInput suffix="%" inputMode="decimal" disabled={!manage} value={settings.defaultGstRate} onChange={(value) => setSettings({ defaultGstRate: number(value) })} aria-label="Default GST rate" />
            </SettingRow>
            <SettingRow title="Round percentage deductions to the rupee" description="TDS, cess and other percentage deductions — as clients usually deduct them.">
              <Switch disabled={!manage} checked={settings.roundDeductionsToRupee} onCheckedChange={(value) => setSettings({ roundDeductionsToRupee: value })} aria-label="Round percentage deductions to the rupee" />
            </SettingRow>
            <SettingRow title="Round net to the rupee" description="As the legacy sheet's ROUND(Taxable + GST − Deductions, 0).">
              <Switch disabled={!manage} checked={settings.roundNetToRupee} onCheckedChange={(value) => setSettings({ roundNetToRupee: value })} aria-label="Round net to the rupee" />
            </SettingRow>
          </SettingsGroup>

          <SettingsGroup icon={CalendarClock} title="Due dates & ageing" description="When a bill falls due, and how its age is counted.">
            <SettingRow title="Default credit days" description="Due date = bill (or submission) date + credit days, unless the project or client sets its own.">
              <AffixInput suffix="days" inputMode="numeric" disabled={!manage} value={settings.defaultCreditDays} onChange={(value) => setSettings({ defaultCreditDays: number(value) })} aria-label="Default credit days" />
            </SettingRow>
            <SettingRow title="Default ageing basis" description="The date a bill's age is counted from in reports, unless a report picks another.">
              <Select disabled={!manage} value={settings.defaultAgeingBasis} onValueChange={(value) => setSettings({ defaultAgeingBasis: value as BillTrackingConfig['settings']['defaultAgeingBasis'] })}>
                <SelectTrigger aria-label="Default ageing basis">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {Object.entries(AGEING_BASIS_LABELS).map(([value, label]) => (
                    <SelectItem key={value} value={value}>
                      {label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </SettingRow>
            <SettingRow title="Old outstanding after" description="An unpaid bill older than this is listed in Exceptions as old outstanding.">
              <AffixInput suffix="days" inputMode="numeric" disabled={!manage} value={settings.oldOutstandingDays} onChange={(value) => setSettings({ oldOutstandingDays: number(value) })} aria-label="Old outstanding after (days)" />
            </SettingRow>
          </SettingsGroup>

          <SettingsGroup icon={Scale} title="What counts as owed" description="Which bills are in the outstanding, and over which years.">
            <SettingRow title="Count bills not yet raised" description="Off: a bill the client has not been sent is shown as “Not raised yet” and left out of billing, outstanding and ageing. On: it counts from the day it is entered, like any other bill.">
              <Switch disabled={!manage} checked={Boolean(settings.countUnraised)} onCheckedChange={(value) => setSettings({ countUnraised: value })} aria-label="Count bills not yet raised" />
            </SettingRow>
            <SettingRow title="Outstanding, ageing and retention cover every year" description="What a client owes does not end on 31 March. On: the dashboard counts what is owed over every year, and Outstanding and Ageing open on all years. Off: they follow the financial year. Retention always covers every year.">
              <Switch disabled={!manage} checked={settings.balancesAllYears !== false} onCheckedChange={(value) => setSettings({ balancesAllYears: value })} aria-label="Outstanding, ageing and retention cover every year" />
            </SettingRow>
          </SettingsGroup>

          <SettingsGroup icon={BellRing} title="Alerts & exceptions" description="What the Exceptions list and reminders flag.">
            <SettingRow title="No follow-up alert after" description="An unpaid bill with no follow-up recorded for this long — since its last follow-up, or since billing — is flagged.">
              <AffixInput suffix="days" inputMode="numeric" disabled={!manage} value={settings.noFollowUpDays} onChange={(value) => setSettings({ noFollowUpDays: number(value) })} aria-label="No follow-up alert after (days)" />
            </SettingRow>
            <SettingRow
              title="High-value bill threshold"
              description="Unpaid bills at or above this appear in Exceptions."
              note={settings.highValueThreshold ? <span className="font-medium text-slate-700">Now {formatINR(settings.highValueThreshold)}</span> : undefined}
            >
              <AffixInput prefix="₹" inputMode="decimal" disabled={!manage} value={settings.highValueThreshold} onChange={(value) => setSettings({ highValueThreshold: number(value) })} aria-label="High-value bill threshold" />
            </SettingRow>
          </SettingsGroup>

          <SettingsGroup icon={Hash} title="Numbering & markers" description="How new bills are numbered, and how proforma invoices are recognised.">
            <SettingRow
              title="Number new bills automatically"
              description={
                <>
                  Tokens <code className="rounded bg-slate-100 px-1 text-[11px]">{'{FY}'}</code> and <code className="rounded bg-slate-100 px-1 text-[11px]">{'{SEQ}'}</code>, the sequence padded to the digits set. Imported bills always keep their own numbers.
                </>
              }
            >
              <Switch disabled={!manage} checked={settings.numbering.enabled} onCheckedChange={(value) => setSettings({ numbering: { ...settings.numbering, enabled: value } })} aria-label="Number new bills automatically" />
            </SettingRow>
            {settings.numbering.enabled ? (
              <div className="grid grid-cols-1 gap-3 border-t border-slate-100 px-4 py-3.5 sm:grid-cols-[minmax(0,1fr)_8rem] sm:px-5">
                <FormField label="Pattern" htmlFor="numbering-pattern">
                  <Input id="numbering-pattern" className="font-mono text-[13px]" disabled={!manage} value={settings.numbering.pattern} onChange={(event) => setSettings({ numbering: { ...settings.numbering, pattern: event.target.value } })} />
                </FormField>
                <FormField label="Sequence digits" htmlFor="numbering-padding">
                  <NumberInput id="numbering-padding" inputMode="numeric" className="text-right tabular-nums" disabled={!manage} value={settings.numbering.padding} onValue={(padding) => setSettings({ numbering: { ...settings.numbering, padding: padding ?? 0 } })} />
                </FormField>
                <p className="flex flex-wrap items-center gap-2 text-xs text-slate-500 sm:col-span-2">
                  Next number looks like
                  <span className="rounded-md border border-emerald-200 bg-emerald-50 px-2 py-0.5 font-mono text-[12px] font-medium text-emerald-800">
                    {formatBillNumber(settings.numbering.pattern, lookups.currentFy, 1, settings.numbering.padding)}
                  </span>
                </p>
              </div>
            ) : null}
            <SettingRow title="PI marker" description="The “Bill / PI” value (legacy TAXABLE / ADVANCE) that marks a proforma invoice for the PI report.">
              <Input className="text-center font-medium uppercase" maxLength={20} disabled={!manage} value={settings.piMarker} onChange={(event) => setSettings({ piMarker: event.target.value.toUpperCase() })} aria-label="PI marker" />
            </SettingRow>
          </SettingsGroup>
        </TabsContent>

        <TabsContent value="workflow">
          {/* Remounted after a save, so the "Removed steps — Restore" list lasts until Save. */}
          <WorkflowSettings key={opened.settings.updatedAt ?? 'unsaved'} rule={settings.certificationBeforeReceipt} onRuleChange={(rule) => setSettings({ certificationBeforeReceipt: rule })} debitNotes={settings.debitNoteCertification ?? 'none'} onDebitNotesChange={(debitNoteCertification) => setSettings({ debitNoteCertification })} steps={settings.workflowSteps} onStepsChange={(workflowSteps) => setSettings({ workflowSteps })} disabled={!manage} />
        </TabsContent>

        <TabsContent value="checks">
          <ChecksSettings levels={btCheckLevels(settings.checks)} saved={btCheckLevels(opened.settings.checks)} disabled={!manage} onChange={(key, level) => setSettings({ checks: { ...btCheckLevels(settings.checks), [key]: level } })} />
        </TabsContent>

        <TabsContent value="ageing">
          <Card className="border-slate-200 bg-white shadow-sm">
            <CardContent className="space-y-3 p-4">
              <SectionHeader descriptionAs="info" title="Ageing buckets" as="h3" description="Contiguous from day 0; the last bucket is open-ended. Changing them re-buckets every report immediately." />
              <div className={cn(BUCKET_ROW, 'text-xs font-medium text-slate-600')} aria-hidden="true">
                <span>From day</span>
                <span>To day</span>
                <span>Name</span>
                <span className="w-10" />
              </div>
              {settings.ageingBuckets.map((bucket, index) => (
                <div key={index} className={BUCKET_ROW}>
                  <NumberInput aria-label="From day" inputMode="numeric" disabled={!manage} value={bucket.from} onValue={(from) => setSettings({ ageingBuckets: settings.ageingBuckets.map((entry, position) => (position === index ? { ...entry, from: from ?? 0 } : entry)) })} />
                  <NumberInput aria-label="To day" inputMode="numeric" disabled={!manage} placeholder="open-ended" value={bucket.to} optional onValue={(to) => setSettings({ ageingBuckets: settings.ageingBuckets.map((entry, position) => (position === index ? { ...entry, to: to ?? null } : entry)) })} />
                  <Input aria-label="Label" disabled={!manage} value={bucket.label} onChange={(event) => setSettings({ ageingBuckets: settings.ageingBuckets.map((entry, position) => (position === index ? { ...entry, label: event.target.value } : entry)) })} />
                  <Button variant="ghost" size="icon" disabled={!manage || settings.ageingBuckets.length <= 1} aria-label="Remove bucket" onClick={() => setSettings({ ageingBuckets: settings.ageingBuckets.filter((_, position) => position !== index) })}>
                    <Trash2 className="h-4 w-4" />
                  </Button>
                </div>
              ))}
              {manage ? (
                <Button variant="outline" size="sm" className="gap-1.5" onClick={() => setSettings({ ageingBuckets: [...settings.ageingBuckets, { from: 0, to: null, label: 'New' }] })}>
                  <Plus className="h-4 w-4" /> Add bucket
                </Button>
              ) : null}
              <p className="text-xs text-muted-foreground">{validateAgeingBuckets(settings.ageingBuckets) ?? 'Buckets are valid.'}</p>
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="billTypes">
          <BillCategoriesEditor categories={config.billCategories} types={config.billTypes} disabled={!manage} onChange={(billCategories, billTypes) => setConfig((current) => ({ ...current, billCategories, billTypes }))} />
        </TabsContent>

        <TabsContent value="deductions">
          <DeductionTypesTab config={config} savedHeads={opened.deductionTypes} setConfig={setConfig} manage={manage} scope={deductionScope} setScope={setDeductionScope} />
        </TabsContent>

        <TabsContent value="noteRules">
          <NoteRulesSettings rules={settings.noteRules ?? []} onChange={(noteRules) => setSettings({ noteRules })} billCategories={config.billCategories} billTypes={config.billTypes} deductionTypes={config.deductionTypes} disabled={!manage} />
        </TabsContent>

        <TabsContent value="stages">
          <Card className="border-slate-200 bg-white shadow-sm">
            <CardContent className="space-y-3 p-4">
              <SectionHeader descriptionAs="info" title="Bill stage master" as="h3" description="Free-form stages (the legacy STAGES column) shown on the bill — separate from the approval workflow." actions={manage ? <Button size="sm" variant="outline" className="gap-1.5" onClick={() => setConfig((current) => ({ ...current, stages: [...current.stages, { id: newId('st'), name: '', sequence: current.stages.length + 1, active: true }] }))}><Plus className="h-4 w-4" /> Add stage</Button> : null} />
              <MasterTable
                rows={config.stages}
                disabled={!manage}
                allowDelete={() => true}
                onChange={(rows) => setConfig((current) => ({ ...current, stages: rows }))}
                columns={[
                  { label: 'Order', render: (row, set) => <NumberInput className="w-16" inputMode="numeric" value={row.sequence} onValue={(sequence) => set({ sequence: sequence ?? 0 })} aria-label="Order" /> },
                  { label: 'Name', className: 'min-w-[11rem]', render: (row, set) => <Input value={row.name} onChange={(event) => set({ name: event.target.value })} /> },
                  { label: 'Active', render: (row, set) => <Switch checked={row.active} onCheckedChange={(value) => set({ active: value })} /> },
                ]}
              />
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="projects">
          <Card className="border-slate-200 bg-white shadow-sm">
            <CardContent className="space-y-3 p-4">
              <SectionHeader descriptionAs="info" title="Project attributes for billing" as="h3" description="The project master has no DGM office, and its client link is optional — set them here (keyed to the master's project, never a second project list). Credit days override the client's payment terms." />
              <div className="overflow-auto rounded-lg border border-slate-200 md:max-h-[60vh]">
                <table className="w-full text-sm max-md:block">
                  <thead className="sticky top-0 z-10 bg-slate-50 text-[11px] font-semibold uppercase tracking-wider text-slate-500 max-md:hidden">
                    <tr>
                      <th className="px-3 py-2 text-left">Project</th>
                      <th className="px-3 py-2 text-left">DGM office</th>
                      <th className="px-3 py-2 text-left">Billing client</th>
                      <th className="px-3 py-2 text-left">Credit days</th>
                      <th className="px-3 py-2 text-left">Deduction types</th>
                    </tr>
                  </thead>
                  <tbody className="max-md:block">
                    {lookups.projects.map((project) => {
                      const profile = config.projectProfiles.find((entry) => entry.projectId === project.id) ?? { projectId: project.id };
                      const ownCount = { heads: profile.deductionTypes?.length ?? 0, basisRules: profile.valueBasisRules?.length ?? 0 };
                      const ownHeads = ownCount.heads + ownCount.basisRules;
                      const setProfile = (patch: Partial<typeof profile>) =>
                        setConfig((current) => ({ ...current, projectProfiles: [...current.projectProfiles.filter((entry) => entry.projectId !== project.id), { ...profile, ...patch }] }));
                      return (
                        <tr key={project.id} className={cn(CARD_ROW, 'first:border-t-0 md:first:border-t')}>
                          <td className="px-3 py-1.5 max-md:block max-md:p-0 max-md:font-medium md:w-[34%] md:min-w-[14rem]">
                            <ClampedText text={project.name} lines={2} />
                          </td>
                          <td className={cn('px-3 py-1.5 md:min-w-[8rem]', CARD_CELL)}>
                            <span className={CARD_LABEL}>DGM office</span>
                            <Input className={cn('h-9', CARD_CONTROL)} disabled={!manage} value={profile.dgmOffice ?? ''} onChange={(event) => setProfile({ dgmOffice: event.target.value || undefined })} list="bt-settings-dgm" aria-label={`DGM office of ${project.name}`} />
                          </td>
                          <td className={cn('px-3 py-1.5 md:min-w-[12rem]', CARD_CELL)}>
                            <span className={CARD_LABEL}>Billing client</span>
                            <SearchSelect
                              className={cn('h-9', CARD_CONTROL)}
                              disabled={!manage}
                              value={profile.clientId ?? ''}
                              emptyLabel={`From project master${project.clientName ? ` (${project.clientName})` : ''}`}
                              options={clientOptions}
                              onChange={(value) => setProfile({ clientId: value || undefined, clientName: lookups.clients.find((client) => client.id === value)?.name })}
                              aria-label={`Billing client of ${project.name}`}
                            />
                          </td>
                          <td className={cn('px-3 py-1.5', CARD_CELL)}>
                            <span className={CARD_LABEL}>Credit days</span>
                            <NumberInput className={cn('h-9 md:w-20', CARD_CONTROL)} inputMode="numeric" disabled={!manage} value={profile.creditDays} optional onValue={(creditDays) => setProfile({ creditDays })} aria-label={`Credit days for ${project.name}`} />
                          </td>
                          <td className={cn('px-3 py-1.5', CARD_CELL)}>
                            <span className={CARD_LABEL}>Deduction types</span>
                            {/* Open to view-only users too: it shows what the project uses. */}
                            <Button type="button" variant="ghost" size="sm" className={cn('h-8 gap-1 whitespace-nowrap px-2', ownHeads ? 'font-medium text-amber-800 hover:text-amber-900' : 'text-slate-500')} onClick={() => openProjectDeductions(project.id)} title={ownHeads ? `${[describeDeductionChanges(projectDeductionChanges(config, project.id)), ...projectBasisRules(config.projectProfiles, project.id).map((rule) => `Value basis: ${describeTerms(rule)}`)].filter(Boolean).join('; ')} — open` : 'Open this project’s deduction types'}>
                              {ownHeads ? `Own settings · ${ownSettingsCount(ownCount)}` : 'Default'}
                            </Button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
                <datalist id="bt-settings-dgm">
                  {['Rayagada', 'Cuttack', 'Jeypore', 'Angul', 'Berhampur', 'Bhubaneswar', ...lookups.dgmOffices].filter((value, index, all) => all.indexOf(value) === index).map((office) => (
                    <option key={office} value={office} />
                  ))}
                </datalist>
              </div>
              {lookups.allProjects ? null : <p className="text-xs text-muted-foreground">Only your assigned projects are listed.</p>}
              <SectionHeader descriptionAs="info" title={`Remembered import mappings (${config.projectMappings.length})`} as="h3" description="Excel project names the importer maps without asking." />
              {config.projectMappings.length === 0 ? <p className="text-sm text-muted-foreground">None yet — they are saved when you confirm a mapping during import.</p> : null}
              <ul className="divide-y divide-slate-100 text-sm">
                {config.projectMappings.map((mapping) => (
                  <li key={mapping.key} className="flex items-center justify-between gap-2 py-1.5">
                    <span className="min-w-0 break-words">
                      <b>{mapping.excelName}</b> → {mapping.projectName}
                    </span>
                    {manage ? (
                      <Button variant="ghost" size="icon" aria-label="Forget mapping" onClick={() => setConfig((current) => ({ ...current, projectMappings: current.projectMappings.filter((entry) => entry.key !== mapping.key) }))}>
                        <Trash2 className="h-4 w-4" />
                      </Button>
                    ) : null}
                  </li>
                ))}
              </ul>
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="months">
          <MonthClosure closed={settings.closedMonths} onChanged={takeClosedMonths} />
        </TabsContent>

        <TabsContent value="quality">
          <DataQuality />
        </TabsContent>

        <TabsContent value="security">
          <SecurityPanel />
        </TabsContent>
      </Tabs>
    </div>
  );
}

/** A head's figures a project can set, as the table edits them: a blank default % or GST % is `null` (cleared). */
const overridableFields = (row: DeductionTypeMaster): Omit<DeductionTypeOverride, 'deductionTypeId'> => ({
  active: row.active,
  calculation: row.calculation,
  defaultPercent: row.defaultPercent ?? null,
  percentBase: row.percentBase,
  baseLessTypeIds: row.baseLessTypeIds ?? [],
  gstApplicable: Boolean(row.gstApplicable),
  gstRate: row.gstRate ?? null,
});

/**
 * Settings → Deduction types. "All projects (default)" edits the master every project uses; choosing a
 * project shows its heads — the master with the project's own settings over it — and a change made
 * there applies to that project only (`deduction-types.ts`). The name, code, kind and order stay the
 * master's. A figure set back to the master's follows the master again.
 *
 * Which projects have settings of their own is always in view: a list under the picker (each project
 * with what it sets differently), a Projects column on the master, the tab's badge and the Projects
 * tab's Deduction types column.
 */
function DeductionTypesTab({ config, savedHeads, setConfig, manage, scope, setScope }: { config: BillTrackingConfig; /** The heads as saved: those can be switched off, not deleted. */ savedHeads: readonly DeductionTypeMaster[]; setConfig: React.Dispatch<React.SetStateAction<BillTrackingConfig>>; manage: boolean; scope: string; setScope: (scope: string) => void }) {
  const lookups = useLookups();
  const projectOptions = useProjectOptions();
  const projectName = (id: string) => lookups.projects.find((project) => project.id === id)?.name ?? `A project outside your list (${id})`;
  const ownSettings = projectsWithOwnDeductions(config.projectProfiles);
  const project = scope === 'default' ? null : scope;
  const overrides = projectOverrides(config.projectProfiles, project);
  const changes = projectDeductionChanges(config, project);
  const ownBasisRules = projectBasisRules(config.projectProfiles, project);
  const masterOf = (id: string) => config.deductionTypes.find((type) => type.id === id);
  const rows = project ? projectDeductionTypes(config, project) : config.deductionTypes;
  // Projects the picker offers: the user's, plus any with settings of their own the list leaves out.
  const pickable = [
    ...lookups.projects.map((entry) => ({ id: entry.id, name: entry.name })),
    ...ownSettings.filter((item) => !lookups.projects.some((entry) => entry.id === item.projectId)).map((item) => ({ id: item.projectId, name: projectName(item.projectId) })),
  ].sort((a, b) => a.name.localeCompare(b.name));
  if (project && !pickable.some((entry) => entry.id === project)) pickable.push({ id: project, name: projectName(project) });

  /** Stores the project's overrides on its profile; none left removes them. */
  const setOverrides = (next: DeductionTypeOverride[]) =>
    setConfig((current) => {
      if (!project) return current;
      const existing = current.projectProfiles.find((profile) => profile.projectId === project) ?? { projectId: project };
      const others = current.projectProfiles.filter((profile) => profile.projectId !== project);
      return { ...current, projectProfiles: [...others, { ...existing, deductionTypes: next.length ? next : undefined }] };
    });
  /** The table's rows back into overrides: only what differs from the master is kept. */
  const fromRows = (changed: DeductionTypeMaster[]) =>
    setOverrides(changed.reduce<DeductionTypeOverride[]>((acc, row) => {
      const master = masterOf(row.id);
      return master ? setOverride(acc, master, overridableFields(row)) : acc;
    }, []));
  const resetHead = (id: string) => setOverrides(overrides.filter((entry) => entry.deductionTypeId !== id));

  /** A cell the project has set for itself: marked, with the master's figure on hover. */
  const own = (row: DeductionTypeMaster, field: OverridableDeductionField, control: React.ReactNode) => {
    const master = masterOf(row.id);
    const differs = Boolean(project && master && differsFromMaster(master, overrides.find((entry) => entry.deductionTypeId === row.id), field));
    return (
      <div className={cn('rounded-md', differs && 'ring-2 ring-amber-400 ring-offset-1')} title={differs && master ? `This project’s own setting. Default: ${deductionFieldText(master, field, config.deductionTypes)}` : undefined}>
        {control}
      </div>
    );
  };
  const fixedText = (text: string) => <span className="block truncate px-1 text-sm text-slate-700">{text}</span>;
  // Value basis rules of this scope: the default ones, or the project's own (tried first).
  const defaultBasisRules = config.settings.valueBasisRules ?? [];
  const basisRules = project ? ownBasisRules : defaultBasisRules;
  const setBasisRules = (next: ValueBasisRule[]) =>
    setConfig((current) => {
      if (!project) return { ...current, settings: { ...current.settings, valueBasisRules: next } };
      const existing = current.projectProfiles.find((profile) => profile.projectId === project) ?? { projectId: project };
      const others = current.projectProfiles.filter((profile) => profile.projectId !== project);
      return { ...current, projectProfiles: [...others, { ...existing, valueBasisRules: next.length ? next : undefined }] };
    });
  // On a project, the sub categories enabled for it (and any a rule already names).
  const ruleBillTypes = project ? config.billTypes.filter((type) => isEnabledForProject(type, project) || basisRules.some((rule) => rule.billTypeIds.includes(type.id))) : config.billTypes;
  /** Every retention head taken "% of Value" — for this project, or in the default. */
  const takeRetentionOfValue = () => {
    const next = rows.map((row) => (isRetentionKind(row.kind) ? { ...row, percentBase: 'value' as const } : row));
    if (project) fromRows(next);
    else setConfig((current) => ({ ...current, deductionTypes: next }));
  };

  return (
    <div className="space-y-4">
    <Card className="border-slate-200 bg-white shadow-sm">
      <CardContent className="space-y-3 p-4">
        <SectionHeader
          descriptionAs="info"
          title={project ? `Deduction types · ${projectName(project)}` : 'Deduction type master'}
          as="h3"
          description={
            project
              ? 'This project’s heads: the master, with any settings of its own. A change here applies to this project only; marked cells differ from the default. Name, code, kind and order stay the master’s.'
              : 'The default every project uses. Add a new deduction head here — no code change. Kind decides how it is reported (statutory, retention ledger…). Codes BCESS … OTHER are what the importer posts legacy columns to.'
          }
          actions={
            !manage ? null : project ? (
              overrides.length ? (
                <Button size="sm" variant="outline" className="gap-1.5" onClick={() => setOverrides([])}>
                  <RotateCcw className="h-4 w-4" /> Use the default for every head
                </Button>
              ) : null
            ) : (
              <Button size="sm" variant="outline" className="gap-1.5" onClick={() => setConfig((current) => ({ ...current, deductionTypes: [...current.deductionTypes, { id: newId('dt'), name: '', code: '', kind: 'other', calculation: 'fixed', percentBase: 'taxable', sequence: current.deductionTypes.length + 1, active: true }] }))}>
                <Plus className="h-4 w-4" /> Add deduction
              </Button>
            )
          }
        />

        <div className="flex flex-col gap-3 rounded-lg border border-slate-200 bg-slate-50/70 p-3 sm:flex-row sm:items-center">
          <span className="shrink-0 text-sm font-medium text-slate-700">Configure for</span>
          <SearchSelect
            className="bg-white sm:w-80 sm:shrink-0"
            aria-label="Configure deduction types for"
            value={project ?? ''}
            onChange={(value) => setScope(value || 'default')}
            emptyLabel="All projects (default)"
            options={pickable.map((entry) => {
              const counted = ownSettings.find((item) => item.projectId === entry.id);
              const known = projectOptions.find((option) => option.value === entry.id);
              return { ...known, value: entry.id, label: entry.name, detail: [known?.detail, counted ? `own settings (${ownSettingsCount(counted)})` : ''].filter(Boolean).join(' · ') || undefined };
            })}
          />
          <p className="min-w-0 text-xs text-slate-600">
            {project ? (
              <button type="button" className="font-medium text-emerald-700 hover:underline" onClick={() => setScope('default')}>
                ← Back to the default
              </button>
            ) : ownSettings.length === 0 ? (
              'Every project uses the default. Choose a project to give it settings of its own.'
            ) : (
              `${ownSettings.length} project${ownSettings.length === 1 ? ' has its' : 's have their'} own settings — listed below. The other projects use the default.`
            )}
          </p>
        </div>

        {project ? (
          // Which view this is, in words: own settings (and what they are) or the default throughout.
          changes.length || ownBasisRules.length ? (
            <ProjectOwnSettings name={projectName(project)} heads={changes} basisRules={ownBasisRules} billTypes={config.billTypes} />
          ) : (
            <Notice tone="blue">{projectName(project)} uses the default for every head and the default value basis. Change a figure below, or add a value basis rule, to give it a setting of its own — only that differs; the rest keeps following the default.</Notice>
          )
        ) : ownSettings.length ? (
          // On the default: every project that differs from it, and how — so a change to the default
          // is made knowing who it does not reach. A grid of projects × heads, or grouped by setting.
          <OwnSettingsOverview config={config} projectName={projectName} onOpen={setScope} manage={manage} />
        ) : null}

        <MasterTable<DeductionTypeMaster>
          key={scope}
          rows={rows}
          disabled={!manage}
          allowDelete={(row) => !project && !savedHeads.some((type) => type.id === row.id)}
          onChange={(changed) => (project ? fromRows(changed) : setConfig((current) => ({ ...current, deductionTypes: changed })))}
          columns={[
            { label: 'Order', render: (row, set) => (project ? fixedText(String(row.sequence)) : <NumberInput className="w-16" inputMode="numeric" value={row.sequence} onValue={(sequence) => set({ sequence: sequence ?? 0 })} aria-label="Order" />) },
            { label: 'Name', className: 'min-w-[11rem]', render: (row, set) => (project ? fixedText(row.name) : <Input value={row.name} onChange={(event) => set({ name: event.target.value })} />) },
            { label: 'Code', render: (row, set) => (project ? fixedText(row.code) : <Input value={row.code} placeholder="From the name" onChange={(event) => set({ code: event.target.value.toUpperCase() })} />) },
            {
              label: 'Kind',
              render: (row, set) =>
                project ? (
                  fixedText(KIND_LABELS[row.kind] ?? row.kind)
                ) : (
                  // Radix opens even inside a disabled fieldset, so each picker is disabled itself.
                  <Select disabled={!manage} value={row.kind} onValueChange={(value) => set({ kind: value as DeductionTypeMaster['kind'] })}>
                    <SelectTrigger>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {DEDUCTION_KINDS.map((kind) => (
                        <SelectItem key={kind} value={kind}>
                          {KIND_LABELS[kind]}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                ),
            },
            {
              label: 'Calculation',
              render: (row, set) =>
                own(
                  row,
                  'calculation',
                  <Select disabled={!manage} value={row.calculation} onValueChange={(value) => set({ calculation: value as DeductionTypeMaster['calculation'] })}>
                    <SelectTrigger>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="fixed">Fixed amount</SelectItem>
                      <SelectItem value="percentage">Percentage</SelectItem>
                    </SelectContent>
                  </Select>,
                ),
            },
            { label: 'Default %', render: (row, set) => own(row, 'defaultPercent', <NumberInput className="w-20" inputMode="decimal" value={row.defaultPercent} optional onValue={(defaultPercent) => set({ defaultPercent })} aria-label="Default %" />) },
            {
              label: '% of',
              render: (row, set) =>
                own(
                  row,
                  'percentBase',
                  <Select disabled={!manage} value={row.percentBase} onValueChange={(value) => set({ percentBase: value as DeductionTypeMaster['percentBase'] })}>
                    <SelectTrigger>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="taxable">Taxable</SelectItem>
                      <SelectItem value="gross">Gross</SelectItem>
                      {/* The invoice's value basis (below); the taxable on a bill without one. */}
                      <SelectItem value="value">Value</SelectItem>
                    </SelectContent>
                  </Select>,
                ),
            },
            { label: 'Less (base)', render: (row, set) => own(row, 'baseLessTypeIds', <BaseLessPicker type={row} types={rows} onChange={(baseLessTypeIds) => set({ baseLessTypeIds })} disabled={!manage} />) },
            { label: 'GST on it', render: (row, set) => own(row, 'gstApplicable', <Switch checked={Boolean(row.gstApplicable)} onCheckedChange={(value) => set({ gstApplicable: value, gstRate: value ? (row.gstRate ?? config.settings.defaultGstRate) : row.gstRate })} aria-label="GST applicable on this deduction" />) },
            { label: 'GST %', render: (row, set) => own(row, 'gstRate', <NumberInput className="w-16" inputMode="decimal" disabled={!row.gstApplicable} value={row.gstApplicable ? row.gstRate : undefined} optional onValue={(gstRate) => set({ gstRate })} aria-label="GST rate on this deduction" />) },
            { label: 'Active', render: (row, set) => own(row, 'active', <Switch checked={row.active} onCheckedChange={(value) => set({ active: value })} aria-label={project ? `Offer ${row.name} on this project` : `${row.name} active`} />) },
            ...(project
              ? [
                  {
                    label: 'Setting',
                    render: (row: DeductionTypeMaster) =>
                      overrides.some((entry) => entry.deductionTypeId === row.id) ? (
                        <Button type="button" variant="ghost" size="sm" className="h-8 gap-1 px-2 text-amber-800" disabled={!manage} onClick={() => resetHead(row.id)} title="Use the default for this head on this project">
                          <RotateCcw className="h-3.5 w-3.5" /> Reset
                        </Button>
                      ) : (
                        <span className="px-1 text-xs text-slate-500">Default</span>
                      ),
                  },
                ]
              : []),
            ...(!project && ownSettings.length
              ? [
                  {
                    label: 'Projects',
                    // Not behind the disabled fieldset: view-only users can see who differs too.
                    free: true,
                    render: (row: DeductionTypeMaster) => {
                      const ids = projectsOverridingHead(config.projectProfiles, row.id);
                      if (!ids.length) return <span className="whitespace-nowrap px-1 text-xs text-slate-400">All default</span>;
                      return (
                        <Popover>
                          <PopoverTrigger asChild>
                            <Button type="button" variant="outline" size="sm" className="h-8 whitespace-nowrap border-amber-300 bg-amber-50 px-2 text-xs font-medium text-amber-800 hover:bg-amber-100" title={ids.map(projectName).join(', ')}>
                              {ids.length} own
                            </Button>
                          </PopoverTrigger>
                          <PopoverContent align="end" className="w-80 p-2">
                            <p className="px-2 pb-1 text-xs text-muted-foreground">Projects with their own setting for {row.name || 'this head'}</p>
                            <ul className="max-h-64 overflow-y-auto">
                              {ids.map((id) => {
                                const head = projectDeductionChanges(config, id).find((entry) => entry.deductionTypeId === row.id);
                                return (
                                  <li key={id}>
                                    <button type="button" className="w-full rounded-md px-2 py-1.5 text-left hover:bg-slate-50" onClick={() => setScope(id)}>
                                      <span className="block text-sm font-medium text-slate-900">{projectName(id)}</span>
                                      <span className="block text-xs text-slate-600">{head?.changes.map(changeWithDefault).join(', ')}</span>
                                    </button>
                                  </li>
                                );
                              })}
                            </ul>
                          </PopoverContent>
                        </Popover>
                      );
                    },
                  },
                ]
              : []),
          ]}
        />
        <p className="text-xs text-muted-foreground">
          A percentage deduction is taken of <b>Taxable</b> or <b>Gross</b>, less the deductions ticked under “Less (base)” — e.g. Income TDS = (Taxable − Mobilisation Advance) × rate. “GST on it” adds GST at the given % on top of the deduction (for charges the client recovers with GST).
          {' '}
          <b>Value</b> is the invoice’s value basis (below) — the taxable on a bill without one.
          {project
            ? ' Bills of this project work out new and changed deduction lines this way; lines already saved stay as issued until edited. A head switched off in the default and on here is this project’s own.'
            : ' Every project uses these unless it has settings of its own — choose the project above.'}
        </p>
      </CardContent>
    </Card>
    <ValueBasisSettings
      title={project ? `Value basis · ${projectName(project)}` : 'Value basis · all projects'}
      rules={basisRules}
      onChange={setBasisRules}
      billCategories={config.billCategories}
      billTypes={ruleBillTypes}
      valueHeadNames={valueHeads(rows).map((type) => type.name)}
      onTakeRetentionOfValue={manage ? takeRetentionOfValue : undefined}
      scopeNote={
        project
          ? basisRules.length
            ? `${projectName(project)} tries its own rules first; an invoice none of them covers follows the default rules${defaultBasisRules.length ? ` (${defaultBasisRules.length})` : ' (none set)'}.`
            : `${projectName(project)} has no value basis of its own: its invoices follow the default rules${defaultBasisRules.length ? ` — ${defaultBasisRules.map((rule) => rule.name || describeTerms(rule)).join('; ')}` : ' (none set: the taxable is the value)'}. Add a rule to give it its own.`
          : undefined
      }
      disabled={!manage}
    />
    </div>
  );
}

/** Which other deductions are subtracted from a percentage deduction's base. */
function BaseLessPicker({ type, types, onChange, disabled }: { type: DeductionTypeMaster; types: DeductionTypeMaster[]; onChange: (ids: string[]) => void; disabled?: boolean }) {
  const selected = type.baseLessTypeIds ?? [];
  const others = types.filter((entry) => entry.id !== type.id);
  const label = type.calculation !== 'percentage' ? '—' : selected.length ? selected.map((id) => types.find((entry) => entry.id === id)?.name ?? id).join(', ') : 'Nothing';
  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button type="button" variant="outline" size="sm" disabled={disabled || type.calculation !== 'percentage'} className="h-9 max-w-[200px] justify-start truncate font-normal" title={label}>
          <span className="truncate">{type.calculation === 'percentage' ? `− ${label}` : '—'}</span>
        </Button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-72 p-2">
        <p className="px-2 pb-1 text-xs text-muted-foreground">
          {type.name || 'This deduction'} = ({type.percentBase === 'gross' ? 'Gross' : type.percentBase === 'value' ? 'Value' : 'Taxable'} − ticked) × %
        </p>
        <ul className="max-h-64 overflow-y-auto">
          {others.map((entry) => (
            <li key={entry.id}>
              <label className="flex items-center gap-2 rounded-md px-2 py-1.5 text-sm hover:bg-slate-50">
                <Checkbox checked={selected.includes(entry.id)} onCheckedChange={(checked) => onChange(checked ? [...selected, entry.id] : selected.filter((id) => id !== entry.id))} />
                {entry.name}
              </label>
            </li>
          ))}
        </ul>
      </PopoverContent>
    </Popover>
  );
}

/** A titled group of settings: a card with an icon header and its rows. */
function SettingsGroup({ icon: Icon, title, description, children }: { icon: typeof Coins; title: string; description: string; children: React.ReactNode }) {
  return (
    <section className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm">
      <header className="flex items-start gap-3 border-b border-slate-200 bg-slate-50/70 px-4 py-3 sm:px-5">
        <span className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-emerald-100 text-emerald-700" aria-hidden="true">
          <Icon className="h-4 w-4" />
        </span>
        <div className="min-w-0">
          <h3 className="flex items-center gap-1.5 text-sm font-semibold text-slate-900">
            {title}
            <InfoTip label={`About “${title}”`}>{description}</InfoTip>
          </h3>

        </div>
      </header>
      <div className="divide-y divide-slate-100">{children}</div>
    </section>
  );
}

/** One setting: its name and (i) on the left, its control on the right (beneath it on a phone). */
function SettingRow({ title, description, note, children }: { title: string; description?: React.ReactNode; /** Shown under the name — for a live figure, not an explanation. */ note?: React.ReactNode; children: React.ReactNode }) {
  return (
    <div className="flex flex-col gap-2.5 px-4 py-3.5 sm:flex-row sm:items-center sm:justify-between sm:gap-6 sm:px-5">
      <div className="min-w-0">
        <p className="flex items-center gap-1.5 text-sm font-medium text-slate-800">
          {title}
          {description ? <InfoTip label={`About “${title}”`}>{description}</InfoTip> : null}
        </p>
        {note ? <p className="mt-0.5 text-xs text-slate-600">{note}</p> : null}
      </div>
      <div className="flex shrink-0 sm:w-56 sm:justify-end [&>button[role=switch]]:ml-auto sm:[&>button[role=switch]]:ml-0">{children}</div>
    </div>
  );
}

/**
 * The text a number box shows: what is being typed while it has focus ("0." on its way to "0.5"),
 * the stored number otherwise — so a box that stores numbers keystroke by keystroke never eats a ".".
 */
function useNumberDraft(value: number | string | undefined | null) {
  const [draft, setDraft] = useState<string | null>(null);
  const stored = value === undefined || value === null ? '' : String(value);
  return {
    value: draft ?? stored,
    onFocus: () => setDraft(stored),
    onBlur: () => setDraft(null),
    typed: (text: string) => setDraft(text),
  };
}

/** A number with its unit beside it: ₹ before an amount, % or "days" after. */
function AffixInput({ prefix, suffix, value, onChange, ...props }: { prefix?: string; suffix?: string; value: string | number; onChange: (value: string) => void; disabled?: boolean; inputMode?: 'decimal' | 'numeric'; 'aria-label': string }) {
  const draft = useNumberDraft(value);
  return (
    <div className="relative w-full">
      {prefix ? <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-sm text-slate-400" aria-hidden="true">{prefix}</span> : null}
      <Input
        {...props}
        value={draft.value}
        onFocus={draft.onFocus}
        onBlur={draft.onBlur}
        onChange={(event) => {
          draft.typed(event.target.value);
          onChange(event.target.value);
        }}
        className={cn('text-right tabular-nums', prefix && 'pl-7', suffix && (suffix.length > 1 ? 'pr-12' : 'pr-7'))}
      />
      {suffix ? <span className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-sm text-slate-400" aria-hidden="true">{suffix}</span> : null}
    </div>
  );
}

/** A plain number box that keeps what is typed while focused; a blank box is 0, or undefined when `optional`. */
function NumberInput({ value, onValue, optional = false, ...props }: { value: number | undefined | null; onValue: (value: number | undefined) => void; optional?: boolean } & Omit<React.ComponentProps<typeof Input>, 'value' | 'onChange' | 'onFocus' | 'onBlur'>) {
  const draft = useNumberDraft(value);
  return (
    <Input
      {...props}
      value={draft.value}
      onFocus={draft.onFocus}
      onBlur={draft.onBlur}
      onChange={(event) => {
        draft.typed(event.target.value);
        onValue(event.target.value.trim() === '' ? (optional ? undefined : 0) : number(event.target.value));
      }}
    />
  );
}

/** From a tablet up a table; on a phone each row is a card, its columns one under the other with their names. */
const CARD_ROW = 'border-t border-slate-100 max-md:block max-md:space-y-2 max-md:p-3';
const CARD_CELL = 'max-md:flex max-md:items-center max-md:justify-between max-md:gap-3 max-md:p-0';
const CARD_LABEL = 'text-xs font-medium text-slate-600 md:hidden';
const CARD_CONTROL = 'max-md:w-3/5 max-md:shrink-0';

/** `free` columns are left outside the disabled fieldset — read-only information that stays clickable. */
function MasterTable<T extends { id: string }>({ rows, columns, onChange, disabled, allowDelete }: { rows: T[]; columns: { label: string; free?: boolean; className?: string; render: (row: T, set: (patch: Partial<T>) => void) => React.ReactNode }[]; onChange: (rows: T[]) => void; disabled?: boolean; allowDelete?: (row: T) => boolean }) {
  return (
    <div className="overflow-auto rounded-lg border border-slate-200 md:max-h-[60vh]">
      <table className="w-full text-sm max-md:block">
        <thead className="sticky top-0 z-10 bg-slate-50 text-[11px] font-semibold uppercase tracking-wider text-slate-500 max-md:hidden">
          <tr>
            {columns.map((column) => (
              <th key={column.label} className={cn('px-2 py-2 text-left', column.className)}>
                {column.label}
              </th>
            ))}
            <th className="w-10" />
          </tr>
        </thead>
        <tbody className="max-md:block">
          {rows.map((row) => (
            <tr key={row.id} className={cn(CARD_ROW, 'first:border-t-0 md:first:border-t')}>
              {columns.map((column) => (
                <td key={column.label} className={cn('px-2 py-1.5', CARD_CELL)}>
                  <span className={CARD_LABEL}>{column.label}</span>
                  <div className={CARD_CONTROL}>
                    {column.free ? (
                      column.render(row, () => undefined)
                    ) : (
                      <fieldset disabled={disabled} className="contents">
                        {column.render(row, (patch) => onChange(rows.map((entry) => (entry.id === row.id ? { ...entry, ...patch } : entry))))}
                      </fieldset>
                    )}
                  </div>
                </td>
              ))}
              <td className="px-2 max-md:block max-md:p-0 max-md:text-right max-md:empty:hidden">
                {!disabled && allowDelete?.(row) ? (
                  <Button variant="ghost" size="icon" aria-label="Remove" onClick={() => onChange(rows.filter((entry) => entry.id !== row.id))}>
                    <Trash2 className="h-4 w-4 text-rose-600" />
                  </Button>
                ) : null}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** Closes and reopens months. Each is saved at once; `onChanged` gives the page the months now closed. */
function MonthClosure({ closed, onChanged }: { closed: string[]; onChanged: (closedMonths: string[]) => void }) {
  const lookups = useLookups();
  const { can, reload } = useBt();
  const { toast } = useToast();
  const [fy, setFy] = useState(lookups.currentFy);
  const [busy, setBusy] = useState<string | null>(null);
  const [reopening, setReopening] = useState<string | null>(null);
  const [reason, setReason] = useState('');
  const [problem, setProblem] = useState<string | null>(null);
  const allowed = can('Settings', 'Close Month');
  const change = async (month: string, action: 'close' | 'reopen', why?: string) => {
    setBusy(month);
    try {
      const result = await btFetch<{ closedMonths: string[] }>('config/months', { body: { month, action, reason: why } });
      onChanged(result.closedMonths);
      toast({ title: `${monthLabel(month)} ${action === 'close' ? 'closed' : 'reopened'}` });
      // The rest of the module reads the closed months too.
      await reload();
    } finally {
      setBusy(null);
    }
  };
  const close = (month: string) => void change(month, 'close').catch((caught) => toast({ title: 'Could not close the month', description: caught instanceof Error ? caught.message : undefined, variant: 'destructive' }));
  const askToReopen = (month: string) => {
    setReason('');
    setProblem(null);
    setReopening(month);
  };
  /** Throws when it cannot be done, which keeps the question open with the reason typed. */
  const reopen = async () => {
    if (!reopening) return;
    if (!reason.trim()) {
      setProblem('Give a reason.');
      throw new Error('No reason given.');
    }
    setProblem(null);
    try {
      await change(reopening, 'reopen', reason.trim());
    } catch (caught) {
      setProblem(caught instanceof Error ? caught.message : 'The month could not be reopened.');
      throw caught;
    }
  };
  return (
    <Card className="border-slate-200 bg-white shadow-sm">
      <CardContent className="space-y-3 p-4">
        <SectionHeader descriptionAs="info" title="Month closure" as="h3" description="A closed month takes no new, changed, deleted or cancelled bills and receipts dated in it, except from someone with Close Month. Reopening needs a reason. Both are saved at once and kept in the audit trail." actions={<FySelect value={fy} onChange={setFy} allowAll={false} />} />
        <div className="grid grid-cols-1 gap-2 min-[360px]:grid-cols-2 sm:grid-cols-3 lg:grid-cols-4">
          {financialYearMonths(fy).map((month) => {
            const isClosed = closed.includes(month);
            return (
              <div key={month} className="flex items-center justify-between gap-2 rounded-lg border border-slate-200 bg-white px-3 py-2">
                <span className="min-w-0 text-sm font-medium">{monthLabel(month)}</span>
                <span className="flex shrink-0 items-center gap-1 sm:gap-2">
                  {isClosed ? <StatusBadge tone="neutral">Closed</StatusBadge> : <StatusBadge tone="success">Open</StatusBadge>}
                  {allowed ? (
                    <Button size="icon" variant="ghost" className="h-7 w-7" disabled={busy !== null} title={isClosed ? 'Reopen' : 'Close'} aria-label={isClosed ? `Reopen ${monthLabel(month)}` : `Close ${monthLabel(month)}`} onClick={() => (isClosed ? askToReopen(month) : close(month))}>
                      {isClosed ? <Unlock className="h-4 w-4" /> : <Lock className="h-4 w-4" />}
                    </Button>
                  ) : null}
                </span>
              </div>
            );
          })}
        </div>
      </CardContent>
      <ConfirmDialog
        open={reopening !== null}
        onOpenChange={(open) => !open && setReopening(null)}
        title={reopening ? `Reopen ${monthLabel(reopening)}?` : 'Reopen the month?'}
        description="Bills and receipts dated in it can be changed again."
        confirmLabel="Reopen"
        onConfirm={reopen}
      >
        <FormField label="Reason *" htmlFor="reopen-reason" hint={problem ? <span role="alert" className="text-rose-700">{problem}</span> : undefined}>
          <Textarea id="reopen-reason" rows={3} value={reason} onChange={(event) => setReason(event.target.value)} />
        </FormField>
      </ConfirmDialog>
    </Card>
  );
}

function DataQuality() {
  const { data, loading, error, reload } = useBtQuery<{ checks: { key: string; label: string; count: number }[]; billCount: number }>('config/data-quality');
  if (loading && !data) return <BtLoading />;
  return (
    <Card className="border-slate-200 bg-white shadow-sm">
      <CardContent className="space-y-3 p-4">
        <SectionHeader descriptionAs="info" title="Data quality" icon={Database} as="h3" description={data ? `Checks over all ${data.billCount} live bills in your scope — most useful straight after a workbook migration.` : undefined} />
        <BtError message={error} onRetry={reload} />
        <ul className="divide-y divide-slate-100">
          {data?.checks.map((check) => (
            <li key={check.key} className="flex items-center justify-between gap-2 py-2 text-sm">
              <span>{check.label}</span>
              {check.count ? (
                // The register works the check out itself, so it opens on every bill counted here.
                <Link className="shrink-0 font-semibold text-amber-700 hover:underline" href={`/bill-tracking/bills?check=${encodeURIComponent(check.key)}&fy=all`}>
                  {check.count.toLocaleString('en-IN')} bill{check.count === 1 ? '' : 's'} →
                </Link>
              ) : (
                <StatusBadge tone="success">OK</StatusBadge>
              )}
            </li>
          ))}
        </ul>
      </CardContent>
    </Card>
  );
}

const PROBE_COLLECTIONS = ['billTrackingBills', 'billTrackingCollections', 'billTrackingRetention', 'billTrackingFollowUps', 'billTrackingComments', 'billTrackingDocuments', 'billTrackingTargets', 'billTrackingActivity', 'billTrackingImportJobs', 'billTrackingConfig'];

/** Each permission by its name in Access Management, and what it lets a person do. */
const PERMISSIONS: [string, string][] = [
  ['View Module', 'Opens Bill Tracking.'],
  ['All Projects · View', 'Covers every project. Without it a person sees the projects granted to them, and no others.'],
  ['Dashboard · View', 'Opens the dashboard.'],
  ['Bills · View', 'Sees bills and adds comments. Opens the module too.'],
  ['Bills · Add, Edit, Delete', 'Adds, changes and deletes bills. Edit also covers documents.'],
  ['Bills · Submit, Verify, Approve, Raise', 'Moves bills on, where the step in Workflow asks for it.'],
  ['Bills · Certify', 'Records, changes or removes the client’s certified figures.'],
  ['Bills · Edit After Approval', 'Changes amounts once they are locked, with a reason.'],
  ['Bills · Override Status', 'Sets a payment status by hand, with a reason.'],
  ['Collections · View, Add, Edit', 'Sees, records and corrects receipts.'],
  ['Collections · Verify, Cancel', 'Verifies receipts, which reduces the outstanding, and cancels them.'],
  ['Collections · Hold Unallocated', 'Keeps part of a receipt without putting it to a bill.'],
  ['Retention · View, Manage', 'Sees the retention ledger; records and cancels releases.'],
  ['Follow-ups · View, Add, Edit', 'Sees and records follow-ups; marks promises kept or missed.'],
  ['Targets · View, Manage', 'Sees and sets collection targets.'],
  ['Reports · View', 'Opens Reports, Ageing and Deductions.'],
  ['Reports · Export', 'Shows Export on lists and reports. Without it there is no Export button.'],
  ['Import · View, Import, Rollback', 'Sees, runs and undoes workbook imports.'],
  ['Settings · View, Manage, Close Month', 'Sees and changes these settings; closes and reopens months.'],
];

function SecurityPanel() {
  const [results, setResults] = useState<{ name: string; open: boolean; message: string }[] | null>(null);
  const [running, setRunning] = useState(false);
  const run = async () => {
    setRunning(true);
    const outcome = [];
    for (const name of PROBE_COLLECTIONS) {
      try {
        const snapshot = await getDocs(query(collection(db, name), limit(1)));
        outcome.push({ name, open: true, message: snapshot.empty ? 'Readable from the browser (empty)' : 'READABLE from the browser' });
      } catch (caught) {
        const code = (caught as { code?: string }).code ?? '';
        outcome.push({ name, open: false, message: code === 'permission-denied' ? 'Closed to clients' : code || 'Closed' });
      }
    }
    setResults(outcome);
    setRunning(false);
  };
  return (
    <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
      <Card className="border-slate-200 bg-white shadow-sm">
        <CardContent className="space-y-3 p-4">
          <SectionHeader descriptionAs="info" title="Check security rules" icon={ShieldCheck} as="h3" description="Bill Tracking reads and writes only through its API. This tries each collection directly from your browser — every one should be closed. If any answer, copy the Bill Tracking blocks from firestore.rules into the Firebase console." />
          <Button size="sm" variant="outline" disabled={running} onClick={() => void run()}>
            {running ? 'Checking…' : 'Check security rules'}
          </Button>
          {results ? (
            <ul className="space-y-1 text-sm">
              {results.map((result) => (
                <li key={result.name} className="flex items-center justify-between gap-2">
                  <code className="text-xs">{result.name}</code>
                  <StatusBadge tone={result.open ? 'danger' : 'success'}>{result.message}</StatusBadge>
                </li>
              ))}
            </ul>
          ) : null}
          {results?.some((result) => result.open) ? <Notice tone="rose" title="Rules need updating">Any signed-in user can read some of these directly, whatever projects they were given. Deploy the Bill Tracking blocks in firestore.rules to the console.</Notice> : null}
        </CardContent>
      </Card>
      <Card className="border-slate-200 bg-white shadow-sm">
        <CardContent className="space-y-3 p-4">
          <SectionHeader descriptionAs="info" title="Permissions" as="h3" description="Given in Settings → Access Management under “Bill Tracking”, to a role or a person. Given for one project, a permission works for that project: it opens the module and allows the action there, and nowhere else. All Projects, Import and Settings belong to the module as a whole and cannot be given for one project." />
          <dl className="divide-y divide-slate-100 text-sm">
            {PERMISSIONS.map(([name, allows]) => (
              <div key={name} className="grid grid-cols-1 gap-x-4 gap-y-0.5 py-2 sm:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
                <dt className="font-medium text-slate-800">{name}</dt>
                <dd className="text-slate-600">{allows}</dd>
              </div>
            ))}
          </dl>
          <Link className="text-xs font-medium text-emerald-700 hover:underline" href="/settings/access-management">
            Open Access Management →
          </Link>
        </CardContent>
      </Card>
    </div>
  );
}
