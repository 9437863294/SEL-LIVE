/**
 * Hotel Management — the stored shapes, statuses and small shared helpers.
 *
 * Every collection here is server-only: the browser reads and writes through /api/hotel, where the
 * caller's rights at the record's hotel are checked (docs/hotel-management.md). Nothing is ever hard
 * deleted: masters are switched off, assets are retired or disposed, stock movements are reversed.
 */

export const HOTEL_MODULE = 'Hotel Management';
export const HOTEL_STORAGE_PREFIX = 'hotel';

export const HOTEL_COLLECTIONS = {
  properties: 'hotelProperties',
  locations: 'hotelLocations',
  roomTypes: 'hotelRoomTypes',
  roomBlocks: 'hotelRoomBlocks',
  categories: 'hotelCategories',
  assets: 'hotelAssets',
  items: 'hotelStockItems',
  balances: 'hotelStockBalances',
  stockDocs: 'hotelStockDocuments',
  ledger: 'hotelStockLedger',
  transfers: 'hotelTransfers',
  repairs: 'hotelRepairs',
  schedules: 'hotelSchedules',
  workOrders: 'hotelWorkOrders',
  contracts: 'hotelContracts',
  claims: 'hotelWarrantyClaims',
  vendorProfiles: 'hotelVendorProfiles',
  verifications: 'hotelVerifications',
  disposals: 'hotelDisposals',
  approvals: 'hotelApprovals',
  uploads: 'hotelUploads',
  history: 'hotelHistory',
  settings: 'hotelSettings',
  counters: 'hotelCounters',
  claimsOnce: 'hotelRequestClaims',
  jobRuns: 'hotelJobRuns',
  notificationLog: 'hotelNotificationLog',
  savedViews: 'hotelSavedViews',
} as const;

/** The company-wide supplier master (Vendor Management). Hotel details sit beside it, not in a copy. */
export const VENDORS_COLLECTION = 'vendors';

export interface Stamped {
  id: string;
  organizationId: string;
  createdAt: string;
  createdById: string;
  createdByName: string;
  updatedAt: string;
  updatedById: string;
  updatedByName: string;
}

export interface FileRef { id: string; name: string; contentType: string }
export type CustomValues = Record<string, string | number | boolean | null>;

/* ── properties and locations ── */

export interface HotelMember { userId: string; userName: string; role: HotelRole }

export interface HotelProperty extends Stamped {
  code: string;
  name: string;
  active: boolean;
  city: string | null;
  state: string | null;
  address: string | null;
  gstin: string | null;
  phone: string | null;
  email: string | null;
  generalManagerId: string | null;
  costCenter: string | null;
  monthlyBudget: number | null;
  /** Month (`2026-12`) → budget, where a month differs from `monthlyBudget`. */
  budgets: Record<string, number>;
  members: HotelMember[];
  [field: string]: unknown;
}

export const LOCATION_TYPES = ['building', 'floor', 'room', 'department', 'area', 'store'] as const;
export type LocationType = (typeof LOCATION_TYPES)[number];
export const LOCATION_LABEL: Record<LocationType, string> = { building: 'Building / Block', floor: 'Floor', room: 'Room', department: 'Department', area: 'Asset location', store: 'Store' };

/** What may sit under what (null = directly under the hotel): a floor is always in a building, a room on a floor. */
export const LOCATION_PARENTS: Record<LocationType, readonly (LocationType | null)[]> = {
  building: [null],
  floor: ['building'],
  room: ['floor'],
  department: ['floor', 'building', null],
  area: ['room', 'department', 'floor', 'building', null],
  store: ['floor', 'building', 'department', null],
};

export const LOCATION_USES = ['Guest room', 'Reception', 'Restaurant', 'Kitchen', 'Banquet hall', 'Conference hall', 'Housekeeping', 'Laundry', 'Administration', 'Maintenance department', 'Central store', 'Electrical room', 'Parking area', 'Common area', 'Other'] as const;

export interface HotelLocation extends Stamped {
  hotelId: string;
  type: LocationType;
  parentId: string | null;
  name: string;
  code: string | null;
  use: string | null;
  roomTypeId: string | null;
  active: boolean;
  /** Set while a room is out of sale for maintenance. */
  blocked: { reason: string; since: string; byName: string; repairId: string | null; blockId: string } | null;
  [field: string]: unknown;
}

export interface RoomBlock extends Stamped { hotelId: string; roomId: string; roomName: string; reason: string; repairId: string | null; from: string; to: string | null; releasedByName: string | null }

export interface TemplateLine { categoryId: string; subcategory: string | null; label: string; quantity: number }
export interface RoomType extends Stamped { name: string; description: string | null; template: TemplateLine[]; active: boolean }

/* ── categories ── */

export const TRACKING_MODES = ['serialized', 'individual', 'quantity'] as const;
export type TrackingMode = (typeof TRACKING_MODES)[number];
export const TRACKING_LABEL: Record<TrackingMode, string> = { serialized: 'Individually tracked, with serial number', individual: 'Individually tracked, no serial number', quantity: 'Tracked by quantity' };

export interface CustomField { key: string; label: string; type: 'text' | 'number' | 'date' | 'select' | 'bool' | 'textarea'; options?: string[]; required?: boolean }

export interface AssetCategory extends Stamped {
  name: string;
  code: string;
  tracking: TrackingMode;
  subcategories: string[];
  customFields: CustomField[];
  /** What a service or repair of this category can be ("Gas refill"); each keeps its own history. */
  serviceTypes: string[];
  usefulLifeYears: number | null;
  salvagePercent: number | null;
  active: boolean;
}

/* ── assets ── */

export const ASSET_STATUSES = ['working', 'faulty', 'under_repair', 'in_store', 'awaiting_installation', 'in_transit', 'missing', 'awaiting_disposal', 'disposed', 'retired'] as const;
export type AssetStatus = (typeof ASSET_STATUSES)[number];
export const ASSET_STATUS_LABEL: Record<AssetStatus, string> = { working: 'Working', faulty: 'Faulty', under_repair: 'Under repair', in_store: 'In store', awaiting_installation: 'Awaiting installation', in_transit: 'In transit', missing: 'Missing', awaiting_disposal: 'Awaiting disposal', disposed: 'Disposed', retired: 'Retired' };
/** Off the books: kept for audit, no longer counted as held. */
export const GONE_STATUSES: readonly AssetStatus[] = ['disposed', 'retired'];
/** Statuses a person may set by hand; the others follow from a workflow. */
export const MANUAL_ASSET_STATUSES: readonly AssetStatus[] = ['working', 'faulty', 'in_store', 'awaiting_installation', 'missing', 'retired'];

export const CONDITIONS = ['New', 'Good', 'Fair', 'Poor', 'Damaged', 'Unusable'] as const;
export type Condition = (typeof CONDITIONS)[number];

export interface HotelAsset extends Stamped {
  code: string;
  name: string;
  categoryId: string;
  subcategory: string | null;
  tracking: TrackingMode;
  hotelId: string;
  locationId: string | null;
  exactLocation: string | null;
  brand: string | null;
  model: string | null;
  serialNumber: string | null;
  serialKey: string | null;
  /** Other assets carrying the same serial number, until someone has looked. */
  serialReview: { matches: string[]; status: 'pending' | 'cleared'; note: string | null } | null;
  quantity: number;
  unit: string | null;
  purchaseDate: string | null;
  purchasePrice: number | null;
  vendorId: string | null;
  poReference: string | null;
  invoiceNumber: string | null;
  installationDate: string | null;
  warrantyProvider: string | null;
  warrantyStart: string | null;
  warrantyExpiry: string | null;
  usefulLifeYears: number | null;
  condition: Condition;
  status: AssetStatus;
  responsibleUserId: string | null;
  custom: CustomValues;
  meterHours: number | null;
  /** Workflow locks and running totals, written only by the workflows. */
  activeTransferId: string | null;
  activeDisposalId: string | null;
  openRepairIds: string[];
  atVendorId: string | null;
  repairCount: number;
  repairCost: number;
  downtimeMinutes: number;
  lastServiceDate: string | null;
  nextServiceDate: string | null;
  replacementFlag: { reason: string; at: string; byName: string } | null;
  lastVerifiedAt: string | null;
  photos: FileRef[];
  documents: FileRef[];
  invoiceFiles: FileRef[];
  [field: string]: unknown;
}

/* ── stock ── */

export interface StockItem extends Stamped {
  code: string;
  name: string;
  group: string;
  unit: string;
  minimumLevel: number;
  reorderLevel: number;
  reorderQuantity: number | null;
  standardRate: number | null;
  preferredVendorId: string | null;
  active: boolean;
  [field: string]: unknown;
}

export const STOCK_GROUPS = ['Spare parts', 'Electrical materials', 'Plumbing materials', 'AC spare parts', 'Cleaning products', 'Linen and towels', 'Toiletries', 'Maintenance tools', 'Kitchen consumables', 'General hotel supplies'] as const;

export interface StockBalance {
  id: string;
  organizationId: string;
  hotelId: string;
  storeId: string;
  itemId: string;
  opening: number;
  received: number;
  issued: number;
  returned: number;
  transferIn: number;
  transferOut: number;
  damaged: number;
  adjusted: number;
  reserved: number;
  onHand: number;
  available: number;
  averageCost: number;
  value: number;
  lastMovementAt: string;
  lastIssueAt: string | null;
  updatedAt: string;
}

export const MOVEMENT_TYPES = ['opening', 'receipt', 'issue', 'return', 'transfer_out', 'transfer_in', 'damage', 'adjust_in', 'adjust_out', 'reserve', 'release'] as const;
export type MovementType = (typeof MOVEMENT_TYPES)[number];
export const MOVEMENT_LABEL: Record<MovementType, string> = { opening: 'Opening stock', receipt: 'Receipt', issue: 'Issue', return: 'Return', transfer_out: 'Transfer out', transfer_in: 'Transfer in', damage: 'Damaged', adjust_in: 'Adjustment (+)', adjust_out: 'Adjustment (−)', reserve: 'Reserved', release: 'Reservation released' };

export interface LedgerEntry {
  id: string;
  organizationId: string;
  at: string;
  hotelId: string;
  storeId: string;
  itemId: string;
  type: MovementType;
  /** Signed change to on-hand (0 for reserve/release). */
  quantity: number;
  /** Signed change to reserved. */
  reservedChange: number;
  rate: number;
  value: number;
  balanceAfter: number;
  documentId: string;
  documentNo: string;
  repairId: string | null;
  note: string | null;
  /** The entry this one cancels. */
  reversalOf: string | null;
  byId: string;
  byName: string;
}

export const STOCK_DOC_TYPES = ['opening', 'receipt', 'issue', 'return', 'damage', 'adjustment', 'requisition', 'purchase_requisition', 'stock_transfer', 'reservation'] as const;
export type StockDocType = (typeof STOCK_DOC_TYPES)[number];
export const STOCK_DOC_LABEL: Record<StockDocType, string> = { opening: 'Opening stock', receipt: 'Goods receipt (GRN)', issue: 'Stock issue', return: 'Stock return', damage: 'Damaged stock', adjustment: 'Stock adjustment', requisition: 'Material requisition', purchase_requisition: 'Purchase requisition', stock_transfer: 'Stock transfer', reservation: 'Stock reservation' };
export const STOCK_DOC_PREFIX: Record<StockDocType, string> = { opening: 'OPN', receipt: 'GRN', issue: 'ISS', return: 'RET', damage: 'DMG', adjustment: 'ADJ', requisition: 'MRQ', purchase_requisition: 'PRQ', stock_transfer: 'STR', reservation: 'RSV' };

export type StockDocStatus = 'draft' | 'requested' | 'approved' | 'rejected' | 'ordered' | 'partially_received' | 'partially_issued' | 'dispatched' | 'discrepancy' | 'completed' | 'posted' | 'reversed' | 'released' | 'cancelled';

export interface StockLine {
  itemId: string;
  quantity: number;
  rate: number | null;
  /** Issued against a requisition, received against a purchase requisition or a transfer. */
  doneQuantity: number;
  /** Accepted as lost or damaged when a transfer's difference was settled. */
  shortQuantity: number;
  note: string | null;
}

export interface StockDocument extends Stamped {
  number: string;
  type: StockDocType;
  status: StockDocStatus;
  hotelId: string;
  storeId: string | null;
  toHotelId: string | null;
  toStoreId: string | null;
  /** Every hotel whose people may see it. */
  hotelIds: string[];
  date: string;
  lines: StockLine[];
  value: number;
  /** Issue / return / requisition: where the material goes or came from. */
  locationId: string | null;
  issuedToUserId: string | null;
  repairId: string | null;
  sourceDocId: string | null;
  sourceNumber: string | null;
  vendorId: string | null;
  poReference: string | null;
  invoiceNumber: string | null;
  invoiceAmount: number | null;
  paymentReference: string | null;
  reason: string | null;
  remarks: string | null;
  files: FileRef[];
  approvalId: string | null;
  dispatchedByName: string | null;
  dispatchedAt: string | null;
  receivedByName: string | null;
  receivedAt: string | null;
  automatic: boolean;
}

/* ── asset transfers ── */

export type TransferStatus = 'draft' | 'requested' | 'approved' | 'dispatched' | 'in_transit' | 'received' | 'discrepancy' | 'completed' | 'rejected' | 'cancelled';
export interface TransferEnd { kind: 'location' | 'vendor'; hotelId: string | null; locationId: string | null; vendorId: string | null }
export interface TransferLine { assetId: string; code: string; name: string; quantity: number; fromLocationId: string | null; conditionBefore: Condition; conditionAfter: Condition | null; received: boolean | null; receivedQuantity: number | null; note: string | null }
export interface AssetTransfer extends Stamped {
  number: string;
  status: TransferStatus;
  hotelId: string;
  hotelIds: string[];
  from: TransferEnd;
  to: TransferEnd;
  reason: string;
  lines: TransferLine[];
  photos: FileRef[];
  documents: FileRef[];
  approvalId: string | null;
  approvedByName: string | null;
  dispatchedByName: string | null;
  dispatchedAt: string | null;
  receivedByName: string | null;
  receivedAt: string | null;
  completedAt: string | null;
  discrepancyNote: string | null;
  repairId: string | null;
}

/* ── repairs ── */

export const PRIORITIES = ['Low', 'Normal', 'High', 'Urgent', 'Critical'] as const;
export type Priority = (typeof PRIORITIES)[number];

export const REPAIR_STATUSES = ['reported', 'assigned', 'inspection', 'awaiting_approval', 'awaiting_parts', 'awaiting_vendor', 'under_repair', 'testing', 'repaired', 'awaiting_verification', 'closed', 'reopened', 'beyond_repair', 'cancelled'] as const;
export type RepairStatus = (typeof REPAIR_STATUSES)[number];
export const REPAIR_STATUS_LABEL: Record<RepairStatus, string> = { reported: 'Reported', assigned: 'Assigned', inspection: 'Inspection in progress', awaiting_approval: 'Awaiting approval', awaiting_parts: 'Awaiting spare parts', awaiting_vendor: 'Awaiting vendor', under_repair: 'Under repair', testing: 'Testing', repaired: 'Repaired', awaiting_verification: 'Awaiting verification', closed: 'Closed', reopened: 'Reopened', beyond_repair: 'Beyond economical repair', cancelled: 'Cancelled' };
export const REPAIR_DONE: readonly RepairStatus[] = ['closed', 'beyond_repair', 'cancelled'];

export interface RepairPart { itemId: string; storeId: string; planned: number; issued: number; returned: number; reserved: number; cost: number }
export interface RepairCosts { labour: number; transport: number; other: number; tax: number }
export interface RepairEvent { at: string; byId: string; byName: string; action: string; from: RepairStatus | null; to: RepairStatus; note: string | null }
export interface Coverage { warranty: { until: string; provider: string | null } | null; amc: { contractId: string; number: string; until: string; vendorId: string | null } | null }

export interface HotelRepair extends Stamped {
  number: string;
  status: RepairStatus;
  hotelId: string;
  locationId: string | null;
  assetId: string | null;
  assetCode: string | null;
  equipmentName: string;
  categoryId: string | null;
  reportedAt: string;
  breakdownAt: string;
  problem: string;
  complaintCategory: string | null;
  priority: Priority;
  photos: FileRef[];
  assignedToId: string | null;
  assignedToName: string | null;
  assignedAt: string | null;
  respondedAt: string | null;
  targetAt: string;
  escalationLevel: number;
  coverage: Coverage;
  previousAssetStatus: AssetStatus | null;
  inspectionFindings: string | null;
  rootCause: string | null;
  external: boolean;
  vendorId: string | null;
  vendorSentAt: string | null;
  vendorReturnedAt: string | null;
  estimatedCost: number | null;
  approvalId: string | null;
  approvedCost: number | null;
  parts: RepairPart[];
  costs: RepairCosts;
  partsCost: number;
  totalCost: number;
  /** What the asset's lifetime totals already include, so a reopened repair adds only the rest. */
  postedCost: number;
  postedDowntime: number;
  downtimeMinutes: number;
  downSince: string | null;
  startedAt: string | null;
  completedAt: string | null;
  closedAt: string | null;
  serviceTypes: string[];
  repairWarrantyUntil: string | null;
  technicianRemarks: string | null;
  verifiedByName: string | null;
  verificationNote: string | null;
  nextServiceDate: string | null;
  beforePhotos: FileRef[];
  afterPhotos: FileRef[];
  vendorBill: FileRef[];
  vendorBillNumber: string | null;
  paymentReference: string | null;
  serviceQuality: number | null;
  reopenCount: number;
  roomBlocked: boolean;
  events: RepairEvent[];
}

/* ── preventive maintenance ── */

export const FREQUENCIES = ['Daily', 'Weekly', 'Monthly', 'Quarterly', 'Half-yearly', 'Annually', 'Custom interval', 'Operating hours'] as const;
export type Frequency = (typeof FREQUENCIES)[number];

export interface MaintenanceSchedule extends Stamped {
  name: string;
  hotelId: string;
  assetId: string | null;
  categoryId: string | null;
  frequency: Frequency;
  intervalDays: number | null;
  intervalHours: number | null;
  startDate: string;
  nextDue: string | null;
  serviceType: string | null;
  checklist: string[];
  technicianId: string | null;
  vendorId: string | null;
  estimatedCost: number | null;
  active: boolean;
  /** Hour-based schedules: asset id → meter reading at the last task. */
  lastHours: Record<string, number>;
}

export type WorkOrderStatus = 'scheduled' | 'in_progress' | 'completed' | 'verified' | 'skipped';
export interface WorkOrder extends Stamped {
  number: string;
  status: WorkOrderStatus;
  scheduleId: string;
  scheduleName: string;
  hotelId: string;
  assetId: string;
  assetCode: string;
  assetName: string;
  locationId: string | null;
  dueDate: string;
  serviceType: string | null;
  checklist: { text: string; done: boolean; note: string | null }[];
  technicianId: string | null;
  technicianName: string | null;
  vendorId: string | null;
  result: string | null;
  cost: number;
  photos: FileRef[];
  startedAt: string | null;
  completedAt: string | null;
  verifiedAt: string | null;
  verifiedByName: string | null;
  skipReason: string | null;
}

/* ── AMC and warranty ── */

export interface AmcVisit { date: string; status: 'pending' | 'completed' | 'missed'; doneOn: string | null; note: string | null }
export interface AmcContract extends Stamped {
  number: string;
  hotelId: string;
  vendorId: string;
  startDate: string;
  endDate: string;
  value: number | null;
  assetIds: string[];
  categoryIds: string[];
  visitsPerYear: number | null;
  visits: AmcVisit[];
  responseHours: number | null;
  coveredComponents: string | null;
  exclusions: string | null;
  terms: string | null;
  files: FileRef[];
  renewals: { startDate: string; endDate: string; value: number | null; at: string; byName: string }[];
  active: boolean;
  [field: string]: unknown;
}

export const CLAIM_STATUSES = ['Raised', 'Accepted', 'Rejected', 'Settled'] as const;
export interface WarrantyClaim extends Stamped { hotelId: string; assetId: string; assetCode: string; repairId: string | null; claimNumber: string | null; claimDate: string; description: string; status: (typeof CLAIM_STATUSES)[number]; outcome: string | null; files: FileRef[] }

/* ── vendors ── */

export interface VendorProfile { id: string; organizationId: string; serviceCategories: string[]; hotelIds: string[]; contractDetails: string | null; rating: number | null; quotations: { date: string; reference: string; amount: number | null; note: string | null; repairId: string | null; files: FileRef[] }[]; updatedAt: string }
export interface HotelVendor { id: string; code: string; name: string; contactPerson: string | null; phone: string | null; email: string | null; address: string | null; gstin: string | null; active: boolean; profile: VendorProfile | null }

/* ── verification ── */

export const VERIFY_RESULTS = ['found', 'damaged', 'wrong_location', 'missing', 'quantity_mismatch', 'under_repair'] as const;
export type VerifyResult = (typeof VERIFY_RESULTS)[number];
export const VERIFY_LABEL: Record<VerifyResult, string> = { found: 'Found and working', damaged: 'Found but damaged', wrong_location: 'Found at another location', missing: 'Missing', quantity_mismatch: 'Quantity mismatch', under_repair: 'Under repair' };

export interface VerifyLine { id: string; code: string; name: string; locationId: string | null; expected: number; result: VerifyResult | null; found: number | null; foundLocationId: string | null; note: string | null; byName: string | null; at: string | null }
export interface VerificationSession extends Stamped {
  number: string;
  kind: 'asset' | 'stock';
  hotelId: string;
  /** Null: the whole hotel. Otherwise a room, floor, department, building or store and all under it. */
  locationId: string | null;
  scopeName: string;
  dueDate: string | null;
  assignedToId: string | null;
  assignedToName: string | null;
  status: 'open' | 'submitted' | 'approved' | 'rejected' | 'cancelled';
  lines: VerifyLine[];
  unregistered: { description: string; locationId: string | null; note: string | null; files: FileRef[]; byName: string; at: string }[];
  approvalId: string | null;
  submittedAt: string | null;
  /** Corrections are applied in batches; how many are done. */
  applied: number;
  appliedAt: string | null;
}

/* ── disposal ── */

export const DISPOSAL_METHODS = ['Sale', 'Scrap', 'Buy-back / exchange', 'Donation', 'Written off', 'Returned to vendor'] as const;
export type DisposalStatus = 'draft' | 'requested' | 'approved' | 'rejected' | 'completed' | 'cancelled';
export interface DisposalRequest extends Stamped {
  number: string;
  status: DisposalStatus;
  kind: 'Disposal' | 'Replacement';
  hotelId: string;
  assetId: string;
  assetCode: string;
  assetName: string;
  purchaseValue: number;
  repairCost: number;
  condition: Condition;
  reason: string;
  inspectionReport: string | null;
  salvageValue: number | null;
  replacementCost: number | null;
  method: string;
  files: FileRef[];
  approvalId: string | null;
  previousStatus: AssetStatus | null;
  disposedOn: string | null;
  proceeds: number | null;
  buyer: string | null;
  paymentReference: string | null;
}

/* ── approvals ── */

export const APPROVAL_KINDS = ['repair', 'transfer', 'requisition', 'purchase_requisition', 'stock_transfer', 'adjustment', 'verification', 'disposal'] as const;
export type ApprovalKind = (typeof APPROVAL_KINDS)[number];
export const APPROVAL_LABEL: Record<ApprovalKind, string> = { repair: 'Repair estimate', transfer: 'Asset transfer', requisition: 'Material requisition', purchase_requisition: 'Purchase requisition', stock_transfer: 'Stock transfer', adjustment: 'Stock adjustment', verification: 'Physical verification', disposal: 'Disposal / replacement' };

export interface ApprovalLevel { name: string; userIds: string[]; roles: HotelRole[] }
export interface HotelApproval extends Stamped {
  kind: ApprovalKind;
  recordId: string;
  recordRef: string;
  hotelId: string;
  title: string;
  amount: number;
  levels: ApprovalLevel[];
  level: number;
  status: 'pending' | 'approved' | 'rejected' | 'cancelled';
  decisions: { level: number; levelName: string; decision: 'approved' | 'rejected'; byId: string; byName: string; at: string; note: string | null }[];
  requestedById: string;
  requestedByName: string;
}

/* ── roles at a hotel ── */

export const HOTEL_ROLES = ['Super Admin', 'Director', 'Group Hotel Manager', 'Hotel General Manager', 'Storekeeper', 'Maintenance Manager', 'Technician', 'Housekeeping Staff', 'Procurement User', 'Finance User', 'Auditor'] as const;
export type HotelRole = (typeof HOTEL_ROLES)[number];

export interface HistoryEntry {
  id: string;
  organizationId: string;
  hotelId: string | null;
  recordType: string;
  recordId: string;
  recordRef: string;
  action: string;
  changes: { field: string; from: unknown; to: unknown }[];
  reason: string | null;
  userId: string;
  userName: string;
  employeeId: string | null;
  at: string;
}

/* ── helpers ── */

export const round2 = (value: number) => Math.round((value + Number.EPSILON) * 100) / 100;
export const round3 = (value: number) => Math.round((value + Number.EPSILON) * 1000) / 1000;
export const sum = <T>(rows: readonly T[], pick: (row: T) => number | null | undefined) => rows.reduce((total, row) => total + (Number(pick(row)) || 0), 0);
export const dateKey = (iso: string) => new Date(Date.parse(iso) + 330 * 60_000).toISOString().slice(0, 10);
export const addDays = (day: string, days: number) => new Date(Date.parse(`${day}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);
export const daysBetween = (from: string, to: string) => Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);
export const minutesBetween = (from: string, to: string) => Math.max(0, Math.round((Date.parse(to) - Date.parse(from)) / 60_000));

/** Firestore refuses `undefined`; optional fields that were not given are simply left out. */
export function stripUndefined<T>(value: T): T {
  if (Array.isArray(value)) return value.map((item) => stripUndefined(item)) as T;
  if (value && typeof value === 'object' && Object.getPrototypeOf(value) === Object.prototype) {
    return Object.fromEntries(Object.entries(value).filter(([, item]) => item !== undefined).map(([key, item]) => [key, stripUndefined(item)])) as T;
  }
  return value;
}
