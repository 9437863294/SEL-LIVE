/**
 * The lookups Claude may ask for, and the answers it gets. Everything is read-only, and everything
 * goes through `rowsFor`, which hands over only the rows this person may see. Built for one question
 * and thrown away. What each lookup found is kept until the answer, whose tables and charts are drawn
 * from it (`view`).
 */

import type { GuideLink } from '../app-guide/access.ts';
import { moduleDisplayName } from '../module-display-names.ts';
import {
  DATE_STEPS, DataQuestionError, FILTER_TESTS, findRows, groupRows, moneyTotals, type DataFilter, type DateStep, type FilterTest, type GroupLine,
} from './engine.ts';
import type { DataField, DataRow, DataSource, DataValue, DataViewer, Reader } from './types.ts';
import { COUNT, VIEW_ROWS_MAX, type AnswerView, type TableView } from './views.ts';

const SHOW_MAX = 40;
const GROUPS_MAX = 60;
const SEARCH_SOURCES_MAX = 12;
const SEARCH_ROWS_EACH = 4;

const RUPEES = new Intl.NumberFormat('en-IN', { maximumFractionDigits: 2 });
const rupees = (value: number) => `₹${RUPEES.format(value)}`;

/** Money goes out written the Indian way, so it is copied into the answer and not re-typed. */
const spoken = (field: DataField, value: DataValue) => (field.type === 'money' && typeof value === 'number' ? rupees(value) : value);

/** The sources this person may ask about, leaving out modules the administrator closed. */
export const openSources = (sources: readonly DataSource[], viewer: DataViewer, closedModules: readonly string[] = []): DataSource[] =>
  sources.filter((source) => !closedModules.includes(source.module) && source.open(viewer));

/** The record list as Claude reads it. The same for one person all day, so it can be cached. */
export function describeSources(sources: readonly DataSource[]): string {
  const field = (entry: DataField) => {
    const more = [entry.type === 'text' ? '' : entry.type, entry.values ? `one of: ${entry.values.join(', ')}` : '', entry.about ?? ''].filter(Boolean).join('; ');
    return `${entry.key}${more ? ` (${more})` : ''}`;
  };
  return sources
    .map((source) => `## ${source.id}: ${source.title} [${moduleDisplayName(source.module)}]\n${source.about}\nFields: ${source.fields.map(field).join(' | ')}`)
    .join('\n\n');
}

const nullable = (type: string) => ({ type: [type, 'null'] });

export function toolDefinitions(sources: readonly DataSource[]) {
  if (!sources.length) return [];
  const records = { type: 'string', enum: sources.map((source) => source.id), description: 'Which records.' };
  const text = { ...nullable('string'), description: 'Words, a name or a number to find anywhere in the record. null for no search.' };
  const filters = {
    type: 'array',
    description: 'All of these must hold. Dates are YYYY-MM-DD; yes/no fields take "yes" or "no".',
    items: {
      type: 'object',
      properties: {
        field: { type: 'string' },
        test: { type: 'string', enum: [...FILTER_TESTS], description: '"from" and "to" are limits, included, for dates and numbers.' },
        values: { type: 'array', items: { type: 'string' }, description: 'Any of these. One value for "from" and "to", none for "filled" and "empty".' },
      },
      required: ['field', 'test', 'values'],
      additionalProperties: false,
    },
  };
  const tool = (name: string, description: string, properties: Record<string, unknown>) => ({
    name,
    description,
    strict: true,
    input_schema: { type: 'object' as const, properties, required: Object.keys(properties), additionalProperties: false },
  });
  return [
    tool('look_up', 'Lists records that match, with how many there are in all and the sum of each money field over all of them, shown or not.', {
      records, text, filters,
      sort_by: { ...nullable('string'), description: 'A field, or null.' },
      descending: { type: 'boolean' },
      show: { type: 'integer', description: `How many records to list to you, 1 to ${SHOW_MAX}. The person gets the whole table whatever this is, so ask for the few you need to read.` },
    }),
    tool('add_up', 'Counts records and adds up money or number fields by group: per month, vendor, project, status. Use it for totals and comparisons instead of adding yourself.', {
      records, text, filters,
      group_by: { ...nullable('string'), description: 'A field, or null for one total.' },
      date_step: { anyOf: [{ type: 'string', enum: [...DATE_STEPS] }, { type: 'null' }], description: 'When group_by is a date.' },
      sums: { type: 'array', items: { type: 'string' }, description: 'Money or number fields to add up.' },
    }),
    tool('open_record', 'Everything known about one record.', { records, ref: { type: 'string', description: 'The ref of a record from an earlier lookup, or the last part of the address of the page the person has open.' } }),
    tool('search_all', 'Looks for a number, name or words in several kinds of records at once. Use it when it is not clear what kind of record is meant.', {
      text: { type: 'string' },
      records: { type: 'array', items: records, description: `The likely kinds, at most ${SEARCH_SOURCES_MAX}.` },
    }),
  ];
}

/** What a lookup found, kept for showing. */
type Held =
  | { kind: 'rows'; source: DataSource; rows: readonly DataRow[]; keys: readonly string[] }
  | { kind: 'groups'; source: DataSource; by: DataField; step: DateStep | null; sums: readonly string[]; lines: readonly GroupLine[] }
  | { kind: 'record'; source: DataSource; row: DataRow };

const LOOKING: Record<string, string> = { look_up: 'Looking in', add_up: 'Adding up', open_record: 'Opening', search_all: 'Searching' };

export class DataDesk {
  readonly sources: readonly DataSource[];
  /** Records handed to Claude, by ref: the only ones an answer may link to. */
  readonly links = new Map<string, GuideLink>();
  /** For the log: which kinds of records were read, never their contents. */
  readonly used = new Set<string>();
  private readonly viewer: DataViewer;
  private readonly read: Reader;
  private readonly today: string;
  private readonly rows = new Map<string, Promise<DataRow[]>>();
  private readonly held = new Map<string, Held>();
  /** Set by the server's reader when a collection was longer than it reads. */
  private readonly cut: (source: DataSource) => boolean;

  constructor(options: { sources: readonly DataSource[]; viewer: DataViewer; read: Reader; today: string; cut?: (source: DataSource) => boolean }) {
    this.sources = options.sources;
    this.viewer = options.viewer;
    this.read = options.read;
    this.today = options.today;
    this.cut = options.cut ?? (() => false);
  }

  private source(id: unknown): DataSource {
    const found = this.sources.find((source) => source.id === id);
    if (!found) throw new DataQuestionError(`There are no records called "${String(id)}".`);
    return found;
  }

  /** The one way to rows: loaded once per question, and only those this person may see. */
  private rowsFor(source: DataSource): Promise<DataRow[]> {
    this.used.add(source.id);
    let rows = this.rows.get(source.id);
    if (!rows) {
      rows = Promise.all([source.load(this.read, this.today), source.visible(this.viewer, this.read)])
        .then(([all, mine]) => all.filter((row) => mine(row) === true))
        .catch((error) => {
          // One kind of record that cannot be read is said so in the answer; the rest is still answered.
          console.error(`[app assistant] ${source.id} could not be read`, error);
          throw new DataQuestionError(`${source.title} could not be read just now. Say so, and answer from the rest.`);
        });
      this.rows.set(source.id, rows);
    }
    return rows;
  }

  private give(source: DataSource, row: DataRow, keys: readonly string[]) {
    const ref = `${source.id}/${row.id}`;
    if (row.href) {
      const named = row.values[source.name];
      this.links.set(ref, { id: ref, href: row.href, title: named === null || named === undefined ? source.title : String(named), module: source.title, about: '', kind: 'record' });
    }
    const values = source.fields.filter((field) => keys.includes(field.key) && row.values[field.key] !== undefined && row.values[field.key] !== null);
    return { ref, ...Object.fromEntries(values.map((field) => [field.key, spoken(field, row.values[field.key]!)])) };
  }

  /** Keeps what a lookup found and gives it the id the answer shows it by. */
  private keep(found: Held): string {
    const id = `r${this.held.size + 1}`;
    this.held.set(id, found);
    return id;
  }

  private totals = (source: DataSource, rows: readonly DataRow[]) => Object.fromEntries(Object.entries(moneyTotals(source, rows)).map(([key, value]) => [key, rupees(value)]));

  private partly = (source: DataSource) => (this.cut(source) ? { warning: 'There are too many of these records to read at once, so some are missing here. Say so in the answer.' } : {});

  /** What the person sees while it works: "Looking in Personal insurance policies". */
  saying(name: string, input: unknown): string {
    const asked = (input ?? {}) as { records?: unknown };
    const title = (id: unknown) => this.sources.find((source) => source.id === id)?.title;
    const where = Array.isArray(asked.records) ? 'your records' : title(asked.records) ?? 'your records';
    return `${LOOKING[name] ?? 'Looking in'} ${where}`;
  }

  async run(name: string, input: unknown): Promise<unknown> {
    const asked = (input && typeof input === 'object' ? input : {}) as Record<string, unknown>;
    const filters = (): DataFilter[] =>
      (Array.isArray(asked.filters) ? asked.filters : []).map((raw) => {
        const filter = raw as Record<string, unknown>;
        if (!FILTER_TESTS.includes(filter.test as FilterTest)) throw new DataQuestionError(`"${String(filter.test)}" is not a test.`);
        return { field: String(filter.field), test: filter.test as FilterTest, values: (Array.isArray(filter.values) ? filter.values : []).map(String) };
      });
    const words = typeof asked.text === 'string' ? asked.text : null;

    if (name === 'look_up') {
      const source = this.source(asked.records);
      const sortBy = typeof asked.sort_by === 'string' ? asked.sort_by : null;
      const found = findRows(source, await this.rowsFor(source), { text: words, filters: filters(), sortBy, descending: asked.descending === true });
      const show = Math.max(1, Math.min(SHOW_MAX, Math.round(Number(asked.show)) || 10));
      const keys = [...new Set([...source.brief, ...filters().map((filter) => filter.field), ...(sortBy ? [sortBy] : [])])];
      return { result: this.keep({ kind: 'rows', source, rows: found, keys }), matched: found.length, listed: Math.min(show, found.length), totals_of_all_matched: this.totals(source, found), records: found.slice(0, show).map((row) => this.give(source, row, keys)), ...this.partly(source) };
    }

    if (name === 'add_up') {
      const source = this.source(asked.records);
      const found = findRows(source, await this.rowsFor(source), { text: words, filters: filters() });
      const sums = (Array.isArray(asked.sums) ? asked.sums : []).map(String);
      const step = DATE_STEPS.includes(asked.date_step as DateStep) ? (asked.date_step as DateStep) : null;
      const typeOf = (key: string) => source.fields.find((field) => field.key === key)!;
      const written = (totals: Record<string, number>) => Object.fromEntries(Object.entries(totals).map(([key, value]) => [key, spoken(typeOf(key), value)]));
      if (typeof asked.group_by !== 'string') {
        const [all] = groupRows(source, found.map((row) => ({ ...row, values: { ...row.values, [source.name]: 'all' } })), source.name, null, sums);
        return { matched: found.length, totals: written(all?.totals ?? {}), ...this.partly(source) };
      }
      const groups = groupRows(source, found, asked.group_by, step, sums);
      const by = source.fields.find((field) => field.key === asked.group_by)!;
      return { result: this.keep({ kind: 'groups', source, by, step, sums, lines: groups }), matched: found.length, groups_in_all: groups.length, groups: groups.slice(0, GROUPS_MAX).map((line) => ({ group: line.group, count: line.count, ...written(line.totals) })), ...this.partly(source) };
    }

    if (name === 'open_record') {
      const source = this.source(asked.records);
      const ref = String(asked.ref ?? '');
      const id = ref.startsWith(`${source.id}/`) ? ref.slice(source.id.length + 1) : ref;
      const row = (await this.rowsFor(source)).find((entry) => entry.id === id);
      if (!row) throw new DataQuestionError('No such record, or this person may not see it.');
      return { result: this.keep({ kind: 'record', source, row }), ...this.give(source, row, source.fields.map((field) => field.key)) };
    }

    if (name === 'search_all') {
      const wanted = String(asked.text ?? '').trim();
      if (!wanted) throw new DataQuestionError('Give the text to look for.');
      const places = [...new Set((Array.isArray(asked.records) ? asked.records : []).map((id) => this.source(id)))].slice(0, SEARCH_SOURCES_MAX);
      if (!places.length) throw new DataQuestionError('Say which kinds of records to search.');
      const found = await Promise.all(places.map(async (source) => {
        const all = await this.rowsFor(source).catch(() => null);
        if (!all) return { kind: source.id, matched: -1, records: [] };
        const rows = findRows(source, all, { text: wanted });
        return { kind: source.id, ...(rows.length ? { result: this.keep({ kind: 'rows', source, rows, keys: source.brief }) } : {}), matched: rows.length, records: rows.slice(0, SEARCH_ROWS_EACH).map((row) => this.give(source, row, source.brief)), ...this.partly(source) };
      }));
      return { found: found.filter((entry) => entry.matched > 0), nothing_in: found.filter((entry) => entry.matched === 0).map((entry) => entry.kind), could_not_read: found.filter((entry) => entry.matched < 0).map((entry) => entry.kind) };
    }

    throw new DataQuestionError(`There is no lookup called "${name}".`);
  }

  /** The table, chart or record for a result the answer asked to show; null for an id no lookup gave, or one that found nothing. */
  view(id: string, title: string, first: 'table' | 'chart'): AnswerView | null {
    const held = this.held.get(id);
    if (!held) return null;
    const { source } = held;
    const base = { id, title: title.trim() || source.title, source: source.title };

    if (held.kind === 'record') {
      const fields = source.fields.flatMap((field) => {
        const value = held.row.values[field.key];
        return value === null || value === undefined ? [] : [{ label: field.label, type: field.type, value }];
      });
      return { ...base, kind: 'record', ...(held.row.href ? { href: held.row.href } : {}), fields };
    }

    if (held.kind === 'groups') {
      if (!held.lines.length) return null;
      const measures = held.sums.flatMap((key) => source.fields.find((field) => field.key === key) ?? []);
      const rows = held.lines.slice(0, VIEW_ROWS_MAX).map((line) => ({ ref: '', values: { [held.by.key]: line.group, ...line.totals, [COUNT.key]: line.count } }));
      const total = (key: string) => Math.round(held.lines.reduce((sum, line) => sum + (line.totals[key] ?? 0), 0) * 100) / 100;
      const columns: TableView['columns'] = [{ key: held.by.key, label: held.by.label, type: 'text' }, ...measures.map(({ key, label, type }) => ({ key, label, type })), COUNT];
      return {
        ...base, kind: 'table', first, name: held.by.key, columns, shown: columns.map((column) => column.key), rows, matched: held.lines.length,
        // A record in two groups (two payees) is counted in both, so a list has no total of its own.
        totals: held.by.type === 'list' ? {} : Object.fromEntries(measures.map(({ key }) => [key, total(key)])),
        grouped: { by: held.by.key, dated: held.by.type === 'date' },
      };
    }

    if (!held.rows.length) return null;
    const rows = held.rows.slice(0, VIEW_ROWS_MAX);
    const has = (key: string) => rows.some((row) => row.values[key] !== null && row.values[key] !== undefined);
    const columns = source.fields.filter((field) => has(field.key)).map(({ key, label, type }) => ({ key, label, type }));
    return {
      ...base, kind: 'table', first, name: source.name, columns, shown: held.keys.filter(has), matched: held.rows.length, totals: moneyTotals(source, held.rows),
      rows: rows.map((row) => ({ ref: `${source.id}/${row.id}`, ...(row.href ? { href: row.href } : {}), values: Object.fromEntries(columns.map(({ key }) => [key, row.values[key] ?? null])) })),
    };
  }

  /** The one result there is to show, when the answer named none and there is no doubt which. */
  onlyResult(): string | null {
    const full = [...this.held].filter(([, held]) => (held.kind === 'rows' ? held.rows.length > 0 : held.kind === 'groups' ? held.lines.length > 0 : true));
    return full.length === 1 ? full[0]![0] : null;
  }
}
