/**
 * What a request was, without who or which record it was about.
 *
 * `/expenses/12345?token=…` becomes `/expenses/[id]`: the app's own route definitions decide, so the
 * name shown is the name of the file that answered. An address no route answers is one entry for all
 * of them, so a scanner trying thousands of addresses adds one line and not thousands.
 */

export type RequestKind = 'page' | 'navigation' | 'api' | 'background' | 'asset' | 'health';
export const KIND_LABELS: Record<RequestKind, string> = { page: 'Page', navigation: 'In-app navigation', api: 'API', background: 'Background', asset: 'File', health: 'Health check' };

export const UNMATCHED = '(no such page)';
export const FILES = '(files)';
/** Where the browsers' own figures arrive. Never measured itself, or measuring would feed itself. */
export const VITALS_PATH = '/api/server-monitoring/vitals';

interface Node {
  next: Map<string, Node>;
  one: Node | null;
  /** Route ending here, and routes swallowing the rest of the address. */
  end: string | null;
  rest: string | null;
  optionalRest: string | null;
}
const node = (): Node => ({ next: new Map(), one: null, end: null, rest: null, optionalRest: null });

/** "/(protected)/hr/@panel/[id]/page" → "/hr/[id]". Null for what is no address of its own. */
export function routeOfFile(file: string): string | null {
  const match = /^(.*)\/(page|route)$/.exec(file);
  if (!match || /\/_|\(\.{1,3}\)/.test(match[1])) return null;
  const parts = match[1].split('/').filter((part) => part && !/^\(.*\)$/.test(part) && !part.startsWith('@'));
  return `/${parts.join('/')}`;
}

export type RouteMatcher = (path: string) => string | null;

export function createMatcher(routes: Iterable<string>): RouteMatcher {
  const root = node();
  for (const route of routes) {
    let at = root;
    let open = true;
    for (const part of route.split('/').filter(Boolean)) {
      if (part.startsWith('[[...')) {
        at.optionalRest = route;
        open = false;
      } else if (part.startsWith('[...')) {
        at.rest = route;
        open = false;
      } else if (part.startsWith('[')) at = at.one ??= node();
      else {
        if (!at.next.has(part)) at.next.set(part, node());
        at = at.next.get(part)!;
      }
      if (!open) break;
    }
    if (open) at.end = route;
  }
  const find = (at: Node, parts: string[], i: number): string | null => {
    if (i === parts.length) return at.end ?? at.optionalRest;
    const fixed = at.next.get(parts[i]);
    return (fixed && find(fixed, parts, i + 1)) ?? (at.one && find(at.one, parts, i + 1)) ?? at.rest ?? at.optionalRest;
  };
  return (path) => find(root, path.split('/').filter(Boolean), 0);
}

/** The address alone: no host, query, fragment or trailing slash. */
export function pathOf(address: string): string {
  const path = address.replace(/^[a-z][a-z0-9+.-]*:\/\/[^/?#]*/i, '').replace(/[?#][\s\S]*$/, '').replace(/\/{2,}/g, '/');
  let plain = path;
  try {
    plain = decodeURIComponent(path);
  } catch {
    // A broken escape: matched as it was sent.
  }
  return plain.length > 1 ? plain.replace(/\/+$/, '') || '/' : plain || '/';
}

const WORD = /^[a-z][a-z-]{0,39}$/;
/** Without the route definitions: words stay, anything that could name a record becomes [id]. */
const guess = (path: string): string =>
  `/${path
    .split('/')
    .filter(Boolean)
    .slice(0, 8)
    .map((part) => (WORD.test(part) ? part : '[id]'))
    .join('/')}`;

export const routeOf = (address: string, match: RouteMatcher | null): string => {
  const path = pathOf(address);
  return match ? (match(path) ?? UNMATCHED) : guess(path);
};

const FILE = /\.(?:js|mjs|css|map|png|jpe?g|gif|svg|ico|webp|avif|woff2?|ttf|txt|xml|json|webmanifest|apk|mp3|mp4|pdf)$/i;

export function kindOf(address: string, agent = ''): RequestKind {
  const path = pathOf(address);
  if (/GoogleHC|GoogleStackdriverMonitoring-UptimeChecks/i.test(agent) || /^\/(?:_?health(?:z|check)?|readyz|livez)$/.test(path)) return 'health';
  if (path === VITALS_PATH) return 'background';
  if (path.startsWith('/api/')) return /\/cron(?:\/|$)/.test(path) || /Google-Cloud-Scheduler/i.test(agent) ? 'background' : 'api';
  if (path.startsWith('/_next/') || FILE.test(path)) return 'asset';
  return /[?&]_rsc(?:=|&|$)/.test(address) ? 'navigation' : 'page';
}
