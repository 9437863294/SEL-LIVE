import 'server-only';

/**
 * ROI on the server: its settings (`settings/projectRoi`), and which of a project's payments came out
 * of the bank's Cash Credit accounts. The bank entries stay here; the page gets the statement.
 */

import { AccessDeniedError, type AccessRequestContext } from '@/lib/access-control-server';
import { ACTIVITY_MODULES } from '@/lib/activity-modules';
import { logServerActivity, requestProvenance } from '@/lib/activity-logger-server';
import { day, num, text } from '@/lib/app-data/kit';
import { serverReader } from '@/lib/app-data/reader-server';
import type { RawDoc, Reader } from '@/lib/app-data/types';
import { dataViewer } from '@/lib/app-data/viewer';
import { diffRecords } from '@/lib/audit/audit-diff';
import { getFirebaseAdminFirestore } from '@/lib/firebase-admin';
import { namedRefs } from '@/lib/payment-reconciliation';
import type { ProjectRef } from './links';
import { askIn, type ProjectQueries } from './project-reader';
import { bankRateOn, roiIfs, roiStatement, type CcAccount, type RoiMoney, type RoiRules, type RoiStatement, type RoiToCome } from './roi';
import { paymentsByAccount, wholeReceipts, type BankDebit, type PaidRequisition, type ReceiptLine } from './roi-payments';
import { PROJECT_DASHBOARD, ROI_SETTINGS_RIGHT, normaliseRoiRules, normaliseRoiSettings, rulesOf, rulesProblem, withRoiChanges, type RoiFigures, type RoiSettings } from './roi-settings';

const SETTINGS_PATH = 'settings/projectRoi';
const db = () => getFirebaseAdminFirestore();
/** Said to the person as it is. */
const refuse: (message: string, status?: number) => never = (message, status = 400) => {
  throw new AccessDeniedError(message, status);
};

const readRoiSettings = async (): Promise<RoiSettings> => normaliseRoiSettings((await db().doc(SETTINGS_PATH).get()).data());

/* ── The bank's side ─────────────────────────────────────────────────────────────────────────── */

/** The Cash Credit accounts, with the rates of Bank Balance › Interest Rate. */
async function ccAccounts(read: Reader): Promise<CcAccount[]> {
  const docs = await read.all('bankAccounts', ['shortName', 'bankName', 'accountType', 'interestRateLog']);
  return docs
    .filter(({ data }) => data.accountType === 'Cash Credit')
    .map(({ id, data }) => ({
      id,
      name: text(data.shortName) ?? text(data.bankName) ?? 'CC account',
      rates: (Array.isArray(data.interestRateLog) ? data.interestRateLog : []).flatMap((entry) => {
        const [from, pct] = [day(entry?.fromDate), num(entry?.rate)];
        return from && pct !== null ? [{ from, to: day(entry.toDate), pct }] : [];
      }),
    }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

const DEBIT_FIELDS = ['requisitionId', 'paymentRequestRefNo', 'description', 'projectId', 'accountId', 'amount', 'type', 'isContra', 'entryKind', 'date'] as const;
const debitsIn = (docs: readonly RawDoc[]): BankDebit[] =>
  docs
    .filter(({ data }) => data.type === 'Debit' && data.isContra !== true && data.entryKind !== 'bankCharge')
    .map(({ data }) => ({ requisitionId: text(data.requisitionId) ?? '', names: text(data.requisitionId) ? [] : namedRefs({ paymentRequestRefNo: text(data.paymentRequestRefNo) ?? '', description: text(data.description) ?? '' }), projectId: text(data.projectId) ?? '', accountId: text(data.accountId) ?? '', date: day(data.date) ?? '', amount: num(data.amount) ?? 0 }));

/**
 * The bank payments that settled these requisitions: by their link, and where that does not cover one,
 * the entries typed with its number in the reference or the description. Those can only be found by
 * reading them all, so they are read only then.
 */
async function debitsFor(read: Reader, ask: ProjectQueries, requisitions: readonly PaidRequisition[]): Promise<BankDebit[]> {
  const linked = debitsIn(await askIn(ask, 'bankExpenses', DEBIT_FIELDS, 'requisitionId', requisitions.map((requisition) => requisition.id)));
  const found = new Map<string, number>();
  for (const debit of linked) found.set(debit.requisitionId, (found.get(debit.requisitionId) ?? 0) + debit.amount);
  if (requisitions.every((requisition) => (found.get(requisition.id) ?? 0) >= requisition.paid - 0.01)) return linked;
  return [...linked, ...debitsIn(await read.all('bankExpenses', DEBIT_FIELDS)).filter((debit) => debit.names.length > 0)];
}

/** The receipts of Bill Tracking that were credited to one of these accounts. */
async function creditedTo(accounts: ReadonlySet<string>, receiptIds: readonly string[]): Promise<Set<string>> {
  const ids = [...new Set(receiptIds)].filter((id) => id && !id.includes('/'));
  const parts = Array.from({ length: Math.ceil(ids.length / 100) }, (_, index) => ids.slice(index * 100, index * 100 + 100));
  const docs = (await Promise.all(parts.map((part) => db().getAll(...part.map((id) => db().collection('billTrackingCollections').doc(id)))))).flat();
  return new Set(docs.flatMap((doc) => (accounts.has(String(doc.data()?.bankAccountId ?? '')) ? [doc.id] : [])));
}

type Asked = { project: ProjectRef; read: Reader; ask: ProjectQueries; today: string };
/** What the modules hold about one project's money, for ROI to be worked out from. */
export interface RoiMaterial {
  requisitions: readonly PaidRequisition[];
  receipts: { rows: readonly ReceiptLine[]; sum: number };
  toCome: RoiToCome;
}

/** Reads the bank's side once, and then has the project's money ready for any rules. */
async function roiMoney(asked: Asked, { requisitions, receipts }: RoiMaterial): Promise<{ settings: RoiSettings; moneyBy: (rules: RoiRules) => Promise<RoiMoney> }> {
  const [settings, accounts, debits] = await Promise.all([readRoiSettings(), ccAccounts(asked.read), debitsFor(asked.read, asked.ask, requisitions)]);
  const payments = paymentsByAccount(asked.project.id, requisitions, debits, new Set(accounts.map((account) => account.id)));
  /** Which receipts went into a Cash Credit account is only looked up for rules that ask. */
  const moneyBy = async (rules: RoiRules): Promise<RoiMoney> => {
    const counted = new Set(accounts.filter((account) => !rules.accounts.length || rules.accounts.includes(account.id)).map((account) => account.id));
    const toCc = rules.lowers === 'cc' ? await creditedTo(counted, receipts.rows.map((row) => row.id)) : null;
    return { accounts, payments, receipts: wholeReceipts(receipts.rows, toCc), received: receipts.sum };
  };
  return { settings, moneyBy };
}

export async function projectRoi(asked: Asked, material: RoiMaterial): Promise<RoiFigures> {
  const { settings, moneyBy } = await roiMoney(asked, material);
  const { rules, isOwn } = rulesOf(settings, asked.project.id);
  const money = await moneyBy(rules);
  const statement = roiStatement(money, rules, asked.today);
  return { statement, toCome: material.toCome, ifs: roiIfs(money, rules, material.toCome, statement, asked.today), rules, isOwn, onDashboard: settings.onDashboard, columns: settings.columns };
}

/** The few figures of a statement a change of rules is judged by. */
export interface RoiGlance {
  roiPct: number | null;
  interest: number;
  balance: number;
  after: number;
}
const glance = (statement: RoiStatement): RoiGlance => ({ roiPct: statement.isCharged ? statement.roiAfter : statement.roiBefore, interest: statement.interest, balance: Math.max(0, statement.balance), after: statement.after });

/** One project by the rules it has, and by rules not saved yet. */
export async function tryRoiRules(asked: Asked, material: RoiMaterial, sent: unknown): Promise<{ now: RoiGlance; then: RoiGlance }> {
  const { settings, moneyBy } = await roiMoney(asked, material);
  const work = async (by: RoiRules) => roiStatement(await moneyBy(by), by, asked.today);
  const { rules } = rulesOf(settings, asked.project.id);
  const tried = { ...rules, ...(typeof sent === 'object' && sent !== null ? sent : {}) } as RoiRules;
  const problem = Array.isArray(tried.rates) ? rulesProblem(tried) : 'These rules cannot be read.';
  if (problem) refuse(problem);
  const [now, then] = await Promise.all([work(rules), work(normaliseRoiRules(tried))]);
  return { now: glance(now), then: glance(then) };
}

/* ── Settings ────────────────────────────────────────────────────────────────────────────────── */

const PARTS = ['rules', 'own', 'columns', 'onDashboard'] as const;

export interface RoiSettingsAnswer {
  settings: RoiSettings;
  mayEdit: boolean;
  /** The Cash Credit accounts to choose from, each with its rate today, if it has one. */
  accounts: { id: string; name: string; pct: number | null }[];
  /** The last save: by whom, and when (ISO). */
  changed: { by: string; at: string } | null;
}

/** Whether this person may open the settings; refuses otherwise. */
export function requireRoiSettings(context: AccessRequestContext): void {
  const viewer = dataViewer(context);
  if (!viewer.can('View', ROI_SETTINGS_RIGHT) && !viewer.can('Edit', ROI_SETTINGS_RIGHT)) refuse(`This takes ${PROJECT_DASHBOARD} › Settings › View.`, 403);
}

export async function roiSettingsAnswer(context: AccessRequestContext): Promise<RoiSettingsAnswer> {
  requireRoiSettings(context);
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date());
  const [stored, accounts] = await Promise.all([db().doc(SETTINGS_PATH).get(), ccAccounts(serverReader())]);
  const [by, at] = [text(stored.data()?.updatedByName), text(stored.data()?.updatedAt)];
  return { settings: normaliseRoiSettings(stored.data()), mayEdit: dataViewer(context).can('Edit', ROI_SETTINGS_RIGHT), changed: at ? { by: by ?? '', at } : null, accounts: accounts.map((account) => ({ id: account.id, name: account.name, pct: bankRateOn(account, today) })) };
}

/** Puts what one save changed (`RoiChanges`) into the settings as they are now, and leaves the rest alone. */
export async function saveRoiSettings(context: AccessRequestContext, request: Request, sent: unknown): Promise<RoiSettings> {
  if (!dataViewer(context).can('Edit', ROI_SETTINGS_RIGHT)) refuse(`This takes ${PROJECT_DASHBOARD} › Settings › Edit.`, 403);
  if (typeof sent !== 'object' || sent === null || Array.isArray(sent)) refuse('Nothing was sent to save.');
  const changes = Object.fromEntries(PARTS.flatMap((part) => (Object.hasOwn(sent as object, part) ? [[part, (sent as Record<string, unknown>)[part]]] : [])));
  if (!Object.keys(changes).length) refuse('Nothing was sent to save.');
  const ref = db().doc(SETTINGS_PATH);
  const { before, after } = await db().runTransaction(async (transaction) => {
    const held = normaliseRoiSettings((await transaction.get(ref)).data());
    // Asked before it is read into shape, which would drop a rate that is wrong without a word.
    const asked = withRoiChanges(held, changes);
    const problem = [asked.rules, ...Object.values(asked.own)].map((rules) => (Array.isArray(rules.rates) ? rulesProblem(rules) : null)).find(Boolean);
    if (problem) refuse(problem);
    const next = normaliseRoiSettings(asked);
    transaction.set(ref, { ...next, updatedAt: new Date().toISOString(), updatedById: context.userId, updatedByName: context.userName });
    return { before: held, after: next };
  });
  await logServerActivity({
    userId: context.userId, userName: context.userName, userEmail: context.userEmail ?? undefined, module: ACTIVITY_MODULES.PROJECT_DASHBOARD, action: 'Edit ROI Settings', source: 'api', recordId: 'projectRoi', recordRef: 'ROI settings',
    details: { changes: diffRecords({ ...before }, { ...after }) }, ...requestProvenance(request),
  }).catch(() => undefined);
  return after;
}
