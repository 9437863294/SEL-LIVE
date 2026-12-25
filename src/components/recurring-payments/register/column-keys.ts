/** The register's columns, in the order they are shown whichever of them are on. */
export const COLUMN_KEYS = [
  'payment', 'vendor', 'category', 'project', 'department', 'period', 'dueDate', 'status', 'timing', 'stage',
  'billNumber', 'expected', 'bill', 'variance', 'paid', 'outstanding', 'with', 'requestNo', 'receptionNo', 'voucher', 'owner', 'source',
] as const;

export type ColumnKey = (typeof COLUMN_KEYS)[number];

export const DEFAULT_COLUMNS: ColumnKey[] = ['payment', 'vendor', 'dueDate', 'status', 'timing', 'bill', 'outstanding', 'with'];

export const isColumnKey = (value: unknown): value is ColumnKey => COLUMN_KEYS.includes(value as ColumnKey);
