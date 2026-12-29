'use client';

import { useEffect, useState } from 'react';
import { Loader2, Plus, Save, Trash2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { useToast } from '@/hooks/use-toast';
import {
  HR_APPROVAL_STAGE_LABELS,
  INTERVIEW_ROUNDS,
  REQUIREMENT_PRIORITIES,
  type HrSettings,
} from '@/lib/hr-requirement';
import { compactHrFieldOverrides } from '@/lib/hr-field-control';
import { HR_FORMS } from '@/lib/hr-fields';
import { HrControlError, saveHrSettings, type HrSettingsPatch } from '@/lib/hr-requirement-service';
import { HrAccessDenied, HrAlertNotice, HrLoader, HrSection } from './hr-ui';
import { useHrConfig, useHrPermissions } from './use-hr-config';
import { HR_APPROVAL_SETTINGS_PATHS, HrApprovalSettings } from './settings-approvals';
import { HrFieldControlSettings } from './settings-field-control';
import { HrOfferLetterSettings } from './settings-offer-letter';
import { OfferEmailSettingsSection } from './settings-offer-email';
import { HrInterviewOfficeHubSettings } from './settings-interview-office-hub';
import { HrInterviewEmailSettings } from './settings-interview-email';
import { HrMastersSettings } from './settings-masters';
import { HrDeletedRecords } from './settings-deleted-records';
import { HrDocumentSettings } from './settings-documents';
import { HrAutomationSettings } from './settings-automation';
import { HrChipToggle } from './hr-multi-picker';
import { HR_CTC_BASES } from '@/lib/hr-ctc';
import { cn } from '@/lib/utils';
import { HrHeroBanner } from './hr-hero';
import { ComplianceSettingsTab } from './compliance/settings';

/** Who an escalation level can notify, in words. */
const ESCALATION_AUDIENCES = [
  { value: 'RECRUITER', label: 'Recruiter' },
  { value: 'REQUESTING_MANAGER', label: 'Requesting manager' },
  { value: 'DEPARTMENT_HOD', label: 'Department head' },
  { value: 'HR_MANAGER', label: 'HR manager' },
  { value: 'HR_HEAD', label: 'HR head' },
  { value: 'DIRECTOR', label: 'Director' },
] as const;

/**
 * HR settings, spec section 58.
 *
 * Everything the module's behaviour depends on is configurable from here rather than hard-coded:
 * the masters, every approval (on/off, chains and who approves each stage — settings-approvals.tsx),
 * every form's fields (settings-field-control.tsx), the CTC tolerance that decides when a
 * compensation approval is raised, the SLA targets and escalation ladder, the document checklist and
 * the notification events.
 *
 * Saves are per-section rather than one giant form. A settings screen that writes every section on
 * every save turns an SLA tweak into a rewrite of the approval matrix, which is how a careful edit
 * ends up clobbering somebody else's.
 */

type SectionKey = keyof HrSettings;

const TABS = [
  'general', 'automation', 'masters', 'approvals', 'fields', 'compensation', 'sla', 'offers', 'letter', 'appointment', 'documents', 'interviews', 'referrals', 'notifications', 'compliance', 'deleted',
] as const;
type TabKey = (typeof TABS)[number];

/** A link such as /hr/settings#approvals (the service's error messages point here) opens that tab. */
function tabFromHash(): TabKey {
  if (typeof window === 'undefined') return 'general';
  const fromHash = window.location.hash.replace('#', '') as TabKey;
  return TABS.includes(fromHash) ? fromHash : 'general';
}

export default function HrSettingsHub() {
  const { toast } = useToast();
  const { settings, actor, loading, refreshSettings, users, departments, projects } = useHrConfig();
  const permissions = useHrPermissions();

  const [draft, setDraft] = useState<HrSettings>(settings);
  const [savingSection, setSavingSection] = useState<string | null>(null);
  const [tab, setTab] = useState<TabKey>(tabFromHash);
  const [complianceOpened, setComplianceOpened] = useState(() => tabFromHash() === 'compliance');

  useEffect(() => {
    setDraft(settings);
  }, [settings]);

  const changeTab = (value: string) => {
    setTab(value as TabKey);
    if (value === 'compliance') setComplianceOpened(true);
    window.history.replaceState(null, '', `#${value}`);
  };

  const canEdit = permissions.can('Edit', 'Settings');

  const save = (section: SectionKey, label: string) =>
    persist(section, { [section]: draft[section] } as HrSettingsPatch, [section], label);

  /** Writes `paths` from `patch` (whole), then reloads, under the saving marker `key`. */
  const persist = async (key: string, patch: HrSettingsPatch, paths: string[], label: string) => {
    if (!actor) return;
    setSavingSection(key);
    try {
      await saveHrSettings(actor.organizationId, patch, actor, paths);
      await refreshSettings();
      toast({ title: `${label} saved` });
    } catch (error) {
      toast({
        title: 'Could not save',
        description: error instanceof HrControlError || error instanceof Error ? error.message : 'Something went wrong.',
        variant: 'destructive',
      });
    } finally {
      setSavingSection(null);
    }
  };

  const SaveButton = ({ section, label }: { section: SectionKey; label: string }) =>
    canEdit ? (
      <Button size="sm" onClick={() => save(section, label)} disabled={savingSection === section} className="gap-1.5">
        {savingSection === section ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Save className="h-3.5 w-3.5" />} Save
      </Button>
    ) : null;

  if (loading) return <HrLoader label="Loading settings…" />;
  if (!permissions.can('View', 'Settings')) return <HrAccessDenied what="HR settings" />;

  return (
    <div>
      <HrHeroBanner
        eyebrow="PEOPLE & CULTURE · CONFIGURATION"
        title="HR Settings"
        subtitle="Masters, approvals, form fields, SLAs, letters and notifications for the HR module."
      />

      {!canEdit && (
        <div className="mb-3">
          <HrAlertNotice tone="blue" title="Read only">
            You can view the configuration but not change it.
          </HrAlertNotice>
        </div>
      )}

      <Tabs value={tab} onValueChange={changeTab}>
        <TabsList className="mb-3 w-full justify-start overflow-x-auto">
          <TabsTrigger value="general">General</TabsTrigger>
          <TabsTrigger value="automation">AI &amp; automation</TabsTrigger>
          <TabsTrigger value="masters">Masters</TabsTrigger>
          <TabsTrigger value="approvals">Approvals</TabsTrigger>
          <TabsTrigger value="fields">Form fields</TabsTrigger>
          <TabsTrigger value="compensation">CTC rules</TabsTrigger>
          <TabsTrigger value="sla">SLA &amp; escalation</TabsTrigger>
          <TabsTrigger value="offers">Offers</TabsTrigger>
          <TabsTrigger value="letter">Offer letter</TabsTrigger>
          <TabsTrigger value="appointment">Appointment letter</TabsTrigger>
          <TabsTrigger value="documents">Documents</TabsTrigger>
          <TabsTrigger value="interviews">Interviews</TabsTrigger>
          <TabsTrigger value="referrals">Referrals</TabsTrigger>
          <TabsTrigger value="notifications">Notifications</TabsTrigger>
          {permissions.can('Manage Setup', 'Labour Compliance') && <TabsTrigger value="compliance">Labour compliance</TabsTrigger>}
          <TabsTrigger value="deleted">Deleted records</TabsTrigger>
        </TabsList>

        {/* ── Labour compliance ── kept by the server, not in HR's settings document */}
        {/* Loaded when first opened, then kept, so moving between tabs does not lose what is typed. */}
        {complianceOpened && (
          <TabsContent value="compliance" forceMount className="data-[state=inactive]:hidden">
            <ComplianceSettingsTab />
          </TabsContent>
        )}

        {/* ── General ── */}
        <TabsContent value="general">
          <HrSection
            title="General controls"
            description="How strict the module is about justification, sanctioned strength and duplicates."
            actions={<SaveButton section="general" label="General settings" />}
          >
            <div className="space-y-3">
              {(
                [
                  ['requireJustificationForNewPositions', 'Require a business justification for new positions', 'Spec section 10.'],
                  ['blockAboveSanctionedStrength', 'Block requirements above sanctioned strength', 'Off by default — they route to Finance and management instead of being refused.'],
                  ['warnOnDuplicateRequirement', 'Warn about duplicate requirements', 'Advisory only; the requester can still proceed (spec section 11).'],
                  ['allowEmergencyRequirements', 'Allow emergency requirements', ''],
                ] as const
              ).map(([key, label, hint]) => (
                <label key={key} className="flex items-start justify-between gap-4 rounded-lg border border-slate-200 bg-white px-3 py-2.5">
                  <span className="min-w-0">
                    <span className="block text-sm font-medium text-slate-800">{label}</span>
                    {hint && <span className="mt-0.5 block text-[11px] text-muted-foreground">{hint}</span>}
                  </span>
                  <Switch
                    checked={Boolean(draft.general[key])}
                    disabled={!canEdit}
                    onCheckedChange={value =>
                      setDraft(prev => ({ ...prev, general: { ...prev.general, [key]: value } }))
                    }
                  />
                </label>
              ))}

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
                <div>
                  <Label className="text-xs">Default target closure (days)</Label>
                  <Input
                    type="number"
                    inputMode="decimal"
                    disabled={!canEdit}
                    value={draft.general.defaultTargetClosureDays}
                    onChange={event =>
                      setDraft(prev => ({
                        ...prev,
                        general: { ...prev.general, defaultTargetClosureDays: Number(event.target.value) || 0 },
                      }))
                    }
                  />
                </div>
                <div>
                  <Label className="text-xs">Employee code prefix</Label>
                  <Input
                    disabled={!canEdit}
                    value={draft.general.employeeCodePrefix}
                    onChange={event =>
                      setDraft(prev => ({ ...prev, general: { ...prev.general, employeeCodePrefix: event.target.value } }))
                    }
                  />
                </div>
                <div>
                  <Label className="text-xs">Employee code starts at</Label>
                  <Input
                    type="number"
                    inputMode="decimal"
                    disabled={!canEdit}
                    value={draft.general.employeeCodeStart}
                    onChange={event =>
                      setDraft(prev => ({
                        ...prev,
                        general: { ...prev.general, employeeCodeStart: Number(event.target.value) || 1 },
                      }))
                    }
                  />
                </div>
                <div>
                  <Label className="text-xs">Employee code digits</Label>
                  <Input
                    type="number"
                    inputMode="decimal"
                    disabled={!canEdit}
                    value={draft.general.employeeCodeWidth}
                    onChange={event =>
                      setDraft(prev => ({
                        ...prev,
                        general: { ...prev.general, employeeCodeWidth: Number(event.target.value) || 5 },
                      }))
                    }
                  />
                  <p className="mt-1 text-[11px] text-muted-foreground">
                    Next code: {draft.general.employeeCodePrefix}
                    {String(draft.general.employeeCodeStart).padStart(draft.general.employeeCodeWidth, '0')}
                  </p>
                </div>
              </div>
            </div>
          </HrSection>
        </TabsContent>

        {/* ── AI & automation ── */}
        <TabsContent value="automation">
          <HrAutomationSettings
            draft={draft}
            setDraft={setDraft}
            canEdit={canEdit}
            savingSection={savingSection}
            persist={persist}
          />
        </TabsContent>

        {/* ── Masters ── */}
        <TabsContent value="masters">
          <HrMastersSettings
            masters={draft.masters}
            onChange={masters => setDraft(prev => ({ ...prev, masters }))}
            canEdit={canEdit}
            saving={savingSection === 'masters'}
            onSave={() => save('masters', 'Masters')}
          />
        </TabsContent>

        {/* ── Approvals ── */}
        <TabsContent value="approvals">
          <HrApprovalSettings
            draft={draft}
            setDraft={setDraft}
            canEdit={canEdit}
            saving={savingSection === 'approvals'}
            users={users}
            departments={departments}
            projects={projects}
            onSave={() =>
              persist(
                'approvals',
                {
                  approvals: draft.approvals,
                  compensation: {
                    approvalEnabled: draft.compensation.approvalEnabled !== false,
                    approvalStages: draft.compensation.approvalStages || [],
                  },
                  offers: {
                    requireOfferApproval: Boolean(draft.offers.requireOfferApproval),
                    approvalStages: draft.offers.approvalStages || [],
                  },
                },
                HR_APPROVAL_SETTINGS_PATHS,
                'Approval settings',
              )
            }
          />
        </TabsContent>

        {/* ── Form fields ── */}
        <TabsContent value="fields">
          <HrFieldControlSettings
            overrides={draft.fields || {}}
            onChange={fields => setDraft(prev => ({ ...prev, fields }))}
            canEdit={canEdit}
            saving={savingSection === 'fields'}
            onSave={() =>
              persist('fields', { fields: compactHrFieldOverrides(HR_FORMS, draft.fields || {}) }, ['fields'], 'Form fields')
            }
          />
        </TabsContent>

        {/* ── Compensation ── */}
        <TabsContent value="compensation" className="space-y-3">
          <HrSection
            title="CTC basis"
            description="Whether CTC is typed and shown as a year's figure or a month's, on every HR screen."
            tip={
              <>
                Every CTC is kept as the annual figure, so the grade bands, compensation approvals, reports and records
                already saved stay exactly as they are. On Monthly, an amount typed is multiplied by 12 when it is saved,
                and every amount shown is the annual figure divided by 12. The offer and appointment letters keep their
                own choice under Offer letter › CTC shown.
              </>
            }
            actions={
              canEdit ? (
                <Button
                  size="sm"
                  className="gap-1.5"
                  disabled={savingSection === 'ctcBasis' || draft.compensation.ctcBasis === settings.compensation.ctcBasis}
                  onClick={() =>
                    persist(
                      'ctcBasis',
                      { compensation: { ...settings.compensation, ctcBasis: draft.compensation.ctcBasis } },
                      ['compensation.ctcBasis'],
                      'CTC basis',
                    )
                  }
                >
                  {savingSection === 'ctcBasis' ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Save className="h-3.5 w-3.5" />} Save
                </Button>
              ) : null
            }
          >
            <div role="radiogroup" aria-label="CTC basis" className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              {HR_CTC_BASES.map(option => {
                const on = draft.compensation.ctcBasis === option.value;
                return (
                  <button
                    key={option.value}
                    type="button"
                    role="radio"
                    aria-checked={on}
                    disabled={!canEdit}
                    onClick={() =>
                      setDraft(prev => ({ ...prev, compensation: { ...prev.compensation, ctcBasis: option.value } }))
                    }
                    className={cn(
                      'rounded-lg border px-3 py-2.5 text-left transition-colors disabled:cursor-default',
                      on ? 'border-indigo-600 bg-indigo-50 ring-1 ring-indigo-600' : 'border-slate-200 bg-white hover:border-indigo-300',
                    )}
                  >
                    <span className="flex items-center gap-2 text-sm font-semibold text-slate-800">
                      <span
                        className={cn(
                          'flex h-4 w-4 shrink-0 items-center justify-center rounded-full border',
                          on ? 'border-indigo-600' : 'border-slate-300',
                        )}
                      >
                        {on && <span className="h-2 w-2 rounded-full bg-indigo-600" />}
                      </span>
                      {option.label}
                    </span>
                    <span className="mt-0.5 block pl-6 text-[11px] text-muted-foreground">{option.hint}</span>
                  </button>
                );
              })}
            </div>
            <p className="mt-2 text-[11px] text-muted-foreground">
              Saved figures do not change: switching only changes how they are shown and typed.
            </p>
          </HrSection>

          <HrSection
            title="CTC approval rules"
            description="Spec sections 9 and 28 — when a proposal has to be approved before an offer can be released."
            actions={<SaveButton section="compensation" label="CTC rules" />}
          >
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <Label className="text-xs">Tolerance above the band (%)</Label>
                <Input
                  type="number"
                  inputMode="decimal"
                  disabled={!canEdit}
                  value={draft.compensation.tolerancePercent}
                  onChange={event =>
                    setDraft(prev => ({
                      ...prev,
                      compensation: { ...prev.compensation, tolerancePercent: Number(event.target.value) || 0 },
                    }))
                  }
                />
                <p className="mt-1 text-[11px] text-muted-foreground">
                  0 means any rupee above the band routes a compensation approval. Raise it to give recruiters a
                  negotiating margin.
                </p>
              </div>
            </div>

            <label className="mt-3 flex items-center justify-between gap-4 rounded-lg border border-slate-200 bg-white px-3 py-2.5">
              <span className="min-w-0">
                <span className="block text-sm font-medium text-slate-800">Also require approval below the band</span>
                <span className="mt-0.5 block text-[11px] text-muted-foreground">
                  Off by default — underpaying against the band is flagged for HR to see, not blocked.
                </span>
              </span>
              <Switch
                checked={draft.compensation.requireApprovalForBelowBand}
                disabled={!canEdit}
                onCheckedChange={value =>
                  setDraft(prev => ({ ...prev, compensation: { ...prev.compensation, requireApprovalForBelowBand: value } }))
                }
              />
            </label>

            <div className="mt-3 rounded-lg border border-slate-200 bg-slate-50 p-3">
              <p className="text-xs font-medium text-slate-700">
                Compensation approval is {draft.compensation.approvalEnabled === false ? 'switched off' : 'on'}
              </p>
              <p className="mt-0.5 text-[11px] text-muted-foreground">
                {draft.compensation.approvalEnabled === false
                  ? 'Selections outside the band are flagged but not routed. '
                  : `${(draft.compensation.approvalStages || [])
                      .map(stage => stage.label || HR_APPROVAL_STAGE_LABELS[stage.key] || stage.key)
                      .join(' → ') || 'No stages'}. `}
                <button type="button" className="font-semibold text-indigo-700 underline" onClick={() => changeTab('approvals')}>
                  Change it under Approvals
                </button>
              </p>
            </div>
          </HrSection>
        </TabsContent>

        {/* ── SLA & escalation ── */}
        <TabsContent value="sla">
          <HrSection
            title="SLA targets"
            description="Spec section 40 — configured, never hard-coded."
            actions={<SaveButton section="sla" label="SLA settings" />}
          >
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              {REQUIREMENT_PRIORITIES.map(priority => (
                <div key={priority}>
                  <Label className="text-xs">{priority} (days)</Label>
                  <Input
                    type="number"
                    inputMode="decimal"
                    disabled={!canEdit}
                    value={draft.sla.targets[priority]}
                    onChange={event =>
                      setDraft(prev => ({
                        ...prev,
                        sla: {
                          ...prev.sla,
                          targets: { ...prev.sla.targets, [priority]: Number(event.target.value) || 1 },
                        },
                      }))
                    }
                  />
                </div>
              ))}
            </div>

            <div className="mt-3 space-y-2">
              <label className="flex items-center justify-between gap-4 rounded-lg border border-slate-200 bg-white px-3 py-2.5">
                <span className="min-w-0">
                  <span className="block text-sm font-medium text-slate-800">Pause the SLA clock while on hold</span>
                  <span className="mt-0.5 block text-[11px] text-muted-foreground">Spec section 42.</span>
                </span>
                <Switch
                  checked={draft.sla.pauseOnHold}
                  disabled={!canEdit}
                  onCheckedChange={value => setDraft(prev => ({ ...prev, sla: { ...prev.sla, pauseOnHold: value } }))}
                />
              </label>
              <label className="flex items-center justify-between gap-4 rounded-lg border border-slate-200 bg-white px-3 py-2.5">
                <span className="text-sm font-medium text-slate-800">Escalations enabled</span>
                <Switch
                  checked={draft.sla.escalationEnabled}
                  disabled={!canEdit}
                  onCheckedChange={value => setDraft(prev => ({ ...prev, sla: { ...prev.sla, escalationEnabled: value } }))}
                />
              </label>
            </div>

            <div className="mt-3">
              <div className="mb-2 flex items-center justify-between">
                <Label className="text-xs">Escalation ladder (spec section 41)</Label>
                {canEdit && (
                  <Button
                    size="sm"
                    variant="outline"
                    className="gap-1.5"
                    onClick={() =>
                      setDraft(prev => ({
                        ...prev,
                        sla: {
                          ...prev.sla,
                          escalationLadder: [...prev.sla.escalationLadder, { atPercent: 100, notify: ['HR_HEAD'] }],
                        },
                      }))
                    }
                  >
                    <Plus className="h-3.5 w-3.5" /> Add level
                  </Button>
                )}
              </div>
              <div className="space-y-2">
                {draft.sla.escalationLadder.map((level, index) => (
                  <div key={index} className="grid grid-cols-1 gap-2 sm:grid-cols-[6rem_1fr_auto]">
                    <Input
                      type="number"
                      inputMode="decimal"
                      disabled={!canEdit}
                      value={level.atPercent}
                      onChange={event =>
                        setDraft(prev => {
                          const ladder = [...prev.sla.escalationLadder];
                          ladder[index] = { ...ladder[index], atPercent: Number(event.target.value) || 0 };
                          return { ...prev, sla: { ...prev.sla, escalationLadder: ladder } };
                        })
                      }
                    />
                    <HrChipToggle
                      className="self-center"
                      disabled={!canEdit}
                      options={ESCALATION_AUDIENCES.map(entry => ({ value: entry.value, label: entry.label }))}
                      value={level.notify as string[]}
                      onChange={notify =>
                        setDraft(prev => {
                          const ladder = [...prev.sla.escalationLadder];
                          ladder[index] = { ...ladder[index], notify: notify as typeof level.notify };
                          return { ...prev, sla: { ...prev.sla, escalationLadder: ladder } };
                        })
                      }
                    />
                    {canEdit && (
                      <Button
                        size="icon"
                        variant="ghost"
                        className="text-rose-700"
                        onClick={() =>
                          setDraft(prev => ({
                            ...prev,
                            sla: { ...prev.sla, escalationLadder: prev.sla.escalationLadder.filter((_, i) => i !== index) },
                          }))
                        }
                      >
                        <Trash2 className="h-4 w-4" />
                      </Button>
                    )}
                  </div>
                ))}
              </div>
              <p className="mt-1 text-[11px] text-muted-foreground">
                Percentage of SLA consumed, and who to notify. Each level fires once per requirement.
              </p>
            </div>
          </HrSection>
        </TabsContent>

        {/* ── Offers ── */}
        <TabsContent value="offers">
          <HrSection
            title="Offer settings"
            description="Spec sections 29 and 30."
            actions={<SaveButton section="offers" label="Offer settings" />}
          >
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <Label className="text-xs">Default validity (days)</Label>
                <Input
                  type="number"
                  inputMode="decimal"
                  disabled={!canEdit}
                  value={draft.offers.defaultValidityDays}
                  onChange={event =>
                    setDraft(prev => ({
                      ...prev,
                      offers: { ...prev.offers, defaultValidityDays: Number(event.target.value) || 7 },
                    }))
                  }
                />
              </div>
              <div>
                <Label className="text-xs">Candidate portal link validity (days)</Label>
                <Input
                  type="number"
                  inputMode="decimal"
                  disabled={!canEdit}
                  value={draft.offers.portalTokenValidityDays}
                  onChange={event =>
                    setDraft(prev => ({
                      ...prev,
                      offers: { ...prev.offers, portalTokenValidityDays: Number(event.target.value) || 15 },
                    }))
                  }
                />
              </div>
            </div>

            <div className="mt-3 space-y-2">
              {(
                [
                  ['enableCandidatePortal', 'Give candidates a secure link to accept online'],
                  ['requireSignedCopy', 'Require a signed copy before recording an acceptance'],
                ] as const
              ).map(([key, label]) => (
                <label key={key} className="flex items-center justify-between gap-4 rounded-lg border border-slate-200 bg-white px-3 py-2.5">
                  <span className="text-sm text-slate-800">{label}</span>
                  <Switch
                    checked={Boolean(draft.offers[key])}
                    disabled={!canEdit}
                    onCheckedChange={value => setDraft(prev => ({ ...prev, offers: { ...prev.offers, [key]: value } }))}
                  />
                </label>
              ))}
            </div>
          </HrSection>

          <div className="mt-3">
            <OfferEmailSettingsSection
              value={draft.offers.email}
              onChange={email => setDraft(prev => ({ ...prev, offers: { ...prev.offers, email } }))}
              canEdit={canEdit}
              saving={savingSection === 'offerEmail'}
              onSave={() => persist('offerEmail', { offers: { email: draft.offers.email } }, ['offers.email'], 'Offer email')}
            />
          </div>
        </TabsContent>

        {/* ── Offer letter ── */}
        <TabsContent value="letter">
          <HrOfferLetterSettings
            template={draft.offers.letter}
            onChange={letter => setDraft(prev => ({ ...prev, offers: { ...prev.offers, letter } }))}
            canEdit={canEdit}
            saving={savingSection === 'letter'}
            onSave={() => persist('letter', { offers: { letter: draft.offers.letter } }, ['offers.letter'], 'Offer letter')}
          />
        </TabsContent>

        {/* ── Appointment letter ── */}
        <TabsContent value="appointment">
          <HrOfferLetterSettings
            kind="appointment"
            template={draft.offers.appointmentLetter}
            onChange={appointmentLetter => setDraft(prev => ({ ...prev, offers: { ...prev.offers, appointmentLetter } }))}
            canEdit={canEdit}
            saving={savingSection === 'appointment'}
            onSave={() =>
              persist(
                'appointment',
                { offers: { appointmentLetter: draft.offers.appointmentLetter } },
                ['offers.appointmentLetter'],
                'Appointment letter',
              )
            }
          />

          <div className="mt-3">
            <OfferEmailSettingsSection
              variant="appointment"
              value={draft.offers.appointmentEmail}
              onChange={appointmentEmail => setDraft(prev => ({ ...prev, offers: { ...prev.offers, appointmentEmail } }))}
              canEdit={canEdit}
              saving={savingSection === 'appointmentEmail'}
              onSave={() =>
                persist(
                  'appointmentEmail',
                  { offers: { appointmentEmail: draft.offers.appointmentEmail } },
                  ['offers.appointmentEmail'],
                  'Appointment letter email',
                )
              }
            />
          </div>
        </TabsContent>

        {/* ── Documents ── */}
        <TabsContent value="documents">
          <HrDocumentSettings
            value={draft.documents}
            onChange={documents => setDraft(prev => ({ ...prev, documents }))}
            canEdit={canEdit}
            actions={<SaveButton section="documents" label="Document settings" />}
          />
        </TabsContent>

        {/* ── Interviews ── */}
        <TabsContent value="interviews" className="space-y-3">
          <HrInterviewOfficeHubSettings
            value={draft.interviews.officeHub}
            onChange={officeHub => setDraft(prev => ({ ...prev, interviews: { ...prev.interviews, officeHub } }))}
            canEdit={canEdit}
            actions={<SaveButton section="interviews" label="Interview settings" />}
          />
          <HrInterviewEmailSettings
            value={draft.interviews.email}
            onChange={email => setDraft(prev => ({ ...prev, interviews: { ...prev.interviews, email } }))}
            canEdit={canEdit}
            actions={<SaveButton section="interviews" label="Interview settings" />}
          />
          <HrSection
            title="Interview settings"
            description="Spec sections 24 to 26."
            actions={<SaveButton section="interviews" label="Interview settings" />}
          >
            <div className="mb-3">
              <Label className="text-xs">Interview rounds in use</Label>
              <HrChipToggle
                className="mt-1"
                disabled={!canEdit}
                options={INTERVIEW_ROUNDS.map(round => ({ value: round, label: round }))}
                value={draft.interviews.rounds}
                onChange={rounds => setDraft(prev => ({ ...prev, interviews: { ...prev.interviews, rounds } }))}
              />
            </div>

            <div className="mb-3">
              <Label className="text-xs">Feedback reminder after (hours)</Label>
              <Input
                type="number"
                inputMode="decimal"
                disabled={!canEdit}
                value={draft.interviews.feedbackReminderHours}
                onChange={event =>
                  setDraft(prev => ({
                    ...prev,
                    interviews: { ...prev.interviews, feedbackReminderHours: Number(event.target.value) || 24 },
                  }))
                }
              />
            </div>

            <div className="space-y-2">
              <label className="flex items-center justify-between gap-4 rounded-lg border border-slate-200 bg-white px-3 py-2.5">
                <span className="min-w-0">
                  <span className="block text-sm font-medium text-slate-800">Allow interviewers to revise their own feedback</span>
                  <span className="mt-0.5 block text-[11px] text-muted-foreground">
                    Off by default. Submitted feedback stays append-only either way — a revision is stored beside
                    the original, never over it (control rule 63.6).
                  </span>
                </span>
                <Switch
                  checked={draft.interviews.allowAuthorFeedbackRevision}
                  disabled={!canEdit}
                  onCheckedChange={value =>
                    setDraft(prev => ({ ...prev, interviews: { ...prev.interviews, allowAuthorFeedbackRevision: value } }))
                  }
                />
              </label>
              <label className="flex items-center justify-between gap-4 rounded-lg border border-slate-200 bg-white px-3 py-2.5">
                <span className="text-sm text-slate-800">Require comments when a candidate is not recommended</span>
                <Switch
                  checked={draft.interviews.requireCommentsOnRejection}
                  disabled={!canEdit}
                  onCheckedChange={value =>
                    setDraft(prev => ({ ...prev, interviews: { ...prev.interviews, requireCommentsOnRejection: value } }))
                  }
                />
              </label>
            </div>
          </HrSection>
        </TabsContent>

        {/* ── Referrals ── */}
        <TabsContent value="referrals">
          <HrSection
            title="Employee referrals"
            description="Spec section 46."
            actions={<SaveButton section="referrals" label="Referral settings" />}
          >
            <label className="mb-3 flex items-center justify-between gap-4 rounded-lg border border-slate-200 bg-white px-3 py-2.5">
              <span className="text-sm font-medium text-slate-800">Referrals enabled</span>
              <Switch
                checked={draft.referrals.enabled}
                disabled={!canEdit}
                onCheckedChange={value => setDraft(prev => ({ ...prev, referrals: { ...prev.referrals, enabled: value } }))}
              />
            </label>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <Label className="text-xs">Reward amount</Label>
                <Input
                  type="number"
                  inputMode="decimal"
                  disabled={!canEdit}
                  value={draft.referrals.rewardAmount}
                  onChange={event =>
                    setDraft(prev => ({
                      ...prev,
                      referrals: { ...prev.referrals, rewardAmount: Number(event.target.value) || 0 },
                    }))
                  }
                />
              </div>
              <div>
                <Label className="text-xs">Payable after (days on roll)</Label>
                <Input
                  type="number"
                  inputMode="decimal"
                  disabled={!canEdit}
                  value={draft.referrals.rewardAfterDays}
                  onChange={event =>
                    setDraft(prev => ({
                      ...prev,
                      referrals: { ...prev.referrals, rewardAfterDays: Number(event.target.value) || 0 },
                    }))
                  }
                />
              </div>
            </div>
          </HrSection>
        </TabsContent>

        {/* ── Notifications ── */}
        <TabsContent value="notifications">
          <HrSection
            title="Notification events"
            description="Spec section 49 — which events raise an in-app and push notification."
            actions={<SaveButton section="notifications" label="Notification rules" />}
          >
            <div className="grid grid-cols-1 gap-2 lg:grid-cols-2">
              {(Object.keys(draft.notifications) as Array<keyof HrSettings['notifications']>).map(key => (
                <label key={key} className="flex items-center justify-between gap-3 rounded-lg border border-slate-200 bg-white px-3 py-2">
                  <span className="text-sm text-slate-800">
                    {key
                      .replace(/([A-Z])/g, ' $1')
                      .replace(/^./, char => char.toUpperCase())
                      .trim()}
                  </span>
                  <Switch
                    checked={draft.notifications[key]}
                    disabled={!canEdit}
                    onCheckedChange={value =>
                      setDraft(prev => ({ ...prev, notifications: { ...prev.notifications, [key]: value } }))
                    }
                  />
                </label>
              ))}
            </div>
          </HrSection>
        </TabsContent>
        {/* ── Deleted records ── */}
        <TabsContent value="deleted">
          <HrDeletedRecords actor={actor} />
        </TabsContent>
      </Tabs>
    </div>
  );
}
