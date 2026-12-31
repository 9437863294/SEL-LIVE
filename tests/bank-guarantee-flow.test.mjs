// Bank Guarantee with approval on and off, and guarantees added straight to the register, through the
// functions the screens call, on a database in memory.

import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import test, { beforeEach } from 'node:test';
import { list, read, reset, Timestamp } from './helpers/browser-firestore.mjs';

// Push delivery goes to the app's server: not part of these tests.
const NO_PUSH = 'stub-of-push-delivery:';
registerHooks({
  resolve: (specifier, context, next) =>
    specifier === '@/lib/notifications' ? { url: NO_PUSH, shortCircuit: true } : next(specifier, context),
  load: (url, context, next) =>
    url === NO_PUSH
      ? { format: 'module', source: 'export const requestPushDelivery = async () => {};', shortCircuit: true }
      : next(url, context),
});

const {
  addBankGuaranteeDirectly, applyBGAmendment, cancelBGRequest, closeBGInvocation, completeBGCancellation, completeBGExtension, createBGExtension,
  createBGInvocation, createBGRequest, decideBGRequest, decideBGStep, issueBankGuarantee, requestBGCancellation, saveBGSettings, setBGStepStatus,
  submitBGRequest, updateBGRequest, updateBankGuarantee, deleteBankGuarantee, findSameBGRequest,
} = await import('../src/lib/bank-guarantee-service.ts');
const { loadBGSettings } = await import('../src/lib/bank-guarantee-settings.ts');
const setBGApprovalRequired = (approvalRequired, actor) => saveBGSettings({ approvalRequired }, actor);

const day = (offset) => {
  const date = new Date();
  date.setDate(date.getDate() + offset);
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
};
const asha = { userId: 'u-asha', userName: 'Asha', role: 'Finance', organizationId: 'org', organizationName: 'Sample Works' };
const ravi = { ...asha, userId: 'u-ravi', userName: 'Ravi' };
const LIMIT = { organizationId: 'org', bankId: 'b1', limitType: 'BG', status: 'ACTIVE', sanctionedAmount: 1000, temporaryLimit: 0, utilizedAmount: 100, bgUtilizedAmount: 100, reservedAmount: 0, availableAmount: 900 };

const issued = (changes = {}) => ({
  projectId: 'p1', projectName: 'Line One', beneficiaryId: 'c1', beneficiaryName: 'Riverside Power',
  tenderNumber: 'T-9', contractNumber: 'C-7', contractValue: 5000, bgPercentage: 10,
  purpose: 'PERFORMANCE_BANK_GUARANTEE', currency: 'INR', exchangeRate: 1, amount: 500,
  bankBgNumber: ' BG-001 ', bankId: 'b1', bankName: 'Sample Bank', branchName: 'Main', bankLimitId: 'l1', limitAlreadyCounted: false,
  issueDate: day(-30), startDate: '', expiryDate: day(300), claimExpiryDate: day(390), autoExtensionClause: false,
  marginPercentage: 10, fdMarginAmount: 30, cashMarginAmount: 20, otherCollateralAmount: 0,
  bankCommission: 12, gstAmount: 2, otherCharges: 1, originalWith: 'Beneficiary', remarks: '',
  ...changes,
});
const request = (changes = {}) => ({
  projectId: 'p1', projectName: 'Line One', beneficiaryId: 'c1', beneficiaryName: 'Riverside Power', contractValue: 0, bgPercentage: 0,
  purpose: 'BID_SECURITY', currency: 'INR', exchangeRate: 1, requestedAmount: 400, requiredIssueDate: day(0), proposedStartDate: day(0),
  proposedExpiryDate: day(365), proposedClaimExpiryDate: day(455), claimPeriodDays: 90, autoExtensionClause: false,
  preferredBankId: 'b1', preferredBankName: 'Sample Bank', bankLimitId: 'l1', marginType: 'NONE', marginPercentage: 0, ...changes,
});
const settings = (changes) => ({ 'bankGuaranteeSettings/org': { organizationId: 'org', ...changes } });
const only = (at) => { const rows = list(at); assert.equal(rows.length, 1, `${at} holds one`); return rows[0]; };
const actions = () => list('auditLogs').map((row) => row.action);

beforeEach(() => reset({ 'bankLimits/l1': LIMIT }));

test('a guarantee added directly is in the register, with no request and no approval', async () => {
  const id = await addBankGuaranteeDirectly(issued(), asha);
  const bg = read(`bankGuarantees/${id}`);
  assert.equal(bg.bankBgNumber, 'BG-001');
  assert.equal(bg.status, 'ACTIVE');
  assert.equal(bg.entryType, 'DIRECT');
  assert.equal(bg.requestId, '');
  assert.match(bg.internalReferenceNumber, /^BG\/SW\/\d{4}-\d{2}\/00001$/);
  assert.equal(bg.startDate.toMillis(), bg.issueDate.toMillis(), 'starts on its issue date');
  assert.equal(bg.claimPeriodDays, 90);
  assert.equal(bg.requiredMarginAmount, 50);
  assert.equal(bg.totalCharges, 15);
  assert.equal(bg.contractNumber, 'C-7');
  assert.equal(bg.currentCustodian, 'Beneficiary');
  assert.equal(list('bgRequests').length, 0);
  assert.equal(list('approvals').length, 0);
  assert.equal(only('bgCashMargins').amount, 20);
  assert.equal(only('bgCommissions').bankChargedCommission, 12);
  assert.deepEqual(actions(), ['BG_ADDED_TO_REGISTER']);
});

test('it takes from its bank limit, unless the limit already counts it', async () => {
  await addBankGuaranteeDirectly(issued(), asha);
  let limit = read('bankLimits/l1');
  assert.deepEqual([limit.utilizedAmount, limit.bgUtilizedAmount, limit.availableAmount], [600, 600, 400]);
  await addBankGuaranteeDirectly(issued({ bankBgNumber: 'BG-002', limitAlreadyCounted: true }), asha);
  limit = read('bankLimits/l1');
  assert.deepEqual([limit.utilizedAmount, limit.availableAmount], [600, 400]);
  await addBankGuaranteeDirectly(issued({ bankBgNumber: 'BG-003', amount: 5000 }), asha);
  limit = read('bankLimits/l1');
  assert.deepEqual([limit.utilizedAmount, limit.availableAmount], [5600, 0], 'over the limit is recorded, not refused');
});

test('the same number at the same bank is refused, imported ones included', async () => {
  await addBankGuaranteeDirectly(issued(), asha);
  await assert.rejects(addBankGuaranteeDirectly(issued(), asha), /already in the register/);
  await addBankGuaranteeDirectly(issued({ bankId: 'b2', bankName: 'Other Bank', bankLimitId: '' }), asha);
  reset({ 'bankGuarantees/old': { organizationId: 'org', bankId: 'sample-bank', bankName: 'SAMPLE BANK', bankBgNumber: 'BG-001', isDeleted: false } });
  await assert.rejects(addBankGuaranteeDirectly(issued({ bankLimitId: '' }), asha), /already in the register/);
  assert.equal(list('bankGuarantees').length, 1);
});

test('what is missing or cannot be is said, and nothing is saved', async () => {
  await assert.rejects(addBankGuaranteeDirectly(issued({ projectId: '', bankBgNumber: '  ', claimExpiryDate: '' }), asha), /Fill in: project, BG number, claim expiry date\./);
  await assert.rejects(addBankGuaranteeDirectly(issued({ amount: 0 }), asha), /greater than zero/);
  await assert.rejects(addBankGuaranteeDirectly(issued({ expiryDate: day(-40) }), asha), /Expiry must be after/);
  await assert.rejects(addBankGuaranteeDirectly(issued({ claimExpiryDate: day(200) }), asha), /Claim expiry cannot be before/);
  await assert.rejects(addBankGuaranteeDirectly(issued({ bankLimitId: 'gone' }), asha), /no longer exists/);
  assert.equal(list('bankGuarantees').length, 0);
  assert.equal(read('bankLimits/l1').utilizedAmount, 100);
});

test('an old guarantee gets the status its dates give it', async () => {
  const past = (expiry, claim, number) => issued({ bankBgNumber: number, issueDate: day(-400), expiryDate: day(expiry), claimExpiryDate: day(claim), bankLimitId: '' });
  assert.equal(read(`bankGuarantees/${await addBankGuaranteeDirectly(past(-10, 80, 'A'), asha)}`).status, 'CLAIM_PERIOD_ACTIVE');
  assert.equal(read(`bankGuarantees/${await addBankGuaranteeDirectly(past(-100, -10, 'B'), asha)}`).status, 'EXPIRED');
  assert.equal(read(`bankGuarantees/${await addBankGuaranteeDirectly(past(0, 90, 'C'), asha)}`).status, 'ACTIVE');
});

test('requests and direct entries take their references from one series', async () => {
  const first = await createBGRequest(request(), asha);
  const id = await addBankGuaranteeDirectly(issued(), asha);
  const third = await createBGRequest(request(), asha);
  assert.deepEqual([first.referenceNumber, read(`bankGuarantees/${id}`).internalReferenceNumber, third.referenceNumber].map((value) => value.slice(-5)), ['00001', '00002', '00003']);
});

test('approval is on until somebody turns it off, and the switch keeps the other settings', async () => {
  assert.equal((await loadBGSettings('org')).approvalRequired, true);
  // Settings from before each organization had its own.
  reset({ 'settings/bankGuarantee': { referencePrefix: 'OLD', reservationExpiryDays: 7 } });
  await setBGApprovalRequired(false, asha);
  const saved = await loadBGSettings('org');
  assert.deepEqual([saved.approvalRequired, saved.referencePrefix, saved.reservationExpiryDays], [false, 'OLD', 7]);
  await setBGApprovalRequired(true, asha);
  assert.equal((await loadBGSettings('org')).approvalRequired, true);
  assert.deepEqual(actions(), ['BG_APPROVAL_TURNED_OFF', 'BG_APPROVAL_TURNED_ON']);
});

test('approval on: a request waits for each approver, and the limit is held at the last one', async () => {
  reset({ 'bankLimits/l1': LIMIT, ...settings({ mandatoryRequestDocuments: [], approvalThresholds: [{ amount: 1000, role: 'Finance Manager' }] }) });
  const { id } = await createBGRequest(request({ marginType: 'FD' }), asha);
  assert.equal(await submitBGRequest(id, asha), 'PENDING_APPROVAL');
  assert.equal(read(`bgRequests/${id}`).workflowStage, 'Project verification');
  assert.equal(only('approvals').status, 'PENDING');
  await assert.rejects(decideBGRequest(id, 'APPROVE', '', asha), /your own/);
  assert.equal(await decideBGRequest(id, 'APPROVE', '', ravi), 'PENDING_APPROVAL');
  assert.equal(read(`bgRequests/${id}`).workflowStage, 'Commercial verification');
  assert.equal(await decideBGRequest(id, 'APPROVE', '', ravi), 'PENDING_APPROVAL');
  assert.equal(read('bankLimits/l1').reservedAmount, 0);
  assert.equal(await decideBGRequest(id, 'APPROVE', '', ravi), 'APPROVED');
  const limit = read('bankLimits/l1');
  assert.deepEqual([limit.reservedAmount, limit.availableAmount], [400, 500]);
  const hold = only('bankLimitReservations');
  assert.deepEqual([hold.requestId, hold.amount, hold.status], [id, 400, 'ACTIVE']);
  assert.equal(read(`bgRequests/${id}`).limitReservationId, hold.id);
});

test('approval on: the request documents are still asked for', async () => {
  const { id } = await createBGRequest(request(), asha);
  await assert.rejects(submitBGRequest(id, asha), /Upload required request documents/);
});

test('approval off: a submitted request is ready to issue, and issues without an approval paper', async () => {
  reset({ 'bankLimits/l1': LIMIT, ...settings({ approvalRequired: false, mandatoryIssuanceDocuments: ['Approved BG request'] }) });
  const { id } = await createBGRequest(request(), asha);
  assert.equal(await submitBGRequest(id, asha), 'APPROVED');
  const ready = read(`bgRequests/${id}`);
  assert.deepEqual([ready.status, ready.approvalStatus], ['APPROVED', 'NOT_REQUIRED']);
  assert.equal(list('approvals').length, 0);
  assert.equal(read('bankLimits/l1').reservedAmount, 400);
  const bgId = await issueBankGuarantee({
    requestId: id, bankBgNumber: 'BG-9', bankId: 'b1', bankName: 'Sample Bank', bankLimitId: 'l1', issueDate: day(0), startDate: day(0), expiryDate: day(365), claimExpiryDate: day(455),
    issuedAmount: 400, currency: 'INR', exchangeRate: 1, marginPercentage: 0, fdMarginAmount: 0, cashMarginAmount: 0, otherCollateralAmount: 0, bankCommission: 0, gstAmount: 0,
    stampDuty: 0, swiftCharges: 0, courierCharges: 0, otherCharges: 0, originalReceived: false, numberOfOriginals: 1, numberOfCopies: 0, dispatchRequired: true, documentComplete: false,
  }, asha);
  const limit = read('bankLimits/l1');
  assert.deepEqual([limit.utilizedAmount, limit.reservedAmount], [500, 0]);
  await assert.rejects(addBankGuaranteeDirectly(issued({ bankBgNumber: 'BG-9' }), asha), /already in the register/);
  assert.equal(read(`bankGuarantees/${bgId}`).status, 'ACTIVE');
});

const issue = (requestId, number) => issueBankGuarantee({
  requestId, bankBgNumber: number, bankId: 'b1', bankName: 'Sample Bank', bankLimitId: 'l1', issueDate: day(0), startDate: day(0), expiryDate: day(365), claimExpiryDate: day(455),
  issuedAmount: 400, currency: 'INR', exchangeRate: 1, marginPercentage: 0, fdMarginAmount: 0, cashMarginAmount: 0, otherCollateralAmount: 0, bankCommission: 0, gstAmount: 0,
  stampDuty: 0, swiftCharges: 0, courierCharges: 0, otherCharges: 0, originalReceived: false, numberOfOriginals: 1, numberOfCopies: 0, dispatchRequired: true, documentComplete: false,
}, asha);

test('the approval paper is asked for by how the request was approved, not by how the switch stands', async () => {
  const lists = { mandatoryRequestDocuments: [], mandatoryIssuanceDocuments: ['Approved BG request'], approvalThresholds: [{ amount: 1000, role: 'Finance Manager' }] };
  reset({ 'bankLimits/l1': LIMIT, ...settings({ ...lists, approvalRequired: false }) });
  const free = (await createBGRequest(request(), asha)).id;
  await submitBGRequest(free, asha);
  await setBGApprovalRequired(true, asha);
  const approved = (await createBGRequest(request({ marginType: 'FD' }), asha)).id;
  await submitBGRequest(approved, asha);
  for (let stage = 0; stage < 3; stage += 1) await decideBGRequest(approved, 'APPROVE', '', ravi);
  assert.ok(await issue(free, 'BG-A'), 'never needed an approval');
  await setBGApprovalRequired(false, asha);
  await assert.rejects(issue(approved, 'BG-B'), /Upload required issuance documents: Approved BG request/);
});

test('approval off: a request over the bank limit is still refused', async () => {
  reset({ 'bankLimits/l1': LIMIT, ...settings({ approvalRequired: false }) });
  const { id } = await createBGRequest(request({ requestedAmount: 901 }), asha);
  await assert.rejects(submitBGRequest(id, asha), /Available bank limit is only 900/);
  assert.equal(read(`bgRequests/${id}`).status, 'DRAFT');
});

test('approval off: a request already waiting can still be decided', async () => {
  reset({ 'bankLimits/l1': LIMIT, ...settings({ mandatoryRequestDocuments: [] }) });
  const { id } = await createBGRequest(request(), asha);
  await submitBGRequest(id, asha);
  await setBGApprovalRequired(false, asha);
  assert.equal(await decideBGRequest(id, 'APPROVE', '', ravi), 'PENDING_APPROVAL');
});

const extension = (bgId) => ({ bgId, proposedExpiryDate: day(700), proposedClaimExpiryDate: day(790), reason: 'Work goes on', additionalMarginAmount: 0, additionalCommission: 0, gstAmount: 0, otherCharges: 0 });
const cancellation = (bgId, changes = {}) => ({ bgId, reason: 'Work done', projectCompletionConfirmed: true, clientReleaseReceived: true, originalBgReturned: true, noClaimConfirmationReceived: true, fdReleaseAmount: 0, cashMarginReleaseAmount: 20, otherCollateralReleaseAmount: 0, ...changes });

test('an extension and a cancellation wait for approval only while it is on', async () => {
  const first = await addBankGuaranteeDirectly(issued(), asha);
  const waiting = await createBGExtension(extension(first), asha);
  assert.equal(read(`bgExtensions/${waiting}`).status, 'PENDING_APPROVAL');
  await assert.rejects(completeBGExtension(waiting, asha), /must be approved/);
  await assert.rejects(requestBGCancellation(cancellation(first), asha), /has an extension that is not completed/);
  const other = await addBankGuaranteeDirectly(issued({ bankBgNumber: 'BG-009' }), asha);
  const cancelling = await requestBGCancellation(cancellation(other), asha);
  assert.equal(read(`bgCancellations/${cancelling}`).status, 'PENDING_APPROVAL');
  assert.equal(list('approvals').length, 2);

  await setBGApprovalRequired(false, asha);
  const second = await addBankGuaranteeDirectly(issued({ bankBgNumber: 'BG-002' }), asha);
  const free = await createBGExtension(extension(second), asha);
  assert.equal(read(`bgExtensions/${free}`).status, 'APPROVED');
  await completeBGExtension(free, asha);
  assert.equal(read(`bankGuarantees/${second}`).currentExpiryDate.toMillis(), Timestamp.fromDate(new Date(`${day(700)}T12:00:00`)).toMillis());
  const starts = async (changes) => {
    const id = await requestBGCancellation(cancellation(second, changes), asha);
    const { status } = read(`bgCancellations/${id}`);
    await setBGStepStatus('cancellations', id, 'CANCELLED', asha);
    assert.equal(read(`bankGuarantees/${second}`).status, 'ACTIVE', 'withdrawn: the BG is live again');
    return status;
  };
  assert.equal(await starts({ clientReleaseReceived: false }), 'CLIENT_RELEASE_AWAITED');
  assert.equal(await starts({ originalBgReturned: false }), 'ORIGINAL_BG_AWAITED');
  assert.equal(await starts({}), 'BANK_CONFIRMATION_AWAITED');
  assert.equal(list('approvals').length, 2, 'no new approval was raised');
});

test('closing a guarantee added directly gives its limit and cash margin back', async () => {
  reset({ 'bankLimits/l1': LIMIT, ...settings({ approvalRequired: false }) });
  const id = await addBankGuaranteeDirectly(issued(), asha);
  const cancelling = await requestBGCancellation(cancellation(id), asha);
  await completeBGCancellation(cancelling, { bankConfirmationDate: day(0), cancellationEffectiveDate: day(0), bankReference: 'R-1' }, asha);
  assert.equal(read(`bankGuarantees/${id}`).status, 'CLOSED');
  const limit = read('bankLimits/l1');
  assert.deepEqual([limit.utilizedAmount, limit.bgUtilizedAmount, limit.availableAmount], [100, 100, 900]);
  assert.equal(only('bgCashMargins').status, 'RELEASED');
});

const lists = { mandatoryRequestDocuments: [], mandatoryIssuanceDocuments: [] };
const people = (...userIds) => ({ userIds, roles: [] });

test('a stage is decided only by the people or roles it names, and a change of settings leaves a sent request alone', async () => {
  const stages = [
    { id: 'a', name: 'Site check', approvers: people('u-ravi'), aboveAmount: 0, uptoAmount: null, alsoForExceptions: false },
    { id: 'b', name: 'Head office', approvers: { userIds: [], roles: ['Director'] }, aboveAmount: 300, uptoAmount: null, alsoForExceptions: false },
  ];
  reset({ 'bankLimits/l1': LIMIT, ...settings({ ...lists, approvalStages: stages }) });
  const meena = { ...asha, userId: 'u-meena', userName: 'Meena', role: 'Director' };
  const { id } = await createBGRequest(request({ marginType: 'FD' }), asha);
  await submitBGRequest(id, asha);
  assert.deepEqual(list('userNotifications').map((n) => [n.userId, n.link]), [['u-ravi', `/bank-guarantee/${id}`]], 'the person named is told');
  await assert.rejects(decideBGRequest(id, 'APPROVE', '', meena), /Only the people named for “Site check”/);
  await saveBGSettings({ approvalStages: [stages[0]] }, asha);
  assert.equal(await decideBGRequest(id, 'APPROVE', '', ravi), 'PENDING_APPROVAL', 'still two stages for this one');
  await assert.rejects(decideBGRequest(id, 'APPROVE', '', ravi), /Head office/);
  assert.equal(await decideBGRequest(id, 'APPROVE', 'Fine', meena), 'APPROVED');
  const small = await createBGRequest(request({ marginType: 'FD', requestedAmount: 200 }), asha);
  await submitBGRequest(small.id, asha);
  assert.equal(read(`bgRequests/${small.id}`).approvalPlan.length, 1);
});

test('a request sent before stages could be set goes on from where its status says it is', async () => {
  reset({ 'bankLimits/l1': LIMIT, ...settings({ ...lists, approvalThresholds: [{ amount: 1000, role: 'Finance Manager' }] }) });
  const { id } = await createBGRequest(request({ marginType: 'FD', bankLimitId: '' }), asha);
  const { updateDoc, doc } = await import('./helpers/browser-firestore.mjs');
  await updateDoc(doc({}, 'bgRequests', id), { status: 'PENDING_COMMERCIAL_APPROVAL' });
  assert.equal(await decideBGRequest(id, 'APPROVE', '', ravi), 'PENDING_APPROVAL');
  assert.equal(read(`bgRequests/${id}`).workflowStage, 'Finance verification');
  assert.equal(await decideBGRequest(id, 'APPROVE', '', ravi), 'APPROVED');
});

test('a returned request is corrected and sent again; one being approved cannot be changed', async () => {
  reset({ 'bankLimits/l1': LIMIT, ...settings(lists) });
  const { id } = await createBGRequest(request(), asha);
  await submitBGRequest(id, asha);
  await assert.rejects(updateBGRequest(id, request({ requestedAmount: 350 }), asha), /Only a draft or a returned/);
  assert.equal(await decideBGRequest(id, 'RETURN', 'Amount is wrong', ravi), 'RETURNED');
  assert.equal(read(`bgRequests/${id}`).approvalComments, 'Amount is wrong');
  await updateBGRequest(id, request({ requestedAmount: 350 }), asha);
  await submitBGRequest(id, asha);
  const again = read(`bgRequests/${id}`);
  assert.deepEqual([again.requestedAmount, again.workflowStage, again.approvalComments], [350, 'Project verification', '']);
  assert.deepEqual(list('approvals').map((row) => row.status), ['RETURNED', 'PENDING']);
});

const FD = { organizationId: 'org', fdNumber: 'FD-1', eligibleValue: 1000, bgUtilizedAmount: 0, lcUtilizedAmount: 0, reservedAmount: 300, availableAmount: 700, totalUtilizedAmount: 300, status: 'PARTIALLY_UTILIZED', approvalStatus: 'APPROVED' };
const held = (id, amount, instrumentId, status = 'RESERVED') => ({ [`fdAssignments/${id}`]: { organizationId: 'org', fdId: 'fd1', fdNumber: 'FD-1', instrumentType: 'BG', instrumentId, assignmentAmount: amount, activeAmount: amount, releasedAmount: 0, status } });

test('cancelling an approved request gives back its limit and both deposits it holds', async () => {
  reset({ 'bankLimits/l1': LIMIT, ...settings({ ...lists, approvalRequired: false }) });
  const { id } = await createBGRequest(request(), asha);
  await submitBGRequest(id, asha);
  assert.equal(read('bankLimits/l1').reservedAmount, 400);
  const { place } = await import('./helpers/browser-firestore.mjs');
  const { FD_COLLECTIONS } = await import('../src/lib/fixed-deposit.ts');
  place(`${FD_COLLECTIONS.deposits}/fd1`, FD);
  for (const [at, data] of Object.entries({ ...held('a1', 100, id), ...held('a2', 200, id) })) place(at.replace('fdAssignments', FD_COLLECTIONS.assignments), data);
  await cancelBGRequest(id, 'Tender dropped', asha);
  const limit = read('bankLimits/l1');
  assert.deepEqual([limit.reservedAmount, limit.availableAmount], [0, 900]);
  const fd = read(`${FD_COLLECTIONS.deposits}/fd1`);
  assert.deepEqual([fd.reservedAmount, fd.bgUtilizedAmount, fd.availableAmount], [0, 0, 1000]);
  assert.equal(only('bankLimitReservations').status, 'RELEASED');
  await assert.rejects(submitBGRequest(id, asha), /Only a draft/);
});

test('issuing under another limit frees the one that was held and uses only its own', async () => {
  const other = { ...LIMIT, bankId: 'b1', reservedAmount: 50, availableAmount: 850 };
  reset({ 'bankLimits/l1': LIMIT, 'bankLimits/l2': other, ...settings({ ...lists, approvalRequired: false }) });
  const { id } = await createBGRequest(request(), asha);
  await submitBGRequest(id, asha);
  await issueBankGuarantee({
    requestId: id, bankBgNumber: 'BG-L2', bankId: 'b1', bankName: 'Sample Bank', bankLimitId: 'l2', issueDate: day(0), startDate: day(0), expiryDate: day(365), claimExpiryDate: day(455),
    issuedAmount: 400, currency: 'INR', exchangeRate: 1, marginPercentage: 0, fdMarginAmount: 0, cashMarginAmount: 0, otherCollateralAmount: 0, bankCommission: 0, gstAmount: 0,
    stampDuty: 0, swiftCharges: 0, courierCharges: 0, otherCharges: 0, originalReceived: false, numberOfOriginals: 1, numberOfCopies: 0, dispatchRequired: true, documentComplete: false,
  }, asha);
  const [first, second] = [read('bankLimits/l1'), read('bankLimits/l2')];
  assert.deepEqual([first.utilizedAmount, first.reservedAmount, first.availableAmount], [100, 0, 900]);
  assert.deepEqual([second.utilizedAmount, second.reservedAmount, second.availableAmount], [500, 50, 450]);
});

test('a claim paid in part comes off the BG and its limit; paid in full it reads Invoked', async () => {
  const id = await addBankGuaranteeDirectly(issued(), asha);
  const notice = (claimedAmount) => ({ bgId: id, noticeNumber: 'N-1', noticeDate: day(0), receivedDate: day(0), claimType: 'PARTIAL', claimedAmount, claimReason: 'Delay', legalReviewRequired: false });
  const first = await createBGInvocation(notice(200), asha);
  await assert.rejects(closeBGInvocation(first, { settlementAmount: 600, settlementDate: day(0) }, asha), /cannot be more than/);
  await closeBGInvocation(first, { settlementAmount: 200, settlementDate: day(0) }, asha);
  let bg = read(`bankGuarantees/${id}`);
  assert.deepEqual([bg.currentAmount, bg.originalAmount, bg.status, read('bankLimits/l1').utilizedAmount], [300, 500, 'ACTIVE', 400]);
  const second = await createBGInvocation(notice(300), asha);
  await closeBGInvocation(second, { settlementAmount: 300, settlementDate: day(0) }, asha);
  bg = read(`bankGuarantees/${id}`);
  assert.deepEqual([bg.currentAmount, bg.status, read('bankLimits/l1').utilizedAmount], [0, 'INVOKED', 100]);
});

test('extension approval names its people; a refused one leaves the BG live; charges reach reconciliation', async () => {
  reset({ 'bankLimits/l1': LIMIT, ...settings({ extensionApprovers: people('u-ravi') }) });
  const id = await addBankGuaranteeDirectly(issued(), asha);
  const refused = await createBGExtension(extension(id), asha);
  await assert.rejects(setBGStepStatus('extensions', refused, 'SUBMITTED_TO_BANK', asha), /approved first/);
  await assert.rejects(decideBGStep('extensions', refused, 'APPROVE', '', { ...asha, userId: 'u-x' }), /Only the people named/);
  await decideBGStep('extensions', refused, 'REJECT', 'Not needed', ravi);
  assert.equal(read(`bankGuarantees/${id}`).status, 'ACTIVE');
  const next = await createBGExtension({ ...extension(id), additionalCommission: 40, gstAmount: 7 }, asha);
  await decideBGStep('extensions', next, 'APPROVE', '', ravi);
  await setBGStepStatus('extensions', next, 'AMENDMENT_RECEIVED', asha);
  await assert.rejects(setBGStepStatus('extensions', next, 'COMPLETED', asha), /its own action/);
  await completeBGExtension(next, asha);
  const bg = read(`bankGuarantees/${id}`);
  assert.deepEqual([bg.extensionCommission, bg.totalCharges, bg.claimPeriodDays], [40, 62, 90]);
  assert.equal(list('bgCommissions').filter((row) => row.commissionType === 'EXTENSION').length, 1);
});

test('closing a BG follows the checks: release, original, confirmation, documents, exception', async () => {
  reset({ 'bankLimits/l1': LIMIT, ...settings({ approvalRequired: false }) });
  const id = await addBankGuaranteeDirectly(issued(), asha);
  const step = await requestBGCancellation(cancellation(id, { clientReleaseReceived: false, originalBgReturned: false }), asha);
  const close = (extra = {}) => completeBGCancellation(step, { bankConfirmationDate: day(0), cancellationEffectiveDate: day(0), bankReference: 'R', ...extra }, asha);
  await assert.rejects(close(), /the beneficiary's release and the original BG/);
  await saveBGSettings({ allowReleaseException: false }, asha);
  await assert.rejects(close({ authorizedOverride: true }), /Still awaited/);
  await saveBGSettings({ requireOriginalReturn: false, mandatoryClosureDocuments: ['Release letter'], documentCheck: 'stop' }, asha);
  await assert.rejects(close({ clientReleaseReceived: true }), /Add these documents.*Release letter/);
  const { place } = await import('./helpers/browser-firestore.mjs');
  place('bgDocuments/d1', { organizationId: 'org', bgId: id, documentType: 'Release letter', status: 'ACTIVE' });
  await close({ clientReleaseReceived: true });
  assert.deepEqual([read(`bankGuarantees/${id}`).status, read(`bgCancellations/${step}`).closedAsException], ['CLOSED', false]);
});

// The lists a company saved before they were ever asked for.
const OLD_LISTS = {
  mandatoryExtensionDocuments: ['Client extension request or project confirmation', 'Extension approval note'],
  mandatoryInvocationDocuments: ['Invocation notice'],
  mandatoryClosureDocuments: ['Margin release confirmation'],
};
const CLIENT = OLD_LISTS.mandatoryExtensionDocuments[0];

test('a missing document is pointed out and recorded, and does not hold up an extension, a claim or a closure', async () => {
  reset({ 'bankLimits/l1': LIMIT, ...settings({ approvalRequired: false, ...OLD_LISTS }) });
  const id = await addBankGuaranteeDirectly(issued(), asha);
  const step = await createBGExtension(extension(id), asha);
  await completeBGExtension(step, asha);
  // Nobody approved it, so its approval note is not missed.
  assert.deepEqual([read(`bgExtensions/${step}`).status, read(`bgExtensions/${step}`).missingDocuments], ['COMPLETED', [CLIENT]]);
  assert.match(list('auditLogs').find((row) => row.action === 'BG_EXTENSION_COMPLETED').summary, /extended, without: Client extension request/);
  const claim = await createBGInvocation({ bgId: id, noticeNumber: 'N', noticeDate: day(0), receivedDate: day(0), claimType: 'PARTIAL', claimedAmount: 100, claimReason: 'Delay', legalReviewRequired: false }, asha);
  await closeBGInvocation(claim, { settlementAmount: 0, settlementDate: day(0) }, asha);
  assert.deepEqual(read(`bgInvocations/${claim}`).missingDocuments, ['Invocation notice']);
  const closing = await requestBGCancellation(cancellation(id, { clientReleaseReceived: true, originalBgReturned: true }), asha);
  await completeBGCancellation(closing, { bankConfirmationDate: day(0), cancellationEffectiveDate: day(0), bankReference: 'R' }, asha);
  assert.deepEqual([read(`bankGuarantees/${id}`).status, read(`bgCancellations/${closing}`).missingDocuments], ['CLOSED', ['Margin release confirmation']]);
});

test('set to Stop, an extension waits for its documents, and for the approval note only where there was an approval', async () => {
  const { place } = await import('./helpers/browser-firestore.mjs');
  reset({ 'bankLimits/l1': LIMIT, ...settings({ approvalRequired: false, documentCheck: 'stop', ...OLD_LISTS }) });
  const id = await addBankGuaranteeDirectly(issued(), asha);
  const step = await createBGExtension(extension(id), asha);
  await assert.rejects(completeBGExtension(step, asha), (error) => error.message.includes(CLIENT) && !error.message.includes('approval note'));
  assert.equal(read(`bgExtensions/${step}`).status, 'APPROVED');
  place('bgDocuments/d1', { organizationId: 'org', bgId: id, documentType: CLIENT, status: 'ACTIVE' });
  await completeBGExtension(step, asha);
  assert.deepEqual(read(`bgExtensions/${step}`).missingDocuments, []);

  await saveBGSettings({ approvalRequired: true, extensionApprovers: people('u-ravi') }, asha);
  const next = await createBGExtension({ ...extension(id), proposedExpiryDate: day(900), proposedClaimExpiryDate: day(990) }, asha);
  await decideBGStep('extensions', next, 'APPROVE', '', ravi);
  await assert.rejects(completeBGExtension(next, asha), /: Extension approval note\.$/);
  await saveBGSettings({ documentCheck: 'off' }, asha);
  await completeBGExtension(next, asha);
  assert.deepEqual([read(`bgExtensions/${next}`).status, read(`bgExtensions/${next}`).missingDocuments], ['COMPLETED', []]);
});

test('a completed amendment changes the BG once: the amount and limit, or the dates', async () => {
  const { place } = await import('./helpers/browser-firestore.mjs');
  const id = await addBankGuaranteeDirectly(issued(), asha);
  const amend = (key, changes) => place(`bgAmendments/${key}`, { organizationId: 'org', bgId: id, status: 'COMPLETED', applyPending: true, ...changes });
  amend('m1', { amendmentType: 'AMOUNT_INCREASE', proposedValue: '7,00', commission: 5 });
  assert.equal(await applyBGAmendment('m1', asha), true);
  assert.equal(await applyBGAmendment('m1', asha), false, 'not a second time');
  assert.deepEqual([read(`bankGuarantees/${id}`).currentAmount, read('bankLimits/l1').utilizedAmount], [700, 800]);
  const [y, m, d] = day(500).split('-');
  amend('m2', { amendmentType: 'VALIDITY_EXTENSION', proposedValue: `${d}-${m}-${y}` });
  await applyBGAmendment('m2', asha);
  const bg = read(`bankGuarantees/${id}`);
  assert.deepEqual([bg.currentExpiryDate.toDate().toDateString(), bg.claimPeriodDays], [new Date(`${day(500)}T12:00:00`).toDateString(), 90]);
  amend('m3', { amendmentType: 'AMOUNT_REDUCTION', proposedValue: 'about half' });
  await assert.rejects(applyBGAmendment('m3', asha), /as a number/);
  amend('old', { amendmentType: 'AMOUNT_REDUCTION', proposedValue: '1', applyPending: undefined });
  assert.equal(await applyBGAmendment('old', asha), false, 'one completed before amendments were carried in is left alone');
});

test('a field made required in the settings is asked for; the contract and claim-date checks can be set', async () => {
  reset({ 'bankLimits/l1': LIMIT, ...settings({ ...lists, approvalRequired: false, fields: { request: { remarks: { required: true, label: 'Note' } }, direct: { remarks: { required: true } } } }) });
  const { id } = await createBGRequest(request(), asha);
  await assert.rejects(submitBGRequest(id, asha), /Fill in: Note\./);
  await assert.rejects(addBankGuaranteeDirectly(issued(), asha), /Fill in: Remarks\./);
  const over = request({ contractValue: 1000, bgPercentage: 10, requestedAmount: 400 });
  await assert.rejects(createBGRequest(over, asha), /exceeds the balance/);
  await saveBGSettings({ enforceContractBalance: false, allowManualDateOverride: false }, asha);
  await createBGRequest(over, asha);
  await assert.rejects(createBGRequest(request({ proposedClaimExpiryDate: day(460) }), asha), /expiry date plus the claim period/);
});

test('a request with no margin needs none, whatever its percentage was left at', async () => {
  const { id } = await createBGRequest(request({ marginType: 'NONE', marginPercentage: 10 }), asha);
  assert.deepEqual([read(`bgRequests/${id}`).requiredMarginAmount, read(`bgRequests/${id}`).marginPercentage], [0, 0]);
});

test("a claim recorded while a BG is being cancelled does not let it be cancelled twice", async () => {
  reset({ "bankLimits/l1": LIMIT, ...settings({ approvalRequired: false }) });
  const id = await addBankGuaranteeDirectly(issued(), asha);
  const first = await requestBGCancellation(cancellation(id), asha);
  const claim = await createBGInvocation({ bgId: id, noticeNumber: "N", noticeDate: day(0), receivedDate: day(0), claimType: "PARTIAL", claimedAmount: 100, claimReason: "x", legalReviewRequired: false }, asha);
  await closeBGInvocation(claim, { settlementAmount: 0, settlementDate: day(0) }, asha);
  assert.equal(read(`bankGuarantees/${id}`).status, "CANCELLATION_REQUESTED", "still being cancelled");
  await assert.rejects(requestBGCancellation(cancellation(id), asha), /being cancelled/);
  await assert.rejects(createBGExtension(extension(id), asha), /being cancelled/);
  await completeBGCancellation(first, { bankConfirmationDate: day(0), cancellationEffectiveDate: day(0), bankReference: "R" }, asha);
  assert.deepEqual([read(`bankGuarantees/${id}`).status, read("bankLimits/l1").utilizedAmount], ["CLOSED", 100]);
});

test("a step left open on a closed BG cannot open it again, nor an amendment charge its limit", async () => {
  const { place } = await import("./helpers/browser-firestore.mjs");
  reset({ "bankLimits/l1": LIMIT, ...settings({ approvalRequired: false }) });
  const id = await addBankGuaranteeDirectly(issued(), asha);
  const step = await createBGExtension(extension(id), asha);
  place(`bankGuarantees/${id}`, { ...read(`bankGuarantees/${id}`), status: "CLOSED" });
  await assert.rejects(completeBGExtension(step, asha), /closed/);
  await setBGStepStatus("extensions", step, "CANCELLED", asha);
  assert.equal(read(`bankGuarantees/${id}`).status, "CLOSED");
  place("bgAmendments/z", { organizationId: "org", bgId: id, status: "COMPLETED", applyPending: true, amendmentType: "AMOUNT_INCREASE", proposedValue: "900" });
  await assert.rejects(applyBGAmendment("z", asha), /closed/);
  assert.equal(read("bankLimits/l1").utilizedAmount, 600);
});

test("a foreign-currency BG counts on its limit in the base currency, and comes off the same way", async () => {
  const big = { ...LIMIT, sanctionedAmount: 100_000, availableAmount: 99_900 };
  reset({ "bankLimits/l1": big, ...settings({ ...lists, approvalRequired: false }) });
  const usd = { currency: "USD", exchangeRate: 80 };
  const { id } = await createBGRequest(request({ ...usd, requestedAmount: 400 }), asha);
  await submitBGRequest(id, asha);
  assert.equal(read("bankLimits/l1").reservedAmount, 32_000);
  const issue = (over) => issueBankGuarantee({
    requestId: id, bankBgNumber: "US-1", bankId: "b1", bankName: "Sample Bank", bankLimitId: "l1", issueDate: day(0), startDate: day(0), expiryDate: day(365), claimExpiryDate: day(455),
    issuedAmount: 400, ...usd, marginPercentage: 0, fdMarginAmount: 0, cashMarginAmount: 0, otherCollateralAmount: 0, bankCommission: 0, gstAmount: 0,
    stampDuty: 0, swiftCharges: 0, courierCharges: 0, otherCharges: 0, originalReceived: false, numberOfOriginals: 1, numberOfCopies: 0, dispatchRequired: true, documentComplete: false, ...over,
  }, asha);
  await assert.rejects(issue({ currency: "EUR" }), /approved in USD/);
  const bgId = await issue({});
  assert.deepEqual([read("bankLimits/l1").utilizedAmount, read("bankLimits/l1").reservedAmount], [32_100, 0]);
  const step = await requestBGCancellation(cancellation(bgId), asha);
  await completeBGCancellation(step, { bankConfirmationDate: day(0), cancellationEffectiveDate: day(0), bankReference: "R" }, asha);
  assert.equal(read("bankLimits/l1").utilizedAmount, 100);
});

test("one issued before the rate was kept is given back as it was counted: one for one", async () => {
  const { place } = await import("./helpers/browser-firestore.mjs");
  reset({ "bankLimits/l1": { ...LIMIT, utilizedAmount: 600, bgUtilizedAmount: 600 }, ...settings({ approvalRequired: false }) });
  const id = await addBankGuaranteeDirectly(issued({ bankLimitId: "", currency: "USD", exchangeRate: 80 }), asha);
  const { limitRate: _gone, ...older } = read(`bankGuarantees/${id}`);
  place(`bankGuarantees/${id}`, { ...older, bankLimitId: "l1" });
  const step = await requestBGCancellation(cancellation(id), asha);
  await completeBGCancellation(step, { bankConfirmationDate: day(0), cancellationEffectiveDate: day(0), bankReference: "R" }, asha);
  assert.equal(read("bankLimits/l1").utilizedAmount, 100);
});

test("a hold that ran out is not given back again when the request is issued or cancelled", async () => {
  const { place } = await import("./helpers/browser-firestore.mjs");
  reset({ "bankLimits/l1": LIMIT, ...settings({ ...lists, approvalRequired: false }) });
  const { id } = await createBGRequest(request(), asha);
  await submitBGRequest(id, asha);
  const hold = only("bankLimitReservations");
  place(`bankLimitReservations/${hold.id}`, { ...hold, status: "EXPIRED" });
  place("bankLimits/l1", { ...read("bankLimits/l1"), reservedAmount: 50, availableAmount: 850 });
  await cancelBGRequest(id, "Dropped", asha);
  assert.equal(read("bankLimits/l1").reservedAmount, 50, "what others hold is untouched");
});

test("a BG added directly is corrected in everything: limit, cash margin, opening charge and number follow", async () => {
  const other = { ...LIMIT, utilizedAmount: 0, bgUtilizedAmount: 0, availableAmount: 1000 };
  reset({ "bankLimits/l1": LIMIT, "bankLimits/l2": other, ...settings({ approvalRequired: false }) });
  const id = await addBankGuaranteeDirectly(issued(), asha);
  await updateBankGuarantee(id, issued({ amount: 300, cashMarginAmount: 0, bankCommission: 20, bankBgNumber: "BG-001A" }), asha);
  let bg = read(`bankGuarantees/${id}`);
  assert.deepEqual([bg.bankBgNumber, bg.currentAmount, bg.originalAmount, bg.totalCharges, read("bankLimits/l1").utilizedAmount], ["BG-001A", 300, 300, 23, 400]);
  assert.deepEqual([only("bgCashMargins").status, only("bgCashMargins").amount, only("bgCommissions").bankChargedCommission], ["RELEASED", 0, 20]);
  assert.equal(only("bgUniqueKeys").bankBgNumber, "BG-001A", "the old number is free again");
  await updateBankGuarantee(id, issued({ amount: 300, bankBgNumber: "BG-001A", bankLimitId: "l2" }), asha);
  assert.deepEqual([read("bankLimits/l1").utilizedAmount, read("bankLimits/l2").utilizedAmount], [100, 300]);
  await addBankGuaranteeDirectly(issued(), asha);
  await assert.rejects(updateBankGuarantee(id, issued({ bankBgNumber: "BG-001" }), asha), /already in the register/);
  const last = list("auditLogs").filter((row) => row.action === "BG_CORRECTED").at(-1);
  assert.deepEqual([last.previousValue.bankLimitId, last.newValue.bankLimitId], ["l1", "l2"]);
  assert.equal("purpose" in last.newValue, false, "only what changed is kept in the history");
});

test("once something is recorded on it, or it came from a request, only its particulars change", async () => {
  reset({ "bankLimits/l1": LIMIT, ...settings({ ...lists, approvalRequired: false }) });
  const id = await addBankGuaranteeDirectly(issued(), asha);
  const step = await createBGExtension(extension(id), asha);
  await updateBankGuarantee(id, issued({ amount: 999, remarks: "Seen", bankBgNumber: "BG-7" }), asha);
  let bg = read(`bankGuarantees/${id}`);
  assert.deepEqual([bg.currentAmount, bg.remarks, bg.bankBgNumber, bg.status, read("bankLimits/l1").utilizedAmount], [500, "Seen", "BG-7", "EXTENSION_PENDING", 600]);
  await assert.rejects(deleteBankGuarantee(id, "Wrong", asha), /Something has been recorded/);
  await setBGStepStatus("extensions", step, "CANCELLED", asha);
  await updateBankGuarantee(id, issued({ amount: 400, bankBgNumber: "BG-7" }), asha);
  assert.equal(read(`bankGuarantees/${id}`).currentAmount, 400, "a withdrawn extension changed nothing");
});

test("deleting a BG added directly gives back all it held, and its number can be used again", async () => {
  const { place } = await import("./helpers/browser-firestore.mjs");
  const { FD_COLLECTIONS } = await import("../src/lib/fixed-deposit.ts");
  reset({ "bankLimits/l1": LIMIT, ...settings({ approvalRequired: false }) });
  const id = await addBankGuaranteeDirectly(issued(), asha);
  place(`${FD_COLLECTIONS.deposits}/fd1`, { ...FD, reservedAmount: 0, bgUtilizedAmount: 100, availableAmount: 900 });
  for (const [at, data] of Object.entries(held("a1", 100, id, "ACTIVE"))) place(at.replace("fdAssignments", FD_COLLECTIONS.assignments), data);
  await assert.rejects(deleteBankGuarantee(id, " ", asha), /Say why/);
  await deleteBankGuarantee(id, "Entered twice", asha);
  const bg = read(`bankGuarantees/${id}`);
  assert.deepEqual([bg.isDeleted, bg.deleteReason, read("bankLimits/l1").utilizedAmount, read(`${FD_COLLECTIONS.deposits}/fd1`).availableAmount], [true, "Entered twice", 100, 1000]);
  assert.deepEqual([only("bgCashMargins").isDeleted, only("bgCommissions").isDeleted, list("bgUniqueKeys").length], [true, true, 0]);
  assert.ok(await addBankGuaranteeDirectly(issued(), asha));
  await assert.rejects(deleteBankGuarantee(id, "Again", asha), /not found/);
});

const control = (data) => settings({ ...lists, approvalRequired: false, data });
test("Data Control: changing and deleting can be switched off, or allowed only for some days", async () => {
  reset({ "bankLimits/l1": LIMIT, ...control({ allowEditDirect: false, allowDeleteDirect: false }) });
  const id = await addBankGuaranteeDirectly(issued(), asha);
  await assert.rejects(updateBankGuarantee(id, issued(), asha), /turned off in Data Control/);
  await assert.rejects(deleteBankGuarantee(id, "x", asha), /turned off in Data Control/);
});

test("Data Control: the date window, the largest request and the same request again", async () => {
  reset({ "bankLimits/l1": LIMIT, ...control({ dateWindow: { enabled: true, backDays: 5, aheadDays: 0 }, maxRequestAmount: 450, sameRequest: "stop", sameRequestDays: 10 }) });
  await addBankGuaranteeDirectly(issued(), asha);
  await saveBGSettings({ data: { ...(await loadBGSettings("org")).data, dateWindow: { enabled: true, backDays: 5, aheadDays: 0, applyToDirect: true, applyToImport: false } } }, asha);
  await assert.rejects(addBankGuaranteeDirectly(issued({ bankBgNumber: "Q" }), asha), /Issue date cannot be more than 5 days ago/);
  assert.ok(await addBankGuaranteeDirectly(issued({ bankBgNumber: "IMP", importedFrom: "a.xlsx" }), asha), "an import is held to its own switch");
  await assert.rejects(createBGRequest(request({ requestedAmount: 451 }), asha), /more than 450 INR/);
  const first = await createBGRequest(request({ bankLimitId: "" }), asha);
  await submitBGRequest(first.id, asha);
  const second = await createBGRequest(request({ bankLimitId: "" }), asha);
  await assert.rejects(submitBGRequest(second.id, asha), new RegExp(first.referenceNumber + " already asks"));
  const now = await loadBGSettings("org");
  assert.equal(await findSameBGRequest({ ...request(), requestedAmount: 399 }, now), null, "another amount is another request");
  assert.equal(await findSameBGRequest(request(), { ...now, data: { ...now.data, sameRequest: "off" } }), null);
});

test("Data Control: a notice that is switched off is not sent", async () => {
  const stage = { id: "a", name: "Check", approvers: people("u-ravi"), aboveAmount: 0, uptoAmount: null, alsoForExceptions: false };
  reset({ ...settings({ ...lists, approvalStages: [stage], data: { notices: { waiting: false } } }) });
  const { id } = await createBGRequest(request({ bankLimitId: "", marginType: "FD" }), asha);
  await submitBGRequest(id, asha);
  assert.equal(list("userNotifications").length, 0);
  await decideBGRequest(id, "RETURN", "Look again", ravi);
  assert.deepEqual(list("userNotifications").map((row) => row.userId), ["u-asha"]);
});

test("a field required since does not stop the particulars of an older BG being corrected", async () => {
  reset({ "bankLimits/l1": LIMIT, ...settings({ approvalRequired: false }) });
  const id = await addBankGuaranteeDirectly(issued({ otherCollateralAmount: 0 }), asha);
  await saveBGSettings({ fields: { direct: { otherCollateralAmount: { required: true } } } }, asha);
  await assert.rejects(updateBankGuarantee(id, issued({ remarks: "x" }), asha), /Fill in: Other collateral/, "everything is open, so it can be filled in");
  await createBGExtension(extension(id), asha);
  await updateBankGuarantee(id, issued({ remarks: "Corrected" }), asha);
  assert.equal(read(`bankGuarantees/${id}`).remarks, "Corrected");
});
