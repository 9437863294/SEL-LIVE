/** The module's rules, all changeable on Settings, with the defaults it starts from. */

import { DEFAULT_ROLE_ACTIONS, isHotelAction, type HotelAction } from './access';
import { FORM_KEYS, FORMS, type FieldControl, type FieldDef } from './forms';
import { APPROVAL_KINDS, HOTEL_ROLES, PRIORITIES, type ApprovalKind, type ApprovalLevel, type AssetCategory, type HotelRole, type Priority } from './types';

export interface ApprovalRule { id: string; kind: ApprovalKind; minAmount: number; hotelIds: string[]; categoryIds: string[]; levels: ApprovalLevel[] }
export interface AssignmentRule { id: string; hotelIds: string[]; categoryIds: string[]; complaintCategories: string[]; technicianId: string }

export interface HotelSettings {
  /** Tokens: {HOTEL} {CAT} {YYYY} {YY} {SEQ:n} */
  assetCodeFormat: string;
  roleActions: Record<HotelRole, HotelAction[]>;
  fields: FieldControl;
  /** `off`: no approval; `rules`: only when a rule matches; `always`: a matching rule, else anyone with the Approve right. */
  approvals: Record<ApprovalKind, 'off' | 'rules' | 'always'>;
  approvalRules: ApprovalRule[];
  allowSelfApproval: boolean;
  sla: Record<Priority, { responseHours: number; resolutionHours: number }>;
  /** Hours past the target at which each level is told: the supervisors, then the general manager, then these people. */
  escalationHours: number[];
  escalationUserIds: string[];
  assignmentRules: AssignmentRule[];
  autoCompleteTransfers: boolean;
  autoPurchaseRequisitions: boolean;
  expiryAlertDays: number[];
  replacement: { repairs: number; costPercent: number; downtimeHours: number; repeatDays: number };
  reopenDays: number;
  deadStockDays: number;
  depreciation: { enabled: boolean; method: 'straight_line' | 'written_down'; defaultLifeYears: number; defaultSalvagePercent: number };
  notifications: { dailySummary: boolean; weeklyReport: boolean; monthlyReport: boolean; emailCritical: boolean; reportUserIds: string[] };
}

export const DEFAULT_HOTEL_SETTINGS: HotelSettings = {
  assetCodeFormat: '{HOTEL}-{CAT}-{SEQ:5}',
  roleActions: DEFAULT_ROLE_ACTIONS,
  fields: {},
  approvals: { repair: 'rules', transfer: 'always', requisition: 'always', purchase_requisition: 'always', stock_transfer: 'always', adjustment: 'always', verification: 'always', disposal: 'always' },
  approvalRules: [{ id: 'repair-default', kind: 'repair', minAmount: 5000, hotelIds: [], categoryIds: [], levels: [{ name: 'Hotel General Manager', userIds: [], roles: ['Hotel General Manager'] }] }],
  allowSelfApproval: false,
  sla: { Low: { responseHours: 24, resolutionHours: 168 }, Normal: { responseHours: 8, resolutionHours: 72 }, High: { responseHours: 4, resolutionHours: 24 }, Urgent: { responseHours: 1, resolutionHours: 8 }, Critical: { responseHours: 0.5, resolutionHours: 4 } },
  escalationHours: [0, 24, 72],
  escalationUserIds: [],
  assignmentRules: [],
  autoCompleteTransfers: true,
  autoPurchaseRequisitions: true,
  expiryAlertDays: [90, 60, 30, 15, 7],
  replacement: { repairs: 4, costPercent: 50, downtimeHours: 240, repeatDays: 30 },
  reopenDays: 30,
  deadStockDays: 180,
  depreciation: { enabled: false, method: 'straight_line', defaultLifeYears: 10, defaultSalvagePercent: 5 },
  notifications: { dailySummary: true, weeklyReport: true, monthlyReport: true, emailCritical: true, reportUserIds: [] },
};

const obj = (value: unknown): Record<string, unknown> => (value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : {});
const strings = (value: unknown) => (Array.isArray(value) ? [...new Set(value.map((entry) => String(entry).trim()).filter(Boolean))] : []);
const num = (value: unknown, fallback: number, min = 0, max = 1e12) => (value !== null && value !== '' && Number.isFinite(Number(value)) ? Math.min(max, Math.max(min, Number(value))) : fallback);
const flag = (value: unknown, fallback: boolean) => (typeof value === 'boolean' ? value : fallback);
const oneOf = <T extends string>(value: unknown, allowed: readonly T[], fallback: T): T => (allowed.includes(value as T) ? (value as T) : fallback);

const levelOf = (raw: unknown, index: number): ApprovalLevel => {
  const level = obj(raw);
  return { name: String(level.name ?? '').trim() || `Level ${index + 1}`, userIds: strings(level.userIds), roles: strings(level.roles).filter((role): role is HotelRole => HOTEL_ROLES.includes(role as HotelRole)) };
};

/** Whatever is stored (or posted), as complete settings; anything unusable takes its default. */
export function normaliseSettings(raw: unknown): HotelSettings {
  const base = DEFAULT_HOTEL_SETTINGS;
  const data = obj(raw);
  const format = String(data.assetCodeFormat ?? '').trim().toUpperCase();
  const roleActions = obj(data.roleActions);
  const approvals = obj(data.approvals);
  const sla = obj(data.sla);
  const replacement = obj(data.replacement);
  const depreciation = obj(data.depreciation);
  const notifications = obj(data.notifications);
  const fields = obj(data.fields);
  const days = (value: unknown, fallback: number[]) => (Array.isArray(value) ? [...new Set(value.map(Number).filter((day) => Number.isFinite(day) && day >= 0))] : fallback);
  return {
    assetCodeFormat: codeFormatError(format) ? base.assetCodeFormat : format,
    roleActions: Object.fromEntries(HOTEL_ROLES.map((role) => [role, Array.isArray(roleActions[role]) ? strings(roleActions[role]).filter(isHotelAction) : base.roleActions[role]])) as HotelSettings['roleActions'],
    fields: Object.fromEntries(
      FORM_KEYS.map((form) => {
        const own = obj(fields[form]);
        const known = new Set((FORMS[form].fields as readonly FieldDef[]).map((field) => field.key));
        return [form, Object.fromEntries(Object.entries(own).filter(([key]) => known.has(key)).map(([key, value]) => {
          const rule = obj(value);
          return [key, { ...(typeof rule.show === 'boolean' ? { show: rule.show } : {}), ...(typeof rule.required === 'boolean' ? { required: rule.required } : {}), ...(rule.label ? { label: String(rule.label).slice(0, 80) } : {}), ...(rule.help ? { help: String(rule.help).slice(0, 300) } : {}) }];
        }))];
      }),
    ),
    approvals: Object.fromEntries(APPROVAL_KINDS.map((kind) => [kind, oneOf(approvals[kind], ['off', 'rules', 'always'] as const, base.approvals[kind])])) as HotelSettings['approvals'],
    approvalRules: Array.isArray(data.approvalRules)
      ? data.approvalRules.map((entry, index) => {
          const rule = obj(entry);
          return { id: String(rule.id ?? `rule-${index}`), kind: oneOf(rule.kind, APPROVAL_KINDS, 'repair'), minAmount: num(rule.minAmount, 0), hotelIds: strings(rule.hotelIds), categoryIds: strings(rule.categoryIds), levels: (Array.isArray(rule.levels) ? rule.levels : []).map(levelOf).filter((level) => level.userIds.length || level.roles.length) };
        }).filter((rule) => rule.levels.length)
      : base.approvalRules,
    allowSelfApproval: flag(data.allowSelfApproval, base.allowSelfApproval),
    sla: Object.fromEntries(PRIORITIES.map((priority) => [priority, { responseHours: num(obj(sla[priority]).responseHours, base.sla[priority].responseHours, 0, 8760), resolutionHours: num(obj(sla[priority]).resolutionHours, base.sla[priority].resolutionHours, 0.25, 8760) }])) as HotelSettings['sla'],
    escalationHours: days(data.escalationHours, base.escalationHours).sort((a, b) => a - b).slice(0, 3),
    escalationUserIds: strings(data.escalationUserIds),
    assignmentRules: (Array.isArray(data.assignmentRules) ? data.assignmentRules : []).map((entry, index) => {
      const rule = obj(entry);
      return { id: String(rule.id ?? `assign-${index}`), hotelIds: strings(rule.hotelIds), categoryIds: strings(rule.categoryIds), complaintCategories: strings(rule.complaintCategories), technicianId: String(rule.technicianId ?? '') };
    }).filter((rule) => rule.technicianId),
    autoCompleteTransfers: flag(data.autoCompleteTransfers, base.autoCompleteTransfers),
    autoPurchaseRequisitions: flag(data.autoPurchaseRequisitions, base.autoPurchaseRequisitions),
    expiryAlertDays: days(data.expiryAlertDays, base.expiryAlertDays).sort((a, b) => b - a),
    replacement: { repairs: num(replacement.repairs, base.replacement.repairs, 1), costPercent: num(replacement.costPercent, base.replacement.costPercent, 1), downtimeHours: num(replacement.downtimeHours, base.replacement.downtimeHours, 1), repeatDays: num(replacement.repeatDays, base.replacement.repeatDays, 1) },
    reopenDays: num(data.reopenDays, base.reopenDays, 0, 3650),
    deadStockDays: num(data.deadStockDays, base.deadStockDays, 1, 3650),
    depreciation: { enabled: flag(depreciation.enabled, false), method: oneOf(depreciation.method, ['straight_line', 'written_down'] as const, 'straight_line'), defaultLifeYears: num(depreciation.defaultLifeYears, 10, 1, 100), defaultSalvagePercent: num(depreciation.defaultSalvagePercent, 5, 0, 100) },
    notifications: { dailySummary: flag(notifications.dailySummary, true), weeklyReport: flag(notifications.weeklyReport, true), monthlyReport: flag(notifications.monthlyReport, true), emailCritical: flag(notifications.emailCritical, true), reportUserIds: strings(notifications.reportUserIds) },
  };
}

/** Why a code format cannot be used, or null. Hotel and category must be in it, or codes would repeat. */
export function codeFormatError(format: string): string | null {
  if (!/\{SEQ(:\d{1,2})?\}/.test(format)) return 'The format needs {SEQ:5}, the running number.';
  if (!format.includes('{HOTEL}')) return 'The format needs {HOTEL}.';
  if (/\{(?!HOTEL\}|CAT\}|YYYY\}|YY\}|SEQ(:\d{1,2})?\})/.test(format)) return 'Use only {HOTEL}, {CAT}, {YYYY}, {YY} and {SEQ:5}.';
  if (!/^[A-Z0-9{}:/_-]+$/.test(format)) return 'Use letters, digits, - and _ only.';
  return null;
}

export function formatCode(format: string, parts: { hotel: string; category: string; date: string; sequence: number }): string {
  return format
    .replaceAll('{HOTEL}', parts.hotel)
    .replaceAll('{CAT}', parts.category)
    .replaceAll('{YYYY}', parts.date.slice(0, 4))
    .replaceAll('{YY}', parts.date.slice(2, 4))
    .replace(/\{SEQ(?::(\d{1,2}))?\}/, (_, width) => String(parts.sequence).padStart(Number(width) || 1, '0'));
}

/* ── the categories the module starts with ── */

type Seed = Pick<AssetCategory, 'name' | 'code' | 'tracking' | 'subcategories' | 'serviceTypes'> & { fields?: string[]; life?: number };
const seeds: Seed[] = [
  { name: 'AC and HVAC', code: 'AC', tracking: 'serialized', life: 10, subcategories: ['Split AC', 'Window AC', 'Cassette AC', 'Ductable', 'VRF', 'Chiller'], serviceTypes: ['General service', 'Gas refill', 'Compressor replacement'], fields: ['AC type', 'Capacity (tons)#', 'Energy rating', 'Indoor unit serial number', 'Outdoor unit serial number', 'Refrigerant type', 'Compressor warranty until@'] },
  { name: 'Furniture and fixtures', code: 'FUR', tracking: 'individual', life: 10, subcategories: ['Bed', 'Mattress', 'Bedside table', 'Chair', 'Table', 'Wardrobe', 'Sofa'], serviceTypes: ['Polishing', 'Upholstery replacement', 'Repair'], fields: ['Furniture type', 'Material', 'Dimensions', 'Color', 'Purchase condition'] },
  { name: 'Electrical equipment', code: 'ELE', tracking: 'individual', life: 10, subcategories: ['Geyser', 'Fan', 'Lighting', 'Panel', 'Transformer'], serviceTypes: ['Service', 'Electrical inspection'], fields: ['Voltage', 'Capacity', 'Power rating', 'Installation details'] },
  { name: 'Electronic appliances', code: 'TV', tracking: 'serialized', life: 7, subcategories: ['TV', 'Set-top box', 'Audio system', 'Projector'], serviceTypes: ['Service', 'Electrical inspection'], fields: ['Voltage', 'Capacity', 'Power rating', 'Installation details'] },
  { name: 'Kitchen equipment', code: 'KIT', tracking: 'individual', life: 10, subcategories: ['Refrigerator', 'Mini refrigerator', 'Oven', 'Burner range', 'Dishwasher', 'Exhaust'], serviceTypes: ['Cleaning', 'Service', 'Safety inspection'], fields: ['Capacity', 'Operating instructions*'] },
  { name: 'Laundry equipment', code: 'LDY', tracking: 'serialized', life: 10, subcategories: ['Washer', 'Dryer', 'Iron press'], serviceTypes: ['Cleaning', 'Service', 'Safety inspection'], fields: ['Capacity', 'Operating instructions*'] },
  { name: 'Housekeeping equipment', code: 'HK', tracking: 'individual', life: 5, subcategories: ['Vacuum cleaner', 'Trolley', 'Scrubber'], serviceTypes: ['Service'] },
  { name: 'IT and networking equipment', code: 'IT', tracking: 'serialized', life: 5, subcategories: ['Computer', 'Printer', 'Router', 'Access point', 'Switch'], serviceTypes: ['Service'] },
  { name: 'CCTV and security', code: 'SEC', tracking: 'serialized', life: 7, subcategories: ['Camera', 'DVR / NVR', 'Door lock', 'Metal detector'], serviceTypes: ['Service'] },
  { name: 'Fire safety equipment', code: 'FIR', tracking: 'individual', life: 10, subcategories: ['Extinguisher', 'Hydrant', 'Smoke detector', 'Alarm panel'], serviceTypes: ['Refill', 'Safety inspection'], fields: ['Capacity', 'Next refill due@'] },
  { name: 'Plumbing equipment', code: 'PLB', tracking: 'individual', life: 10, subcategories: ['Water heater', 'Water softener', 'Tank'], serviceTypes: ['Service', 'Cleaning'] },
  { name: 'Pumps and motors', code: 'PMP', tracking: 'serialized', life: 10, subcategories: ['Pump', 'Motor'], serviceTypes: ['Service', 'Rewinding'], fields: ['Power rating', 'Head / flow'] },
  { name: 'Generators, UPS and inverters', code: 'GEN', tracking: 'serialized', life: 15, subcategories: ['Generator', 'UPS', 'Inverter', 'Battery'], serviceTypes: ['Service', 'Oil change', 'Battery replacement'], fields: ['Capacity', 'Voltage'] },
  { name: 'Gym equipment', code: 'GYM', tracking: 'individual', life: 8, subcategories: ['Treadmill', 'Cycle', 'Weights'], serviceTypes: ['Service'] },
  { name: 'Hotel room accessories', code: 'ACC', tracking: 'quantity', life: 3, subcategories: ['Pillow', 'Kettle', 'Hair dryer', 'Safe', 'Curtain'], serviceTypes: ['Cleaning'] },
  { name: 'Tools and machinery', code: 'TLS', tracking: 'individual', life: 7, subcategories: ['Hand tool', 'Power tool', 'Ladder'], serviceTypes: ['Service'] },
];

/** `#` number, `@` date, `*` long text; the rest are text. */
export const SEED_CATEGORIES = seeds.map(({ fields = [], life, ...seed }) => ({
  ...seed,
  id: `seed-${seed.code.toLowerCase()}`,
  usefulLifeYears: life ?? null,
  salvagePercent: null,
  active: true,
  customFields: fields.map((raw) => {
    const mark = raw.slice(-1);
    const label = '#@*'.includes(mark) ? raw.slice(0, -1) : raw;
    return { key: label.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, ''), label, type: (mark === '#' ? 'number' : mark === '@' ? 'date' : mark === '*' ? 'textarea' : 'text') as 'text' | 'number' | 'date' | 'textarea' };
  }),
}));
