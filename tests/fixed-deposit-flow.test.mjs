// A fixed deposit's whole life, with approval on and off, through the functions the screens call, on a
// database in memory.

import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import test, { beforeEach } from 'node:test';
import { failReads, list, mendReads, place, read, reset } from './helpers/browser-firestore.mjs';

const NO_PUSH = 'stub-of-push-delivery:';
registerHooks({
  resolve: (specifier, context, next) => (specifier === '@/lib/notifications' ? { url: NO_PUSH, shortCircuit: true } : next(specifier, context)),
  load: (url, context, next) => (url === NO_PUSH ? { format: 'module', source: 'export const requestPushDelivery = async () => {};', shortCircuit: true } : next(url, context)),
});
const {
  assignFixedDeposits, completeFdClosure, completeFdRenewal, completeFdReplacement, createFdAssignments, createFixedDeposit, decideFDRequest, deleteFixedDeposit, loadFDSettings,
  recalculateFdUtilization, recordFdInterest, removeFdInterest, requestAssignmentRelease, requestFdClosure, requestFdRenewal, requestFdReplacement, saveFDSettings,
  setFdOpening, setFixedDepositHold, submitFixedDeposit, updateFixedDeposit,
} = await import('../src/lib/fixed-deposit-service.ts');
const { openLetterOfCredit, reserveLCFdMargin } = await import('../src/lib/letter-of-credit-service.ts');

const day = (offset) => { const date = new Date(); date.setDate(date.getDate() + offset); return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`; };
const asha = { userId: 'u-asha', userName: 'Asha', role: 'Accounts', organizationId: 'org', organizationName: 'Sample Works' };
const ravi = { ...asha, userId: 'u-ravi', userName: 'Ravi' };
const meera = { ...asha, userId: 'u-meera', userName: 'Meera', role: 'Director' };
const OFF = { approvalRequired: false, requireFdReceipt: false };
const ON = { requireFdReceipt: false };
const start = (settings, more = {}) => reset({ 'settings/fixedDeposit': settings, ...more });
const values = (changes = {}) => ({
  fdType: 'REGULAR', bankId: 'a1', bankName: 'Sample Bank', branchName: 'Main', fdNumber: 'FD-1', holderName: 'Sample Works', holderType: 'Organization', jointHolderName: '', nomineeName: '', pan: '', beneficialOwner: '',
  projectId: '', purpose: 'GENERAL_INVESTMENT', sourceOfFunds: 'Current Account', principalAmount: 1000, currency: 'INR', valueDate: day(-65), tenureMonths: 0, tenureDays: 365, maturityDate: day(300), interestRate: 7,
  interestCalculationMethod: 'SIMPLE', interestPaymentFrequency: 'On maturity', maturityAmount: 0, eligibleMarginPercentage: 100, prematureClosurePenalty: 0, autoRenewal: false, lienMarked: false, lienHolder: '', lienDate: '', lienAmount: 0, lienPurpose: '',
  bankConfirmationReference: '', remarks: '', ...changes,
});
const target = (items, changes = {}) => ({
  instrumentType: 'BG', instrumentId: '', instrumentNumber: 'BG-9', bankId: 'a1', bankName: 'Sample Bank', projectId: '', projectName: '', partyName: 'Riverside', instrumentAmount: 4000, marginPercentage: 10, requiredMarginAmount: 400,
  assignmentDate: day(0), obligationEndDate: day(200), expectedReleaseDate: day(200), purpose: '', remarks: '', items, ...changes,
});
const only = (at) => { const rows = list(at); assert.equal(rows.length, 1, `${at} holds one`); return rows[0]; };
const waiting = () => list('approvals').filter((row) => row.status === 'PENDING');
const active = async (changes = {}, actor = asha) => { const { id } = await createFixedDeposit(values(changes), actor); await submitFixedDeposit(id, actor); return id; };
const holds = (id) => { const fd = read(`fixedDeposits/${id}`); return [fd.bgUtilizedAmount, fd.lcUtilizedAmount, fd.reservedAmount, fd.availableAmount, fd.status]; };
beforeEach(() => start(OFF));

test('approval off: a new FD is active as soon as it is submitted, and BG and LC may use it', async () => {
  const { id, referenceNumber } = await createFixedDeposit(values(), asha);
  assert.match(referenceNumber, /^FD\/SW\/\d{4}-\d{2}\/0001$/);
  assert.equal(read(`fixedDeposits/${id}`).status, 'DRAFT');
  assert.equal(await submitFixedDeposit(id, asha), 'ACTIVE');
  const fd = read(`fixedDeposits/${id}`);
  assert.deepEqual([fd.status, fd.approvalStatus, fd.approvalNeeded, fd.availableAmount, fd.maturityAmount, fd.expectedTds], ['ACTIVE', 'APPROVED', false, 1000, 1070, 7]);
  assert.equal(list('approvals').length, 0);
});

test('approval on: it waits, its maker cannot approve it, another can, and both are told', async () => {
  start(ON);
  const { id } = await createFixedDeposit(values(), asha);
  assert.equal(await submitFixedDeposit(id, asha), 'PENDING');
  assert.equal(waiting()[0].summary, 'FD FD-1, Sample Bank, ₹1,000.00');
  await assert.rejects(decideFDRequest('FD', id, 'APPROVE', '', asha), /your own request/);
  await assert.rejects(decideFDRequest('FD', id, 'RETURN', ' ', ravi), /Give a reason/);
  assert.equal(await decideFDRequest('FD', id, 'RETURN', 'Wrong rate', ravi), 'DONE');
  assert.deepEqual([read(`fixedDeposits/${id}`).approvalStatus, read(`fixedDeposits/${id}`).approvalComments, waiting().length], ['RETURNED', 'Wrong rate', 0]);
  await submitFixedDeposit(id, asha);
  await decideFDRequest('FD', id, 'APPROVE', '', ravi);
  assert.deepEqual([read(`fixedDeposits/${id}`).status, read(`fixedDeposits/${id}`).approvedByName], ['ACTIVE', 'Ravi']);
  assert.deepEqual(list('userNotifications').filter((row) => row.userId).map((row) => [row.userId, row.title]), [['u-asha', 'FD request sent back'], ['u-asha', 'FD request approved']]);
});

test('one who only sends a draft for another cannot approve it either; somebody may withdraw their own', async () => {
  start(ON);
  const { id } = await createFixedDeposit(values(), asha);
  await submitFixedDeposit(id, ravi);
  await assert.rejects(decideFDRequest('FD', id, 'APPROVE', '', ravi), /your own request/);
  await assert.rejects(decideFDRequest('FD', id, 'WITHDRAW', '', meera), /Only the person who asked/);
  await decideFDRequest('FD', id, 'WITHDRAW', '', ravi);
  assert.deepEqual([read(`fixedDeposits/${id}`).approvalStatus, waiting().length], ['DRAFT', 0]);
});

test('stages: each named approver in turn, and only then is it done', async () => {
  const stage = (id, name, who) => ({ id, name, approvers: who, aboveAmount: 0, uptoAmount: null, alsoForExceptions: false });
  start({ ...ON, approvalStages: [stage('a', 'Accounts', { userIds: ['u-ravi'], roles: [] }), stage('b', 'Director', { userIds: [], roles: ['Director'] })] });
  const { id } = await createFixedDeposit(values(), asha);
  await submitFixedDeposit(id, asha);
  await assert.rejects(decideFDRequest('FD', id, 'APPROVE', '', meera), /waits for Accounts/);
  assert.equal(await decideFDRequest('FD', id, 'APPROVE', 'ok', ravi), 'NEXT');
  assert.equal(read(`fixedDeposits/${id}`).status, 'PENDING_APPROVAL');
  assert.deepEqual([waiting()[0].stage, waiting()[0].requestedByName, waiting()[0].requiredRole], ['Director', 'Asha', 'Director']);
  await assert.rejects(decideFDRequest('FD', id, 'APPROVE', '', ravi), /waits for Director/);
  assert.equal(await decideFDRequest('FD', id, 'APPROVE', '', meera), 'DONE');
  assert.equal(read(`fixedDeposits/${id}`).status, 'ACTIVE');
});

test('the receipt is asked for before it is submitted, wherever it was added', async () => {
  start({ approvalRequired: false });
  const { id } = await createFixedDeposit(values(), asha);
  await assert.rejects(submitFixedDeposit(id, asha), /documents first: FD Receipt/);
  place('documents/d1', { fdId: id, documentType: 'FD_RECEIPT', status: 'ACTIVE' });
  assert.equal(await submitFixedDeposit(id, asha), 'ACTIVE');
});

test('the same number at the same bank is refused under any of its accounts, and free again once deleted', async () => {
  const id = await active();
  await assert.rejects(createFixedDeposit(values({ bankId: 'a2', bankName: 'SAMPLE BANK' }), asha), /already in the register/);
  await createFixedDeposit(values({ bankId: 'b1', bankName: 'Other Bank' }), asha);
  await assert.rejects(deleteFixedDeposit(id, '', asha), /Give a reason/);
  await deleteFixedDeposit(id, 'Entered twice', asha);
  assert.equal(read(`fixedDeposits/${id}`).isDeleted, true);
  await createFixedDeposit(values(), asha);
});

test('the error on the screen: an FD that cannot be used is named with the reason, and never sent as nothing', async () => {
  const { id } = await createFixedDeposit(values(), asha);
  await assert.rejects(assignFixedDeposits(target([{ fdId: id, amount: 400 }]), asha), /FD-1: draft, not submitted/);
  await submitFixedDeposit(id, asha);
  await assert.rejects(assignFixedDeposits(target([{ fdId: id, amount: 0 }]), asha), /Enter how much to assign from FD FD-1/);
  await assert.rejects(assignFixedDeposits(target([]), asha), /Choose at least one/);
  await assert.rejects(assignFixedDeposits(target([{ fdId: id, amount: 1500 }]), asha), /only ₹1,000.00 available/);
  assert.equal(list('fdAssignments').length, 0);
});

test('approval off: an assignment counts at once; on: it is held until approved', async () => {
  const id = await active();
  await assignFixedDeposits(target([{ fdId: id, amount: 400 }]), asha);
  assert.deepEqual(holds(id), [400, 0, 0, 600, 'PARTIALLY_UTILIZED']);
  assert.equal(only('fdAssignments').status, 'ACTIVE');
  await saveFDSettings({ approvalRequired: true }, asha);
  await assignFixedDeposits(target([{ fdId: id, amount: 400 }], { instrumentType: 'LC', instrumentNumber: 'LC-1' }), asha);
  assert.deepEqual(holds(id), [400, 0, 400, 200, 'PARTIALLY_UTILIZED']);
  const held = list('fdAssignments').find((row) => row.status === 'RESERVED');
  await decideFDRequest('ASSIGNMENT', held.id, 'APPROVE', '', ravi);
  assert.deepEqual(holds(id), [400, 400, 0, 200, 'PARTIALLY_UTILIZED']);
  assert.equal(only('fdReservations').status, 'CONVERTED');
  await assert.rejects(decideFDRequest('ASSIGNMENT', held.id, 'APPROVE', '', ravi), /no longer waiting/);
});

test('refused or withdrawn, the amount goes back to the FD', async () => {
  const id = await active();
  await saveFDSettings({ approvalRequired: true }, asha);
  for (const [action, who, status] of [['REJECT', ravi, 'REJECTED'], ['WITHDRAW', asha, 'CANCELLED']]) {
    await assignFixedDeposits(target([{ fdId: id, amount: 400 }]), asha);
    const held = list('fdAssignments').find((row) => row.status === 'RESERVED');
    await decideFDRequest('ASSIGNMENT', held.id, action, 'No', who);
    assert.equal(read(`fdAssignments/${held.id}`).status, status);
    assert.deepEqual(holds(id), [0, 0, 0, 1000, 'ACTIVE']);
  }
  assert.equal(waiting().length, 0);
});

test('set aside with approval off: no approval is raised, and whoever set it aside can use it', async () => {
  const id = await active();
  await assignFixedDeposits(target([{ fdId: id, amount: 400 }], { reserveOnly: true }), asha);
  assert.equal(list('approvals').length, 0);
  await decideFDRequest('ASSIGNMENT', only('fdAssignments').id, 'APPROVE', '', asha);
  assert.deepEqual(holds(id), [400, 0, 0, 600, 'PARTIALLY_UTILIZED']);
});

test('checks stop it, an exception with its reason lets it through, and turned off they say nothing', async () => {
  const id = await active();
  const other = target([{ fdId: id, amount: 400 }], { bankId: 'b1', bankName: 'Other Bank' });
  await assert.rejects(assignFixedDeposits(other, asha), /with another bank, Sample Bank/);
  await assert.rejects(assignFixedDeposits({ ...other, exceptionApproved: true }, asha), /reason for the exception/);
  await assignFixedDeposits({ ...other, exceptionApproved: true, exceptionReason: 'Bank agreed' }, asha);
  assert.equal(only('fdAssignments').exceptionReason, 'Bank agreed');
  await saveFDSettings({ allowExceptions: false }, asha);
  await assert.rejects(assignFixedDeposits({ ...other, exceptionApproved: true, exceptionReason: 'x' }, asha), /turned off/);
  await saveFDSettings({ checks: { otherBank: 'off', maturesEarly: 'stop', marginDiffers: 'stop' } }, asha);
  await assignFixedDeposits(other, asha);
  await assert.rejects(assignFixedDeposits(target([{ fdId: id, amount: 100 }]), asha), /less than the ₹400.00 margin needed/);
});

test('what a BG holds already counts towards its margin, and the BG shows it', async () => {
  place('bankGuarantees/bg1', { organizationId: 'org', bankBgNumber: 'BG-9', fdMarginAmount: 0 });
  const id = await active();
  await saveFDSettings({ checks: { otherBank: 'stop', maturesEarly: 'stop', marginDiffers: 'off' } }, asha);
  await assignFixedDeposits(target([{ fdId: id, amount: 150 }], { instrumentId: 'bg1' }), asha);
  await saveFDSettings({ checks: { otherBank: 'stop', maturesEarly: 'stop', marginDiffers: 'stop' } }, asha);
  await assert.rejects(assignFixedDeposits(target([{ fdId: id, amount: 400 }], { instrumentId: 'bg1' }), asha), /₹550.00 in all is more than/);
  await assignFixedDeposits(target([{ fdId: id, amount: 250 }], { instrumentId: 'bg1' }), asha);
  assert.equal(read('bankGuarantees/bg1').fdMarginAmount, 400);
});

test('release: with the bank word at once, waiting ones counted, never more than is assigned', async () => {
  const id = await active();
  await assignFixedDeposits(target([{ fdId: id, amount: 400 }]), asha);
  const release = (amount, changes = {}) => requestAssignmentRelease({ assignmentId: only('fdAssignments').id, amount, effectiveDate: day(0), reason: 'Work over', bankConfirmationReference: 'B/1', authorizedOverride: false, ...changes }, asha);
  await assert.rejects(release(100, { bankConfirmationReference: '' }), /bank’s reference/);
  assert.equal(await release(100), 'DONE');
  assert.deepEqual(holds(id), [300, 0, 0, 700, 'PARTIALLY_UTILIZED']);
  await saveFDSettings({ approvalRequired: true }, asha);
  assert.equal(await release(200, { bankConfirmationReference: '', authorizedOverride: true }), 'PENDING');
  await assert.rejects(release(200), /up to ₹100.00: ₹200.00 more is waiting/);
  await decideFDRequest('RELEASE', list('fdReleaseRequests').find((row) => row.status === 'PENDING_APPROVAL').id, 'APPROVE', '', ravi);
  assert.deepEqual(holds(id), [100, 0, 0, 900, 'PARTIALLY_UTILIZED']);
  assert.equal(only('fdAssignments').status, 'PARTIALLY_RELEASED');
});

const renewal = (fdId, changes = {}) => ({ fdId, newFdNumber: '', newValueDate: day(0), newMaturityDate: day(365), interestReceived: 70, tdsAmount: 7, additionalDepositAmount: 0, withdrawalAmount: 0, renewalPrincipalAmount: 1063, newInterestRate: 8, newMaturityAmount: 0, renewalReason: '', ...changes });
test('renewal: the new FD takes over with everything the old one backs, holds included', async () => {
  const id = await active();
  await assignFixedDeposits(target([{ fdId: id, amount: 400 }]), asha);
  await assignFixedDeposits(target([{ fdId: id, amount: 400 }], { instrumentNumber: 'BG-10', reserveOnly: true }), asha);
  await assert.rejects(requestFdRenewal(renewal(id, { renewalPrincipalAmount: 500 }), asha), /would cover ₹500.00, but ₹800.00 is assigned/);
  assert.equal(await requestFdRenewal(renewal(id), asha), 'DONE');
  await assert.rejects(requestFdRenewal(renewal(id), asha), /already being renewed/);
  await assert.rejects(assignFixedDeposits(target([{ fdId: id, amount: 100 }]), asha), /being renewed/);
  await assert.rejects(completeFdRenewal(only('fdRenewals').id, { newFdNumber: '', bankReference: 'R/1' }, asha), /number of the new FD/);
  const next = await completeFdRenewal(only('fdRenewals').id, { newFdNumber: 'FD-1', bankReference: 'R/1' }, asha);
  assert.deepEqual(holds(next), [400, 0, 400, 263, 'PARTIALLY_UTILIZED']);
  assert.deepEqual(holds(id), [0, 0, 0, 0, 'RENEWED']);
  const fd = read(`fixedDeposits/${next}`);
  assert.deepEqual([fd.previousFdId, read(`fixedDeposits/${id}`).renewedAsFdId, fd.interestReceived, fd.maturityAmount, fd.expectedTds], [id, next, 0, 1148.04, 8.5]);
  assert.match(fd.referenceNumber, /\/0001\/R1$/);
  assert.ok(list('fdAssignments').every((row) => row.fdId === next));
  assert.equal(only('fdReservations').fdId, next);
  assert.deepEqual([read(`fixedDeposits/${id}`).interestReceived, read(`fixedDeposits/${id}`).tdsDeducted], [70, 7]);
});

test('a draft can be neither renewed nor closed, and refusing puts an FD back in force', async () => {
  const { id } = await createFixedDeposit(values(), asha);
  await assert.rejects(requestFdRenewal(renewal(id), asha), /still a draft/);
  await submitFixedDeposit(id, asha);
  await saveFDSettings({ approvalRequired: true }, asha);
  await requestFdRenewal(renewal(id), asha);
  await decideFDRequest('RENEWAL', only('fdRenewals').id, 'REJECT', 'Close it instead', ravi);
  assert.equal(read(`fixedDeposits/${id}`).status, 'ACTIVE');
});

const closure = (fdId, changes = {}) => ({ fdId, closureType: 'PREMATURE', proposedDate: day(0), principalAmount: 0, actualInterest: 20, tdsAmount: 2, penaltyAmount: 5, otherCharges: 0, creditAccountId: 'a1', reason: 'Funds needed', ...changes });
const paid = { bankReference: 'C/1', actualDate: day(0), actualInterest: 20, tdsAmount: 2, penaltyAmount: 5, otherCharges: 0 };
test('closure: blocked while something is assigned, withdrawn at the bank, and finished', async () => {
  const id = await active();
  await assignFixedDeposits(target([{ fdId: id, amount: 400 }]), asha);
  await assert.rejects(requestFdClosure(closure(id), asha), /₹400.00 of FD FD-1 is still assigned/);
  await requestAssignmentRelease({ assignmentId: only('fdAssignments').id, amount: 400, effectiveDate: day(0), reason: 'Over', bankConfirmationReference: 'B/1', authorizedOverride: false }, asha);
  await requestFdClosure(closure(id), asha);
  await decideFDRequest('CLOSURE', only('fdClosures').id, 'WITHDRAW', '', asha);
  assert.equal(read(`fixedDeposits/${id}`).status, 'ACTIVE');
  await requestFdClosure(closure(id), asha);
  const open = list('fdClosures').find((row) => row.status === 'SUBMITTED_TO_BANK');
  await completeFdClosure(open.id, paid, asha);
  assert.deepEqual([read(`fixedDeposits/${id}`).status, read(`fixedDeposits/${id}`).availableAmount], ['PREMATURELY_CLOSED', 0]);
  assert.deepEqual([read(`fdClosures/${open.id}`).netProceeds, read(`fdClosures/${open.id}`).financialLoss], [1013, 57]);
});

test('closing a part leaves the rest in force, and its loss is of that part alone', async () => {
  const id = await active();
  await requestFdClosure(closure(id, { closureType: 'PARTIAL', principalAmount: 400 }), asha);
  await completeFdClosure(only('fdClosures').id, paid, asha);
  const fd = read(`fixedDeposits/${id}`);
  assert.deepEqual([fd.principalAmount, fd.eligibleValue, fd.availableAmount, fd.expectedInterest, fd.maturityAmount, fd.status], [600, 600, 600, 42, 642, 'ACTIVE']);
  assert.equal(only('fdClosures').financialLoss, 15);
});

test('replacement: approved, then done with the bank word, one FD free as the other takes over', async () => {
  const first = await active();
  const second = await active({ fdNumber: 'FD-2' });
  await assignFixedDeposits(target([{ fdId: first, amount: 400 }]), asha);
  await saveFDSettings({ approvalRequired: true }, asha);
  await requestFdReplacement({ assignmentId: only('fdAssignments').id, replacementFdId: second, amount: 400, reason: 'Closing FD-1' }, asha);
  const id = only('fdReplacementRequests').id;
  await assert.rejects(completeFdReplacement(id, 'B/2', asha), /no longer waiting/);
  await decideFDRequest('REPLACEMENT', id, 'APPROVE', '', ravi);
  assert.deepEqual(holds(first), [400, 0, 0, 600, 'PARTIALLY_UTILIZED'], 'nothing moves on approval alone');
  await completeFdReplacement(id, 'B/2', asha);
  assert.deepEqual([holds(first), holds(second)], [[0, 0, 0, 1000, 'ACTIVE'], [400, 0, 0, 600, 'PARTIALLY_UTILIZED']]);
});

test('replacement by an FD of another bank: refused, or gone past with its reason to the end', async () => {
  const first = await active();
  const second = await active({ fdNumber: 'FD-2', bankId: 'b1', bankName: 'Other Bank' });
  await assignFixedDeposits(target([{ fdId: first, amount: 400 }]), asha);
  const wanted = { assignmentId: only('fdAssignments').id, replacementFdId: second, amount: 400, reason: 'Closing FD-1' };
  await assert.rejects(requestFdReplacement(wanted, asha), /with another bank, Other Bank/);
  assert.equal(await requestFdReplacement({ ...wanted, exceptionReason: 'Bank agreed' }, asha), 'DONE');
  await completeFdReplacement(only('fdReplacementRequests').id, 'B/2', asha);
  assert.deepEqual(holds(second), [400, 0, 0, 600, 'PARTIALLY_UTILIZED']);
  assert.equal(list('fdAssignments').find((row) => row.fdId === second).exceptionReason, 'Bank agreed');
});

test('correcting: all of a draft, only particulars once something is recorded', async () => {
  const id = await active();
  await updateFixedDeposit(id, values({ principalAmount: 2000, fdNumber: 'FD-1A' }), asha);
  assert.deepEqual([read(`fixedDeposits/${id}`).principalAmount, read(`fixedDeposits/${id}`).availableAmount, read(`fixedDeposits/${id}`).fdNumber], [2000, 2000, 'FD-1A']);
  await createFixedDeposit(values(), asha);
  await assignFixedDeposits(target([{ fdId: id, amount: 400 }]), asha);
  await updateFixedDeposit(id, values({ principalAmount: 9, fdNumber: 'FD-1A', remarks: 'Checked' }), asha);
  assert.deepEqual([read(`fixedDeposits/${id}`).principalAmount, read(`fixedDeposits/${id}`).remarks], [2000, 'Checked']);
  await assert.rejects(deleteFixedDeposit(id, 'x', asha), /cannot be deleted|recorded on it/);
});

test('correcting one that waits takes it back: the old approval is void, and it is asked for anew', async () => {
  start(ON);
  const { id } = await createFixedDeposit(values(), asha);
  await submitFixedDeposit(id, asha);
  const old = waiting()[0].id;
  await updateFixedDeposit(id, values({ principalAmount: 2000 }), asha, 'all');
  const fd = read(`fixedDeposits/${id}`);
  assert.deepEqual([fd.status, fd.approvalStatus, fd.approvalId, fd.principalAmount, read(`approvals/${old}`).status], ['DRAFT', 'DRAFT', '', 2000, 'CANCELLED']);
  await assert.rejects(decideFDRequest('FD', id, 'APPROVE', '', ravi, { approvalId: old }), /no longer waiting/);
  await submitFixedDeposit(id, asha);
  assert.equal(waiting()[0].amount, 2000);
  // Approved while the form was open: what was typed is not half saved.
  await decideFDRequest('FD', id, 'APPROVE', '', ravi);
  await assert.rejects(updateFixedDeposit(id, values({ principalAmount: 9000 }), asha, 'all'), /changed since you opened it/);
  assert.equal(read(`fixedDeposits/${id}`).principalAmount, 2000);
});

test('hold and interest', async () => {
  const id = await active();
  await setFixedDepositHold(id, true, 'Under audit', asha);
  await assert.rejects(assignFixedDeposits(target([{ fdId: id, amount: 400 }]), asha), /on hold/);
  await setFixedDepositHold(id, false, '', asha);
  assert.equal(read(`fixedDeposits/${id}`).status, 'ACTIVE');
  const receipt = { date: day(0), amount: 30, tdsAmount: 3, bankReference: '', remarks: '' };
  await assert.rejects(recordFdInterest(id, { ...receipt, tdsAmount: 40 }, asha), /TDS cannot be more/);
  await recordFdInterest(id, receipt, asha);
  await recordFdInterest(id, { ...receipt, amount: 20, tdsAmount: 2 }, asha);
  assert.deepEqual([read(`fixedDeposits/${id}`).interestReceived, read(`fixedDeposits/${id}`).tdsDeducted], [50, 5]);
  await removeFdInterest(id, read(`fixedDeposits/${id}`).interestReceipts[0].id, asha);
  assert.equal(read(`fixedDeposits/${id}`).interestReceived, 20);
});

test('checking the balances puts wrong ones right, leaves openings, and gives closed ones nothing', async () => {
  const id = await active();
  await assignFixedDeposits(target([{ fdId: id, amount: 400 }]), asha);
  place(`fixedDeposits/${id}`, { ...read(`fixedDeposits/${id}`), bgUtilizedAmount: 0, availableAmount: 1000 });
  const old = { organizationId: 'org', fdNumber: 'OLD', principalAmount: 500, eligibleValue: 500, eligibleMarginPercentage: 100, bgUtilizedAmount: 200, lcUtilizedAmount: 0, reservedAmount: 0, totalUtilizedAmount: 200, availableAmount: 300, status: 'PARTIALLY_UTILIZED', approvalStatus: 'APPROVED', source: 'excel_import', maturityDate: read(`fixedDeposits/${id}`).maturityDate };
  place('fixedDeposits/imported', old);
  place('fixedDeposits/closed', { ...old, fdNumber: 'GONE', status: 'CLOSED', source: '', bgUtilizedAmount: 0, totalUtilizedAmount: 0, availableAmount: 500 });
  assert.equal(await recalculateFdUtilization('org', asha), 2);
  assert.deepEqual(holds(id), [400, 0, 0, 600, 'PARTIALLY_UTILIZED']);
  assert.equal(read('fixedDeposits/imported').bgUtilizedAmount, 200);
  assert.equal(read('fixedDeposits/closed').availableAmount, 0);
  assert.equal(await recalculateFdUtilization('org', asha), 0);
});

test('settings: one part changes alone, and turning approval off is recorded; what waited can still be decided', async () => {
  start(ON);
  const { id } = await createFixedDeposit(values(), asha);
  await submitFixedDeposit(id, asha);
  await saveFDSettings({ approvalRequired: false }, meera);
  const saved = await loadFDSettings('org');
  assert.deepEqual([saved.approvalRequired, saved.documents.activate], [false, []]);
  assert.ok(list('auditLogs').some((row) => row.action === 'FD_APPROVAL_TURNED_OFF'));
  await assert.rejects(decideFDRequest('FD', id, 'APPROVE', '', asha), /your own request/);
  await decideFDRequest('FD', id, 'APPROVE', '', ravi);
  assert.equal(read(`fixedDeposits/${id}`).status, 'ACTIVE');
});

test('Bank Guarantee and Letter of Credit still hold deposits through the same door', async () => {
  const id = await active();
  await saveFDSettings({ approvalRequired: true }, asha);
  const { instrumentAmount, ...margin } = target([{ fdId: id, amount: 400 }], { instrumentId: 'request-1', instrumentType: 'LC' });
  await createFdAssignments({ ...margin, instrumentAmount, reserveOnly: true }, asha);
  assert.deepEqual(holds(id), [0, 0, 400, 600, 'PARTIALLY_UTILIZED']);
});

test('a yes given to one stage never counts for the next, though the list was old', async () => {
  const stage = (id) => ({ id, name: id, approvers: { userIds: [], roles: [] }, aboveAmount: 0, uptoAmount: null, alsoForExceptions: false });
  start({ ...ON, approvalStages: [stage('One'), stage('Two')] });
  const { id } = await createFixedDeposit(values(), asha);
  await submitFixedDeposit(id, asha);
  const seen = waiting()[0].id;
  await decideFDRequest('FD', id, 'APPROVE', '', ravi, { approvalId: seen });
  await assert.rejects(decideFDRequest('FD', id, 'APPROVE', '', meera, { approvalId: seen }), /moved on since/);
  assert.equal(read(`fixedDeposits/${id}`).status, 'PENDING_APPROVAL');
  await decideFDRequest('FD', id, 'APPROVE', '', meera, { approvalId: waiting()[0].id });
  assert.equal(read(`fixedDeposits/${id}`).status, 'ACTIVE');
});

test('an FD put on hold after an assignment was asked for is not put to use by approving it', async () => {
  const id = await active();
  await saveFDSettings({ approvalRequired: true }, asha);
  await assignFixedDeposits(target([{ fdId: id, amount: 400 }]), asha);
  await setFixedDepositHold(id, true, 'Under audit', ravi);
  await assert.rejects(decideFDRequest('ASSIGNMENT', only('fdAssignments').id, 'APPROVE', '', ravi), /cannot be used now: on hold/);
  await decideFDRequest('ASSIGNMENT', only('fdAssignments').id, 'REJECT', 'On hold', ravi);
  assert.deepEqual(holds(id), [0, 0, 0, 1000, 'ON_HOLD']);
});

test('the assignment stands, and says so, when only the figure on the BG could not be brought up to date', async () => {
  place('bankGuarantees/bg1', { organizationId: 'org', bankBgNumber: 'BG-9', fdMarginAmount: 0 });
  const id = await active();
  failReads('bankGuarantees');
  const logged = console.error; console.error = () => {};
  const { bgShowsIt } = await assignFixedDeposits(target([{ fdId: id, amount: 400 }], { instrumentId: 'bg1' }), asha);
  console.error = logged;
  mendReads();
  assert.equal(bgShowsIt, false);
  assert.equal(only('fdAssignments').status, 'ACTIVE');
});

test('an older import: its opening amounts outlive an assignment, a check and a renewal, and can be corrected', async () => {
  const id = await active();
  place(`fixedDeposits/${id}`, { ...read(`fixedDeposits/${id}`), source: 'excel_import', bgUtilizedAmount: 500, totalUtilizedAmount: 500, availableAmount: 500 });
  await assignFixedDeposits(target([{ fdId: id, amount: 400 }]), asha);
  assert.equal(await recalculateFdUtilization('org', asha), 0);
  await requestFdRenewal(renewal(id), asha);
  const next = await completeFdRenewal(only('fdRenewals').id, { newFdNumber: 'FD-2', bankReference: 'R/1' }, asha);
  assert.deepEqual([read(`fixedDeposits/${next}`).openingBgAmount, ...holds(next).slice(0, 4)], [500, 900, 0, 0, 163]);
  assert.equal(await recalculateFdUtilization('org', asha), 0);
  await requestAssignmentRelease({ assignmentId: only('fdAssignments').id, amount: 400, effectiveDate: day(0), reason: 'Over', bankConfirmationReference: 'B/1', authorizedOverride: false }, asha);
  await assert.rejects(requestFdClosure(closure(next), asha), /opening amounts/);
  await assert.rejects(setFdOpening(next, { bg: 5000, lc: 0 }, 'Typing', asha), /more than the ₹1,063.00/);
  await setFdOpening(next, { bg: 0, lc: 0 }, 'The bank let it go', asha);
  assert.deepEqual(holds(next).slice(0, 4), [0, 0, 0, 1063]);
  await requestFdClosure(closure(next), asha);
});

const lcRequest = { organizationId: 'org', referenceNumber: 'LCR-1', status: 'APPROVED', marginType: 'FD', marginPercentage: 10, requestedAmount: 5000, vendorId: 'v1', vendorName: 'Sample Conductors', projectId: 'p1', projectName: 'Line', purpose: 'MATERIAL', lcType: 'INLAND', purchaseOrderId: 'po1', purchaseOrderNumber: 'PO-1', clientRecoverable: false };
const opening = { requestId: 'r1', bankLcNumber: 'LC-77', bankId: 'a1', bankName: 'Sample Bank', openingDate: day(0), openedAmount: 5000, currency: 'INR', exchangeRate: 1, expiryDate: day(100), presentationPeriodDays: 0, usancePeriodDays: 0, dueDateBasis: 'CUSTOM', marginPercentage: 10, fdMarginAmount: 500, cashMarginAmount: 0, otherCollateralAmount: 0, openingCommission: 0, swiftCharges: 0, handlingCharges: 0, gstAmount: 0, otherCharges: 0, originalLcReceived: false, vendorInformed: false };
test('an LC gathers its margin in parts and opens, though one part was approved here first', async () => {
  const id = await active();
  await saveFDSettings({ approvalRequired: true }, asha);
  place('lcRequests/r1', lcRequest);
  const { instrumentId, instrumentType, ...margin } = target([], { instrumentNumber: 'LCR-1', requiredMarginAmount: 500, obligationEndDate: day(100) });
  const hold = (amount) => reserveLCFdMargin({ ...margin, requestId: 'r1', items: [{ fdId: id, amount }] }, asha);
  await hold(300);
  await assert.rejects(hold(400), /₹700.00 in all is more than/);
  await hold(200);
  await decideFDRequest('ASSIGNMENT', list('fdAssignments').find((row) => row.assignmentAmount === 300).id, 'APPROVE', '', ravi);
  assert.deepEqual(holds(id), [0, 300, 200, 500, 'PARTIALLY_UTILIZED']);
  const lcId = await openLetterOfCredit(opening, asha);
  assert.deepEqual(holds(id), [0, 500, 0, 500, 'PARTIALLY_UTILIZED']);
  assert.ok(list('fdAssignments').every((row) => row.instrumentId === lcId && row.status === 'ACTIVE'), 'both follow the LC, so closing it lets both go');
});
