import test from 'node:test';
import assert from 'node:assert/strict';
import { REPEAT_MS, dropRepeats, mergeNotices, myRequestHref, planNotices, requesterOf } from '../src/lib/payment-notices-core.ts';
import { defaultDataControl } from '../src/lib/daily-requisition-settings.ts';

const switches = defaultDataControl().notices;
const requisition = { id: 'r1', receptionNo: 'REC/1', depNo: 'FIN/1', partyName: 'ACME', netAmount: 1000 };
const requests = [{ requestNo: 'FIN/1', receptionNo: 'REC/1', generatedByUserId: 'asker' }];
const plan = (notices, extra = {}) => planNotices(notices, { actorId: 'clerk', switches, requests, todayKey: '2026-12-24', ...extra });

test('a paid request tells its requester, and leads to their own requests in Expenses', () => {
  const [message, ...rest] = plan([
    { event: 'paid', requisition, amount: 1000, voucherNo: 'BP/2026-27/0009', mode: 'Cheque', instrumentDate: '2026-12-24' },
  ]);
  assert.equal(rest.length, 0);
  assert.deepEqual(message.userIds, ['asker']);
  assert.equal(message.title, 'Request FIN/1 paid');
  assert.equal(message.body, '₹1,000.00 to ACME by Cheque, voucher BP/2026-27/0009. Dated 24 Dec 2026.');
  assert.equal(message.link, '/expenses/my-requests?q=FIN%2F1');
  assert.equal(message.link, myRequestHref(' FIN/1 '));
});

test('a post-dated cheque says so, and a part payment says of how much', () => {
  const [message] = plan([{ event: 'part-paid', requisition, amount: 400, voucherNo: 'V1', mode: 'Cheque', instrumentDate: '2027-02-01' }]);
  assert.equal(message.title, 'Request FIN/1 part paid');
  assert.match(message.body, /₹400\.00 of ₹1,000\.00 to ACME/);
  assert.match(message.body, /dated 01 Feb 2027 and cannot be drawn before then/);
});

test('nobody is told of their own action, and a system request has no one to tell', () => {
  assert.deepEqual(plan([{ event: 'received', requisition }], { actorId: 'asker' }), []);
  for (const generatedByUserId of ['system', 'Unknown', '', undefined]) {
    assert.deepEqual(plan([{ event: 'paid', requisition }], { requests: [{ ...requests[0], generatedByUserId }] }), []);
  }
  assert.deepEqual(plan([{ event: 'paid', requisition: { id: 'r2', receptionNo: 'REC/2' } }]), []);
});

test('a switch turned off in Data Control sends nothing', () => {
  assert.deepEqual(plan([{ event: 'paid', requisition }], { switches: { ...switches, paid: false } }), []);
});

test('two lines of one voucher on one requisition are one payment', () => {
  const line = { event: 'paid', requisition, voucherNo: 'V1' };
  const merged = mergeNotices([{ ...line, amount: 100.1 }, { ...line, amount: 200.2 }]);
  assert.equal(merged.length, 1);
  assert.equal(merged[0].amount, 300.3);
  assert.equal(mergeNotices([line, { ...line, voucherNo: 'V2' }]).length, 2);
});

test('many requests of one person come as one message', () => {
  const notices = [1, 2, 3, 4, 5, 6].map((n) => ({
    event: 'received',
    requisition: { id: `r${n}`, receptionNo: `REC/${n}`, depNo: `FIN/${n}`, netAmount: 100 },
  }));
  const messages = plan(notices, { requests: notices.map((n) => ({ requestNo: n.requisition.depNo, receptionNo: n.requisition.receptionNo, generatedByUserId: 'asker' })) });
  assert.equal(messages.length, 1);
  assert.equal(messages[0].title, '6 of your requests received');
  assert.equal(messages[0].body, 'FIN/1, FIN/2, FIN/3, FIN/4 and 2 more: ₹600.00 in all.');
  assert.equal(messages[0].link, '/expenses/my-requests');
  assert.equal(messages[0].itemId, undefined);
});

test('a group quotes a reason only when it is the same for all', () => {
  const two = (a, b) => plan(
    [{ event: 'cancelled', requisition, reason: a }, { event: 'cancelled', requisition: { ...requisition, id: 'r2', receptionNo: 'REC/2', depNo: 'FIN/2' }, reason: b }],
    { requests: [...requests, { requestNo: 'FIN/2', receptionNo: '', generatedByUserId: 'asker' }] },
  )[0].body;
  assert.match(two('No bill', 'No bill'), /Reason: No bill/);
  assert.doesNotMatch(two('No bill', 'Wrong party'), /Reason/);
});

test('a bounce tells finance too, in Daily Requisition, and nobody twice', () => {
  const messages = plan([{ event: 'bounced', requisition, amount: 1000, voucherNo: 'V1', reason: 'Funds insufficient', toUserIds: ['cashier', 'clerk'] }], {
    financeOf: new Map([['r1', ['receiver', 'cashier', 'asker']]]),
  });
  const finance = messages.find((m) => m.audience === 'finance');
  assert.deepEqual(finance.userIds.sort(), ['cashier', 'receiver']);
  assert.equal(finance.link, '/daily-requisition/entry-sheet?q=REC%2F1');
  assert.match(finance.body, /waiting for payment again\. Reason: Funds insufficient/);
  assert.deepEqual(messages.find((m) => m.audience === 'requester').userIds, ['asker']);
  assert.equal(finance.severity, 'WARNING');
});

test("a step's people are sent to its page", () => {
  const [message] = plan([{ event: 'step-arrival', requisition, stepName: 'GST & TDS Verification', toUserIds: ['a', 'b', 'clerk', 'a'] }]);
  assert.deepEqual(message.userIds, ['a', 'b']);
  assert.match(message.link, /^\/daily-requisition\/gst-(and-)?tds-verification\?q=REC%2F1$/);
});

test('the requester is only named when it is certain', () => {
  const cancelled = { event: 'cancelled', requisition };
  // Released by the cancel, so the request's own reception number is blank by now.
  assert.equal(requesterOf([{ requestNo: 'FIN/1', receptionNo: '', generatedByUserId: 'asker' }], cancelled), 'asker');
  // Received again as another requisition: this one being cancelled is not the requester's news…
  const elsewhere = [{ requestNo: 'FIN/1', receptionNo: 'REC/9', generatedByUserId: 'asker' }];
  assert.equal(requesterOf(elsewhere, cancelled), null);
  // …but money paid on it is.
  assert.equal(requesterOf(elsewhere, { event: 'paid', requisition }), 'asker');
  // One number, two people: the reception number decides, and without it nobody is told.
  const shared = [
    { requestNo: 'FIN/1', receptionNo: 'REC/1', generatedByUserId: 'a' },
    { requestNo: 'FIN/1', receptionNo: 'REC/2', generatedByUserId: 'b' },
  ];
  assert.equal(requesterOf(shared, cancelled), 'a');
  assert.equal(requesterOf(shared.map((r) => ({ ...r, receptionNo: '' })), cancelled), null);
});

test('the same event within a minute is a repeat; after it, news again', () => {
  const sent = new Map();
  const notice = { event: 'received', requisition };
  assert.equal(dropRepeats([notice], sent, 0).length, 1);
  assert.equal(dropRepeats([notice], sent, REPEAT_MS - 1).length, 0);
  assert.equal(dropRepeats([{ ...notice, event: 'sent-back' }], sent, 1000).length, 1);
  assert.equal(dropRepeats([notice], sent, REPEAT_MS).length, 1);
});
