/**
 * Bulk tower import.
 *
 * A tower schedule arrives from the client as a spreadsheet — 186 rows of location number, tower
 * number, type, location, coordinates and contractor — so that is the shape this accepts. Column
 * order is not fixed and headings vary between clients ("Tower No", "Structure No"; "Loc No",
 * "Location No"), so headings are matched by alias rather than position.
 *
 * Location No (the tower's place on the line, 2026-12-02) has its own column. A schedule whose only
 * number is a "Loc No" column still imports as before: with no Tower No column, that column is read
 * as the tower number.
 *
 * Rows keep the file's order, and a whole schedule's order becomes the line's (planTowerImportOrder —
 * the user, 2026-12-14: "it should be as i upload").
 *
 * The parse is deliberately all-or-nothing per row and never partially applies: a row with a bad
 * coordinate is reported and skipped rather than imported with the coordinate dropped, because a
 * tower silently missing its GPS is a tower missing from the map report with no trace of why.
 *
 * A project's own tower fields (Settings › Tower fields) import too: a column whose heading is the
 * field's name is read into it, typed (a number, a date, one of a drop-down's choices), and a value
 * that cannot be read rejects the row like a bad coordinate does. Headings also match the labels a
 * project gave the built-in fields (Settings › Field control), and fields it made required are
 * required here too.
 *
 * Pure — no Firebase, no exceljs, no DOM — so the parsing rules are unit-testable with `node --test`.
 * The Excel/CSV file reading lives in the import dialog component.
 */

import {
  compareTowers,
  isBay,
  looksLikeBay,
  parseCustomFieldInput,
  sequencesForNewTowers,
  towerFieldsAtEntry,
  towerFieldSetting,
  validateTowerDraft,
  type ProjectTower,
  type ProjectTowerDraft,
  type TowerSpanLink,
  type TowerCustomFieldDef,
  type TowerCustomFieldValues,
  type TowerProgressSettings,
} from "./project-management-tower-progress.ts";

/** The parts of a project's settings the import reads. */
export type TowerImportConfig = Partial<Pick<TowerProgressSettings, "fieldControl" | "towerFields">>;

export interface TowerImportColumn {
  key: keyof ProjectTowerDraft;
  label: string;
  /** Lower-cased heading aliases, punctuation stripped. */
  aliases: string[];
  required?: boolean;
}

export const TOWER_IMPORT_COLUMNS: TowerImportColumn[] = [
  {
    key: "locationNo",
    label: "Location No",
    aliases: [
      "locationno",
      "locno",
      "locationnumber",
      "locnumber",
      "towerlocationno",
      "towerlocationnumber",
      "towerlocno",
      "loc",
    ],
  },
  {
    key: "towerNo",
    label: "Tower No",
    aliases: ["towerno", "tower", "towernumber", "structureno", "no", "slno"],
    required: true,
  },
  {
    key: "towerType",
    label: "Tower Type",
    aliases: ["towertype", "type", "structuretype", "towerdesign"],
  },
  {
    key: "section",
    label: "Section",
    aliases: ["section", "reach", "stretch", "segment"],
  },
  {
    key: "location",
    label: "Location",
    aliases: ["location", "village", "place", "site", "chainage"],
  },
  {
    key: "latitude",
    label: "Latitude",
    aliases: ["latitude", "lat", "gpslat", "northing"],
  },
  {
    key: "longitude",
    label: "Longitude",
    aliases: ["longitude", "long", "lon", "lng", "gpslong", "easting"],
  },
  {
    key: "contractor",
    label: "Contractor",
    aliases: ["contractor", "agency", "subcontractor", "vendor"],
  },
  {
    key: "spanToNextM",
    label: "Span To Next (m)",
    aliases: ["spantonextm", "spantonext", "span", "spanlength", "spanm", "spanmetres", "spanmeters"],
  },
];

/** The header row a downloaded template carries. */
export const TOWER_IMPORT_TEMPLATE_HEADERS = TOWER_IMPORT_COLUMNS.map((column) => column.label);

/** A sample row, so the template shows the expected coordinate format rather than describing it. */
export const TOWER_IMPORT_TEMPLATE_SAMPLE = [
  "1",
  "T-001",
  "DA+3",
  "Section 1",
  "Village ABC",
  "20.3456",
  "85.4567",
  "ABC Contractor",
  "320",
];

const normaliseHeading = (value: string): string =>
  String(value ?? "")
    .toLowerCase()
    .replace(/[^a-z0-9]/g, "");

/** The project's tower fields that are switched on — the ones a sheet can fill. */
const enabledTowerFields = (config?: TowerImportConfig): TowerCustomFieldDef[] =>
  (config?.towerFields ?? []).filter((field) => field.enabled);

/**
 * A project's template: the built-in columns under the labels its field control gives them (hidden
 * ones left out, Tower No always in), then its own tower fields. `sample` is one example row.
 */
export function towerImportTemplate(config?: TowerImportConfig): { headers: string[]; sample: string[] } {
  const headers: string[] = [];
  const sample: string[] = [];
  TOWER_IMPORT_COLUMNS.forEach((column, index) => {
    const setting = towerFieldSetting(config?.fieldControl, "tower", column.key);
    if (!setting.visible && column.key !== "towerNo") return;
    headers.push(config?.fieldControl?.tower?.[column.key]?.label ? setting.label : column.label);
    sample.push(TOWER_IMPORT_TEMPLATE_SAMPLE[index] ?? "");
  });
  // A field filled in during an activity's update (a foundation type) is not asked for up front; a
  // sheet that carries its column anyway is still read.
  towerFieldsAtEntry(config?.towerFields ?? []).forEach((field) => {
    headers.push(field.label);
    sample.push(field.type === "select" ? field.options[0] ?? "" : "");
  });
  return { headers, sample };
}

/** Every heading the import understands, for the dialog's "recognised columns" line. */
export function towerImportRecognisedColumns(config?: TowerImportConfig): string[] {
  const builtIn = TOWER_IMPORT_COLUMNS.map((column) => {
    const setting = towerFieldSetting(config?.fieldControl, "tower", column.key);
    const label = config?.fieldControl?.tower?.[column.key]?.label ? setting.label : column.label;
    return `${label}${column.required || setting.required ? " (required)" : ""}`;
  });
  const own = enabledTowerFields(config).map(
    (field) => `${field.label}${field.required && field.type !== "checkbox" ? " (required)" : ""}`,
  );
  return [...builtIn, ...own];
}

export interface TowerImportIssue {
  /** 1-based row number as it appears in the user's sheet, header included. */
  row: number;
  towerNo: string;
  message: string;
}

const foldKey = (value: string) => value.trim().toLowerCase();

export interface TowerImportResult {
  /** Rows that parsed and validated, ready to write — in the file's order. */
  towers: ProjectTowerDraft[];
  /** The sheet row of each of `towers`, for placing them on the line (planTowerImportOrder). */
  towerRows: number[];
  /** Rows that were rejected, each with the reason. A tower number repeated in the file is one. */
  issues: TowerImportIssue[];
  /** Rows skipped because the tower already exists in the project. */
  duplicates: TowerImportIssue[];
  /** Rows naming a tower again: the line goes on from it — a branch (2026-12-15). */
  continues: TowerImportIssue[];
  /** The strings the file draws, by tower number, in row order (planTowerImportTopology). */
  links: Array<{ from: string; to: string; lengthM?: number }>;
  /** Which sheet column each recognised field was read from, for the preview's header mapping. */
  columnMap: Partial<Record<keyof ProjectTowerDraft, string>>;
  /** Which sheet column each of the project's own tower fields was read from, by field id. */
  customColumnMap: Record<string, string>;
  /** Headings present in the sheet that this importer does not use. */
  unmappedHeadings: string[];
}

/** A typed or pasted coordinate: undefined when blank, null when it cannot be read. */
export const parseTowerCoordinate = (raw: string): number | undefined | null => parseCoordinate(raw);

/** A typed or pasted number ("1,250" included): undefined when blank, null when it cannot be read. */
export const parseTowerNumber = (raw: string): number | undefined | null => parseNumber(raw);

function parseCoordinate(raw: string): number | undefined | null {
  const text = raw.trim();
  if (!text) return undefined;
  // Accepts "20.3456", "20.3456 N", "20.3456N" and "N 20.3456"; a trailing S/W flips the sign, which
  // is how some client schedules record the southern or western hemisphere.
  const match = text.match(/^([NSEW])?\s*(-?\d+(?:\.\d+)?)\s*([NSEW])?$/i);
  if (!match) return null;
  const value = Number(match[2]);
  if (!Number.isFinite(value)) return null;
  const hemisphere = (match[1] || match[3] || "").toUpperCase();
  return hemisphere === "S" || hemisphere === "W" ? -Math.abs(value) : value;
}

const parseNumber =(raw: string): number | undefined | null => {
  const text = raw.replace(/,/g, "").trim();
  if (!text) return undefined;
  const value = Number(text);
  return Number.isFinite(value) ? value : null;
};

/**
 * Parses a sheet — first row headings, the rest data — into tower drafts.
 *
 * `existingTowerNos` is what makes a re-import safe: rows already in the project are reported as
 * duplicates and skipped rather than overwriting a tower whose activities and photographs are
 * already recorded against it. Re-importing a corrected schedule therefore adds the new towers and
 * leaves recorded progress untouched.
 */
export function parseTowerImportRows(
  rows: readonly (readonly string[])[],
  existingTowerNos: readonly string[] = [],
  /** The project's field control and tower fields; without them only the built-in columns are read. */
  config?: TowerImportConfig,
  /** Location Nos already on the project's towers — a row repeating one is rejected. */
  existingLocationNos: readonly string[] = [],
): TowerImportResult {
  const result: TowerImportResult = {
    towers: [],
    towerRows: [],
    issues: [],
    duplicates: [],
    continues: [],
    links: [],
    columnMap: {},
    customColumnMap: {},
    unmappedHeadings: [],
  };
  const ownFields = enabledTowerFields(config);

  const headerRow = rows.find((row) => row.some((cell) => String(cell ?? "").trim()));
  if (!headerRow) {
    result.issues.push({ row: 1, towerNo: "", message: "The file is empty." });
    return result;
  }
  const headerIndex = rows.indexOf(headerRow);

  const indexByField = new Map<keyof ProjectTowerDraft, number>();
  const indexByCustomField = new Map<string, number>();
  const usedColumns = new Set<number>();
  // A built-in field also answers to the label the project gave it.
  const builtInNames = (column: TowerImportColumn) => [
    normaliseHeading(column.label),
    normaliseHeading(towerFieldSetting(config?.fieldControl, "tower", column.key).label),
  ];
  headerRow.forEach((rawHeading, columnIndex) => {
    const heading = normaliseHeading(String(rawHeading ?? ""));
    if (!heading) return;
    const claimBuiltIn = (column: TowerImportColumn | undefined): boolean => {
      if (!column) return false;
      indexByField.set(column.key, columnIndex);
      usedColumns.add(columnIndex);
      result.columnMap[column.key] = String(rawHeading).trim();
      return true;
    };
    // An exact name wins over an alias, so a project field called "Village" takes the "Village"
    // column even though Location also answers to that word.
    const exactBuiltIn = TOWER_IMPORT_COLUMNS.find(
      (candidate) => !indexByField.has(candidate.key) && builtInNames(candidate).includes(heading),
    );
    if (claimBuiltIn(exactBuiltIn)) return;
    const own = ownFields.find(
      (field) => !indexByCustomField.has(field.id) && normaliseHeading(field.label) === heading,
    );
    if (own) {
      indexByCustomField.set(own.id, columnIndex);
      usedColumns.add(columnIndex);
      result.customColumnMap[own.id] = String(rawHeading).trim();
      return;
    }
    claimBuiltIn(
      TOWER_IMPORT_COLUMNS.find(
        (candidate) => !indexByField.has(candidate.key) && candidate.aliases.includes(heading),
      ),
    );
  });

  // A schedule numbered only by "Loc No" — the import's old reading — keeps importing: with no Tower
  // No column, the location column is the tower number, as it always was.
  if (!indexByField.has("towerNo") && indexByField.has("locationNo")) {
    indexByField.set("towerNo", indexByField.get("locationNo")!);
    indexByField.delete("locationNo");
    result.columnMap.towerNo = result.columnMap.locationNo;
    delete result.columnMap.locationNo;
  }

  result.unmappedHeadings = headerRow
    .map((heading, columnIndex) => (usedColumns.has(columnIndex) ? "" : String(heading ?? "").trim()))
    .filter(Boolean);

  const missingRequired = TOWER_IMPORT_COLUMNS.filter(
    (column) => column.required && !indexByField.has(column.key),
  );
  if (missingRequired.length) {
    result.issues.push({
      row: headerIndex + 1,
      towerNo: "",
      message: `The sheet needs a ${missingRequired.map((column) => `"${column.label}"`).join(" and ")} column.`,
    });
    return result;
  }

  const cell = (row: readonly string[], field: keyof ProjectTowerDraft): string => {
    const index = indexByField.get(field);
    return index === undefined ? "" : String(row[index] ?? "").trim();
  };

  const seen = new Set(existingTowerNos.map((towerNo) => towerNo.trim().toLowerCase()));
  /** Tower numbers taken by earlier rows of this file, with the row that took each. */
  const fileTowers = new Map<string, number>();
  const projectLocations = new Set(existingLocationNos.map(foldKey).filter(Boolean));
  /** Location Nos taken by earlier rows of this file, with the row that took each. */
  const fileLocations = new Map<string, number>();

  // The strings the file draws (2026-12-15): each row strings on to the next, a bay ends a branch,
  // and a tower named again on a later row means "the line goes on from here" — 15 … 16, BAY-1, 15,
  // 17, BAY-2 is 15 stringing to 16 and to 17. `at` is where the line stands, `pending` the span
  // length that row gave.
  let at: { towerNo: string; bay: boolean } | null = null;
  let pending: number | undefined;
  const reach = (towerNo: string, bay: boolean, span: number | undefined) => {
    if (at && !at.bay) result.links.push({ from: at.towerNo, to: towerNo, ...(pending ? { lengthM: pending } : {}) });
    at = { towerNo, bay };
    pending = span;
  };

  rows.slice(headerIndex + 1).forEach((row, offset) => {
    const rowNumber = headerIndex + 2 + offset;
    if (!row.some((value) => String(value ?? "").trim())) return; // blank spacer row

    const towerNo = cell(row, "towerNo");
    if (!towerNo) {
      result.issues.push({ row: rowNumber, towerNo: "", message: "Tower number is blank." });
      at = null;
      return;
    }
    const span = parseNumber(cell(row, "spanToNextM"));
    if (span === null) {
      result.issues.push({ row: rowNumber, towerNo, message: `Span "${cell(row, "spanToNextM")}" is not a number.` });
      at = null;
      return;
    }
    // A number an earlier row of this file already used: the line goes on from that tower, its span
    // to the next row on this one.
    const earlierRow = fileTowers.get(towerNo.toLowerCase());
    if (earlierRow !== undefined) {
      result.continues.push({ row: rowNumber, towerNo, message: `The line goes on from ${towerNo} (row ${earlierRow}).` });
      at = { towerNo, bay: looksLikeBay(towerNo) };
      pending = span;
      return;
    }
    if (seen.has(towerNo.toLowerCase())) {
      fileTowers.set(towerNo.toLowerCase(), rowNumber);
      result.duplicates.push({
        row: rowNumber,
        towerNo,
        message: "Already in this project — skipped so recorded progress is not overwritten.",
      });
      reach(towerNo, looksLikeBay(towerNo), span);
      return;
    }

    const latitude = parseCoordinate(cell(row, "latitude"));
    const longitude = parseCoordinate(cell(row, "longitude"));

    // A rejected row breaks the strings there, rather than tying its neighbours together.
    if (latitude === null) {
      result.issues.push({ row: rowNumber, towerNo, message: `Latitude "${cell(row, "latitude")}" is not a coordinate.` });
      at = null;
      return;
    }
    if (longitude === null) {
      result.issues.push({ row: rowNumber, towerNo, message: `Longitude "${cell(row, "longitude")}" is not a coordinate.` });
      at = null;
      return;
    }

    const customFields: TowerCustomFieldValues = {};
    let customError = "";
    for (const field of ownFields) {
      const index = indexByCustomField.get(field.id);
      if (index === undefined) continue;
      const parsed = parseCustomFieldInput(field, String(row[index] ?? ""));
      if (parsed === undefined) continue;
      if (typeof parsed === "object") {
        customError = parsed.error;
        break;
      }
      customFields[field.id] = parsed;
    }
    if (customError) {
      result.issues.push({ row: rowNumber, towerNo, message: customError });
      at = null;
      return;
    }

    const locationNo = cell(row, "locationNo");
    if (locationNo) {
      const key = foldKey(locationNo);
      if (projectLocations.has(key)) {
        result.issues.push({ row: rowNumber, towerNo, message: `Location No ${locationNo} is already used by another tower.` });
        at = null;
        return;
      }
      const earlier = fileLocations.get(key);
      if (earlier !== undefined) {
        result.issues.push({ row: rowNumber, towerNo, message: `Location No ${locationNo} is also on row ${earlier} of this file.` });
        at = null;
        return;
      }
    }

    // "BAY-1", "Bay 2": a bay — the end of a line, with no tower work (2026-12-15).
    const bay = looksLikeBay(towerNo);
    const draft: ProjectTowerDraft = {
      ...(bay ? { kind: "bay" as const } : {}),
      ...(locationNo ? { locationNo } : {}),
      towerNo,
      towerType: cell(row, "towerType") || undefined,
      section: cell(row, "section") || undefined,
      location: cell(row, "location") || undefined,
      latitude,
      longitude,
      contractor: cell(row, "contractor") || undefined,
      spanToNextM: span,
      ...(Object.keys(customFields).length ? { customFields } : {}),
    };

    const errors = validateTowerDraft(draft, [], config);
    if (errors.length) {
      result.issues.push({ row: rowNumber, towerNo, message: errors[0].message });
      at = null;
      return;
    }

    seen.add(towerNo.toLowerCase());
    fileTowers.set(towerNo.toLowerCase(), rowNumber);
    if (locationNo) fileLocations.set(foldKey(locationNo), rowNumber);
    result.towers.push(draft);
    result.towerRows.push(rowNumber);
    reach(towerNo, bay, span);
  });

  // Kept in the file's order — the line's order once imported (the user, 2026-12-14: "it should be
  // as i upload"); sorting by the number in each name put "BAY-1" beside "Prop.1/0").
  return result;
}

/** What an import makes of the line's strings: each new tower's, and changes to towers already there. */
export interface TowerImportTopology {
  /** For each of `result.towers`, its own span list — left out where the next on the line is right. */
  spansTo: Array<TowerSpanLink[] | undefined>;
  /** Towers already on the project the file makes a bay, or strings on to somewhere new. */
  updates: Array<{ id: string; towerNo: string; kind?: "bay"; spansTo?: TowerSpanLink[] | null }>;
}

const sameLinks = (a: readonly TowerSpanLink[], b: readonly TowerSpanLink[]) =>
  a.length === b.length &&
  a.every((link, index) => link.towerId === b[index].towerId && (link.lengthM ?? 0) === (b[index].lengthM ?? 0));

/** The same structures, in the same order, whatever lengths they carry. */
const sameTargets = (a: readonly TowerSpanLink[], b: readonly TowerSpanLink[]) =>
  a.length === b.length && a.every((link, index) => link.towerId === b[index].towerId);

/**
 * The strings an import leaves (2026-12-15: "from a single tower we can take to multiple tower like
 * fro the 15 to 16 and 17 the they both will connected with the bay"). The file's links (each row to
 * the next, a repeated tower branching from itself, a bay ending a branch) become each tower's own
 * span list wherever they differ from what the line would give anyway — the next structure on it —
 * so a straight schedule stores nothing new. A whole schedule's links replace a tower's; a file of
 * extra towers adds to an existing tower's. Ids of the new towers are made before they are written,
 * so links can name them.
 */
export function planTowerImportTopology(
  result: Pick<TowerImportResult, "towers" | "links" | "duplicates">,
  existing: readonly ProjectTower[],
  placement: { ids: readonly string[]; order: TowerImportOrder },
): TowerImportTopology {
  const { ids, order } = placement;
  const idByNumber = new Map<string, string>();
  existing.forEach((tower) => idByNumber.set(foldKey(tower.towerNo), tower.id));
  result.towers.forEach((tower, index) => idByNumber.set(foldKey(tower.towerNo), ids[index]));

  // The line as it will stand: moved places and new towers included.
  const moved = new Map(order.moves.map((move) => [move.id, move.sequence]));
  const placed = [
    ...existing.map((tower) => ({
      id: tower.id,
      towerNo: tower.towerNo,
      locationNo: tower.locationNo,
      sequence: moved.get(tower.id) ?? tower.sequence,
    })),
    ...result.towers.map((tower, index) => ({
      id: ids[index],
      towerNo: tower.towerNo,
      locationNo: tower.locationNo,
      sequence: order.sequences[index] ?? 0,
    })),
  ].sort(compareTowers);
  const nextOf = new Map(placed.map((tower, index) => [tower.id, placed[index + 1]?.id]));

  const fileLinks = new Map<string, TowerSpanLink[]>();
  for (const link of result.links) {
    const from = idByNumber.get(foldKey(link.from));
    const to = idByNumber.get(foldKey(link.to));
    if (!from || !to || from === to) continue;
    const list = fileLinks.get(from) ?? [];
    if (!list.some((entry) => entry.towerId === to)) {
      list.push({ towerId: to, ...(link.lengthM ? { lengthM: link.lengthM } : {}) });
    }
    fileLinks.set(from, list);
  }
  const lastNewIndex = result.towers.length - 1;

  const spansTo = result.towers.map((tower, index): TowerSpanLink[] | undefined => {
    if (isBay(tower)) return undefined;
    const id = ids[index];
    const links = fileLinks.get(id) ?? [];
    const next = nextOf.get(id);
    const fallback: TowerSpanLink[] = next ? [{ towerId: next, ...(tower.spanToNextM ? { lengthM: tower.spanToNextM } : {}) }] : [];
    // The file's last tower of a file of extra towers strings to whatever the line puts after it.
    if (!links.length && index === lastNewIndex && !order.wholeSchedule) return undefined;
    return sameLinks(links, fallback) ? undefined : links;
  });

  const updates: TowerImportTopology["updates"] = [];
  const named = new Set(result.duplicates.map((duplicate) => foldKey(duplicate.towerNo)));
  for (const tower of existing) {
    if (!named.has(foldKey(tower.towerNo))) continue;
    const change: TowerImportTopology["updates"][number] = { id: tower.id, towerNo: tower.towerNo };
    if (!isBay(tower) && looksLikeBay(tower.towerNo)) change.kind = "bay";
    const bay = change.kind === "bay" || isBay(tower);
    const links = fileLinks.get(tower.id) ?? [];
    if (!bay && links.length) {
      const next = nextOf.get(tower.id);
      const fallback: TowerSpanLink[] = next ? [{ towerId: next, ...(tower.spanToNextM ? { lengthM: tower.spanToNextM } : {}) }] : [];
      const current = tower.spansTo ?? fallback;
      // A whole schedule says where every string goes; extra towers only add strings.
      const wanted = order.wholeSchedule
        ? links
        : [...current, ...links.filter((link) => !current.some((entry) => entry.towerId === link.towerId))];
      // A tower already stringing where the file says keeps its own lengths: an import leaves an
      // existing tower's details as they are, and only adds or changes where its strings go.
      const target = sameTargets(wanted, fallback) ? undefined : wanted;
      const stored = tower.spansTo;
      if (!(target === undefined ? stored === undefined : stored !== undefined && sameLinks(stored, target))) {
        change.spansTo = target ?? null;
      }
    }
    if (change.kind || change.spansTo !== undefined) updates.push(change);
  }
  return { spansTo, updates };
}

/** Where an import puts towers on the line: places for the new ones, and existing ones it moves. */
export interface TowerImportOrder {
  /** A place for each of `result.towers`, in that order. */
  sequences: number[];
  /** Towers already on the project that the file puts somewhere else. */
  moves: Array<{ id: string; towerNo: string; sequence: number }>;
  /** The file names every tower the project has, so its order is the line's order. */
  wholeSchedule: boolean;
}

/**
 * The line order an import leaves (the user, 2026-12-14: "it should be as i upload"). A file naming
 * every tower the project has — or the first file — is the schedule: its rows are the line, in their
 * order, towers already on the project moving to their row too (their progress untouched). A file of
 * extra towers adds them as `sequencesForNewTowers` does: by number on a line that runs by number,
 * else after the last tower, in the file's order.
 */
export function planTowerImportOrder(
  result: Pick<TowerImportResult, "towers" | "towerRows" | "duplicates">,
  existing: readonly Pick<ProjectTower, "id" | "towerNo" | "sequence">[],
): TowerImportOrder {
  const byNumber = new Map(existing.map((tower) => [foldKey(tower.towerNo), tower]));
  const named = result.duplicates
    .map((duplicate) => ({ row: duplicate.row, tower: byNumber.get(foldKey(duplicate.towerNo)) }))
    .filter((entry): entry is { row: number; tower: (typeof existing)[number] } => Boolean(entry.tower));
  const namedIds = new Set(named.map((entry) => entry.tower.id));
  const wholeSchedule = existing.every((tower) => namedIds.has(tower.id));

  if (!wholeSchedule) {
    return {
      sequences: sequencesForNewTowers(existing, result.towers.map((tower) => tower.towerNo)),
      moves: [],
      wholeSchedule,
    };
  }

  const rows: Array<{ row: number; index?: number; tower?: (typeof existing)[number] }> = [
    ...result.towers.map((_, index) => ({ row: result.towerRows[index] ?? index, index })),
    ...named,
  ].sort((a, b) => a.row - b.row);
  const sequences = new Array<number>(result.towers.length);
  const moves: TowerImportOrder["moves"] = [];
  rows.forEach((entry, position) => {
    const sequence = position + 1;
    if (entry.index !== undefined) sequences[entry.index] = sequence;
    else if (entry.tower && entry.tower.sequence !== sequence) {
      moves.push({ id: entry.tower.id, towerNo: entry.tower.towerNo, sequence });
    }
  });
  return { sequences, moves, wholeSchedule };
}

/**
 * Splits delimited text into rows of cells, honouring quoted fields that contain the delimiter or a
 * line break. Written out rather than using `split(",")` because a location column routinely holds
 * "Village ABC, Dist XYZ", which a naive split shifts every following column by one.
 */
export function parseDelimitedText(text: string, delimiter = ","): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let inQuotes = false;

  for (let index = 0; index < text.length; index += 1) {
    const char = text[index];
    if (inQuotes) {
      if (char === '"') {
        if (text[index + 1] === '"') {
          field += '"';
          index += 1;
        } else {
          inQuotes = false;
        }
      } else {
        field += char;
      }
      continue;
    }
    if (char === '"') {
      inQuotes = true;
    } else if (char === delimiter) {
      row.push(field);
      field = "";
    } else if (char === "\n") {
      row.push(field);
      rows.push(row);
      row = [];
      field = "";
    } else if (char !== "\r") {
      field += char;
    }
  }
  if (field || row.length) {
    row.push(field);
    rows.push(row);
  }
  return rows;
}

/** Guesses the delimiter from the header line, so tab- and semicolon-separated exports also load. */
export function detectDelimiter(text: string): string {
  const firstLine = text.split(/\r?\n/, 1)[0] ?? "";
  const counts: Array<[string, number]> = [
    [",", (firstLine.match(/,/g) ?? []).length],
    ["\t", (firstLine.match(/\t/g) ?? []).length],
    [";", (firstLine.match(/;/g) ?? []).length],
  ];
  counts.sort((a, b) => b[1] - a[1]);
  return counts[0][1] > 0 ? counts[0][0] : ",";
}
