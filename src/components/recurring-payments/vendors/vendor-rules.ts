/**
 * What makes a vendor record valid, complete, and different from the ones already there. Pure, so the
 * form, the Excel import and the register apply one set of rules and `node --test` can check them.
 *
 * Masters and payments refer to a vendor by *name*, never by id. So the name is what ties a vendor to
 * its payments, two vendors with one name cannot be told apart, and a renamed vendor keeps its old
 * names in `previousNames` to go on finding the payments raised under them.
 */

export type RecurringVendor = {
  id: string;
  organizationId: string;
  name: string;
  code?: string;
  category?: string;
  gstin?: string;
  pan?: string;
  address?: string;
  contactPerson?: string;
  mobile?: string;
  email?: string;
  bankName?: string;
  /** Only ever the last four digits: see `maskAccount`. */
  maskedAccountNumber?: string;
  ifsc?: string;
  paymentTerms?: string;
  status: 'Active' | 'Inactive';
  /** Names this vendor had before; its older payments still carry them. */
  previousNames?: string[];
  documents?: Array<{ reference: string; fileName: string; uploadedAt: unknown }>;
};

/* ── tax and bank codes ─────────────────────────────────────────────────────────────────────── */

// A shape check, not a checksum: state code, the holder's PAN, then three alphanumerics. The 14th
// character is not forced to 'Z' — it is only conventionally so, and real GSTINs vary.
const GSTIN_PATTERN = /^\d{2}[A-Z]{5}\d{4}[A-Z][0-9A-Z]{3}$/;
const PAN_PATTERN = /^[A-Z]{5}\d{4}[A-Z]$/;
const IFSC_PATTERN = /^[A-Z]{4}0[A-Z0-9]{6}$/;

// Legacy vendor records hold these in place of a tax or bank code; they mean "not provided", not a
// malformed code, so they are never format-checked.
const PLACEHOLDER_CODES = new Set(['NA', 'N/A', 'URP', 'UNREGISTERED', 'NIL', '-']);
export const isPlaceholderCode = (value: string) => PLACEHOLDER_CODES.has(value.replace(/\s/g, '').toUpperCase());

export type VendorCode = 'gstin' | 'pan' | 'ifsc';
export const cleanCode = (value?: string) => (value || '').trim().toUpperCase();
/** A code somebody actually provided: neither blank nor one of the "not provided" words. */
const realCode = (value?: string) => (cleanCode(value) && !isPlaceholderCode(cleanCode(value)) ? cleanCode(value) : '');

const CODE_RULES: Record<VendorCode, { pattern: RegExp; title: string; hint: string }> = {
  gstin: { pattern: GSTIN_PATTERN, title: 'GSTIN is not valid', hint: '15 characters, for example 27ABCDE1234F1Z5.' },
  pan: { pattern: PAN_PATTERN, title: 'PAN is not valid', hint: '10 characters, for example ABCDE1234F.' },
  ifsc: { pattern: IFSC_PATTERN, title: 'IFSC is not valid', hint: '11 characters, for example HDFC0001234.' },
};

/** Why a code would be refused, or `null`. Blank and "not provided" values are accepted. */
export function codeProblem(code: VendorCode, value?: string): { title: string; hint: string } | null {
  const real = realCode(value);
  return !real || CODE_RULES[code].pattern.test(real) ? null : CODE_RULES[code];
}

/** The PAN: as entered, or the ten characters of it inside a valid GSTIN. */
export function panOf(vendor: Pick<Partial<RecurringVendor>, 'pan' | 'gstin'>): string {
  const gstin = realCode(vendor.gstin);
  return realCode(vendor.pan) || (GSTIN_PATTERN.test(gstin) ? gstin.slice(2, 12) : '');
}

/** The PAN inside the GSTIN when it differs from the PAN entered: one of the two is wrong. */
export function panMismatch(vendor: Pick<Partial<RecurringVendor>, 'pan' | 'gstin'>): string | null {
  const fromGstin = panOf({ gstin: vendor.gstin });
  const pan = realCode(vendor.pan);
  return fromGstin && PAN_PATTERN.test(pan) && pan !== fromGstin ? fromGstin : null;
}

/* ── completeness ───────────────────────────────────────────────────────────────────────────── */

/**
 * The tax and bank details a vendor still lacks, in words. Tax is one item: a GSTIN contains the PAN,
 * and an unregistered vendor has only the PAN. A field hidden in Field Control is never missing.
 */
export function missingVendorDetails(vendor: Partial<RecurringVendor>, isShown: (field: 'gstin' | 'pan' | 'maskedAccountNumber' | 'ifsc') => boolean = () => true): string[] {
  const missing: string[] = [];
  if ((isShown('gstin') || isShown('pan')) && !panOf(vendor)) missing.push('GSTIN or PAN');
  if (isShown('maskedAccountNumber') && !vendor.maskedAccountNumber?.trim()) missing.push('Bank account');
  if (isShown('ifsc') && !realCode(vendor.ifsc)) missing.push('IFSC');
  return missing;
}

/* ── names ──────────────────────────────────────────────────────────────────────────────────── */

/** One name however it was typed: case, and spaces at the ends or doubled, do not make another vendor. */
export const vendorNameKey = (name?: string) => (name || '').trim().replace(/\s+/g, ' ').toLowerCase();

const COMPANY_WORDS = new Set(['pvt', 'private', 'ltd', 'limited', 'llp', 'co', 'company', 'corp', 'corporation', 'the', 'and', 'ms', 'inc']);

/** A name without punctuation and company words: "M/s. Sample Estates Pvt. Ltd." → "sample estates". */
export function vendorNameCore(name?: string): string {
  const words = vendorNameKey(name)
    .replace(/\bm\/s\b/g, ' ')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()
    .split(' ')
    .filter(Boolean);
  const kept = words.filter((word) => !COMPANY_WORDS.has(word));
  return (kept.length ? kept : words).join(' ');
}

/** Whether two strings are within `limit` single-letter changes of each other. */
function withinEdits(a: string, b: string, limit: number): boolean {
  if (Math.abs(a.length - b.length) > limit) return false;
  let previous = Array.from({ length: b.length + 1 }, (_, index) => index);
  for (let i = 1; i <= a.length; i += 1) {
    const row = [i];
    for (let j = 1; j <= b.length; j += 1) {
      row[j] = Math.min(previous[j] + 1, row[j - 1] + 1, previous[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
    if (Math.min(...row) > limit) return false;
    previous = row;
  }
  return previous[b.length] <= limit;
}

function similarNames(a: string, b: string): boolean {
  if (!a || !b) return false;
  if (a === b) return true;
  // "Site Store 1" and "Site Store 2" are two places, not a spelling mistake.
  if (a.replace(/\D/g, '') !== b.replace(/\D/g, '')) return false;
  const length = Math.min(a.length, b.length);
  return length >= 6 && withinEdits(a, b, length >= 12 ? 2 : 1);
}

/* ── duplicates ─────────────────────────────────────────────────────────────────────────────── */

export interface VendorMatch<T> {
  vendor: T;
  /** `certain`: the same name or GSTIN. `likely`: the same PAN (another state's registration, perhaps) or a near-same name. */
  strength: 'certain' | 'likely';
  reason: 'Same name' | 'Same GSTIN' | 'Same PAN' | 'Similar name';
}

type Comparable = Pick<Partial<RecurringVendor>, 'id' | 'name' | 'gstin' | 'pan'>;

/** Vendors that look like `candidate`, each once with the strongest reason, certain ones first. */
export function findVendorMatches<T extends Comparable>(candidate: Comparable, vendors: readonly T[]): VendorMatch<T>[] {
  const name = vendorNameKey(candidate.name);
  const core = vendorNameCore(candidate.name);
  const gstin = realCode(candidate.gstin);
  const pan = panOf(candidate);
  const matches: VendorMatch<T>[] = [];
  for (const vendor of vendors) {
    if (candidate.id && vendor.id === candidate.id) continue;
    if (name && vendorNameKey(vendor.name) === name) matches.push({ vendor, strength: 'certain', reason: 'Same name' });
    else if (gstin && realCode(vendor.gstin) === gstin) matches.push({ vendor, strength: 'certain', reason: 'Same GSTIN' });
    else if (pan && panOf(vendor) === pan) matches.push({ vendor, strength: 'likely', reason: 'Same PAN' });
    else if (similarNames(core, vendorNameCore(vendor.name))) matches.push({ vendor, strength: 'likely', reason: 'Similar name' });
  }
  return matches.sort((a, b) => Number(b.strength === 'certain') - Number(a.strength === 'certain'));
}

/** Vendors already in the register that share a name, GSTIN or PAN, as groups of two or more. */
export function duplicateVendorGroups<T extends Comparable>(vendors: readonly T[]): Array<{ vendors: T[]; reason: string }> {
  const groups: Array<{ vendors: T[]; reason: string }> = [];
  const seen = new Set<string>();
  const collect = (keyOf: (vendor: T) => string, reason: string) => {
    const byKey = new Map<string, T[]>();
    for (const vendor of vendors) {
      const key = keyOf(vendor);
      if (key) byKey.set(key, [...(byKey.get(key) ?? []), vendor]);
    }
    for (const members of byKey.values()) {
      const id = members.map((vendor) => vendor.id).sort().join('|');
      if (members.length < 2 || seen.has(id)) continue;
      seen.add(id);
      groups.push({ vendors: members, reason });
    }
  };
  collect((vendor) => vendorNameCore(vendor.name), 'the same name');
  collect((vendor) => realCode(vendor.gstin), 'the same GSTIN');
  collect((vendor) => panOf(vendor), 'the same PAN');
  return groups;
}

/* ── which vendor a payment belongs to ──────────────────────────────────────────────────────── */

/**
 * Finds the vendor a stored `vendorName` means. A name in use now always beats another vendor's
 * earlier name, and of two vendors with one name the active one takes it, so no payment is ever
 * counted under two vendors.
 */
export function vendorResolver<T extends Pick<RecurringVendor, 'name' | 'previousNames' | 'status'>>(vendors: readonly T[]): (name?: string) => T | undefined {
  const byName = new Map<string, T>();
  const claim = (name: string, vendor: T) => {
    const key = vendorNameKey(name);
    if (key && !byName.has(key)) byName.set(key, vendor);
  };
  const ordered = [...vendors].sort((a, b) => Number(b.status !== 'Inactive') - Number(a.status !== 'Inactive'));
  ordered.forEach((vendor) => claim(vendor.name, vendor));
  ordered.forEach((vendor) => (vendor.previousNames ?? []).forEach((name) => claim(name, vendor)));
  return (name) => byName.get(vendorNameKey(name));
}

/** The names to remember when a vendor becomes `next`: every earlier one plus the one it leaves. */
export function namesAfterRename(vendor: Pick<RecurringVendor, 'name' | 'previousNames'>, next: string): string[] {
  const names = new Map<string, string>();
  for (const name of [...(vendor.previousNames ?? []), vendor.name]) names.set(name.trim(), name.trim());
  names.delete(next.trim());
  names.delete('');
  return [...names.values()];
}
