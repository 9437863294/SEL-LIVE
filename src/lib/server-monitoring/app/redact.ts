/**
 * What of a log line, an error or an address may be kept and shown.
 *
 * Secrets, email addresses and phone numbers are taken out whoever is looking. IP addresses and
 * user ids are masked unless the viewer holds "View Sensitive". Built on the audit trail's list of
 * secret field names (`../../audit/audit-redact.ts`).
 */

import { MASKED, REDACTED, isSecretKey } from '../../audit/audit-redact.ts';
import { shortHash } from './short-hash.ts';

export { shortHash };

const SECRETS: Array<[RegExp, string]> = [
  [/-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z ]*PRIVATE KEY-----|$)/g, REDACTED],
  // Any scheme after Authorization, then bearer and basic wherever they stand.
  [/\b(authorization|cookie|set-cookie)(["']?\s*[:=]\s*["']?)[^\r\n"']+/gi, `$1$2${REDACTED}`],
  [/\b(bearer|basic)\s+[A-Za-z0-9._~+/=-]{8,}/gi, `$1 ${REDACTED}`],
  [/\beyJ[A-Za-z0-9_-]{5,}\.[A-Za-z0-9_-]{5,}(?:\.[A-Za-z0-9_-]*)?/g, REDACTED],
  [/\b(?:AIza[A-Za-z0-9_-]{20,}|ya29\.[A-Za-z0-9._-]+|1\/\/[A-Za-z0-9_-]{20,}|GOCSPX-[A-Za-z0-9_-]+|sk-[A-Za-z0-9_-]{16,}|gh[pousr]_[A-Za-z0-9]{20,}|xox[abprs]-[A-Za-z0-9-]+|AKIA[A-Z0-9]{16})/g, REDACTED],
  // mongodb://user:password@host
  [/([a-z][a-z0-9+.-]*:\/\/)[^/\s:@]+:[^/\s@]+@/gi, `$1${REDACTED}@`],
  [/((?:pass(?:word|wd|code|phrase)?|secret|token|otp|api[_-]?key|private[_-]?key|credentials?|client[_-]?secret|access[_-]?key|signature|session[_-]?id)["']?\s*[:=]\s*)(?:"[^"]*"|'[^']*'|[^\s&,;})\]]+)/gi, `$1${REDACTED}`],
];
const EMAIL = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi;
/** Ten digits, spaced or not, with or without the country. Thirteen in a row are a time in milliseconds. */
const PHONE = /(?<![\w./+-]|\d:)\+?\d(?:[\s-]?\d){9,12}(?![\w/-]|:\d|\.\d)/g;
const QUERY = /(\/[^\s"'?<>]*)\?[^\s"'<>)]*/g;
const IP4 = /(?<![\d.])(?:(?:25[0-5]|2[0-4]\d|1?\d?\d)\.){3}(?:25[0-5]|2[0-4]\d|1?\d?\d)(?![\d.])/g;
const IP6 = /(?<![\w:.])[0-9a-f:]{6,39}(?![\w:])/gi;
/** Colons alone are also times and lists: an address has a gap in it, or all eight parts. */
const isIp6 = (text: string) => /^[0-9a-f:]+$/i.test(text) && (text.includes('::') || text.split(':').length === 8);

export interface RedactOptions {
  /** The viewer holds "View Sensitive": IP addresses and user ids stay. */
  sensitive?: boolean;
  max?: number;
}

export const maskIp = (ip: string): string => (ip.includes(':') ? `${ip.split(':')[0]}:${MASKED}` : ip.replace(/^(\d+)\..*$/, `$1.${MASKED}`));

/** Text safe to show: secrets, addresses' queries, emails and phone numbers out, then IPs masked. */
export function redactText(input: string, { sensitive = false, max = 8000 }: RedactOptions = {}): string {
  // Cut first, so that a very long line cannot keep the patterns busy; a little spare hides a secret at the cut.
  let text = input.length > max + 200 ? input.slice(0, max + 200) : input;
  for (const [pattern, to] of SECRETS) text = text.replace(pattern, to);
  text = text.replace(QUERY, `$1?${MASKED}`).replace(EMAIL, MASKED).replace(PHONE, (found) => (/^\d{13}$/.test(found) ? found : MASKED));
  if (!sensitive) text = text.replace(IP4, maskIp).replace(IP6, (found) => (isIp6(found) ? maskIp(found) : found));
  return text.length > max ? `${text.slice(0, max)}…` : text;
}

const WHO = /^(?:user_?id|uid|user_?name|employee_?(?:id|name|no|code)|principal_?email|caller_?ip|remote_?ip|ip_?address|ip|actor_?(?:id|name)?|display_?name|full_?name|name_?of_?employee)$/i;
const CONTACT = /(?:e_?mail|phone|mobile|whatsapp|contact)(?:_?(?:no|num|number|id|address))?$/i;
const BODY = /^(?:request_?body|response_?body|body|raw_?body|headers|request_?headers|response_?headers)$/i;

/** A structured log line, field by field. Depth, width and length are bounded. */
export function redactValue(value: unknown, options: RedactOptions = {}, depth = 0): unknown {
  if (typeof value === 'string') return redactText(value, { max: 4000, ...options });
  if (value === null || typeof value === 'number' || typeof value === 'boolean') return value;
  if (typeof value !== 'object') return undefined;
  if (depth > 7) return '[more]';
  if (Array.isArray(value)) return value.slice(0, 100).map((item) => redactValue(item, options, depth + 1));
  const out: Record<string, unknown> = {};
  for (const [key, raw] of Object.entries(value).slice(0, 150)) {
    const name = key.replace(/[^A-Za-z0-9_]/g, '');
    // A map can be keyed by an address or a number.
    out[redactText(key, { ...options, max: 200 })] =
      isSecretKey(name) || BODY.test(name)
        ? REDACTED
        : CONTACT.test(name) || (WHO.test(name) && !options.sensitive)
          ? raw === null || raw === '' ? raw : MASKED
          : redactValue(raw, options, depth + 1);
  }
  return out;
}

/* ── errors ──────────────────────────────────────────────────────────────────────────────────── */

/** The same fault for two records reads the same: ids, numbers, dates and quoted values become marks. */
export const normalMessage = (message: string): string =>
  redactText(message, { max: 600 })
    .replace(/\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi, '<id>')
    .replace(/\d{4}-\d{2}-\d{2}(?:T[\d:.]+Z?)?/g, '<date>')
    .replace(/(["'`])(?:(?!\1).){1,200}\1/g, '<value>')
    .replace(/\b(?=\w*\d)(?=\w*[a-z])\w{12,}\b/gi, '<id>')
    .replace(/\b0x[0-9a-f]+\b/gi, '<n>')
    .replace(/\d+(?:\.\d+)?/g, '<n>')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 300);

/** At most `max` frames, without the folders of the machine or line numbers of the bundle's query. */
export const cleanStack = (stack: string | undefined, max = 15): string[] =>
  (stack ?? '')
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line.startsWith('at '))
    .slice(0, max)
    .map((line) => redactText(line.replace(/(?:file:\/\/)?(?:\/|[A-Z]:\\)[^\s()]*?[\\/](\.next|node_modules|src)[\\/]/gi, '$1/'), { max: 240 }));

/** What makes two errors the same: kind, normalised message and route. */
export const fingerprintOf = (type: string, message: string, route: string): string => shortHash(`${type}|${normalMessage(message)}|${route}`);
