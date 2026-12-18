/**
 * What an audit event may hold, and what a viewer may see of it.
 *
 * Two different rules, applied at two different times:
 *
 *   - **Secrets are never stored.** A password, token, OTP or key in an event's details is replaced
 *     before the event is written (`sanitizeAuditDetails`). Nobody can see it later, whatever
 *     their permissions, because it is not there.
 *   - **Personal data is stored and masked on display.** An Aadhaar number, a salary, a bank account
 *     is part of what changed, and somebody investigating a change may need it. It is shown only to
 *     viewers holding "View Sensitive" (`maskSensitiveValues`); everyone else sees dots. The list is
 *     configurable on the module's Settings page.
 *
 * `sanitizeAuditDetails` also makes the details safe to write: Firestore refuses `undefined`
 * anywhere in a document (both SDKs here lack `ignoreUndefinedProperties`) and refuses an array
 * directly inside an array, and either used to lose the whole log row silently.
 */

export const REDACTED = '[redacted]';
export const MASKED = '••••••';

/** Field names whose values are secrets. Matched on the end of the key, case-insensitively. */
const SECRET_KEY =
  /(password|passwd|passcode|passphrase|secret|token|otp|apikey|api_key|privatekey|private_key|credential|credentials|authorization|cookie|pin)$/i;

/** Keys that end like a secret but are not one. */
const NOT_SECRET = /^(spin)$/i;

export const isSecretKey = (key: string): boolean => {
  const k = key.replace(/[^a-z0-9_]/gi, '');
  return SECRET_KEY.test(k) && !NOT_SECRET.test(k);
};

/** Personal fields masked from viewers without "View Sensitive", until Settings says otherwise. */
export const DEFAULT_SENSITIVE_FIELDS: readonly string[] = [
  'aadhaar',
  'aadhaarNumber',
  'aadhar',
  'aadharNumber',
  'pan',
  'panNumber',
  'passportNumber',
  'bankAccount',
  'bankAccountNumber',
  'accountNumber',
  'accountNo',
  'salary',
  'ctc',
  // HR & Recruitment's pay fields (candidates, requirements, selections, offers, CTC bands)
  'currentCtc',
  'expectedCtc',
  'proposedCtc',
  'approvedCtc',
  'offeredCtc',
  'budgetedCtc',
  'maximumApprovedCtc',
  'annualCtc',
  'monthlyCtc',
  'joiningBonus',
  'bandMin',
  'bandMax',
  'grossSalary',
  'netSalary',
  'basicSalary',
  'dateOfBirth',
  'dob',
  'personalEmail',
  'personalMobile',
  'personalPhone',
  'uan',
  'esicNumber',
  'pfNumber',
];

const MAX_DEPTH = 8;
const MAX_STRING = 20_000;

const isPlainObject = (value: unknown): value is Record<string, unknown> => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
};

const sanitizeValue = (value: unknown, depth: number, insideArray: boolean): unknown => {
  if (value === undefined || typeof value === 'function' || typeof value === 'symbol') return undefined;
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  if (typeof value === 'bigint') return value.toString();
  if (typeof value === 'string') return value.length > MAX_STRING ? `${value.slice(0, MAX_STRING)}…` : value;
  if (value === null || typeof value !== 'object') return value;
  if (depth >= MAX_DEPTH) {
    try {
      return JSON.stringify(value).slice(0, 2000);
    } catch {
      return '[nested]';
    }
  }
  if (Array.isArray(value)) {
    // Firestore refuses an array directly inside an array: keep the inner one as text.
    if (insideArray) {
      try {
        return JSON.stringify(value).slice(0, 2000);
      } catch {
        return '[list]';
      }
    }
    return value.map((item) => sanitizeValue(item, depth + 1, true)).map((item) => (item === undefined ? null : item));
  }
  // Dates, Timestamps, FieldValue sentinels and document references pass through untouched: they
  // are values Firestore knows how to store, and walking into them would break them.
  if (!isPlainObject(value)) return value;
  return sanitizeObject(value, depth + 1);
};

const sanitizeObject = (input: Record<string, unknown>, depth: number): Record<string, unknown> => {
  const out: Record<string, unknown> = {};
  for (const [key, raw] of Object.entries(input)) {
    if (isSecretKey(key)) {
      if (raw === undefined) continue;
      // A change of a secret keeps its shape, so the change list can still say it changed.
      out[key] = isPlainObject(raw) && ('from' in raw || 'to' in raw) ? { from: REDACTED, to: REDACTED } : REDACTED;
      continue;
    }
    const value = sanitizeValue(raw, depth, false);
    if (value !== undefined) out[key] = value;
  }
  return out;
};

/** Details made safe to store: secrets replaced, `undefined` dropped, nested arrays flattened. */
export function sanitizeAuditDetails(details: Record<string, unknown> | null | undefined): Record<string, unknown> {
  if (!isPlainObject(details)) return {};
  return sanitizeObject(details, 0);
}

const fieldKey = (name: string): string => name.replace(/[^a-z0-9]/gi, '').toLowerCase();

/** Whether a field (or dotted path) is on the sensitive list. Matches the path's last segment. */
export function isSensitiveField(path: string, sensitive: readonly string[]): boolean {
  if (!sensitive.length) return false;
  const leaf = path.split('.').pop() ?? path;
  const key = fieldKey(leaf.replace(/\[\d+\]$/, ''));
  return sensitive.some((name) => fieldKey(name) === key);
}

const maskDeep = (value: unknown, sensitive: readonly string[], depth: number): unknown => {
  if (depth > MAX_DEPTH || value === null || typeof value !== 'object') return value;
  if (Array.isArray(value)) return value.map((item) => maskDeep(item, sensitive, depth + 1));
  if (!isPlainObject(value)) return value;
  const out: Record<string, unknown> = {};
  for (const [key, raw] of Object.entries(value)) {
    if (isSensitiveField(key, sensitive) && raw !== null && raw !== undefined && raw !== '') {
      out[key] = isPlainObject(raw) && ('from' in raw || 'to' in raw)
        ? { from: raw.from == null || raw.from === '' ? raw.from : MASKED, to: raw.to == null || raw.to === '' ? raw.to : MASKED }
        : MASKED;
    } else {
      out[key] = maskDeep(raw, sensitive, depth + 1);
    }
  }
  return out;
};

/** A copy of `details` (or a changes map) with every sensitive field's value replaced by dots. */
export function maskSensitiveValues<T extends Record<string, unknown>>(value: T, sensitive: readonly string[]): T {
  if (!sensitive.length) return value;
  return maskDeep(value, sensitive, 0) as T;
}

/** Settings input → a clean list: trimmed, unique, at most 200 names of 60 characters. */
export function normalizeSensitiveFields(input: unknown): string[] {
  const list = Array.isArray(input) ? input : typeof input === 'string' ? input.split(/[\n,]+/) : [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of list) {
    const name = String(raw ?? '').trim().slice(0, 60);
    const key = fieldKey(name);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    out.push(name);
    if (out.length >= 200) break;
  }
  return out;
}
