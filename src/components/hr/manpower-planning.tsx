'use client';

import { useMemo, useState } from 'react';
import Link from 'next/link';
import { AlertTriangle, Briefcase, Building2, Download, Loader2, Pencil, Plus, StickyNote, Target, UserCheck, UserMinus, UserPlus, Users } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Textarea } from '@/components/ui/textarea';
import { useToast } from '@/hooks/use-toast';
import {
  HR_COLLECTIONS,
  financialYearForHrDate,
  isOpenRequirementStatus,
  summarizeManpowerPosition,
  summarizeRequirementFill,
  type HrManpowerPlan,
  type HrRequirement,
} from '@/lib/hr-requirement';
import { HrControlError, upsertManpowerPlan } from '@/lib/hr-requirement-service';
import { MANPOWER_PLAN_FORM } from '@/lib/hr-fields/manpower';
import { exportRowsToExcel } from '@/lib/report-excel';
import { HrControlledField, useHrFormFields } from './hr-fields';
import { HrDeleteButton } from './hr-delete-button';
import {
  HR_DIALOG_FIELD,
  HR_DIALOG_PRIMARY,
  HrDialogAsideCard,
  HrDialogHint,
  HrDialogSection,
  HrDialogSections,
  HrGlanceRow,
  HrThemedDialog,
} from './hr-dialog-kit';
import {
  HrDataList,
  HrEmptyState,
  HrLoader,
  HrMeter,
  type HrListColumn,
} from './hr-ui';
import { useHrCollection, useHrConfig, useHrPermissions } from './use-hr-config';
import { HrSuggestInput } from './hr-multi-picker';
import { HR_PURPLE, HrHeroBanner } from './hr-hero';
import { FilterBar } from '@/components/shared/filter-bar';
import { StatusBadge, type StatusTone } from '@/components/shared/status-badge';
import { TableCard } from '@/components/shared/table-card';

/**
 * Manpower planning, spec section 4.
 *
 * A plan line is (department or project) × designation, carrying the sanctioned strength that the
 * approval matrix later checks a requisition against (section 13). Existing strength is entered
 * rather than counted from the employee master on purpose: the plan records what was *approved and
 * known* when it was set, and a live headcount query would silently re-baseline the sanction every
 * time somebody resigned.
 *
 * The "under recruitment" column is live, though — it comes from open requirements, which is what
 * makes the vacancy figure actionable rather than historical.
 */

/** A plan line's staffing position on the app's status tones. */
const POSITION_TONE: Record<string, StatusTone> = {
  'Fully staffed': 'success',
  'Covered by pipeline': 'info',
  'Short staffed': 'warning',
  'Critically short': 'danger',
  'Over strength': 'neutral',
};

export default function ManpowerPlanning() {
  const { toast } = useToast();
  const { departments, projects, settings, loading: configLoading } = useHrConfig();
  const permissions = useHrPermissions();
  const { rows: plans, loading } = useHrCollection<HrManpowerPlan>(HR_COLLECTIONS.manpowerPlans);
  const { rows: requirements } = useHrCollection<HrRequirement>(HR_COLLECTIONS.requirements);

  const [financialYear, setFinancialYear] = useState(financialYearForHrDate());
  const [departmentId, setDepartmentId] = useState('all');
  const [projectId, setProjectId] = useState('all');
  const [editing, setEditing] = useState<HrManpowerPlan | null>(null);
  const [creating, setCreating] = useState(false);

  /** Open requirements per (scope × designation), so a plan row can show live recruitment. */
  const openPositions = useMemo(() => {
    const map = new Map<string, number>();
    for (const requirement of requirements) {
      if (!isOpenRequirementStatus(requirement.status)) continue;
      const fill = summarizeRequirementFill({
        requestedQuantity: requirement.requestedQuantity,
        joinedCount: requirement.joinedCount,
        cancelledPositions: requirement.cancelledPositions,
      });
      const key = `${requirement.projectId || requirement.departmentId}__${requirement.designation}`.toLowerCase();
      map.set(key, (map.get(key) || 0) + fill.balance);
    }
    return map;
  }, [requirements]);

  const decorated = useMemo(
    () =>
      plans
        .filter(plan => (financialYear === 'all' ? true : plan.financialYear === financialYear))
        .filter(plan => (departmentId === 'all' ? true : plan.departmentId === departmentId))
        .filter(plan => (projectId === 'all' ? true : plan.projectId === projectId))
        .map(plan => {
          const key = `${plan.projectId || plan.departmentId}__${plan.designation}`.toLowerCase();
          const position = summarizeManpowerPosition({
            approvedStrength: plan.approvedStrength,
            existing: plan.existingStrength,
            underRecruitment: openPositions.get(key) || 0,
            plannedAdditional: plan.plannedAdditional,
          });
          return { ...plan, position };
        })
        .sort(
          (a, b) =>
            (a.departmentName || a.projectName || '').localeCompare(b.departmentName || b.projectName || '') ||
            (a.designation || '').localeCompare(b.designation || ''),
        ),
    [plans, financialYear, departmentId, projectId, openPositions],
  );

  const totals = useMemo(
    () =>
      decorated.reduce(
        (accumulator, row) => ({
          sanctioned: accumulator.sanctioned + row.position.approvedStrength,
          existing: accumulator.existing + row.position.existing,
          planned: accumulator.planned + row.position.plannedAdditional,
          vacancy: accumulator.vacancy + row.position.shortage,
          critical: accumulator.critical + row.position.criticalShortage,
        }),
        { sanctioned: 0, existing: 0, planned: 0, vacancy: 0, critical: 0 },
      ),
    [decorated],
  );

  const years = useMemo(() => {
    const set = new Set(plans.map(plan => plan.financialYear).filter(Boolean));
    set.add(financialYearForHrDate());
    return Array.from(set).sort().reverse();
  }, [plans]);

  const columns: Array<HrListColumn<(typeof decorated)[number]>> = [
    {
      header: 'Scope',
      mobile: 'title',
      cell: row => (
        <div className="min-w-0">
          <p className="truncate font-medium text-slate-800">{row.projectName || row.departmentName || '—'}</p>
          <p className="truncate text-xs text-muted-foreground">{row.projectName ? 'Project' : 'Department'}</p>
        </div>
      ),
    },
    { header: 'Designation', mobile: 'title', cell: row => row.designation },
    { header: 'Grade', className: 'hidden xl:table-cell', cell: row => row.grade || '—' },
    { header: 'Sanctioned', align: 'right', cell: row => <span className="tabular-nums font-medium">{row.position.approvedStrength}</span> },
    { header: 'On roll', align: 'right', cell: row => <span className="tabular-nums">{row.position.existing}</span> },
    { header: 'Planned +', align: 'right', className: 'hidden lg:table-cell', cell: row => <span className="tabular-nums">{row.position.plannedAdditional}</span> },
    {
      header: 'Vacancy',
      align: 'right',
      cell: row => (
        <span className={row.position.shortage > 0 ? 'font-medium tabular-nums text-rose-700' : 'tabular-nums text-muted-foreground'}>
          {row.position.shortage}
        </span>
      ),
    },
    {
      header: 'Under recruitment',
      align: 'right',
      className: 'hidden lg:table-cell',
      cell: row => <span className="tabular-nums">{row.position.underRecruitment}</span>,
    },
    {
      header: 'Critical gap',
      align: 'right',
      cell: row =>
        row.position.criticalShortage > 0 ? (
          <StatusBadge tone="danger" className="tabular-nums">
            {row.position.criticalShortage}
          </StatusBadge>
        ) : (
          <span className="text-xs text-muted-foreground">—</span>
        ),
    },
    {
      header: 'Position',
      className: 'hidden xl:table-cell',
      mobile: 'aside',
      cell: row => <StatusBadge status={row.position.status} tone={POSITION_TONE[row.position.status]} />,
    },
    {
      header: 'Fulfilment',
      className: 'hidden lg:table-cell',
      mobile: 'omit',
      cell: row => (
        <div className="w-24">
          <HrMeter label="" percent={row.position.fulfilmentPercent} />
        </div>
      ),
    },
    {
      header: 'Actions',
      mobile: 'footer',
      cell: row => {
        const canEdit = permissions.can('Edit', 'Manpower Planning');
        // Delete hides itself without the permission; this only decides whether the dash shows.
        const canDelete = permissions.can('Delete', 'Manpower Planning');
        if (!canEdit && !canDelete) return <span className="text-xs text-muted-foreground">—</span>;
        return (
          <div className="flex items-center gap-1">
            {canEdit && (
              <Button size="sm" variant="outline" className="gap-1" onClick={() => setEditing(row)}>
                <Pencil className="h-3.5 w-3.5" /> Edit
              </Button>
            )}
            <HrDeleteButton kind="manpowerPlan" id={row.id} name={row.designation} />
          </div>
        );
      },
    },
  ];

  if (loading || configLoading) return <HrLoader label="Loading the manpower plan…" />;

  return (
    <div>
      <HrHeroBanner
        eyebrow="PEOPLE & CULTURE · MANPOWER PLANNING"
        title="Manpower Planning"
        subtitle={`Sanctioned strength per designation · ${decorated.length} plan ${decorated.length === 1 ? 'line' : 'lines'}`}
        stats={[
          { label: 'Sanctioned', value: totals.sanctioned, icon: Target, tone: 'blue' },
          { label: 'On roll', value: totals.existing, icon: UserCheck, tone: 'green' },
          { label: 'Planned addition', value: totals.planned, icon: UserPlus, tone: 'violet' },
          { label: 'Vacancy', value: totals.vacancy, icon: UserMinus, tone: 'amber' },
          { label: 'Critical gap', value: totals.critical, icon: AlertTriangle, tone: 'rose', hint: 'No recruitment running' },
        ]}
        actions={
          <>
            {permissions.can('Export', 'Manpower Planning') && (
              <Button
                variant="outline"
                className="gap-2 bg-white"
                onClick={() =>
                  exportRowsToExcel(
                    'Manpower Plan',
                    decorated.map(row => ({
                      'Financial Year': row.financialYear,
                      Department: row.departmentName || '',
                      Project: row.projectName || '',
                      Designation: row.designation,
                      Grade: row.grade || '',
                      'Approved Strength': row.position.approvedStrength,
                      Existing: row.position.existing,
                      'Planned Additional': row.position.plannedAdditional,
                      Vacancy: row.position.shortage,
                      'Under Recruitment': row.position.underRecruitment,
                      'Critical Gap': row.position.criticalShortage,
                      Position: row.position.status,
                      Status: row.status,
                    })),
                  )
                }
              >
                <Download className="h-4 w-4" /> Export
              </Button>
            )}
            {permissions.can('Add', 'Manpower Planning') && (
              <Button className="gap-2 text-white" style={{ background: HR_PURPLE }} onClick={() => setCreating(true)}>
                <Plus className="h-4 w-4" /> Add plan line
              </Button>
            )}
          </>
        }
      />

      <TableCard
        title="Plan lines"
        count={decorated.length}
        total={plans.length}
        noun="line"
        toolbar={
          <FilterBar
            activeCount={(financialYear !== financialYearForHrDate() ? 1 : 0) + (departmentId !== 'all' ? 1 : 0) + (projectId !== 'all' ? 1 : 0)}
            onClear={() => {
              setFinancialYear(financialYearForHrDate());
              setDepartmentId('all');
              setProjectId('all');
            }}
          >
            <Select value={financialYear} onValueChange={setFinancialYear}>
              <SelectTrigger aria-label="Financial year"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All years</SelectItem>
                {years.map(year => (
                  <SelectItem key={year} value={year}>{year}</SelectItem>
                ))}
              </SelectContent>
            </Select>
            <Select value={departmentId} onValueChange={setDepartmentId}>
              <SelectTrigger aria-label="Department"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All departments</SelectItem>
                {departments.map(department => (
                  <SelectItem key={department.id} value={department.id}>{department.name}</SelectItem>
                ))}
              </SelectContent>
            </Select>
            <Select value={projectId} onValueChange={setProjectId}>
              <SelectTrigger aria-label="Project"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All projects</SelectItem>
                {projects.map(project => (
                  <SelectItem key={project.id} value={project.id}>{project.projectName}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </FilterBar>
        }
      >
        <div className="p-3 sm:p-0">
          <HrDataList
            frameless
            rows={decorated}
            columns={columns}
            rowClassName={row => (row.position.criticalShortage > 0 ? 'bg-rose-50/40' : undefined)}
            empty={
              <HrEmptyState
                icon={Target}
                title="No manpower plan lines yet"
                description="Set the sanctioned strength per designation so requirements can be checked against an approved plan."
                action={
                  permissions.can('Add', 'Manpower Planning') ? (
                    <Button size="sm" className="gap-2" onClick={() => setCreating(true)}>
                      <Plus className="h-4 w-4" /> Add plan line
                    </Button>
                  ) : undefined
                }
              />
            }
          />
        </div>
      </TableCard>

      {/* Keyed by the line, so an edit starts from that line's values (and a hidden field keeps them). */}
      <PlanDialog
        key={editing?.id || 'new'}
        open={creating || Boolean(editing)}
        plan={editing}
        defaultFinancialYear={financialYear === 'all' ? financialYearForHrDate() : financialYear}
        onClose={() => {
          setCreating(false);
          setEditing(null);
        }}
      />
    </div>
  );
}

function PlanDialog({
  open,
  plan,
  defaultFinancialYear,
  onClose,
}: {
  open: boolean;
  plan: HrManpowerPlan | null;
  defaultFinancialYear: string;
  onClose: () => void;
}) {
  const { toast } = useToast();
  const { departments, projects, settings, actor } = useHrConfig();
  const fields = useHrFormFields(settings, MANPOWER_PLAN_FORM);
  const [scope, setScope] = useState<'department' | 'project'>(plan?.projectId ? 'project' : 'department');
  const [departmentId, setDepartmentId] = useState(plan?.departmentId || '');
  const [projectId, setProjectId] = useState(plan?.projectId || '');
  const [designation, setDesignation] = useState(plan?.designation || '');
  const [grade, setGrade] = useState(plan?.grade || '');
  const [approvedStrength, setApprovedStrength] = useState(String(plan?.approvedStrength ?? ''));
  const [existingStrength, setExistingStrength] = useState(String(plan?.existingStrength ?? ''));
  const [plannedAdditional, setPlannedAdditional] = useState(String(plan?.plannedAdditional ?? ''));
  const [expectedExits, setExpectedExits] = useState(String(plan?.expectedExits ?? ''));
  const [remarks, setRemarks] = useState(plan?.remarks || '');
  const [status, setStatus] = useState<HrManpowerPlan['status']>(plan?.status || 'Draft');
  const [saving, setSaving] = useState(false);

  if (!open) return null;

  // A department plan always asks for its department — it is the plan's scope, and the service needs
  // a department or a project. HR's choice for the field applies to project plans.
  const departmentSetting =
    scope === 'department' ? { ...fields.field('departmentId'), visible: true, required: true } : fields.field('departmentId');

  const submit = async () => {
    if (!actor) return;
    const gap = fields.missing({
      scope,
      departmentId,
      grade,
      approvedStrength,
      existingStrength,
      plannedAdditional,
      expectedExits,
      status,
      remarks,
    });
    if (gap) {
      toast({ title: 'Could not save', description: `${gap} is required.`, variant: 'destructive' });
      return;
    }
    setSaving(true);
    try {
      await upsertManpowerPlan(
        {
          id: plan?.id,
          financialYear: plan?.financialYear || defaultFinancialYear,
          departmentId: scope === 'department' ? departmentId : departmentId || undefined,
          departmentName: departments.find(row => row.id === departmentId)?.name,
          projectId: scope === 'project' ? projectId : undefined,
          projectName: scope === 'project' ? projects.find(row => row.id === projectId)?.projectName : undefined,
          designation,
          grade: grade || undefined,
          approvedStrength: Number(approvedStrength) || 0,
          existingStrength: Number(existingStrength) || 0,
          plannedAdditional: Number(plannedAdditional) || 0,
          expectedExits: Number(expectedExits) || 0,
          remarks,
          status,
        },
        actor,
      );
      toast({ title: plan ? 'Plan line updated' : 'Plan line added' });
      onClose();
    } catch (error) {
      toast({
        title: 'Could not save',
        description: error instanceof HrControlError || error instanceof Error ? error.message : 'Something went wrong.',
        variant: 'destructive',
      });
    } finally {
      setSaving(false);
    }
  };

  const blocked = saving || !designation || (scope === 'project' ? !projectId : !departmentId);
  const gap = fields.missing({
    scope,
    departmentId,
    grade,
    approvedStrength,
    existingStrength,
    plannedAdditional,
    expectedExits,
    status,
    remarks,
  });
  const notReady = !designation
    ? `${fields.field('designation').label} is required.`
    : scope === 'project' && !projectId
      ? `${fields.field('projectId').label} is required.`
      : scope === 'department' && !departmentId
        ? `${departmentSetting.label} is required.`
        : gap
          ? `${gap} is required.`
          : null;
  const financialYear = plan?.financialYear || defaultFinancialYear;
  const scopeName =
    scope === 'project'
      ? projects.find(row => row.id === projectId)?.projectName
      : departments.find(row => row.id === departmentId)?.name;
  // Sanctioned minus on roll — the vacancy the line authorises (the register adds the live pipeline).
  const position = summarizeManpowerPosition({
    approvedStrength: Number(approvedStrength) || 0,
    existing: Number(existingStrength) || 0,
  });
  const strengthKeys = ['approvedStrength', 'existingStrength', 'plannedAdditional', 'expectedExits'] as const;

  return (
    <HrThemedDialog
      open
      onOpenChange={onClose}
      eyebrow="PEOPLE & CULTURE · MANPOWER PLANNING"
      title={plan ? 'Edit plan line' : 'Add plan line'}
      subtitle="Spec section 4 — the sanctioned strength a requisition is checked against."
      size="lg"
      preventClose={saving}
      onSubmit={() => {
        if (!blocked) void submit();
      }}
      message={notReady || (plan ? 'Saving updates this plan line.' : `Adds a line to the ${financialYear} plan.`)}
      messageTone={notReady ? 'warn' : 'muted'}
      actions={
        <>
          <Button type="button" variant="outline" onClick={onClose} disabled={saving}>Cancel</Button>
          <Button type="submit" disabled={blocked} className={`gap-2 ${HR_DIALOG_PRIMARY}`}>
            {saving && <Loader2 className="h-4 w-4 animate-spin" />} Save
          </Button>
        </>
      }
      aside={
        <>
          <HrDialogAsideCard title="Plan line at a glance">
            <HrGlanceRow label="Financial year" value={financialYear} />
            <HrGlanceRow label={scope === 'project' ? 'Project' : 'Department'} value={scopeName} />
            <HrGlanceRow label={fields.field('designation').label} value={designation.trim()} />
            {fields.shows('grade') && <HrGlanceRow label={fields.field('grade').label} value={grade.trim()} />}
            {fields.shows('approvedStrength') && (
              <HrGlanceRow label={fields.field('approvedStrength').label} value={approvedStrength} />
            )}
            {fields.shows('existingStrength') && (
              <HrGlanceRow label={fields.field('existingStrength').label} value={existingStrength} />
            )}
            {fields.shows('approvedStrength') && (
              <HrGlanceRow
                label="Vacancy"
                value={
                  approvedStrength === ''
                    ? undefined
                    : position.vacancy < 0
                      ? `Over by ${-position.vacancy}`
                      : String(position.vacancy)
                }
              />
            )}
            {fields.shows('status') && <HrGlanceRow label={fields.field('status').label} value={status} />}
          </HrDialogAsideCard>
          <HrDialogHint>
            Requisitions for this designation are checked against its sanctioned strength. Existing strength is what was known
            when the plan was set; it is not recounted from the employee master.
          </HrDialogHint>
        </>
      }
    >
      <HrDialogSections columns={2}>
        <HrDialogSection tone="violet" icon={Building2} title="Scope" columns={1}>
          <HrControlledField setting={fields.field('scope')}>
            <Select value={scope} onValueChange={value => setScope(value as typeof scope)}>
              <SelectTrigger className={HR_DIALOG_FIELD}><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="department">A department</SelectItem>
                <SelectItem value="project">A project / site</SelectItem>
              </SelectContent>
            </Select>
          </HrControlledField>

          <HrControlledField setting={departmentSetting}>
            <Select value={departmentId} onValueChange={setDepartmentId}>
              <SelectTrigger className={HR_DIALOG_FIELD}><SelectValue placeholder="Select department" /></SelectTrigger>
              <SelectContent className="max-h-64">
                {departments.map(department => (
                  <SelectItem key={department.id} value={department.id}>{department.name}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </HrControlledField>

          {scope === 'project' && (
            <HrControlledField setting={fields.field('projectId')}>
              <Select value={projectId} onValueChange={setProjectId}>
                <SelectTrigger className={HR_DIALOG_FIELD}><SelectValue placeholder="Select project" /></SelectTrigger>
                <SelectContent className="max-h-64">
                  {projects.map(project => (
                    <SelectItem key={project.id} value={project.id}>{project.projectName}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </HrControlledField>
          )}
        </HrDialogSection>

        <HrDialogSection tone="blue" icon={Briefcase} title="Position" columns={1}>
          <HrControlledField setting={fields.field('designation')}>
            <HrSuggestInput
              value={designation}
              onChange={setDesignation}
              suggestions={settings.masters.designations}
              placeholder="Pick or type a designation"
            />
          </HrControlledField>

          <HrControlledField setting={fields.field('grade')}>
            <HrSuggestInput value={grade} onChange={setGrade} suggestions={settings.masters.grades} placeholder="Pick or type a grade" />
          </HrControlledField>
          <HrControlledField setting={fields.field('status')}>
            <Select value={status} onValueChange={value => setStatus(value as HrManpowerPlan['status'])}>
              <SelectTrigger className={HR_DIALOG_FIELD}><SelectValue /></SelectTrigger>
              <SelectContent>
                {(['Draft', 'Approved', 'Revised', 'Closed'] as const).map(value => (
                  <SelectItem key={value} value={value}>{value}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </HrControlledField>
        </HrDialogSection>

        <HrDialogSection tone="mint" icon={Users} title="Strength" wide hidden={!strengthKeys.some(key => fields.shows(key))}>
          <HrControlledField setting={fields.field('approvedStrength')}>
            <Input type="number" inputMode="decimal" min={0} className={HR_DIALOG_FIELD} value={approvedStrength} onChange={event => setApprovedStrength(event.target.value)} />
          </HrControlledField>
          <HrControlledField setting={fields.field('existingStrength')}>
            <Input type="number" inputMode="decimal" min={0} className={HR_DIALOG_FIELD} value={existingStrength} onChange={event => setExistingStrength(event.target.value)} />
          </HrControlledField>
          <HrControlledField setting={fields.field('plannedAdditional')}>
            <Input type="number" inputMode="decimal" min={0} className={HR_DIALOG_FIELD} value={plannedAdditional} onChange={event => setPlannedAdditional(event.target.value)} />
          </HrControlledField>
          <HrControlledField setting={fields.field('expectedExits')}>
            <Input type="number" inputMode="decimal" min={0} className={HR_DIALOG_FIELD} value={expectedExits} onChange={event => setExpectedExits(event.target.value)} />
          </HrControlledField>
        </HrDialogSection>

        <HrDialogSection tone="amber" icon={StickyNote} title="Remarks" wide columns={1} hidden={!fields.shows('remarks')}>
          <HrControlledField setting={fields.field('remarks')}>
            <Textarea rows={2} className={HR_DIALOG_FIELD} value={remarks} onChange={event => setRemarks(event.target.value)} />
          </HrControlledField>
        </HrDialogSection>
      </HrDialogSections>
    </HrThemedDialog>
  );
}
