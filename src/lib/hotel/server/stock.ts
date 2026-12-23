import 'server-only';

/**
 * Stock. Every change of quantity goes through `postMovements`, inside a transaction that reads the
 * balances it changes: stock cannot go negative however many people issue at once, and every change
 * leaves a ledger entry that is never edited. A mistake is reversed by a second entry.
 */

import { applyMovement, documentValue, EMPTY_BALANCE, HotelRuleError, lowStock, openQuantity, requireStep, STOCK_FLOW, type BalanceNumbers, type MovementInput } from '../domain';
import { round2, round3, STOCK_DOC_LABEL, STOCK_DOC_PREFIX, stripUndefined, type ApprovalKind, type HotelLocation, type HotelRepair, type LedgerEntry, type MovementType, type StockBalance, type StockDocType, type StockDocument, type StockItem, type StockLine } from '../types';
import { levelsFor, notifyApprovers, onDecision, openApproval, withdrawApproval } from './approvals';
import { amount, checkedFiles, history, hotelById, hotelsFor, may, need, needText, nextNumber, readForm, readRecord, requestId, stampEdit, stampNew, str, type Body, type HotelContext } from './context';
import { afterDeliver, afterLog, peopleWho, type HotelMessage } from './notify';
import { balances, col, db, locations, properties, stockDocuments, stockItems, touched, vendors } from './store';

type Tx = FirebaseFirestore.Transaction;
const fail = (field: string, message: string, status = 400) => new HotelRuleError(message, status, { fields: { [field]: message } });
const LINK = (id: string, view: string) => `/hotel-management/inventory?view=${view}&id=${id}`;
export const balanceId = (storeId: string, itemId: string) => `${storeId}__${itemId}`;

/* ── the ledger ── */

export interface Movement extends MovementInput { itemId: string; storeId: string; hotelId: string; note?: string | null; reversalOf?: string | null }
export interface Posting { documentId: string; documentNo: string; repairId?: string | null; /** Makes the ledger ids unique when one document posts more than once. */ step?: string }
export interface Posted { entries: LedgerEntry[]; write: () => void }

/** Reads and works out every movement; `write` puts them down once the caller has done its own reads. */
export async function postMovements(tx: Tx, context: HotelContext, posting: Posting, movements: Movement[]): Promise<Posted> {
  if (!movements.length) return { entries: [], write: () => undefined };
  const keys = [...new Set(movements.map((movement) => balanceId(movement.storeId, movement.itemId)))];
  const itemIds = [...new Set(movements.map((movement) => movement.itemId))];
  const ledgerRefs = movements.map((_, index) => col('ledger').doc([posting.documentId, posting.step, String(index + 1).padStart(3, '0')].filter(Boolean).join('_')));
  const [balanceDocs, itemDocs, firstEntry] = [await tx.getAll(...keys.map((key) => col('balances').doc(key))), await tx.getAll(...itemIds.map((id) => col('items').doc(id))), await tx.get(ledgerRefs[0])];
  if (firstEntry.exists) throw new HotelRuleError('This has already been recorded.', 409);
  const names = new Map(itemDocs.map((doc) => {
    if (!doc.exists || doc.data()?.organizationId !== context.organizationId) throw new HotelRuleError('One of the items was not found.', 404);
    return [doc.id, String(doc.data()?.name)];
  }));
  const state = new Map<string, BalanceNumbers & { lastIssueAt: string | null }>(balanceDocs.map((doc) => [doc.id, doc.exists ? (doc.data() as StockBalance) : { ...EMPTY_BALANCE, lastIssueAt: null }]));
  const entries = movements.map((movement, index): LedgerEntry => {
    const key = balanceId(movement.storeId, movement.itemId);
    const current = state.get(key)!;
    const { next, change, reservedChange, rate } = applyMovement(current, movement, names.get(movement.itemId));
    state.set(key, { ...next, lastIssueAt: movement.type === 'issue' && !movement.reverse ? context.now : current.lastIssueAt });
    return { id: ledgerRefs[index].id, organizationId: context.organizationId, at: context.now, hotelId: movement.hotelId, storeId: movement.storeId, itemId: movement.itemId, type: movement.type, quantity: change, reservedChange, rate, value: round2(change * rate), balanceAfter: next.onHand, documentId: posting.documentId, documentNo: posting.documentNo, repairId: posting.repairId ?? null, note: movement.note ?? null, reversalOf: movement.reversalOf ?? null, byId: context.userId, byName: context.userName };
  });
  return {
    entries,
    write: () => {
      entries.forEach((entry, index) => tx.set(ledgerRefs[index], entry));
      for (const key of keys) {
        const [first] = movements.filter((movement) => balanceId(movement.storeId, movement.itemId) === key);
        tx.set(col('balances').doc(key), { ...state.get(key)!, id: key, organizationId: context.organizationId, hotelId: first.hotelId, storeId: first.storeId, itemId: first.itemId, lastMovementAt: context.now, updatedAt: context.now });
      }
      touched('balances');
    },
  };
}

/* ── registers ── */

export async function stockSummary(context: HotelContext, hotelId?: string | null) {
  const reach = hotelsFor(context, 'stock.view', hotelId);
  const [rows, items, places, hotels] = await Promise.all([balances(context.organizationId), stockItems(context.organizationId), locations(context.organizationId), properties(context.organizationId)]);
  const itemById = new Map(items.map((item) => [item.id, item]));
  const own = rows.filter((row) => reach.has(row.hotelId) && itemById.has(row.itemId));
  const low = new Map(lowStock(items, own).map((entry) => [`${entry.hotelId}|${entry.itemId}`, entry.level]));
  return {
    rows: own.map((row) => {
      const item = itemById.get(row.itemId)!;
      return { ...row, name: item.name, code: item.code, group: item.group, unit: item.unit, minimumLevel: item.minimumLevel, reorderLevel: item.reorderLevel, store: places.find((place) => place.id === row.storeId)?.name ?? 'Store', hotel: hotels.find((hotel) => hotel.id === row.hotelId)?.name ?? '', level: low.get(`${row.hotelId}|${row.itemId}`) ?? null };
    }).sort((a, b) => a.name.localeCompare(b.name)),
  };
}

export async function listStockDocuments(context: HotelContext, types: string[], hotelId?: string | null) {
  const reach = hotelsFor(context, 'stock.view', hotelId);
  const rows = (await stockDocuments(context.organizationId)).filter((row) => (!types.length || types.includes(row.type)) && row.hotelIds.some((id) => reach.has(id)));
  return { rows: rows.sort((a, b) => b.createdAt.localeCompare(a.createdAt)) };
}

/** The ledger, newest first, a page at a time by date. */
export async function ledger(context: HotelContext, query: URLSearchParams) {
  const reach = hotelsFor(context, 'stock.view', query.get('hotelId'));
  const from = /^\d{4}-\d{2}-\d{2}$/.test(query.get('from') ?? '') ? String(query.get('from')) : new Date(Date.parse(context.now) - 30 * 86_400_000).toISOString().slice(0, 10);
  const to = /^\d{4}-\d{2}-\d{2}$/.test(query.get('to') ?? '') ? String(query.get('to')) : context.today;
  if (from > to) throw new HotelRuleError('The first date is after the last.');
  const rows = await ledgerBetween(context, from, to, reach);
  const match = (key: 'itemId' | 'storeId' | 'type') => !query.get(key) || ((row: LedgerEntry) => row[key] === query.get(key));
  const tests = [match('itemId'), match('storeId'), match('type')].filter((test): test is (row: LedgerEntry) => boolean => typeof test === 'function');
  return { from, to, rows: rows.filter((row) => tests.every((test) => test(row))).slice(0, 5000) };
}
/** Indian calendar days, both ends included. */
export async function ledgerBetween(context: HotelContext, from: string, to: string, reach: Set<string>): Promise<LedgerEntry[]> {
  const start = new Date(Date.parse(`${from}T00:00:00+05:30`)).toISOString();
  const end = new Date(Date.parse(`${to}T00:00:00+05:30`) + 86_400_000).toISOString();
  const snapshot = await col('ledger').where('at', '>=', start).where('at', '<', end).get();
  return snapshot.docs.map((doc) => ({ ...doc.data(), id: doc.id }) as LedgerEntry).filter((row) => row.organizationId === context.organizationId && reach.has(row.hotelId)).sort((a, b) => b.at.localeCompare(a.at) || b.id.localeCompare(a.id));
}

/* ── items ── */

export async function saveItem(context: HotelContext, body: Body, itemId?: string) {
  need(context, 'stock.edit');
  const values = await readForm(context, 'item', itemId ? body : { active: true, ...body });
  const all = await stockItems(context.organizationId);
  if (all.some((item) => item.id !== itemId && item.active && item.name.toLowerCase() === String(values.name).toLowerCase() && item.unit.toLowerCase() === String(values.unit).toLowerCase())) throw fail('name', `“${values.name}” is already in the item list.`, 409);
  const id = itemId ?? requestId(body);
  const saved = await db().runTransaction(async (tx) => {
    const ref = col('items').doc(id);
    const before = (await tx.get(ref)).data() as StockItem | undefined;
    if (itemId && before?.organizationId !== context.organizationId) throw new HotelRuleError('That item was not found.', 404);
    if (!itemId && before) return { ...before, id };
    if (before && before.unit !== values.unit && (await balances(context.organizationId)).some((row) => row.itemId === id && row.onHand > 0)) throw fail('unit', 'The unit cannot change while there is stock of it.', 409);
    let code = values.code ? String(values.code).toUpperCase() : (before?.code ?? null);
    if (code && all.some((item) => item.id !== id && item.code === code)) throw fail('code', `Another item uses ${code}.`, 409);
    if (!code) {
      const { number, take } = await nextNumber(tx, context, 'ITM');
      code = number;
      take();
    }
    const next = { ...(before ?? stampNew(context)), ...values, id, code, minimumLevel: Number(values.minimumLevel ?? 0), reorderLevel: Number(values.reorderLevel ?? 0), ...stampEdit(context) } as StockItem;
    tx.set(ref, stripUndefined(next));
    history(tx, context, { type: 'item', id, ref: next.name, hotelId: null, action: before ? 'Edited stock item' : 'Added stock item', before: before as unknown as Body, after: next });
    return next;
  });
  touched('items');
  afterLog(context, itemId ? 'Edit Hotel Stock Item' : 'Add Hotel Stock Item', id, saved.name);
  return { item: saved };
}

/* ── documents ── */

const POSTED: Partial<Record<StockDocType, { action: Parameters<typeof need>[1]; movement: MovementType }>> = {
  opening: { action: 'stock.adjust', movement: 'opening' }, receipt: { action: 'stock.receive', movement: 'receipt' }, issue: { action: 'stock.issue', movement: 'issue' }, return: { action: 'stock.receive', movement: 'return' }, damage: { action: 'stock.adjust', movement: 'damage' }, reservation: { action: 'stock.issue', movement: 'reserve' },
};

async function readLines(context: HotelContext, raw: unknown, signed = false): Promise<StockLine[]> {
  const items = new Map((await stockItems(context.organizationId)).map((item) => [item.id, item]));
  const lines = (Array.isArray(raw) ? (raw as Body[]) : []).slice(0, 200).map((line): StockLine => {
    const item = items.get(String(line.itemId));
    if (!item) throw new HotelRuleError('Choose an item on every line.');
    const quantity = round3(Number(line.quantity));
    if (!Number.isFinite(quantity) || quantity === 0 || (!signed && quantity < 0) || Math.abs(quantity) > 1e9) throw new HotelRuleError(`Enter ${signed ? 'how much to add or take away' : 'a quantity above zero'} for ${item.name}.`);
    return { itemId: item.id, quantity, rate: amount(line, 'rate', `Rate of ${item.name}`), doneQuantity: 0, shortQuantity: 0, note: str(line, 'note', 300) };
  });
  if (!lines.length) throw new HotelRuleError('Add at least one item.');
  if (new Set(lines.map((line) => line.itemId)).size !== lines.length) throw new HotelRuleError('Each item can be listed once.');
  return lines;
}

async function storeOf(context: HotelContext, id: unknown, field = 'storeId'): Promise<HotelLocation> {
  const store = (await locations(context.organizationId)).find((place) => place.id === id && place.type === 'store' && place.active);
  if (!store) throw fail(field, 'Choose a store.');
  return store;
}

export function blankDocument(context: HotelContext, id: string, type: StockDocType, body: Body, hotelId: string): StockDocument {
  const date = /^\d{4}-\d{2}-\d{2}$/.test(String(body.date)) ? String(body.date) : context.today;
  if (date > context.today) throw fail('date', 'The date is in the future.');
  return {
    ...stampNew(context), id, number: '', type, status: 'posted', hotelId, storeId: null, toHotelId: null, toStoreId: null, hotelIds: [hotelId], date, lines: [], value: 0,
    locationId: str(body, 'locationId', 100), issuedToUserId: str(body, 'issuedToUserId', 100), repairId: str(body, 'repairId', 100), sourceDocId: str(body, 'sourceDocId', 100), sourceNumber: null, vendorId: str(body, 'vendorId', 100), poReference: str(body, 'poReference', 100), invoiceNumber: str(body, 'invoiceNumber', 100), invoiceAmount: amount(body, 'invoiceAmount', 'Invoice amount'), paymentReference: str(body, 'paymentReference', 100), reason: str(body, 'reason'), remarks: str(body, 'remarks'), files: [], approvalId: null, dispatchedByName: null, dispatchedAt: null, receivedByName: null, receivedAt: null, automatic: false,
  };
}

/** Receipts, issues, returns, damage, opening stock and reservations post at once. */
export async function createStockDocument(context: HotelContext, body: Body) {
  const type = Object.hasOwn(STOCK_DOC_LABEL, String(body.type)) ? (String(body.type) as StockDocType) : null;
  if (!type) throw new HotelRuleError('Unknown kind of stock entry.');
  if (type === 'requisition' || type === 'purchase_requisition' || type === 'stock_transfer') return createRequest(context, type, body);
  const store = await storeOf(context, body.storeId);
  const hotel = await hotelById(context, store.hotelId);
  if (type === 'adjustment') return createAdjustment(context, body, store);
  const rule = POSTED[type]!;
  need(context, rule.action, hotel.id);
  const lines = await readLines(context, body.lines);
  const id = requestId(body);
  const base = blankDocument(context, id, type, body, hotel.id);
  if (base.locationId && !(await locations(context.organizationId)).some((place) => place.id === base.locationId && place.hotelId === hotel.id)) throw fail('locationId', 'Choose a place in this hotel.');
  if (base.vendorId && !(await vendors(context.organizationId)).some((vendor) => vendor.id === base.vendorId)) throw fail('vendorId', 'Choose a supplier from the list.');
  if (type === 'issue' && !base.locationId && !base.issuedToUserId && !base.sourceDocId && !base.repairId) throw fail('locationId', 'Say where, or to whom, the material goes.');
  if ((type === 'damage' || type === 'return') && !base.reason) throw fail('reason', 'Give the reason.');
  if (base.repairId) throw new HotelRuleError('Issue spare parts from the repair itself, so their cost reaches it.');
  const files = await checkedFiles(context, body.files);
  // Goods entered without a rate take the item's standard one.
  const standardRates = new Map((await stockItems(context.organizationId)).map((item) => [item.id, item.standardRate]));
  const saved = await db().runTransaction(async (tx) => {
    const ref = col('stockDocs').doc(id);
    const existing = await tx.get(ref);
    if (existing.exists) return { ...existing.data(), id } as StockDocument;
    const source = base.sourceDocId ? await readRecord<StockDocument>(tx, context, 'stockDocs', base.sourceDocId, 'requisition') : null;
    const settled = source ? againstSource(type, source.row, lines, hotel.id) : null;
    if (type === 'receipt' && base.invoiceNumber && base.vendorId) {
      const twin = (await stockDocuments(context.organizationId)).find((row) => row.type === 'receipt' && row.status === 'posted' && row.vendorId === base.vendorId && row.invoiceNumber?.toLowerCase() === base.invoiceNumber?.toLowerCase() && row.sourceDocId === base.sourceDocId && JSON.stringify(row.lines.map((line) => [line.itemId, line.quantity])) === JSON.stringify(lines.map((line) => [line.itemId, line.quantity])));
      if (twin && body.confirmDuplicate !== true) throw new HotelRuleError(`${twin.number} already records the same goods on invoice ${base.invoiceNumber}. Tick “This is a separate receipt” to record it anyway.`, 409, { code: 'duplicate_receipt' });
    }
    // Opening stock is entered once for each item in a store.
    if (type === 'opening') {
      const held = await tx.getAll(...lines.map((line) => col('balances').doc(balanceId(store.id, line.itemId))));
      if (held.some((doc) => doc.exists)) throw new HotelRuleError('One of these items already has stock entries here. Use an adjustment instead.', 409);
    }
    const { number, take } = await nextNumber(tx, context, STOCK_DOC_PREFIX[type], hotel.code);
    const posted = await postMovements(tx, context, { documentId: id, documentNo: number }, lines.map((line) => ({ type: rule.movement, itemId: line.itemId, storeId: store.id, hotelId: hotel.id, quantity: line.quantity, rate: line.rate ?? (type === 'receipt' || type === 'opening' ? (standardRates.get(line.itemId) ?? null) : null), note: line.note })));
    const priced = lines.map((line, index) => ({ ...line, rate: posted.entries[index].rate }));
    const next: StockDocument = { ...base, number, storeId: store.id, lines: priced, value: documentValue({ lines: priced }), files, status: type === 'reservation' ? 'approved' : 'posted', sourceNumber: source?.row.number ?? null, receivedByName: type === 'receipt' ? context.userName : null };
    take();
    posted.write();
    tx.set(ref, next);
    if (source && settled) tx.set(source.ref, { ...settled, ...stampEdit(context) }, { merge: true });
    history(tx, context, { type: 'stock', id, ref: number, hotelId: hotel.id, action: `Recorded ${STOCK_DOC_LABEL[type].toLowerCase()}`, after: { lines: priced, storeId: store.id, value: next.value }, reason: next.reason });
    return next;
  });
  touched('stockDocs');
  afterLog(context, `Record ${STOCK_DOC_LABEL[type]}`, id, saved.number, { value: saved.value });
  return { document: saved };
}

/** What a receipt or issue does to the requisition it answers; refuses more than was asked for. */
function againstSource(type: StockDocType, source: StockDocument, lines: StockLine[], hotelId: string): Partial<StockDocument> {
  const wanted = type === 'receipt' ? 'purchase_requisition' : type === 'issue' ? 'requisition' : null;
  if (source.type !== wanted || source.hotelId !== hotelId) throw new HotelRuleError('That request does not belong to this entry.');
  const open = type === 'receipt' ? ['approved', 'ordered', 'partially_received'] : ['approved', 'partially_issued'];
  if (!open.includes(source.status)) throw new HotelRuleError(`${source.number} is ${source.status.replaceAll('_', ' ')}, so nothing more can be recorded against it.`, 409);
  const next = source.lines.map((line) => {
    const given = lines.find((entry) => entry.itemId === line.itemId);
    if (given && given.quantity > openQuantity(line) + 1e-9) throw new HotelRuleError(`${source.number} has only ${openQuantity(line)} left for one of the items.`, 409);
    return given ? { ...line, doneQuantity: round3(line.doneQuantity + given.quantity) } : line;
  });
  if (lines.some((line) => !source.lines.some((entry) => entry.itemId === line.itemId))) throw new HotelRuleError(`An item is not on ${source.number}.`);
  const complete = next.every((line) => openQuantity(line) === 0);
  return { lines: next, status: complete ? 'completed' : type === 'receipt' ? 'partially_received' : 'partially_issued' };
}

/** Corrections up or down: posted when approved. */
async function createAdjustment(context: HotelContext, body: Body, store: HotelLocation) {
  need(context, 'stock.adjust', store.hotelId);
  const reason = needText(body, 'reason', 'The reason');
  const lines = await readLines(context, body.lines, true);
  const files = await checkedFiles(context, body.files);
  const hotel = await hotelById(context, store.hotelId);
  const held = new Map((await balances(context.organizationId)).filter((row) => row.storeId === store.id).map((row) => [row.itemId, row.averageCost]));
  const value = round2(lines.reduce((total, line) => total + Math.abs(line.quantity) * (line.rate ?? held.get(line.itemId) ?? 0), 0));
  const id = requestId(body);
  const { row, messages } = await db().runTransaction(async (tx) => {
    const ref = col('stockDocs').doc(id);
    const existing = await tx.get(ref);
    if (existing.exists) return { row: { ...existing.data(), id } as StockDocument, messages: [] as HotelMessage[] };
    const { number, take } = await nextNumber(tx, context, STOCK_DOC_PREFIX.adjustment, hotel.code);
    const request = { kind: 'adjustment' as const, recordId: id, recordRef: number, hotelId: hotel.id, title: `${lines.length} item(s) in ${store.name}: ${reason}`, amount: value };
    const levels = levelsFor(context, request);
    const posted = levels ? null : await postMovements(tx, context, { documentId: id, documentNo: number }, adjustmentMovements(lines, store.id, hotel.id));
    take();
    posted?.write();
    const opened = levels ? openApproval(tx, context, request, levels) : null;
    const next: StockDocument = { ...blankDocument(context, id, 'adjustment', body, hotel.id), number, storeId: store.id, lines, value, files, reason, status: opened ? 'requested' : 'posted', approvalId: opened?.id ?? null };
    tx.set(ref, next);
    history(tx, context, { type: 'stock', id, ref: number, hotelId: hotel.id, action: opened ? 'Requested stock adjustment' : 'Posted stock adjustment', after: { lines }, reason });
    return { row: next, messages: opened ? await notifyApprovers(context, opened.approval) : [] };
  });
  touched('stockDocs', 'approvals');
  afterDeliver(context, messages);
  afterLog(context, 'Record Stock Adjustment', id, row.number, { value, reason });
  return { document: row };
}
const adjustmentMovements = (lines: StockLine[], storeId: string, hotelId: string): Movement[] => lines.map((line) => ({ type: line.quantity > 0 ? 'adjust_in' : 'adjust_out', itemId: line.itemId, storeId, hotelId, quantity: Math.abs(line.quantity), rate: line.rate, note: line.note }));

async function createRequest(context: HotelContext, type: 'requisition' | 'purchase_requisition' | 'stock_transfer', body: Body) {
  let hotelId = String(body.hotelId ?? '');
  let from: HotelLocation | null = null;
  let target: HotelLocation | null = null;
  if (type === 'stock_transfer') {
    [from, target] = [await storeOf(context, body.storeId), await storeOf(context, body.toStoreId, 'toStoreId')];
    if (from.id === target.id) throw fail('toStoreId', 'Choose a different store.');
    hotelId = from.hotelId;
    // Either side may ask: the store that needs it, or the one with too much.
    if (!may(context, 'stock.request', from.hotelId)) need(context, 'stock.request', target.hotelId);
  } else {
    need(context, 'stock.request', hotelId || null);
    if (body.storeId) from = await storeOf(context, body.storeId);
    if (from && from.hotelId !== hotelId) throw fail('storeId', 'Choose a store of this hotel.');
  }
  const hotel = await hotelById(context, hotelId);
  const lines = await readLines(context, body.lines);
  const files = await checkedFiles(context, body.files);
  if (!body.draft && !body.reason) throw fail('reason', 'Say what it is needed for.');
  return saveRequest(context, { ...blankDocument(context, requestId(body), type, body, hotel.id), storeId: from?.id ?? null, toStoreId: target?.id ?? null, toHotelId: target?.hotelId ?? null, hotelIds: [...new Set([hotel.id, target?.hotelId ?? hotel.id])], lines, files, status: body.draft ? 'draft' : 'requested' }, hotel.code);
}

/** Stores a request and, unless it is a draft, sends it for approval. Also used by the reorder job. */
export async function saveRequest(context: HotelContext, document: StockDocument, hotelCode: string) {
  const items = new Map((await stockItems(context.organizationId)).map((item) => [item.id, item]));
  const lines = document.lines.map((line) => ({ ...line, rate: line.rate ?? items.get(line.itemId)?.standardRate ?? null }));
  const { row, messages } = await db().runTransaction(async (tx) => {
    const ref = col('stockDocs').doc(document.id);
    const existing = await tx.get(ref);
    if (existing.exists) return { row: { ...existing.data(), id: document.id } as StockDocument, messages: [] as HotelMessage[] };
    const { number, take } = await nextNumber(tx, context, STOCK_DOC_PREFIX[document.type], hotelCode);
    take();
    const next = { ...document, number, lines, value: documentValue({ lines }) };
    const messages = next.status === 'draft' ? [] : await sendForApproval(tx, context, next);
    tx.set(ref, next);
    history(tx, context, { type: 'stock', id: next.id, ref: number, hotelId: next.hotelId, action: `${next.status === 'draft' ? 'Drafted' : 'Requested'} ${STOCK_DOC_LABEL[next.type].toLowerCase()}`, after: { lines }, reason: next.reason });
    return { row: next, messages };
  });
  touched('stockDocs', 'approvals');
  afterDeliver(context, messages);
  afterLog(context, `Raise ${STOCK_DOC_LABEL[document.type]}`, row.id, row.number, { value: row.value });
  return { document: row };
}

/** Writes the approval and sets the document's status and approval id in place. */
async function sendForApproval(tx: Tx, context: HotelContext, document: StockDocument): Promise<HotelMessage[]> {
  const request = { kind: document.type as ApprovalKind, recordId: document.id, recordRef: document.number, hotelId: document.hotelId, title: `${document.lines.length} item(s)${document.reason ? `: ${document.reason}` : ''}`, amount: document.value };
  const levels = levelsFor(context, request);
  const opened = levels ? openApproval(tx, context, request, levels) : null;
  document.status = opened ? 'requested' : 'approved';
  document.approvalId = opened?.id ?? null;
  return opened ? notifyApprovers(context, opened.approval) : [];
}

for (const kind of ['requisition', 'purchase_requisition', 'stock_transfer', 'adjustment'] as const) {
  onDecision(kind, async (tx, context, approval, approved, note) => {
    const { ref, row } = await readRecord<StockDocument>(tx, context, 'stockDocs', approval.recordId, 'request');
    if (row.status !== 'requested') throw new HotelRuleError('This request is no longer waiting for approval.', 409);
    if (kind === 'adjustment') {
      const posted = approved ? await postMovements(tx, context, { documentId: row.id, documentNo: row.number }, adjustmentMovements(row.lines, row.storeId as string, row.hotelId)) : null;
      posted?.write();
      tx.set(ref, { status: approved ? 'posted' : 'rejected', ...stampEdit(context) }, { merge: true });
    } else tx.set(ref, { status: approved ? 'approved' : 'rejected', ...stampEdit(context) }, { merge: true });
    history(tx, context, { type: 'stock', id: row.id, ref: row.number, hotelId: row.hotelId, action: `${STOCK_DOC_LABEL[row.type]} ${approved ? 'approved' : 'rejected'}`, reason: note });
    touched('stockDocs');
    if (!approved || kind === 'adjustment') return [];
    return [{ userIds: await peopleWho(context, kind === 'purchase_requisition' ? 'stock.receive' : 'stock.issue', row.hotelId), title: `${row.number} is approved`, body: `${STOCK_DOC_LABEL[row.type]}: ${row.reason ?? ''}`, link: LINK(row.id, 'requests'), hotelId: row.hotelId }];
  });
}

/* ── steps on a request, and reversals ── */

/** Marks a one-off step done under the browser's request id; true when it had already run. */
async function alreadyDone(tx: Tx, context: HotelContext, body: Body, recordId: string): Promise<{ done: boolean; claim: () => void; key: string }> {
  const key = requestId(body);
  const ref = col('claimsOnce').doc(`${context.organizationId}_step_${recordId}_${key}`);
  return { done: (await tx.get(ref)).exists, claim: () => void tx.set(ref, { recordId, at: context.now }), key };
}

export async function stockAction(context: HotelContext, documentId: string, body: Body) {
  const action = String(body.action ?? '');
  const note = str(body, 'note');
  if (action === 'reverse') return reverse(context, documentId, note);
  if (action === 'release') return release(context, documentId, note);
  const result = await db().runTransaction(async (tx) => {
    const { ref, row } = await readRecord<StockDocument>(tx, context, 'stockDocs', documentId, 'request');
    if (!row.hotelIds.some((id) => may(context, 'stock.view', id))) throw new HotelRuleError('That request was not found.', 404);
    const step = await alreadyDone(tx, context, body, documentId);
    if (step.done) return { row, messages: [] as HotelMessage[] };
    if (!['requisition', 'purchase_requisition', 'stock_transfer'].includes(row.type)) throw new HotelRuleError('This entry has no further steps.');
    requireStep(STOCK_FLOW, action, row.status);
    const next: StockDocument = { ...row, ...stampEdit(context) };
    let messages: HotelMessage[] = [];
    let posted: Posted | null = null;
    if (action === 'submit') {
      need(context, 'stock.request', row.hotelId);
      if (Array.isArray(body.lines)) next.lines = await readLines(context, body.lines);
      next.value = documentValue(next);
      next.reason = str(body, 'reason') ?? row.reason;
      if (!next.reason) throw fail('reason', 'Say what it is needed for.');
      messages = await sendForApproval(tx, context, next);
    } else if (action === 'cancel') {
      if (row.createdById !== context.userId) need(context, 'stock.approve', row.hotelId);
      if (!note) throw fail('note', 'Say why it is cancelled.');
      if (row.status === 'requested') withdrawApproval(tx, context, row.approvalId);
      next.status = 'cancelled';
    } else if (action === 'order') {
      if (row.type !== 'purchase_requisition') throw new HotelRuleError('Only a purchase requisition is ordered.');
      need(context, 'stock.receive', row.hotelId);
      next.poReference = needText(body, 'poReference', 'The purchase order number', 100);
      next.vendorId = str(body, 'vendorId', 100) ?? row.vendorId;
      next.status = 'ordered';
    } else if (row.type !== 'stock_transfer') {
      throw new HotelRuleError(row.type === 'requisition' ? 'Issue the material to complete a requisition.' : 'Record a goods receipt to complete a purchase requisition.');
    } else if (action === 'dispatch') {
      need(context, 'stock.issue', row.hotelId);
      posted = await postMovements(tx, context, { documentId, documentNo: row.number, step: 'out' }, row.lines.map((line) => ({ type: 'transfer_out', itemId: line.itemId, storeId: row.storeId as string, hotelId: row.hotelId, quantity: line.quantity })));
      const entries = posted.entries;
      // What it cost at the sending store is what it is worth at the receiving one.
      next.lines = row.lines.map((line, index) => ({ ...line, rate: entries[index].rate }));
      next.value = documentValue(next);
      Object.assign(next, { status: 'dispatched', dispatchedByName: context.userName, dispatchedAt: context.now });
      messages = [{ userIds: await peopleWho(context, 'stock.receive', row.toHotelId as string), title: `${row.number} is on its way`, body: `${row.lines.length} item(s) sent by ${context.userName}.`, link: LINK(documentId, 'requests'), hotelId: row.toHotelId }];
    } else if (action === 'receive') {
      need(context, 'stock.receive', row.toHotelId);
      if (!['dispatched', 'partially_received'].includes(row.status)) throw new HotelRuleError('It has not been dispatched yet.', 409);
      const given = new Map((Array.isArray(body.lines) ? (body.lines as Body[]) : []).map((line) => [String(line.itemId), Number(line.quantity)]));
      const arriving = row.lines.map((line) => {
        const quantity = round3(given.has(line.itemId) ? given.get(line.itemId)! : openQuantity(line));
        if (!Number.isFinite(quantity) || quantity < 0 || quantity > openQuantity(line)) throw new HotelRuleError(`Between 0 and ${openQuantity(line)} can still be received of one of the items.`);
        return { line, quantity };
      });
      if (!arriving.some((entry) => entry.quantity > 0)) throw new HotelRuleError('Enter what arrived.');
      posted = await postMovements(tx, context, { documentId, documentNo: row.number, step: `in_${step.key}` }, arriving.filter((entry) => entry.quantity > 0).map(({ line, quantity }) => ({ type: 'transfer_in', itemId: line.itemId, storeId: row.toStoreId as string, hotelId: row.toHotelId as string, quantity, rate: line.rate })));
      next.lines = arriving.map(({ line, quantity }) => ({ ...line, doneQuantity: round3(line.doneQuantity + quantity) }));
      Object.assign(next, { status: next.lines.every((line) => openQuantity(line) === 0) ? 'completed' : 'partially_received', receivedByName: context.userName, receivedAt: context.now });
    } else {
      // settle: what never arrived is written off the transfer, with its reason.
      need(context, 'stock.approve', row.hotelId);
      if (!note) throw fail('note', 'Say what happened to the rest.');
      next.lines = row.lines.map((line) => ({ ...line, shortQuantity: openQuantity(line) + line.shortQuantity }));
      next.status = 'completed';
      next.remarks = [row.remarks, `Closed with a difference: ${note}`].filter(Boolean).join('\n');
    }
    posted?.write();
    step.claim();
    tx.set(ref, next);
    history(tx, context, { type: 'stock', id: documentId, ref: row.number, hotelId: row.hotelId, action: STOCK_FLOW[action as keyof typeof STOCK_FLOW].label, before: { status: row.status, lines: row.lines }, after: { status: next.status, lines: next.lines }, reason: note });
    return { row: next, messages };
  });
  touched('stockDocs', 'approvals');
  afterDeliver(context, result.messages);
  afterLog(context, `Stock Request: ${STOCK_FLOW[action as keyof typeof STOCK_FLOW]?.label ?? action}`, documentId, result.row.number, { status: result.row.status, note });
  return { document: result.row };
}

/** Undo a posted entry with opposite movements. The entry and its movements stay on record. */
async function reverse(context: HotelContext, documentId: string, note: string | null) {
  if (!note) throw fail('note', 'Say why it is reversed.');
  const row = await db().runTransaction(async (tx) => {
    const { ref, row: current } = await readRecord<StockDocument>(tx, context, 'stockDocs', documentId, 'entry');
    need(context, 'stock.adjust', current.hotelId);
    if (current.status !== 'posted') throw new HotelRuleError('Only a posted entry can be reversed.', 409);
    if (current.repairId) throw new HotelRuleError('These parts belong to a repair. Return them from the repair instead.', 409);
    const source = current.sourceDocId ? await readRecord<StockDocument>(tx, context, 'stockDocs', current.sourceDocId, 'requisition') : null;
    const kind = (line: StockLine): MovementType => (current.type === 'adjustment' ? (line.quantity > 0 ? 'adjust_in' : 'adjust_out') : POSTED[current.type]!.movement);
    const posted = await postMovements(tx, context, { documentId, documentNo: current.number, step: 'reversal' }, current.lines.map((line, index) => ({ type: kind(line), reverse: true, itemId: line.itemId, storeId: current.storeId as string, hotelId: current.hotelId, quantity: Math.abs(line.quantity), rate: line.rate, note, reversalOf: `${documentId}_${String(index + 1).padStart(3, '0')}` })));
    posted.write();
    tx.set(ref, { status: 'reversed', remarks: [current.remarks, `Reversed by ${context.userName}: ${note}`].filter(Boolean).join('\n'), ...stampEdit(context) }, { merge: true });
    if (source) {
      const lines = source.row.lines.map((line) => ({ ...line, doneQuantity: round3(Math.max(0, line.doneQuantity - (current.lines.find((entry) => entry.itemId === line.itemId)?.quantity ?? 0))) }));
      const some = lines.some((line) => line.doneQuantity > 0);
      tx.set(source.ref, { lines, status: some ? (current.type === 'receipt' ? 'partially_received' : 'partially_issued') : source.row.poReference ? 'ordered' : 'approved', ...stampEdit(context) }, { merge: true });
    }
    history(tx, context, { type: 'stock', id: documentId, ref: current.number, hotelId: current.hotelId, action: 'Reversed', before: { status: current.status }, after: { status: 'reversed' }, reason: note });
    return { ...current, status: 'reversed' as const };
  });
  touched('stockDocs');
  afterLog(context, 'Reverse Stock Entry', documentId, row.number, { reason: note });
  return { document: row };
}

async function release(context: HotelContext, documentId: string, note: string | null) {
  const row = await db().runTransaction(async (tx) => {
    const { ref, row: current } = await readRecord<StockDocument>(tx, context, 'stockDocs', documentId, 'reservation');
    need(context, 'stock.issue', current.hotelId);
    if (current.type !== 'reservation' || current.status !== 'approved') throw new HotelRuleError('This reservation is no longer held.', 409);
    const posted = await postMovements(tx, context, { documentId, documentNo: current.number, step: 'release' }, current.lines.map((line) => ({ type: 'release', itemId: line.itemId, storeId: current.storeId as string, hotelId: current.hotelId, quantity: line.quantity, note })));
    posted.write();
    tx.set(ref, { status: 'released', ...stampEdit(context) }, { merge: true });
    history(tx, context, { type: 'stock', id: documentId, ref: current.number, hotelId: current.hotelId, action: 'Released reservation', reason: note });
    return { ...current, status: 'released' as const };
  });
  touched('stockDocs');
  return { document: row };
}

/* ── spare parts for a repair ── */

/** Issue or return parts inside a repair's own transaction, with a document of their own. */
export async function repairParts(tx: Tx, context: HotelContext, repair: HotelRepair, hotelCode: string, documentId: string, type: 'issue' | 'return', lines: { itemId: string; storeId: string; quantity: number; fromReserved: number; rate: number | null }[]): Promise<{ duplicate: boolean; entries: LedgerEntry[]; write: () => void }> {
  const ref = col('stockDocs').doc(documentId);
  if ((await tx.get(ref)).exists) return { duplicate: true, entries: [], write: () => undefined };
  const { number, take } = await nextNumber(tx, context, STOCK_DOC_PREFIX[type], hotelCode);
  const posted = await postMovements(tx, context, { documentId, documentNo: number, repairId: repair.id }, lines.map((line) => ({ type, itemId: line.itemId, storeId: line.storeId, hotelId: repair.hotelId, quantity: line.quantity, fromReserved: line.fromReserved, rate: line.rate, note: repair.number })));
  return {
    duplicate: false,
    entries: posted.entries,
    write: () => {
      take();
      posted.write();
      const own: StockLine[] = lines.map((line, index) => ({ itemId: line.itemId, quantity: line.quantity, rate: posted.entries[index].rate, doneQuantity: 0, shortQuantity: 0, note: null }));
      tx.set(ref, { ...blankDocument(context, documentId, type, {}, repair.hotelId), number, storeId: lines[0].storeId, lines: own, value: documentValue({ lines: own }), repairId: repair.id, sourceNumber: repair.number, locationId: repair.locationId, reason: `${type === 'issue' ? 'Spare parts for' : 'Unused parts from'} ${repair.number}` });
      touched('stockDocs');
    },
  };
}
