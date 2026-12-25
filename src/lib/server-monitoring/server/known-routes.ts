/**
 * The app's own routes, from the list the build leaves beside the server. Read once. A development
 * server has only the routes opened so far in that list, so there the address itself is generalised.
 *
 * No 'server-only' here or in ./instrument: `src/instrumentation.ts` loads them outside React.
 */

import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { createMatcher, routeOfFile, type RouteMatcher } from '../app/route-match';

let matcher: RouteMatcher | null | undefined;

export function knownRoutes(): RouteMatcher | null {
  if (matcher !== undefined) return matcher;
  matcher = null;
  if (process.env.NODE_ENV !== 'production') return matcher;
  try {
    const list = JSON.parse(readFileSync(join(/* turbopackIgnore: true */ process.cwd(), '.next', 'server', 'app-paths-manifest.json'), 'utf8')) as Record<string, string>;
    const routes = Object.keys(list).map(routeOfFile).filter((route) => route !== null);
    // A list too short to be the app's is worse than none: every address would be "no such page".
    if (routes.length > 50) matcher = createMatcher(routes);
  } catch {
    // Not where it is expected: addresses are generalised instead.
  }
  return matcher;
}
/** Tests put their own list in. */
export const setKnownRoutes = (routes: string[] | null): void => {
  matcher = routes ? createMatcher(routes) : null;
};
