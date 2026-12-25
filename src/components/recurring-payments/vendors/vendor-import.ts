import { cleanCode, codeProblem, findVendorMatches, panMismatch, type RecurringVendor } from './vendor-rules.ts';

/**
 * Reading a vendor list from a spreadsheet: which column is which, whether each row could be saved
 * from the vendor form, and whether it is already in the register. Pure — the dialog reads the file
 * and writes the vendors.
 */

export type VendorImportField =
  | 'name' | 'code' | 'category' | 'gstin' | 'pan' | 'contactPerson' | 'mobile' | 'email'
  | 'paymentTerms' | 'bankName' | 'maskedAccountNumber' | 'ifsc' | 'address' | 'status';

export interface VendorImportColumn {
  field: VendorImportField;
  /** The heading in the template and in the register's Excel download. */
  header: string;
  /** Other headings accepted, lower case without spaces or punctuation. */
  aliases: string[];
  hint: string;
  sample: string;
  width: number;
}

export const VENDOR_IMPORT_COLUMNS: VendorImportColumn[] = [
  { field: 'name', header: 'Vendor name', aliases: ['vendor', 'vendorname', 'name', 'party', 'partyname', 'supplier', 'suppliername'], hint: 'Required. Payments are matched to a vendor by this name.', sample: 'Sample Estates Private Limited', width: 34 },
  { field: 'code', header: 'Code', aliases: ['code', 'vendorcode', 'suppliercode'], hint: 'Your own code for the vendor.', sample: 'V-001', width: 12 },
  { field: 'category', header: 'Category', aliases: ['category', 'vendorcategory', 'type'], hint: 'What the vendor supplies.', sample: 'Office / Site Rent', width: 22 },
  { field: 'gstin', header: 'GSTIN', aliases: ['gstin', 'gst', 'gstno', 'gstnumber', 'gstinno'], hint: '15 characters. Write URP for an unregistered vendor.', sample: '27ABCDE1234F1Z5', width: 20 },
  { field: 'pan', header: 'PAN', aliases: ['pan', 'panno', 'pannumber'], hint: '10 characters.', sample: 'ABCDE1234F', width: 14 },
  { field: 'contactPerson', header: 'Contact person', aliases: ['contactperson', 'contact', 'contactname'], hint: 'Who to call about a bill.', sample: 'Accounts desk', width: 22 },
  { field: 'mobile', header: 'Mobile', aliases: ['mobile', 'mobileno', 'mobilenumber', 'phone', 'phoneno', 'phonenumber', 'contactnumber', 'contactno'], hint: 'With or without the country code.', sample: '9800000000', width: 16 },
  { field: 'email', header: 'Email', aliases: ['email', 'emailid', 'emailaddress', 'mail'], hint: 'One address.', sample: 'accounts@example.com', width: 28 },
  { field: 'paymentTerms', header: 'Payment terms', aliases: ['paymentterms', 'terms', 'creditterms'], hint: 'As agreed with the vendor.', sample: '15 days from bill', width: 20 },
  { field: 'bankName', header: 'Bank name', aliases: ['bankname', 'bank'], hint: 'The bank paid into.', sample: 'Sample National Bank', width: 24 },
  { field: 'maskedAccountNumber', header: 'Account number', aliases: ['accountnumber', 'accountno', 'account', 'bankaccount', 'bankaccountnumber', 'acno'], hint: 'Only the last four digits are kept. Keep this column as text, or Excel changes long numbers.', sample: '000012345678', width: 22 },
  { field: 'ifsc', header: 'IFSC', aliases: ['ifsc', 'ifsccode'], hint: '11 characters.', sample: 'HDFC0001234', width: 14 },
  { field: 'address', header: 'Address', aliases: ['address', 'vendoraddress', 'officeaddress'], hint: 'Billing address.', sample: '12 Sample Road, Bhubaneswar', width: 36 },
  { field: 'status', header: 'Status', aliases: ['status'], hint: 'Active or Inactive. Blank means Active.', sample: 'Active', width: 12 },
];

/** One batch writes a vendor and its history entry, and Firestore takes 500 writes at a time. */
export const MAX_VENDOR_IMPORT_ROWS = 200;

export type VendorImportState = 'ready' | 'possible' | 'duplicate' | 'error';

export interface VendorImportRow {
  /** The row number in the file, as Excel shows it. */
  rowNo: number;
  /** As typed, codes upper-cased. The account number is still whole: mask it before showing or saving. */
  values: Partial<RecurringVendor>;
  state: VendorImportState;
  /** Why the row cannot be imported, or what to look at first. */
  notes: string[];
}

export interface VendorImportResult {
  rows: VendorImportRow[];
  /** Headings nothing was read from. */
  ignoredHeaders: string[];
  /** Why the whole file could not be read. */
  error?: string;
}

/** The text of a spreadsheet cell, whichever shape exceljs hands back. */
export function cellText(value: unknown): string {
  if (value === null || value === undefined) return '';
  if (typeof value === 'number') return Number.isInteger(value) && Math.abs(value) < 1e21 ? value.toFixed(0) : String(value);
  if (value instanceof Date) return value.toISOString().slice(0, 10);
  if (typeof value === 'object') {
    const cell = value as { text?: unknown; result?: unknown; richText?: Array<{ text?: string }> };
    if (Array.isArray(cell.richText)) return cell.richText.map((run) => run.text ?? '').join('');
    if (cell.text !== undefined) return cellText(cell.text);
    return cell.result !== undefined ? cellText(cell.result) : '';
  }
  return String(value);
}

/** A CSV file as rows of cells; quoted cells may hold commas, quotes and line breaks. */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  const source = text.replace(/^\uFEFF/, '');
  for (let index = 0; index < source.length; index += 1) {
    const character = source[index];
    if (quoted) {
      if (character !== '"') cell += character;
      else if (source[index + 1] === '"') { cell += '"'; index += 1; }
      else quoted = false;
    } else if (character === '"') quoted = true;
    else if (character === ',') { row.push(cell); cell = ''; }
    else if (character === '\n' || character === '\r') {
      if (character === '\r' && source[index + 1] === '\n') index += 1;
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
    } else cell += character;
  }
  if (cell || row.length) rows.push([...row, cell]);
  return rows;
}

const headingKey = (value: unknown) => cellText(value).toLowerCase().replace(/[^a-z0-9]/g, '');
const columnOf = (heading: unknown) => VENDOR_IMPORT_COLUMNS.find((column) => column.aliases.includes(headingKey(heading)) || headingKey(column.header) === headingKey(heading));

export function readVendorRows(
  grid: readonly (readonly unknown[])[],
  existing: readonly RecurringVendor[],
  /** The label of a field Field Control requires that is blank, as the vendor form checks it. */
  missingRequired: (values: Partial<RecurringVendor>) => string | null,
): VendorImportResult {
  // The heading row is the first one naming the vendor column; a title above it is common.
  const headerIndex = grid.slice(0, 10).findIndex((row) => row.some((cell) => columnOf(cell)?.field === 'name'));
  if (headerIndex < 0) return { rows: [], ignoredHeaders: [], error: 'No “Vendor name” column was found. Use the headings of the template.' };

  const headers = grid[headerIndex];
  const columns = new Map<VendorImportField, number>();
  const ignoredHeaders: string[] = [];
  headers.forEach((heading, index) => {
    const column = columnOf(heading);
    if (column && !columns.has(column.field)) columns.set(column.field, index);
    else if (cellText(heading).trim()) ignoredHeaders.push(cellText(heading).trim());
  });

  const body = grid
    .map((cells, index) => ({ cells, rowNo: index + 1 }))
    .slice(headerIndex + 1)
    .filter(({ cells }) => cells.some((cell) => cellText(cell).trim()));
  if (!body.length) return { rows: [], ignoredHeaders, error: 'The file has no vendors under its headings.' };
  if (body.length > MAX_VENDOR_IMPORT_ROWS) return { rows: [], ignoredHeaders, error: `The file has ${body.length} vendors. Import at most ${MAX_VENDOR_IMPORT_ROWS} at a time.` };

  /** Rows above that would be imported, so the file is checked against itself too. */
  const accepted: Array<Partial<RecurringVendor> & { id: string }> = [];
  const rows = body.map(({ cells, rowNo }): VendorImportRow => {
    const raw = (field: VendorImportField) => (columns.has(field) ? cells[columns.get(field)!] : undefined);
    const get = (field: VendorImportField) => cellText(raw(field)).trim();
    const notes: string[] = [];
    const statusText = get('status').toLowerCase();
    const values: Partial<RecurringVendor> = {
      name: get('name').replace(/\s+/g, ' '),
      code: get('code'),
      category: get('category'),
      gstin: cleanCode(get('gstin')),
      pan: cleanCode(get('pan')),
      contactPerson: get('contactPerson'),
      mobile: get('mobile'),
      email: get('email'),
      paymentTerms: get('paymentTerms'),
      bankName: get('bankName'),
      maskedAccountNumber: get('maskedAccountNumber').replace(/\s/g, ''),
      ifsc: cleanCode(get('ifsc')),
      address: get('address'),
      status: statusText === 'inactive' ? 'Inactive' : 'Active',
    };

    const missing = missingRequired(values);
    if (missing) notes.push(`${missing} is blank`);
    for (const code of ['gstin', 'pan', 'ifsc'] as const) {
      const problem = codeProblem(code, values[code]);
      if (problem) notes.push(`${problem.title}: ${values[code]}`);
    }
    if (values.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(values.email)) notes.push(`Email is not valid: ${values.email}`);
    if (statusText && !['active', 'inactive'].includes(statusText)) notes.push(`Status must be Active or Inactive, not “${get('status')}”`);
    if (notes.length) return { rowNo, values, state: 'error', notes };

    const [match] = findVendorMatches(values, [...existing, ...accepted]);
    if (match) {
      const where = match.vendor.id?.startsWith('row:') ? `row ${match.vendor.id.slice(4)} of this file` : `“${match.vendor.name}” in the register`;
      notes.push(`${match.reason} as ${where}`);
    }
    const fromGstin = panMismatch(values);
    if (fromGstin) notes.push(`The PAN differs from the one in the GSTIN (${fromGstin})`);
    // Excel keeps 15 digits of a number: a longer account number typed as one ends in zeros.
    const account = raw('maskedAccountNumber');
    if (typeof account === 'number' && cellText(account).length > 15) notes.push('Excel may have changed the last digits of the account number');

    const state = match ? (match.strength === 'certain' ? 'duplicate' : 'possible') : 'ready';
    if (state !== 'duplicate') accepted.push({ ...values, id: `row:${rowNo}` });
    return { rowNo, values, state, notes };
  });
  return { rows, ignoredHeaders };
}
