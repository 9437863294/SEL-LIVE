/**
 * What the browser may send, checked before anything is stored. The forms use the same schemas, so a
 * screen and the server cannot disagree about what is valid.
 */

import { z } from 'zod';
import { DAY_CODES, isDayMark } from './attendance.ts';
import { isIsoDate, isMonth } from './dates.ts';
import { PAY_COLUMNS, type PayColumn } from './pay.ts';
import { HEADS, PERSON_FIELDS, REGISTER_KEYS, SALARY_PARTS, SKILLS } from './types.ts';

const text = (label: string, max = 200) => z.string({ required_error: `${label} is required.`, invalid_type_error: `${label} is not valid.` }).trim().max(max, `${label} is too long.`);
const needed = (label: string, max = 200) => text(label, max).min(1, `${label} is required.`);
const date = (label: string) => z.string({ required_error: `${label} is required.` }).refine(isIsoDate, `${label} is not a valid date.`);
const optionalDate = (label: string) => z.string().refine((value) => value === '' || isIsoDate(value), `${label} is not a valid date.`);
const money = (label: string, max = 100_000_000) => z.number({ required_error: `${label} is required.`, invalid_type_error: `${label} must be a number.` }).finite(`${label} must be a number.`).min(0, `${label} cannot be negative.`).max(max, `${label} is too large.`);
const percent = (label: string) => money(label, 100);
const id = z.string().trim().min(1).max(200).regex(/^[A-Za-z0-9_-]+$/, 'That record is not valid.');
/** A record picked from a list. */
const picked = (message: string) => z.string().trim().min(1, message).max(200).regex(/^[A-Za-z0-9_-]+$/, message);
const person = picked('Choose a person.');
export const monthSchema = z.string().refine(isMonth, 'Choose a month.');

export const principalSchema = z.object({
  shortName: needed('Short name', 40),
  legalName: needed('Full legal name'),
  printedName: text('Name printed on registers').default(''),
  portalName: needed('Portal name', 60),
  active: z.boolean().default(true),
}).strict();

const ratesSchema = z.object(Object.fromEntries(SKILLS.map((skill) => [skill, money(`${skill} rate`, 100_000)])) as Record<(typeof SKILLS)[number], z.ZodNumber>).strict();
export const wageRateSchema = z.object({ effectiveFrom: date('Effective from'), rates: ratesSchema }).strict();

export const rulesSchema = z.object({
  pfRate: percent('PF rate'), pfCeiling: money('PF wage ceiling'), esiEmployeeRate: percent('ESI employee rate'), esiEmployerRate: percent('ESI employer rate'),
  esiCeiling: money('ESI gross limit'), esiRounding: z.enum(['up', 'nearest', 'exact']),
}).strict();

export const profileItemSchema = z.object({
  key: z.string().trim().min(1).max(60).regex(/^[a-z0-9-]+$/, 'That checklist item is not valid.'),
  title: needed('Item name', 120),
  type: z.enum(['generated', 'upload']),
  required: z.boolean(),
  enabled: z.boolean(),
  layoutKey: z.enum(REGISTER_KEYS).nullable(),
  challan: z.enum(['pf', 'esi']).nullable(),
}).strict().superRefine((item, context) => {
  if ((item.type === 'generated') !== (item.layoutKey !== null)) context.addIssue({ code: 'custom', path: ['layoutKey'], message: `${item.title} needs a register layout only if the system generates it.` });
  if (item.type === 'generated' && item.challan) context.addIssue({ code: 'custom', path: ['challan'], message: `${item.title} is generated, so it cannot be a challan.` });
});
export const profileSchema = z.array(profileItemSchema).max(60).superRefine((items, context) => {
  const keys = new Set<string>();
  items.forEach((item, index) => {
    if (keys.has(item.key)) context.addIssue({ code: 'custom', path: [index], message: `${item.title} is on the checklist twice.` });
    keys.add(item.key);
  });
});

const orderFields = z.object({
  poNumber: needed('PO number', 80),
  title: needed('Title'),
  shortName: needed('Short name for files', 60),
  principalId: picked('Choose the principal employer.'),
  placeOfWork: text('Place of work', 300),
  contractor: text('Contractor name and address', 500),
  establishment: needed('Establishment name'),
  establishmentFormal: needed('Establishment name in full'),
  startDate: date('Start date'),
  endDate: date('End date').nullable(),
  vendorCode: text('BAMS vendor code', 60),
  status: z.enum(['active', 'closed']),
  submissionDueDay: z.number().int('The due day must be a whole number.').min(1, 'The due day is between 1 and 31.').max(31, 'The due day is between 1 and 31.'),
  wageRates: z.array(wageRateSchema).max(60).refine((rates) => new Set(rates.map((rate) => rate.effectiveFrom)).size === rates.length, 'Two sets of wage rates start on the same date.'),
  rules: rulesSchema,
  profile: profileSchema,
}).strict();
const datesInOrder = (value: { startDate?: string; endDate?: string | null }) => !value.startDate || !value.endDate || value.endDate >= value.startDate;
const ORDER_DATES = { message: 'The end date is before the start date.', path: ['endDate'] };
export const orderSchema = orderFields.refine(datesInOrder, ORDER_DATES);
/** An edit sends only the part of the setup it changed. */
export const orderPatchSchema = orderFields.partial().refine(datesInOrder, ORDER_DATES);

const salarySchema = z.object(Object.fromEntries(SALARY_PARTS.map((part) => [part, money('Salary')])) as Record<(typeof SALARY_PARTS)[number], z.ZodNumber>).strict();
const deploymentFields = z.object({
  from: date('From'),
  to: date('To').nullable(),
  serial: z.number().int().min(1, 'The serial number starts at 1.').max(9999),
  group: z.enum(['employee', 'labour']),
  wageType: z.enum(['monthly', 'daily']),
  skill: z.enum(SKILLS).or(z.literal('')),
  pf: z.boolean(),
  esi: z.enum(['auto', 'always', 'never']),
  paySource: z.enum(['greythr', 'rules']),
  attendance: z.enum(['greythr', 'manual']),
  salary: salarySchema,
  otherAllowance: money('Other allowance'),
  dayRate: money('Daily wage', 100_000),
}).strict();
export const deploymentPatchSchema = deploymentFields.partial().refine((value) => !value.from || !value.to || value.to >= value.from, { message: 'The last day is before the first day.', path: ['to'] });
/** Several people at once, on the same terms. */
export const deploySchema = z.object({
  employeeIds: z.array(id).min(1, 'Choose at least one person.').max(300),
  from: date('From'),
  group: z.enum(['employee', 'labour']),
  wageType: z.enum(['monthly', 'daily']),
  skill: z.enum(SKILLS).or(z.literal('')),
}).strict();

const personValue: Record<string, z.ZodType<string>> = {
  dob: optionalDate('Date of birth'), doj: optionalDate('Date of joining'),
  aadhaar: z.string().transform((value) => value.replace(/\s+/g, '')).refine((value) => value === '' || /^\d{12}$/.test(value), 'An Aadhaar number has 12 digits.') as unknown as z.ZodType<string>,
  uan: z.string().trim().refine((value) => value === '' || /^\d{12}$/.test(value), 'A UAN has 12 digits.'),
  esiNo: z.string().trim().refine((value) => value === '' || /^\d{10,17}$/.test(value), 'An ESI number has 10 or 17 digits.'),
  address: text('Residential address', 400),
};
/** Only what is sent changes; '' goes back to greytHR's value. */
export const personSchema = z.object(Object.fromEntries(PERSON_FIELDS.map((field) => [field, (personValue[field] ?? text(field, 120)).optional()])) as Record<(typeof PERSON_FIELDS)[number], z.ZodOptional<z.ZodType<string>>>).strict();

/** A labourer: somebody who is not in greytHR. An empty number is given the next free one. */
export const labourProfileSchema = z.object({ name: needed('Name', 120), labourNo: text('Labour number', 40), designation: text('Designation', 120) }).strict();
export const personPatchSchema = personSchema.extend({ labour: labourProfileSchema.optional() }).strict();
export const labourSchema = z.object({
  labour: labourProfileSchema,
  details: personSchema,
  // Their pay comes from nowhere but here, so it has to be worked out from something.
  terms: deploymentFields.omit({ to: true, serial: true, paySource: true, attendance: true }).strict().superRefine((terms, context) => {
    if (terms.wageType === 'daily' && !terms.dayRate && !terms.skill) context.addIssue({ code: 'custom', path: ['skill'], message: 'Choose a skill category, or enter a daily wage.' });
    if (terms.wageType === 'monthly' && !terms.salary.basic) context.addIssue({ code: 'custom', path: ['salary', 'basic'], message: 'Enter the monthly basic salary.' });
  }),
}).strict();

/* ── the month ── */

export const incidentSchemas = {
  ot: z.object({ employeeId: person, date: date('Date'), hours: money('Hours', 24).positive('Hours must be more than zero.'), rate: money('Normal rate', 100_000), otRate: money('Overtime rate', 100_000).positive('The overtime rate must be more than zero.') }).strict(),
  fines: z.object({
    employeeId: person, kind: z.enum(['fine', 'damage', 'advance']), date: date('Date'), particulars: needed('Particulars', 300), showedCause: text('Whether the worker showed cause', 120).default(''),
    amount: money('Amount').positive('The amount must be more than zero.'), recFirst: optionalDate('First instalment').default(''), recLast: optionalDate('Last instalment').default(''), remarks: text('Remarks', 300).default(''),
  }).strict().refine((value) => !value.recFirst || !value.recLast || value.recLast >= value.recFirst, { message: 'The last instalment is before the first.', path: ['recLast'] }),
  accidents: z.object({ name: needed('Injured person'), date: date('Date of accident'), reportDate: optionalDate('Date of report').default(''), nature: needed('Nature of accident', 400), returnDate: optionalDate('Date of return').default(''), daysAbsent: text('Days absent', 20).default('') })
    .strict().refine((value) => !value.returnDate || value.returnDate >= value.date, { message: 'The person cannot return before the accident.', path: ['returnDate'] }),
  compoff: z.object({
    employeeId: person, relay: text('Group or relay', 60).default(''), order: text('Exempting order', 120).default(''), quarter: z.union([z.literal(1), z.literal(2), z.literal(3), z.literal(4)]),
    lost: text('Rest days lost', 120).default(''), given: text('Compensatory holidays given', 120).default(''), carried: text('Carried to next year', 60).default(''), remarks: text('Remarks', 300).default(''),
  }).strict(),
} as const;

const typedAmount = z.number().finite().min(0, 'An amount cannot be negative.').max(100_000_000).nullable();
export const packActionSchema = z.discriminatedUnion('action', [
  z.object({ action: z.literal('refresh') }).strict(),
  z.object({ action: z.literal('people'), people: z.array(z.object({ employeeId: id, paidDays: z.number().min(0, 'Paid days cannot be negative.').max(31, 'Paid days cannot be more than 31.').multipleOf(0.5, 'Paid days go in halves.').nullable(), otherAllow: typedAmount }).strict()).min(1).max(500) }).strict(),
  z.object({ action: z.literal('attendance'), rows: z.array(z.object({ employeeId: id, /** Day of the month → code, '' to clear: only the days that change. */ days: z.record(z.string().regex(/^([1-9]|[12]\d|3[01])$/, 'That day is not valid.'), z.string().max(8).refine(isDayMark, 'That attendance code is not valid.')) }).strict()).min(1).max(500) }).strict(),
  z.object({ action: z.literal('add-incident'), kind: z.enum(['ot', 'fines', 'accidents', 'compoff']), entry: z.record(z.unknown()) }).strict(),
  z.object({ action: z.literal('edit-incident'), kind: z.enum(['ot', 'fines', 'accidents', 'compoff']), entryId: id, entry: z.record(z.unknown()) }).strict(),
  z.object({ action: z.literal('remove-incident'), kind: z.enum(['ot', 'fines', 'accidents', 'compoff']), entryId: id }).strict(),
  z.object({ action: z.literal('remit'), heads: z.array(z.object({ head: z.enum(HEADS), employer: typedAmount, employee: typedAmount, challan: text('Challan number', 120), date: optionalDate('Remittance date') }).strict()).min(1).max(HEADS.length) }).strict(),
  z.object({ action: z.literal('bank'), rows: z.array(z.object({ employeeId: id, payDate: optionalDate('Payment date'), utr: text('Bank transaction ID', 60) }).strict()).min(1).max(500) }).strict(),
  z.object({ action: z.literal('generate'), items: z.array(z.string().max(60)).max(60).nullable() }).strict(),
  z.object({ action: z.literal('read-challan'), fileId: id, itemKey: z.string().max(60) }).strict(),
  z.object({ action: z.literal('submit'), date: date('Submission date'), reference: text('BAMS reference', 120), remarks: text('Remarks', 500), accepted: z.boolean() }).strict(),
  z.object({ action: z.literal('verify'), date: date('Verification date'), remarks: text('Remarks', 500) }).strict(),
  z.object({ action: z.literal('reopen'), reason: needed('Reason', 500) }).strict(),
]);
export type PackAction = z.infer<typeof packActionSchema>;

export const settingsSchema = z.object({
  attendance: z.record(z.string().trim().min(1).max(20), z.enum(DAY_CODES)),
  payItems: z.record(z.string().trim().min(1).max(120), z.enum(PAY_COLUMNS as [PayColumn, ...PayColumn[]])),
  challanReading: z.boolean(),
  dueSoonDays: z.number().int('Use whole days.').min(0).max(28, 'At most 28 days.'),
}).strict().partial();
