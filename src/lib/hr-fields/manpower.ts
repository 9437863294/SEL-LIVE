import { defineHrForm, type HrFormDef } from '../hr-field-control';

/**
 * The plan-line dialog of `src/components/hr/manpower-planning.tsx`. Field keys are the keys of the
 * plan line `upsertManpowerPlan` saves; `scope` is the dialog's own department-or-project choice.
 *
 * Locked: the designation, which the service refuses to save without, and the project, which is
 * asked only for a project plan and is then the plan's scope. A department plan always asks for its
 * department for the same reason, whatever is set here.
 */
export const MANPOWER_PLAN_FORM = defineHrForm({
  key: 'manpowerPlan',
  title: 'Manpower plan line',
  where: 'Manpower Planning › Add / Edit plan line',
  fields: [
    {
      key: 'scope',
      label: 'Plan for',
      noRequired: true,
      note: 'A department or a project / site. When hidden, new lines are department plans.',
    },
    {
      key: 'departmentId',
      label: 'Department',
      note: 'Always asked, and required, on a department plan — it is the plan’s scope. Hiding it or making it required here applies to project plans.',
    },
    { key: 'projectId', label: 'Project', locked: true, note: 'Asked only on a project plan, where it is the plan’s scope.' },
    { key: 'designation', label: 'Designation', locked: true, note: 'Requirements are checked against the plan line for their designation.' },
    { key: 'grade', label: 'Grade' },
    {
      key: 'approvedStrength',
      label: 'Approved strength',
      required: true,
      note: 'The sanctioned strength requirements are checked against. Counts as 0 when hidden.',
    },
    { key: 'existingStrength', label: 'Existing (on roll)', required: true, note: 'Counts as 0 when hidden.' },
    { key: 'plannedAdditional', label: 'Planned additional' },
    { key: 'expectedExits', label: 'Expected exits' },
    { key: 'status', label: 'Status', noRequired: true, note: 'Defaults to Draft when hidden.' },
    { key: 'remarks', label: 'Remarks' },
  ],
});

export const MANPOWER_FORMS: HrFormDef[] = [MANPOWER_PLAN_FORM];
