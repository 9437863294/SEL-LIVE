import 'server-only';

/**
 * One PO's pack for one wage month: what goes into the registers, what is still wrong, and every
 * change to it. A submitted pack is read from the copy frozen with it, so nothing done later to a
 * deployment, a person or a wage rate can alter what was submitted.
 */

import { createHash, randomUUID } from 'node:crypto';

import { dayCodes, halves, monthShare, windowDays } from '../attendance';
import { checklistProgress, isBlocking, packProblems, type CheckInput, type Problem, type Progress } from '../checks';
import { daysBetween, daysIn, dmy, dueDate, firstDay, lastDay, monthLabel, pad, touchesMonth } from '../dates';
import { rateFor } from '../defaults';
import { prepare, r2, type Prepared, type RegisterInput, type RegisterPerson, type RegisterRow } from '../engine';
import { readPayslip } from '../pay';
import { incidentSchemas, monthSchema, packActionSchema, type PackAction } from '../schemas';
import {
  isLabourId, isLocked, markedByHand, NEEDED_PERSON_FIELDS, packId, parsePackId, type AccidentEntry, type ComplianceOrder, type CompliancePack, type CompOffEntry, type Deployment, type FineEntry, type IncidentKind, type OvertimeEntry,
  type PackItem, type PackStatus, type Principal, type ProfileItem, type RegisterKey,
} from '../types';
import { readChallan } from './challan';
import { clean, col, ComplianceError, db, historyEntry, logAfter, need, parse, record, records, stampEdit, stampNew, type ComplianceContext } from './context';
import { writeFiles } from './files';
import { peopleFacts } from './people';
import { deploymentsOf, historyOf, settingsFor, type ComplianceSettings } from './setup';
import { packData, refreshCopies, type AttendanceCopy, type PayCopy } from './source';

/* ── reading ── */

const NO_ITEM: PackItem = { files: [], fingerprint: null };

function blankPack(context: ComplianceContext, orderId: string, month: string): CompliancePack {
  return {
    ...stampNew(context), id: packId(orderId, month), orderId, month, status: 'draft', items: {}, incidents: { ot: [], fines: [], accidents: [], compoff: [] },
    remit: {}, bank: {}, people: {}, marks: {}, totals: null, generatedAt: null, submission: null, verification: null,
  };
}

/** The PO and month in a pack's id, checked: neither is ever taken on trust from the browser. */
export async function packTarget(context: ComplianceContext, id: string): Promise<{ order: ComplianceOrder; month: string }> {
  const target = parsePackId(id);
  if (!target) throw new ComplianceError('That month was not found.', 404);
  const order = await record<ComplianceOrder>(context, 'orders', target.orderId, 'PO');
  parse(monthSchema, target.month);
  if (target.month > context.today.slice(0, 7)) throw new ComplianceError('That month has not started yet.', 400);
  if (!touchesMonth({ from: order.startDate, to: order.endDate }, target.month)) throw new ComplianceError(`This PO does not cover ${monthLabel(target.month)}.`, 400);
  return { order, month: target.month };
}

interface Frozen { input: RegisterInput; profile: ProfileItem[]; shortName: string }

export interface Assembled {
  order: ComplianceOrder;
  month: string;
  pack: CompliancePack;
  profile: ProfileItem[];
  shortName: string;
  input: RegisterInput;
  prep: Prepared;
  outdated: string[];
  problems: Problem[];
  progress: Progress;
  status: PackStatus;
  /** Deployed on the PO this month, for the person rows. */
  deployments: Deployment[];
  /** By person: the days of the month they are on this PO. */
  windows: Record<string, boolean[]>;
  /** Whose attendance is marked here rather than fetched. */
  byHand: ReadonlySet<string>;
  fetched: { attendance: Pick<AttendanceCopy, 'at' | 'from' | 'byName'> | null; pay: Pick<PayCopy, 'at' | 'byName'> | null };
}

/**
 * A fingerprint of what one register prints. Recording a challan number changes the muster's
 * remittance block but not Form D, so only the registers a change reaches ask to be made again.
 */
export function fingerprint(key: RegisterKey, input: RegisterInput, title: string, shortName: string): string {
  const people = input.people.map(({ person, row }) => ({ person, row: { ...row, payDate: key === 'muster' || key === 'bank' ? row.payDate : '', utr: key === 'bank' ? row.utr : '' } }));
  return createHash('sha256').update(JSON.stringify([key, title, shortName, input.month, input.config, people, input.incidents, key === 'muster' ? input.remit : null])).digest('hex').slice(0, 24);
}

function outdatedItems(profile: readonly ProfileItem[], items: Record<string, PackItem>, input: RegisterInput, shortName: string): string[] {
  return profile.filter((item) => item.enabled && item.layoutKey && items[item.key]?.files.length && items[item.key].fingerprint !== fingerprint(item.layoutKey, input, item.title, shortName)).map((item) => item.key);
}

/** What the figures say, rather than what was last stored: a change after generating makes it a draft again. */
function statusOf(pack: CompliancePack, profile: readonly ProfileItem[], outdated: readonly string[]): PackStatus {
  if (isLocked(pack.status)) return pack.status;
  const registers = profile.filter((item) => item.enabled && item.required && item.type === 'generated');
  return registers.length && registers.every((item) => pack.items[item.key]?.files.length && !outdated.includes(item.key)) ? 'generated' : 'draft';
}

const orderLabel = (order: Pick<ComplianceOrder, 'shortName'>) => order.shortName;

/** Reads shared by several POs of one dashboard. */
export interface Shared { settings: ComplianceSettings; orders: ComplianceOrder[]; deployments: Deployment[] }
export async function shared(context: ComplianceContext): Promise<Shared> {
  const [settings, orders, deployments] = await Promise.all([settingsFor(context), records<ComplianceOrder>(context, 'orders'), records<Deployment>(context, 'deployments')]);
  return { settings, orders, deployments };
}

export async function assemble(context: ComplianceContext, order: ComplianceOrder, month: string, common?: Shared): Promise<Assembled> {
  const snapshot = await col('packs').doc(packId(order.id, month)).get();
  const pack = snapshot.exists ? ({ ...(snapshot.data() as CompliancePack), id: snapshot.id }) : blankPack(context, order.id, month);
  if (isLocked(pack.status)) {
    const frozen = (await packData(order.id, month, 'frozen').get()).data() as Frozen | undefined;
    if (!frozen) throw new ComplianceError('The submitted figures of this month are missing. Reopen it to work on it again.', 500);
    return {
      order, month, pack, profile: frozen.profile, shortName: frozen.shortName, input: frozen.input, prep: prepare(frozen.input), outdated: [], problems: [], progress: checklistProgress(frozen.profile, pack.items, []),
      status: pack.status, deployments: [], windows: {}, byHand: new Set(), fetched: { attendance: null, pay: null },
    };
  }

  const { settings, orders, deployments: all } = common ?? await shared(context);
  const here = all.filter((entry) => entry.orderId === order.id && touchesMonth(entry, month)).sort((a, b) => a.serial - b.serial);
  const [principal, facts, attendanceDoc, payDoc] = await Promise.all([
    record<Principal>(context, 'principals', order.principalId, 'principal employer'),
    peopleFacts(context, here.map((entry) => entry.employeeId)),
    packData(order.id, month, 'attendance').get(),
    packData(order.id, month, 'pay').get(),
  ]);
  const attendance = attendanceDoc.data() as AttendanceCopy | undefined;
  const pay = payDoc.data() as PayCopy | undefined;

  const unknownCodes = new Set<string>();
  const unplacedPay = new Set<string>();
  const grossMismatch: string[] = [];
  const splitGaps: CheckInput['splitGaps'][number][] = [];
  const windows: Record<string, boolean[]> = {};
  const doubled: Array<{ name: string; days: string[]; order: string }> = [];
  const people: RegisterInput['people'] = [];
  const byHand = new Set<string>();

  const byEmployee = periodsByPerson(here);
  const others = all.filter((entry) => entry.orderId !== order.id && byEmployee.has(entry.employeeId) && touchesMonth(entry, month));
  // What was marked by hand under another PO is in that PO's own pack.
  const marksElsewhere = new Map(await Promise.all([...new Set(others.filter(markedByHand).map((entry) => entry.orderId))].map(async (orderId) =>
    [orderId, ((await col('packs').doc(packId(orderId, month)).get()).data() as CompliancePack | undefined)?.marks ?? {}] as const)));
  const blank = Array.from({ length: daysIn(month) }, () => '');
  for (const [employeeId, periods] of byEmployee) {
    const terms = termsOf(periods);
    const person = facts.get(employeeId);
    const name = person?.name || terms.employeeName;
    const window = windowOf(month, periods);
    windows[employeeId] = window;
    const fetched = dayCodes(attendance?.days[employeeId] ?? blank, settings.attendance);
    if (markedByHand(terms)) byHand.add(employeeId);
    else fetched.unknown.forEach((code) => unknownCodes.add(code));
    const codes = markedByHand(terms) ? pack.marks?.[employeeId] ?? blank : fetched.codes;

    const elsewhere = others.filter((entry) => entry.employeeId === employeeId).map((entry) => ({ entry, window: windowDays(month, entry), codes: markedByHand(entry) ? marksElsewhere.get(entry.orderId)?.[employeeId] ?? blank : fetched.codes }));
    // The person's whole month, wherever each day was marked: what a payslip is shared by.
    const wholeMonth = codes.map((code, index) => (window[index] ? code : elsewhere.find((other) => other.window[index])?.codes[index] || fetched.codes[index]));
    for (const { entry: other, window: theirs, codes: theirCodes } of elsewhere) {
      const days = codes.flatMap((code, index) => (window[index] && theirs[index] && halves(code).includes('P') && halves(theirCodes[index]).includes('P') ? [`${pad(index + 1)}-${month.slice(5)}`] : []));
      const label = orders.find((entry) => entry.id === other.orderId);
      if (days.length && label) doubled.push({ name, days, order: orderLabel(label) });
    }

    let actual: RegisterRow['actual'] = null;
    const lines = terms.paySource === 'greythr' ? pay?.lines[employeeId] : undefined;
    if (lines?.length) {
      // A day not marked yet on the other PO counts for nothing there, so this one would print more than its part.
      for (const other of elsewhere) {
        const byHandThere = markedByHand(other.entry);
        const days = other.codes.filter((code, index) => !code && other.window[index] && !window[index] && `${month}-${pad(index + 1)}` <= context.today).length;
        const label = orders.find((entry) => entry.id === other.entry.orderId);
        if (days && label && (byHandThere || attendance)) splitGaps.push({ name, days, order: orderLabel(label), byHand: byHandThere });
      }
      const slip = readPayslip(lines, settings.payItems, monthShare(wholeMonth, window));
      actual = slip.pay;
      slip.unplaced.forEach((item) => unplacedPay.add(item));
      const earned = Object.values(slip.pay.e).reduce((total, value) => total + value, 0) + slip.pay.bonus + slip.pay.leaveEnc;
      // A split month's columns are each rounded, so allow them a few rupees.
      if (slip.gross !== null && Math.abs(r2(earned - slip.gross)) > (window.every(Boolean) ? 1 : 5)) grossMismatch.push(name);
    }
    const typed = pack.people[employeeId];
    const bank = pack.bank[employeeId];
    people.push({
      person: {
        employeeId, empId: person?.employeeNo || terms.employeeNo, name, designation: person?.designation ?? '', ...(person?.value ?? BLANK_FIELDS),
        serial: terms.serial, group: terms.group, wageType: terms.wageType, skill: terms.skill, pf: terms.pf, esi: terms.esi, salary: terms.salary, dayRate: terms.dayRate ?? 0,
      } satisfies RegisterPerson,
      row: {
        codes: codes.map((code, index) => (window[index] ? code : '')), paidDays: typed?.paidDays ?? null, otherAllow: typed?.otherAllow ?? terms.otherAllowance,
        payDate: bank?.payDate ?? '', utr: bank?.utr ?? '', actual,
      },
    });
  }

  const rate = rateFor(order.wageRates, month);
  const input: RegisterInput = {
    month,
    config: {
      establishment: order.establishment, establishmentFormal: order.establishmentFormal, contractor: order.contractor, placeOfWork: order.placeOfWork,
      principalShort: principal.shortName, principalPrinted: principal.printedName || principal.shortName, principalLegal: principal.legalName, rates: rate.rates, rateFrom: rate.effectiveFrom, rules: order.rules,
    },
    people, incidents: pack.incidents, remit: pack.remit,
  };
  const prep = prepare(input);
  const outdated = outdatedItems(order.profile, pack.items, input, order.shortName);
  const problems = packProblems({
    prep, profile: order.profile, items: pack.items, outdated, fetched: { attendance: Boolean(attendance), pay: Boolean(pay) }, windows, doubled,
    fromGreythr: { attendance: new Set([...byEmployee.keys()].filter((id) => !byHand.has(id))), pay: new Set([...byEmployee].filter(([, periods]) => termsOf(periods).paySource === 'greythr').map(([id]) => id)) },
    unplacedPay: [...unplacedPay].sort(), unknownCodes: [...unknownCodes].sort(), grossMismatch, splitGaps, today: context.today,
  });
  return {
    order, month, pack, profile: order.profile, shortName: order.shortName, input, prep, outdated, problems, progress: checklistProgress(order.profile, pack.items, outdated), status: statusOf(pack, order.profile, outdated), deployments: here, windows, byHand,
    fetched: { attendance: attendance ? { at: attendance.at, from: attendance.from, byName: attendance.byName } : null, pay: pay ? { at: pay.at, byName: pay.byName } : null },
  };
}
/** Someone who left the PO and came back has two deployments: one row, on the terms of the later one. */
function periodsByPerson(deployments: readonly Deployment[]): Map<string, Deployment[]> {
  const found = new Map<string, Deployment[]>();
  for (const entry of deployments) found.set(entry.employeeId, [...(found.get(entry.employeeId) ?? []), entry]);
  return found;
}
const termsOf = (periods: readonly Deployment[]) => [...periods].sort((a, b) => a.from.localeCompare(b.from)).at(-1)!;
const windowOf = (month: string, periods: readonly Deployment[]) => periods.map((entry) => windowDays(month, entry)).reduce((all, days) => all.map((inside, index) => inside || days[index]));
const BLANK_FIELDS = { father: '', sex: '', dob: '', doj: '', esiNo: '', uan: '', bamsId: '', aadhaar: '', caste: '', location: '', workType: '', village: '', policeStation: '', district: '', address: '' };

/* ── what the screens get ── */

export interface PersonRow {
  id: string; empId: string; name: string; designation: string;
  /** Added here, not from greytHR. */
  labour: boolean;
  /** Attendance is marked here; `onOrder` says which days can be (empty once submitted). */
  byHand: boolean; onOrder: boolean[];
  group: 'employee' | 'labour'; wageType: 'monthly' | 'daily'; skill: string;
  codes: string[]; present: number; absent: number; weeklyOff: number; holiday: number; leave: number; paidAuto: number; paidDays: number; typedPaidDays: number | null; typedOtherAllow: number | null; otherAllow: number;
  rate: number | ''; e: Prepared['list'][number]['pay']['e']; d: Prepared['list'][number]['pay']['d']; gross: number; ded: number; bonus: number; leaveEnc: number; net: number; fromPayslip: boolean; missing: string[]; payDate: string; utr: string;
}

/** Identity numbers never leave the server with the pack: a row only says which details are missing. */
function personRow({ person, row, pay }: Prepared['list'][number], { pack, windows, byHand }: Pick<Assembled, 'pack' | 'windows' | 'byHand'>): PersonRow {
  return {
    id: person.employeeId, empId: person.empId, name: person.name, designation: person.designation, labour: isLabourId(person.employeeId), byHand: byHand.has(person.employeeId), onOrder: windows[person.employeeId] ?? [], group: person.group, wageType: person.wageType, skill: person.skill,
    codes: pay.codes, present: pay.count.P, absent: pay.count.A, weeklyOff: pay.count.WO, holiday: pay.count.H, leave: pay.count.L, paidAuto: pay.paidAuto, paidDays: pay.paidDays,
    typedPaidDays: pack.people[person.employeeId]?.paidDays ?? null, typedOtherAllow: pack.people[person.employeeId]?.otherAllow ?? null, otherAllow: row.otherAllow,
    rate: pay.rate, e: pay.e, d: pay.d, gross: pay.gross, ded: pay.ded, bonus: pay.bonus, leaveEnc: pay.leaveEnc, net: pay.net, fromPayslip: pay.fromPayslip,
    missing: NEEDED_PERSON_FIELDS.filter((field) => !person[field]), payDate: row.payDate, utr: row.utr,
  };
}

export type DueState = 'done' | 'overdue' | 'soon' | 'later';
export function dueState(status: PackStatus, due: string, today: string, soonDays: number): DueState {
  if (isLocked(status)) return 'done';
  const left = daysBetween(today, due);
  return left < 0 ? 'overdue' : left <= soonDays ? 'soon' : 'later';
}

export async function packView(context: ComplianceContext, id: string) {
  const { order, month } = await packTarget(context, id);
  const [built, history, settings] = await Promise.all([assemble(context, order, month), historyOf(context, 'packId', packId(order.id, month)), settingsFor(context)]);
  const due = dueDate(month, order.submissionDueDay);
  return {
    pack: {
      id: built.pack.id, orderId: order.id, month, status: built.status, incidents: built.pack.incidents, submission: built.pack.submission, verification: built.pack.verification,
      items: built.profile.filter((item) => item.enabled).map((item) => ({ ...item, files: (built.pack.items[item.key] ?? NO_ITEM).files, outdated: built.outdated.includes(item.key) })),
    },
    order: { id: order.id, poNumber: order.poNumber, title: order.title, shortName: order.shortName, status: order.status },
    due, dueState: dueState(built.status, due, context.today, settings.dueSoonDays), daysLeft: daysBetween(context.today, due),
    totals: built.prep.totals, remit: built.prep.remit, problems: built.problems, progress: built.progress, people: built.prep.list.map((entry) => personRow(entry, built)), fetched: built.fetched, history,
  };
}
export type PackView = Awaited<ReturnType<typeof packView>>;

export async function dashboard(context: ComplianceContext, month: string) {
  parse(monthSchema, month);
  const common = await shared(context);
  const open = common.orders.filter((order) => touchesMonth({ from: order.startDate, to: order.endDate }, month) && (order.status === 'active' || (order.endDate !== null && order.endDate >= firstDay(month))));
  const principals = new Map((await records<Principal>(context, 'principals')).map((entry) => [entry.id, entry]));
  const future = month > context.today.slice(0, 7);
  const cards = await Promise.all((future ? [] : open).map(async (order) => {
    const built = await assemble(context, order, month, common);
    const due = dueDate(month, order.submissionDueDay);
    return {
      orderId: order.id, shortName: order.shortName, poNumber: order.poNumber, title: order.title, principal: principals.get(order.principalId)?.shortName ?? '', status: built.status, due,
      dueState: dueState(built.status, due, context.today, common.settings.dueSoonDays), daysLeft: daysBetween(context.today, due), progress: built.progress, warnings: built.problems.length, serious: built.problems.filter((entry) => entry.level === 'bad').length,
      totals: built.prep.totals, submittedOn: built.pack.submission?.date ?? null,
    };
  }));
  const order: Record<DueState, number> = { overdue: 0, soon: 1, later: 2, done: 3 };
  return { month, cards: cards.sort((a, b) => order[a.dueState] - order[b.dueState] || a.due.localeCompare(b.due) || a.shortName.localeCompare(b.shortName)) };
}

/* ── changing ── */

/** One change to a pack that is still open, with its history line, in one transaction. */
export async function changePack(context: ComplianceContext, orderId: string, month: string, change: (pack: CompliancePack) => { action: string; detail: string } | null): Promise<void> {
  const ref = col('packs').doc(packId(orderId, month));
  const entry = await db().runTransaction(async (tx) => {
    const snapshot = await tx.get(ref);
    const pack = snapshot.exists ? ({ ...(snapshot.data() as CompliancePack), id: snapshot.id }) : blankPack(context, orderId, month);
    if (isLocked(pack.status)) throw new ComplianceError('This month has been submitted, so its figures are locked. Reopen it first.', 409);
    const done = change(pack);
    tx.set(ref, clean({ ...pack, ...stampEdit(context) }));
    if (done) tx.set(col('history').doc(), historyEntry(context, { orderId, packId: ref.id, month, ...done }));
    return done;
  });
  if (entry) logAfter(context, entry.action, ref.id, monthLabel(month), entry.detail ? { detail: entry.detail } : {});
}

const INCIDENT_NAME: Record<IncidentKind, string> = { ot: 'overtime entry', fines: 'fine, damage or advance entry', accidents: 'accident entry', compoff: 'compensatory off entry' };

async function checkIncident(context: ComplianceContext, kind: IncidentKind, entry: unknown, orderId: string, month: string): Promise<Record<string, unknown>> {
  const value = parse<Record<string, unknown>>(incidentSchemas[kind] as never, entry);
  const day = value.date as string | undefined;
  if (day && (day < firstDay(month) || day > lastDay(month))) throw new ComplianceError(`The date is not in ${monthLabel(month)}.`, 400, { date: `Not in ${monthLabel(month)}.` });
  if (kind !== 'accidents' && !(await deploymentsOf(context, orderId)).some((row) => row.employeeId === value.employeeId && touchesMonth(row, month))) throw new ComplianceError('That person is not deployed on this PO in this month.', 400, { employeeId: 'Not deployed this month.' });
  return value;
}

export async function packAction(context: ComplianceContext, id: string, body: unknown) {
  const { order, month } = await packTarget(context, id);
  const input = parse(packActionSchema, body);
  const result = await perform(context, order, month, input);
  return { result: result ?? null, view: await packView(context, id) };
}

async function perform(context: ComplianceContext, order: ComplianceOrder, month: string, input: PackAction): Promise<unknown> {
  const change = (work: Parameters<typeof changePack>[3]) => changePack(context, order.id, month, work);
  switch (input.action) {
    case 'refresh': {
      need(context, 'edit');
      const deployments = (await deploymentsOf(context, order.id)).filter((entry) => touchesMonth(entry, month));
      if (!deployments.length) throw new ComplianceError(`Nobody is deployed on this PO in ${monthLabel(month)}.`);
      // Refused here, before greytHR is asked, if the month is locked.
      const locked = (await col('packs').doc(packId(order.id, month)).get()).data() as CompliancePack | undefined;
      if (locked && isLocked(locked.status)) throw new ComplianceError('This month has been submitted, so its figures are locked. Reopen it first.', 409);
      if (deployments.every((entry) => isLabourId(entry.employeeId))) throw new ComplianceError('Everyone here was added as labour, so there is nothing to fetch from greytHR. Mark their attendance in the Attendance tab.');
      const done = await refreshCopies(context, order.id, month, deployments);
      if (done.attendance.people || done.pay.people) await change(() => ({ action: 'Fetched from greytHR', detail: `attendance of ${done.attendance.people}, pay of ${done.pay.people}` }));
      return done;
    }
    case 'people':
      need(context, 'edit');
      return change((pack) => {
        for (const { employeeId, paidDays, otherAllow } of input.people) {
          if (paidDays === null && otherAllow === null) delete pack.people[employeeId];
          else pack.people[employeeId] = { paidDays, otherAllow };
        }
        return { action: 'Typed over paid days or allowance', detail: `${input.people.length} ${input.people.length === 1 ? 'person' : 'people'}` };
      });
    case 'attendance': {
      need(context, 'edit');
      const here = periodsByPerson((await deploymentsOf(context, order.id)).filter((entry) => touchesMonth(entry, month)));
      const marks = input.rows.map(({ employeeId, days }) => {
        const periods = here.get(employeeId);
        if (!periods) throw new ComplianceError('That person is not deployed on this PO in this month.', 400);
        const { employeeName } = termsOf(periods);
        if (!markedByHand(termsOf(periods))) throw new ComplianceError(`${employeeName}'s attendance comes from greytHR, so it cannot be marked here.`, 400);
        const window = windowOf(month, periods);
        for (const [day, code] of Object.entries(days)) {
          if (Number(day) > daysIn(month)) throw new ComplianceError(`${monthLabel(month)} has ${daysIn(month)} days.`, 400);
          if (!window[Number(day) - 1]) throw new ComplianceError(`${employeeName} is not on this PO on ${pad(Number(day))} ${monthLabel(month)}.`, 400);
          if (code && `${month}-${pad(Number(day))}` > context.today) throw new ComplianceError(`${pad(Number(day))} ${monthLabel(month)} has not come yet, so ${employeeName} cannot be marked for it.`, 400);
        }
        return { employeeId, days };
      });
      return change((pack) => {
        // Day by day into what is stored by now, so two people marking the same month keep each other's days.
        const all = { ...pack.marks };
        for (const { employeeId, days } of marks) all[employeeId] = Array.from({ length: daysIn(month) }, (_, index) => days[index + 1] ?? all[employeeId]?.[index] ?? '');
        pack.marks = all;
        return { action: 'Marked attendance', detail: `${marks.length} ${marks.length === 1 ? 'person' : 'people'}` };
      });
    }
    case 'add-incident':
    case 'edit-incident': {
      need(context, 'edit');
      const value = await checkIncident(context, input.kind, input.entry, order.id, month);
      return change((pack) => {
        const list = pack.incidents[input.kind] as Array<{ id: string }>;
        if (input.action === 'add-incident') list.push({ ...value, id: randomUUID() });
        else {
          const at = list.findIndex((entry) => entry.id === input.entryId);
          if (at < 0) throw new ComplianceError('That entry was not found. Reload the page.', 404);
          list[at] = { ...value, id: input.entryId };
        }
        return { action: `${input.action === 'add-incident' ? 'Added' : 'Edited'} ${INCIDENT_NAME[input.kind]}`, detail: String(value.name ?? value.particulars ?? '') };
      });
    }
    case 'remove-incident':
      need(context, 'edit');
      return change((pack) => {
        const list = pack.incidents[input.kind] as Array<OvertimeEntry | FineEntry | AccidentEntry | CompOffEntry>;
        const at = list.findIndex((entry) => entry.id === input.entryId);
        if (at < 0) return null;
        list.splice(at, 1);
        return { action: `Removed ${INCIDENT_NAME[input.kind]}`, detail: '' };
      });
    case 'remit':
      need(context, 'edit');
      return change((pack) => {
        for (const { head, ...entry } of input.heads) pack.remit[head] = entry;
        return { action: 'Edited remittance', detail: input.heads.map((entry) => entry.head.toUpperCase()).join(', ') };
      });
    case 'bank':
      need(context, 'edit');
      return change((pack) => {
        for (const { employeeId, payDate, utr } of input.rows) {
          if (!payDate && !utr) delete pack.bank[employeeId];
          else pack.bank[employeeId] = { payDate, utr };
        }
        return { action: 'Edited bank payments', detail: `${input.rows.length} ${input.rows.length === 1 ? 'person' : 'people'}` };
      });
    case 'generate':
      need(context, 'generate');
      return generate(context, order, month, input.items);
    case 'read-challan':
      need(context, 'edit');
      return readChallan(context, order, month, input.itemKey, input.fileId);
    case 'submit':
      need(context, 'submit');
      return submit(context, order, month, input);
    case 'verify': {
      need(context, 'submit');
      return db().runTransaction(async (tx) => {
        const ref = col('packs').doc(packId(order.id, month));
        const pack = (await tx.get(ref)).data() as CompliancePack | undefined;
        if (pack?.status !== 'submitted') throw new ComplianceError('Only a submitted month can be marked verified.', 409);
        if (pack.submission && input.date < pack.submission.date) throw new ComplianceError('It cannot be verified before it was submitted.', 400, { date: 'Before the submission date.' });
        if (input.date > context.today) throw new ComplianceError('The verification date is in the future.', 400, { date: 'In the future.' });
        tx.set(ref, clean({ ...pack, status: 'verified', verification: { date: input.date, remarks: input.remarks, at: context.now, byName: context.userName }, ...stampEdit(context) }));
        tx.set(col('history').doc(), historyEntry(context, { orderId: order.id, packId: ref.id, month, action: 'Marked verified', detail: input.remarks }));
      }).then(() => logAfter(context, 'Marked verified', packId(order.id, month), `${order.shortName} ${monthLabel(month)}`));
    }
    case 'reopen': {
      need(context, 'reopen');
      await db().runTransaction(async (tx) => {
        const ref = col('packs').doc(packId(order.id, month));
        const pack = (await tx.get(ref)).data() as CompliancePack | undefined;
        if (!pack || !isLocked(pack.status)) throw new ComplianceError('This month is not submitted.', 409);
        tx.set(ref, clean({ ...pack, status: 'draft', submission: null, verification: null, totals: null, ...stampEdit(context) }));
        tx.delete(packData(order.id, month, 'frozen'));
        const was = pack.submission ? `Submitted ${dmy(pack.submission.date)}${pack.submission.reference ? `, ${pack.submission.reference}` : ''}. ` : '';
        tx.set(col('history').doc(), historyEntry(context, { orderId: order.id, packId: ref.id, month, action: 'Reopened', detail: `${was}Reason: ${input.reason}` }));
      });
      logAfter(context, 'Reopened', packId(order.id, month), `${order.shortName} ${monthLabel(month)}`, { reason: input.reason });
    }
  }
  return null;
}

async function generate(context: ComplianceContext, order: ComplianceOrder, month: string, keys: string[] | null) {
  const built = await assemble(context, order, month);
  if (isLocked(built.pack.status)) throw new ComplianceError('This month has been submitted, so its figures are locked. Reopen it first.', 409);
  const items = built.profile.filter((item) => item.enabled && item.type === 'generated' && (!keys || keys.includes(item.key)));
  const refused = (keys ?? []).filter((key) => !items.some((item) => item.key === key));
  if (refused.length) throw new ComplianceError('That register is not on this PO’s checklist.', 400);
  if (!items.length) throw new ComplianceError('This PO’s checklist has no registers to generate.', 400);
  const files = await writeFiles(context, built, items);
  await changePack(context, order.id, month, (pack) => {
    for (const item of items) pack.items[item.key] = { files: [files.get(item.key)!], fingerprint: fingerprint(item.layoutKey!, built.input, item.title, built.shortName) };
    pack.generatedAt = context.now;
    return { action: items.length === 1 ? `Generated ${items[0].title}` : `Generated ${items.length} registers`, detail: items.length === 1 ? '' : items.map((item) => item.title).join(', ') };
  });
  return { generated: items.map((item) => item.key) };
}

async function submit(context: ComplianceContext, order: ComplianceOrder, month: string, input: Extract<PackAction, { action: 'submit' }>) {
  const built = await assemble(context, order, month);
  if (isLocked(built.pack.status)) throw new ComplianceError('This month has already been submitted.', 409);
  if (input.date > context.today) throw new ComplianceError('The submission date is in the future.', 400, { date: 'In the future.' });
  if (input.date < firstDay(month)) throw new ComplianceError('The submission date is before the wage month.', 400, { date: 'Before the wage month.' });
  const stop = built.problems.find(isBlocking);
  if (stop) throw new ComplianceError(`${stop.text}. Put that right before submitting.`, 409);
  if (built.problems.length && !input.accepted) throw new ComplianceError(`${built.problems.length} ${built.problems.length === 1 ? 'problem is' : 'problems are'} still open. Tick the box to submit anyway.`, 409, { accepted: 'Tick to submit anyway.' });
  const ref = col('packs').doc(packId(order.id, month));
  await db().runTransaction(async (tx) => {
    const pack = (await tx.get(ref)).data() as CompliancePack | undefined;
    // Somebody changed the month between reading it and locking it: the figures must be looked at again.
    if (!pack || isLocked(pack.status) || pack.updatedAt !== built.pack.updatedAt) throw new ComplianceError('This month was changed a moment ago. Reload the page and submit again.', 409);
    tx.set(ref, clean({
      ...pack, status: 'submitted', totals: built.prep.totals, submission: { date: input.date, reference: input.reference, remarks: input.remarks, at: context.now, byName: context.userName }, verification: null, ...stampEdit(context),
    }));
    tx.set(packData(order.id, month, 'frozen'), clean({ input: built.input, profile: built.profile, shortName: built.shortName } satisfies Frozen));
    const open = built.problems.length ? ` With ${built.problems.length} open: ${built.problems.map((entry) => entry.text).join('; ')}.` : '';
    tx.set(col('history').doc(), historyEntry(context, { orderId: order.id, packId: ref.id, month, action: 'Submitted', detail: `${input.reference ? `Reference ${input.reference}.` : ''}${open}`.trim().slice(0, 1500) }));
  });
  logAfter(context, 'Submitted', ref.id, `${order.shortName} ${monthLabel(month)}`, { reference: input.reference });
  return null;
}
