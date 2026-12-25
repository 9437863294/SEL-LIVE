/**
 * Which module of SEL Live a route belongs to. Worked out from the app's own module list
 * (`activity-modules.ts` and the audit registry), so a new module joins with its first entry there;
 * one nobody registered is named after its address, so it still shows.
 */

import { ACTIVITY_MODULES as M } from '../../activity-modules.ts';
import { buildAuditModules } from '../../audit/audit-registry.ts';

export const SHARED = 'Shared services';
export const SIGN_IN = 'Sign-in';
export const HOME = 'Home';

/** Addresses, below /api or not, whose first part is not the module's own. */
const BY_FIRST_PART: Record<string, string> = {
  access: M.USER_MANAGEMENT,
  'create-user': M.USER_MANAGEMENT,
  'send-password-reset-email': SIGN_IN,
  'send-welcome-email': M.USER_MANAGEMENT,
  'verify-recaptcha': SIGN_IN,
  session: SIGN_IN,
  login: SIGN_IN,
  auth: SIGN_IN,
  'driver-login': SIGN_IN,
  appearance: M.SETTINGS,
  'company-profile': M.SETTINGS,
  profile: M.SETTINGS,
  chat: M.CHAT_SYSTEM,
  greythr: M.EMPLOYEE,
  sas: M.SITE_ACCOUNT_STATEMENT,
  rfq: M.PROCUREMENT,
  hotel: M.HOTEL_MANAGEMENT,
  careers: M.HR_RECRUITMENT,
  screening: M.HR_RECRUITMENT,
  offer: M.HR_RECRUITMENT,
  documents: M.HR_RECRUITMENT,
  'mail-hub': M.MAIL_HUB,
  fleet: M.VEHICLE_MANAGEMENT,
  'location-tracking': M.VEHICLE_MANAGEMENT,
  inventory: M.STORE_STOCK,
  'lc-management': M.LETTER_OF_CREDIT,
  'lc-module': M.LETTER_OF_CREDIT,
  'site-fund-requisition-2': M.SITE_FUND_REQUISITION,
  'application-update-status': 'Application Update Status',
  'generate-upload-url': SHARED,
  maps: SHARED,
  notifications: SHARED,
  workflow: SHARED,
  'test-mail': SHARED,
  'reporting-copy': SHARED,
};

const byRoute = buildAuditModules()
  .filter((item) => item.route)
  .map((item) => ({ route: item.route!, name: item.name }))
  .sort((a, b) => b.route.length - a.route.length);

export function moduleOf(route: string): string {
  if (route.startsWith('(')) return SHARED;
  const path = route.replace(/^\/api(?=\/)/, '') || '/';
  if (path === '/') return HOME;
  const own = byRoute.find((item) => path === item.route || path.startsWith(`${item.route}/`));
  if (own) return own.name;
  const first = path.split('/')[1] ?? '';
  if (BY_FIRST_PART[first]) return BY_FIRST_PART[first];
  if (!/^[a-z][a-z-]*$/.test(first)) return SHARED;
  return first.replace(/(^|-)([a-z])/g, (_, dash: string, letter: string) => `${dash ? ' ' : ''}${letter.toUpperCase()}`);
}

/** What addresses of a module begin with, for searching the log by module. */
export const pathsOf = (module: string): string[] => {
  const own = byRoute.filter((item) => item.name === module).flatMap((item) => [item.route, `/api${item.route}`]);
  const first = Object.entries(BY_FIRST_PART).filter(([, name]) => name === module).flatMap(([part]) => [`/${part}`, `/api/${part}`]);
  return [...new Set([...own, ...first, ...(module === HOME ? ['/'] : [])])];
};
export const moduleNames = (): string[] => [...new Set([...byRoute.map((item) => item.name), ...Object.values(BY_FIRST_PART), HOME])].sort((a, b) => a.localeCompare(b));
