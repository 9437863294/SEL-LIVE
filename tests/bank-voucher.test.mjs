import test from 'node:test';
import assert from 'node:assert/strict';
import {
  NOT_RECORDED,
  NO_DEPARTMENT,
  bankAndBranch,
  clearProblem,
  departmentOptions,
  directIdentity,
  directRowProblem,
  inDepartment,
  instrumentNoun,
  lineIdentity,
  missingUtrs,
  namedOr,
  payeeAndWork,
  payeeChanged,
  planUtrs,
  reissueLines,
  reissueState,
  reservationsToFree,
  voucherDepartments,
  voucherNotices,
} from '../src/lib/bank-voucher.ts';

const bank = { accountHolderName: 'Asha Traders', accountNumber: '00123456789', ifscCode: 'sbin0001234', bankName: 'SBI', branchName: 'Unit 4' };
const names = {
  department: (id) => ({ d1: 'Stores' })[id],
  project: (id) => ({ p1: 'Line 7' })[id],
};

test('a line takes its department, project, party and account from the requisition', () => {
  const line = lineIdentity({ partyName: ' ASHA TRADERS ', departmentId: 'd1', projectId: 'p1', bankDetails: { ...bank, source: 'manual' } }, names);
  assert.deepEqual(line, {
    partyName: 'ASHA TRADERS',
    departmentId: 'd1',
    departmentName: 'Stores',
    projectId: 'p1',
    projectName: 'Line 7',
    payTo: { accountHolderName: 'ASHA TRADERS', accountNumber: '00123456789', ifscCode: 'SBIN0001234', bankName: 'SBI', branchName: 'UNIT 4' },
  });
});

test('what cannot be read is left out, never written as undefined', () => {
  const line = lineIdentity({ partyName: 'A', departmentId: 'gone', projectId: '', bankDetails: { accountNumber: '' } }, names);
  assert.deepEqual(line, { partyName: 'A', departmentId: 'gone' });
  assert.ok(!Object.values(line).includes(undefined));
  assert.deepEqual(directIdentity({ partyName: 'B' }, names), { partyName: 'B' });
});

test('a changed payee or account stops the voucher; other changes do not', () => {
  const shown = { partyName: 'ASHA', bankDetails: bank, departmentId: 'd1' };
  assert.equal(payeeChanged(shown, { ...shown, departmentId: 'd2' }), null);
  assert.equal(payeeChanged(shown, { ...shown, bankDetails: { ...bank, branchName: 'OTHER' } }), null);
  assert.match(payeeChanged(shown, { ...shown, partyName: 'BIJU' }), /payee is now "BIJU"/);
  assert.match(payeeChanged(shown, { ...shown, bankDetails: { ...bank, accountNumber: '999999' } }), /now 999999 \(SBIN0001234\)/);
  assert.match(payeeChanged(shown, { partyName: 'ASHA' }), /account was removed/);
  assert.equal(payeeChanged({ partyName: 'ASHA' }, { partyName: 'ASHA' }), null);
});

const match = (over = {}) => ({ receptionNo: 'RC-7', depNo: 'ST/12', partyName: 'ASHA', status: 'Pending', stageLabel: 'At Verification', balance: 500, voucherNos: [], ...over });

test('a real requisition cannot be paid as a direct row, and the reason names where it is', () => {
  assert.equal(directRowProblem('ABC', []), null);
  assert.match(directRowProblem('RC-7', [match()]), /RC-7 \(ASHA\) is a requisition still at “Verification”/);
  assert.match(directRowProblem('RC-7', [match({ status: 'Verified', stageLabel: 'Verified' })]), /still at “Verified”/);
  assert.match(directRowProblem('RC-7', [match({ status: 'Paid', stageLabel: 'Paid', voucherNos: ['BP/2026-27/0004'] })]), /already paid by BP\/2026-27\/0004/);
  assert.match(directRowProblem('RC-7', [match({ status: 'Paid', stageLabel: 'Paid' })]), /already paid outside Bank Balance/);
  assert.match(directRowProblem('RC-7', [match({ status: 'Received for Payment', stageLabel: 'Awaiting payment' })]), /waiting for payment, ₹500.00 due/);
  assert.match(directRowProblem('RC-7', [match({ status: 'Partially Paid', stageLabel: 'Part paid' })]), /waiting for payment/);
  // Status says payable, but an approval step holds it.
  assert.match(directRowProblem('RC-7', [match({ status: 'Received for Payment', stageLabel: 'At Final check' })]), /still at “Final check”/);
  assert.match(directRowProblem('RC-7', [match({ status: 'Cancelled', stageLabel: 'Cancelled' })]), /cancelled in Daily Requisition/);
});

const line = (id, over = {}) => ({ lineId: id, partyName: `P${id}`, description: 'x', amount: 100, expenseId: `e${id}`, utrNumber: '', ...over });
const voucher = (over = {}) => ({ id: 'v1', voucherNo: 'BP/2026-27/0001', mode: 'NEFT', status: 'Issued', instrumentDate: '2026-12-20', lines: [line('1'), line('2', { utrNumber: 'SBIN001' })], ...over });

test('UTRs are filled in or corrected, and nothing else on the line moves', () => {
  const plan = planUtrs(voucher(), [{ lineId: '1', utrNumber: ' hdfc 0099 ', amount: 1 }, { lineId: '2', utrNumber: 'SBIN001' }]);
  assert.equal(plan.ok, true);
  assert.deepEqual(plan.changes, [{ lineId: '1', expenseId: 'e1', partyName: 'P1', from: '', to: 'HDFC0099' }]);
  assert.deepEqual(plan.lines, [line('1', { utrNumber: 'HDFC0099' }), line('2', { utrNumber: 'SBIN001' })]);
  assert.equal(planUtrs(voucher({ status: 'Cleared' }), [{ lineId: '2', utrNumber: 'SBIN002' }]).changes[0].from, 'SBIN001');
});

test('UTRs are refused on a closed voucher, a cheque, an unknown payee, or when unreadable', () => {
  const one = [{ lineId: '1', utrNumber: 'HDFC0099' }];
  assert.match(planUtrs(voucher({ status: 'Cancelled' }), one).error, /cancelled/);
  assert.match(planUtrs(voucher({ mode: 'Cheque' }), one).error, /no UTR/);
  assert.match(planUtrs(voucher(), [{ lineId: '9', utrNumber: 'HDFC0099' }]).error, /no longer on the voucher/);
  assert.match(planUtrs(voucher(), [{ lineId: '1', utrNumber: '<b>' }]).error, /not a UTR/);
  assert.match(planUtrs(voucher(), [{ lineId: '1', utrNumber: '' }]).error, /No UTR number was entered/);
  assert.equal(missingUtrs(voucher()), 1);
  assert.equal(missingUtrs(voucher({ mode: 'Cheque' })), 0);
  assert.equal(missingUtrs(voucher({ status: 'Bounced' })), 0);
});

test('a voucher clears once, from its own date up to today', () => {
  const v = voucher();
  assert.equal(clearProblem(v, '2026-12-22', '2026-12-24'), null);
  assert.equal(clearProblem(v, '2026-12-20', '2026-12-24'), null);
  assert.match(clearProblem(v, '2026-12-19', '2026-12-24'), /dated 20-12-2026/);
  assert.match(clearProblem(v, '2026-12-25', '2026-12-24'), /after today/);
  assert.match(clearProblem({ ...v, status: 'Cleared' }, '2026-12-22', '2026-12-24'), /already cleared/);
  assert.match(clearProblem(v, '', '2026-12-24'), /missing/);
});

test('a closed voucher is issued again once; its replacement carries on from there', () => {
  const old = voucher({ status: 'Bounced' });
  assert.equal(reissueState(old, [old]).can, true);
  assert.equal(reissueState(voucher(), [old]).can, false);
  const again = { id: 'v2', voucherNo: 'BP/2026-27/0002', status: 'Bounced', reissueOfId: 'v1' };
  assert.deepEqual(reissueState(old, [old, again]), { can: false, reissuedAs: { id: 'v2', voucherNo: 'BP/2026-27/0002' } });
  assert.equal(reissueState(again, [old, again]).can, true);
});

test('a reissue pays no more than is still due, and leaves off what is no longer payable', () => {
  const old = { lines: [line('1', { requisitionId: 'r1', amount: 600 }), line('2', { requisitionId: 'r1', amount: 600 }), line('3', { requisitionId: 'r2', receptionNo: 'RC-2' }), line('4', { amount: 75 })] };
  const plan = reissueLines(old, new Map([['r1', { netAmount: 1000, paidAmount: 0 }]]));
  assert.deepEqual(plan.lines.map((l) => [l.line.lineId, l.amount]), [['1', 600], ['2', 400], ['4', 75]]);
  assert.deepEqual(plan.leftOff, ['RC-2']);
});

test('departments read by their current name, and old lines say so', () => {
  const known = new Map([['d1', 'Stores & Purchase']]);
  assert.equal(namedOr('d1', 'Stores', known), 'Stores & Purchase');
  assert.equal(namedOr('d9', 'Civil', known), 'Civil');
  assert.equal(namedOr('d9', undefined, known), 'Name not available');
  assert.equal(namedOr(undefined, undefined, known), NOT_RECORDED);
  assert.deepEqual(voucherDepartments({ lines: [line('1', { departmentId: 'd1' }), line('2', { departmentId: 'd1' }), line('3')] }, known), ['Stores & Purchase', NOT_RECORDED]);
  assert.equal(bankAndBranch({ bankName: 'SBI', branchName: '' }), 'SBI');
});

test('requesters are told paid or part paid by what the requisition became', () => {
  const v = voucher();
  const [full, part] = voucherNotices('issued', v, [
    { id: 'r1', receptionNo: 'RC-1', depNo: 'ST/1', partyName: 'A', netAmount: 100, amount: 100, status: 'Paid' },
    { id: 'r2', depNo: '', amount: 40, netAmount: 100, status: 'Partially Paid' },
  ]);
  assert.equal(full.event, 'paid');
  assert.deepEqual(part, { event: 'part-paid', requisition: { id: 'r2', netAmount: 100 }, amount: 40, voucherNo: v.voucherNo, mode: 'NEFT', instrumentDate: '2026-12-20' });
  const [bounced] = voucherNotices('Bounced', v, [{ id: 'r1', amount: 100 }], ' Funds short ');
  assert.equal(bounced.event, 'bounced');
  assert.equal(bounced.reason, 'Funds short');
  assert.equal(voucherNotices('Cancelled', v, [{ id: 'r1', amount: 1 }])[0].event, 'voucher-cancelled');
});

test('cancelling frees the number however it was stored, and never another voucher\'s', () => {
  const voucher = { id: 'v1', accountId: 'a1', mode: 'Cheque', instrumentNo: '451' };
  assert.deepEqual(reservationsToFree(voucher, [{ key: 'a1_cheque_000451', voucherId: 'v1' }]), ['a1_cheque_000451']);
  assert.deepEqual(reservationsToFree(voucher, [{ key: 'a1_cheque_451', voucherId: 'v2' }]), []);
  // The oldest reservations name no voucher: only the very number this voucher has is its own.
  assert.deepEqual(reservationsToFree(voucher, [{ key: 'a1_cheque_451' }, { key: 'a1_cheque_000451' }]), ['a1_cheque_451']);
});

test('what a payment went out as', () => {
  assert.deepEqual(['Cheque', 'e-Cheque', 'Demand Draft', 'NEFT', 'Some new method'].map(instrumentNoun), ['cheque', 'cheque', 'demand draft', 'transfer', 'transfer']);
});

test('a department filter offers what the records carry, and "Not recorded" for older ones', () => {
  const records = [{ departmentId: 'd2', departmentName: 'Works' }, { departmentId: 'd1', departmentName: 'Old name' }, {}, { departmentId: 'd2' }];
  assert.deepEqual(departmentOptions(records, new Map([['d1', 'Stores']])), [
    { id: 'd1', name: 'Stores' },
    { id: 'd2', name: 'Works' },
    { id: NO_DEPARTMENT, name: NOT_RECORDED },
  ]);
  assert.deepEqual(departmentOptions([{}, {}], new Map()), []);
  assert.deepEqual(records.map((r) => inDepartment(r, 'd2')), [true, false, false, true]);
  assert.deepEqual(records.map((r) => inDepartment(r, NO_DEPARTMENT)), [false, false, true, false]);
  assert.ok(records.every((r) => inDepartment(r, 'all')));
});

test('a payee is not said twice, and an old entry keeps its whole description', () => {
  assert.deepEqual(payeeAndWork({ partyName: 'ASHA', description: 'ASHA — Cement, 40 bags' }), { payee: 'ASHA', work: 'Cement, 40 bags' });
  assert.deepEqual(payeeAndWork({ partyName: 'ASHA', description: 'Advance to Asha' }), { payee: 'ASHA', work: 'Advance to Asha' });
  assert.deepEqual(payeeAndWork({ description: 'ASHA — Cement' }), { payee: '', work: 'ASHA — Cement' });
  assert.deepEqual(payeeAndWork({}), { payee: '', work: '' });
});
