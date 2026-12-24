/**
 * Adding BOQ lines by hand: the boxes of the form, what is wrong with them and what is stored.
 *
 * What is refused and what is stored are the page's own rules, moved here unchanged:
 *   - Scope 1 + Scope 2 + BOQ SL No names a line. One the BOQ holds, or the list of lines waiting
 *     to be saved, is refused.
 *   - A blank number is stored as 0, and a blank Total Amount as QTY × Unit Rate.
 *   - F&I Price is Budget Price × F&I %, Total Budget Price is Budget Price × QTY.
 * A number that cannot be read is refused; it used to be stored as 0 without a word.
 *
 * Pure — no Firebase, no React — so it is tested with `node --experimental-strip-types --test`.
 */

import { boqBudgetValues, boqNumber, boqScopeKey, boqSlNo, formatBoqNumber } from "./project-management-boq-register.ts";

type SourceRecord = Readonly<Record<string, unknown>>;

/** Every box, in the order it is filled in, and the name its value is stored under. */
export const BOQ_ADD_FIELDS = {
  subDivision: "Sub-Division",
  site: "Site",
  scope1: "Scope 1",
  scope2: "Scope 2",
  category1: "Category 1",
  category2: "Category 2",
  category3: "Category 3",
  erpSlNo: "ERP SL NO",
  boqSlNo: "BOQ SL No",
  description: "Description",
  unit: "Unit",
  qty: "QTY",
  unitRate: "Unit Rate",
  totalAmount: "Total Amount",
  budgetPrice: "Budget Price",
  fiPercentage: "F&I %",
  startDate: "Start Date",
  endDate: "End Date",
  mdl: "MDL",
} as const;

export type BoqAddKey = keyof typeof BOQ_ADD_FIELDS;
export const BOQ_ADD_KEYS = Object.keys(BOQ_ADD_FIELDS) as BoqAddKey[];

/** The form as it is typed. */
export type BoqAddText = Readonly<Record<BoqAddKey, string>>;

/** One box as Settings › Field Control has it. */
export interface BoqAddSetting {
  visible: boolean;
  required: boolean;
  label: string;
}

/** One line on the list, not in the BOQ yet. */
export interface BoqAddLine {
  id: string;
  /** As typed, for changing it again. */
  text: BoqAddText;
  /** As it will be stored. */
  data: Readonly<Record<string, string | number>>;
}

const NUMBER_KEYS: ReadonlySet<BoqAddKey> = new Set(["qty", "unitRate", "totalAmount", "budgetPrice", "fiPercentage"]);

/** Where a line belongs. Lines come in runs, so these stay as they are for the next one. */
const PLACE_KEYS: ReadonlySet<BoqAddKey> = new Set([
  "subDivision",
  "site",
  "scope1",
  "scope2",
  "category1",
  "category2",
  "category3",
]);

/** A blank form, or the one for the line after `before`. */
export const newBoqAddText = (before?: BoqAddText): BoqAddText =>
  Object.fromEntries(
    BOQ_ADD_KEYS.map((key) => [key, before && PLACE_KEYS.has(key) ? before[key] : key === "mdl" ? "No" : ""]),
  ) as BoqAddText;

export const isBoqAddChanged = (opened: BoqAddText, text: BoqAddText): boolean =>
  BOQ_ADD_KEYS.some((key) => opened[key] !== text[key]);

/* ── The lines the BOQ holds ────────────────────────────────────────────────────────────────── */

const inScopes = (record: SourceRecord, serial: unknown): string =>
  [record["Scope 1"], record["Scope 2"], serial].map(boqScopeKey).join("__");

/** What names a line here: both scopes and the client's serial. */
export const boqSerialKey = (record: SourceRecord): string => inScopes(record, boqSlNo(record));

/** The boxes that say the same thing on line after line. */
const CHOICE_KEYS = [...PLACE_KEYS, "unit"] as const satisfies readonly BoqAddKey[];

export interface BoqHeldLines {
  /** `boqSerialKey` → the description of the line that has it. */
  serials: ReadonlyMap<string, string>;
  /** Both scopes and ERP SL NO, by which an import tells lines apart → that line's description. */
  erpNumbers: ReadonlyMap<string, string>;
  /** What the BOQ writes in these boxes already, to choose from: a scope misspelt is a new scope. */
  choices: Readonly<Partial<Record<BoqAddKey, readonly string[]>>>;
}

const WORDS = new Intl.Collator("en-IN", { numeric: true, sensitivity: "base" });

export function boqHeldLines(items: readonly SourceRecord[]): BoqHeldLines {
  const serials = new Map<string, string>();
  const erpNumbers = new Map<string, string>();
  const spellings = new Map(CHOICE_KEYS.map((key) => [key, new Map<string, string>()]));
  const addFirst = (map: Map<string, string>, key: string, value: string) => {
    if (!map.has(key)) map.set(key, value);
  };

  for (const item of items) {
    const description = String(item.Description ?? "").trim();
    if (boqSlNo(item)) addFirst(serials, boqSerialKey(item), description);
    const erpNumber = item["ERP SL NO"];
    if (boqScopeKey(erpNumber)) addFirst(erpNumbers, inScopes(item, erpNumber), description);
    for (const [key, seen] of spellings) {
      const value = String(item[BOQ_ADD_FIELDS[key]] ?? "").trim();
      if (boqScopeKey(value)) addFirst(seen, boqScopeKey(value), value);
    }
  }
  return {
    serials,
    erpNumbers,
    choices: Object.fromEntries(
      [...spellings].map(([key, seen]) => [key, [...seen.values()].sort(WORDS.compare)]),
    ),
  };
}

/* ── Money ──────────────────────────────────────────────────────────────────────────────────── */

const roundMoney = (value: number) => Math.round(value * 100) / 100;

/** What the form comes to so far. */
export function boqAddAmounts(text: BoqAddText) {
  const quantity = boqNumber(text.qty) ?? 0;
  const rate = boqNumber(text.unitRate) ?? 0;
  const calculated = roundMoney(quantity * rate);
  const isTyped = text.totalAmount.trim() !== "";
  const { fiPrice, totalBudgetPrice } = boqBudgetValues({
    "Budget Price": text.budgetPrice,
    "F&I %": text.fiPercentage,
    QTY: text.qty,
  });
  return {
    amount: isTyped ? (boqNumber(text.totalAmount) ?? 0) : calculated,
    /** A Total Amount typed over QTY × Unit Rate. */
    isTyped,
    /** QTY × Unit Rate, where the Total Amount typed says something else; null when they agree. */
    mismatch:
      isTyped && quantity && rate && Math.abs(calculated - (boqNumber(text.totalAmount) ?? 0)) >= 0.01
        ? calculated
        : null,
    fiPrice,
    totalBudgetPrice,
  };
}

/* ── Checking ───────────────────────────────────────────────────────────────────────────────── */

export interface BoqAddCheck {
  /** Why the line cannot be added, per box. */
  problems: Partial<Record<BoqAddKey, string>>;
  /** What to know about a line that can be. */
  notes: Partial<Record<BoqAddKey, string>>;
  data: BoqAddLine["data"];
}

/** A year typed with two digits is kept by a date box as the year 26. */
const isOddYear = (date: string) => date !== "" && !/^(19|20|21)\d\d-/.test(date);

export function checkBoqAddText({
  text,
  setting,
  held,
  others,
}: {
  text: BoqAddText;
  setting: (key: BoqAddKey) => BoqAddSetting;
  held: BoqHeldLines;
  /** The other lines on the list: all of them but the one being changed. */
  others: readonly BoqAddLine[];
}): BoqAddCheck {
  const problems: BoqAddCheck["problems"] = {};
  const notes: BoqAddCheck["notes"] = {};
  const data: Record<string, string | number> = {};
  const labelOf = (key: BoqAddKey) => setting(key).label;

  for (const key of BOQ_ADD_KEYS) {
    const typed = text[key].trim();
    const isNumber = NUMBER_KEYS.has(key);
    const value = boqNumber(typed);
    data[BOQ_ADD_FIELDS[key]] = isNumber ? (value ?? 0) : typed;

    const { visible, required, label } = setting(key);
    if (!typed) {
      if (visible && required) problems[key] = `${label} is required.`;
    } else if (isNumber) {
      if (value === null) problems[key] = "Enter a number, for example 1200.5.";
      else if (key === "qty" && value <= 0) problems[key] = "Enter a quantity above zero.";
      else if (value < 0) problems[key] = `${label} cannot be below zero.`;
      else if (key === "fiPercentage" && value > 100) problems[key] = `${label} cannot be more than 100.`;
    }
  }

  const { amount, mismatch, fiPrice, totalBudgetPrice } = boqAddAmounts(text);
  data["Total Amount"] = amount;
  data["F&I Price"] = fiPrice;
  data["Total Budget Price"] = totalBudgetPrice;
  if (mismatch !== null) {
    notes.totalAmount = `${labelOf("qty")} × ${labelOf("unitRate")} comes to ${formatBoqNumber(mismatch)}.`;
  }

  for (const key of ["startDate", "endDate"] as const) {
    if (isOddYear(text[key])) problems[key] ??= "Check the year of this date.";
  }
  const { startDate, endDate } = text;
  if (startDate && endDate && endDate < startDate) {
    problems.endDate ??= `${labelOf("endDate")} is before ${labelOf("startDate")}.`;
  } else if (Boolean(startDate) !== Boolean(endDate)) {
    // Costing refuses to save a line with one date and not the other, whatever is being changed.
    notes[startDate ? "endDate" : "startDate"] = "Changing this line later will ask for both dates.";
  }

  if (text.boqSlNo.trim()) {
    const key = boqSerialKey(data);
    const holder = held.serials.get(key);
    if (holder !== undefined) {
      problems.boqSlNo = `Already in the BOQ, in the same scopes: ${holder || "a line with no description"}.`;
    } else if (others.some((line) => boqSerialKey(line.data) === key)) {
      problems.boqSlNo = "Already on the list, in the same scopes.";
    }
  }
  if (text.erpSlNo.trim()) {
    const key = inScopes(data, data["ERP SL NO"]);
    const holder =
      held.erpNumbers.get(key) ??
      others.find((line) => inScopes(line.data, line.data["ERP SL NO"]) === key)?.data.Description;
    if (holder !== undefined) {
      notes.erpSlNo = `Another line of the same scopes has this ${labelOf("erpSlNo")}: ${holder || "no description"}. An import tells lines apart by it.`;
    }
  }
  return { problems, notes, data };
}

/* ── The list ───────────────────────────────────────────────────────────────────────────────── */

/**
 * What each box is called at the head of the list. Two boxes given one name in Settings are told
 * apart by the name they are stored under.
 */
export function boqAddHeadings(setting: (key: BoqAddKey) => BoqAddSetting): Record<BoqAddKey, string> {
  const used = new Set<string>();
  return Object.fromEntries(
    BOQ_ADD_KEYS.map((key) => {
      const { label } = setting(key);
      const heading = used.has(label) ? `${label} (${BOQ_ADD_FIELDS[key]})` : label;
      used.add(heading);
      return [key, heading];
    }),
  ) as Record<BoqAddKey, string>;
}

/** What the list adds up to. Quantities only while every line is measured in the same unit. */
export function boqAddTotals(lines: readonly BoqAddLine[]) {
  const sum = (name: string) => lines.reduce((total, { data }) => total + (boqNumber(data[name]) ?? 0), 0);
  const units = new Set(lines.map(({ data }) => boqScopeKey(data.Unit)));
  return {
    amount: sum("Total Amount"),
    budget: sum("Total Budget Price"),
    quantity: units.size === 1 ? { value: sum("QTY"), unit: String(lines[0].data.Unit) } : null,
  };
}
