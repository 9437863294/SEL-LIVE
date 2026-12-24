/**
 * Settings › Clients: the clients as rows (search, status, order, Excel) and the New / Edit client
 * form — what it holds, what is wrong with it, and what a save writes.
 *
 * The form and the page run the same checks. The form shows them beside the fields; the page runs
 * them again on a list it has just read, because somebody else may have added the client meanwhile.
 *
 * Pure (no Firebase, no React), so the rules run under `node --test`.
 */

import { compareRows, type SortField, type SortSetting } from "./list-sort.ts";
import { checkGstin, isValidPan, normaliseTaxId } from "./statutory.ts";
import type { Client, ContactPerson } from "./types.ts";

/** A stored client. Records from before December 2026 have no `pinCode`. */
export type ClientRecord = Client & { pinCode?: string };

/** A field's Field Control entry. */
export interface ClientFieldSetting {
  label: string;
  visible: boolean;
  required: boolean;
}

/* ── The form ──────────────────────────────────────────────────────────────────────────────── */

/** In the order the form asks for them — the first problem is the first one met. */
const FIELD_ORDER = [
  "name",
  "gstin",
  "pan",
  "address",
  "pinCode",
  "contactName",
  "contactPhone",
  "contactEmail",
  "paymentTermsDays",
  "retentionPct",
  "defaultTdsPct",
  "warrantyMonths",
  "ldRatePct",
  "ldCapPct",
  "performanceSecurityPct",
  "inspectionRegime",
] as const;

/** The form's fields, by their Field Control key. */
export type ClientFormField = (typeof FIELD_ORDER)[number];
export type ClientStatus = Client["status"];
export type ClientForm = Record<ClientFormField, string> & { status: ClientStatus };

const PERCENT_FIELDS = ["retentionPct", "defaultTdsPct", "ldRatePct", "ldCapPct", "performanceSecurityPct"] as const;
const COUNT_FIELDS = ["paymentTermsDays", "warrantyMonths"] as const;
const NUMBER_FIELDS = [...COUNT_FIELDS, ...PERCENT_FIELDS] as const;
type NumberField = (typeof NUMBER_FIELDS)[number];
const CONTACT_FIELDS = ["contactName", "contactPhone", "contactEmail"] as const;

const isOneOf = <T extends string>(list: readonly T[], key: string): key is T => (list as readonly string[]).includes(key);

export const EMPTY_CLIENT_FORM: ClientForm = {
  name: "",
  gstin: "",
  pan: "",
  address: "",
  pinCode: "",
  contactName: "",
  contactPhone: "",
  contactEmail: "",
  paymentTermsDays: "",
  retentionPct: "",
  defaultTdsPct: "",
  warrantyMonths: "",
  ldRatePct: "",
  ldCapPct: "",
  performanceSecurityPct: "",
  inspectionRegime: "",
  status: "Active",
};

const text = (value: unknown): string => (value === null || value === undefined ? "" : String(value).trim());

export function clientToForm(client: ClientRecord): ClientForm {
  const contact = client.contacts?.[0];
  return {
    name: text(client.name),
    gstin: normaliseTaxId(client.gstin),
    pan: normaliseTaxId(client.pan),
    address: text(client.addresses?.[0]),
    pinCode: text(client.pinCode),
    contactName: text(contact?.name),
    contactPhone: text(contact?.mobile),
    contactEmail: text(contact?.email),
    paymentTermsDays: text(client.paymentTermsDays),
    retentionPct: text(client.retentionPct),
    defaultTdsPct: text(client.defaultTdsPct),
    warrantyMonths: text(client.warrantyMonths),
    ldRatePct: text(client.ldRatePct),
    ldCapPct: text(client.ldCapPct),
    performanceSecurityPct: text(client.performanceSecurityPct),
    inspectionRegime: text(client.inspectionRegime),
    status: client.status === "Inactive" ? "Inactive" : "Active",
  };
}

/** Whether anything typed would be lost. */
export const isClientFormChanged = (form: ClientForm, initial: ClientForm): boolean =>
  form.status !== initial.status || FIELD_ORDER.some((key) => form[key].trim() !== initial[key].trim());

/* ── What is wrong with it ─────────────────────────────────────────────────────────────────── */

export type ClientFormProblems = Partial<Record<ClientFormField, string>>;

/** Same words whatever the capitals and the spacing. */
const sameKey = (value: unknown): string => text(value).replace(/\s+/g, " ").toLowerCase();

/** Ten digits (with 0 or 91 in front if they like), or + and a country code. */
const PHONE_PATTERN = /^(?:(?:0|91)?[1-9]\d{9}|\+[1-9]\d{7,14})$/;
const EMAIL_PATTERN = /^[^\s@,;<>]+@[^\s@,;<>]+\.[^\s@,;<>]{2,}$/;
const PIN_PATTERN = /^[1-9]\d{5}$/;

/** What is wrong with one value by itself, blank being nothing wrong. */
function formatProblem(key: ClientFormField, value: string): string | undefined {
  if (!value) return undefined;
  if (key === "gstin") return checkGstin(value).error;
  if (key === "pan") return isValidPan(value) ? undefined : "A PAN has 10 characters, like ABCDE1234F.";
  if (key === "pinCode") return PIN_PATTERN.test(value) ? undefined : "A PIN code has 6 digits, like 751012.";
  if (key === "contactPhone") {
    return PHONE_PATTERN.test(value.replace(/[\s().-]/g, ""))
      ? undefined
      : "Enter 10 digits (with the STD code for a landline), or + and the country code.";
  }
  if (key === "contactEmail") {
    return EMAIL_PATTERN.test(value) ? undefined : "Enter one full email address, like accounts@client.com.";
  }
  if (isOneOf(PERCENT_FIELDS, key)) {
    const number = Number(value);
    return number >= 0 && number <= 100 ? undefined : "Enter a number from 0 to 100.";
  }
  if (isOneOf(COUNT_FIELDS, key)) {
    const number = Number(value);
    return number >= 0 && Number.isFinite(number) ? undefined : "Enter a number, 0 or more.";
  }
  return undefined;
}

interface ClientFormContext {
  form: ClientForm;
  /** The client being changed, as it was when the form was opened; null for a new one. */
  editing: ClientRecord | null;
  /** Every client, this one included. */
  clients: readonly ClientRecord[];
  setting: (key: string) => ClientFieldSetting;
}

/** Tells which values are still what was stored when the form was opened. */
function keptValues({ form, editing }: Pick<ClientFormContext, "form" | "editing">): (key: ClientFormField) => boolean {
  if (!editing) return () => false;
  const initial = clientToForm(editing);
  return (key) => form[key].trim() === initial[key].trim();
}

/**
 * What stops a save, by field. A value that was already stored like that does not: somebody who only
 * changes the payment terms should not have to find out the right GSTIN first (see
 * `clientFormNotes`, which still says so).
 */
export function clientFormProblems({ form, editing, clients, setting }: ClientFormContext): ClientFormProblems {
  const problems: ClientFormProblems = {};
  const isShown = (key: ClientFormField) => key === "name" || setting(key).visible !== false;
  const isKept = keptValues({ form, editing });

  const name = form.name.trim();
  if (!name) {
    problems.name = "Enter the client's name.";
  } else if (
    !isKept("name") &&
    clients.some((client) => client.id !== editing?.id && sameKey(client.name) === sameKey(name))
  ) {
    problems.name = `A client named "${name}" already exists.`;
  }

  for (const key of FIELD_ORDER) {
    if (key === "name" || !isShown(key)) continue;
    const value = form[key].trim();
    const wrong = isKept(key) ? undefined : formatProblem(key, value);
    if (wrong) problems[key] = wrong;
    // Field Control may make an optional field required.
    else if (!value && setting(key).required) problems[key] = `${setting(key).label} is required.`;
  }

  // Characters 3 to 12 of a GSTIN are its holder's PAN.
  const gstin = checkGstin(form.gstin);
  const pan = normaliseTaxId(form.pan);
  if (isShown("pan") && !problems.pan && pan && gstin.valid && gstin.pan !== pan && !(isKept("pan") && isKept("gstin"))) {
    problems.pan = `The PAN inside this GSTIN is ${gstin.pan}.`;
  }

  const rate = form.ldRatePct.trim();
  const cap = form.ldCapPct.trim();
  if (rate && cap && !problems.ldRatePct && !problems.ldCapPct && !(isKept("ldRatePct") && isKept("ldCapPct"))) {
    // Said beside whichever of the two can be seen.
    if (Number(rate) > Number(cap)) {
      problems[isShown("ldRatePct") ? "ldRatePct" : "ldCapPct"] = "The LD rate is above the LD cap.";
    }
  }

  return problems;
}

export function firstClientProblem(problems: ClientFormProblems): { field: ClientFormField; message: string } | null {
  for (const field of FIELD_ORDER) {
    const message = problems[field];
    if (message) return { field, message };
  }
  return null;
}

/** Another client with this GSTIN: a second office of one company, or the same client entered twice. */
export function clientWithSameGstin(
  form: Pick<ClientForm, "gstin">,
  editing: Pick<ClientRecord, "id"> | null,
  clients: readonly ClientRecord[],
): ClientRecord | undefined {
  const gstin = normaliseTaxId(form.gstin);
  return gstin
    ? clients.find((client) => client.id !== editing?.id && normaliseTaxId(client.gstin) === gstin)
    : undefined;
}

/** Whether the GSTIN is one this save brings in, so a match with another client is worth a question. */
export const isNewGstin = (form: Pick<ClientForm, "gstin">, editing: ClientRecord | null): boolean =>
  normaliseTaxId(form.gstin) !== "" && normaliseTaxId(form.gstin) !== normaliseTaxId(editing?.gstin);

/** Worth saying beside a field without holding up the save. */
export function clientFormNotes({ form, editing, clients, setting }: ClientFormContext): ClientFormProblems {
  const notes: ClientFormProblems = {};
  const isKept = keptValues({ form, editing });
  for (const key of FIELD_ORDER) {
    if (key === "name" || !isKept(key) || setting(key).visible === false) continue;
    const wrong = formatProblem(key, form[key].trim());
    if (wrong) notes[key] = wrong;
  }
  if (!notes.gstin) {
    const twin = clientWithSameGstin(form, editing, clients);
    const { stateName } = checkGstin(form.gstin);
    if (twin) notes.gstin = `${text(twin.name) || "Another client"} has this GSTIN too.`;
    else if (stateName) notes.gstin = `Registered in ${stateName}.`;
  }
  return notes;
}

/* ── What a save writes ────────────────────────────────────────────────────────────────────── */

const numberOf = (value: string): number | null => (value.trim() ? Number(value.trim()) : null);

/** The stored value of a plain field. The address and the contact are lists, and are written below. */
const valueOf = (key: Exclude<ClientFormField, "address" | (typeof CONTACT_FIELDS)[number]>, form: ClientForm) => {
  if (isOneOf(NUMBER_FIELDS, key)) return numberOf(form[key]);
  return key === "gstin" || key === "pan" ? normaliseTaxId(form[key]) : form[key].trim();
};

/** The first address and the first contact are the form's; any others a record has are kept. */
const addressesOf = (form: ClientForm, stored: ClientRecord | null): string[] => {
  const others = (stored?.addresses ?? []).slice(1);
  return form.address.trim() ? [form.address.trim(), ...others] : others;
};

function contactsOf(form: ClientForm, stored: ClientRecord | null, newId: string): ContactPerson[] {
  const [first, ...others] = stored?.contacts ?? [];
  const name = form.contactName.trim();
  const mobile = form.contactPhone.trim();
  const email = form.contactEmail.trim();
  if (!name && !mobile && !email) return others;
  return [{ ...(first ?? { id: newId, type: "Project" as const, title: "" }), name, mobile, email }, ...others];
}

/** A new client's record, less the timestamps. The contact and the PIN code are left out when there is none. */
export function newClientRecord(form: ClientForm, contactId: string): Record<string, unknown> {
  const contacts = contactsOf(form, null, contactId);
  return {
    name: valueOf("name", form),
    gstin: valueOf("gstin", form),
    pan: valueOf("pan", form),
    addresses: addressesOf(form, null),
    paymentTermsDays: valueOf("paymentTermsDays", form),
    retentionPct: valueOf("retentionPct", form),
    defaultTdsPct: valueOf("defaultTdsPct", form),
    warrantyMonths: valueOf("warrantyMonths", form),
    ldRatePct: valueOf("ldRatePct", form),
    ldCapPct: valueOf("ldCapPct", form),
    performanceSecurityPct: valueOf("performanceSecurityPct", form),
    inspectionRegime: valueOf("inspectionRegime", form),
    status: form.status,
    ...(contacts.length ? { contacts } : {}),
    ...(form.pinCode.trim() ? { pinCode: form.pinCode.trim() } : {}),
  };
}

/**
 * Only what this person changed since the form was opened, so two people who edit different parts of
 * one client do not undo each other.
 */
export function clientChanges({
  form,
  opened,
  current,
  contactId,
}: {
  form: ClientForm;
  /** The client as it was when the form was opened. */
  opened: ClientRecord;
  /** The client as it is stored now, for the addresses and contacts the form does not show. */
  current: ClientRecord;
  /** The id for a contact the client did not have. */
  contactId: string;
}): Record<string, unknown> {
  const isKept = keptValues({ form, editing: opened });
  const changes: Record<string, unknown> = {};
  for (const key of FIELD_ORDER) {
    if (isKept(key)) continue;
    if (key === "address") changes.addresses = addressesOf(form, current);
    else if (isOneOf(CONTACT_FIELDS, key)) changes.contacts = contactsOf(form, current, contactId);
    else changes[key] = valueOf(key, form);
  }
  if (form.status !== clientToForm(opened).status) changes.status = form.status;
  return changes;
}

/**
 * A client as the activity log compares it: with the contact the form shows on its own. Of a list
 * the log keeps the names alone, so a changed phone number would not be in it.
 */
export function clientForLog({ contacts, ...client }: Record<string, unknown>): Record<string, unknown> {
  return Array.isArray(contacts) ? { ...client, contact: contacts[0] ?? null } : client;
}

/* ── The register ──────────────────────────────────────────────────────────────────────────── */

export type ClientRow = { id: string; status: ClientStatus } & Record<Exclude<ClientFormField, NumberField>, string> &
  Record<NumberField, number | null>;

export function buildClientRows(clients: readonly ClientRecord[]): ClientRow[] {
  return clients.map((client) => {
    const { status, ...form } = clientToForm(client);
    const numbers = Object.fromEntries(
      NUMBER_FIELDS.map((key) => {
        const number = numberOf(form[key]);
        return [key, number !== null && Number.isFinite(number) ? number : null];
      }),
    ) as Record<NumberField, number | null>;
    return { ...form, ...numbers, id: client.id, status, name: form.name || "Unnamed client" };
  });
}

export interface ClientFilters {
  search: string;
  /** "all", "Active" or "Inactive". */
  status: string;
}

export const NO_CLIENT_FILTERS: ClientFilters = { search: "", status: "all" };

/** Every word typed must be found somewhere in the row, in any order. */
export function filterClientRows(rows: readonly ClientRow[], filters: ClientFilters): ClientRow[] {
  const words = filters.search.toLowerCase().split(/\s+/).filter(Boolean);
  return rows.filter((row) => {
    if (filters.status !== "all" && row.status !== filters.status) return false;
    if (words.length === 0) return true;
    const haystack = [
      row.name,
      row.gstin,
      row.pan,
      row.address,
      row.pinCode,
      row.contactName,
      row.contactPhone,
      row.contactEmail,
      row.inspectionRegime,
    ]
      .join(" ")
      .toLowerCase();
    return words.every((word) => haystack.includes(word));
  });
}

export const DEFAULT_CLIENT_SORT: SortSetting = { field: "name", direction: "asc" };

const SORTED_BY = ["name", "contactName", "paymentTermsDays", "retentionPct", "warrantyMonths"] as const;

export const clientSortFields = (label: (key: string) => string): SortField[] =>
  SORTED_BY.map((key) => ({ key, label: label(key), type: isOneOf(NUMBER_FIELDS, key) ? "number" : "text" }));

export function sortClientRows(rows: readonly ClientRow[], sort: SortSetting): ClientRow[] {
  const key = SORTED_BY.find((option) => option === sort.field) ?? "name";
  const field: SortField = { key, label: "", type: isOneOf(NUMBER_FIELDS, key) ? "number" : "text" };
  return [...rows].sort(
    (a, b) =>
      compareRows(a, b, field, sort.direction) ||
      a.name.localeCompare(b.name, undefined, { sensitivity: "base", numeric: true }),
  );
}

export interface ClientColumn {
  key: Exclude<ClientFormField, "name">;
  /** The field's own label, with its unit. */
  header: string;
  isNumber: boolean;
  /** Of the Excel column. */
  width: number;
}

/** The register's columns, what people look up first; each with the width of its Excel column. */
const COLUMN_WIDTHS: ReadonlyArray<[ClientColumn["key"], number]> = [
  ["gstin", 20],
  ["contactName", 26],
  ["contactPhone", 18],
  ["paymentTermsDays", 14],
  ["retentionPct", 14],
  ["defaultTdsPct", 14],
  ["warrantyMonths", 14],
  ["ldRatePct", 14],
  ["ldCapPct", 14],
  ["performanceSecurityPct", 16],
  ["contactEmail", 30],
  ["pan", 14],
  ["inspectionRegime", 40],
  ["address", 44],
  ["pinCode", 12],
];

/** A renamed field may have lost its unit, and a bare "5" in a column says nothing. */
const withUnit = (key: ClientFormField, label: string): string => {
  const [unit, found] = isOneOf(PERCENT_FIELDS, key)
    ? [key === "ldRatePct" ? "% a week" : "%", "%"]
    : key === "paymentTermsDays"
      ? ["days", "day"]
      : key === "warrantyMonths"
        ? ["months", "month"]
        : ["", ""];
  return unit && !label.toLowerCase().includes(found) ? `${label} (${unit})` : label;
};

/** The columns some client has a value in; one nobody has filled in is only width. */
export function clientColumns(rows: readonly ClientRow[], label: (key: string) => string): ClientColumn[] {
  return COLUMN_WIDTHS.filter(([key]) => rows.some((row) => row[key] !== "" && row[key] !== null)).map(([key, width]) => ({
    key,
    width,
    header: withUnit(key, label(key)),
    isNumber: isOneOf(NUMBER_FIELDS, key),
  }));
}

export function clientExport(rows: readonly ClientRow[], columns: readonly ClientColumn[], nameLabel: string) {
  return {
    columns: [
      { header: nameLabel, key: "name", width: 40 },
      { header: "Status", key: "status", width: 11 },
      ...columns.map(({ key, header, width }) => ({ header, key, width })),
    ],
    rows: rows.map((row): Record<string, unknown> => ({ ...row })),
  };
}
