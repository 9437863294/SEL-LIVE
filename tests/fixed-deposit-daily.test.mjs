// The Fixed Deposit daily job on the server's own clock (UTC), with dates as the database gives them.
process.env.TZ = 'UTC';
import test, { beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { Timestamp } from 'firebase-admin/firestore';
import { FakeFirestore } from './helpers/fake-firestore.mjs';

// The real database gives timestamps, which are read with toDate(). The one in memory has no such method,
// and its copies lose what they have, so here both are put right.
Timestamp.prototype.toDate = function toDate() { return new Date(this.toMillis()); };
const copy = globalThis.structuredClone;
globalThis.structuredClone = (value) =>
  value instanceof Timestamp ? value
    : Array.isArray(value) ? value.map((entry) => globalThis.structuredClone(entry))
      : value && Object.getPrototypeOf(value) === Object.prototype ? Object.fromEntries(Object.entries(value).map(([key, entry]) => [key, globalThis.structuredClone(entry)]))
        : copy(value);

const { runFixedDepositDaily } = await import('../src/lib/fixed-deposit-daily-server.ts');
const { runBankGuaranteeDaily } = await import('../src/lib/bank-guarantee-daily-server.ts');
const { GET } = await import('../src/app/api/fixed-deposit/daily-controls/route.ts');
const india = (day, time = '12:00:00') => Timestamp.fromDate(new Date(`${day}T${time}+05:30`));
/** 02:00 in India on 30 December: still the 29th in UTC. */
const EARLY = new Date('2026-12-29T20:30:00Z');
let db;
const fd = (id, changes) => db.seed('fixedDeposits', id, { organizationId: 'org', fdNumber: id, bankName: 'Sample Bank', principalAmount: 1000, eligibleValue: 1000, bgUtilizedAmount: 0, lcUtilizedAmount: 0, reservedAmount: 0, availableAmount: 1000, status: 'ACTIVE', approvalStatus: 'APPROVED', maturityDate: india('2028-01-01'), ...changes });
beforeEach(() => {
  db = globalThis.__db = new FakeFirestore();
  globalThis.__notices = []; globalThis.__sentKeys = new Set(); globalThis.__logs = [];
  db.seed('settings', 'fixedDeposit', { reminders: { enabled: true, days: [30, 7], tell: { userIds: ['u1'], roles: [] }, urgentDays: 7, tellUrgent: { userIds: ['u2'], roles: [] }, overdueDaily: true, waitingDays: 3, tellWaiting: { userIds: ['u3'], roles: [] } } });
});
const told = () => globalThis.__notices.map((notice) => [notice.title, notice.userIds]);

test('reminds by days in India: the near ones to others, an overdue one every day, nothing twice', async () => {
  fd('A', { maturityDate: india('2027-01-20') });
  fd('B', { maturityDate: india('2027-01-06') });
  fd('C', { maturityDate: india('2026-12-28') });
  const first = await runFixedDepositDaily(EARLY);
  assert.deepEqual([first.date, first.problems], ['2026-12-30', []]);
  assert.deepEqual(told(), [['FD A matures in 21 days', ['u1']], ['FD B matures in 7 days', ['u2']], ['FD C matured 2 days ago and is not renewed or closed', ['u2']]]);
  await runFixedDepositDaily(new Date(EARLY.getTime() + 3_600_000));
  assert.equal(told().length, 3);
  await runFixedDepositDaily(new Date(EARLY.getTime() + 86_400_000));
  assert.deepEqual(told().slice(3).map(([title]) => title), ['FD C matured 3 days ago and is not renewed or closed']);
});

test('statuses move with the date and settle: a fully used FD does not turn into one maturing soon', async () => {
  fd('A', { maturityDate: india('2027-02-01') });
  fd('B', { maturityDate: india('2026-12-01'), status: 'PARTIALLY_UTILIZED' });
  fd('C', { maturityDate: india('2027-02-01'), bgUtilizedAmount: 1000, availableAmount: 0, status: 'FULLY_UTILIZED' });
  fd('D', { maturityDate: india('2026-12-01'), status: 'DRAFT', approvalStatus: 'DRAFT' });
  assert.equal((await runFixedDepositDaily(EARLY)).statusesUpdated, 2);
  assert.deepEqual(['A', 'B', 'C', 'D'].map((id) => db.read('fixedDeposits', id).status), ['MATURITY_APPROACHING', 'MATURED', 'FULLY_UTILIZED', 'DRAFT']);
  assert.equal((await runFixedDepositDaily(EARLY)).statusesUpdated, 0);
});

const hold = (id, status, more = {}) => {
  db.seed('fdReservations', id, { status: 'ACTIVE', fdId: 'A', assignmentId: `s-${id}`, amount: 400, expiryDate: india('2026-12-29') });
  db.seed('fdAssignments', `s-${id}`, { fdId: 'A', status, approvalId: `p-${id}`, activeAmount: 400, ...more });
  db.seed('approvals', `p-${id}`, { module: 'Fixed Deposit Management', recordType: 'ASSIGNMENT', recordId: `s-${id}`, status: 'PENDING', requestedAt: india('2026-12-29'), summary: 'x' });
};
test('a hold that ran out goes back with its approval; one a BG has used by now gives nothing back', async () => {
  fd('A', { reservedAmount: 400, bgUtilizedAmount: 400, availableAmount: 200, status: 'PARTIALLY_UTILIZED' });
  hold('h1', 'RESERVED');
  hold('h2', 'ACTIVE', { approvalId: '' });
  const result = await runFixedDepositDaily(EARLY);
  assert.deepEqual([result.expiredReservations, result.approvalsClosed, result.problems], [1, 1, []]);
  const after = db.read('fixedDeposits', 'A');
  assert.deepEqual([after.reservedAmount, after.bgUtilizedAmount, after.availableAmount], [0, 400, 600]);
  assert.deepEqual([db.read('fdAssignments', 's-h1').status, db.read('fdAssignments', 's-h2').status], ['EXPIRED', 'ACTIVE']);
  assert.deepEqual(['p-h1', 'p-h2'].map((id) => db.read('approvals', id).status), ['CANCELLED', 'CANCELLED']);
});

test('what waits too long: the approvers and whoever is named are told, once for each stage', async () => {
  fd('A', { status: 'PENDING_APPROVAL', approvalStatus: 'PENDING', approvalId: 'p1' });
  db.seed('approvals', 'p1', { module: 'Fixed Deposit Management', recordType: 'FD', recordId: 'A', status: 'PENDING', requestedAt: india('2026-12-26'), summary: 'FD A', approvers: { userIds: ['u7'], roles: [] } });
  db.seed('approvals', 'other', { module: 'Bank Guarantee Management', recordType: 'BG_REQUEST', recordId: 'x', status: 'PENDING', requestedAt: india('2026-01-01') });
  db.seed('fdRenewals', 'r1', { status: 'SUBMITTED_TO_BANK', oldFdNumber: 'Z', bankSubmissionDate: india('2026-12-20') });
  await runFixedDepositDaily(EARLY);
  assert.deepEqual(told(), [['Waiting 4 days: FD A', ['u3', 'u7']], ['Waiting 10 days: the renewal of FD Z at the bank', ['u3']]]);
  assert.equal(db.read('approvals', 'other').status, 'PENDING', 'another module’s approval is left alone');
});

test('Bank Guarantee reminders read the database’s own dates too', async () => {
  db.seed('bankGuaranteeSettings', 'org', { expiryAlertDays: [30, 7], reminders: { enabled: true, tell: { userIds: ['u1'], roles: [] }, escalations: [] } });
  db.seed('bankGuarantees', 'g1', { organizationId: 'org', bankBgNumber: 'BG-1', status: 'ACTIVE', currentExpiryDate: india('2027-01-06'), currentClaimExpiryDate: india('2027-04-06') });
  await runBankGuaranteeDaily(EARLY);
  assert.deepEqual(told(), [['BG BG-1 expires in 7 days', ['u1']]]);
});

test('the route answers only the scheduler', async () => {
  delete process.env.CRON_SECRET;
  assert.equal((await GET(new Request('http://x/'))).status, 503);
  process.env.CRON_SECRET = 's';
  assert.equal((await GET(new Request('http://x/'))).status, 401);
});
