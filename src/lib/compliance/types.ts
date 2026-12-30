/**
 * Labour Compliance (BAMS): the monthly pack of statutory registers and proofs a principal employer
 * asks for, kept separately for every purchase order (PO) SEL holds.
 *
 * Everything is stored in the collections below, which only the server reads and writes
 * (`/api/compliance`, `src/lib/compliance/server`): they hold wages and identity numbers.
 *
 * Pure types and constants — safe to import anywhere.
 */

export const COMPLIANCE_COLLECTIONS = {
  principals: 'compliancePrincipals',
  /** POs SEL holds from a principal employer. Not `purchaseOrders`, which are SEL's orders to vendors. */
  orders: 'compliancePurchaseOrders',
  deployments: 'complianceDeployments',
  /** What the registers print about a person that greytHR does not hold, or holds wrongly; and the labourers added here. */
  people: 'compliancePeople',
  packs: 'compliancePacks',
  files: 'complianceFiles',
  history: 'complianceHistory',
  settings: 'complianceSettings',
} as const;

/** Storage prefix, closed to browsers in storage.rules. */
export const COMPLIANCE_STORAGE_PREFIX = 'compliance';

export const COMPLIANCE_RESOURCE = 'HR & Recruitment.Labour Compliance';

/** What a person may do here, as the actions of one permission. A test compares this with permissions.ts. */
export const COMPLIANCE_ACTIONS = {
  view: 'View',
  edit: 'Edit',
  generate: 'Generate',
  download: 'Download Registers',
  submit: 'Submit',
  reopen: 'Reopen',
  setup: 'Manage Setup',
  aadhaar: 'View Aadhaar',
} as const;
export type ComplianceAction = keyof typeof COMPLIANCE_ACTIONS;
export type ComplianceRights = Record<ComplianceAction, boolean>;

/** As Form A prints them. */
export const SKILLS = ['Un Skilled', 'Semi Skilled', 'Skilled', 'High Skilled'] as const;
export type Skill = (typeof SKILLS)[number];
export const SKILL_LABEL: Record<Skill, string> = {
  'Un Skilled': 'Unskilled',
  'Semi Skilled': 'Semi-skilled',
  Skilled: 'Skilled',
  'High Skilled': 'Highly skilled',
};

/** The deductions of the "Summary of Deduction with Remittance Details" block, in its order. */
export const HEADS = ['esi', 'pf', 'pt', 'tds', 'socy', 'ins', 'welfare', 'others'] as const;
export type Head = (typeof HEADS)[number];
export const HEAD_LABEL: Record<Head, string> = {
  esi: 'ESI', pf: 'PF', pt: 'PT', tds: 'TDS', socy: 'Society', ins: 'Insurance', welfare: 'Welfare', others: 'Others',
};

export const REGISTER_KEYS = ['muster', 'formd', 'labour', 'bank', 'equal', 'adult', 'ot', 'fines', 'compoff', 'accidents'] as const;
export type RegisterKey = (typeof REGISTER_KEYS)[number];

export interface Stamped {
  id: string;
  organizationId: string;
  createdAt: string;
  createdById: string;
  createdByName: string;
  updatedAt: string;
  updatedById: string;
  updatedByName: string;
}

export interface Principal extends Stamped {
  shortName: string;
  /** Printed on Form D as the owner. */
  legalName: string;
  /** Printed on the other registers; the short name when empty. */
  printedName: string;
  portalName: string;
  active: boolean;
}

export interface WageRate {
  effectiveFrom: string;
  rates: Record<Skill, number>;
}

export type EsiRounding = 'up' | 'nearest' | 'exact';
export interface PayRules {
  pfRate: number;
  pfCeiling: number;
  esiEmployeeRate: number;
  esiEmployerRate: number;
  esiCeiling: number;
  esiRounding: EsiRounding;
}

/** One line of a PO's checklist. */
export interface ProfileItem {
  key: string;
  title: string;
  type: 'generated' | 'upload';
  required: boolean;
  /** Switched off: not generated, not listed, not asked for. */
  enabled: boolean;
  /** Generated items: which register layout and writer draws it. */
  layoutKey: RegisterKey | null;
  /** Upload items that are a challan: which head's number, amount and date it fills in. */
  challan: 'pf' | 'esi' | null;
}

export interface ComplianceOrder extends Stamped {
  poNumber: string;
  title: string;
  /** Starts every generated file's name. */
  shortName: string;
  principalId: string;
  placeOfWork: string;
  /** Contractor name and address as printed. */
  contractor: string;
  /** The establishment as printed on the wage registers, and in full on Forms D, 9 and 26. */
  establishment: string;
  establishmentFormal: string;
  startDate: string;
  endDate: string | null;
  vendorCode: string;
  status: 'active' | 'closed';
  submissionDueDay: number;
  wageRates: WageRate[];
  rules: PayRules;
  profile: ProfileItem[];
}

export const SALARY_PARTS = ['basic', 'da', 'hra', 'conv', 'spl'] as const;
export type SalaryPart = (typeof SALARY_PARTS)[number];

export interface Deployment extends Stamped {
  orderId: string;
  /** The `employees` document id, which is greytHR's employee id; or a labourer's own id (`isLabourId`). */
  employeeId: string;
  employeeNo: string;
  employeeName: string;
  from: string;
  to: string | null;
  /** Order in the registers. */
  serial: number;
  /** Which Form D sheet: employees or labour. */
  group: 'employee' | 'labour';
  wageType: 'monthly' | 'daily';
  skill: Skill | '';
  pf: boolean;
  esi: 'auto' | 'always' | 'never';
  /** `greythr`: the month's payslip when greytHR has one. `rules`: always worked out here. */
  paySource: 'greythr' | 'rules';
  /** `manual`: marked day by day in the month's pack. Always so for a labourer. Absent on older records: greytHR. */
  attendance?: 'greythr' | 'manual';
  /** Full-month salary, for a month greytHR has no payslip for. */
  salary: Record<SalaryPart, number>;
  /** Daily-wage: the usual monthly other allowance; a month can type over it. */
  otherAllowance: number;
  /** Daily-wage: this person's own wage per day; 0 or absent uses the PO's minimum wage for the skill. */
  dayRate?: number;
}

/** A person who works on a PO and is not in greytHR: added here, with attendance and pay kept here too. */
export interface LabourProfile { name: string; labourNo: string; designation: string }
/** Labourers' ids carry a prefix, so one can never be taken for a greytHR employee id. */
export const LABOUR_ID_PREFIX = 'lab-';
export const isLabourId = (id: string) => id.startsWith(LABOUR_ID_PREFIX);
export const markedByHand = (entry: Pick<Deployment, 'employeeId' | 'attendance'>) => isLabourId(entry.employeeId) || entry.attendance === 'manual';

/** What the registers print about a person. Every one of these can be typed here over greytHR's value. */
export const PERSON_FIELDS = [
  'father', 'sex', 'dob', 'doj', 'esiNo', 'uan', 'bamsId', 'aadhaar', 'caste', 'location', 'workType',
  'village', 'policeStation', 'district', 'address',
] as const;
export type PersonField = (typeof PERSON_FIELDS)[number];
export const PERSON_LABEL: Record<PersonField, string> = {
  father: "Father's / husband's name", sex: 'Sex', dob: 'Date of birth', doj: 'Date of joining', esiNo: 'ESI number',
  uan: 'UAN', bamsId: 'BAMS ID card number', aadhaar: 'Aadhaar number', caste: 'Caste category', location: 'Working location (division)',
  workType: 'Type of work', village: 'Village', policeStation: 'Police station', district: 'District', address: 'Residential address',
};
/** Checked for everyone who worked in the month. */
export const NEEDED_PERSON_FIELDS: readonly PersonField[] = ['father', 'dob', 'doj', 'uan', 'bamsId', 'aadhaar', 'location'];

export interface CompliancePerson extends Stamped {
  fields: Partial<Record<PersonField, string>>;
  /** Only for a labourer: there is no employee record to take these from. */
  labour?: LabourProfile;
}

/* ── the month ── */

export type PackStatus = 'draft' | 'generated' | 'submitted' | 'verified';
export const PACK_STATUS_LABEL: Record<PackStatus, string> = {
  draft: 'Draft', generated: 'Generated', submitted: 'Submitted', verified: 'Verified',
};

export interface OvertimeEntry { id: string; employeeId: string; date: string; hours: number; rate: number; otRate: number }
export interface FineEntry {
  id: string;
  employeeId: string;
  kind: 'fine' | 'damage' | 'advance';
  date: string;
  particulars: string;
  showedCause: string;
  amount: number;
  recFirst: string;
  recLast: string;
  remarks: string;
}
export interface AccidentEntry { id: string; name: string; date: string; reportDate: string; nature: string; returnDate: string; daysAbsent: string }
export interface CompOffEntry {
  id: string;
  employeeId: string;
  relay: string;
  order: string;
  quarter: 1 | 2 | 3 | 4;
  lost: string;
  given: string;
  carried: string;
  remarks: string;
}
export interface Incidents { ot: OvertimeEntry[]; fines: FineEntry[]; accidents: AccidentEntry[]; compoff: CompOffEntry[] }
export type IncidentKind = keyof Incidents;

/** Amounts are null until typed over; then the register prints what was typed. */
export interface RemitEntry { employer: number | null; employee: number | null; challan: string; date: string }
export interface BankEntry { payDate: string; utr: string }
export interface PersonMonth { paidDays: number | null; otherAllow: number | null }

export interface FileRef { id: string; name: string; contentType: string; size: number; at: string; byName: string }
export interface PackItem {
  files: FileRef[];
  /** Generated items: a fingerprint of the figures the file was made from. */
  fingerprint: string | null;
}

export interface PackTotals {
  head: number; worked: number; men: number; women: number;
  gross: number; pf: number; esi: number; esiWages: number; net: number; ded: number;
}

export interface CompliancePack extends Stamped {
  orderId: string;
  /** `YYYY-MM`, the wage month. */
  month: string;
  status: PackStatus;
  items: Record<string, PackItem>;
  incidents: Incidents;
  remit: Partial<Record<Head, RemitEntry>>;
  bank: Record<string, BankEntry>;
  people: Record<string, PersonMonth>;
  /** Attendance marked by hand: employee id → one register code per day, '' where nothing is marked. */
  marks?: Record<string, string[]>;
  totals: PackTotals | null;
  generatedAt: string | null;
  submission: { date: string; reference: string; remarks: string; at: string; byName: string } | null;
  verification: { date: string; remarks: string; at: string; byName: string } | null;
}

export interface HistoryEntry {
  id: string;
  organizationId: string;
  orderId: string;
  packId: string | null;
  month: string | null;
  action: string;
  detail: string;
  at: string;
  byId: string;
  byName: string;
}

export const packId = (orderId: string, month: string) => `${orderId}_${month}`;
export function parsePackId(id: string): { orderId: string; month: string } | null {
  const match = /^([A-Za-z0-9-]+)_(\d{4}-(?:0[1-9]|1[0-2]))$/.exec(id);
  return match ? { orderId: match[1], month: match[2] } : null;
}

export const isLocked = (status: PackStatus) => status === 'submitted' || status === 'verified';
