/**
 * Every form of the module, declared once: the browser draws it from here and the server validates
 * against the same definition — with the company's own choices from Settings › Forms applied (show or
 * hide, required, label, help). `locked` fields are the few a record cannot work without; they stay
 * shown and required.
 */

import { CLAIM_STATUSES, CONDITIONS, DISPOSAL_METHODS, FREQUENCIES, LOCATION_USES, PRIORITIES, STOCK_GROUPS, type CustomField, type FileRef } from './types';

export type FieldType = 'text' | 'textarea' | 'number' | 'money' | 'date' | 'datetime' | 'select' | 'tags' | 'bool' | 'user' | 'location' | 'category' | 'categories' | 'subcategory' | 'vendor' | 'roomType' | 'asset' | 'assets' | 'hotels' | 'files';

export interface FieldDef {
  key: string;
  label: string;
  type: FieldType;
  section?: string;
  options?: readonly string[];
  required?: boolean;
  locked?: boolean;
  help?: string;
  min?: number;
  max?: number;
  wide?: boolean;
  /** Free text with suggestions rather than a closed list. */
  open?: boolean;
}

export interface FieldOverride { show?: boolean; required?: boolean; label?: string; help?: string }
export type FieldControl = Partial<Record<FormKey, Record<string, FieldOverride>>>;

const f = (key: string, label: string, type: FieldType = 'text', extra: Partial<FieldDef> = {}): FieldDef => ({ key, label, type, ...extra });
const must = { required: true, locked: true } as const;

export const FORMS = {
  property: {
    title: 'Hotel',
    fields: [
      f('name', 'Hotel name', 'text', must),
      f('code', 'Hotel code', 'text', { ...must, max: 8, help: 'Starts every asset code of this hotel, such as HTL01. It cannot change once assets are registered.' }),
      f('city', 'City'),
      f('state', 'State'),
      f('address', 'Address', 'textarea', { wide: true }),
      f('phone', 'Phone'),
      f('email', 'Email'),
      f('gstin', 'GSTIN'),
      f('generalManagerId', 'General manager', 'user'),
      f('costCenter', 'Cost centre', 'text', { help: 'Carried on every repair and purchase requisition of the hotel.' }),
      f('openedOn', 'Opened on', 'date'),
      f('remarks', 'Remarks', 'textarea', { wide: true }),
      f('active', 'Active', 'bool'),
    ],
  },
  location: {
    title: 'Location',
    fields: [
      f('name', 'Name or number', 'text', must),
      f('code', 'Short code'),
      f('parentId', 'Inside', 'location'),
      f('use', 'Used as', 'select', { options: LOCATION_USES }),
      f('roomTypeId', 'Room type', 'roomType'),
      f('remarks', 'Remarks', 'textarea', { wide: true }),
      f('active', 'Active', 'bool'),
    ],
  },
  asset: {
    title: 'Asset',
    fields: [
      f('name', 'Asset name', 'text', { ...must, section: 'Identity' }),
      f('categoryId', 'Category', 'category', { ...must, section: 'Identity' }),
      f('subcategory', 'Subcategory', 'subcategory', { section: 'Identity' }),
      f('brand', 'Brand', 'text', { section: 'Identity' }),
      f('model', 'Model', 'text', { section: 'Identity' }),
      f('serialNumber', 'Serial number', 'text', { section: 'Identity' }),
      f('quantity', 'Quantity', 'number', { section: 'Identity', min: 1, help: 'Always 1 for individually tracked assets.' }),
      f('unit', 'Unit', 'text', { section: 'Identity' }),
      f('locationId', 'Location', 'location', { section: 'Location and responsibility' }),
      f('exactLocation', 'Exact installation location', 'text', { section: 'Location and responsibility' }),
      f('responsibleUserId', 'Responsible employee', 'user', { section: 'Location and responsibility' }),
      f('installationDate', 'Installation date', 'date', { section: 'Location and responsibility' }),
      f('condition', 'Condition', 'select', { options: CONDITIONS, section: 'Location and responsibility', required: true }),
      f('meterHours', 'Operating hours (meter)', 'number', { section: 'Location and responsibility', min: 0 }),
      f('purchaseDate', 'Purchase date', 'date', { section: 'Purchase' }),
      f('purchasePrice', 'Purchase price', 'money', { section: 'Purchase', min: 0, help: 'For the whole quantity.' }),
      f('vendorId', 'Supplier', 'vendor', { section: 'Purchase' }),
      f('poReference', 'Purchase order no.', 'text', { section: 'Purchase' }),
      f('invoiceNumber', 'Invoice no.', 'text', { section: 'Purchase' }),
      f('invoiceFiles', 'Invoice', 'files', { section: 'Purchase', wide: true }),
      f('usefulLifeYears', 'Useful life (years)', 'number', { section: 'Purchase', min: 0, max: 100 }),
      f('warrantyProvider', 'Warranty provider', 'text', { section: 'Warranty' }),
      f('warrantyStart', 'Warranty from', 'date', { section: 'Warranty' }),
      f('warrantyExpiry', 'Warranty until', 'date', { section: 'Warranty' }),
      f('warrantyTerms', 'Warranty terms', 'textarea', { section: 'Warranty', wide: true }),
      f('coveredComponents', 'Covered components', 'textarea', { section: 'Warranty' }),
      f('warrantyExclusions', 'Exclusions', 'textarea', { section: 'Warranty' }),
      f('photos', 'Photographs', 'files', { section: 'Photos and documents', wide: true }),
      f('documents', 'Supporting documents', 'files', { section: 'Photos and documents', wide: true }),
      f('legacyCode', 'Old asset code', 'text', { section: 'Photos and documents' }),
      f('remarks', 'Remarks', 'textarea', { section: 'Photos and documents', wide: true }),
    ],
  },
  item: {
    title: 'Stock item',
    fields: [
      f('name', 'Item name', 'text', must),
      f('code', 'Item code', 'text', { help: 'Left blank, the next number is given.' }),
      f('group', 'Group', 'select', { ...must, options: STOCK_GROUPS, open: true }),
      f('unit', 'Unit', 'text', must),
      f('minimumLevel', 'Minimum stock level', 'number', { min: 0 }),
      f('reorderLevel', 'Reorder level', 'number', { min: 0 }),
      f('reorderQuantity', 'Reorder quantity', 'number', { min: 0, help: 'What an automatic purchase requisition asks for. Blank: enough to reach twice the reorder level.' }),
      f('standardRate', 'Standard rate', 'money', { min: 0 }),
      f('preferredVendorId', 'Preferred supplier', 'vendor'),
      f('specification', 'Specification', 'textarea', { wide: true }),
      f('active', 'Active', 'bool'),
    ],
  },
  repair: {
    title: 'Repair complaint',
    fields: [
      f('assetId', 'Asset', 'asset', { help: 'Leave blank only for something that is not on the register.' }),
      f('equipmentName', 'Equipment', 'text', { ...must }),
      f('locationId', 'Room or location', 'location'),
      f('problem', 'What is wrong', 'textarea', { ...must, wide: true }),
      f('complaintCategory', 'Complaint category', 'select', { options: ['Not working', 'Poor performance', 'Noise or vibration', 'Leakage', 'Physical damage', 'Electrical fault', 'Safety concern', 'Other'], open: true }),
      f('priority', 'Priority', 'select', { ...must, options: PRIORITIES }),
      f('breakdownAt', 'Broke down at', 'datetime'),
      f('estimatedCost', 'Estimated repair cost', 'money', { min: 0 }),
      f('photos', 'Photos or video', 'files', { wide: true }),
      f('blockRoom', 'Block the room until it is repaired', 'bool', { wide: true }),
    ],
  },
  schedule: {
    title: 'Maintenance schedule',
    fields: [
      f('name', 'Name', 'text', must),
      f('assetId', 'Asset', 'asset', { help: 'Choose an asset, or a category to cover every asset of it at this hotel.' }),
      f('categoryId', 'Category', 'category'),
      f('frequency', 'Frequency', 'select', { ...must, options: FREQUENCIES }),
      f('intervalDays', 'Every how many days', 'number', { min: 1, max: 3650, help: 'For a custom interval.' }),
      f('intervalHours', 'Every how many operating hours', 'number', { min: 1, help: 'For an operating-hours schedule. Reads the asset’s meter.' }),
      f('startDate', 'First due on', 'date', must),
      f('serviceType', 'Service type', 'text'),
      f('technicianId', 'Technician', 'user'),
      f('vendorId', 'Service vendor', 'vendor'),
      f('estimatedCost', 'Expected cost', 'money', { min: 0 }),
      f('checklist', 'Checklist', 'tags', { wide: true, help: 'One step per line.' }),
      f('active', 'Active', 'bool'),
    ],
  },
  amc: {
    title: 'AMC contract',
    fields: [
      f('number', 'Contract number', 'text', must),
      f('vendorId', 'Service provider', 'vendor', must),
      f('startDate', 'Starts on', 'date', must),
      f('endDate', 'Ends on', 'date', must),
      f('value', 'Contract value', 'money', { min: 0 }),
      f('visitsPerYear', 'Service visits in the period', 'number', { min: 0, max: 366 }),
      f('responseHours', 'Response time (hours)', 'number', { min: 0 }),
      f('assetIds', 'Assets covered', 'assets', { wide: true }),
      f('categoryIds', 'Or whole categories', 'categories', { wide: true }),
      f('coveredComponents', 'Covered components', 'textarea'),
      f('exclusions', 'Exclusions', 'textarea'),
      f('terms', 'Terms', 'textarea', { wide: true }),
      f('paymentReference', 'Payment reference'),
      f('files', 'Contract documents', 'files', { wide: true }),
      f('active', 'Active', 'bool'),
    ],
  },
  claim: {
    title: 'Warranty claim',
    fields: [
      f('assetId', 'Asset', 'asset', must),
      f('claimNumber', 'Claim number'),
      f('claimDate', 'Claimed on', 'date', must),
      f('status', 'Status', 'select', { ...must, options: CLAIM_STATUSES }),
      f('description', 'What was claimed', 'textarea', { ...must, wide: true }),
      f('outcome', 'Outcome', 'textarea', { wide: true }),
      f('files', 'Documents', 'files', { wide: true }),
    ],
  },
  vendor: {
    title: 'Service vendor',
    fields: [
      f('name', 'Vendor name', 'text', must),
      f('contactPerson', 'Contact person'),
      f('phone', 'Mobile number'),
      f('email', 'Email'),
      f('gstin', 'GSTIN'),
      f('address', 'Address', 'textarea', { wide: true }),
      f('serviceCategories', 'Service categories', 'tags', { wide: true, help: 'One per line.' }),
      f('hotelIds', 'Hotels serviced', 'hotels', { wide: true }),
      f('contractDetails', 'Contract details', 'textarea', { wide: true }),
      f('rating', 'Rating (1 to 5)', 'number', { min: 1, max: 5 }),
    ],
  },
  disposal: {
    title: 'Disposal or replacement',
    fields: [
      f('assetId', 'Asset', 'asset', must),
      f('kind', 'Request', 'select', { ...must, options: ['Disposal', 'Replacement'] }),
      f('method', 'Disposal method', 'select', { ...must, options: DISPOSAL_METHODS }),
      f('reason', 'Reason', 'textarea', { ...must, wide: true }),
      f('inspectionReport', 'Inspection report', 'textarea', { wide: true }),
      f('salvageValue', 'Estimated salvage value', 'money', { min: 0 }),
      f('replacementCost', 'Replacement cost', 'money', { min: 0 }),
      f('files', 'Photos and documents', 'files', { wide: true }),
    ],
  },
} as const satisfies Record<string, { title: string; fields: readonly FieldDef[] }>;

export type FormKey = keyof typeof FORMS;
export const FORM_KEYS = Object.keys(FORMS) as FormKey[];

/** The form's fields as this company uses them, hidden ones left out. */
export function formFields(form: FormKey, control: FieldControl = {}, includeHidden = false): (FieldDef & { hidden?: boolean })[] {
  return (FORMS[form].fields as readonly FieldDef[])
    .map((field) => {
      const own = control[form]?.[field.key];
      if (!own) return field;
      return {
        ...field,
        label: own.label?.trim() || field.label,
        help: own.help?.trim() || field.help,
        required: field.locked ? true : (own.required ?? field.required),
        hidden: field.locked ? false : own.show === false,
      };
    })
    .filter((field) => includeHidden || !('hidden' in field && field.hidden));
}

/** A category's own fields, in the same shape. */
export const customFieldDefs = (fields: readonly CustomField[]): FieldDef[] =>
  fields.map((field) => ({ key: field.key, label: field.label, type: field.type, options: field.options, required: field.required, section: 'Category details' }));

export type FormValues = Record<string, unknown>;
export interface FormResult { values: FormValues; errors: Record<string, string> }

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const isRealDate = (value: string) => DATE.test(value) && !Number.isNaN(Date.parse(`${value}T00:00:00Z`)) && new Date(`${value}T00:00:00Z`).toISOString().slice(0, 10) === value;

/**
 * Clean a submitted form. Every known field comes back (blank as null) so an edit can clear one;
 * unknown keys are dropped. A hidden field is left out entirely, keeping whatever the record holds.
 */
export function validateFields(fields: readonly FieldDef[], raw: FormValues): FormResult {
  const values: FormValues = {};
  const errors: Record<string, string> = {};
  for (const field of fields) {
    const given = raw[field.key];
    let value: unknown = null;
    const text = typeof given === 'string' ? given.trim() : given;
    const list = Array.isArray(given) ? given : [];
    switch (field.type) {
      case 'number':
      case 'money':
        if (text !== '' && text !== null && text !== undefined) {
          const number = Number(text);
          if (!Number.isFinite(number)) errors[field.key] = `${field.label} must be a number.`;
          else if (field.min !== undefined && number < field.min) errors[field.key] = `${field.label} cannot be less than ${field.min}.`;
          else if (field.max !== undefined && number > field.max) errors[field.key] = `${field.label} cannot be more than ${field.max}.`;
          else if (Math.abs(number) > 1e12) errors[field.key] = `${field.label} is too large.`;
          else value = number;
        }
        break;
      case 'bool':
        value = given === true || given === 'true';
        break;
      case 'date':
        if (text) {
          if (typeof text !== 'string' || !isRealDate(text)) errors[field.key] = `${field.label} is not a valid date.`;
          else value = text;
        }
        break;
      case 'datetime':
        if (text) {
          const at = Date.parse(String(text));
          if (Number.isNaN(at)) errors[field.key] = `${field.label} is not a valid date and time.`;
          else value = new Date(at).toISOString();
        }
        break;
      case 'select':
        if (text) {
          if (!field.open && field.options && !field.options.includes(String(text))) errors[field.key] = `Choose ${field.label.toLowerCase()} from the list.`;
          else value = String(text).slice(0, 200);
        }
        break;
      case 'tags':
      case 'assets':
      case 'categories':
      case 'hotels':
        value = [...new Set(list.map((entry) => String(entry).trim()).filter(Boolean))].slice(0, 500);
        break;
      case 'files':
        value = list
          .filter((entry): entry is FileRef => Boolean(entry) && typeof entry === 'object' && typeof (entry as FileRef).id === 'string')
          .map((entry) => ({ id: entry.id, name: String(entry.name ?? 'File').slice(0, 200), contentType: String(entry.contentType ?? '') }))
          .slice(0, 30);
        break;
      default:
        if (text !== null && text !== undefined && text !== '') {
          const limit = field.max ?? (field.type === 'textarea' ? 4000 : 300);
          if (String(text).length > limit) errors[field.key] = `${field.label} is too long (at most ${limit} characters).`;
          else value = String(text);
        }
    }
    const empty = value === null || (Array.isArray(value) && value.length === 0);
    if (field.required && empty && field.type !== 'bool' && !errors[field.key]) errors[field.key] = `${field.label} is required.`;
    values[field.key] = value;
  }
  return { values, errors };
}

export const validateForm = (form: FormKey, raw: FormValues, control?: FieldControl): FormResult => validateFields(formFields(form, control), raw);
