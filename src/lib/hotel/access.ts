/**
 * Who may do what, at which hotel.
 *
 * Two ways in, added together:
 *
 * 1. **Role permissions** (Settings › Access Management, the `Hotel Management` tree) say *what* a
 *    person may do. They reach every hotel only with `Properties · View All Hotels`; otherwise they
 *    apply at the hotels the person is a member of.
 * 2. **Hotel team** (Properties › Team) puts a person at one hotel with a hotel role — Storekeeper,
 *    Technician… What each hotel role may do is set on Settings › Hotel roles. That assignment is the
 *    authority: no matching ERP permission is needed on top.
 *
 * The browser uses the same answers to hide what would be refused; the server decides.
 */

import { hasPermission, type PermissionSubject } from '../access-control';
import { HOTEL_MODULE, type HotelRole } from './types';

/** action key → [resource under the module, action], label. The registry in permissions.ts mirrors it. */
export const HOTEL_ACTIONS = {
  'dashboard.view': ['Dashboard', 'View', 'See the dashboard'],
  'properties.view': ['Properties', 'View', 'See hotels, rooms and locations'],
  'properties.create': ['Properties', 'Create', 'Add hotels'],
  'properties.edit': ['Properties', 'Edit', 'Edit hotels, rooms, locations and block rooms'],
  'properties.team': ['Properties', 'Manage Team', 'Choose who works at a hotel'],
  'properties.budget': ['Properties', 'Manage Budget', 'Set maintenance budgets'],
  'assets.view': ['Assets', 'View', 'See assets'],
  'assets.create': ['Assets', 'Create', 'Register and import assets'],
  'assets.edit': ['Assets', 'Edit', 'Edit assets'],
  'assets.export': ['Assets', 'Export', 'Export the asset register'],
  'transfers.view': ['Asset Transfers', 'View', 'See asset transfers'],
  'transfers.create': ['Asset Transfers', 'Transfer Assets', 'Request asset transfers'],
  'transfers.approve': ['Asset Transfers', 'Approve', 'Approve asset transfers'],
  'transfers.dispatch': ['Asset Transfers', 'Dispatch', 'Dispatch assets'],
  'transfers.receive': ['Asset Transfers', 'Receive', 'Confirm assets received'],
  'stock.view': ['Inventory', 'View', 'See stock'],
  'stock.edit': ['Inventory', 'Edit', 'Add and edit stock items'],
  'stock.request': ['Inventory', 'Create', 'Raise material and purchase requisitions'],
  'stock.receive': ['Inventory', 'Receive Stock', 'Receive stock'],
  'stock.issue': ['Inventory', 'Issue Stock', 'Issue, reserve and dispatch stock'],
  'stock.adjust': ['Inventory', 'Adjust Stock', 'Enter opening stock, adjustments, damage and reversals'],
  'stock.approve': ['Inventory', 'Approve', 'Approve requisitions, stock transfers and adjustments'],
  'repairs.view': ['Repairs', 'View', 'See complaints and repairs'],
  'repairs.create': ['Repairs', 'Create', 'Raise complaints'],
  'repairs.edit': ['Repairs', 'Edit', 'Work on repairs assigned to others'],
  'repairs.assign': ['Repairs', 'Assign', 'Assign technicians'],
  'repairs.approve': ['Repairs', 'Approve', 'Approve repair estimates'],
  'repairs.close': ['Repairs', 'Close Repairs', 'Verify, close, reopen and cancel repairs'],
  'maintenance.view': ['Maintenance', 'View', 'See preventive maintenance'],
  'maintenance.edit': ['Maintenance', 'Edit', 'Set up schedules and assign tasks'],
  'maintenance.perform': ['Maintenance', 'Perform', 'Record any maintenance task'],
  'maintenance.verify': ['Maintenance', 'Verify', 'Verify completed maintenance'],
  'contracts.view': ['Warranty & AMC', 'View', 'See warranties and AMCs'],
  'contracts.edit': ['Warranty & AMC', 'Edit', 'Add, edit and renew AMCs and warranty claims'],
  'vendors.view': ['Service Vendors', 'View', 'See service vendors'],
  'vendors.edit': ['Service Vendors', 'Edit', 'Add and edit service vendors'],
  'verification.view': ['Verification', 'View', 'See physical verification'],
  'verification.perform': ['Verification', 'Verify Assets', 'Start and carry out verification'],
  'verification.approve': ['Verification', 'Approve', 'Approve verification corrections'],
  'disposal.view': ['Disposal', 'View', 'See disposals'],
  'disposal.create': ['Disposal', 'Create', 'Request disposal or replacement'],
  'disposal.approve': ['Disposal', 'Authorize Disposal', 'Authorise disposals'],
  'reports.view': ['Reports', 'View', 'See reports'],
  'reports.export': ['Reports', 'Export', 'Export reports'],
  'settings.view': ['Settings', 'View', 'See the module settings'],
  'settings.edit': ['Settings', 'Edit', 'Change the module settings and categories'],
} as const satisfies Record<string, readonly [string, string, string]>;

export type HotelAction = keyof typeof HOTEL_ACTIONS;
export const HOTEL_ACTION_KEYS = Object.keys(HOTEL_ACTIONS) as HotelAction[];
export const isHotelAction = (value: string): value is HotelAction => Object.hasOwn(HOTEL_ACTIONS, value);

/** The `Hotel Management` entry of the permission registry, built from the same table. */
export function hotelPermissionTree(): Record<string, string[]> {
  const tree: Record<string, string[]> = { 'View Module': [] };
  for (const [resource, action] of Object.values(HOTEL_ACTIONS)) (tree[resource] ??= []).push(action);
  tree.Properties.push('View All Hotels');
  return tree;
}

const views = HOTEL_ACTION_KEYS.filter((key) => key.endsWith('.view') && key !== 'settings.view');
const everything = HOTEL_ACTION_KEYS;
const except = (...keys: HotelAction[]) => everything.filter((key) => !keys.includes(key));

/** What each hotel role may do until Settings › Hotel roles says otherwise. */
export const DEFAULT_ROLE_ACTIONS: Record<HotelRole, HotelAction[]> = {
  'Super Admin': everything,
  Director: except('settings.edit'),
  'Group Hotel Manager': except('settings.edit', 'properties.create'),
  'Hotel General Manager': except('settings.edit', 'settings.view', 'properties.create'),
  Storekeeper: ['dashboard.view', 'properties.view', 'assets.view', 'transfers.view', 'transfers.create', 'transfers.dispatch', 'transfers.receive', 'stock.view', 'stock.edit', 'stock.request', 'stock.receive', 'stock.issue', 'stock.adjust', 'repairs.view', 'repairs.create', 'vendors.view', 'verification.view', 'verification.perform', 'reports.view', 'reports.export'],
  'Maintenance Manager': [...views, 'assets.create', 'assets.edit', 'transfers.create', 'transfers.dispatch', 'transfers.receive', 'stock.request', 'repairs.create', 'repairs.edit', 'repairs.assign', 'repairs.close', 'maintenance.edit', 'maintenance.perform', 'maintenance.verify', 'contracts.edit', 'vendors.edit', 'verification.perform', 'disposal.create', 'properties.edit', 'reports.export'],
  Technician: ['properties.view', 'assets.view', 'stock.view', 'stock.request', 'repairs.view', 'repairs.create', 'maintenance.view', 'transfers.view', 'transfers.create'],
  'Housekeeping Staff': ['properties.view', 'assets.view', 'repairs.view', 'repairs.create', 'stock.view', 'stock.request', 'verification.view', 'verification.perform'],
  'Procurement User': ['dashboard.view', 'properties.view', 'assets.view', 'stock.view', 'stock.edit', 'stock.request', 'stock.receive', 'contracts.view', 'contracts.edit', 'vendors.view', 'vendors.edit', 'repairs.view', 'reports.view', 'reports.export'],
  'Finance User': [...views, 'properties.budget', 'reports.export'],
  Auditor: [...views, 'verification.perform', 'reports.export', 'assets.export'],
};

export interface HotelRights {
  /** ERP permissions held, whatever the hotel. */
  granted: HotelAction[];
  allHotels: boolean;
  moduleAccess: boolean;
  /** hotel id → every action the person may take there. */
  byHotel: Record<string, HotelAction[]>;
}

export function resolveHotelRights(
  subject: PermissionSubject,
  userId: string,
  hotels: readonly { id: string; members?: readonly { userId: string; role: HotelRole }[] }[],
  roleActions: Record<HotelRole, HotelAction[]>,
): HotelRights {
  const granted = HOTEL_ACTION_KEYS.filter((key) => hasPermission(subject, `${HOTEL_MODULE}.${HOTEL_ACTIONS[key][0]}`, HOTEL_ACTIONS[key][1]));
  const allHotels = hasPermission(subject, `${HOTEL_MODULE}.Properties`, 'View All Hotels');
  const byHotel: Record<string, HotelAction[]> = {};
  for (const hotel of hotels) {
    const roles = (hotel.members ?? []).filter((member) => member.userId === userId).map((member) => member.role);
    if (!allHotels && !roles.length) continue;
    byHotel[hotel.id] = [...new Set([...granted, ...roles.flatMap((role) => roleActions[role] ?? [])])];
  }
  const member = hotels.some((hotel) => hotel.members?.some((entry) => entry.userId === userId));
  return { granted, allHotels, moduleAccess: member || hasPermission(subject, HOTEL_MODULE, 'View Module'), byHotel };
}

/** May they do this at this hotel — or, with no hotel, anywhere at all? */
export function rightsAllow(rights: HotelRights, action: HotelAction, hotelId?: string | null): boolean {
  if (hotelId) return rights.byHotel[hotelId]?.includes(action) ?? false;
  // Company-wide masters (categories, settings) belong to no hotel: the ERP permission, or a hotel
  // role that carries it, is enough.
  return rights.granted.includes(action) || Object.values(rights.byHotel).some((actions) => actions.includes(action));
}
