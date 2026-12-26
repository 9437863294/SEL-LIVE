/**
 * Finding, counting and adding up the rows of one source. The counting is done here and not by
 * Claude, so a total in an answer is a sum and not an estimate.
 */

import type { DataField, DataRow, DataSource, DataValue } from './types.ts';

export type FilterTest = 'is' | 'is_not' | 'contains' | 'from' | 'to' | 'filled' | 'empty';
export const FILTER_TESTS: readonly FilterTest[] = ['is', 'is_not', 'contains', 'from', 'to', 'filled', 'empty'];

export interface DataFilter {
  field: string;
  test: FilterTest;
  /** For `is`, `is_not` and `contains`: any of these. For `from` and `to`: one date or number, included. */
  values: string[];
}

export type DateStep = 'day' | 'month' | 'quarter' | 'financial_year';
export const DATE_STEPS: readonly DateStep[] = ['day', 'month', 'quarter', 'financial_year'];

/** Said back to Claude, so it can correct the question. */
export class DataQuestionError extends Error {}

const clean = (value: string) => value.toLowerCase().replace(/\s+/g, ' ').trim();
/** "INV/2026-041" and "inv 2026 041" are the same number. */
const squeeze = (value: string) => value.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');
const words = (value: DataValue | undefined): string[] =>
  value === null || value === undefined ? [] : Array.isArray(value) ? value.map(clean) : typeof value === 'boolean' ? [value ? 'yes' : 'no'] : [clean(String(value))];

export function fieldOf(source: DataSource, key: string): DataField {
  const field = source.fields.find((entry) => entry.key === key);
  if (!field) throw new DataQuestionError(`${source.id} has no field "${key}". It has: ${source.fields.map((entry) => entry.key).join(', ')}.`);
  return field;
}

function limitValue(field: DataField, raw: string | undefined): string | number {
  const value = (raw ?? '').trim();
  if (field.type === 'date') {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) throw new DataQuestionError(`"${field.key}" is a date: write it as YYYY-MM-DD.`);
    return value;
  }
  if (field.type === 'money' || field.type === 'number') {
    const found = Number(value.replace(/,/g, ''));
    if (value === '' || !Number.isFinite(found)) throw new DataQuestionError(`"${field.key}" is a number.`);
    return found;
  }
  throw new DataQuestionError(`"from" and "to" work on dates and numbers; "${field.key}" is ${field.type}.`);
}

function tester(source: DataSource, filter: DataFilter): (row: DataRow) => boolean {
  const field = fieldOf(source, filter.field);
  const { key } = field;
  const isEmpty = (row: DataRow) => words(row.values[key]).filter(Boolean).length === 0;
  switch (filter.test) {
    case 'filled': return (row) => !isEmpty(row);
    case 'empty': return isEmpty;
    case 'from':
    case 'to': {
      const limit = limitValue(field, filter.values[0]);
      return (row) => {
        const value = row.values[key];
        if (value === null || value === undefined || typeof value !== typeof limit) return false;
        return filter.test === 'from' ? value >= limit : value <= limit;
      };
    }
    default: {
      const wanted = filter.values.map(clean).filter(Boolean);
      if (!wanted.length) throw new DataQuestionError(`Give a value for "${key}".`);
      if (filter.test === 'contains') return (row) => words(row.values[key]).some((value) => wanted.some((want) => value.includes(want)));
      const numbers = field.type === 'money' || field.type === 'number' ? wanted.map((want) => Number(want.replace(/,/g, ''))) : null;
      const same = (row: DataRow) => (numbers ? numbers.includes(row.values[key] as number) : words(row.values[key]).some((value) => wanted.includes(value)));
      return filter.test === 'is' ? same : (row) => !same(row);
    }
  }
}

/** Every word of the text somewhere in the row, or the whole of it as a reference number. */
function textTester(source: DataSource, typed: string): (row: DataRow) => boolean {
  const wanted = clean(typed).split(' ').filter(Boolean);
  const number = squeeze(typed);
  if (!wanted.length) return () => true;
  const keys = source.fields.filter((field) => field.type === 'text' || field.type === 'list').map((field) => field.key);
  return (row) => {
    if (row.id === typed.trim()) return true;
    const values = keys.flatMap((key) => words(row.values[key]));
    const all = values.join(' ');
    // One or two letters turn up inside most words, so they have to start one.
    const has = (word: string) => (word.length > 2 ? all.includes(word) : all.split(/[^\p{L}\p{N}]+/u).some((part) => part.startsWith(word)));
    return wanted.every(has) || (number.length >= 4 && values.some((value) => squeeze(value).includes(number)));
  };
}

export interface FindQuestion {
  text?: string | null;
  filters?: readonly DataFilter[];
  sortBy?: string | null;
  descending?: boolean;
}

const compare = (a: DataValue | undefined, b: DataValue | undefined): number => {
  const none = (value: DataValue | undefined) => value === null || value === undefined;
  if (none(a) || none(b)) return none(a) ? (none(b) ? 0 : 1) : -1;
  return typeof a === 'number' && typeof b === 'number' ? a - b : String(a).localeCompare(String(b), 'en');
};

export function findRows(source: DataSource, rows: readonly DataRow[], question: FindQuestion): DataRow[] {
  const tests = [...(question.filters ?? []).map((filter) => tester(source, filter)), textTester(source, question.text ?? '')];
  const found = rows.filter((row) => tests.every((test) => test(row)));
  if (!question.sortBy) return found;
  const { key } = fieldOf(source, question.sortBy);
  // Rows without the value stay at the end either way round.
  return [...found].sort((a, b) => {
    const order = compare(a.values[key], b.values[key]);
    const missing = a.values[key] === undefined || a.values[key] === null || b.values[key] === undefined || b.values[key] === null;
    return question.descending && !missing ? -order : order;
  });
}

const money = (value: number) => Math.round(value * 100) / 100;

/** The sum of every money field over all the rows found, not just those shown. */
export function moneyTotals(source: DataSource, rows: readonly DataRow[]): Record<string, number> {
  const totals: Record<string, number> = {};
  for (const field of source.fields) {
    if (field.type !== 'money') continue;
    let any = false;
    let sum = 0;
    for (const row of rows) {
      const value = row.values[field.key];
      if (typeof value === 'number') { any = true; sum += value; }
    }
    if (any) totals[field.key] = money(sum);
  }
  return totals;
}

export function stepOf(date: string, step: DateStep): string {
  const year = Number(date.slice(0, 4));
  const month = Number(date.slice(5, 7));
  if (step === 'day') return date;
  if (step === 'month') return date.slice(0, 7);
  const start = month >= 4 ? year : year - 1;
  const financialYear = `FY ${start}-${String((start + 1) % 100).padStart(2, '0')}`;
  // Quarters as the Indian financial year counts them: Q1 is April to June.
  return step === 'financial_year' ? financialYear : `${financialYear} Q${Math.floor(((month + 8) % 12) / 3) + 1}`;
}

export interface GroupLine {
  group: string;
  count: number;
  totals: Record<string, number>;
}

export function groupRows(source: DataSource, rows: readonly DataRow[], by: string, step: DateStep | null, sums: readonly string[]): GroupLine[] {
  const field = fieldOf(source, by);
  for (const key of sums) {
    const { type } = fieldOf(source, key);
    if (type !== 'money' && type !== 'number') throw new DataQuestionError(`"${key}" cannot be added up.`);
  }
  const groups = new Map<string, DataRow[]>();
  for (const row of rows) {
    const value = row.values[field.key];
    const names =
      value === null || value === undefined ? ['(not set)']
      : field.type === 'date' ? [stepOf(String(value), step ?? 'month')]
      : Array.isArray(value) ? value
      : typeof value === 'boolean' ? [value ? 'yes' : 'no']
      : [String(value)];
    for (const name of names) groups.set(name, [...(groups.get(name) ?? []), row]);
  }
  const lines = [...groups].map(([group, members]) => ({
    group,
    count: members.length,
    totals: Object.fromEntries(sums.map((key) => [key, money(members.reduce((sum, row) => sum + (typeof row.values[key] === 'number' ? (row.values[key] as number) : 0), 0))])),
  }));
  const first = sums[0];
  return lines.sort((a, b) =>
    field.type === 'date' ? a.group.localeCompare(b.group) : first ? b.totals[first]! - a.totals[first]! || b.count - a.count : b.count - a.count,
  );
}
