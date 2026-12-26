/**
 * What the App Assistant may look up: one `DataSource` per kind of record ("Personal insurance
 * policies", "Bank payments"). A source says which fields exist, who may ask, and which of the rows
 * each person may see. The assistant can only read through these; it cannot name a collection, a
 * field or a record that no source offers.
 *
 * Rules for a source:
 *  - `open` and `visible` follow the module's own screens. Where the screens and `firestore.rules`
 *    differ, use the stricter one. `visible` has no default on purpose: say who sees a row, every time.
 *  - Read only the fields named in `read.all(collection, fields)`. Never offer pay, bank account or
 *    card numbers, tax or identity numbers, passwords, tokens, phone numbers or home addresses.
 *  - Reuse the module's own functions for "due", "status" and "outstanding", so an answer agrees with
 *    the screen. Pass them `local(...)` dates (see kit.ts), because the server runs in UTC.
 *  - No Firebase import: everything comes through `Reader`, so the tests run on made-up rows.
 */

/** Dates are 'YYYY-MM-DD', as the calendar reads in India. */
export type DataValue = string | number | boolean | string[] | null;

export type FieldType = 'text' | 'date' | 'money' | 'number' | 'yesno' | 'list';

export interface DataField {
  key: string;
  label: string;
  type: FieldType;
  /** Said to Claude: what the field means, when the label does not. */
  about?: string;
  /** Every value the field takes, when they are few. */
  values?: readonly string[];
}

export interface DataRow {
  id: string;
  /** The page that shows this record, or the register it is on. */
  href?: string;
  values: Record<string, DataValue>;
  /** What `visible` decides from (ids of people, projects, departments). Never sent to Claude. */
  scope: Record<string, unknown>;
}

export interface RawDoc {
  id: string;
  /** The full path: "loans/l1/emis/e1". */
  path: string;
  /** Timestamps arrive as `Date`. */
  data: Record<string, unknown>;
}

export interface Reader {
  /** Every document of a top-level collection, with only these fields (dotted paths allowed). */
  all(collection: string, fields: readonly string[]): Promise<RawDoc[]>;
  /**
   * `all`, but only documents whose `dateField` (stored as 'YYYY-MM-DD' text) is `from` or later: for
   * collections that grow every day, such as attendance. Say the limit in the source's `about`.
   */
  recent(collection: string, fields: readonly string[], dateField: string, from: string): Promise<RawDoc[]>;
  /** Every document of the subcollections with this name, under any parent. */
  group(name: string, fields: readonly string[]): Promise<RawDoc[]>;
  /** One document, or null. */
  one(path: string): Promise<RawDoc | null>;
}

export interface DataViewer {
  userId: string;
  organizationId: string;
  roleNames: readonly string[];
  projectIds: readonly string[];
  departmentIds: readonly string[];
  permissions: Readonly<Record<string, readonly string[]>>;
  /** `useAuthorization().can`, on the server: older names included, `scope` a project or department id. */
  can(action: string, resource: string, scope?: string): boolean;
  /** Holds any action on any of these resources. */
  holdsAny(...resources: string[]): boolean;
}

export interface DataSource {
  /** Short and plain, used by Claude to name it: 'personal_policies'. */
  id: string;
  /** The permission module it belongs to ("Insurance"), which an administrator can close. */
  module: string;
  title: string;
  /** One or two sentences: what a row is, and which questions it answers. */
  about: string;
  fields: readonly DataField[];
  /** The field that names a row on a button ("policy_no"). */
  name: string;
  /** The fields sent when a list is asked for; `open_record` sends them all. */
  brief: readonly string[];
  /** May this person ask about these records at all. */
  open(viewer: DataViewer): boolean;
  /** Every row, whoever asks. Shared between people for a minute, so nothing here may depend on the viewer. */
  load(read: Reader, today: string): Promise<DataRow[]>;
  /** The rows this person may see. */
  visible(viewer: DataViewer, read: Reader): ((row: DataRow) => boolean) | Promise<(row: DataRow) => boolean>;
}
