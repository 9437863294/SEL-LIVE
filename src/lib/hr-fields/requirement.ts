import { defineHrForm, type HrFormDef } from '../hr-field-control';

/**
 * The requirement wizard (`src/components/hr/requirement-form.tsx`). Keys are the wizard's own state
 * keys, so the form reads `fields.field('grade')` for `form.grade`.
 *
 * Locked: what the module cannot run without — the department and type route the approval, the
 * designation and quantity are what is being hired, a replacement must name who leaves (control rule
 * 63.11), and a gender requirement must be justified (spec section 7). The service checks the other
 * mandatory fields against these settings (`validateRequirementInput`), so a field HR makes optional
 * is optional there too.
 */
export const REQUIREMENT_FORM = defineHrForm({
  key: 'requirement',
  title: 'Manpower requirement',
  where: 'Requirement Register › New requirement / Edit',
  fields: [
    // Step 1 — requirement info
    { key: 'requirementDate', label: 'Requirement date', group: 'Requirement info', noRequired: true, note: 'Defaults to today.' },
    { key: 'departmentId', label: 'Department', group: 'Requirement info', locked: true, note: 'Routes the approval and finds the department head.' },
    { key: 'projectId', label: 'Project / site', group: 'Requirement info', note: 'Project-based approval stages and project manpower read it.' },
    { key: 'siteName', label: 'Site', group: 'Requirement info' },
    { key: 'location', label: 'Location', group: 'Requirement info', note: 'Falls back to the project’s location when left blank.' },
    { key: 'requestingManagerId', label: 'Requesting manager', group: 'Requirement info', required: true, note: 'Approval stages set to “Requester’s manager” go to this person. Defaults to whoever raises the requirement.' },
    { key: 'requirementOwnerId', label: 'Requirement owner (HOD)', group: 'Requirement info' },
    { key: 'requirementType', label: 'Type', group: 'Requirement info', locked: true, note: 'Routes the approval matrix.' },
    { key: 'requirementReason', label: 'Reason', group: 'Requirement info', required: true, note: 'Checked on replacement requirements only. Hidden, a replacement’s reason is recorded as Resignation.' },
    { key: 'replacementEmployeeId', label: 'Employee', group: 'Requirement info', locked: true, note: 'Shown for replacements; a replacement must name who is leaving.' },
    { key: 'replacementLastWorkingDate', label: 'Last working date', group: 'Requirement info', note: 'Asked on replacement requirements only.' },

    // Step 2 — position
    { key: 'designation', label: 'Designation', group: 'Position', locked: true },
    { key: 'jobTitle', label: 'Job title', group: 'Position', note: 'Takes the designation when left blank.' },
    { key: 'grade', label: 'Grade', group: 'Position', required: true, note: 'Finds the CTC band and the senior-management route.' },
    { key: 'requestedQuantity', label: 'Number required', group: 'Position', locked: true },
    { key: 'employmentType', label: 'Employment type', group: 'Position', noRequired: true, note: 'Defaults to Permanent when hidden.' },
    { key: 'reportingToId', label: 'Reporting to', group: 'Position' },
    { key: 'requiredJoiningDate', label: 'Required joining date', group: 'Position', required: true },
    { key: 'priority', label: 'Priority', group: 'Position', noRequired: true, note: 'Sets the SLA target; defaults to Normal when hidden.' },
    { key: 'shift', label: 'Shift', group: 'Position' },
    { key: 'travelRequirement', label: 'Travel requirement', group: 'Position' },
    { key: 'minExperienceYears', label: 'Minimum experience (years)', group: 'Position', required: true },
    { key: 'maxExperienceYears', label: 'Maximum experience (years)', group: 'Position' },
    { key: 'qualification', label: 'Qualification', group: 'Position', required: true },
    { key: 'specialization', label: 'Specialisation', group: 'Position' },
    { key: 'ageRange', label: 'Age range', group: 'Position', note: 'The minimum and maximum age together; when required, either one will do.' },
    { key: 'genderRequirement', label: 'Gender requirement', group: 'Position', noRequired: true, note: 'Defaults to Any when hidden.' },
    { key: 'genderRequirementJustification', label: 'Occupational justification', group: 'Position', locked: true, note: 'Shown only when a gender is stated, which the law requires to be justified.' },

    // Step 3 — skills
    { key: 'primarySkills', label: 'Primary skills', group: 'Skills', required: true },
    { key: 'secondarySkills', label: 'Secondary skills', group: 'Skills' },
    { key: 'mandatorySkills', label: 'Mandatory skills', group: 'Skills' },
    { key: 'preferredSkills', label: 'Preferred skills', group: 'Skills' },
    { key: 'domain', label: 'Domain', group: 'Skills' },
    { key: 'industryExperience', label: 'Industry experience', group: 'Skills' },
    { key: 'projectExperience', label: 'Project experience', group: 'Skills' },
    { key: 'certifications', label: 'Technical certifications', group: 'Skills' },
    { key: 'softwareKnowledge', label: 'Software knowledge', group: 'Skills' },
    { key: 'equipmentExperience', label: 'Equipment experience', group: 'Skills' },

    // Step 4 — budget
    { key: 'expectedCtc', label: 'Expected CTC (annual)', group: 'Budget', note: 'Checked against the grade’s CTC band.' },
    { key: 'bandMin', label: 'Approved band — minimum', group: 'Budget', note: 'Shown only to people with salary visibility, and never required of anyone else.' },
    { key: 'bandMax', label: 'Approved band — maximum', group: 'Budget', note: 'Shown only to people with salary visibility, and never required of anyone else.' },
    { key: 'maximumApprovedCtc', label: 'Maximum approved CTC', group: 'Budget', note: 'Shown only to people with salary visibility, and never required of anyone else.' },
    { key: 'costCentre', label: 'Cost centre', group: 'Budget' },
    { key: 'budgetAvailable', label: 'Budget available', group: 'Budget', noRequired: true },

    // Step 5 — justification
    {
      key: 'businessJustification',
      label: 'Business justification',
      group: 'Justification',
      note: 'Required here makes it required on every requirement. New positions also need it while General › “Require a business justification for new positions” is on.',
    },
    { key: 'currentWorkload', label: 'Current workload', group: 'Justification' },
    { key: 'projectRequirement', label: 'Project requirement', group: 'Justification' },
    { key: 'clientRequirement', label: 'Client / contractual requirement', group: 'Justification' },
    { key: 'whyExistingManpowerInsufficient', label: 'Why existing manpower cannot absorb this', group: 'Justification' },
    { key: 'impactIfVacant', label: 'Impact if the position stays vacant', group: 'Justification' },
    { key: 'notes', label: 'Notes', group: 'Justification' },
  ],
});

export type RequirementFieldKey = (typeof REQUIREMENT_FORM.fields)[number]['key'];

export const REQUIREMENT_FORMS: HrFormDef[] = [REQUIREMENT_FORM];
