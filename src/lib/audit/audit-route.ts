/**
 * Pages, as the audit trail groups them.
 *
 * An event records the address it happened on (`pagePath`, "/vehicle-management/vehicles/
 * k3J9…/edit"). Grouping by that would make every record its own page, so the event also stores
 * the route with record ids replaced (`pageRoute`, "/vehicle-management/vehicles/[id]/edit"), and
 * the page-wise views count by route.
 *
 * Telling an id from a page name is a judgement on one path segment. Page names in this app are
 * lowercase words joined by hyphens ("tower-progress", "site-targets"); ids are Firestore's
 * 20-character auto ids, UUIDs, numbers, emails, or document numbers such as "SAS-2026-00125".
 */

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const PAGE_WORDS = /^[a-z]+(?:-[a-z0-9]+)*$/;

/** Whether one path segment is a record id rather than a page name. */
export function isIdSegment(segment: string): boolean {
  if (!segment) return false;
  if (segment.startsWith('[') && segment.endsWith(']')) return true;
  if (UUID.test(segment)) return true;
  if (/^\d+$/.test(segment)) return true;
  if (segment.includes('@') || segment.includes('%')) return true;
  if ((segment.match(/\d/g) ?? []).length >= 3) return true;
  // Hyphenated lowercase words, a short number allowed: "site-fund-requisition-2".
  if (PAGE_WORDS.test(segment)) return false;
  // Mixed case or digits in a long token: an auto id or an encoded key.
  if (segment.length >= 12 && /[A-Z]/.test(segment) && /[a-z]/.test(segment)) return true;
  if (segment.length >= 16 && /\d/.test(segment)) return true;
  if (/[A-Z]/.test(segment) && /\d/.test(segment)) return true;
  return !PAGE_WORDS.test(segment) && /\d/.test(segment);
}

/** The address without query, hash or trailing slash. */
export function cleanPath(pathname: string | null | undefined): string {
  if (!pathname) return '';
  let path = String(pathname).split('#')[0].split('?')[0].trim();
  if (!path.startsWith('/')) path = `/${path}`;
  if (path.length > 1) path = path.replace(/\/+$/, '');
  return path.slice(0, 300);
}

/** The route an address belongs to: record ids replaced by `[id]`. */
export function normalizeRoute(pathname: string | null | undefined): string {
  const path = cleanPath(pathname);
  if (!path) return '';
  const segments = path.split('/').filter(Boolean).map((segment) => {
    let decoded = segment;
    try {
      decoded = decodeURIComponent(segment);
    } catch {
      // Keep the raw segment.
    }
    return isIdSegment(decoded) ? '[id]' : decoded.toLowerCase();
  });
  return `/${segments.join('/')}`;
}

const humanize = (segment: string): string => {
  const text = segment.replace(/[-_]+/g, ' ').trim();
  return text ? text[0].toUpperCase() + text.slice(1) : segment;
};

/**
 * A page's name from its route: "Vehicles › Edit" for "/vehicle-management/vehicles/[id]/edit"
 * under the module root "/vehicle-management". The module's own root is its "Dashboard".
 */
export function pageLabel(route: string | null | undefined, moduleRoot?: string | null): string {
  if (!route) return 'Page not recorded';
  let rest = route;
  if (moduleRoot && (route === moduleRoot || route.startsWith(`${moduleRoot}/`))) rest = route.slice(moduleRoot.length);
  const segments = rest.split('/').filter(Boolean);
  if (!segments.length) return moduleRoot ? 'Dashboard' : 'Home';
  const named = segments.filter((segment) => segment !== '[id]').map(humanize);
  if (!named.length) return 'Record';
  const label = named.join(' › ');
  return segments[segments.length - 1] === '[id]' ? `${label} › Record` : label;
}
