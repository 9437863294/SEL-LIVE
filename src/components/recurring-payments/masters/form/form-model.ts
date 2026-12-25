import { maskAccount, normalizeDueDateRule, type ApprovalRule, type RecurrenceRuleInput, type RecurringPaymentMaster } from '@/lib/recurring-payments';
import { RP_FORM_REGISTRY } from '@/lib/recurring-payments-field-registry';
import type { Department, User } from '@/lib/types';
import { validateFieldControlRequirements, type RPFieldSetting } from '../../use-field-control';
import { categoryValueText, type CategoryField } from '../category-fields';
import { isValidIsoDate } from '../master-utils';

/** What the master form holds, what it asks for, and what stops it from being saved. */

export type MasterDraft = Partial<RecurringPaymentMaster>;
export type FieldLookup = (key: string) => RPFieldSetting;

export const BLANK_MASTER: MasterDraft = {
  frequency: 'Monthly',
  amountType: 'Fixed',
  status: 'Draft',
  autoGenerationEnabled: true,
  generateLeadDays: 7,
  gracePeriodDays: 0,
  periodAnchorDay: 1,
  // New masters default to the utility/service pattern — the bill arrives after the period it
  // covers, and payment is due a number of days after that bill. Masters saved before the schedule
  // became computable have no bill rule at all and fall back to "Start of billing period", which is
  // what reproduces the due date they already resolved to (see resolveExpectedBillDate).
  billDateRule: 'End of billing period',
  billDayOffset: 1,
  dueDateRule: 'Days after bill date',
  dueDay: 15,
  approvalConfiguration: 'Default rule',
  highVarianceAdditionalApproval: true,
  notificationChannels: ['inApp', 'email'],
  tdsApplicable: false,
  gstApplicable: false,
};

/**
 * Loads a saved master into the form without letting the new-master defaults overwrite the schedule
 * it was actually saved with. A master written before the schedule became computable has no
 * `billDateRule`/`generateLeadDays`, so spreading the blank under it would silently re-anchor its
 * bill date and reset its lead time on the next edit. Instead the legacy values are carried across
 * to the fields that replaced them, and legacy due-rule wording is mapped onto a selectable option.
 */
export function hydrateMasterDraft(id: string, data: MasterDraft): MasterDraft {
  return {
    ...BLANK_MASTER,
    ...data,
    id,
    billDateRule: data.billDateRule || 'Start of billing period',
    billDayOffset: Number(data.billDayOffset ?? 1),
    dueDateRule: normalizeDueDateRule(data.dueDateRule),
    dueDay: Number(data.dueDay ?? BLANK_MASTER.dueDay ?? 1),
    generateLeadDays: Number(data.generateLeadDays ?? data.generateBeforeDueDays ?? 7),
    gracePeriodDays: Number(data.gracePeriodDays || 0),
    periodAnchorDay: Number(data.periodAnchorDay || 1),
  };
}

/**
 * The exact rule set the schedule math consumes, so the preview and what automation will generate
 * can never drift apart — both read this one object.
 */
export function recurrenceRulesOf(draft: MasterDraft): RecurrenceRuleInput | null {
  if (!draft.frequency || !isValidIsoDate(draft.startDate)) return null;
  return {
    frequency: draft.frequency,
    startDate: draft.startDate,
    endDate: draft.endDate,
    periodAnchorDay: Number(draft.periodAnchorDay || 1),
    billDateRule: draft.billDateRule,
    billDayOffset: Number(draft.billDayOffset ?? 1),
    dueDateRule: draft.dueDateRule,
    dueDay: Number(draft.dueDay ?? 1),
    gracePeriodDays: Number(draft.gracePeriodDays || 0),
    generateLeadDays: Number(draft.generateLeadDays ?? 7),
    customIntervalDays: draft.frequency === 'Custom' ? Number(draft.customIntervalDays || 30) : undefined,
  };
}

/* ── sections ───────────────────────────────────────────────────────────────────────────────── */

export type SectionId = 'basic' | 'category' | 'period' | 'dates' | 'amount' | 'people' | 'approval' | 'reminders';

export const SECTION_TITLES: Record<SectionId, string> = {
  basic: 'Basic details',
  category: 'Category details',
  period: 'Billing period',
  dates: 'Bill and due dates',
  amount: 'Amount and accounting',
  people: 'People',
  approval: 'Approval',
  reminders: 'Reminders and documents',
};

const SECTION_FIELDS: Record<Exclude<SectionId, 'category'>, string[]> = {
  basic: ['title', 'category', 'vendorName', 'accountNumber', 'internalReference', 'branchName', 'projectId', 'departmentId', 'description'],
  period: ['frequency', 'customIntervalDays', 'startDate', 'endDate', 'periodAnchorDay'],
  dates: ['billDateRule', 'billDayOffset', 'dueDateRule', 'dueDay', 'gracePeriodDays', 'generateLeadDays', 'autoGenerationEnabled'],
  amount: ['amountType', 'amount', 'maximumAmount', 'taxAmount', 'varianceTolerancePercent', 'costCentre', 'ledger', 'budgetHead', 'tdsApplicable', 'gstApplicable', 'expenseDepartmentId', 'headOfAccount', 'subHeadOfAccount'],
  people: ['assignedTo', 'backupAssignedTo', 'verifierId', 'approverId', 'accountsProcessorId', 'escalationAuthorityId'],
  approval: ['approvalConfiguration', 'customApprovalRuleId', 'highVarianceAdditionalApproval'],
  reminders: ['reminderRecipients', 'escalationRecipients', 'masterDocuments'],
};

const sectionOf = (key: string): SectionId =>
  (Object.keys(SECTION_FIELDS) as Array<keyof typeof SECTION_FIELDS>).find((section) => SECTION_FIELDS[section].includes(key)) ?? 'basic';

/** Whether a field applies to the choices made so far: an offset only to a rule that uses one. */
export function fieldApplies(key: string, draft: MasterDraft): boolean {
  switch (key) {
    case 'customIntervalDays':
      return draft.frequency === 'Custom';
    // Only the month-based frequencies have a month day to anchor to; Weekly, Custom and Renewable
    // periods already run from the master's start date.
    case 'periodAnchorDay':
      return !['Weekly', 'Custom', 'Renewable'].includes(draft.frequency || '');
    // Only the offset-driven rules have a number to configure; the others would show an input that
    // changes nothing.
    case 'billDayOffset':
      return ['Fixed day of month', 'Days after period end', 'Days before period start'].includes(draft.billDateRule || '');
    case 'dueDay':
      return ['Days after bill date', 'Fixed day of month'].includes(normalizeDueDateRule(draft.dueDateRule));
    case 'customApprovalRuleId':
      return draft.approvalConfiguration === 'Custom rule';
    // The sub-heads offered are those of the head.
    case 'subHeadOfAccount':
      return Boolean(draft.headOfAccount);
    default:
      return true;
  }
}

/** Smallest and largest number each field takes; the inputs and the check both read it. */
export function fieldLimits(key: string, draft: MasterDraft): { min: number; max?: number } | null {
  switch (key) {
    case 'customIntervalDays':
      return { min: 1, max: 3660 };
    case 'periodAnchorDay':
      return { min: 1, max: 31 };
    case 'billDayOffset':
      return { min: 0, max: draft.billDateRule === 'Fixed day of month' ? 31 : 90 };
    case 'dueDay':
      return { min: 0, max: normalizeDueDateRule(draft.dueDateRule) === 'Fixed day of month' ? 31 : 180 };
    case 'gracePeriodDays':
    case 'generateLeadDays':
      return { min: 0, max: 365 };
    case 'amount':
    case 'maximumAmount':
    case 'taxAmount':
    case 'varianceTolerancePercent':
      return { min: 0 };
    default:
      return null;
  }
}
const LIMITED_FIELDS = ['customIntervalDays', 'periodAnchorDay', 'billDayOffset', 'dueDay', 'gracePeriodDays', 'generateLeadDays', 'amount', 'maximumAmount', 'taxAmount', 'varianceTolerancePercent'];

/**
 * A field's setting as the form shows it. Three labels follow the choice they depend on, and the
 * amount is only required when it is fixed — a variable bill has none to give. A head of account and
 * its sub-head stand or fall together: Expenses takes neither alone, so hiding one hides both.
 */
export function masterField(key: string, field: FieldLookup, draft: MasterDraft): RPFieldSetting {
  const setting = field(key);
  if (key === 'amount')
    return {
      ...setting,
      required: draft.amountType === 'Fixed',
      // Only substitute the wording while the label is still the registry default — once an admin
      // customizes it, respect their wording as-is.
      label: setting.label === 'Amount' ? (draft.amountType === 'Fixed' ? 'Fixed amount' : 'Estimated amount') : setting.label,
    };
  if (key === 'headOfAccount' || key === 'subHeadOfAccount') {
    const [head, subHead] = [field('headOfAccount'), field('subHeadOfAccount')];
    return { ...setting, visible: head.visible && subHead.visible, required: key === 'subHeadOfAccount' || head.required || subHead.required };
  }
  if (key === 'billDayOffset')
    return { ...setting, label: draft.billDateRule === 'Fixed day of month' ? 'Bill day of month' : draft.billDateRule === 'Days before period start' ? 'Days before period starts' : 'Days after period end' };
  if (key === 'dueDay') return { ...setting, label: normalizeDueDateRule(draft.dueDateRule) === 'Fixed day of month' ? 'Due day of month' : 'Days after bill date' };
  return setting;
}

/* ── checking ───────────────────────────────────────────────────────────────────────────────── */

export interface FormProblem {
  key: string;
  section: SectionId;
  label: string;
  message: string;
}

export const categoryFieldKey = (field: CategoryField) => `category-${field.id}`;

const HIDDEN: RPFieldSetting = { visible: false, required: false, label: '' };

/** Everything that stops the draft from being saved, in the order the form shows it. */
export function masterProblems(
  draft: MasterDraft,
  field: FieldLookup,
  chosenFiles: number,
  categoryFields: CategoryField[],
  chosenCategoryFiles: ReadonlySet<string>,
): FormProblem[] {
  const problems = new Map<string, FormProblem>();
  const add = (key: string, message: string) => {
    if (!problems.has(key)) problems.set(key, { key, section: sectionOf(key), label: masterField(key, field, draft).label, message });
  };
  const need = (key: string) => add(key, `${masterField(key, field, draft).label} is required.`);

  // What automation cannot do without, whatever Field Control says.
  if (!draft.title?.trim()) need('title');
  if (!draft.category) need('category');
  if (!draft.vendorName?.trim()) need('vendorName');
  if (!draft.startDate) need('startDate');
  else if (!isValidIsoDate(draft.startDate)) add('startDate', 'Enter a real date.');
  if (!draft.assignedTo) need('assignedTo');
  if (draft.endDate && draft.startDate && draft.endDate < draft.startDate) add('endDate', 'The end date cannot be before the start date.');
  if (draft.amountType === 'Fixed' && !Number(draft.amount)) need('amount');
  if (draft.frequency === 'Custom' && !Number(draft.customIntervalDays)) need('customIntervalDays');
  // A ceiling below the expected amount flags every bill at the expected amount as over-limit,
  // forcing a variance comment on payments that are exactly as planned.
  if (Number(draft.maximumAmount) > 0 && Number(draft.maximumAmount) < Number(draft.amount || 0)) add('maximumAmount', 'The maximum cannot be below the expected amount.');

  for (const key of LIMITED_FIELDS) {
    const value = draft[key as keyof MasterDraft];
    const limits = fieldLimits(key, draft);
    if (value === undefined || value === null || value === '' || !limits || !fieldApplies(key, draft) || !field(key).visible) continue;
    const number = Number(value);
    if (Number.isNaN(number) || number < limits.min || (limits.max !== undefined && number > limits.max))
      add(key, limits.max === undefined ? `Enter ${limits.min} or more.` : `Enter a number from ${limits.min} to ${limits.max}.`);
  }

  // What Field Control makes required. Files chosen but not uploaded yet count, or a required
  // "Master documents" could never be satisfied on a new master; a field its own choices have hidden
  // does not, or the form would ask for something nobody can see.
  const values = { ...draft, masterDocuments: [...(draft.masterDocuments ?? []), ...Array(chosenFiles).fill(true)] };
  for (const { key } of RP_FORM_REGISTRY.master.fields) {
    if (!fieldApplies(key, draft)) continue;
    if (validateFieldControlRequirements('master', values, (asked) => (asked === key ? masterField(asked, field, draft) : HIDDEN))) need(key);
  }

  for (const item of categoryFields) {
    const value = draft.categoryDetails?.[item.id];
    if (!item.required || item.type === 'Checkbox' || chosenCategoryFiles.has(item.id)) continue;
    if (value === undefined || value === '') problems.set(categoryFieldKey(item), { key: categoryFieldKey(item), section: 'category', label: item.label, message: `${item.label} is required.` });
  }

  const order = [...SECTION_FIELDS.basic, ...categoryFields.map(categoryFieldKey), ...SECTION_FIELDS.period, ...SECTION_FIELDS.dates, ...SECTION_FIELDS.amount, ...SECTION_FIELDS.people, ...SECTION_FIELDS.approval, ...SECTION_FIELDS.reminders];
  return [...problems.values()].sort((a, b) => order.indexOf(a.key) - order.indexOf(b.key));
}

/* ── what an edit changed ───────────────────────────────────────────────────────────────────── */

/**
 * A master as its history should read it: names instead of ids, and the account number masked. The
 * keys are the fields' own, which is how the master's page finds their labels.
 */
export function auditView(master: MasterDraft, context: { users: User[]; rules: ApprovalRule[]; categoryFields: CategoryField[]; departments: Department[] }): Record<string, unknown> {
  const person = (id?: string) => (id ? context.users.find((user) => user.id === id)?.name || id : '');
  const details = Object.fromEntries(
    context.categoryFields
      .map((field) => [field.label, field.type === 'File upload' ? (master.categoryDetails?.[field.id] ? 'File attached' : '') : categoryValueText(field, master.categoryDetails?.[field.id], context.users)])
      .filter(([, text]) => text),
  );
  return {
    title: master.title,
    category: master.category,
    vendorName: master.vendorName,
    accountNumber: maskAccount(master.accountNumber),
    internalReference: master.internalReference,
    description: master.description,
    branchName: master.branchName,
    projectName: master.projectName,
    department: master.department,
    frequency: master.frequency,
    customIntervalDays: master.frequency === 'Custom' ? master.customIntervalDays : undefined,
    startDate: master.startDate,
    endDate: master.endDate,
    periodAnchorDay: Number(master.periodAnchorDay || 1),
    billDateRule: master.billDateRule,
    billDayOffset: Number(master.billDayOffset ?? 1),
    dueDateRule: normalizeDueDateRule(master.dueDateRule),
    dueDay: Number(master.dueDay ?? 1),
    gracePeriodDays: Number(master.gracePeriodDays || 0),
    generateLeadDays: Number(master.generateLeadDays ?? 7),
    autoGenerationEnabled: master.autoGenerationEnabled !== false,
    amountType: master.amountType,
    amount: Number(master.amount || 0),
    maximumAmount: Number(master.maximumAmount || 0),
    taxAmount: Number(master.taxAmount || 0),
    costCentre: master.costCentre,
    ledger: master.ledger,
    budgetHead: master.budgetHead,
    expenseDepartmentId: master.expenseDepartmentId ? context.departments.find((item) => item.id === master.expenseDepartmentId)?.name || master.expenseDepartmentId : '',
    headOfAccount: master.headOfAccount || '',
    subHeadOfAccount: master.subHeadOfAccount || '',
    varianceTolerancePercent: Number(master.varianceTolerancePercent ?? 20),
    tdsApplicable: Boolean(master.tdsApplicable),
    gstApplicable: Boolean(master.gstApplicable),
    assignedTo: person(master.assignedTo),
    backupAssignedTo: person(master.backupAssignedTo),
    verifierId: person(master.verifierId),
    approverId: person(master.approverId),
    accountsProcessorId: person(master.accountsProcessorId),
    escalationAuthorityId: person(master.escalationAuthorityId),
    approvalConfiguration: master.approvalConfiguration,
    customApprovalRuleId: context.rules.find((rule) => rule.id === master.customApprovalRuleId)?.name || master.customApprovalRuleId,
    highVarianceAdditionalApproval: Boolean(master.highVarianceAdditionalApproval),
    reminderRecipients: (master.reminderRecipients || []).join(', '),
    escalationRecipients: (master.escalationRecipients || []).join(', '),
    categoryDetails: Object.keys(details).length ? details : '',
    documents: (master.masterDocuments || []).map((document) => document.fileName).join(', '),
  };
}

/** "a, b ,c" as the list it means. */
export const splitList = (text: string) => text.split(',').map((item) => item.trim()).filter(Boolean);
