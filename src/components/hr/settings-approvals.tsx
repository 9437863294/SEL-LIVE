'use client';

import { useMemo, useState } from 'react';
import { ArrowDown, ArrowUp, Copy, Filter, Loader2, Pencil, Plus, Save, SlidersHorizontal, Trash2, Workflow } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Switch } from '@/components/ui/switch';
import { InfoTip } from '@/components/shared/info-tip';
import { StatusBadge } from '@/components/shared/status-badge';
import { cn } from '@/lib/utils';
import {
  DEFAULT_COMPENSATION_APPROVAL_STAGES,
  DEFAULT_FALLBACK_APPROVAL_STAGES,
  DEFAULT_HR_APPROVAL_RULES,
  EMPLOYMENT_TYPES,
  HR_APPROVAL_STAGE_KEYS,
  HR_APPROVAL_STAGE_LABELS,
  OPTIONAL_APPROVAL_ACTIONS,
  REQUIREMENT_PRIORITIES,
  REQUIREMENT_TYPES,
  approvalActionAllowed,
  approvalActionNeedsRemarks,
  type ApprovalAction,
  type HrApprovalCondition,
  type HrApprovalRule,
  type HrApprovalStage,
  type HrApprovalStageKey,
  type HrSettings,
} from '@/lib/hr-requirement';
import type { Department, Project, User } from '@/lib/types';
import { HrAlertNotice, HrPersonOption, HrSection, HR_PERSON_TRIGGER } from './hr-ui';
import {
  HR_DIALOG_FIELD,
  HR_DIALOG_PRIMARY,
  HrDialogAsideCard,
  HrDialogHint,
  HrDialogSection,
  HrGlanceRow,
  HrThemedDialog,
} from './hr-dialog-kit';
import { HrMultiPicker, type HrPickerOption } from './hr-multi-picker';

/**
 * Settings › Approvals: every approval in the module, configured in one place.
 *
 *  - Three switches turn requirement, compensation and offer approval on or off.
 *  - Each chain is a list of stages, and each stage says who approves it: named people, everyone
 *    with a role, the requirement's manager / department head / project head, or a person per
 *    department or project.
 *  - The requirement matrix picks a chain per kind of requirement; the fallback chain catches the
 *    rest. Rules are edited in full here — conditions, stages and approvers.
 *
 * The whole tab saves together, because the switches and the chains are read together: a switch
 * turned on with a chain that names nobody is caught before it is saved, not at someone's submission.
 */

type Draft = HrSettings;

/** The paths this tab writes; everything else in the settings document is left alone. */
export const HR_APPROVAL_SETTINGS_PATHS = [
  'approvals',
  'compensation.approvalEnabled',
  'compensation.approvalStages',
  'offers.requireOfferApproval',
  'offers.approvalStages',
];

const ACTION_LABELS: Record<ApprovalAction, string> = {
  Approve: 'Approve',
  'Approve With Condition': 'Approve with a condition',
  'Send Back': 'Send back to the requester',
  'Request Clarification': 'Ask for clarification',
  Delegate: 'Delegate to someone else',
  Forward: 'Forward',
  Reject: 'Reject',
};

/* ------------------------------------------------------------------------------------------------
 * Who approves a stage
 * ---------------------------------------------------------------------------------------------- */

type ApproverMode = 'people' | 'role' | 'manager' | 'hod' | 'project-head' | 'department-map' | 'project-map';

const MODE_LABELS: Record<ApproverMode, string> = {
  people: 'Named people',
  role: 'Everyone with a role',
  manager: 'The requesting manager',
  hod: 'The department head',
  'project-head': 'The project head',
  'department-map': 'A person per department',
  'project-map': 'A person per project',
};

const MODE_NOTES: Partial<Record<ApproverMode, string>> = {
  manager: 'The requesting manager named on the requirement.',
  hod: 'The head set on the department in Settings › Manage Department.',
  'project-head': 'The site in-charge set on the project in Settings › Manage Project.',
};

function modeOf(stage: HrApprovalStage): ApproverMode {
  switch (stage.assignmentType) {
    case 'User-based':
      return 'people';
    case 'Role-based':
      return 'role';
    case 'Department-based':
      return 'department-map';
    case 'Project-based':
      return 'project-map';
    default:
      if (stage.reportingSource === 'department-hod') return 'hod';
      if (stage.reportingSource === 'project-head') return 'project-head';
      return 'manager';
  }
}

/** A stage switched to `mode`, keeping its name, type, turnaround and optional flag. */
function withMode(stage: HrApprovalStage, mode: ApproverMode): HrApprovalStage {
  const base: HrApprovalStage = { key: stage.key, assignmentType: 'User-based' };
  if (stage.label) base.label = stage.label;
  if (stage.tatHours !== undefined) base.tatHours = stage.tatHours;
  if (stage.optional) base.optional = true;
  switch (mode) {
    case 'people':
      return { ...base, assignmentType: 'User-based', userIds: stage.userIds || [] };
    case 'role':
      return { ...base, assignmentType: 'Role-based', roles: stage.roles || [] };
    case 'manager':
      return { ...base, assignmentType: 'Reporting-based', reportingSource: 'requesting-manager' };
    case 'hod':
      return { ...base, assignmentType: 'Reporting-based', reportingSource: 'department-hod' };
    case 'project-head':
      return { ...base, assignmentType: 'Reporting-based', reportingSource: 'project-head' };
    case 'department-map':
      return { ...base, assignmentType: 'Department-based', assignmentMap: stage.assignmentType === 'Department-based' ? stage.assignmentMap || {} : {} };
    case 'project-map':
      return { ...base, assignmentType: 'Project-based', assignmentMap: stage.assignmentType === 'Project-based' ? stage.assignmentMap || {} : {} };
  }
}

const stageName = (stage: HrApprovalStage) => stage.label || HR_APPROVAL_STAGE_LABELS[stage.key] || stage.key;

/** What makes a stage unusable as configured, or null. */
function stageProblem(stage: HrApprovalStage): string | null {
  const mode = modeOf(stage);
  if (mode === 'people' && !(stage.userIds || []).some(Boolean)) return `“${stageName(stage)}” names nobody.`;
  if (mode === 'role' && !(stage.roles || []).some(Boolean)) return `“${stageName(stage)}” has no role.`;
  if ((mode === 'department-map' || mode === 'project-map') && Object.values(stage.assignmentMap || {}).some(row => !row.primary)) {
    return `“${stageName(stage)}” has a row with no approver.`;
  }
  return null;
}

function chainProblem(stages: HrApprovalStage[]): string | null {
  for (const stage of stages) {
    const problem = stageProblem(stage);
    if (problem) return problem;
  }
  return null;
}

/* ------------------------------------------------------------------------------------------------
 * Reference data, shaped once for every picker on the tab
 * ---------------------------------------------------------------------------------------------- */

interface Directory {
  personOptions: HrPickerOption[];
  roleOptions: HrPickerOption[];
  departmentOptions: HrPickerOption[];
  projectOptions: HrPickerOption[];
  users: User[];
  nameOf: (userId: string) => string;
  departmentName: (id: string) => string;
  projectName: (id: string) => string;
  /** Active users holding any of `roles`, matched as the approval engine matches them. */
  holdersOf: (roles: string[]) => User[];
}

const normalizeRole = (role: string) => role.trim().toLowerCase().replace(/\s+/g, ' ');

function useDirectory(users: User[], departments: Department[], projects: Project[], draft: Draft): Directory {
  // Roles named by a saved stage stay pickable even when nobody holds them now, so the chip still
  // reads, and the "nobody holds this role" warning has something to point at.
  const savedRoles = useMemo(() => {
    const roles = new Set<string>();
    const add = (stages: HrApprovalStage[] | undefined) => (stages || []).forEach(stage => (stage.roles || []).forEach(role => roles.add(role)));
    (draft.approvals.rules || []).forEach(rule => add(rule.stages));
    add(draft.approvals.fallbackStages);
    add(draft.compensation.approvalStages);
    add(draft.offers.approvalStages);
    return Array.from(roles);
  }, [draft.approvals.rules, draft.approvals.fallbackStages, draft.compensation.approvalStages, draft.offers.approvalStages]);

  return useMemo(() => {
    const byId = new Map(users.map(user => [user.id, user]));
    const counts = new Map<string, { role: string; count: number }>();
    for (const user of users) {
      const role = (user.role || '').trim();
      if (!role) continue;
      const key = normalizeRole(role);
      counts.set(key, { role: counts.get(key)?.role || role, count: (counts.get(key)?.count || 0) + 1 });
    }
    for (const role of savedRoles) {
      const key = normalizeRole(role);
      if (!counts.has(key)) counts.set(key, { role, count: 0 });
    }
    const roleOptions = Array.from(counts.values())
      .sort((a, b) => a.role.localeCompare(b.role))
      .map(({ role, count }) => ({ value: role, label: role, node: `${role} · ${count === 0 ? 'nobody' : count === 1 ? '1 person' : `${count} people`}` }));

    return {
      users,
      personOptions: users.map(user => ({
        value: user.id,
        label: user.name || user.email || 'User',
        node: <HrPersonOption person={user} />,
      })),
      roleOptions,
      departmentOptions: departments.map(row => ({ value: row.id, label: row.name || row.id })),
      projectOptions: projects.map(row => ({ value: row.id, label: row.projectName || row.id })),
      nameOf: id => byId.get(id)?.name || 'Former user',
      departmentName: id => departments.find(row => row.id === id)?.name || 'Removed department',
      projectName: id => projects.find(row => row.id === id)?.projectName || 'Removed project',
      holdersOf: roles => {
        const wanted = new Set(roles.map(normalizeRole));
        return users.filter(user => wanted.has(normalizeRole(user.role || '')));
      },
    };
  }, [users, departments, projects, savedRoles]);
}

/** "HR head (named people: A. Patro, S. Das)" — one stage, in a line, for the rule cards. */
function stageSummary(stage: HrApprovalStage, directory: Directory): string {
  const mode = modeOf(stage);
  let who = MODE_LABELS[mode].toLowerCase();
  if (mode === 'people') {
    const names = (stage.userIds || []).filter(Boolean).map(directory.nameOf);
    who = names.length ? names.slice(0, 2).join(', ') + (names.length > 2 ? ` +${names.length - 2}` : '') : 'nobody yet';
  } else if (mode === 'role') {
    who = (stage.roles || []).join(' / ') || 'no role yet';
  }
  return `${stageName(stage)} (${who})`;
}

/* ------------------------------------------------------------------------------------------------
 * The tab
 * ---------------------------------------------------------------------------------------------- */

export function HrApprovalSettings({
  draft,
  setDraft,
  canEdit,
  saving,
  onSave,
  users,
  departments,
  projects,
}: {
  draft: Draft;
  setDraft: React.Dispatch<React.SetStateAction<Draft>>;
  canEdit: boolean;
  saving: boolean;
  /** Saves `HR_APPROVAL_SETTINGS_PATHS` from the draft. */
  onSave: () => void;
  users: User[];
  departments: Department[];
  projects: Project[];
}) {
  const directory = useDirectory(users, departments, projects, draft);
  const [problem, setProblem] = useState<string | null>(null);

  const approvals = draft.approvals;
  const requirementOn = approvals.enabled !== false;
  const compensationOn = draft.compensation.approvalEnabled !== false;
  const offersOn = Boolean(draft.offers.requireOfferApproval);

  const setApprovals = (patch: Partial<Draft['approvals']>) => setDraft(prev => ({ ...prev, approvals: { ...prev.approvals, ...patch } }));
  const setCompensation = (patch: Partial<Draft['compensation']>) =>
    setDraft(prev => ({ ...prev, compensation: { ...prev.compensation, ...patch } }));
  const setOffers = (patch: Partial<Draft['offers']>) => setDraft(prev => ({ ...prev, offers: { ...prev.offers, ...patch } }));

  /** Refuses a save that would leave a switched-on approval with nobody to decide it. */
  const save = () => {
    const issues: string[] = [];
    if (requirementOn) {
      if ((approvals.fallbackStages || []).length === 0) issues.push('Requirement approval is on but the fallback chain has no stage.');
      const fallback = chainProblem(approvals.fallbackStages || []);
      if (fallback) issues.push(`Fallback chain: ${fallback}`);
      for (const rule of approvals.rules || []) {
        if (rule.active === false) continue;
        const ruleIssue = (rule.stages || []).length === 0 ? 'has no stage.' : chainProblem(rule.stages);
        if (ruleIssue) issues.push(`Rule “${rule.name}”: ${ruleIssue}`);
      }
    }
    if (compensationOn) {
      if ((draft.compensation.approvalStages || []).length === 0) issues.push('Compensation approval is on but its chain has no stage.');
      const compensation = chainProblem(draft.compensation.approvalStages || []);
      if (compensation) issues.push(`Compensation chain: ${compensation}`);
    }
    if (offersOn) {
      const offer = chainProblem(draft.offers.approvalStages || []);
      if (offer) issues.push(`Offer chain: ${offer}`);
    }
    if (issues.length > 0) {
      setProblem(issues.join(' '));
      return;
    }
    setProblem(null);
    onSave();
  };

  const saveButton = canEdit ? (
    <Button size="sm" onClick={save} disabled={saving} className="gap-1.5">
      {saving ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Save className="h-3.5 w-3.5" />} Save
    </Button>
  ) : null;

  return (
    <div className="space-y-3">
      {problem && (
        <HrAlertNotice tone="rose" title="Not saved">
          {problem}
        </HrAlertNotice>
      )}

      {/* ── Switches ── */}
      <HrSection
        title="Approval switches"
        tip="Turn an approval off and that step simply goes ahead. Items already waiting for a decision stay with their approvers. The chains below are kept, so switching an approval back on picks up where you left off."
        actions={saveButton}
      >
        <div className="space-y-2">
          <SwitchRow
            label="Requirement approval"
            tip="Off: a submitted manpower requirement is approved at once and goes straight to recruiter assignment."
            checked={requirementOn}
            disabled={!canEdit}
            onChange={value => setApprovals({ enabled: value })}
          />
          <SwitchRow
            label="Compensation approval"
            tip="Off: a selection above (or below) the CTC band is still flagged, but it is approved at the proposed CTC and the offer can go out."
            checked={compensationOn}
            disabled={!canEdit}
            onChange={value => setCompensation({ approvalEnabled: value })}
          />
          <SwitchRow
            label="Offer approval"
            tip="Off: an offer is approved when it is created and can be sent at once."
            checked={offersOn}
            disabled={!canEdit}
            onChange={value => setOffers({ requireOfferApproval: value })}
          />
        </div>
      </HrSection>

      {/* ── Requirement approval ── */}
      <HrSection
        title="Requirement approval"
        tip="Each requirement takes the chain of the most specific active rule it matches; when none matches, the fallback chain."
        actions={saveButton}
      >
        <div className="space-y-4">
          {!requirementOn && (
            <HrAlertNotice tone="amber" title="Switched off">
              Requirements are approved on submission. These settings are kept for when it is switched back on.
            </HrAlertNotice>
          )}

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <div className="flex items-center gap-1">
                <Label className="text-xs">Default stage turnaround (business hours)</Label>
                <InfoTip label="About the default turnaround">Used for a stage that has no turnaround of its own.</InfoTip>
              </div>
              <Input
                type="number"
                inputMode="decimal"
                disabled={!canEdit}
                value={approvals.defaultStageTatHours}
                onChange={event => setApprovals({ defaultStageTatHours: Number(event.target.value) || 24 })}
              />
            </div>
            <SwitchRow
              label="Skip a stage when its only approver raised the request"
              tip="A requesting manager approving their own request adds nothing to the trail."
              checked={Boolean(approvals.skipSelfApproval)}
              disabled={!canEdit}
              onChange={value => setApprovals({ skipSelfApproval: value })}
            />
          </div>

          <ActionTable
            actions={approvals.actions}
            remarksRequiredFor={approvals.remarksRequiredFor}
            canEdit={canEdit}
            onChange={setApprovals}
          />

          <RuleList
            rules={approvals.rules || []}
            canEdit={canEdit}
            directory={directory}
            grades={Array.from(new Set([...(draft.masters.grades || []), ...(draft.masters.seniorManagementGrades || [])]))}
            onChange={rules => setApprovals({ rules })}
          />

          <div>
            <div className="mb-2 flex items-center gap-1">
              <p className="text-sm font-medium text-slate-800">Fallback chain</p>
              <InfoTip label="About the fallback chain">Used when no active rule matches, so a submitted requirement always has someone to approve it.</InfoTip>
            </div>
            <ChainEditor
              stages={approvals.fallbackStages || []}
              canEdit={canEdit}
              directory={directory}
              defaults={DEFAULT_FALLBACK_APPROVAL_STAGES}
              onChange={fallbackStages => setApprovals({ fallbackStages })}
            />
          </div>
        </div>
      </HrSection>

      {/* ── Compensation approval ── */}
      <HrSection
        title="Compensation approval"
        tip="Raised when a selection's CTC is outside the grade band by more than the tolerance set under CTC rules. Each approver may approve a lower figure, never a higher one."
        actions={saveButton}
      >
        {!compensationOn && (
          <div className="mb-3">
            <HrAlertNotice tone="amber" title="Switched off">
              Selections are approved at the proposed CTC. This chain is kept for when it is switched back on.
            </HrAlertNotice>
          </div>
        )}
        <ChainEditor
          stages={draft.compensation.approvalStages || []}
          canEdit={canEdit}
          directory={directory}
          defaults={DEFAULT_COMPENSATION_APPROVAL_STAGES}
          onChange={approvalStages => setCompensation({ approvalStages })}
        />
      </HrSection>

      {/* ── Offer approval ── */}
      <HrSection
        title="Offer approval"
        tip="Offers walk these stages in order before they can be sent. A stage that finds nobody waits for anyone holding Offers › Approve; with no stages at all, anyone holding that permission approves."
        actions={saveButton}
      >
        {!offersOn && (
          <div className="mb-3">
            <HrAlertNotice tone="amber" title="Switched off">
              Offers are approved when created. This chain is kept for when it is switched back on.
            </HrAlertNotice>
          </div>
        )}
        <ChainEditor
          stages={draft.offers.approvalStages || []}
          canEdit={canEdit}
          directory={directory}
          defaults={[{ key: 'HR_HEAD', assignmentType: 'Role-based', roles: ['HR Head'], tatHours: 24 }]}
          onChange={approvalStages => setOffers({ approvalStages })}
        />
      </HrSection>
    </div>
  );
}

/* ------------------------------------------------------------------------------------------------
 * Pieces
 * ---------------------------------------------------------------------------------------------- */

function SwitchRow({
  label,
  tip,
  checked,
  disabled,
  onChange,
}: {
  label: string;
  tip?: string;
  checked: boolean;
  disabled?: boolean;
  onChange: (value: boolean) => void;
}) {
  return (
    <div className="flex items-center justify-between gap-4 rounded-lg border border-slate-200 bg-white px-3 py-2.5">
      <div className="flex min-w-0 items-center gap-1.5">
        <span className="text-sm font-medium text-slate-800">{label}</span>
        {tip ? <InfoTip label={`About “${label}”`}>{tip}</InfoTip> : null}
      </div>
      <div className="flex shrink-0 items-center gap-2">
        <span className={cn('text-xs font-medium', checked ? 'text-emerald-700' : 'text-slate-500')}>{checked ? 'On' : 'Off'}</span>
        <Switch checked={checked} disabled={disabled} onCheckedChange={onChange} aria-label={label} />
      </div>
    </div>
  );
}

/** Which actions approvers get, and which of them need a reason. */
function ActionTable({
  actions,
  remarksRequiredFor,
  canEdit,
  onChange,
}: {
  actions: ApprovalAction[];
  remarksRequiredFor: ApprovalAction[];
  canEdit: boolean;
  onChange: (patch: Partial<Draft['approvals']>) => void;
}) {
  const rows: ApprovalAction[] = ['Approve', ...OPTIONAL_APPROVAL_ACTIONS];
  const toggle = (list: ApprovalAction[], action: ApprovalAction, on: boolean) =>
    on ? Array.from(new Set([...list, action])) : list.filter(entry => entry !== action);

  return (
    <div>
      <div className="mb-2 flex items-center gap-1">
        <p className="text-sm font-medium text-slate-800">What approvers can do</p>
        <InfoTip label="About approver actions">
          Approve is always available. Being named on a stage is what lets someone act — no role permission is needed on top.
        </InfoTip>
      </div>
      <div className="overflow-hidden rounded-lg border border-slate-200 bg-white">
        <div className="grid grid-cols-[minmax(0,1fr)_5.5rem_5.5rem] gap-2 border-b border-slate-100 bg-slate-50 px-3 py-1.5 text-[11px] font-medium uppercase tracking-wide text-muted-foreground">
          <span>Action</span>
          <span className="text-center">Allowed</span>
          <span className="text-center">Reason needed</span>
        </div>
        {rows.map(action => {
          const allowed = approvalActionAllowed(action, actions);
          return (
            <div key={action} className="grid grid-cols-[minmax(0,1fr)_5.5rem_5.5rem] items-center gap-2 border-b border-slate-100 px-3 py-2 last:border-b-0">
              <span className="truncate text-sm text-slate-800">{ACTION_LABELS[action]}</span>
              <span className="flex justify-center">
                <Switch
                  checked={allowed}
                  disabled={!canEdit || action === 'Approve'}
                  aria-label={`${ACTION_LABELS[action]} allowed`}
                  onCheckedChange={value => onChange({ actions: toggle(actions, action, value) })}
                />
              </span>
              <span className="flex justify-center">
                <Switch
                  checked={approvalActionNeedsRemarks(action, remarksRequiredFor)}
                  disabled={!canEdit || !allowed || action === 'Delegate' || action === 'Forward'}
                  aria-label={`${ACTION_LABELS[action]} needs a reason`}
                  onCheckedChange={value => onChange({ remarksRequiredFor: toggle(remarksRequiredFor, action, value) })}
                />
              </span>
            </div>
          );
        })}
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------------------------------------
 * Chain editor
 * ---------------------------------------------------------------------------------------------- */

function ChainEditor({
  stages,
  onChange,
  canEdit,
  directory,
  defaults,
}: {
  stages: HrApprovalStage[];
  onChange: (stages: HrApprovalStage[]) => void;
  canEdit: boolean;
  directory: Directory;
  /** Offered as "Use the default chain" when the chain is empty. */
  defaults?: HrApprovalStage[];
}) {
  const update = (index: number, stage: HrApprovalStage) => onChange(stages.map((row, i) => (i === index ? stage : row)));
  const move = (index: number, by: number) => {
    const target = index + by;
    if (target < 0 || target >= stages.length) return;
    const next = [...stages];
    [next[index], next[target]] = [next[target], next[index]];
    onChange(next);
  };

  return (
    <div className="space-y-2">
      {stages.map((stage, index) => (
        <StageCard
          key={index}
          index={index}
          count={stages.length}
          stage={stage}
          canEdit={canEdit}
          directory={directory}
          onChange={next => update(index, next)}
          onMove={by => move(index, by)}
          onRemove={() => onChange(stages.filter((_, i) => i !== index))}
        />
      ))}

      {stages.length === 0 && (
        <p className="rounded-lg border border-dashed border-slate-200 p-3 text-center text-xs text-muted-foreground">No stages.</p>
      )}

      {canEdit && (
        <div className="flex flex-wrap gap-2">
          <Button
            size="sm"
            variant="outline"
            className="gap-1.5"
            onClick={() => onChange([...stages, { key: 'HR_HEAD', assignmentType: 'User-based', userIds: [], tatHours: 24 }])}
          >
            <Plus className="h-3.5 w-3.5" /> Add stage
          </Button>
          {stages.length === 0 && defaults && defaults.length > 0 && (
            <Button size="sm" variant="ghost" onClick={() => onChange(defaults)}>
              Use the default chain
            </Button>
          )}
        </div>
      )}
    </div>
  );
}

/**
 * A field label at one fixed height, with or without an (i). The shadcn Label is `leading-none`, so a
 * bare one and one beside an (i) sat at different heights and the inputs under them did not line up.
 */
function FieldLabel({ children, tip }: { children: React.ReactNode; tip?: React.ReactNode }) {
  return (
    <div className="flex h-4 min-w-0 items-center gap-1">
      <Label className="truncate text-xs">{children}</Label>
      {tip ? <InfoTip label={`About “${typeof children === 'string' ? children : 'this field'}”`}>{tip}</InfoTip> : null}
    </div>
  );
}

function StageCard({
  index,
  count,
  stage,
  canEdit,
  directory,
  onChange,
  onMove,
  onRemove,
}: {
  index: number;
  count: number;
  stage: HrApprovalStage;
  canEdit: boolean;
  directory: Directory;
  onChange: (stage: HrApprovalStage) => void;
  onMove: (by: number) => void;
  onRemove: () => void;
}) {
  const mode = modeOf(stage);
  const problem = stageProblem(stage);
  const holders = mode === 'role' ? directory.holdersOf(stage.roles || []) : [];

  return (
    <div className={cn('rounded-lg border bg-white p-3', problem ? 'border-rose-200' : 'border-slate-200')}>
      <div className="flex items-start gap-2">
        <span className="mt-[1.4rem] flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-indigo-600 text-[11px] font-semibold text-white">
          {index + 1}
        </span>

        <div className="grid min-w-0 flex-1 grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-4">
          <div className="min-w-0">
            <FieldLabel>Stage name</FieldLabel>
            <Input
              disabled={!canEdit}
              value={stage.label || ''}
              placeholder={HR_APPROVAL_STAGE_LABELS[stage.key]}
              onChange={event => {
                const label = event.target.value;
                const next = { ...stage };
                if (label) next.label = label;
                else delete next.label;
                onChange(next);
              }}
            />
          </div>
          <div className="min-w-0">
            <FieldLabel tip="Decides the status a requirement shows while it waits here: HOD, HR, budget or management approval.">
              Stage type
            </FieldLabel>
            <Select value={stage.key} disabled={!canEdit} onValueChange={value => onChange({ ...stage, key: value as HrApprovalStageKey })}>
              <SelectTrigger className="text-left [&>span]:truncate"><SelectValue /></SelectTrigger>
              <SelectContent>
                {HR_APPROVAL_STAGE_KEYS.map(key => (
                  <SelectItem key={key} value={key}>{HR_APPROVAL_STAGE_LABELS[key]}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="min-w-0">
            <FieldLabel>Approved by</FieldLabel>
            <Select value={mode} disabled={!canEdit} onValueChange={value => onChange(withMode(stage, value as ApproverMode))}>
              <SelectTrigger className="text-left [&>span]:truncate"><SelectValue /></SelectTrigger>
              <SelectContent>
                {(Object.keys(MODE_LABELS) as ApproverMode[]).map(key => (
                  <SelectItem key={key} value={key}>{MODE_LABELS[key]}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="min-w-0">
            <FieldLabel tip="Business hours this stage has to decide. Blank uses the default turnaround.">Turnaround (hours)</FieldLabel>
            <Input
              type="number"
              inputMode="decimal"
              disabled={!canEdit}
              value={stage.tatHours ?? ''}
              placeholder="Default"
              onChange={event => {
                const next = { ...stage };
                const hours = Number(event.target.value);
                if (event.target.value === '' || !Number.isFinite(hours)) delete next.tatHours;
                else next.tatHours = hours;
                onChange(next);
              }}
            />
          </div>

          <div className="min-w-0 sm:col-span-2 lg:col-span-4">
            {mode === 'people' && (
              <HrMultiPicker
                options={directory.personOptions}
                value={stage.userIds || []}
                disabled={!canEdit}
                placeholder="Add an approver…"
                emptyText="No approver yet — add at least one. Any one of them can approve."
                onChange={userIds => onChange({ ...stage, userIds })}
              />
            )}
            {mode === 'role' && (
              <>
                <HrMultiPicker
                  options={directory.roleOptions}
                  value={stage.roles || []}
                  disabled={!canEdit}
                  placeholder="Add a role…"
                  emptyText="No role yet."
                  onChange={roles => onChange({ ...stage, roles })}
                />
                {(stage.roles || []).length > 0 && (
                  <p className={cn('mt-1 text-[11px]', holders.length ? 'text-muted-foreground' : 'text-rose-700')}>
                    {holders.length
                      ? `${holders.length === 1 ? '1 person holds' : `${holders.length} people hold`} this now: ${holders
                          .slice(0, 4)
                          .map(user => user.name)
                          .join(', ')}${holders.length > 4 ? '…' : ''}`
                      : 'Nobody holds this role now.'}
                  </p>
                )}
              </>
            )}
            {MODE_NOTES[mode] && <p className="text-xs text-muted-foreground">{MODE_NOTES[mode]}</p>}
            {(mode === 'department-map' || mode === 'project-map') && (
              <AssignmentMapEditor
                kind={mode === 'department-map' ? 'department' : 'project'}
                map={stage.assignmentMap || {}}
                canEdit={canEdit}
                directory={directory}
                onChange={assignmentMap => onChange({ ...stage, assignmentMap })}
              />
            )}
          </div>

          <div className="flex items-center gap-1.5 sm:col-span-2 lg:col-span-4">
            <Switch
              checked={Boolean(stage.optional)}
              disabled={!canEdit}
              aria-label="Optional stage"
              onCheckedChange={value => {
                const next = { ...stage };
                if (value) next.optional = true;
                else delete next.optional;
                onChange(next);
              }}
            />
            <span className="text-xs text-slate-700">Optional — skip this stage when nobody is found for it</span>
            <InfoTip label="About optional stages">A required stage with nobody to approve it stops the step and asks for an approver to be set.</InfoTip>
          </div>

          {problem && <p className="text-xs font-medium text-rose-700 sm:col-span-2 lg:col-span-4">{problem}</p>}
        </div>

        {canEdit && (
          <div className="mt-5 flex shrink-0 flex-col gap-0.5">
            <Button size="icon" variant="ghost" className="h-7 w-7" disabled={index === 0} onClick={() => onMove(-1)} aria-label="Move up">
              <ArrowUp className="h-3.5 w-3.5" />
            </Button>
            <Button size="icon" variant="ghost" className="h-7 w-7" disabled={index === count - 1} onClick={() => onMove(1)} aria-label="Move down">
              <ArrowDown className="h-3.5 w-3.5" />
            </Button>
            <Button size="icon" variant="ghost" className="h-7 w-7 text-rose-700" onClick={onRemove} aria-label="Remove stage">
              <Trash2 className="h-3.5 w-3.5" />
            </Button>
          </div>
        )}
      </div>
    </div>
  );
}

/** A person (and a stand-in) per department or project; the rest go to its head. */
function AssignmentMapEditor({
  kind,
  map,
  canEdit,
  directory,
  onChange,
}: {
  kind: 'department' | 'project';
  map: Record<string, { primary: string; alternative?: string }>;
  canEdit: boolean;
  directory: Directory;
  onChange: (map: Record<string, { primary: string; alternative?: string }>) => void;
}) {
  const options = kind === 'department' ? directory.departmentOptions : directory.projectOptions;
  const nameOf = kind === 'department' ? directory.departmentName : directory.projectName;
  const rows = Object.entries(map);
  const unused = options.filter(option => !map[option.value]);

  const setRow = (id: string, row: { primary: string; alternative?: string }) => {
    const clean: { primary: string; alternative?: string } = { primary: row.primary };
    if (row.alternative) clean.alternative = row.alternative;
    onChange({ ...map, [id]: clean });
  };

  const personSelect = (value: string, onPick: (id: string) => void, placeholder: string, allowNone: boolean) => (
    <Select value={value || (allowNone ? '__none' : '')} disabled={!canEdit} onValueChange={picked => onPick(picked === '__none' ? '' : picked)}>
      <SelectTrigger className={cn('h-8 text-xs', HR_PERSON_TRIGGER)}><SelectValue placeholder={placeholder} /></SelectTrigger>
      <SelectContent className="max-h-72">
        {allowNone && <SelectItem value="__none">No stand-in</SelectItem>}
        {directory.personOptions.map(option => (
          <SelectItem key={option.value} value={option.value} textValue={option.label}>{option.node}</SelectItem>
        ))}
      </SelectContent>
    </Select>
  );

  return (
    <div className="space-y-2">
      <p className="text-xs text-muted-foreground">
        {kind === 'department'
          ? 'A department not listed goes to its department head.'
          : 'A project not listed goes to its site in-charge.'}
      </p>
      {rows.map(([id, row]) => (
        <div key={id} className="grid grid-cols-1 items-center gap-2 rounded-md border border-slate-100 p-2 sm:grid-cols-[minmax(0,1fr)_minmax(0,1.3fr)_minmax(0,1.3fr)_auto]">
          <span className="truncate text-sm font-medium text-slate-800">{nameOf(id)}</span>
          {personSelect(row.primary, primary => setRow(id, { ...row, primary }), 'Approver', false)}
          {personSelect(row.alternative || '', alternative => setRow(id, { ...row, alternative }), 'Stand-in', true)}
          {canEdit && (
            <Button
              size="icon"
              variant="ghost"
              className="h-8 w-8 text-rose-700"
              aria-label={`Remove ${nameOf(id)}`}
              onClick={() => {
                const next = { ...map };
                delete next[id];
                onChange(next);
              }}
            >
              <Trash2 className="h-3.5 w-3.5" />
            </Button>
          )}
        </div>
      ))}
      {canEdit && unused.length > 0 && (
        <Select key={rows.length} onValueChange={id => onChange({ ...map, [id]: { primary: '' } })}>
          <SelectTrigger className="h-8 text-left text-xs [&>span]:truncate">
            <SelectValue placeholder={kind === 'department' ? 'Add a department…' : 'Add a project…'} />
          </SelectTrigger>
          <SelectContent className="max-h-72">
            {unused.map(option => (
              <SelectItem key={option.value} value={option.value}>{option.label}</SelectItem>
            ))}
          </SelectContent>
        </Select>
      )}
    </div>
  );
}

/* ------------------------------------------------------------------------------------------------
 * Requirement matrix
 * ---------------------------------------------------------------------------------------------- */

function conditionSummary(rule: HrApprovalRule, directory: Directory): string {
  const when = rule.when || {};
  const parts: string[] = [];
  if (when.requirementTypes?.length) parts.push(when.requirementTypes.join(' / '));
  if (when.employmentTypes?.length) parts.push(when.employmentTypes.join(' / '));
  if (when.priorities?.length) parts.push(`priority ${when.priorities.join(' / ')}`);
  if (when.grades?.length) parts.push(`grade ${when.grades.join(' / ')}`);
  if (when.departmentIds?.length) parts.push(when.departmentIds.map(directory.departmentName).join(' / '));
  if (when.projectIds?.length) parts.push(when.projectIds.map(directory.projectName).join(' / '));
  if (when.seniorManagement !== undefined) parts.push(when.seniorManagement ? 'senior management' : 'not senior management');
  if (when.salaryIncrease !== undefined) parts.push(when.salaryIncrease ? 'with salary increase' : 'no salary increase');
  if (when.ctcAboveBand !== undefined) parts.push(when.ctcAboveBand ? 'CTC above band' : 'CTC within band');
  if (when.withinManpowerPlan !== undefined) parts.push(when.withinManpowerPlan ? 'within plan' : 'outside plan');
  if (when.aboveSanctionedStrength !== undefined) {
    parts.push(when.aboveSanctionedStrength ? 'above sanctioned strength' : 'within sanctioned strength');
  }
  if (when.minPositions !== undefined) parts.push(`${when.minPositions}+ positions`);
  if (when.minAnnualCost !== undefined) parts.push(`annual cost ≥ ₹${when.minAnnualCost.toLocaleString('en-IN')}`);
  return parts.length ? parts.join(', ') : 'every requirement';
}

const newRuleId = () => `rule-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;

/** Lists the rules in their tie-break order; `order` follows the list so the two never disagree. */
function withOrder(rules: HrApprovalRule[]): HrApprovalRule[] {
  return rules.map((rule, index) => ({ ...rule, order: (index + 1) * 10 }));
}

function RuleList({
  rules,
  onChange,
  canEdit,
  directory,
  grades,
}: {
  rules: HrApprovalRule[];
  onChange: (rules: HrApprovalRule[]) => void;
  canEdit: boolean;
  directory: Directory;
  grades: string[];
}) {
  const [editing, setEditing] = useState<{ index: number; rule: HrApprovalRule } | null>(null);

  const move = (index: number, by: number) => {
    const target = index + by;
    if (target < 0 || target >= rules.length) return;
    const next = [...rules];
    [next[index], next[target]] = [next[target], next[index]];
    onChange(withOrder(next));
  };

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1">
          <p className="text-sm font-medium text-slate-800">Approval matrix ({rules.length})</p>
          <InfoTip label="About the approval matrix">
            A requirement takes the active rule matching the most of its conditions. Order only breaks a tie between equally specific rules.
          </InfoTip>
        </div>
        {canEdit && (
          <div className="flex flex-wrap gap-2">
            <Button
              size="sm"
              variant="outline"
              className="gap-1.5"
              onClick={() =>
                setEditing({
                  index: -1,
                  rule: { id: newRuleId(), name: '', active: true, when: {}, stages: [{ key: 'DEPARTMENT_HOD', assignmentType: 'Reporting-based', reportingSource: 'department-hod', tatHours: 24 }] },
                })
              }
            >
              <Plus className="h-3.5 w-3.5" /> Add rule
            </Button>
            {rules.length === 0 && (
              <Button size="sm" variant="ghost" onClick={() => onChange(withOrder(DEFAULT_HR_APPROVAL_RULES))}>
                Load the default matrix
              </Button>
            )}
          </div>
        )}
      </div>

      {rules.map((rule, index) => (
        <div key={rule.id || index} className="rounded-lg border border-slate-200 bg-white p-3">
          <div className="flex flex-wrap items-start justify-between gap-2">
            {/* Full width on a phone, so the buttons wrap underneath instead of squeezing the text. */}
            <div className="min-w-0 basis-full sm:basis-0 sm:flex-1">
              <div className="flex flex-wrap items-center gap-2">
                <span className="truncate text-sm font-medium text-slate-800">{rule.name || 'Untitled rule'}</span>
                {rule.fastTrack && <Badge variant="danger">fast track</Badge>}
                {rule.active === false && <StatusBadge status="inactive" tone="neutral">inactive</StatusBadge>}
              </div>
              <div className="mt-0.5 text-[11px] text-muted-foreground">When: {conditionSummary(rule, directory)}</div>
              <div className="mt-0.5 text-[11px] text-slate-600">
                {(rule.stages || []).map(stage => stageSummary(stage, directory)).join(' → ') || 'No stages'}
              </div>
              {chainProblem(rule.stages || []) && (
                <div className="mt-0.5 text-[11px] font-medium text-rose-700">{chainProblem(rule.stages || [])}</div>
              )}
            </div>

            {canEdit && (
              <div className="flex shrink-0 flex-wrap items-center gap-0.5">
                <Switch
                  checked={rule.active !== false}
                  aria-label={`${rule.name} active`}
                  onCheckedChange={value => onChange(rules.map((row, i) => (i === index ? { ...row, active: value } : row)))}
                />
                <Button size="icon" variant="ghost" className="h-8 w-8" aria-label="Edit rule" onClick={() => setEditing({ index, rule })}>
                  <Pencil className="h-3.5 w-3.5" />
                </Button>
                <Button
                  size="icon"
                  variant="ghost"
                  className="h-8 w-8"
                  aria-label="Duplicate rule"
                  onClick={() =>
                    onChange(withOrder([...rules.slice(0, index + 1), { ...rule, id: newRuleId(), name: `${rule.name} (copy)` }, ...rules.slice(index + 1)]))
                  }
                >
                  <Copy className="h-3.5 w-3.5" />
                </Button>
                <Button size="icon" variant="ghost" className="h-8 w-8" disabled={index === 0} aria-label="Move up" onClick={() => move(index, -1)}>
                  <ArrowUp className="h-3.5 w-3.5" />
                </Button>
                <Button size="icon" variant="ghost" className="h-8 w-8" disabled={index === rules.length - 1} aria-label="Move down" onClick={() => move(index, 1)}>
                  <ArrowDown className="h-3.5 w-3.5" />
                </Button>
                <Button
                  size="icon"
                  variant="ghost"
                  className="h-8 w-8 text-rose-700"
                  aria-label="Delete rule"
                  onClick={() => onChange(withOrder(rules.filter((_, i) => i !== index)))}
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </Button>
              </div>
            )}
          </div>
        </div>
      ))}

      {rules.length === 0 && (
        <p className="rounded-lg border border-dashed border-slate-200 p-4 text-center text-xs text-muted-foreground">
          No rules — every requirement uses the fallback chain.
        </p>
      )}

      {editing && (
        <RuleDialog
          initial={editing.rule}
          isNew={editing.index < 0}
          directory={directory}
          grades={grades}
          onClose={() => setEditing(null)}
          onApply={rule => {
            const next = editing.index < 0 ? [...rules, rule] : rules.map((row, i) => (i === editing.index ? rule : row));
            onChange(withOrder(next));
            setEditing(null);
          }}
        />
      )}
    </div>
  );
}

type TriValue = 'any' | 'yes' | 'no';
const triOf = (value: boolean | undefined): TriValue => (value === undefined ? 'any' : value ? 'yes' : 'no');

function RuleDialog({
  initial,
  isNew,
  directory,
  grades,
  onClose,
  onApply,
}: {
  initial: HrApprovalRule;
  isNew: boolean;
  directory: Directory;
  grades: string[];
  onClose: () => void;
  onApply: (rule: HrApprovalRule) => void;
}) {
  const [rule, setRule] = useState<HrApprovalRule>(initial);
  const [error, setError] = useState<string | null>(null);
  const when = rule.when || {};

  /** Sets one condition; an empty list or "any" removes it, so it no longer narrows the rule. */
  const setWhen = <K extends keyof HrApprovalCondition>(key: K, value: HrApprovalCondition[K] | undefined) => {
    setRule(prev => {
      const next = { ...(prev.when || {}) };
      const empty = value === undefined || (Array.isArray(value) && value.length === 0);
      if (empty) delete next[key];
      else next[key] = value as HrApprovalCondition[K];
      return { ...prev, when: next };
    });
  };

  const tri = (key: 'seniorManagement' | 'salaryIncrease' | 'ctcAboveBand' | 'withinManpowerPlan' | 'aboveSanctionedStrength', label: string, tip: string) => (
    <div className="min-w-0">
      <FieldLabel tip={tip}>{label}</FieldLabel>
      <Select value={triOf(when[key])} onValueChange={value => setWhen(key, value === 'any' ? undefined : value === 'yes')}>
        <SelectTrigger className={HR_DIALOG_FIELD}><SelectValue /></SelectTrigger>
        <SelectContent>
          <SelectItem value="any">Any</SelectItem>
          <SelectItem value="yes">Yes</SelectItem>
          <SelectItem value="no">No</SelectItem>
        </SelectContent>
      </Select>
    </div>
  );

  const listOptions = (values: readonly string[]) => values.map(value => ({ value, label: value }));
  const gradeOptions = listOptions(Array.from(new Set([...grades, ...(when.grades || [])])));

  /** What still stops the rule being applied, checked in the order Apply checks it. */
  const notReady = !rule.name.trim()
    ? 'Give the rule a name.'
    : (rule.stages || []).length === 0
      ? 'Add at least one stage.'
      : chainProblem(rule.stages);

  const apply = () => {
    if (notReady) return setError(notReady);
    onApply({ ...rule, name: rule.name.trim() });
  };

  const conditionCount = Object.values(when).filter(value => value !== undefined && !(Array.isArray(value) && value.length === 0)).length;
  const stages = rule.stages || [];
  // Amber while the rule is being filled in; red once Apply has been refused for it.
  const messageTone = notReady ? (error ? 'error' : 'warn') : 'ok';

  return (
    <HrThemedDialog
      open
      onOpenChange={open => !open && onClose()}
      eyebrow="PEOPLE & CULTURE · CONFIGURATION"
      title={isNew ? 'New approval rule' : `Edit rule — ${initial.name}`}
      subtitle="Which requirements the rule matches, and who approves them."
      size="xl"
      message={notReady || 'Ready to apply.'}
      messageTone={messageTone}
      actions={
        <>
          <Button type="button" variant="outline" onClick={onClose}>Cancel</Button>
          <Button type="button" onClick={apply} className={HR_DIALOG_PRIMARY}>{isNew ? 'Add rule' : 'Apply'}</Button>
        </>
      }
      aside={
        <>
          <HrDialogAsideCard title="Rule at a glance">
            <HrGlanceRow label="Name" value={rule.name.trim()} />
            <HrGlanceRow label="Status" value={rule.active !== false ? 'Active' : 'Inactive'} />
            <HrGlanceRow label="Fast track" value={rule.fastTrack ? 'Yes' : 'No'} />
            <HrGlanceRow label="Conditions" value={conditionCount ? `${conditionCount} set` : 'Matches every requirement'} />
            <HrGlanceRow
              label="Approval chain"
              value={stages.length ? stages.map(stage => stage.label || HR_APPROVAL_STAGE_LABELS[stage.key]).join(' → ') : undefined}
            />
          </HrDialogAsideCard>
          <HrDialogHint>
            {isNew ? 'Add rule' : 'Apply'} puts the rule in the matrix; nothing is stored until you press Save on the Approvals tab.
          </HrDialogHint>
        </>
      }
    >
      <HrDialogSection tone="violet" icon={SlidersHorizontal} title="Rule" columns={1}>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-[minmax(0,1fr)_auto_auto] sm:items-end">
          <div className="min-w-0">
            <FieldLabel>Rule name *</FieldLabel>
            <Input
              className={HR_DIALOG_FIELD}
              value={rule.name}
              onChange={event => setRule(prev => ({ ...prev, name: event.target.value }))}
              placeholder="e.g. Site engineers on contract"
            />
          </div>
          <label className="flex h-10 items-center gap-2 text-sm text-slate-800">
            <Switch checked={rule.active !== false} onCheckedChange={value => setRule(prev => ({ ...prev, active: value }))} /> Active
          </label>
          <div className="flex h-10 items-center gap-2">
            <Switch
              checked={Boolean(rule.fastTrack)}
              aria-label="Fast track"
              onCheckedChange={value => setRule(prev => ({ ...prev, fastTrack: value }))}
            />
            <span className="text-sm text-slate-800">Fast track</span>
            <InfoTip label="About fast track">Marks requirements routed by this rule as fast-track hiring in the register and the approval inbox.</InfoTip>
          </div>
        </div>
      </HrDialogSection>

      <HrDialogSection
        tone="blue"
        icon={Filter}
        title="When"
        tip="Leave a condition empty or on Any and it does not narrow the rule. A rule with no conditions matches every requirement."
        columns={3}
      >
        <ConditionList label="Requirement type" options={listOptions(REQUIREMENT_TYPES)} value={when.requirementTypes || []} onChange={value => setWhen('requirementTypes', value as HrApprovalCondition['requirementTypes'])} />
        <ConditionList label="Employment type" options={listOptions(EMPLOYMENT_TYPES)} value={when.employmentTypes || []} onChange={value => setWhen('employmentTypes', value as HrApprovalCondition['employmentTypes'])} />
        <ConditionList label="Priority" options={listOptions(REQUIREMENT_PRIORITIES)} value={when.priorities || []} onChange={value => setWhen('priorities', value as HrApprovalCondition['priorities'])} />
        <ConditionList
          label="Grade"
          options={gradeOptions}
          value={when.grades || []}
          emptyText={gradeOptions.length ? 'Any grade' : 'Add grades under Masters to pick them here.'}
          onChange={value => setWhen('grades', value)}
        />
        <ConditionList label="Department" options={directory.departmentOptions} value={when.departmentIds || []} onChange={value => setWhen('departmentIds', value)} />
        <ConditionList label="Project" options={directory.projectOptions} value={when.projectIds || []} onChange={value => setWhen('projectIds', value)} />
        {tri('seniorManagement', 'Senior management grade', 'The grade is one of the senior management grades under Masters.')}
        {tri('salaryIncrease', 'Replacement with a salary increase', 'A replacement offered more than the outgoing employee earned.')}
        {tri('ctcAboveBand', 'Expected CTC above the band', 'The requirement’s expected CTC is above its grade’s CTC band.')}
        {tri('withinManpowerPlan', 'Within the manpower plan', 'The manpower plan has room for these positions.')}
        {tri('aboveSanctionedStrength', 'Above sanctioned strength', 'The positions push the designation past its sanctioned strength.')}
        <div className="min-w-0">
          <FieldLabel>At least this many positions</FieldLabel>
          <Input
            type="number"
            inputMode="decimal"
            className={HR_DIALOG_FIELD}
            value={when.minPositions ?? ''}
            placeholder="Any"
            onChange={event => setWhen('minPositions', event.target.value === '' ? undefined : Number(event.target.value) || 0)}
          />
        </div>
        <div className="min-w-0">
          <FieldLabel>Annual cost at least (₹)</FieldLabel>
          <Input
            type="number"
            inputMode="decimal"
            className={HR_DIALOG_FIELD}
            value={when.minAnnualCost ?? ''}
            placeholder="Any"
            onChange={event => setWhen('minAnnualCost', event.target.value === '' ? undefined : Number(event.target.value) || 0)}
          />
        </div>
      </HrDialogSection>

      <HrDialogSection tone="mint" icon={Workflow} title="Approval chain" columns={1}>
        <ChainEditor stages={stages} canEdit directory={directory} onChange={next => setRule(prev => ({ ...prev, stages: next }))} />
      </HrDialogSection>
    </HrThemedDialog>
  );
}

function ConditionList({
  label,
  options,
  value,
  onChange,
  emptyText = 'Any',
}: {
  label: string;
  options: HrPickerOption[];
  value: string[];
  onChange: (value: string[]) => void;
  emptyText?: string;
}) {
  return (
    <div className="min-w-0">
      <FieldLabel>{label}</FieldLabel>
      <HrMultiPicker options={options} value={value} onChange={onChange} emptyText={emptyText} placeholder={`Add a ${label.toLowerCase()}…`} />
    </div>
  );
}
