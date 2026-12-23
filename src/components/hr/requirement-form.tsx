'use client';

import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  Briefcase,
  CalendarClock,
  Check,
  ClipboardList,
  FileText,
  GraduationCap,
  IndianRupee,
  Loader2,
  Save,
  ScrollText,
  ShieldCheck,
  Sparkles,
  UserMinus,
  type LucideIcon,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Textarea } from '@/components/ui/textarea';
import { useToast } from '@/hooks/use-toast';
import {
  EMPLOYMENT_TYPES,
  HR_COLLECTIONS,
  HEADCOUNT_ADDING_TYPES,
  REPLACEMENT_REQUIREMENT_TYPES,
  REQUIREMENT_PRIORITIES,
  REQUIREMENT_REASONS,
  REQUIREMENT_TYPES,
  evaluateCtcAgainstBand,
  findDuplicateRequirements,
  hrCurrency,
  hrStatusLabel,
  type HrRequirement,
  type RequirementBudget,
  type RequirementPriority,
  type RequirementReason,
  type RequirementType,
} from '@/lib/hr-requirement';
import {
  HrControlError,
  createRequirement,
  ctcBandForGrade,
  evaluateAgainstManpowerPlan,
  loadRequirement,
  submitRequirement,
  updateRequirement,
  type RequirementInput,
} from '@/lib/hr-requirement-service';
import { HR_PERSON_TRIGGER, HrAlertNotice, HrLoader, HrPersonOption } from './hr-ui';
import { HrSuggestInput, HrTagInput } from './hr-multi-picker';
import { HrAdornedInput } from './hr-form-kit';
import { ctcFromInputText, ctcInputText, ctcLabelInBasis, ctcPeriodWords, ctcToAnnual } from '@/lib/hr-ctc';
import { useHrCtcBasis } from '@/lib/hr-ctc-basis-store';
import { HrControlledField, useHrFormFields } from './hr-fields';
import { REQUIREMENT_FORM, type RequirementFieldKey } from '@/lib/hr-fields/requirement';
import { onePerPerson, personJobTitle } from '@/lib/people-directory';
import { useEmployees, useHrCollection, useHrConfig, useHrPermissions } from './use-hr-config';
import { HR_PURPLE, HrHeroBanner } from './hr-hero';
import { InfoTip } from '@/components/shared/info-tip';
import { cn } from '@/lib/utils';

/**
 * The create/edit wizard of spec sections 5–11.
 *
 * A wizard rather than one long form, as the spec asks: a requisition carries forty-odd fields, and
 * a single page of them is where a requesting manager gives up and rings HR instead. The five steps
 * mirror the spec's own sections, and the step strip stays clickable so nobody has to walk forwards
 * through four screens to fix a typo on the first.
 *
 * Validation is deliberately split. Per-step checks stop someone advancing past an obviously
 * incomplete step; the full rule set lives in `hr-requirement-service.ts` and runs on save, so the
 * same rules hold whether the requisition arrives from here, from the project-template generator or
 * from a future mobile screen.
 */

const STEPS = [
  { key: 'info', label: 'Requirement', hint: 'Request details' },
  { key: 'position', label: 'Position', hint: 'Role & eligibility' },
  { key: 'skills', label: 'Skills', hint: 'Capabilities' },
  { key: 'budget', label: 'Budget', hint: 'Salary & funding' },
  { key: 'justification', label: 'Justification', hint: 'Business case' },
] as const;

type StepKey = (typeof STEPS)[number]['key'];

interface FormState {
  requirementDate: string;
  departmentId: string;
  projectId: string;
  siteName: string;
  location: string;
  requestingManagerId: string;
  requirementOwnerId: string;

  requirementType: RequirementType;
  requirementReason: RequirementReason | '';
  replacementEmployeeId: string;
  replacementLastWorkingDate: string;

  designation: string;
  jobTitle: string;
  grade: string;
  requestedQuantity: string;
  employmentType: HrRequirement['employmentType'];
  reportingToId: string;
  requiredJoiningDate: string;
  priority: RequirementPriority;
  shift: string;
  travelRequirement: string;
  genderRequirement: 'Any' | 'Male' | 'Female';
  genderRequirementJustification: string;
  minAge: string;
  maxAge: string;
  minExperienceYears: string;
  maxExperienceYears: string;
  qualification: string;
  specialization: string;

  primarySkills: string;
  secondarySkills: string;
  mandatorySkills: string;
  preferredSkills: string;
  domain: string;
  industryExperience: string;
  projectExperience: string;
  certifications: string;
  softwareKnowledge: string;
  equipmentExperience: string;

  expectedCtc: string;
  bandMin: string;
  bandMax: string;
  maximumApprovedCtc: string;
  costCentre: string;
  budgetAvailable: boolean;

  businessJustification: string;
  currentWorkload: string;
  projectRequirement: string;
  clientRequirement: string;
  whyExistingManpowerInsufficient: string;
  impactIfVacant: string;
  notes: string;
}

const EMPTY: FormState = {
  requirementDate: new Date().toISOString().slice(0, 10),
  departmentId: '',
  projectId: '',
  siteName: '',
  location: '',
  requestingManagerId: '',
  requirementOwnerId: '',
  requirementType: 'Replacement',
  requirementReason: '',
  replacementEmployeeId: '',
  replacementLastWorkingDate: '',
  designation: '',
  jobTitle: '',
  grade: '',
  requestedQuantity: '1',
  employmentType: 'Permanent',
  reportingToId: '',
  requiredJoiningDate: '',
  priority: 'Normal',
  shift: '',
  travelRequirement: '',
  genderRequirement: 'Any',
  genderRequirementJustification: '',
  minAge: '',
  maxAge: '',
  minExperienceYears: '',
  maxExperienceYears: '',
  qualification: '',
  specialization: '',
  primarySkills: '',
  secondarySkills: '',
  mandatorySkills: '',
  preferredSkills: '',
  domain: '',
  industryExperience: '',
  projectExperience: '',
  certifications: '',
  softwareKnowledge: '',
  equipmentExperience: '',
  expectedCtc: '',
  bandMin: '',
  bandMax: '',
  maximumApprovedCtc: '',
  costCentre: '',
  budgetAvailable: true,
  businessJustification: '',
  currentWorkload: '',
  projectRequirement: '',
  clientRequirement: '',
  whyExistingManpowerInsufficient: '',
  impactIfVacant: '',
  notes: '',
};

/** Comma-separated text ↔ string[], for the skill fields. */
const toList = (value: string) =>
  value
    .split(',')
    .map(entry => entry.trim())
    .filter(Boolean);
const fromList = (value: string[] | undefined) => (value || []).join(', ');

const requiredMessage = (label: string) => `${label} is required.`;

/** The (i) for every comma-separated list field. */
const LIST_TIP = 'Press Enter after each one, or paste a list.';

/** ₹ with Indian grouping (₹12,00,000), unabbreviated, for the summary panel. */
const rupees = (value: number) =>
  new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 0 }).format(value);

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** A date input's `yyyy-mm-dd` as "18 Dec 2026"; anything else as it is. */
const dayLabel = (value: string) => {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) return value;
  const month = MONTHS[Number(match[2]) - 1];
  return month ? `${Number(match[3])} ${month} ${match[1]}` : value;
};

/** The white card of the wizard's design: its sections and the side column's panels. */
const PANEL = 'overflow-hidden rounded-[17px] border border-[#e5e5ef] bg-white shadow-[0_4px_12px_#28234b05]';

/** The banner's status pill. */
const STATUS_CHIP = 'inline-flex items-center rounded-[7px] bg-[#eee7ff] px-[9px] py-[5px] text-xs font-semibold text-[#6440b4]';

/** [tint, ink] of a section's heading, by what the section holds. */
const PANEL_TONES = {
  purple: ['#eee7ff', '#6844b5'],
  blue: ['#e3f2ff', '#3469a9'],
  amber: ['#fff0dc', '#9d641e'],
  green: ['#e1f5ed', '#18795e'],
  teal: ['#e4f4f7', '#277585'],
} as const satisfies Record<string, readonly [string, string]>;

/**
 * One section of a step: a white panel under a tinted heading, its fields two to a row (one on a
 * phone). A field spanning both takes `sm:col-span-2`. The shared `HrFormSection` keeps its own look
 * for the other HR forms; this is the requirement wizard's.
 */
function WizardPanel({
  icon: Icon,
  title,
  tone,
  tip,
  hidden,
  children,
}: {
  icon: LucideIcon;
  title: string;
  tone: keyof typeof PANEL_TONES;
  tip?: ReactNode;
  /** True when every field in it is switched off (Settings › Form fields): the section goes too. */
  hidden?: boolean;
  children: ReactNode;
}) {
  if (hidden) return null;
  const [tint, ink] = PANEL_TONES[tone];
  return (
    <section className={PANEL}>
      <div className="keep-light flex items-center gap-2.5 px-4 py-3 sm:px-5 sm:py-3.5" style={{ background: tint, color: ink }}>
        <Icon className="h-[18px] w-[18px] shrink-0" aria-hidden="true" />
        <h2 className="text-[15px] font-bold leading-tight">{title}</h2>
        {tip ? <InfoTip label={`About “${title}”`}>{tip}</InfoTip> : null}
      </div>
      <div className="grid grid-cols-1 gap-4 p-3.5 sm:grid-cols-2 sm:p-[19px]">{children}</div>
    </section>
  );
}

export default function RequirementForm({ requirementId }: { requirementId?: string }) {
  const router = useRouter();
  const { toast } = useToast();
  const { settings, departments, projects, users, employeeFacts, actor, loading: configLoading } = useHrConfig();
  const permissions = useHrPermissions();
  const { employees } = useEmployees(true);
  const { rows: allRequirements } = useHrCollection<HrRequirement>(HR_COLLECTIONS.requirements);
  // HR's choices per field (Settings › Form fields): shown, required, label, help.
  const fields = useHrFormFields(settings, REQUIREMENT_FORM);
  // The CTC, the band and the ceiling are typed in the basis HR Settings › Compensation chose; saved annual.
  const ctcBasis = useHrCtcBasis();
  // Off, a submitted requirement is approved at once and goes straight to recruiter assignment.
  const approvalsOn = settings.approvals.enabled !== false;

  const editing = Boolean(requirementId);
  const [step, setStep] = useState<StepKey>('info');
  // Steps opened so far, for the strip's ✓. An edited draft has been through every step already.
  const [visited, setVisited] = useState<ReadonlySet<StepKey>>(
    () => new Set<StepKey>(editing ? STEPS.map(entry => entry.key) : ['info']),
  );
  const [form, setForm] = useState<FormState>(EMPTY);
  const [existing, setExisting] = useState<HrRequirement | null>(null);
  const [loading, setLoading] = useState(editing);
  const [saving, setSaving] = useState(false);
  /*
   * `saving` is state, so it disables the buttons only after React re-renders; this ref stops a
   * second click (or Enter) that lands before then from starting a second save.
   */
  const busyRef = useRef(false);
  /*
   * The draft this screen has already created. Without it, a submit that failed after the draft was
   * saved (a missing approver, say) left the form on "new", and every retry created another
   * requirement — the duplicate drafts this guards against.
   */
  const createdIdRef = useRef<string | null>(null);
  const [duplicateAcknowledged, setDuplicateAcknowledged] = useState(false);
  const [planFacts, setPlanFacts] = useState<{ sanctioned?: number; existing?: number; aboveSanctionedStrength?: boolean } | null>(null);

  const set = <K extends keyof FormState>(key: K, value: FormState[K]) => setForm(prev => ({ ...prev, [key]: value }));

  /**
   * Choosing a project fills the site and location from the global project record.
   *
   * Only when they are blank, so it never overwrites something the requester typed — an EPC project
   * can be recruiting for a location the project master does not name. Done here in the change
   * handler rather than in an effect: the repo's React rules forbid setting state from an effect body,
   * and this is a direct consequence of a user action anyway.
   */
  const selectProject = (projectId: string) => {
    const project = projects.find(row => row.id === projectId);
    setForm(prev => ({
      ...prev,
      projectId,
      siteName: prev.siteName || project?.projectSite || '',
      location: prev.location || project?.location || '',
    }));
  };

  /* ---------- load for edit ---------- */

  useEffect(() => {
    if (!requirementId) return;
    let cancelled = false;
    (async () => {
      const requirement = await loadRequirement(requirementId);
      if (cancelled) return;
      if (!requirement) {
        toast({ title: 'Not found', description: 'That requirement no longer exists.', variant: 'destructive' });
        router.push('/hr/requirements');
        return;
      }
      setExisting(requirement);
      setForm({
        ...EMPTY,
        requirementDate: requirement.requirementDate || EMPTY.requirementDate,
        departmentId: requirement.departmentId || '',
        projectId: requirement.projectId || '',
        siteName: requirement.siteName || '',
        location: requirement.location || '',
        requestingManagerId: requirement.requestingManagerId || '',
        requirementOwnerId: requirement.requirementOwnerId || '',
        requirementType: requirement.requirementType,
        requirementReason: requirement.requirementReason || '',
        replacementEmployeeId: requirement.replacement?.employeeId || '',
        replacementLastWorkingDate: requirement.replacement?.lastWorkingDate || '',
        designation: requirement.designation || '',
        jobTitle: requirement.jobTitle || '',
        grade: requirement.grade || '',
        requestedQuantity: String(requirement.requestedQuantity ?? 1),
        employmentType: requirement.employmentType,
        reportingToId: requirement.reportingToId || '',
        requiredJoiningDate: requirement.requiredJoiningDate || '',
        priority: requirement.priority,
        shift: requirement.shift || '',
        travelRequirement: requirement.travelRequirement || '',
        genderRequirement: requirement.genderRequirement || 'Any',
        genderRequirementJustification: requirement.genderRequirementJustification || '',
        minAge: requirement.minAge ? String(requirement.minAge) : '',
        maxAge: requirement.maxAge ? String(requirement.maxAge) : '',
        minExperienceYears: String(requirement.minExperienceYears ?? ''),
        maxExperienceYears: requirement.maxExperienceYears ? String(requirement.maxExperienceYears) : '',
        qualification: requirement.qualification || '',
        specialization: requirement.specialization || '',
        primarySkills: fromList(requirement.skills?.primarySkills),
        secondarySkills: fromList(requirement.skills?.secondarySkills),
        mandatorySkills: fromList(requirement.skills?.mandatorySkills),
        preferredSkills: fromList(requirement.skills?.preferredSkills),
        domain: requirement.skills?.domain || '',
        industryExperience: requirement.skills?.industryExperience || '',
        projectExperience: requirement.skills?.projectExperience || '',
        certifications: fromList(requirement.skills?.certifications),
        softwareKnowledge: fromList(requirement.skills?.softwareKnowledge),
        equipmentExperience: fromList(requirement.skills?.equipmentExperience),
        expectedCtc: ctcInputText(requirement.budget?.expectedCtc, ctcBasis),
        bandMin: ctcInputText(requirement.budget?.bandMin, ctcBasis),
        bandMax: ctcInputText(requirement.budget?.bandMax, ctcBasis),
        maximumApprovedCtc: ctcInputText(requirement.budget?.maximumApprovedCtc, ctcBasis),
        costCentre: requirement.budget?.costCentre || '',
        budgetAvailable: requirement.budget?.budgetAvailable !== false,
        businessJustification: requirement.justification?.businessJustification || '',
        currentWorkload: requirement.justification?.currentWorkload || '',
        projectRequirement: requirement.justification?.projectRequirement || '',
        clientRequirement: requirement.justification?.clientRequirement || '',
        whyExistingManpowerInsufficient: requirement.justification?.whyExistingManpowerInsufficient || '',
        impactIfVacant: requirement.justification?.impactIfVacant || '',
        notes: requirement.notes || '',
      });
      setLoading(false);
    })().catch(() => setLoading(false));
    return () => {
      cancelled = true;
    };
  }, [requirementId, router, toast, ctcBasis]);

  /* ---------- defaults from the signed-in user and the grade master ---------- */

  useEffect(() => {
    if (!editing && actor && !form.requestingManagerId) {
      set('requestingManagerId', actor.userId);
    }
  }, [actor, editing, form.requestingManagerId]);

  // The band follows the grade unless the requester has typed over it, so a grade change doesn't
  // leave a stale ceiling behind that the approval matrix would then route against.
  useEffect(() => {
    if (!form.grade) return;
    const band = ctcBandForGrade(settings, form.grade);
    if (band.max > 0) {
      setForm(prev => ({
        ...prev,
        bandMin: prev.bandMin && prev.grade === form.grade ? prev.bandMin : ctcInputText(band.min, ctcBasis),
        bandMax: prev.bandMax && prev.grade === form.grade ? prev.bandMax : ctcInputText(band.max, ctcBasis),
      }));
    }
  }, [form.grade, settings, ctcBasis]);

  /* ---------- derived ---------- */

  const isReplacement = REPLACEMENT_REQUIREMENT_TYPES.includes(form.requirementType);
  const needsJustification =
    settings.general.requireJustificationForNewPositions && HEADCOUNT_ADDING_TYPES.includes(form.requirementType);

  // The reason is only ever asked of a replacement, however HR has set it.
  const reasonSetting = fields.field('requirementReason');
  const reasonRequired = isReplacement && reasonSetting.required;

  // Required on every requirement when HR says so, and on a new position while General › "Require a
  // business justification for new positions" is on — but never while HR has hidden it.
  const justificationSetting = fields.field('businessJustification');
  const justificationRequired = justificationSetting.visible && (justificationSetting.required || needsJustification);

  // Whether a step has anything left to fill in once HR's hidden fields are gone.
  const showsAny = (keys: ReadonlyArray<RequirementFieldKey>) => keys.some(key => fields.shows(key));
  const skillsShown = showsAny([
    'primarySkills',
    'secondarySkills',
    'mandatorySkills',
    'preferredSkills',
    'domain',
    'industryExperience',
    'projectExperience',
    'certifications',
    'softwareKnowledge',
    'equipmentExperience',
  ]);
  const budgetShown = showsAny(
    permissions.canViewSalary
      ? ['expectedCtc', 'bandMin', 'bandMax', 'maximumApprovedCtc', 'costCentre', 'budgetAvailable']
      : ['expectedCtc', 'costCentre', 'budgetAvailable'],
  );
  const justificationShown = showsAny([
    'businessJustification',
    'currentWorkload',
    'projectRequirement',
    'clientRequirement',
    'whyExistingManpowerInsufficient',
    'impactIfVacant',
    'notes',
  ]);

  /**
   * The replacement picker's rows: one per employee, with greytHR's designation where the employee
   * master has none. The master holds several documents for some people (E1100 had four), which
   * listed the same name repeatedly; `onePerPerson` keeps the most complete, and always the one this
   * requirement already names.
   */
  const replacementOptions = useMemo(
    () =>
      onePerPerson(employees, [form.replacementEmployeeId]).map(employee => {
        const designation = personJobTitle(employee, employeeFacts);
        return designation && designation !== employee.designation ? { ...employee, designation } : employee;
      }),
    [employees, employeeFacts, form.replacementEmployeeId],
  );

  const replacementEmployee = useMemo(
    () => replacementOptions.find(employee => employee.id === form.replacementEmployeeId) || null,
    [replacementOptions, form.replacementEmployeeId],
  );

  const bandCheck = useMemo(
    () =>
      evaluateCtcAgainstBand({
        proposedCtc: ctcToAnnual(form.expectedCtc, ctcBasis),
        bandMin: ctcToAnnual(form.bandMin, ctcBasis),
        bandMax: ctcToAnnual(form.bandMax, ctcBasis),
        tolerancePercent: settings.compensation.tolerancePercent,
      }),
    [form.expectedCtc, form.bandMin, form.bandMax, settings.compensation.tolerancePercent, ctcBasis],
  );

  /** Spec section 11 — advisory, never blocking. */
  const duplicates = useMemo(() => {
    if (!settings.general.warnOnDuplicateRequirement) return [];
    if (!form.departmentId || !form.designation) return [];
    return findDuplicateRequirements(
      {
        departmentId: form.departmentId,
        designation: form.designation,
        projectId: form.projectId || undefined,
        location: form.location || undefined,
      },
      allRequirements,
      { excludeId: requirementId },
    );
  }, [settings.general.warnOnDuplicateRequirement, form.departmentId, form.designation, form.projectId, form.location, allRequirements, requirementId]);

  // Sanctioned-strength position, shown to the requester before they submit so an above-plan
  // requisition is not a surprise that arrives as an extra Director in the approval chain.
  useEffect(() => {
    if (!actor || !form.designation || (!form.departmentId && !form.projectId)) {
      setPlanFacts(null);
      return;
    }
    let cancelled = false;
    evaluateAgainstManpowerPlan({
      organizationId: actor.organizationId,
      departmentId: form.departmentId,
      projectId: form.projectId || undefined,
      designation: form.designation,
      requestedQuantity: Number(form.requestedQuantity) || 1,
    })
      .then(facts => {
        if (!cancelled) setPlanFacts(facts);
      })
      .catch(() => {
        if (!cancelled) setPlanFacts(null);
      });
    return () => {
      cancelled = true;
    };
  }, [actor, form.designation, form.departmentId, form.projectId, form.requestedQuantity]);

  const buildInput = (): RequirementInput => {
    const department = departments.find(row => row.id === form.departmentId);
    const project = projects.find(row => row.id === form.projectId);
    const manager = users.find(row => row.id === form.requestingManagerId);
    const owner = users.find(row => row.id === form.requirementOwnerId);
    const reportingTo = users.find(row => row.id === form.reportingToId);

    // Back to the annual figures. A figure still showing what it was loaded (or the grade's band)
    // as, rounded to a month, keeps that figure exactly.
    const gradeBand = ctcBandForGrade(settings, form.grade);
    const annual = (text: string, previous?: number) => ctcFromInputText(text, ctcBasis, previous) || 0;
    const budget: RequirementBudget = {
      budgetedGrade: form.grade,
      bandMin: annual(form.bandMin, existing?.budget?.bandMin || gradeBand.min),
      bandMax: annual(form.bandMax, existing?.budget?.bandMax || gradeBand.max),
      expectedCtc: annual(form.expectedCtc, existing?.budget?.expectedCtc),
      maximumApprovedCtc: annual(form.maximumApprovedCtc, existing?.budget?.maximumApprovedCtc),
      costCentre: form.costCentre,
      budgetAvailable: form.budgetAvailable,
    };

    return {
      requirementDate: form.requirementDate,
      departmentId: form.departmentId,
      departmentName: department?.name || '',
      projectId: form.projectId || undefined,
      projectName: project?.projectName || undefined,
      siteName: form.siteName || undefined,
      location: form.location || project?.location || undefined,
      requestingManagerId: form.requestingManagerId,
      requestingManagerName: manager?.name || actor?.userName || '',
      requirementOwnerId: form.requirementOwnerId || undefined,
      requirementOwnerName: owner?.name || undefined,
      departmentHodId: department?.head || undefined,
      projectHeadId: project?.siteInCharge || undefined,
      requirementType: form.requirementType,
      requirementReason: (form.requirementReason || undefined) as RequirementReason | undefined,
      replacement: isReplacement && replacementEmployee
        ? {
            employeeId: replacementEmployee.id,
            employeeCode: replacementEmployee.employeeNo || replacementEmployee.employeeId,
            employeeName: replacementEmployee.name,
            designation: replacementEmployee.designation,
            currentCtc: replacementEmployee.grossSalary,
            reason: (form.requirementReason || 'Resignation') as RequirementReason,
            lastWorkingDate: form.replacementLastWorkingDate || undefined,
          }
        : null,
      designation: form.designation,
      jobTitle: form.jobTitle || form.designation,
      grade: form.grade,
      requestedQuantity: Number(form.requestedQuantity) || 1,
      employmentType: form.employmentType,
      reportingToId: form.reportingToId || undefined,
      reportingToName: reportingTo?.name || undefined,
      requiredJoiningDate: form.requiredJoiningDate,
      priority: form.priority,
      shift: form.shift || undefined,
      travelRequirement: form.travelRequirement || undefined,
      genderRequirement: form.genderRequirement,
      genderRequirementJustification: form.genderRequirementJustification || undefined,
      minAge: Number(form.minAge) || undefined,
      maxAge: Number(form.maxAge) || undefined,
      minExperienceYears: Number(form.minExperienceYears) || 0,
      maxExperienceYears: Number(form.maxExperienceYears) || undefined,
      qualification: form.qualification,
      specialization: form.specialization || undefined,
      skills: {
        primarySkills: toList(form.primarySkills),
        secondarySkills: toList(form.secondarySkills),
        mandatorySkills: toList(form.mandatorySkills),
        preferredSkills: toList(form.preferredSkills),
        domain: form.domain || undefined,
        industryExperience: form.industryExperience || undefined,
        projectExperience: form.projectExperience || undefined,
        certifications: toList(form.certifications),
        softwareKnowledge: toList(form.softwareKnowledge),
        equipmentExperience: toList(form.equipmentExperience),
      },
      budget,
      justification: {
        businessJustification: form.businessJustification || undefined,
        currentWorkload: form.currentWorkload || undefined,
        projectRequirement: form.projectRequirement || undefined,
        clientRequirement: form.clientRequirement || undefined,
        whyExistingManpowerInsufficient: form.whyExistingManpowerInsufficient || undefined,
        impactIfVacant: form.impactIfVacant || undefined,
      },
      duplicateAcknowledged: duplicates.length > 0 ? duplicateAcknowledged : undefined,
      notes: form.notes || undefined,
    } as RequirementInput;
  };

  /* ---------- save ---------- */

  const persist = async (thenSubmit: boolean) => {
    if (!actor) {
      toast({ title: 'Not signed in', description: 'Sign in again to continue.', variant: 'destructive' });
      return;
    }
    if (busyRef.current) return;
    busyRef.current = true;
    setSaving(true);
    let createdNow = false;
    let id = requirementId || createdIdRef.current || undefined;
    try {
      if (id) {
        await updateRequirement(id, buildInput(), actor);
      } else {
        const created = await createRequirement(buildInput(), actor);
        id = created.id;
        createdIdRef.current = created.id;
        createdNow = true;
      }

      if (thenSubmit && id) {
        const result = await submitRequirement(id, actor, {
          departmentHodId: departments.find(row => row.id === form.departmentId)?.head,
          projectHeadId: projects.find(row => row.id === form.projectId)?.siteInCharge,
          requestingManagerId: form.requestingManagerId,
          roleByUserId: Object.fromEntries(users.map(row => [row.id, row.role || ''])),
        });
        toast(
          result.status === 'RECRUITER_ASSIGNMENT_PENDING'
            ? {
                title: 'Submitted and approved',
                description: 'Approvals are switched off in HR Settings, so it can go straight to a recruiter.',
              }
            : {
                title: 'Submitted for approval',
                description: result.stageLabel ? `Now with ${result.stageLabel}.` : 'Approved.',
              },
        );
      } else {
        toast({ title: editing ? 'Requirement updated' : 'Requirement saved', description: 'Saved as a draft.' });
      }

      router.push(id ? `/hr/requirements/${id}` : '/hr/requirements');
    } catch (error) {
      const reason = error instanceof HrControlError || error instanceof Error ? error.message : 'Something went wrong.';
      // Saved but not submitted: say so, so the next press is understood as a retry of the same draft.
      const savedDraft = thenSubmit && Boolean(id) && (createdNow || Boolean(createdIdRef.current) || editing);
      toast({
        title: savedDraft ? 'Saved as a draft, not submitted' : 'Could not save',
        description: savedDraft ? `${reason} Fix it and submit again — the same draft is used.` : reason,
        variant: 'destructive',
      });
    } finally {
      busyRef.current = false;
      setSaving(false);
    }
  };

  /* ---------- per-step gating ---------- */

  /**
   * Locked fields (department, type, replacement employee, designation, quantity, gender
   * justification) keep their own checks; every other field is required only when HR's field
   * settings say so (`fields.missing` skips hidden and optional fields).
   */
  const stepProblem = (key: StepKey): string | null => {
    switch (key) {
      case 'info': {
        if (!form.departmentId) return 'Select the department.';
        const gap = fields.missing({
          projectId: form.projectId,
          siteName: form.siteName,
          location: form.location,
          requestingManagerId: form.requestingManagerId,
          requirementOwnerId: form.requirementOwnerId,
        });
        if (gap) return requiredMessage(gap);
        if (reasonRequired && !form.requirementReason) return requiredMessage(reasonSetting.label);
        if (isReplacement && !form.replacementEmployeeId) return 'Select the employee being replaced.';
        if (isReplacement) {
          const replacementGap = fields.missing({ replacementLastWorkingDate: form.replacementLastWorkingDate });
          if (replacementGap) return requiredMessage(replacementGap);
        }
        return null;
      }
      case 'position': {
        if (!form.designation.trim()) return 'Enter the designation.';
        if (!(Number(form.requestedQuantity) > 0)) return 'Enter how many positions are required.';
        const gap = fields.missing({
          jobTitle: form.jobTitle,
          grade: form.grade,
          reportingToId: form.reportingToId,
          requiredJoiningDate: form.requiredJoiningDate,
          shift: form.shift,
          travelRequirement: form.travelRequirement,
          minExperienceYears: form.minExperienceYears,
          maxExperienceYears: form.maxExperienceYears,
          qualification: form.qualification,
          specialization: form.specialization,
          // One field for both bounds: either one fills it in.
          ageRange: form.minAge.trim() || form.maxAge.trim(),
        });
        if (gap) return requiredMessage(gap);
        // The service refuses the same, so catch it here rather than on save.
        if (Number(form.maxExperienceYears) > 0 && Number(form.maxExperienceYears) < Number(form.minExperienceYears)) {
          return 'Maximum experience cannot be less than the minimum.';
        }
        if (form.genderRequirement !== 'Any' && !form.genderRequirementJustification.trim()) {
          return 'State the occupational justification for a gender-specific requirement.';
        }
        return null;
      }
      case 'skills': {
        const gap = fields.missing({
          primarySkills: toList(form.primarySkills),
          secondarySkills: toList(form.secondarySkills),
          mandatorySkills: toList(form.mandatorySkills),
          preferredSkills: toList(form.preferredSkills),
          domain: form.domain,
          industryExperience: form.industryExperience,
          projectExperience: form.projectExperience,
          certifications: toList(form.certifications),
          softwareKnowledge: toList(form.softwareKnowledge),
          equipmentExperience: toList(form.equipmentExperience),
        });
        return gap ? requiredMessage(gap) : null;
      }
      case 'budget': {
        const gap = fields.missing({
          expectedCtc: form.expectedCtc,
          // The band fields are shown only with salary visibility, so nobody else can owe them.
          ...(permissions.canViewSalary
            ? { bandMin: form.bandMin, bandMax: form.bandMax, maximumApprovedCtc: form.maximumApprovedCtc }
            : {}),
          costCentre: form.costCentre,
        });
        return gap ? requiredMessage(gap) : null;
      }
      case 'justification': {
        if (justificationRequired && !form.businessJustification.trim()) {
          return justificationSetting.required
            ? requiredMessage(justificationSetting.label)
            : `${justificationSetting.label} is required for a new position.`;
        }
        const gap = fields.missing({
          currentWorkload: form.currentWorkload,
          projectRequirement: form.projectRequirement,
          clientRequirement: form.clientRequirement,
          whyExistingManpowerInsufficient: form.whyExistingManpowerInsufficient,
          impactIfVacant: form.impactIfVacant,
          notes: form.notes,
        });
        return gap ? requiredMessage(gap) : null;
      }
    }
  };

  const stepProblems = STEPS.map(entry => ({ key: entry.key, problem: stepProblem(entry.key) }));
  const firstProblem = stepProblems.find(entry => entry.problem);
  const canSubmit = !firstProblem && (duplicates.length === 0 || duplicateAcknowledged);
  const stepIndex = STEPS.findIndex(entry => entry.key === step);
  const currentProblem = stepProblems[stepIndex]?.problem ?? null;
  const lastStep = stepIndex === STEPS.length - 1;

  const goTo = (key: StepKey) => {
    setStep(key);
    setVisited(prev => (prev.has(key) ? prev : new Set([...prev, key])));
  };

  const goNext = () => {
    const problem = stepProblem(step);
    if (problem) {
      toast({ title: 'Complete this step', description: problem, variant: 'destructive' });
      return;
    }
    const next = STEPS[Math.min(STEPS.length - 1, stepIndex + 1)];
    goTo(next.key);
  };

  /**
   * The last step's button. Every step is checked again, and the first one still short of something
   * is opened with the reason, instead of the button sitting disabled with no explanation.
   */
  const submit = () => {
    if (firstProblem) {
      goTo(firstProblem.key);
      toast({ title: 'Complete this step', description: firstProblem.problem, variant: 'destructive' });
      return;
    }
    if (!canSubmit) {
      goTo('info');
      toast({ title: 'Possible duplicate', description: 'Acknowledge the possible duplicate to continue.', variant: 'destructive' });
      return;
    }
    persist(true);
  };

  /* ---------- the side panel's summary ---------- */

  const quantity = Number(form.requestedQuantity) || 0;
  const expectedCtc = Number(form.expectedCtc) || 0;
  const glance = [
    { label: 'Department', value: departments.find(row => row.id === form.departmentId)?.name, shown: true },
    { label: 'Project', value: projects.find(row => row.id === form.projectId)?.projectName, shown: fields.shows('projectId') },
    { label: 'Type', value: form.requirementType, shown: true },
    { label: 'Designation', value: form.designation.trim(), shown: true },
    { label: 'Positions', value: quantity > 0 ? String(quantity) : '', shown: true },
    { label: 'Priority', value: form.priority, shown: fields.shows('priority') },
    { label: 'Joining date', value: dayLabel(form.requiredJoiningDate), shown: fields.shows('requiredJoiningDate') },
    { label: ctcLabelInBasis('Expected annual CTC', ctcBasis), value: expectedCtc > 0 ? rupees(expectedCtc) : '', shown: fields.shows('expectedCtc') },
    // The total is the budget step's "annual manpower cost", which only salary visibility shows.
    {
      label: ctcLabelInBasis('Total annual CTC', ctcBasis),
      value: expectedCtc > 0 && quantity > 0 ? rupees(expectedCtc * quantity) : '',
      shown: fields.shows('expectedCtc') && permissions.canViewSalary,
    },
  ].filter(row => row.shown);

  if (loading || configLoading) return <HrLoader label="Loading requirement…" />;

  if (editing && existing && !['DRAFT', 'REJECTED'].includes(existing.status)) {
    return (
      <div>
        <HrHeroBanner
          eyebrow="PEOPLE & CULTURE · MANPOWER PLANNING"
          title={`Edit ${existing.requirementNumber}`}
          back={{ href: '/hr/requirements', label: 'Back to the register' }}
        >
          <span className={STATUS_CHIP}>{hrStatusLabel(existing.status)}</span>
        </HrHeroBanner>
        <HrAlertNotice tone="amber" title="Not editable">
          {approvalsOn
            ? 'A requirement that has been submitted for approval can only be changed by sending it back to the requester.'
            : 'A requirement that has been submitted can no longer be edited here.'}{' '}
          Open the{' '}
          <Link href={`/hr/requirements/${existing.id}`} className="font-semibold underline">
            workspace
          </Link>{' '}
          to see where it is.
        </HrAlertNotice>
      </div>
    );
  }

  if (!editing && !permissions.can('Add', 'Requirements')) {
    return (
      <HrAlertNotice tone="rose" title="Access denied">
        You do not have permission to raise a manpower requirement.
      </HrAlertNotice>
    );
  }

  return (
    <div>
      <HrHeroBanner
        eyebrow="PEOPLE & CULTURE · MANPOWER PLANNING"
        title={editing ? `Edit ${existing?.requirementNumber || 'requirement'}` : 'New Manpower Requirement'}
        subtitle="The requirement ID is generated automatically when the draft is saved."
        back={{ href: '/hr/requirements', label: 'Back to the register' }}
        actions={
          <Button variant="outline" asChild className="gap-2 bg-white">
            <Link href="/hr/requirements">Cancel</Link>
          </Button>
        }
      >
        <span className={STATUS_CHIP}>{editing ? hrStatusLabel(existing?.status || 'DRAFT') : 'New request'}</span>
      </HrHeroBanner>

      {/* Step strip — clickable, so a correction on step 1 doesn't mean walking forwards again. */}
      <nav aria-label="Requirement steps" className="mb-4 grid grid-cols-5 gap-1 sm:gap-2">
        {STEPS.map((entry, index) => {
          const active = entry.key === step;
          // Done = visited and complete; a step nobody has opened yet keeps its number.
          const done = !active && visited.has(entry.key) && !stepProblems[index].problem;
          return (
            <button
              key={entry.key}
              type="button"
              onClick={() => goTo(entry.key)}
              aria-current={active ? 'step' : undefined}
              className={cn(
                'flex min-w-0 flex-col items-center gap-1 rounded-[13px] border px-0.5 py-2 text-center text-[10px] tracking-tight transition-colors',
                'sm:gap-1.5 sm:p-2.5 sm:text-xs sm:tracking-normal xl:flex-row xl:gap-2.5 xl:p-3 xl:text-left xl:text-sm',
                active
                  ? 'border-[#a68be8] bg-[#eee7ff] text-[#5937ac] shadow-[0_3px_0_#d6c8f6]'
                  : 'border-[#e4e2ee] bg-white text-[#666c82] hover:border-[#cbbdf0]',
              )}
            >
              <b
                className={cn(
                  'grid h-[30px] w-[30px] flex-none place-items-center rounded-[10px] text-xs font-bold sm:text-sm',
                  done ? 'bg-[#d9f5e8] text-[#167b5b]' : 'bg-[#f0edf8] text-[#7953c6]',
                )}
              >
                {done ? <Check className="h-4 w-4" aria-hidden="true" /> : index + 1}
              </b>
              <span className="w-full min-w-0 xl:w-auto xl:flex-1">
                <span className="block truncate font-semibold">{entry.label}</span>
                <small className="hidden truncate text-[11px] font-normal xl:block">{entry.hint}</small>
              </span>
              {done && <span className="sr-only">(complete)</span>}
            </button>
          );
        })}
      </nav>

      <div className="grid grid-cols-1 items-start gap-[18px] lg:grid-cols-[minmax(0,1fr)_260px] xl:grid-cols-[minmax(0,1fr)_300px]">
        <div className="min-w-0">
          <div className="space-y-3.5">
            {/* ── Step 1: requirement information (spec section 5, 6) ── */}
            {step === 'info' && (
              <>
                <WizardPanel icon={FileText} tone="purple" title="Requirement information" tip="Who is asking, and for which department and site.">
                  <HrControlledField setting={fields.field('requirementDate')}>
                    <Input type="date" value={form.requirementDate} onChange={event => set('requirementDate', event.target.value)} />
                  </HrControlledField>
                  <HrControlledField setting={fields.field('departmentId')}>
                    <Select value={form.departmentId} onValueChange={value => set('departmentId', value)}>
                      <SelectTrigger><SelectValue placeholder="Select department" /></SelectTrigger>
                      <SelectContent>
                        {departments.map(department => (
                          <SelectItem key={department.id} value={department.id}>{department.name}</SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </HrControlledField>
                  <HrControlledField
                    setting={fields.field('projectId')}
                    tip="From Settings → Manage Project. Site and location follow the project."
                  >
                    <Select value={form.projectId || 'none'} onValueChange={value => selectProject(value === 'none' ? '' : value)}>
                      <SelectTrigger><SelectValue placeholder="Not project-specific" /></SelectTrigger>
                      <SelectContent className="max-h-72">
                        <SelectItem value="none">Not project-specific</SelectItem>
                        {projects.map(project => (
                          <SelectItem key={project.id} value={project.id}>{project.projectName}</SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </HrControlledField>
                  <HrControlledField setting={fields.field('siteName')}>
                    <Input value={form.siteName} onChange={event => set('siteName', event.target.value)} placeholder="e.g. Rayagada" />
                  </HrControlledField>
                  <HrControlledField setting={fields.field('location')}>
                    <Input value={form.location} onChange={event => set('location', event.target.value)} placeholder="Work location" />
                  </HrControlledField>
                  <HrControlledField setting={fields.field('requestingManagerId')}>
                    <Select value={form.requestingManagerId} onValueChange={value => set('requestingManagerId', value)}>
                      <SelectTrigger className={HR_PERSON_TRIGGER}><SelectValue placeholder="Select manager" /></SelectTrigger>
                      <SelectContent className="max-h-72">
                        {users.map(row => (
                          <SelectItem key={row.id} value={row.id} textValue={row.name}>
                            <HrPersonOption person={row} />
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </HrControlledField>
                  <HrControlledField setting={fields.field('requirementOwnerId')}>
                    <Select value={form.requirementOwnerId || 'none'} onValueChange={value => set('requirementOwnerId', value === 'none' ? '' : value)}>
                      <SelectTrigger className={HR_PERSON_TRIGGER}><SelectValue placeholder="Department HOD" /></SelectTrigger>
                      <SelectContent className="max-h-72">
                        <SelectItem value="none">Not specified</SelectItem>
                        {users.map(row => (
                          <SelectItem key={row.id} value={row.id} textValue={row.name}>
                            <HrPersonOption person={row} />
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </HrControlledField>
                </WizardPanel>

                <WizardPanel icon={ClipboardList} tone="blue" title="Requirement type" tip="Why this position is needed. The type also decides which approval route it takes.">
                  <HrControlledField setting={fields.field('requirementType')}>
                    <Select value={form.requirementType} onValueChange={value => set('requirementType', value as RequirementType)}>
                      <SelectTrigger><SelectValue /></SelectTrigger>
                      <SelectContent>
                        {REQUIREMENT_TYPES.map(value => (
                          <SelectItem key={value} value={value}>{value}</SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </HrControlledField>
                  {/* Required only on a replacement, so the star follows the type as well as HR's setting. */}
                  <HrControlledField setting={{ ...reasonSetting, required: reasonRequired }}>
                    <Select value={form.requirementReason || 'none'} onValueChange={value => set('requirementReason', value === 'none' ? '' : (value as RequirementReason))}>
                      <SelectTrigger><SelectValue placeholder="Select reason" /></SelectTrigger>
                      <SelectContent>
                        <SelectItem value="none">Not specified</SelectItem>
                        {REQUIREMENT_REASONS.map(value => (
                          <SelectItem key={value} value={value}>{value}</SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </HrControlledField>

                  {/* Replacement block — appears only for a replacement type (control rule 63.11). */}
                  {isReplacement && (
                    <div className="rounded-xl border border-slate-200 bg-slate-50/60 p-3 sm:col-span-2">
                      <p className="mb-2 flex items-center gap-1.5 text-xs font-semibold text-slate-700">
                        <UserMinus className="h-3.5 w-3.5" /> Replacement of
                      </p>
                      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                        <HrControlledField setting={fields.field('replacementEmployeeId')}>
                          <Select value={form.replacementEmployeeId} onValueChange={value => set('replacementEmployeeId', value)}>
                            <SelectTrigger className={HR_PERSON_TRIGGER}><SelectValue placeholder="Search the employee master" /></SelectTrigger>
                            <SelectContent className="max-h-72">
                              {replacementOptions.map(employee => (
                                <SelectItem key={employee.id} value={employee.id} textValue={employee.name}>
                                  <HrPersonOption person={employee} />
                                </SelectItem>
                              ))}
                            </SelectContent>
                          </Select>
                        </HrControlledField>
                        <HrControlledField setting={fields.field('replacementLastWorkingDate')}>
                          <Input
                            type="date"
                            value={form.replacementLastWorkingDate}
                            onChange={event => set('replacementLastWorkingDate', event.target.value)}
                          />
                        </HrControlledField>
                      </div>
                      {replacementEmployee && (
                        <p className="mt-2 text-xs text-muted-foreground">
                          {replacementEmployee.designation || 'Designation not recorded'} · {replacementEmployee.department || 'No department'}
                          {permissions.canViewSalary && replacementEmployee.grossSalary
                            ? ` · current CTC ${hrCurrency(replacementEmployee.grossSalary)}`
                            : ''}
                        </p>
                      )}
                    </div>
                  )}
                </WizardPanel>

                {/* Spec section 11 — advisory duplicate warning with the spec's three actions. */}
                {duplicates.length > 0 && (
                  <HrAlertNotice tone="amber" title="Possible duplicate">
                    <div className="space-y-2">
                      {duplicates.slice(0, 3).map(match => {
                        const fill = { required: match.requirement.requestedQuantity, joined: match.requirement.joinedCount || 0 };
                        return (
                          <p key={match.requirement.id}>
                            Requirement{' '}
                            <Link href={`/hr/requirements/${match.requirement.id}`} className="font-semibold underline">
                              {match.requirement.requirementNumber}
                            </Link>{' '}
                            already exists for {match.requirement.designation} with{' '}
                            {Math.max(0, fill.required - fill.joined)} open{' '}
                            {Math.max(0, fill.required - fill.joined) === 1 ? 'vacancy' : 'vacancies'}.
                          </p>
                        );
                      })}
                      <label className="flex items-center gap-2 pt-1">
                        <Checkbox
                          checked={duplicateAcknowledged}
                          onCheckedChange={value => setDuplicateAcknowledged(value === true)}
                        />
                        <span className="text-xs font-medium">
                          This is a separate requirement — continue with a new one.
                        </span>
                      </label>
                    </div>
                  </HrAlertNotice>
                )}
              </>
            )}

            {/* ── Step 2: position details (spec section 7) ── */}
            {step === 'position' && (
              <>
                <WizardPanel icon={Briefcase} tone="purple" title="Role" tip="What is being hired, how many, and who they will report to.">
                  <HrControlledField setting={fields.field('designation')}>
                    <HrSuggestInput
                      value={form.designation}
                      onChange={value => set('designation', value)}
                      suggestions={settings.masters.designations}
                      placeholder="Pick or type a designation"
                    />
                  </HrControlledField>
                  <HrControlledField setting={fields.field('jobTitle')}>
                    <Input value={form.jobTitle} onChange={event => set('jobTitle', event.target.value)} placeholder="Defaults to the designation" />
                  </HrControlledField>
                  <HrControlledField setting={fields.field('grade')}>
                    {settings.masters.grades.length > 0 ? (
                      <Select value={form.grade} onValueChange={value => set('grade', value)}>
                        <SelectTrigger><SelectValue placeholder="Select grade" /></SelectTrigger>
                        <SelectContent className="max-h-72">
                          {Array.from(new Set([...settings.masters.grades, ...(form.grade ? [form.grade] : [])])).map(value => (
                            <SelectItem key={value} value={value}>{value}</SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    ) : (
                      <Input value={form.grade} onChange={event => set('grade', event.target.value)} placeholder="e.g. M3" />
                    )}
                  </HrControlledField>
                  <HrControlledField setting={fields.field('requestedQuantity')}>
                    <HrAdornedInput
                      suffix="positions"
                      type="number"
                      inputMode="decimal"
                      min={1}
                      value={form.requestedQuantity}
                      onChange={event => set('requestedQuantity', event.target.value)}
                    />
                  </HrControlledField>
                  <HrControlledField setting={fields.field('employmentType')}>
                    <Select value={form.employmentType} onValueChange={value => set('employmentType', value as HrRequirement['employmentType'])}>
                      <SelectTrigger><SelectValue /></SelectTrigger>
                      <SelectContent>
                        {EMPLOYMENT_TYPES.map(value => (
                          <SelectItem key={value} value={value}>{value}</SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </HrControlledField>
                  <HrControlledField setting={fields.field('reportingToId')}>
                    <Select value={form.reportingToId || 'none'} onValueChange={value => set('reportingToId', value === 'none' ? '' : value)}>
                      <SelectTrigger className={HR_PERSON_TRIGGER}><SelectValue placeholder="Select" /></SelectTrigger>
                      <SelectContent className="max-h-72">
                        <SelectItem value="none">Not specified</SelectItem>
                        {users.map(row => (
                          <SelectItem key={row.id} value={row.id} textValue={row.name}>
                            <HrPersonOption person={row} />
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </HrControlledField>
                </WizardPanel>

                <WizardPanel
                  icon={CalendarClock}
                  tone="amber"
                  title="Timing & priority"
                  tip="The priority sets the SLA the recruiter is held to once the requirement is approved."
                  hidden={!['requiredJoiningDate', 'priority', 'shift', 'travelRequirement'].some(key => fields.shows(key as 'shift'))}
                >
                  <HrControlledField setting={fields.field('requiredJoiningDate')}>
                    <Input type="date" value={form.requiredJoiningDate} onChange={event => set('requiredJoiningDate', event.target.value)} />
                  </HrControlledField>
                  <HrControlledField setting={fields.field('priority')}>
                    <Select value={form.priority} onValueChange={value => set('priority', value as RequirementPriority)}>
                      <SelectTrigger><SelectValue /></SelectTrigger>
                      <SelectContent>
                        {REQUIREMENT_PRIORITIES.map(value => (
                          <SelectItem key={value} value={value}>
                            {value} · {settings.sla.targets[value]} day SLA
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </HrControlledField>
                  <HrControlledField setting={fields.field('shift')}>
                    <Input value={form.shift} onChange={event => set('shift', event.target.value)} placeholder="e.g. General / Rotational" />
                  </HrControlledField>
                  <HrControlledField setting={fields.field('travelRequirement')}>
                    <Input value={form.travelRequirement} onChange={event => set('travelRequirement', event.target.value)} placeholder="e.g. 40% site travel" />
                  </HrControlledField>
                </WizardPanel>

                <WizardPanel
                  icon={GraduationCap}
                  tone="green"
                  title="Experience & qualification"
                  hidden={!['minExperienceYears', 'maxExperienceYears', 'qualification', 'specialization'].some(key => fields.shows(key as 'shift'))}
                >
                  <HrControlledField setting={fields.field('minExperienceYears')}>
                    <HrAdornedInput
                      suffix="yrs"
                      type="number"
                      inputMode="decimal"
                      min={0}
                      value={form.minExperienceYears}
                      onChange={event => set('minExperienceYears', event.target.value)}
                    />
                  </HrControlledField>
                  <HrControlledField setting={fields.field('maxExperienceYears')}>
                    <HrAdornedInput
                      suffix="yrs"
                      type="number"
                      inputMode="decimal"
                      min={0}
                      value={form.maxExperienceYears}
                      onChange={event => set('maxExperienceYears', event.target.value)}
                    />
                  </HrControlledField>
                  <HrControlledField setting={fields.field('qualification')}>
                    <HrSuggestInput
                      value={form.qualification}
                      onChange={value => set('qualification', value)}
                      suggestions={settings.masters.qualifications}
                      placeholder="Pick or type a qualification"
                    />
                  </HrControlledField>
                  <HrControlledField setting={fields.field('specialization')}>
                    <Input value={form.specialization} onChange={event => set('specialization', event.target.value)} />
                  </HrControlledField>
                </WizardPanel>

                <WizardPanel
                  icon={ShieldCheck}
                  tone="blue"
                  title="Other requirements"
                  hidden={!fields.shows('ageRange') && !fields.shows('genderRequirement') && form.genderRequirement === 'Any'}
                >
                  {/* One field for both bounds; either one fills it in when HR makes it required. */}
                  <HrControlledField setting={fields.field('ageRange')}>
                    <div className="flex gap-2">
                      <HrAdornedInput suffix="yrs" type="number" inputMode="decimal" placeholder="Min" value={form.minAge} onChange={event => set('minAge', event.target.value)} />
                      <HrAdornedInput suffix="yrs" type="number" inputMode="decimal" placeholder="Max" value={form.maxAge} onChange={event => set('maxAge', event.target.value)} />
                    </div>
                  </HrControlledField>
                  {/* Gender requirement, gated behind a stated justification (spec section 7). The
                      justification stays shown whenever a gender is stated, even with the choice hidden. */}
                  {(fields.shows('genderRequirement') || form.genderRequirement !== 'Any') && (
                    <div className="grid grid-cols-1 gap-4 sm:col-span-2 sm:grid-cols-3">
                      <HrControlledField setting={fields.field('genderRequirement')}>
                        <Select value={form.genderRequirement} onValueChange={value => set('genderRequirement', value as FormState['genderRequirement'])}>
                          <SelectTrigger><SelectValue /></SelectTrigger>
                          <SelectContent>
                            <SelectItem value="Any">Any</SelectItem>
                            <SelectItem value="Male">Male</SelectItem>
                            <SelectItem value="Female">Female</SelectItem>
                          </SelectContent>
                        </Select>
                      </HrControlledField>
                      {form.genderRequirement !== 'Any' && (
                        <HrControlledField setting={fields.field('genderRequirementJustification')} className="sm:col-span-2">
                          <Input
                            value={form.genderRequirementJustification}
                            onChange={event => set('genderRequirementJustification', event.target.value)}
                            placeholder="The legal or job-related reason this is a genuine requirement"
                          />
                        </HrControlledField>
                      )}
                    </div>
                  )}
                </WizardPanel>

                {planFacts && (
                  <div>
                    {planFacts.aboveSanctionedStrength ? (
                      <HrAlertNotice tone="amber" title="Above sanctioned strength">
                        {planFacts.sanctioned === undefined
                          ? approvalsOn
                            ? 'No manpower plan line exists for this designation, so this requirement will route as additional headcount.'
                            : 'No manpower plan line exists for this designation, so this requirement counts as additional headcount.'
                          : `The plan sanctions ${planFacts.sanctioned} with ${planFacts.existing} on roll. This request exceeds the available headroom${
                              approvalsOn ? ' and will need budget and management approval' : ''
                            }.`}
                      </HrAlertNotice>
                    ) : (
                      <HrAlertNotice tone="emerald" title="Within the manpower plan">
                        Sanctioned {planFacts.sanctioned}, on roll {planFacts.existing} — this request fits the approved plan.
                      </HrAlertNotice>
                    )}
                  </div>
                )}
              </>
            )}

            {/* ── Step 3: skills & experience (spec section 8) ── */}
            {step === 'skills' && (
              <WizardPanel icon={Sparkles} tone="green" title="Skills & experience" tip="These also seed the job description and the talent-pool matching.">
                {!skillsShown && <p className="text-xs text-muted-foreground sm:col-span-2">Nothing to fill in on this step.</p>}
                <HrControlledField setting={fields.field('primarySkills')} tip={LIST_TIP}>
                  <HrTagInput
                    value={toList(form.primarySkills)}
                    onChange={list => set('primarySkills', list.join(', '))}
                    suggestions={settings.masters.skills}
                    placeholder="Type a skill and press Enter…"
                  />
                </HrControlledField>
                <HrControlledField setting={fields.field('secondarySkills')} tip={LIST_TIP}>
                  <HrTagInput
                    value={toList(form.secondarySkills)}
                    onChange={list => set('secondarySkills', list.join(', '))}
                    suggestions={settings.masters.skills}
                  />
                </HrControlledField>
                <HrControlledField
                  setting={fields.field('mandatorySkills')}
                  tip={`Used to score talent-pool matches. ${LIST_TIP}`}
                >
                  <HrTagInput
                    value={toList(form.mandatorySkills)}
                    onChange={list => set('mandatorySkills', list.join(', '))}
                    suggestions={settings.masters.skills}
                  />
                </HrControlledField>
                <HrControlledField setting={fields.field('preferredSkills')} tip={LIST_TIP}>
                  <HrTagInput
                    value={toList(form.preferredSkills)}
                    onChange={list => set('preferredSkills', list.join(', '))}
                    suggestions={settings.masters.skills}
                  />
                </HrControlledField>
                <HrControlledField setting={fields.field('domain')}>
                  <Input value={form.domain} onChange={event => set('domain', event.target.value)} placeholder="e.g. Transmission & Substation" />
                </HrControlledField>
                <HrControlledField setting={fields.field('industryExperience')}>
                  <Input value={form.industryExperience} onChange={event => set('industryExperience', event.target.value)} placeholder="e.g. EPC / Power" />
                </HrControlledField>
                <HrControlledField setting={fields.field('projectExperience')}>
                  <Input
                    value={form.projectExperience}
                    onChange={event => set('projectExperience', event.target.value)}
                    placeholder="e.g. 132KV and above"
                  />
                </HrControlledField>
                <HrControlledField setting={fields.field('certifications')} tip={LIST_TIP}>
                  <HrTagInput
                    value={toList(form.certifications)}
                    onChange={list => set('certifications', list.join(', '))}
                    placeholder="e.g. NEBOSH, Electrical Supervisor Licence"
                  />
                </HrControlledField>
                <HrControlledField setting={fields.field('softwareKnowledge')} tip={LIST_TIP}>
                  <HrTagInput
                    value={toList(form.softwareKnowledge)}
                    onChange={list => set('softwareKnowledge', list.join(', '))}
                    suggestions={settings.masters.skills}
                    placeholder="e.g. AutoCAD"
                  />
                </HrControlledField>
                <HrControlledField setting={fields.field('equipmentExperience')} tip={LIST_TIP}>
                  <HrTagInput
                    value={toList(form.equipmentExperience)}
                    onChange={list => set('equipmentExperience', list.join(', '))}
                    placeholder="e.g. Tension stringing machine"
                  />
                </HrControlledField>
              </WizardPanel>
            )}

            {/* ── Step 4: salary & budget (spec section 9) ── */}
            {step === 'budget' && (
              <WizardPanel
                icon={IndianRupee}
                tone="amber"
                title="Salary & budget"
                tip={
                  approvalsOn
                    ? 'The band comes from the grade master; the expected CTC decides the approval route.'
                    : 'The band comes from the grade master.'
                }
              >
                {!permissions.canViewSalary && (
                  <div className="sm:col-span-2">
                    <HrAlertNotice tone="blue" title="Limited visibility">
                      You can state an expected CTC, but the approved band and the replacement employee&apos;s
                      salary are only shown to users with salary-visibility permission.
                    </HrAlertNotice>
                  </div>
                )}
                {!budgetShown && <p className="text-xs text-muted-foreground sm:col-span-2">Nothing to fill in on this step.</p>}
                <HrControlledField setting={fields.field('expectedCtc')}>
                  <HrAdornedInput prefix="₹" suffix={ctcPeriodWords(ctcBasis)} type="number" inputMode="decimal" value={form.expectedCtc} onChange={event => set('expectedCtc', event.target.value)} />
                </HrControlledField>
                {permissions.canViewSalary && (
                  <>
                    <HrControlledField setting={fields.field('bandMin')}>
                      <HrAdornedInput prefix="₹" suffix={ctcPeriodWords(ctcBasis)} type="number" inputMode="decimal" value={form.bandMin} onChange={event => set('bandMin', event.target.value)} />
                    </HrControlledField>
                    <HrControlledField setting={fields.field('bandMax')}>
                      <HrAdornedInput prefix="₹" suffix={ctcPeriodWords(ctcBasis)} type="number" inputMode="decimal" value={form.bandMax} onChange={event => set('bandMax', event.target.value)} />
                    </HrControlledField>
                    <HrControlledField setting={fields.field('maximumApprovedCtc')}>
                      <HrAdornedInput
                        prefix="₹"
                        suffix={ctcPeriodWords(ctcBasis)}
                        type="number"
                        inputMode="decimal"
                        value={form.maximumApprovedCtc}
                        onChange={event => set('maximumApprovedCtc', event.target.value)}
                      />
                    </HrControlledField>
                  </>
                )}
                <HrControlledField setting={fields.field('costCentre')}>
                  <Input value={form.costCentre} onChange={event => set('costCentre', event.target.value)} />
                </HrControlledField>
                {/* A switch: HR can hide or rename it, never make it "required". The (i) sits beside the
                    label rather than inside it, so tapping it doesn't toggle the box. */}
                {fields.shows('budgetAvailable') && (
                  <div className="flex items-end">
                    <div className="flex items-center gap-1 pb-2">
                      <label className="flex items-center gap-2">
                        <Checkbox checked={form.budgetAvailable} onCheckedChange={value => set('budgetAvailable', value === true)} />
                        <span className="text-sm">{fields.field('budgetAvailable').label}</span>
                      </label>
                      {fields.field('budgetAvailable').help ? (
                        <InfoTip label={`About “${fields.field('budgetAvailable').label}”`}>{fields.field('budgetAvailable').help}</InfoTip>
                      ) : null}
                    </div>
                  </div>
                )}

                {Number(form.expectedCtc) > 0 && Number(form.bandMax) > 0 && (
                  <div className="space-y-2 sm:col-span-2">
                    {bandCheck.requiresApproval ? (
                      <HrAlertNotice tone="rose" title="System alert">
                        {bandCheck.message}
                        {approvalsOn ? ' This requirement will route through Finance and management approval.' : ''}
                      </HrAlertNotice>
                    ) : (
                      <HrAlertNotice tone="emerald" title="Within band">
                        {bandCheck.message}
                      </HrAlertNotice>
                    )}
                    {Number(form.requestedQuantity) > 1 && permissions.canViewSalary && (
                      <p className="text-xs text-muted-foreground">
                        {ctcLabelInBasis('Annual manpower cost', ctcBasis)} at {form.requestedQuantity} positions:{' '}
                        <span className="font-semibold text-slate-700">
                          {hrCurrency(Number(form.expectedCtc) * Number(form.requestedQuantity))}
                        </span>
                      </p>
                    )}
                  </div>
                )}
              </WizardPanel>
            )}

            {/* ── Step 5: justification (spec section 10) ── */}
            {step === 'justification' && (
              <WizardPanel
                icon={ScrollText}
                tone="teal"
                title="Requirement justification"
                tip={
                  justificationRequired
                    ? justificationSetting.required
                      ? 'The business justification is mandatory.'
                      : 'Mandatory for a new position.'
                    : approvalsOn
                      ? 'Optional, but it is what an approver reads first.'
                      : 'Optional, but it is what the recruiter reads first.'
                }
              >
                {!justificationShown && <p className="text-xs text-muted-foreground sm:col-span-2">Nothing to fill in on this step.</p>}
                {/* Required by HR's setting, or for a new position under General's rule — the star follows both. */}
                <HrControlledField setting={{ ...justificationSetting, required: justificationRequired }} className="sm:col-span-2">
                  <Textarea
                    rows={3}
                    value={form.businessJustification}
                    onChange={event => set('businessJustification', event.target.value)}
                    placeholder="Why this position is needed now"
                  />
                </HrControlledField>
                <HrControlledField setting={fields.field('currentWorkload')}>
                  <Textarea rows={2} value={form.currentWorkload} onChange={event => set('currentWorkload', event.target.value)} />
                </HrControlledField>
                <HrControlledField setting={fields.field('projectRequirement')}>
                  <Textarea rows={2} value={form.projectRequirement} onChange={event => set('projectRequirement', event.target.value)} />
                </HrControlledField>
                <HrControlledField setting={fields.field('clientRequirement')}>
                  <Textarea rows={2} value={form.clientRequirement} onChange={event => set('clientRequirement', event.target.value)} />
                </HrControlledField>
                <HrControlledField setting={fields.field('whyExistingManpowerInsufficient')}>
                  <Textarea
                    rows={2}
                    value={form.whyExistingManpowerInsufficient}
                    onChange={event => set('whyExistingManpowerInsufficient', event.target.value)}
                  />
                </HrControlledField>
                <HrControlledField setting={fields.field('impactIfVacant')} className="sm:col-span-2">
                  <Textarea rows={2} value={form.impactIfVacant} onChange={event => set('impactIfVacant', event.target.value)} />
                </HrControlledField>
                <HrControlledField setting={fields.field('notes')} className="sm:col-span-2">
                  <Textarea rows={2} value={form.notes} onChange={event => set('notes', event.target.value)} />
                </HrControlledField>
              </WizardPanel>
            )}
          </div>

          {/* Sticky action bar. `hr-sticky-actions` clears the home indicator on a phone. */}
          {/* Sticks to the foot of the form column — not the window — so it lines up with the form whatever the sidebar's width. */}
          <div className="hr-sticky-actions sticky bottom-0 z-30 mt-3.5 flex flex-wrap items-center gap-2 rounded-[14px] border border-[#e5e5ef] bg-white px-2.5 py-3 shadow-[0_-5px_25px_#28234b08] sm:flex-nowrap sm:gap-2.5 sm:px-[15px]">
            <Button
              variant="outline"
              disabled={stepIndex === 0}
              onClick={() => goTo(STEPS[Math.max(0, stepIndex - 1)].key)}
              className="gap-1.5 px-3 sm:px-4"
            >
              <ArrowLeft className="h-4 w-4" aria-hidden="true" />
              <span className="sr-only sm:not-sr-only">Back</span>
            </Button>

            {/* The live check of this step; on a phone it takes its own line above the buttons. */}
            <div className="order-first min-w-0 basis-full text-xs sm:order-none sm:flex-1 sm:basis-auto">
              {currentProblem ? (
                <p className="text-[#98641e] sm:truncate" title={currentProblem}>
                  <AlertTriangle className="mr-1 inline h-3 w-3" aria-hidden="true" />
                  {currentProblem}
                </p>
              ) : firstProblem ? (
                // This step is done; another one still needs something — say which, and go there.
                <button
                  type="button"
                  onClick={() => goTo(firstProblem.key)}
                  className="max-w-full text-left text-[#98641e] underline-offset-2 hover:underline sm:truncate"
                >
                  <AlertTriangle className="mr-1 inline h-3 w-3" aria-hidden="true" />
                  {STEPS.find(entry => entry.key === firstProblem.key)?.label}: {firstProblem.problem}
                </button>
              ) : duplicates.length > 0 && !duplicateAcknowledged ? (
                <p className="text-[#98641e] sm:truncate">Acknowledge the possible duplicate to continue.</p>
              ) : (
                <p className="text-emerald-700 sm:truncate">{approvalsOn ? 'Ready to submit for approval.' : 'Ready to submit.'}</p>
              )}
            </div>

            <Button variant="outline" disabled={saving} onClick={() => persist(false)} className="ml-auto gap-1.5 sm:ml-0">
              {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}
              Save<span className="hidden sm:inline">draft</span>
            </Button>
            {lastStep ? (
              <Button disabled={saving} onClick={submit} className="gap-1.5 text-white" style={{ background: HR_PURPLE }}>
                Submit request
                {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <ArrowRight className="h-4 w-4" />}
              </Button>
            ) : (
              <Button onClick={goNext} className="gap-1.5 text-white" style={{ background: HR_PURPLE }}>
                Next <ArrowRight className="h-4 w-4" />
              </Button>
            )}
          </div>
        </div>

        {/* Side column: sticky beside the form from lg; under it on smaller screens. */}
        <aside
          aria-label="Requirement summary"
          className="grid min-w-0 grid-cols-1 gap-3 sm:grid-cols-2 lg:sticky lg:top-[calc(var(--app-header-offset,4rem)+1rem)] lg:grid-cols-1 lg:gap-3.5"
        >
          <section className={cn(PANEL, 'p-5')}>
            <h3 className="text-[15px] font-bold text-slate-800">Requirement at a glance</h3>
            <p className="mt-1 text-xs text-[#71788d]">
              Step {stepIndex + 1} of {STEPS.length} · {STEPS[stepIndex].label}
            </p>
            <div
              className="mt-3 h-[7px] overflow-hidden rounded-[9px] bg-[#eeeaf6]"
              role="progressbar"
              aria-label="Wizard progress"
              aria-valuemin={1}
              aria-valuemax={STEPS.length}
              aria-valuenow={stepIndex + 1}
            >
              <div className="h-full rounded-[9px] bg-[#7950d3] transition-all" style={{ width: `${((stepIndex + 1) / STEPS.length) * 100}%` }} />
            </div>
            <dl className="mt-2">
              {glance.map(row => (
                <div key={row.label} className="flex justify-between gap-3 border-b border-[#eef0f5] py-2.5 text-xs last:border-b-0">
                  <dt className="shrink-0 text-[#71788d]">{row.label}</dt>
                  <dd className="min-w-0 break-words text-right font-semibold text-slate-800">{row.value || '—'}</dd>
                </div>
              ))}
            </dl>
          </section>

          <section className={cn(PANEL, 'p-5')}>
            <h3 className="text-[15px] font-bold text-slate-800">Before submitting</h3>
            <p className="mt-2 text-xs leading-relaxed text-[#71788d]">
              Complete required fields, confirm the role and budget, and review the justification.
            </p>
            <p className="mt-3 rounded-[10px] bg-[#fff5e5] p-3 text-xs leading-relaxed text-[#865c21]">
              Supporting documents can be attached in the requirement workspace after saving the draft.
            </p>
          </section>
        </aside>
      </div>
    </div>
  );
}
