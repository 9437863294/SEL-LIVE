/**
 * The module registry of the Application Update Status module.
 *
 * Built from what the application already declares, so a new module joins without anybody
 * editing this file:
 *
 *   - `ACTIVITY_MODULES` — the names modules log under, with their routes (`activity-modules.ts`);
 *   - the permission catalogue's top-level modules (`permissions.ts`), which is how somebody is
 *     allowed into a module at all;
 *   - names the log itself holds that neither list knows (`auditModuleFor` makes one up on the
 *     spot, and the Coverage page flags it as unregistered).
 *
 * The one hand-kept table is `PERMISSION_MODULE`: where a module logs under one name and is
 * permitted under another ("Letter of Credit" vs "Letter of Credit Management").
 */

import { ACTIVITY_MODULES, canonicalModuleName, moduleRoute } from '../activity-modules.ts';

export interface AuditModuleDef {
  /** URL-safe id: "vehicle-management". */
  id: string;
  /** The canonical name events are stored under. */
  name: string;
  /** The permission-catalogue module that opens it, for "View Module Activities" and the icon. */
  permissionModule: string;
  /** The module's own route, for linking out and naming its pages. */
  route: string | null;
  /** False for a name seen only in the log. */
  registered: boolean;
}

/** Logged name → permission module, where they differ. */
const PERMISSION_MODULE: Record<string, string> = {
  [ACTIVITY_MODULES.BANK_GUARANTEE]: 'Bank Guarantee Management',
  [ACTIVITY_MODULES.LETTER_OF_CREDIT]: 'Letter of Credit Management',
  [ACTIVITY_MODULES.SITE_FUND_REQUISITION]: 'Site Fund Requisition 2',
  [ACTIVITY_MODULES.USER_MANAGEMENT]: 'Settings',
  [ACTIVITY_MODULES.PROCUREMENT]: 'Vendor Management',
  'Session Management': 'Settings',
};

/** Modules that log under a name `ACTIVITY_MODULES` does not list. */
const EXTRA_MODULES: Array<{ name: string; route: string | null; permissionModule?: string }> = [
  { name: 'Tour, Travel & Expense', route: '/tour-travel' },
  { name: 'Master Drawing List', route: '/master-drawing-list' },
  { name: 'Site Fund Request', route: '/site-fund-request' },
  { name: 'Office Hub', route: '/office-hub' },
  { name: 'Mail Hub', route: '/mail' },
  { name: 'Session Management', route: '/settings/session-management', permissionModule: 'Settings' },
];

/** Permission-catalogue modules that are not places where records change. */
const NOT_A_MODULE = new Set(['Module Hub', 'Site Fund Requisition', 'Application Update Status', 'Project Dashboard']);

export const moduleSlug = (name: string): string =>
  name
    .toLowerCase()
    .replace(/&/g, ' ')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '') || 'unknown';

const define = (name: string, route: string | null, permissionModule?: string): AuditModuleDef => ({
  id: moduleSlug(name),
  name,
  permissionModule: permissionModule ?? PERMISSION_MODULE[name] ?? name,
  route,
  registered: true,
});

/**
 * Every registered module. `permissionModuleNames` is the catalogue's top-level keys; passed in
 * rather than imported so this file stays free of the catalogue's weight in tests.
 */
export function buildAuditModules(permissionModuleNames: readonly string[] = []): AuditModuleDef[] {
  const byName = new Map<string, AuditModuleDef>();
  for (const name of Object.values(ACTIVITY_MODULES)) byName.set(name, define(name, moduleRoute(name)));
  for (const extra of EXTRA_MODULES) {
    // An extra entry also supplies the route a listed module has none for (Office Hub, Mail Hub).
    const listed = byName.get(extra.name);
    if (!listed || !listed.route) byName.set(extra.name, define(extra.name, extra.route ?? listed?.route ?? null, extra.permissionModule));
  }
  // A catalogue module already covered under its logged name ("Letter of Credit Management" is
  // "Letter of Credit") is not added twice.
  const covered = new Set([...byName.values()].map((def) => def.permissionModule));
  for (const name of permissionModuleNames) {
    if (NOT_A_MODULE.has(name) || byName.has(name) || covered.has(name)) continue;
    byName.set(name, define(name, null));
  }
  return [...byName.values()].sort((a, b) => a.name.localeCompare(b.name));
}

/** The registry entry for a stored module name, made up for a name it does not know. */
export function auditModuleFor(stored: string | null | undefined, modules: readonly AuditModuleDef[]): AuditModuleDef {
  const name = canonicalModuleName(stored);
  const known = modules.find((def) => def.name === name);
  if (known) return known;
  return { id: moduleSlug(name), name, permissionModule: PERMISSION_MODULE[name] ?? name, route: moduleRoute(name), registered: false };
}

/** A module by its URL id, among the registry and the names seen in the data. */
export function auditModuleById(
  id: string,
  modules: readonly AuditModuleDef[],
  seenNames: readonly string[] = [],
): AuditModuleDef | null {
  const known = modules.find((def) => def.id === id);
  if (known) return known;
  const seen = seenNames.find((name) => moduleSlug(canonicalModuleName(name)) === id);
  return seen ? auditModuleFor(seen, modules) : null;
}

/** Every stored spelling of a module, for a Firestore `in` filter: the name and its old aliases. */
export function storedNamesOf(name: string, aliases: Record<string, string>): string[] {
  const names = new Set([name]);
  for (const [alias, canonical] of Object.entries(aliases)) if (canonical === name) names.add(alias);
  return [...names];
}
