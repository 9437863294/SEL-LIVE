'use client';

import { serverTimestamp } from 'firebase/firestore';
import {
  BILL_DATE_RULES,
  DUE_DATE_RULES,
  maskAccount,
  normalizeDueDateRule,
  recurrenceLeadDays,
  type RecurrenceFrequency,
  type RecurringPaymentMaster,
} from '@/lib/recurring-payments';
import type { Department, Project, User } from '@/lib/types';
import { exportWorkbook, type ExcelSheet } from '@/lib/report-excel';
import { headNames, readHeads, subHeadNames, type HeadLists } from './expense-booking';
import { isValidIsoDate } from './master-utils';

/**
 * The masters workbook: the export, the import and its template are all built from the one column
 * list below, so a file can be exported, edited and imported again without losing a field.
 */

export const FREQUENCIES: RecurrenceFrequency[] = ['Weekly', 'Monthly', 'Bi-monthly', 'Quarterly', 'Half-yearly', 'Yearly', 'Renewable', 'Custom'];
export const AMOUNT_TYPES: RecurringPaymentMaster['amountType'][] = ['Fixed', 'Variable', 'Estimated'];
export const APPROVAL_OPTIONS: NonNullable<RecurringPaymentMaster['approvalConfiguration']>[] = ['Default rule', 'Custom rule', 'No approval', 'Bill amount based'];
export const MAX_IMPORT_ROWS = 400;

const MASKED = '•';

interface MasterSheetColumn {
  header: string;
  /** Shown in the template's guide. */
  help: string;
  required?: boolean;
  width?: number;
  example?: string | number;
  read: (master: RecurringPaymentMaster) => string | number;
}

const yesNo = (value: unknown) => (value ? 'Yes' : 'No');

export const MASTER_SHEET_COLUMNS: readonly MasterSheetColumn[] = [
  { header: 'Title', required: true, width: 32, help: 'What the payment is called.', example: 'Head Office rent', read: (m) => m.title },
  { header: 'Category', required: true, width: 22, help: 'A category from the Lists sheet.', example: 'Office / Site Rent', read: (m) => m.category },
  { header: 'Vendor', required: true, width: 26, help: 'Who is paid.', example: 'Sample Properties', read: (m) => m.vendorName },
  { header: 'Account Number', width: 20, help: 'Account or consumer number with the vendor.', read: (m) => m.accountNumber || '' },
  { header: 'Internal Reference', width: 18, help: 'Your own reference.', read: (m) => m.internalReference || '' },
  { header: 'Description', width: 30, help: 'Notes about the payment.', read: (m) => m.description || '' },
  { header: 'Branch', width: 18, help: 'Branch name.', read: (m) => m.branchName || '' },
  { header: 'Project', width: 28, help: 'Project name as in Settings › Projects.', read: (m) => m.projectName || '' },
  { header: 'Department', width: 24, help: 'Department name as in Settings › Departments.', read: (m) => m.department || '' },
  { header: 'Frequency', required: true, width: 14, help: FREQUENCIES.join(', '), example: 'Monthly', read: (m) => m.frequency },
  { header: 'Custom Interval Days', width: 14, help: 'Days between bills, for the Custom frequency only.', read: (m) => m.customIntervalDays || '' },
  { header: 'Start Date', required: true, width: 13, help: 'YYYY-MM-DD, or a date cell.', example: '2026-04-01', read: (m) => m.startDate || '' },
  { header: 'End Date', width: 13, help: 'YYYY-MM-DD, or a date cell. Blank if it has no end.', read: (m) => m.endDate || '' },
  { header: 'Period Anchor Day', width: 12, help: 'Day of the month a billing period opens on, 1 to 31.', example: 1, read: (m) => m.periodAnchorDay || 1 },
  { header: 'Bill Date Rule', width: 24, help: BILL_DATE_RULES.join(', '), example: 'End of billing period', read: (m) => m.billDateRule || 'Start of billing period' },
  { header: 'Bill Day Offset', width: 12, help: 'The day or number of days the bill date rule uses.', example: 1, read: (m) => m.billDayOffset ?? 1 },
  { header: 'Due Date Rule', width: 24, help: DUE_DATE_RULES.join(', '), example: 'Days after bill date', read: (m) => normalizeDueDateRule(m.dueDateRule) },
  { header: 'Due Day', required: true, width: 10, help: 'The day or number of days the due date rule uses.', example: 5, read: (m) => m.dueDay },
  { header: 'Grace Days', width: 10, help: 'Days after the due date before it counts as overdue.', example: 0, read: (m) => m.gracePeriodDays || 0 },
  { header: 'Lead Days', width: 10, help: 'Days before the bill date that the payment is raised.', example: 7, read: (m) => recurrenceLeadDays(m) },
  { header: 'Automatic Generation', width: 13, help: 'Yes or No.', example: 'Yes', read: (m) => yesNo(m.autoGenerationEnabled !== false) },
  { header: 'Amount Type', width: 13, help: AMOUNT_TYPES.join(', '), example: 'Fixed', read: (m) => m.amountType || 'Fixed' },
  { header: 'Amount', required: true, width: 14, help: 'Expected amount of one bill, in rupees.', example: 185000, read: (m) => Number(m.amount || 0) },
  { header: 'Maximum Amount', width: 14, help: 'Bills above this are flagged. Blank for no limit.', read: (m) => Number(m.maximumAmount || 0) || '' },
  { header: 'Tax Amount', width: 12, help: 'Tax on one bill, in rupees.', read: (m) => Number(m.taxAmount || 0) || '' },
  { header: 'Variance Tolerance %', width: 12, help: 'How far a bill may differ from the amount.', example: 20, read: (m) => m.varianceTolerancePercent ?? 20 },
  { header: 'TDS Applicable', width: 11, help: 'Yes or No.', example: 'No', read: (m) => yesNo(m.tdsApplicable) },
  { header: 'GST Applicable', width: 11, help: 'Yes or No.', example: 'No', read: (m) => yesNo(m.gstApplicable) },
  { header: 'Cost Centre', width: 16, help: 'Cost centre.', read: (m) => m.costCentre || '' },
  { header: 'Ledger', width: 18, help: 'General ledger code.', read: (m) => m.ledger || '' },
  { header: 'Budget Head', width: 18, help: 'Budget head.', read: (m) => m.budgetHead || '' },
  // Only what is set on the master itself: a default written into the file would be imported back as its own.
  { header: 'Expense Department', width: 24, help: 'The department its requests are raised under in Expenses. Blank to use Department, then the one in Settings › Payment through Expenses.', read: (m) => m.expenseDepartmentId || '' },
  { header: 'Head of Account', width: 22, help: 'A head from the Lists sheet. Blank to use its category’s, then the one in Settings.', read: (m) => m.headOfAccount || '' },
  { header: 'Sub-head of Account', width: 24, help: 'A sub-head under that head, from the Lists sheet. Needed when a head is given.', read: (m) => m.subHeadOfAccount || '' },
  { header: 'Approval Option', width: 16, help: APPROVAL_OPTIONS.join(', '), read: (m) => m.approvalConfiguration || '' },
  { header: 'Owner ID', required: true, width: 26, help: 'Who looks after it: employee code, email or full name from the Lists sheet.', example: 'E1597', read: (m) => m.assignedTo || '' },
  { header: 'Owner Name', width: 22, help: 'For reading only; used when Owner ID is blank.', read: (m) => m.assignedToName || '' },
  { header: 'Backup Owner ID', width: 26, help: 'As Owner ID.', read: (m) => m.backupAssignedTo || '' },
  { header: 'Verifier ID', width: 26, help: 'As Owner ID.', read: (m) => m.verifierId || '' },
  { header: 'Approver ID', width: 26, help: 'As Owner ID.', read: (m) => m.approverId || '' },
  { header: 'Accounts Processor ID', width: 26, help: 'As Owner ID.', read: (m) => m.accountsProcessorId || '' },
  { header: 'Escalation Authority ID', width: 26, help: 'As Owner ID.', read: (m) => m.escalationAuthorityId || '' },
  { header: 'Status', width: 10, help: 'For reading only: every imported master starts as a draft.', read: (m) => m.status },
];

const REQUIRED_HEADERS = MASTER_SHEET_COLUMNS.filter((column) => column.required).map((column) => column.header);

/* ── export and template ────────────────────────────────────────────────────────────────────── */

export interface MasterExportExtras {
  nextDue: string | null;
  monthlyCost: number;
  outstanding: number;
  /** The name of the master's own expense department; the master keeps only its id. */
  expenseDepartment: string;
}

/**
 * Every column the import reads, then three worked-out ones the import ignores. Account numbers are
 * masked for somebody who cannot open the form that shows them.
 */
export function mastersSheet(masters: RecurringPaymentMaster[], extras: (master: RecurringPaymentMaster) => MasterExportExtras, showAccounts: boolean): ExcelSheet {
  return {
    name: 'Masters',
    columns: [
      ...MASTER_SHEET_COLUMNS.map((column) => ({ header: column.header, key: column.header, width: column.width })),
      { header: 'Next Due', key: 'Next Due', width: 13 },
      { header: 'Monthly Cost', key: 'Monthly Cost', width: 14, numFmt: '#,##0' },
      { header: 'Outstanding', key: 'Outstanding', width: 14, numFmt: '#,##0' },
    ],
    rows: masters.map((master) => {
      const row: Record<string, unknown> = {};
      for (const column of MASTER_SHEET_COLUMNS) row[column.header] = column.read(master);
      if (!showAccounts) row['Account Number'] = maskAccount(master.accountNumber);
      const more = extras(master);
      row['Expense Department'] = more.expenseDepartment;
      row['Next Due'] = more.nextDue || '';
      row['Monthly Cost'] = Math.round(more.monthlyCost);
      row.Outstanding = Math.round(more.outstanding);
      return row;
    }),
  };
}

export interface ImportLists {
  users: User[];
  projects: Project[];
  departments: Department[];
  categories: string[];
  accountHeads: HeadLists;
}

export async function downloadMasterTemplate(lists: ImportLists): Promise<void> {
  const { categories } = lists;
  const projects = lists.projects.filter((item) => item.status !== 'Inactive').map((item) => item.projectName);
  const departments = lists.departments.filter((item) => item.status !== 'Inactive').map((item) => item.name);
  const people = lists.users.filter((item) => item.status === 'Active');
  const heads = headNames(lists.accountHeads).flatMap((head) => subHeadNames(lists.accountHeads, head).map((subHead) => ({ head, subHead })));
  const longest = Math.max(categories.length, projects.length, departments.length, people.length, heads.length);
  await exportWorkbook('recurring-masters-template.xlsx', [
    {
      name: 'Masters',
      columns: MASTER_SHEET_COLUMNS.map((column) => ({ header: column.header, key: column.header, width: column.width })),
      rows: [],
    },
    {
      name: 'Guide',
      columns: [
        { header: 'Column', key: 'column', width: 24 },
        { header: 'Needed', key: 'needed', width: 10 },
        { header: 'What to enter', key: 'help', width: 80 },
        { header: 'Example', key: 'example', width: 24 },
      ],
      rows: MASTER_SHEET_COLUMNS.map((column) => ({ column: column.header, needed: column.required ? 'Yes' : '', help: column.help, example: column.example ?? '' })),
    },
    {
      name: 'Lists',
      columns: [
        { header: 'Category', key: 'category', width: 26 },
        { header: 'Project', key: 'project', width: 40 },
        { header: 'Department', key: 'department', width: 30 },
        { header: 'Employee code', key: 'code', width: 16 },
        { header: 'Name', key: 'name', width: 28 },
        { header: 'Email', key: 'email', width: 32 },
        { header: 'Head of account', key: 'head', width: 26 },
        { header: 'Sub-head of account', key: 'subHead', width: 30 },
      ],
      rows: Array.from({ length: longest }, (_, index) => ({
        category: categories[index] ?? '',
        project: projects[index] ?? '',
        department: departments[index] ?? '',
        code: people[index]?.employeeNo || '',
        name: people[index]?.name || '',
        email: people[index]?.email || '',
        head: heads[index]?.head ?? '',
        subHead: heads[index]?.subHead ?? '',
      })),
    },
  ]);
}

/* ── reading a file ─────────────────────────────────────────────────────────────────────────── */

/** CSV text to cells. Reads quoted commas, quotes and line breaks. */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  const source = text.replace(/^\uFEFF/, '');
  for (let index = 0; index < source.length; index += 1) {
    const character = source[index];
    if (quoted) {
      if (character === '"' && source[index + 1] === '"') {
        cell += '"';
        index += 1;
      } else if (character === '"') quoted = false;
      else cell += character;
    } else if (character === '"') quoted = true;
    else if (character === ',') {
      row.push(cell);
      cell = '';
    } else if (character === '\n' || character === '\r') {
      if (character === '\r' && source[index + 1] === '\n') index += 1;
      rows.push([...row, cell]);
      row = [];
      cell = '';
    } else cell += character;
  }
  if (cell || row.length) rows.push([...row, cell]);
  return rows;
}

/** A workbook cell as text: a date as YYYY-MM-DD, a formula as its result, rich text and links as words. */
function cellText(value: unknown): string {
  if (value === null || value === undefined) return '';
  // Excel dates carry no zone; exceljs reads them at midnight UTC.
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? '' : value.toISOString().slice(0, 10);
  if (typeof value === 'object') {
    const cell = value as { result?: unknown; text?: unknown; richText?: Array<{ text: string }> };
    if (cell.richText) return cell.richText.map((part) => part.text).join('');
    if ('result' in cell) return cellText(cell.result);
    if ('text' in cell) return cellText(cell.text);
    return '';
  }
  return String(value);
}

export interface SheetRow {
  /** The row's number in the file. */
  number: number;
  cells: string[];
}

export async function readMasterFile(file: File): Promise<SheetRow[]> {
  let rows: SheetRow[];
  if (/\.csv$/i.test(file.name) || file.type === 'text/csv') {
    rows = parseCsv(await file.text()).map((cells, index) => ({ number: index + 1, cells }));
  } else if (/\.xlsx$/i.test(file.name)) {
    const ExcelJS = (await import('exceljs')).default;
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load(await file.arrayBuffer());
    const sheet = workbook.getWorksheet('Masters') ?? workbook.worksheets[0];
    if (!sheet) throw new Error('The workbook has no sheets.');
    rows = [];
    for (let number = 1; number <= sheet.rowCount; number += 1) {
      const row = sheet.getRow(number);
      rows.push({ number, cells: Array.from({ length: sheet.columnCount }, (_, index) => cellText(row.getCell(index + 1).value)) });
    }
  } else {
    throw new Error('Choose an Excel (.xlsx) or CSV file.');
  }
  return rows.map((row) => ({ ...row, cells: row.cells.map((cell) => cell.trim()) })).filter((row) => row.cells.some(Boolean));
}

/* ── checking it ────────────────────────────────────────────────────────────────────────────── */

export interface ImportProblem {
  row: number;
  title: string;
  column: string;
  message: string;
}

export interface ImportCandidate {
  row: number;
  title: string;
  vendor: string;
  /** A master with this title and vendor is already in the register. */
  exists: boolean;
  record: Record<string, unknown> & { title: string; amount: number; frequency: string };
}

export interface ImportCheck {
  candidates: ImportCandidate[];
  problems: ImportProblem[];
}

const MONTH_NAMES = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];

/**
 * A typed date as YYYY-MM-DD. "25-Dec-2026" can only mean one day; 04/05/2026 can mean two, so it is
 * left as it is for the check to refuse.
 */
function readDate(value: string): string {
  const named = /^(\d{1,2})[ -]([A-Za-z]{3,9})[ -](\d{4})$/.exec(value);
  if (!named) return value;
  const month = MONTH_NAMES.indexOf(named[2].slice(0, 3).toLowerCase());
  return month < 0 ? value : `${named[3]}-${String(month + 1).padStart(2, '0')}-${named[1].padStart(2, '0')}`;
}

const same = (a: string | undefined | null, b: string) => (a || '').trim().toLowerCase() === b.trim().toLowerCase();

export const masterKey = (title: string, vendor: string) => `${title.trim().toLowerCase()}|${vendor.trim().toLowerCase()}`;

/**
 * Reads every row into the draft master it would become, with every problem in it. Nothing is
 * written here, and the dialog writes nothing while a problem is left: rows used to be saved one by
 * one, so a bad project on row 50 left rows 1–49 imported, and importing the corrected file made
 * them twice.
 */
export function checkMasterRows(
  rows: SheetRow[],
  lists: ImportLists,
  context: { organizationId: string; organizationName: string; userId: string; existing: ReadonlySet<string> },
): ImportCheck {
  if (rows.length < 2) throw new Error('The file has no data rows.');
  const headers = rows[0].cells.map((header) => header.toLowerCase());
  const absent = REQUIRED_HEADERS.filter((header) => !headers.includes(header.toLowerCase()));
  if (absent.length) throw new Error(`These columns are missing: ${absent.join(', ')}. Start from the template.`);
  const data = rows.slice(1);
  if (data.length > MAX_IMPORT_ROWS) throw new Error(`The file has ${data.length} rows. Import at most ${MAX_IMPORT_ROWS} at a time.`);

  const problems: ImportProblem[] = [];
  const candidates = data.map(({ number: rowNumber, cells }): ImportCandidate => {
    const get = (header: string) => {
      const at = headers.indexOf(header.toLowerCase());
      return at < 0 ? '' : (cells[at] ?? '');
    };
    const title = get('Title');
    const issue = (column: string, message: string) => problems.push({ row: rowNumber, title: title || 'No title', column, message });

    /** One of a fixed list, whatever its capitals. */
    const oneOf = <T extends string>(column: string, options: readonly T[], fallback: T): T => {
      const raw = get(column);
      if (!raw) return fallback;
      const match = options.find((option) => same(option, raw));
      if (!match) issue(column, `“${raw}” is not one of ${options.join(', ')}.`);
      return match ?? fallback;
    };
    const whole = (column: string, fallback: number, min: number, max: number) => {
      const raw = get(column);
      if (!raw) return fallback;
      const value = Number(raw);
      if (Number.isInteger(value) && value >= min && value <= max) return value;
      issue(column, `“${raw}” must be a whole number from ${min} to ${max}.`);
      return fallback;
    };
    const positive = (column: string) => {
      const raw = get(column).replace(/[₹,\s]/g, '');
      if (!raw) return 0;
      const value = Number(raw);
      if (Number.isFinite(value) && value >= 0) return value;
      issue(column, `“${get(column)}” is not a number of zero or more.`);
      return 0;
    };
    const flag = (column: string, fallback: boolean) => {
      const raw = get(column).toLowerCase();
      if (!raw) return fallback;
      if (['yes', 'y', 'true', '1'].includes(raw)) return true;
      if (['no', 'n', 'false', '0'].includes(raw)) return false;
      issue(column, `“${get(column)}” must be Yes or No.`);
      return fallback;
    };
    /** By user id, employee code, email or full name. */
    const person = (column: string, value = get(column)): User | undefined => {
      if (!value) return undefined;
      const exact = lists.users.find((user) => user.id === value || same(user.email, value) || same(user.employeeNo, value));
      if (exact) return exact;
      const named = lists.users.filter((user) => same(user.name, value));
      const active = named.filter((user) => user.status === 'Active');
      const pick = active.length === 1 ? active[0] : named.length === 1 ? named[0] : undefined;
      if (!pick) issue(column, named.length > 1 ? `More than one person is called “${value}”. Use the employee code or email.` : `Nobody has the code, email or name “${value}”.`);
      return pick;
    };

    for (const column of ['Title', 'Category', 'Vendor']) if (!get(column)) issue(column, 'Is blank.');
    const category = lists.categories.find((name) => same(name, get('Category'))) ?? get('Category');
    const departmentIn = (column: string) => {
      const value = get(column);
      const found = value ? lists.departments.find((item) => item.id === value || same(item.name, value)) : undefined;
      if (value && !found) issue(column, `“${value}” is not a department in Settings › Departments.`);
      return found;
    };
    const projectValue = get('Project');
    const project = projectValue ? lists.projects.find((item) => item.id === projectValue || same(item.projectName, projectValue)) : undefined;
    if (projectValue && !project) issue('Project', `“${projectValue}” is not a project in Settings › Projects.`);
    const department = departmentIn('Department');
    const expenseDepartment = departmentIn('Expense Department');
    const heads = readHeads(lists.accountHeads, get('Head of Account'), get('Sub-head of Account'));
    if ('problem' in heads) issue(heads.column === 'head' ? 'Head of Account' : 'Sub-head of Account', heads.problem);

    const accountNumber = get('Account Number');
    if (accountNumber.includes(MASKED)) issue('Account Number', 'Is masked. Enter the full number, or leave it blank.');

    const frequency = oneOf('Frequency', FREQUENCIES, 'Monthly');
    const startDate = readDate(get('Start Date'));
    if (!isValidIsoDate(startDate)) issue('Start Date', startDate ? `“${startDate}” must be a real date written YYYY-MM-DD.` : 'Is blank.');
    const endDate = readDate(get('End Date'));
    if (endDate && !isValidIsoDate(endDate)) issue('End Date', `“${endDate}” must be a real date written YYYY-MM-DD.`);
    else if (endDate && isValidIsoDate(startDate) && endDate < startDate) issue('End Date', 'Is before the start date.');

    const billDateRule = get('Bill Date Rule') ? oneOf('Bill Date Rule', BILL_DATE_RULES, 'Start of billing period') : undefined;
    // A bare "due day" column means a day of the month; with a rule, it is that rule's number.
    // Left unset, the schedule would read a bare due day as "N days after the bill date", which is
    // not what anyone filling in that column meant.
    const dueDateRule = oneOf('Due Date Rule', DUE_DATE_RULES, 'Fixed day of month');

    const amount = positive('Amount');
    const maximumAmount = positive('Maximum Amount');
    if (maximumAmount > 0 && maximumAmount < amount) issue('Maximum Amount', 'Is below the amount.');

    const ownerColumn = get('Owner ID') ? 'Owner ID' : 'Owner Name';
    const owner = person(ownerColumn);
    const backup = person('Backup Owner ID');
    const verifier = person('Verifier ID');
    const approver = person('Approver ID');
    const processor = person('Accounts Processor ID');
    const escalation = person('Escalation Authority ID');
    const approvalConfiguration = get('Approval Option') ? oneOf('Approval Option', APPROVAL_OPTIONS, 'Default rule') : 'Default rule';

    return {
      row: rowNumber,
      title,
      vendor: get('Vendor'),
      exists: context.existing.has(masterKey(title, get('Vendor'))),
      record: {
        organizationId: context.organizationId,
        organizationName: context.organizationName,
        title,
        category,
        vendorName: get('Vendor'),
        accountNumber,
        internalReference: get('Internal Reference'),
        description: get('Description'),
        branchName: get('Branch'),
        projectId: project?.id || '',
        projectName: project?.projectName || '',
        departmentId: department?.id || '',
        department: department?.name || '',
        costCentre: get('Cost Centre'),
        ledger: get('Ledger'),
        budgetHead: get('Budget Head'),
        expenseDepartmentId: expenseDepartment?.id || '',
        headOfAccount: 'problem' in heads ? '' : heads.headOfAccount,
        subHeadOfAccount: 'problem' in heads ? '' : heads.subHeadOfAccount,
        frequency,
        ...(frequency === 'Custom' ? { customIntervalDays: whole('Custom Interval Days', 30, 1, 3660) } : {}),
        startDate,
        ...(endDate ? { endDate } : {}),
        periodAnchorDay: whole('Period Anchor Day', 1, 1, 31),
        ...(billDateRule ? { billDateRule } : {}),
        // The form allows 90 days for the "days before / after" rules and a day of the month otherwise.
        billDayOffset: whole('Bill Day Offset', 1, 0, billDateRule === 'Fixed day of month' ? 31 : 90),
        dueDateRule,
        dueDay: whole('Due Day', 1, 0, dueDateRule === 'Fixed day of month' ? 31 : 180),
        gracePeriodDays: whole('Grace Days', 0, 0, 365),
        generateLeadDays: whole('Lead Days', 7, 0, 365),
        autoGenerationEnabled: flag('Automatic Generation', true),
        amountType: oneOf('Amount Type', AMOUNT_TYPES, 'Fixed'),
        amount,
        maximumAmount,
        taxAmount: positive('Tax Amount'),
        varianceTolerancePercent: get('Variance Tolerance %') ? positive('Variance Tolerance %') : 20,
        tdsApplicable: flag('TDS Applicable', false),
        gstApplicable: flag('GST Applicable', false),
        approvalConfiguration,
        assignedTo: owner?.id || '',
        assignedToName: owner?.name || '',
        backupAssignedTo: backup?.id || '',
        verifierId: verifier?.id || '',
        approverId: approver?.id || '',
        accountsProcessorId: processor?.id || '',
        escalationAuthorityId: escalation?.id || '',
        status: 'Draft',
        deleted: false,
        createdAt: serverTimestamp(),
        createdBy: context.userId,
        updatedAt: serverTimestamp(),
        updatedBy: context.userId,
      },
    };
  });
  return { candidates, problems: problems.sort((a, b) => a.row - b.row) };
}
