// What is recorded on a Bank Guarantee's own page: the original's movements, acknowledgements,
// amendments, documents and charges, through the functions the page calls, on a database in memory.

import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import test, { beforeEach } from 'node:test';
import { list, place, read, reset } from './helpers/browser-firestore.mjs';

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

const { commissionFigures, decideBGAmendment, movedSince, saveBGRecord } = await import('../src/lib/bank-guarantee-records.ts');
const { addBankGuaranteeDirectly, createBGExtension, decideBGStep } = await import('../src/lib/bank-guarantee-service.ts');
const { normaliseBGSettings } = await import('../src/lib/bank-guarantee-config.ts');
const { bgTabHref, isBGTab } = await import('../src/lib/bank-guarantee.ts');

const day = (offset) => {
  const date = new Date();
  date.setDate(date.getDate() + offset);
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
};
const asha = { userId: 'u-asha', userName: 'Asha', role: 'Finance', organizationId: 'org' };
const ravi = { ...asha, userId: 'u-ravi', userName: 'Ravi' };
const LIMIT = { organizationId: 'org', bankId: 'b1', limitType: 'BG', status: 'ACTIVE', sanctionedAmount: 1000, temporaryLimit: 0, utilizedAmount: 100, bgUtilizedAmount: 100, reservedAmount: 0, availableAmount: 900 };
const issued = {
  projectId: 'p1', projectName: 'Line One', beneficiaryId: 'c1', beneficiaryName: 'Riverside Power', contractValue: 0, bgPercentage: 0,
  purpose: 'PERFORMANCE_BANK_GUARANTEE', currency: 'INR', exchangeRate: 1, amount: 500, bankBgNumber: 'BG-001', bankId: 'b1', bankName: 'Sample Bank', bankLimitId: 'l1', limitAlreadyCounted: false,
  issueDate: day(-30), startDate: '', expiryDate: day(300), claimExpiryDate: day(390), autoExtensionClause: false,
  marginPercentage: 0, fdMarginAmount: 0, cashMarginAmount: 0, otherCollateralAmount: 0, bankCommission: 0, gstAmount: 0, otherCharges: 0, originalWith: 'Bank', remarks: '',
};
const context = (actor, stored = {}, mayApprove = true) => ({ actor, mayApprove, settings: normaliseBGSettings(stored, 'org') });
let id = '';
const bg = () => ({ ...read(`bankGuarantees/${id}`), id });
const movement = (values) => ({ movementType: 'RECEIVED_FROM_BANK', fromLocation: 'Bank', toLocation: 'Finance', currentCustodian: 'Finance', dispatchDate: day(-5), remarks: '', ...values });
const movements = () => list('bgMovements');
const saveMovement = (values, current = null) =>
  saveBGRecord('movement', { bg: bg(), values: movement(values), current, others: movements() }, context(asha));

beforeEach(async () => {
  reset({ 'bankLimits/l1': LIMIT });
  id = await addBankGuaranteeDirectly(issued, asha);
});

test('a movement says where the original is, and correcting an earlier one does not', async () => {
  const collection = list('bgMovements').length;
  const first = await saveMovement({});
  assert.deepEqual([bg().currentCustodian, bg().originalReceived], ['Finance', true]);
  const second = await saveMovement({ movementType: 'SENT_TO_BENEFICIARY', fromLocation: 'Finance', toLocation: 'Beneficiary', currentCustodian: 'Beneficiary', dispatchDate: day(-2) });
  assert.deepEqual([bg().currentCustodian, bg().originalDispatched], ['Beneficiary', true]);
  const earlier = { ...read(`bgMovements/${first.id}`), id: first.id };
  await saveMovement({ currentCustodian: 'Project office' }, earlier);
  assert.equal(bg().currentCustodian, 'Beneficiary', 'the later movement still stands');
  assert.equal(read(`bgMovements/${first.id}`).currentCustodian, 'Project office');
  await saveMovement({ movementType: 'SENT_TO_BENEFICIARY', currentCustodian: 'Bank', dispatchDate: day(-2) }, { ...read(`bgMovements/${second.id}`), id: second.id });
  assert.equal(bg().currentCustodian, 'Bank', 'the latest may be corrected');
  assert.equal(movements().length, collection + 2);
  assert.ok(list('auditLogs').some((row) => row.bgId === id && row.summary === 'Movement added: Received From Bank'));
});

test('two movements on one day: the one recorded later says where it is', () => {
  const at = (id, date, createdAt) => ({ id, dispatchDate: date, createdAt });
  const rows = [at('a', '2026-12-01', '2026-12-01T09:00:00'), at('b', '2026-12-01', '2026-12-01T15:00:00')];
  assert.deepEqual([movedSince('2026-12-01', rows[0], rows), movedSince('2026-12-01', rows[1], rows), movedSince('2026-12-01', null, rows), movedSince('2026-11-30', null, rows)], [true, false, false, true]);
});

test('what is required is asked for, and no file goes up before the rest is in order', async () => {
  let sent = 0;
  const upload = async () => { sent += 1; return { documentUrl: 'https://files/1', fileUrl: 'https://files/1', fileName: 'a.pdf' }; };
  const add = (values, input = {}) => saveBGRecord('documents', { bg: bg(), values: { documentType: 'Bank advice', documentUrl: 'a.pdf', version: 1, status: 'ACTIVE', ...values }, upload, ...input }, context(asha));
  await assert.rejects(add({ documentType: '' }), /Fill in: Document type/);
  assert.equal(sent, 0);
  const { id: added } = await add({ referenceNumber: 'R-7' });
  const stored = read(`bgDocuments/${added}`);
  assert.deepEqual([stored.bgId, stored.organizationId, stored.fileUrl, stored.documentUrl, stored.referenceNumber, stored.uploadedByName], [id, 'org', 'https://files/1', 'https://files/1', 'R-7', 'Asha']);
  await add({ referenceNumber: 'R-8', documentUrl: 'https://files/1' }, { current: { ...stored, id: added }, upload: undefined });
  assert.deepEqual([read(`bgDocuments/${added}`).referenceNumber, read(`bgDocuments/${added}`).fileName], ['R-8', 'a.pdf']);
  const onRequest = await add({}, { bg: null, requestId: 'r1' });
  assert.deepEqual([read(`bgDocuments/${onRequest.id}`).requestId, read(`bgDocuments/${onRequest.id}`).bgId], ['r1', '']);
  await assert.rejects(saveBGRecord('movement', { bg: null, requestId: 'r1', values: movement({}) }, context(asha)), /Choose the Bank Guarantee/);
});

test('an acknowledgement counts once the beneficiary has accepted', async () => {
  const add = (status) => saveBGRecord('acknowledgements', { bg: bg(), values: { status } }, context(asha));
  await add('DELIVERED');
  assert.ok(!bg().beneficiaryAcknowledged);
  await add('ACCEPTED');
  assert.equal(bg().beneficiaryAcknowledged, true);
});

test('an amendment waits for its approver, then changes the BG once', async () => {
  const values = { amendmentNumber: 'A-1', amendmentType: 'AMOUNT_INCREASE', existingValue: '500', proposedValue: '700', reason: 'More work', status: 'PENDING_APPROVAL' };
  const save = (change, current, actor = asha, stored = {}) => saveBGRecord('amendments', { bg: bg(), values: { ...values, ...change }, current }, context(actor, stored, actor !== asha));
  await assert.rejects(save({ status: 'APPROVED' }, null), /must be approved first/);
  const { id: key, amended } = await save({}, null);
  const row = () => ({ ...read(`bgAmendments/${key}`), id: key });
  assert.deepEqual([amended, row().status, bg().currentAmount], [false, 'PENDING_APPROVAL', 500]);
  await assert.rejects(decideBGAmendment(key, 'APPROVE', '', context(asha, {}, false)), /do not have the right/);
  await assert.rejects(decideBGAmendment(key, 'APPROVE', '', context(asha)), /your own amendment/);
  await assert.rejects(decideBGAmendment(key, 'REJECT', ' ', context(ravi)), /Say why/);
  await decideBGAmendment(key, 'APPROVE', '', context(ravi));
  assert.deepEqual([row().status, row().approvedByName, bg().currentAmount], ['APPROVED', 'Ravi', 500]);
  await assert.rejects(decideBGAmendment(key, 'APPROVE', '', context(ravi)), /not waiting/);
  assert.equal((await save({ status: 'COMPLETED' }, row())).amended, true);
  assert.deepEqual([bg().currentAmount, read('bankLimits/l1').utilizedAmount], [700, 800]);
  await assert.rejects(save({ reason: 'Again' }, row()), /already changed the BG/);
  place(`bankGuarantees/${id}`, { ...read(`bankGuarantees/${id}`), status: 'CLOSED' });
  await assert.rejects(save({ status: 'COMPLETED' }, null, asha, { approvalRequired: false }), /This BG is closed/);
});

test('a charge is compared with our own figure', async () => {
  const values = { commissionType: 'OTHER', calculationFromDate: day(-10), calculationToDate: day(0), bgAmount: 500, calculatedCommission: 40, bankChargedCommission: 55, reconciliationStatus: 'AUTOMATIC' };
  const { id: key } = await saveBGRecord('commissions', { bg: bg(), values }, context(asha));
  assert.deepEqual([read(`bgCommissions/${key}`).differenceAmount, read(`bgCommissions/${key}`).reconciliationStatus, read(`bgCommissions/${key}`).bankName], [15, 'OVERCHARGED', 'Sample Bank']);
  assert.equal(commissionFigures({ ...values, reconciliationStatus: 'ACCEPTED' }, null).reconciliationStatus, 'ACCEPTED');
  assert.equal(commissionFigures({ bgAmount: 500 }, { calculatedCommission: 40, bankChargedCommission: 40 }).reconciliationStatus, 'MATCHED');
});

test('another organization cannot be written to, and links open a tab of the BG', async () => {
  await assert.rejects(saveBGRecord('movement', { bg: bg(), values: movement({}) }, context({ ...asha, organizationId: 'other' })), /another organization/);
  assert.deepEqual([bgTabHref('b7', 'documents'), isBGTab('extensions'), isBGTab('changes')], ['/bank-guarantee/b7?show=documents', true, false]);
  const extension = await createBGExtension({ bgId: id, proposedExpiryDate: day(700), proposedClaimExpiryDate: day(790), reason: 'Work goes on', additionalMarginAmount: 0, additionalCommission: 0, gstAmount: 0, otherCharges: 0 }, asha);
  await decideBGStep('extensions', extension, 'APPROVE', '', ravi);
  assert.deepEqual(list('userNotifications').map((row) => row.link || row.pageUrl).filter((link) => link.includes('show=')), [`/bank-guarantee/${id}?show=extensions`]);
});
