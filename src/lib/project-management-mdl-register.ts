/**
 * Project Management's drawing register as pure functions: every drawing as one row with the figures
 * a document controller reads (stage, whose turn it is, overdue, days in review), the filters and
 * sorting over them, paging across groups that open and close, and which copy of a drawing is the
 * one to work from.
 *
 * Nothing here writes. The stage, roll-up and overdue rules are `mdl.ts`'s, and whose turn it is
 * comes from the Master Drawing List's `ballInCourt`, so a figure never disagrees between screens.
 * "Today" is always passed in as 'YYYY-MM-DD' on the reader's own calendar.
 */

import {
  canEditMdlSubDrawing,
  computeMdlCycleAgeDays,
  earliestSubmissionDate,
  computeMdlDrawingStage,
  getLatestRevision,
  getMdlRollup,
  getMdlSubDrawings,
  groupMdlRowsByPo,
  hasOwnDrawingWork,
  holdsVendorReplacement,
  isAwaitingVendorCollection,
  isCollectedFromVendor,
  isMdlApproved,
  isMdlOverdue,
  isMdlPendingTask,
  isRevisionRejected,
  MDL_DRAWING_STAGES,
  mdlRoundPlace,
  summariseMdlRows,
  type MdlDrawing,
  type MdlDrawingStage,
  type MdlGroupablePo,
  type MdlOverallStatus,
  type MdlPoRef,
  type MdlRevision,
  type MdlRevisionRound,
  type MdlRollup,
  type MdlRow,
  type MdlSubDrawing,
  type MdlVendorCollection,
} from "./mdl.ts";
import { ballInCourt, COURT_LABEL, type CourtState, type DrawingRevision } from "./master-drawing-list/drawings.ts";
import type { CourtFilter } from "./master-drawing-list/register.ts";
import { dayNumber, isoOfDay } from "./project-management-mdl-timeline.ts";
import type { ExcelColumn } from "./report-excel.ts";

const text = (value: unknown): string => String(value ?? "").trim();
const dayOf = (iso: string): Date => new Date(`${iso}T00:00:00`);

/* ── one row per drawing ─────────────────────────────────────────────────────── */

/** The purchase orders a BOQ item is on, and who they are with. */
export interface PoPlacement {
  poNumbers: string[];
  vendorNames: string[];
  /** The newest of their dates; "" when none is dated. */
  latestPoDate?: string;
}

const NO_ORDERS: PoPlacement = { poNumbers: [], vendorNames: [], latestPoDate: "" };

/**
 * Which BOQ items are on a purchase order that has not been cancelled. Placing the order is what makes
 * the vendor owe the drawings, so this decides a drawing's stage and what the Drawing page collects.
 */
export function ordersByItem(purchaseOrders: readonly MdlGroupablePo[]): Map<string, PoPlacement> {
  const byItem = new Map<string, PoPlacement>();
  for (const po of purchaseOrders) {
    if (po.status === "Cancelled") continue;
    for (const { boqItemId } of po.items ?? []) {
      if (!boqItemId) continue;
      const placed = byItem.get(boqItemId) ?? { poNumbers: [], vendorNames: [], latestPoDate: "" };
      if (!placed.poNumbers.includes(po.poNumber)) placed.poNumbers.push(po.poNumber);
      if (po.vendorName && !placed.vendorNames.includes(po.vendorName)) placed.vendorNames.push(po.vendorName);
      if ((po.poDate ?? "") > (placed.latestPoDate ?? "")) placed.latestPoDate = po.poDate;
      byItem.set(boqItemId, placed);
    }
  }
  return byItem;
}

/** One drawing: a sub-drawing, or a BOQ item's own drawing (`sub === null`). */
export interface RegisterUnit<T extends MdlRow = MdlRow> {
  /** The item's id for its own drawing, `item:sub` for a sub-drawing. */
  id: string;
  row: T;
  sub: MdlSubDrawing | null;
  /** The sub-drawing's place under its item; -1 for the item's own drawing. */
  subIndex: number;
  /** What the figures are read from; absent while nobody has saved the item's own drawing. */
  record: MdlDrawing | MdlSubDrawing | undefined;
  slNo: string;
  /** The BOQ item. */
  item: string;
  /** The drawing's own title; "" for an item's own drawing, which has only the item's name. */
  title: string;
  scope1: string;
  scope2: string;
  category: string;
  poNumbers: string[];
  vendorNames: string[];
  /** The date of its newest order. */
  orderedOn: string;
  assigneeId: string;
  assigneeName: string;
  docNo: string;
  drawingNo: string;
  plannedStartDate: string;
  plannedEndDate: string;
  approveDate: string;
  remark: string;
  status: MdlOverallStatus;
  overdue: boolean;
  /** Days past its planned end; `null` unless it is overdue. */
  late: number | null;
  /** `null` while there is no record to have a stage. */
  stage: MdlDrawingStage | null;
  court: CourtState;
  /** "" while nothing has been sent to the client. */
  firstSubmittedOn: string;
  /** Days since then, across every round. */
  cycleAge: number | null;
  latest: MdlRevision | null;
}

/** A BOQ item on the register: rolled up, with each of its drawings. */
export interface RegisterItem<T extends MdlRow = MdlRow> {
  id: string;
  row: T;
  slNo: string;
  item: string;
  scope1: string;
  scope2: string;
  category: string;
  poNumbers: string[];
  vendorNames: string[];
  rollup: MdlRollup;
  /** Days past planned end of the drawing that is latest; `null` when none is overdue. */
  late: number | null;
  /** The day the first of its drawings went to the client; "" while none has. */
  firstSubmittedOn: string;
  cycleAge: number | null;
  /** The item's own drawing. */
  own: RegisterUnit<T>;
  /** One per sub-drawing, in the order they were added. */
  subs: RegisterUnit<T>[];
  /** The drawings that count: each sub-drawing, and the item's own when it is one. */
  units: RegisterUnit<T>[];
}

/** PM keeps a download link beside the storage path; either one means the round has its file. */
const asDrawingRevision = (revision: MdlRevision): DrawingRevision => ({
  round: revision.round,
  submissionDate: revision.submissionDate ?? "",
  status: revision.status ?? "",
  comments: revision.comments ?? "",
  commentsDate: revision.commentsDate ?? "",
  ...(revision.filePath || revision.fileUrl ? { filePath: revision.filePath || revision.fileUrl } : {}),
});

const courtOf = (record: Pick<MdlSubDrawing, "status" | "revisions"> | undefined, today: string): CourtState =>
  ballInCourt(
    { status: record?.status ?? "Pending", revisions: (record?.revisions ?? []).map(asDrawingRevision) },
    today,
  );

/** The day a drawing first went to the client; "" while it has not. A record older than that field has it in its rounds. */
export const firstSubmittedOn = (record: Pick<MdlSubDrawing, "firstSubmittedOn" | "revisions"> | undefined): string =>
  record?.firstSubmittedOn || earliestSubmissionDate(record?.revisions ?? []) || "";

function toUnit<T extends MdlRow>(
  row: T,
  sub: MdlSubDrawing | null,
  subIndex: number,
  orders: PoPlacement,
  today: string,
): RegisterUnit<T> {
  const record = sub ?? row.drawing;
  const day = dayOf(today);
  const overdue = isMdlOverdue(record, day);
  return {
    id: sub ? `${row.item.id}:${sub.id}` : row.item.id,
    row,
    sub,
    subIndex,
    record,
    slNo: text(row.item["BOQ SL No"]),
    item: text(row.item.Description),
    title: text(sub?.title),
    scope1: text(row.item["Scope 1"]),
    scope2: text(row.item["Scope 2"]),
    category: text(row.item["Category 1"]),
    poNumbers: orders.poNumbers,
    vendorNames: orders.vendorNames,
    orderedOn: orders.latestPoDate ?? "",
    assigneeId: sub?.assignedToId ?? "",
    assigneeName: text(sub?.assignedToName),
    docNo: text(record?.docNo),
    drawingNo: text(record?.drawingNo),
    plannedStartDate: record?.plannedStartDate ?? "",
    plannedEndDate: record?.plannedEndDate ?? "",
    approveDate: record?.approveDate ?? "",
    remark: text(record?.remark),
    status: record?.status ?? "Pending",
    overdue,
    late: overdue ? Math.round((day.getTime() - dayOf(record?.plannedEndDate ?? "").getTime()) / 86_400_000) : null,
    stage: record ? computeMdlDrawingStage(record, orders.poNumbers.length > 0) : null,
    court: courtOf(record, today),
    firstSubmittedOn: firstSubmittedOn(record),
    cycleAge: computeMdlCycleAgeDays({ firstSubmittedOn: firstSubmittedOn(record) }, day),
    latest: getLatestRevision(record?.revisions ?? []),
  };
}

/** Every BOQ item of the register with its drawings, in the order the rows came in. */
export function buildRegister<T extends MdlRow>(
  rows: readonly T[],
  orders: ReadonlyMap<string, PoPlacement>,
  today: string,
): RegisterItem<T>[] {
  const day = dayOf(today);
  return rows.map((row) => {
    const placed = orders.get(row.item.id) ?? NO_ORDERS;
    const own = toUnit(row, null, -1, placed, today);
    const subs = getMdlSubDrawings(row.drawing).map((sub, index) => toUnit(row, sub, index, placed, today));
    const rollup = getMdlRollup(row.drawing, day);
    const units = subs.length && !hasOwnDrawingWork(row.drawing) ? subs : [own, ...subs];
    const first = [own, ...subs].map((unit) => unit.firstSubmittedOn).filter(Boolean).sort()[0] ?? "";
    return {
      id: row.item.id,
      row,
      slNo: own.slNo,
      item: own.item,
      scope1: own.scope1,
      scope2: own.scope2,
      category: own.category,
      poNumbers: placed.poNumbers,
      vendorNames: placed.vendorNames,
      rollup,
      late: units.reduce<number | null>((most, unit) => (unit.late !== null && unit.late > (most ?? 0) ? unit.late : most), null),
      firstSubmittedOn: first,
      cycleAge: computeMdlCycleAgeDays({ firstSubmittedOn: first }, day),
      own,
      subs,
      units,
    };
  });
}

/* ── what is still to be done ────────────────────────────────────────────────── */

/** A drawing nobody has approved yet. */
export const isOpenUnit = (unit: Pick<RegisterUnit, "status">): boolean => !isMdlApproved(unit.status);

/**
 * The items with work outstanding, by `mdl.ts`'s own rule, each one once: overdue first, then by what
 * falls due soonest, and the undated last. The sidebar's count is this list's length.
 */
export function pendingItems<T extends MdlRow>(items: readonly RegisterItem<T>[]): RegisterItem<T>[] {
  const due = (entry: RegisterItem<T>) => entry.rollup.plannedEndDate || "9999-12-31";
  return items
    .filter((entry) => isMdlPendingTask(entry.row.drawing, entry.poNumbers.length > 0))
    .sort((a, b) => Number(b.rollup.overdue) - Number(a.rollup.overdue) || (due(a) < due(b) ? -1 : due(a) > due(b) ? 1 : 0));
}

/** How far ahead "due soon" looks. */
export const DUE_SOON_DAYS = 14;

/** The drawings that need somebody, by why; each list starts with the one that needs it most. */
export interface Attention<T extends MdlRow = MdlRow> {
  /** Past their planned end. */
  overdue: RegisterUnit<T>[];
  /** Submitted, and waiting for the client. */
  withClient: RegisterUnit<T>[];
  /** Back from the client, to revise and submit again. */
  withSel: RegisterUnit<T>[];
  /** Never submitted, though the planned start has passed. */
  unsent: RegisterUnit<T>[];
  /** With a submission or an approval planned for one of the next days. */
  dueSoon: { unit: RegisterUnit<T>; date: string }[];
  /** Owed by the vendor, by the Drawing page's own rule. */
  fromVendor: RegisterUnit<T>[];
  /** In from the vendor, and not submitted yet. */
  toSubmit: RegisterUnit<T>[];
}

export function attention<T extends MdlRow>(items: readonly RegisterItem<T>[], today: string): Attention<T> {
  const units = items.flatMap((entry) => entry.units);
  const horizon = isoOfDay((dayNumber(today) ?? 0) + DUE_SOON_DAYS);
  const isSoon = (date: string) => date >= today && date <= horizon;
  const longestWait = (list: RegisterUnit<T>[]) => [...list].sort((a, b) => (b.court.days ?? -1) - (a.court.days ?? -1));
  const dueSoon = units.flatMap((unit) => {
    const { court } = unit.court;
    if (court === "not_started" && isSoon(unit.plannedStartDate)) return { unit, date: unit.plannedStartDate };
    if (court !== "closed" && isSoon(unit.plannedEndDate)) return { unit, date: unit.plannedEndDate };
    return [];
  });
  return {
    overdue: units.filter((unit) => unit.late !== null).sort((a, b) => (b.late ?? 0) - (a.late ?? 0)),
    withClient: longestWait(units.filter((unit) => unit.court.court === "client")),
    withSel: longestWait(units.filter((unit) => unit.court.court === "sel")),
    unsent: sortUnits(
      units.filter((unit) => unit.court.court === "not_started" && unit.plannedStartDate && unit.plannedStartDate < today),
      "plannedStart",
      "asc",
    ),
    dueSoon: dueSoon.sort((a, b) => a.date.localeCompare(b.date)),
    fromVendor: units.filter((unit) => unit.sub && isAwaitingVendorCollection(unit.sub, unit.poNumbers.length > 0)),
    toSubmit: units.filter((unit) => unit.sub && unit.stage === "Ready for Review"),
  };
}

/** The vendor's side of the register: the sub-drawings of items on a live purchase order. */
export interface VendorDrawings<T extends MdlRow = MdlRow> {
  /** All of them, in the register's order, with those approved before their copy was ever recorded. */
  all: RegisterUnit<T>[];
  /** Owed by the vendor, or owed again: fresh copies asked for first, then by the oldest order. */
  toCollect: RegisterUnit<T>[];
  /** Held, the last received first. One waiting for a fresh copy is still owed, so it is not here. */
  collected: RegisterUnit<T>[];
  /** Held, and not submitted to the client yet. */
  toSubmit: RegisterUnit<T>[];
  /** On order, but nobody has listed the drawings the vendor owes. */
  unplanned: RegisterItem<T>[];
}

export function vendorDrawings<T extends MdlRow>(items: readonly RegisterItem<T>[]): VendorDrawings<T> {
  const ordered = items.filter((entry) => entry.poNumbers.length > 0);
  const units = ordered.flatMap((entry) => entry.subs);
  const isOwed = ({ sub }: RegisterUnit<T>) => sub !== null && isAwaitingVendorCollection(sub, true);
  const isAskedAgain = ({ sub }: RegisterUnit<T>) => Boolean(sub?.recollectionRequested);
  const receivedOn = ({ sub }: RegisterUnit<T>) => sub?.collection?.receivedOn ?? "";
  const collected = units
    .filter((unit) => unit.sub && isCollectedFromVendor(unit.sub) && !isOwed(unit))
    .sort((a, b) => receivedOn(b).localeCompare(receivedOn(a)));
  return {
    all: units,
    toCollect: units
      .filter(isOwed)
      .sort(
        (a, b) =>
          Number(isAskedAgain(b)) - Number(isAskedAgain(a)) ||
          (a.orderedOn || "9999-12-31").localeCompare(b.orderedOn || "9999-12-31"),
      ),
    collected,
    toSubmit: collected.filter((unit) => unit.stage === "Ready for Review"),
    unplanned: ordered.filter((entry) => !entry.subs.length),
  };
}

/** What there is to record about the vendor's copy: the first one, a fresh one, or a change to the one held. */
export type CollectionStep = "collect" | "recollect" | "update";

/** `null` for a drawing nothing is owed for: not ordered, or approved without its copy being recorded. */
export function collectionStep({ sub, poNumbers }: Pick<RegisterUnit, "sub" | "poNumbers">): CollectionStep | null {
  if (!sub) return null;
  if (isAwaitingVendorCollection(sub, poNumbers.length > 0)) return sub.recollectionRequested ? "recollect" : "collect";
  return isCollectedFromVendor(sub) ? "update" : null;
}

/* ── groups ──────────────────────────────────────────────────────────────────── */

export interface RegisterGroup<T extends MdlRow = MdlRow> {
  /** `po:<id>`, or `scope:<Scope 1>` for items nobody has ordered yet. */
  key: string;
  /** `null` for items not on a purchase order yet. */
  po: MdlPoRef | null;
  /** Scope 1 of items not on a purchase order yet; "" when the BOQ gives none. */
  scope: string;
  items: RegisterItem<T>[];
  drawings: number;
  approved: number;
}

/**
 * The register as purchase orders, newest first, then the items nobody has ordered yet by Scope 1.
 * An item on two orders is under both: each of them waits for its drawings.
 */
export function groupRegister<T extends MdlRow>(
  items: readonly RegisterItem<T>[],
  purchaseOrders: MdlGroupablePo[],
): RegisterGroup<T>[] {
  const byId = new Map(items.map((entry) => [entry.id, entry]));
  const { groups, ungrouped } = groupMdlRowsByPo(items.map((entry) => entry.row), purchaseOrders);
  const toItems = (rows: T[]) => rows.flatMap((row) => byId.get(row.item.id) ?? []);
  const byScope = new Map<string, T[]>();
  for (const row of ungrouped) {
    const scope = text(row.item["Scope 1"]);
    byScope.set(scope, [...(byScope.get(scope) ?? []), row]);
  }
  return [
    ...groups.map(({ po, rows }) => ({ key: `po:${po.poId}`, po, scope: "", items: toItems(rows), ...summariseMdlRows(rows) })),
    ...[...byScope].map(([scope, rows]) => ({
      key: `scope:${scope}`,
      po: null,
      scope,
      items: toItems(rows),
      ...summariseMdlRows(rows),
    })),
  ];
}

/** Some drawings under their purchase orders, as `groupRegister` puts them, each group in the order given. */
export function groupUnits<T extends MdlRow>(
  units: readonly RegisterUnit<T>[],
  items: readonly RegisterItem<T>[],
  purchaseOrders: MdlGroupablePo[],
): { key: string; po: MdlPoRef | null; scope: string; units: RegisterUnit<T>[] }[] {
  const listed = new Set(units.map((unit) => unit.row.item.id));
  return groupRegister(
    items.filter((entry) => listed.has(entry.id)),
    purchaseOrders,
  ).map(({ key, po, scope, items: members }) => {
    const ids = new Set(members.map((entry) => entry.id));
    return { key, po, scope, units: units.filter((unit) => ids.has(unit.row.item.id)) };
  });
}

/* ── filters ─────────────────────────────────────────────────────────────────── */

/** "" means any. */
export interface RegisterFilters {
  q: string;
  court: CourtFilter | null;
  status: string;
  /** How far it has got between the vendor and the client. */
  stage: string;
  scope1: string;
  scope2: string;
  category: string;
  /** A user id, or `NOBODY` for drawings nobody is assigned to. */
  assignee: string;
  po: string;
  vendor: string;
  /** What the drawing to work from may be used for, or `NO_COPY` while there is none. */
  copy: string;
}

export const NOBODY = "nobody";
export const NO_COPY = "none" as const;

export const NO_REGISTER_FILTERS: RegisterFilters = {
  q: "",
  court: null,
  status: "",
  stage: "",
  scope1: "",
  scope2: "",
  category: "",
  assignee: "",
  po: "",
  vendor: "",
  copy: "",
};

/** How many of a list's filters are set, the search box not counted. */
export const activeFilterCount = (filters: { q: string }): number =>
  Object.entries(filters).filter(([name, value]) => name !== "q" && Boolean(value)).length;

export const isFiltering = (filters: RegisterFilters): boolean =>
  activeFilterCount(filters) > 0 || filters.q.trim() !== "";

/** Every word typed is somewhere in the row, in any order. */
export const hasWords = (haystack: string, q: string): boolean => {
  const words = q.toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return true;
  const hay = haystack.toLowerCase();
  return words.every((word) => hay.includes(word));
};

const itemWords = (entry: Pick<RegisterItem, "slNo" | "item" | "scope1" | "scope2" | "category" | "poNumbers" | "vendorNames">) =>
  [entry.slNo, entry.item, entry.scope1, entry.scope2, entry.category, ...entry.poNumbers, ...entry.vendorNames].join(" ");

const unitWords = (unit: RegisterUnit) =>
  [unit.title, unit.docNo, unit.drawingNo, unit.remark, unit.assigneeName].join(" ");

const inGroups = (
  entry: Pick<RegisterItem, "scope1" | "scope2" | "category" | "poNumbers" | "vendorNames">,
  filters: RegisterFilters,
): boolean =>
  (!filters.scope1 || entry.scope1 === filters.scope1) &&
  (!filters.scope2 || entry.scope2 === filters.scope2) &&
  (!filters.category || entry.category === filters.category) &&
  (!filters.po || entry.poNumbers.includes(filters.po)) &&
  (!filters.vendor || entry.vendorNames.includes(filters.vendor));

/** The copy the vendor sent last, to open; `null` when its record has no file. */
export function vendorCopyOf(unit: Pick<RegisterUnit, "record">): DrawingCopies["current"] {
  const copy = drawingCopies(unit.record).vendor[0];
  return copy?.file ? { label: "Vendor copy", state: copy.state, file: copy.file } : null;
}

/** A drawing's stage, for a badge beside its status and its ball in court; `null` where those say it already. */
export const stageBeside = ({ stage, status }: Pick<RegisterUnit, "stage" | "status">): MdlDrawingStage | null =>
  stage === "With Client" || stage === "Approved" || stage === status ? null : stage;

/** What the drawing somebody would be given may be used for; `NO_COPY` while there is none. */
export const copyInUse = (unit: Pick<RegisterUnit, "record">): CopyState | typeof NO_COPY =>
  drawingCopies(unit.record).current?.state ?? NO_COPY;

const assignedTo = (unit: RegisterUnit, assignee: string): boolean =>
  assignee === NOBODY ? unit.sub !== null && !unit.assigneeId : unit.assigneeId === assignee;

/** Whether a drawing is one of those a quick filter is about: whose turn it is, or overdue. */
export const inUnitCourt = (unit: RegisterUnit, court: CourtFilter): boolean =>
  court === "overdue" ? unit.overdue : unit.court.court === court;

export function unitMatches(unit: RegisterUnit, filters: RegisterFilters): boolean {
  return (
    inGroups(unit, filters) &&
    (!filters.status || unit.status === filters.status) &&
    (!filters.stage || unit.stage === filters.stage) &&
    (!filters.court || inUnitCourt(unit, filters.court)) &&
    (!filters.assignee || assignedTo(unit, filters.assignee)) &&
    (!filters.copy || copyInUse(unit) === filters.copy) &&
    hasWords(`${itemWords(unit)} ${unitWords(unit)}`, filters.q)
  );
}

/** A BOQ item shows when the item, or any drawing under it, is what was asked for. */
export function itemMatches(entry: RegisterItem, filters: RegisterFilters): boolean {
  return (
    inGroups(entry, filters) &&
    (!filters.status || entry.rollup.status === filters.status) &&
    (!filters.stage || entry.units.some((unit) => unit.stage === filters.stage)) &&
    (!filters.court ||
      (filters.court === "overdue"
        ? entry.rollup.overdue
        : entry.units.some((unit) => inUnitCourt(unit, filters.court as CourtFilter)))) &&
    (!filters.assignee || entry.subs.some((unit) => assignedTo(unit, filters.assignee))) &&
    (!filters.copy || entry.units.some((unit) => copyInUse(unit) === filters.copy)) &&
    hasWords(`${itemWords(entry)} ${[entry.own, ...entry.subs].map(unitWords).join(" ")}`, filters.q)
  );
}

/** What the filters of a list of drawings can be set to. */
export interface UnitOptions {
  /** The stages the drawings are at, in the order they pass through them. */
  stages: string[];
  pos: string[];
  vendors: string[];
  /** What the copies held may be used for, with `NO_COPY` last when some have none. */
  copies: (CopyState | typeof NO_COPY)[];
  /** Whoever holds a drawing now, by name. */
  assignees: { id: string; name: string }[];
  hasUnassigned: boolean;
}

export interface RegisterOptions extends UnitOptions {
  scope1: string[];
  scope2: string[];
  category: string[];
}

/** Text in the order a person expects: "Tower 2" before "Tower 10", capitals or not. */
export const collator = new Intl.Collator("en-IN", { numeric: true, sensitivity: "base" });
const distinct = (values: string[]): string[] => [...new Set(values.filter(Boolean))].sort(collator.compare);

/** What each filter can be set to, from the drawings themselves. */
export function unitOptions(units: readonly RegisterUnit[]): UnitOptions {
  const stages = new Set(units.map((unit) => unit.stage));
  const copies = new Set(units.map(copyInUse));
  const people = new Map<string, string>();
  let hasUnassigned = false;
  for (const { sub, assigneeId, assigneeName } of units) {
    if (assigneeId) people.set(assigneeId, assigneeName || people.get(assigneeId) || "Unnamed user");
    // Only a sub-drawing can be assigned to somebody.
    else if (sub) hasUnassigned = true;
  }
  return {
    stages: MDL_DRAWING_STAGES.filter((stage) => stages.has(stage)),
    pos: distinct(units.flatMap((unit) => unit.poNumbers)),
    vendors: distinct(units.flatMap((unit) => unit.vendorNames)),
    copies: [...(Object.keys(COPY_STATE_LABEL) as CopyState[]), NO_COPY].filter((state) => copies.has(state)),
    assignees: [...people].map(([id, name]) => ({ id, name })).sort((a, b) => collator.compare(a.name, b.name)),
    hasUnassigned,
  };
}

/** The same for the register, with what the BOQ sorts its items by. */
export const registerOptions = (items: readonly RegisterItem[]): RegisterOptions => ({
  ...unitOptions(items.flatMap((entry) => entry.units)),
  scope1: distinct(items.map((entry) => entry.scope1)),
  scope2: distinct(items.map((entry) => entry.scope2)),
  category: distinct(items.map((entry) => entry.category)),
});

/* ── sorting ─────────────────────────────────────────────────────────────────── */

export type RegisterSortKey =
  | "register"
  | "item"
  | "title"
  | "plannedStart"
  | "plannedEnd"
  | "waiting"
  | "cycleAge"
  | "approved"
  | "ordered"
  | "received"
  | "status"
  | "assignee";

export const REGISTER_SORTS: { key: RegisterSortKey; label: string }[] = [
  { key: "register", label: "Register order" },
  { key: "plannedEnd", label: "Planned end" },
  { key: "plannedStart", label: "Planned start" },
  { key: "waiting", label: "Days waiting" },
  { key: "cycleAge", label: "Days since first submission" },
  { key: "status", label: "Status" },
  { key: "approved", label: "Approved on" },
  { key: "ordered", label: "Ordered on" },
  { key: "received", label: "Received from vendor" },
  { key: "title", label: "Drawing" },
  { key: "item", label: "Item" },
  { key: "assignee", label: "Assigned to" },
];

/** What needs doing first: rejected, moving, not started, then the approved ones. */
const STATUS_RANK: Record<MdlOverallStatus, number> = {
  Rejected: 0,
  "In Progress": 1,
  Pending: 2,
  "Approved with Comments": 3,
  Approved: 4,
};

/** The value a drawing is sorted by; `null` when it has none, which always goes last. */
function sortValue(unit: RegisterUnit, key: Exclude<RegisterSortKey, "register">): string | number | null {
  switch (key) {
    case "item":
      return unit.item || null;
    case "title":
      return unit.title || unit.item || null;
    case "plannedStart":
      return unit.plannedStartDate || null;
    case "plannedEnd":
      return unit.plannedEndDate || null;
    case "waiting":
      return unit.court.days;
    case "cycleAge":
      return unit.cycleAge;
    case "approved":
      return unit.approveDate || null;
    case "ordered":
      return unit.orderedOn || null;
    case "received":
      return unit.sub?.collection?.receivedOn || null;
    case "status":
      return STATUS_RANK[unit.status] ?? null;
    case "assignee":
      return unit.assigneeName || null;
  }
}

/** Rows in the order of a value of theirs; ones without it stay at the end in either direction. */
export function sortedBy<T>(
  rows: readonly T[],
  valueOf: (row: T) => string | number | null,
  direction: "asc" | "desc",
): T[] {
  const sign = direction === "asc" ? 1 : -1;
  return rows
    .map((row, index) => ({ row, index, value: valueOf(row) }))
    .sort((a, b) => {
      if (a.value === null || b.value === null) {
        return a.value === b.value ? a.index - b.index : a.value === null ? 1 : -1;
      }
      const order =
        typeof a.value === "number" && typeof b.value === "number"
          ? a.value - b.value
          : collator.compare(String(a.value), String(b.value));
      return order * sign || a.index - b.index;
    })
    .map(({ row }) => row);
}

export function sortUnits<T extends MdlRow>(
  units: readonly RegisterUnit<T>[],
  key: RegisterSortKey,
  direction: "asc" | "desc",
): RegisterUnit<T>[] {
  if (key === "register") return direction === "asc" ? [...units] : [...units].reverse();
  return sortedBy(units, (unit) => sortValue(unit, key), direction);
}

/* ── paging over groups that open and close ──────────────────────────────────── */

export interface GroupSlice {
  /** The group's place in the list given. */
  index: number;
  /** The rows of it on this page: `rows.slice(start, end)`. Nothing for a closed group. */
  start: number;
  end: number;
  /** It began on an earlier page. */
  continued: boolean;
}

export interface GroupedPage {
  page: number;
  pages: number;
  /** Rows in the open groups: what the pages are counted over. */
  total: number;
  slices: GroupSlice[];
}

/**
 * One page of a list made of groups. Only open groups put rows on a page; a closed group is a single
 * strip and stays where its rows would have started. A group longer than what is left of the page
 * goes on at the top of the next one.
 */
export function pageGroups(
  groups: readonly { size: number; open: boolean }[],
  requestedPage: number,
  pageSize: number,
): GroupedPage {
  const size = Math.max(1, Math.floor(pageSize));
  const total = groups.reduce((sum, group) => sum + (group.open ? group.size : 0), 0);
  const pages = Math.max(1, Math.ceil(total / size));
  const page = Math.min(Math.max(1, Math.floor(requestedPage) || 1), pages);
  const from = (page - 1) * size;
  const to = from + size;
  const slices: GroupSlice[] = [];
  let first = 0;
  groups.forEach((group, index) => {
    const rows = group.open ? group.size : 0;
    if (rows === 0) {
      const stripPage = Math.min(Math.floor(first / size) + 1, pages);
      if (stripPage === page) slices.push({ index, start: 0, end: 0, continued: false });
      return;
    }
    const start = Math.max(first, from);
    const end = Math.min(first + rows, to);
    if (start < end) slices.push({ index, start: start - first, end: end - first, continued: start > first });
    first += rows;
  });
  return { page, pages, total, slices };
}

/* ── which copy to work from ─────────────────────────────────────────────────── */

export interface StoredFile {
  url: string;
  name: string;
  path: string;
}

/**
 * What a copy of a drawing may be used for:
 *
 *   approved     the one to build from
 *   latest       the newest, but nobody has approved it yet
 *   rejected     sent back by the client
 *   superseded   a later copy replaced it
 *   received     the vendor's copy that was then submitted to the client
 */
export type CopyState = "approved" | "latest" | "rejected" | "superseded" | "received";

export const COPY_STATE_LABEL: Record<CopyState, string> = {
  approved: "Current, approved",
  latest: "Latest, not approved",
  rejected: "Rejected, do not use",
  superseded: "Superseded, do not use",
  received: "As received",
};

export interface RoundCopy {
  round: MdlRevisionRound;
  revision: MdlRevision;
  state: CopyState;
  file: StoredFile | null;
}

export interface VendorCopy {
  /** 1 for the first copy the vendor sent. */
  number: number;
  collection: MdlVendorCollection;
  state: CopyState;
  file: StoredFile | null;
}

export interface DrawingCopies {
  /** Client submissions, newest first. */
  rounds: RoundCopy[];
  /** Copies collected from the vendor, newest first. */
  vendor: VendorCopy[];
  /** The file somebody asking for "the drawing" should be given, and what it is good for. */
  current: { label: string; state: CopyState; file: StoredFile } | null;
}

type DrawingWithCopies = Partial<
  Pick<MdlSubDrawing, "status" | "revisions" | "collection" | "previousCollections" | "recollectionRequested">
>;

const storedFile = (
  source: { fileUrl?: string; fileName?: string; filePath?: string } | undefined,
  fallbackName: string,
): StoredFile | null =>
  source?.fileUrl || source?.filePath
    ? { url: source.fileUrl ?? "", name: source.fileName || fallbackName, path: source.filePath ?? "" }
    : null;

const roundHasData = (revision: MdlRevision): boolean =>
  Boolean(
    revision.submissionDate || revision.status || revision.comments || revision.commentsDate || revision.fileUrl || revision.filePath,
  );

/**
 * Every copy of a drawing with what it may be used for, so nobody builds from an old one. The
 * drawing's overall status decides whether its newest copy is approved, as it does everywhere else.
 */
export function drawingCopies(drawing: DrawingWithCopies | undefined): DrawingCopies {
  const approved = isMdlApproved(drawing?.status);
  // The newest copy there is, until it is submitted in its turn.
  const isReplacement = drawing !== undefined && holdsVendorReplacement(drawing);
  const used = [...(drawing?.revisions ?? [])]
    .filter(roundHasData)
    .sort((a, b) => mdlRoundPlace(b.round) - mdlRoundPlace(a.round));

  const rounds: RoundCopy[] = used.map((revision, index) => ({
    round: revision.round,
    revision,
    state: isRevisionRejected(revision)
      ? "rejected"
      : index > 0 || isReplacement
        ? "superseded"
        : approved
          ? "approved"
          : "latest",
    file: storedFile(revision, `${revision.round} drawing`),
  }));

  const previous = drawing?.previousCollections ?? [];
  const held = drawing?.collection?.receivedOn ? drawing.collection : undefined;
  const roundWithFile = rounds.some((copy) => copy.file);
  const vendor: VendorCopy[] = previous.map((collection, index) => ({
    number: index + 1,
    collection,
    state: "superseded" as const,
    file: storedFile(collection, `Vendor copy ${index + 1}`),
  }));
  if (held) {
    vendor.push({
      number: previous.length + 1,
      collection: held,
      state:
        drawing?.recollectionRequested && !approved
          ? "rejected"
          : isReplacement
            ? "latest"
            : roundWithFile
              ? "received"
              : approved
                ? "approved"
                : "latest",
      file: storedFile(held, `Vendor copy ${previous.length + 1}`),
    });
  }
  vendor.reverse();

  // The newest submission that has a file; the vendor's copy before any submission, or once a
  // replacement has come in.
  const round = isReplacement && vendor[0]?.file ? undefined : rounds.find((copy) => copy.file);
  let current: DrawingCopies["current"] = null;
  if (round?.file) current = { label: round.round, state: round.state, file: round.file };
  else if (vendor[0]?.file) current = { label: "Vendor copy", state: vendor[0].state, file: vendor[0].file };
  return { rounds, vendor, current };
}

/* ── the plan views ──────────────────────────────────────────────────────────── */

/**
 * The drawings the calendar and the Gantt chart draw: every one that counts, and an item's own
 * record too when it carries planned dates beside its sub-drawings, so no date set is lost.
 */
export function plannedUnits<T extends MdlRow>(items: readonly RegisterItem<T>[]): RegisterUnit<T>[] {
  return items.flatMap((entry) => {
    const ownHasDates = Boolean(entry.own.plannedStartDate || entry.own.plannedEndDate);
    return ownHasDates && !entry.units.includes(entry.own) ? [entry.own, ...entry.units] : entry.units;
  });
}

/** Whether somebody may change a drawing: with Edit on the register, or on the sub-drawings assigned to them. */
export const mayEditUnit = (unit: Pick<RegisterUnit, "sub">, userId: string | undefined, canEditRegister: boolean): boolean =>
  unit.sub ? canEditMdlSubDrawing(unit.sub, userId, canEditRegister) : canEditRegister;

/** What a drawing is called on a bar, an event or a dialog title. */
export const unitLabel = (unit: Pick<RegisterUnit, "sub" | "title" | "item">): string =>
  unit.sub ? unit.title || "Untitled drawing" : unit.item || "Untitled item";

/* ── the list as a workbook ──────────────────────────────────────────────────── */

/** Why a fresh copy was asked for: "After R1: the foundation bolts are wrong". */
export function askedAgainWhy(sub: Pick<MdlSubDrawing, "recollectionRequested"> | null): string {
  const request = sub?.recollectionRequested;
  return [request?.afterRound ? `After ${request.afterRound}` : "", text(request?.reason)].filter(Boolean).join(": ");
}

/** An Excel date for a stored day; `null` for a blank or something that is not a date. */
export const sheetDate = (iso: string | undefined): Date | null => {
  if (!iso) return null;
  const date = new Date(`${iso}T00:00:00Z`);
  return Number.isNaN(date.getTime()) ? null : date;
};

/**
 * Drawings as one sheet, a row each, with the item, the order and the scope repeated on every row so
 * Excel can filter and sort on them, and which copy is the one to work from.
 */
export function drawingListSheet(units: readonly RegisterUnit[]): { columns: ExcelColumn[]; rows: Record<string, unknown>[] } {
  const used = new Set(units.flatMap((unit) => drawingCopies(unit.record).rounds.map((copy) => copy.round as string)));
  const rounds = [...used].sort((a, b) => mdlRoundPlace(a) - mdlRoundPlace(b));
  const isAskedAgain = units.some((unit) => unit.sub?.recollectionRequested);
  const hasNotes = units.some((unit) => unit.sub?.collection?.remark);
  const date = { width: 13, numFmt: "dd.mm.yyyy" };
  const columns: ExcelColumn[] = [
    { header: "Purchase order", key: "po", width: 22 },
    { header: "Vendor", key: "vendor", width: 26 },
    { header: "Scope 1", key: "scope1", width: 16 },
    { header: "Scope 2", key: "scope2", width: 14 },
    { header: "Category 1", key: "category", width: 22 },
    { header: "BOQ SL No", key: "slNo", width: 11 },
    { header: "Item", key: "item", width: 50 },
    { header: "Drawing", key: "drawing", width: 34 },
    { header: "Assigned to", key: "assignee", width: 22 },
    { header: "Doc No.", key: "docNo", width: 18 },
    { header: "Drawing No.", key: "drawingNo", width: 26 },
    { header: "Status", key: "status", width: 20 },
    { header: "Stage", key: "stage", width: 22 },
    { header: "Ball in court", key: "court", width: 14 },
    { header: "Days waiting", key: "waiting", width: 12, numFmt: "0" },
    { header: "Planned start", key: "start", ...date },
    { header: "Planned end", key: "end", ...date },
    { header: "Days late", key: "late", width: 10, numFmt: "0" },
    { header: "Ordered on", key: "ordered", ...date },
    { header: "Received from vendor", key: "received", ...date, width: 19 },
    { header: "Sent by", key: "sender", width: 24 },
    ...(hasNotes ? [{ header: "Note on the vendor's copy", key: "note", width: 34 }] : []),
    ...(isAskedAgain
      ? [
          { header: "Fresh copy asked on", key: "asked", ...date, width: 18 },
          { header: "Why a fresh copy", key: "askedWhy", width: 34 },
        ]
      : []),
    { header: "Latest copy", key: "copy", width: 14 },
    { header: "Use of the copy", key: "copyState", width: 26 },
    ...rounds.flatMap((round) => [
      { header: `${round} submitted`, key: `${round}s`, ...date },
      { header: `${round} status`, key: `${round}st`, width: 22 },
      { header: `${round} comments date`, key: `${round}cd`, ...date, width: 18 },
      { header: `${round} comments`, key: `${round}c`, width: 32 },
    ]),
    { header: "Approved on", key: "approved", ...date },
    { header: "Days since first submission", key: "cycleAge", width: 14, numFmt: "0" },
    { header: "Remark", key: "remark", width: 40 },
  ];
  const rows = units.map((unit) => {
    const copies = drawingCopies(unit.record);
    const row: Record<string, unknown> = {
      po: unit.poNumbers.join(", "),
      vendor: unit.vendorNames.join(", "),
      scope1: unit.scope1,
      scope2: unit.scope2,
      category: unit.category,
      slNo: unit.slNo,
      item: unit.item,
      drawing: unit.sub ? unitLabel(unit) : "",
      assignee: unit.assigneeName,
      docNo: unit.docNo,
      drawingNo: unit.drawingNo,
      status: unit.status,
      stage: unit.stage ?? "",
      court: COURT_LABEL[unit.court.court],
      waiting: unit.court.days,
      start: sheetDate(unit.plannedStartDate),
      end: sheetDate(unit.plannedEndDate),
      late: unit.late,
      ordered: sheetDate(unit.orderedOn),
      received: sheetDate(unit.sub?.collection?.receivedOn),
      sender: unit.sub?.collection?.vendorName ?? "",
      ...(hasNotes ? { note: unit.sub?.collection?.remark ?? "" } : {}),
      ...(isAskedAgain
        ? { asked: sheetDate(unit.sub?.recollectionRequested?.requestedOn), askedWhy: askedAgainWhy(unit.sub) }
        : {}),
      copy: copies.current?.label ?? "",
      copyState: copies.current ? COPY_STATE_LABEL[copies.current.state] : "",
      approved: sheetDate(unit.approveDate),
      cycleAge: unit.cycleAge,
      remark: unit.remark,
    };
    for (const { round, revision } of copies.rounds) {
      row[`${round}s`] = sheetDate(revision.submissionDate);
      row[`${round}st`] = revision.status ?? "";
      row[`${round}cd`] = sheetDate(revision.commentsDate);
      row[`${round}c`] = revision.comments ?? "";
    }
    return row;
  });
  return { columns, rows };
}
