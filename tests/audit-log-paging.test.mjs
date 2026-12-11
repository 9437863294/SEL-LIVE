import test from 'node:test';
import assert from 'node:assert/strict';
import { extendDetailOrder, rankDetailKeys, readAuditLogPages } from '../src/lib/audit-log-paging.ts';

/** A log of `total` rows, newest first; every `everyNth` row is a "Login". */
const makeLog = (total, everyNth = 1) =>
  Array.from({ length: total }, (_, i) => ({ id: `r${i}`, action: i % everyNth === 0 ? 'Login' : 'Update' }));

/** A fake server: cursor is the index after the last row read. Records each read. */
const serverOver = (log) => {
  const reads = [];
  const fetchPage = async (cursor, size) => {
    const start = cursor ?? 0;
    reads.push({ start, size });
    const rows = log.slice(start, start + size);
    return { rows, last: rows.length ? start + rows.length : null };
  };
  return { fetchPage, reads };
};

const isLogin = (row) => row.action === 'Login';

test('with no filter, one load reads exactly one page', async () => {
  const { fetchPage, reads } = serverOver(makeLog(250));
  const result = await readAuditLogPages({ fetchPage, cursor: null, size: 100, match: null, maxPages: 10 });
  assert.equal(reads.length, 1);
  assert.equal(result.rows.length, 100);
  assert.equal(result.last, 100);
  assert.equal(result.hasMore, true);
});

test('load more continues from the cursor, with no repeated rows', async () => {
  const log = makeLog(250);
  const { fetchPage } = serverOver(log);
  const first = await readAuditLogPages({ fetchPage, cursor: null, size: 100, match: null, maxPages: 10 });
  const second = await readAuditLogPages({ fetchPage, cursor: first.last, size: 100, match: null, maxPages: 10 });
  const third = await readAuditLogPages({ fetchPage, cursor: second.last, size: 100, match: null, maxPages: 10 });
  const ids = [...first.rows, ...second.rows, ...third.rows].map((r) => r.id);
  assert.deepEqual(ids, log.map((r) => r.id));
  assert.equal(new Set(ids).size, ids.length);
  assert.equal(third.rows.length, 50);
  assert.equal(third.hasMore, false);
});

test('under a filter, load more reads on until a full load of rows match', async () => {
  // 1 row in 25 is a Login: 100 raw rows hold 4 of them, which is what the old Load more showed.
  const { fetchPage, reads } = serverOver(makeLog(5000, 25));
  const result = await readAuditLogPages({ fetchPage, cursor: null, size: 100, match: isLogin, maxPages: 50 });
  assert.equal(result.rows.filter(isLogin).length, 100);
  assert.equal(reads.length, 25);
  assert.equal(result.hasMore, true);
});

test('a filter that matches nothing stops at the page cap, with more still available', async () => {
  const { fetchPage, reads } = serverOver(makeLog(5000, 10_000).map((r) => ({ ...r, action: 'Update' })));
  const result = await readAuditLogPages({ fetchPage, cursor: null, size: 100, match: isLogin, maxPages: 10 });
  assert.equal(reads.length, 10);
  assert.equal(result.rows.length, 1000);
  assert.equal(result.last, 1000);
  assert.equal(result.hasMore, true);
});

test('a filtered read stops when the server runs out', async () => {
  const { fetchPage, reads } = serverOver(makeLog(230, 50));
  const result = await readAuditLogPages({ fetchPage, cursor: null, size: 100, match: isLogin, maxPages: 10 });
  assert.equal(reads.length, 3);
  assert.equal(result.rows.length, 230);
  assert.equal(result.hasMore, false);
});

test('an empty page keeps the previous cursor', async () => {
  const { fetchPage } = serverOver(makeLog(100));
  const result = await readAuditLogPages({ fetchPage, cursor: 100, size: 100, match: null, maxPages: 10 });
  assert.equal(result.rows.length, 0);
  assert.equal(result.last, 100);
  assert.equal(result.hasMore, false);
});

test('a read overtaken by a newer query is dropped', async () => {
  const { fetchPage, reads } = serverOver(makeLog(5000, 10_000));
  let stale = false;
  const slow = async (cursor, size) => {
    const page = await fetchPage(cursor, size);
    stale = reads.length === 2;
    return page;
  };
  const result = await readAuditLogPages({ fetchPage: slow, cursor: null, size: 100, match: isLogin, maxPages: 10, isStale: () => stale });
  assert.equal(result, null);
  assert.equal(reads.length, 2);
});

test('detail keys rank most common first, then A–Z, without changes or blanks', () => {
  const rows = [
    { details: { project: 'A', amount: 1, changes: { x: { from: 1, to: 2 } } } },
    { details: { project: 'B', vendor: '', note: null } },
    { details: { category: 'Fuel', amount: 3 } },
    { details: null },
  ];
  assert.deepEqual(rankDetailKeys(rows), ['amount', 'project', 'category']);
});

test('loading more keeps the columns already on screen in place', () => {
  const first = [
    { details: { project: 'A', amount: 1 } },
    { details: { project: 'B' } },
  ];
  const order = extendDetailOrder([], first);
  assert.deepEqual(order, ['project', 'amount']);
  // The next page makes amount the most common key and brings two new ones.
  const next = [
    { details: { amount: 1, vendor: 'V' } },
    { details: { amount: 2, vendor: 'W', site: 'S' } },
    { details: { amount: 3 } },
  ];
  assert.deepEqual(extendDetailOrder(order, next), ['project', 'amount', 'vendor', 'site']);
});
