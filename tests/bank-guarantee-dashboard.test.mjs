import assert from 'node:assert/strict';
import test from 'node:test';
import { registerHooks } from 'node:module';
import { existsSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import path from 'node:path';

const SRC = path.resolve(fileURLToPath(new URL('../src', import.meta.url)));
registerHooks({
  resolve(specifier, context, next) {
    const file = specifier.startsWith('@/') ? path.join(SRC, `${specifier.slice(2)}.ts`) : '';
    return file && existsSync(file) ? { url: pathToFileURL(file).href, shortCircuit: true } : next(specifier, context);
  },
});
const { normaliseBGSettings } = await import('../src/lib/bank-guarantee-config.ts');
const { BG_DASHBOARD_PARTS, bgDashboardParts, trimColumnsOf } = await import('../src/lib/bank-guarantee-fields.ts');
const { BG_NEEDS, NO_BG_FILTERS, bgDashboard, bgHasNeed, bgShort, foldBGLines, isBGNeed } = await import('../src/lib/bank-guarantee-dashboard.ts');

const at = (offset) => { const date = new Date(); date.setDate(date.getDate() + offset); date.setHours(12, 0, 0, 0); return date; };
const settings = normaliseBGSettings(undefined);
const bg = (id, changes = {}) => ({
  id, bankName: 'Canara', projectName: 'Riverside', beneficiaryName: 'Riverside Power', purpose: 'BID_SECURITY', currency: 'INR', exchangeRate: 1,
  originalAmount: 100000, currentAmount: 100000, issueDate: at(-10), currentExpiryDate: at(100), currentClaimExpiryDate: at(190),
  requiredMarginAmount: 10000, fdMarginAmount: 10000, cashMarginAmount: 0, otherCollateralAmount: 0,
  originalReceived: true, originalDispatched: true, beneficiaryAcknowledged: true, originalReturned: false, status: 'ACTIVE', ...changes,
});
const NONE = { guarantees: [], requests: [], limits: [], extensions: [], amendments: [], cancellations: [], invocations: [], commissions: [], documents: [] };
const show = (records, filters = {}, own = settings) => bgDashboard({ ...NONE, ...records }, { ...NO_BG_FILTERS, ...filters }, own);
const keys = (view) => view.attention.map((row) => row.key);

test('nothing recorded: every figure is nil and nothing needs attention', () => {
  const view = show({});
  assert.deepEqual(view.attention, []);
  assert.equal(view.limits.available, 0);
  assert.equal(view.margin.share, 0);
  assert.equal(view.requests.daysToApprove, null);
  assert.equal(view.expiring.length, 12);
  assert.equal(view.flow.length, 12);
  assert.equal(JSON.stringify(view).includes('NaN'), false);
});

test('limits: only BG limits in force, and one overdrawn bank takes nothing from another', () => {
  const limits = [
    { id: 'a', limitType: 'BG', bankName: 'Canara', status: 'ACTIVE', sanctionedAmount: 100, temporaryLimit: 20, bgUtilizedAmount: 150, utilizedAmount: 150, validityDate: at(-1) },
    { id: 'b', limitType: 'COMBINED_BG_LC', bankName: 'State', status: 'ACTIVE', sanctionedAmount: 200, bgUtilizedAmount: 40, lcUtilizedAmount: 60, utilizedAmount: 100, reservedAmount: 10, validityDate: at(5) },
    { id: 'c', limitType: 'LC', bankName: 'State', status: 'ACTIVE', sanctionedAmount: 999 },
    { id: 'd', limitType: 'BG', bankName: 'State', status: 'EXPIRED', sanctionedAmount: 999 },
  ];
  const view = show({ limits });
  assert.deepEqual([view.limits.sanctioned, view.limits.bg, view.limits.lc, view.limits.reserved, view.limits.available], [320, 190, 60, 10, 90]);
  assert.equal(view.limits.accounts.find((row) => row.id === 'a').over, 30);
  assert.deepEqual(keys(view), ['overdrawn', 'lapsed', 'lapsing']);
  assert.equal(show({ limits }, { bank: 'State' }).limits.sanctioned, 200);
  assert.equal(show({ limits }, { project: 'Riverside' }).limits.sanctioned, 320, 'a limit is the bank’s, whatever the project');
});

test('time left and months: every live BG is counted once, closed ones never', () => {
  const guarantees = [
    bg('1', { currentExpiryDate: at(-5), currentClaimExpiryDate: at(5) }), bg('2', { currentExpiryDate: at(0) }), bg('3', { currentExpiryDate: at(30) }), bg('4', { currentExpiryDate: at(31) }),
    bg('5', { currentExpiryDate: at(400), currentClaimExpiryDate: at(500) }), bg('6', { status: 'CLOSED', closureDate: at(-2) }), bg('7', { currentExpiryDate: null }),
  ];
  const view = show({ guarantees });
  assert.equal(view.register.live, 6);
  assert.deepEqual(Object.fromEntries(view.timeLeft.map((row) => [row.key, row.count])), { past: 1, 30: 2, 90: 1, 180: 0, 365: 0, more: 1, none: 1 });
  assert.equal(view.timeLeft.reduce((sum, row) => sum + row.amount, 0), view.register.amount);
  assert.equal(view.expiring.reduce((sum, row) => sum + row.count, 0), 3, 'past, undated and later than a year are not in the months');
  assert.equal(view.register.soon, 2);
  assert.equal(view.flow.reduce((sum, row) => sum + row.closedCount, 0), 1);
  assert.equal(view.flow.reduce((sum, row) => sum + row.issuedCount, 0), 7);
});

test('foreign currency: margin, charges and claims are converted like the BG itself', () => {
  const guarantees = [bg('u', { currency: 'USD', exchangeRate: 80, currentAmount: 1000, originalAmount: 1000, requiredMarginAmount: 100, fdMarginAmount: 60 })];
  const view = show({
    guarantees,
    commissions: [{ id: 'c', bgId: 'u', commissionType: 'OPENING', bankChargedCommission: 10, calculatedCommission: 8, gstAmount: 2, otherCharges: 1, differenceAmount: 2, reconciliationStatus: 'OVERCHARGED', calculationFromDate: at(0) }],
    invocations: [{ id: 'i', bgId: 'u', status: 'UNDER_REVIEW', claimedAmount: 500 }],
  });
  assert.equal(view.register.amount, 80000);
  assert.deepEqual([view.margin.needed, view.margin.held, view.margin.short], [8000, 4800, 3200]);
  assert.deepEqual([view.charges.commission, view.charges.gst, view.charges.other, view.charges.total, view.charges.thisYear, view.charges.difference], [800, 160, 80, 1040, 1040, 160]);
  assert.equal(view.claims.openAmount, 40000);
});

test('needs: the register finds exactly the BGs the dashboard counts', () => {
  const guarantees = [
    bg('ok'), bg('over', { currentExpiryDate: at(-50), currentClaimExpiryDate: at(-1) }), bg('claim', { currentExpiryDate: at(-50), currentClaimExpiryDate: at(0) }),
    bg('due', { currentExpiryDate: at(10) }), bg('asked', { currentExpiryDate: at(10), status: 'EXTENSION_PENDING' }), bg('margin', { fdMarginAmount: 1 }),
    bg('original', { originalReceived: false, originalDispatched: false, beneficiaryAcknowledged: false }), bg('sent', { beneficiaryAcknowledged: false }),
    bg('closed', { status: 'CLOSED', fdMarginAmount: 0, currentExpiryDate: at(-90), currentClaimExpiryDate: at(-60), beneficiaryAcknowledged: false }),
  ];
  const view = show({ guarantees });
  const found = Object.fromEntries(Object.keys(BG_NEEDS).map((need) => [need, view.attention.find((row) => row.key === need)?.title.match(/^\d+/)?.[0]]));
  assert.deepEqual(found, { over: '1', claim: '1', due: '1', margin: '1', original: '1', unacknowledged: '1' });
  assert.equal(bgHasNeed({ ...guarantees[3], status: 'EXTENSION_DUE' }, 'due'), true);
  assert.equal(isBGNeed('margin'), true);
  assert.equal(isBGNeed('toString'), false);
  const link = show({ guarantees }, { project: 'Riverside', bank: 'Canara' }).attention.find((row) => row.key === 'margin').href;
  assert.deepEqual(Object.fromEntries(new URL(link, 'http://x').searchParams), { show: 'margin', bank: 'Canara', project: 'Riverside' });
});

test('requests: each at one step, how long they wait, and at which stage', () => {
  const request = (id, status, changes = {}) => ({ id, status, requestedAmount: 100, exchangeRate: 1, currency: 'INR', marginType: 'FD', preferredBankName: 'Canara', projectName: 'Riverside', beneficiaryName: 'Riverside Power', purpose: 'BID_SECURITY', requestDate: at(-20), ...changes });
  const plan = [{ id: 'one', name: 'Finance', approvers: { userIds: [], roles: [] } }];
  const requests = [
    request('1', 'DRAFT'), request('2', 'PENDING_APPROVAL', { approvalPlan: plan, stageSince: at(-6) }), request('3', 'PENDING_APPROVAL', { approvalPlan: plan, stageSince: at(-1) }),
    request('4', 'APPROVED', { approvalStatus: 'APPROVED', submittedAt: at(-9), approvedAt: at(-5), requiredIssueDate: at(-1) }), request('5', 'ISSUED', { bgId: 'b' }), request('6', 'REJECTED'), request('7', 'RETURNED'),
  ];
  const view = show({ requests, guarantees: [bg('b', { requestId: '5', issueDate: at(-8) })] });
  assert.deepEqual(Object.fromEntries(view.requests.steps.map((row) => [row.key, row.count])), { draft: 1, returned: 1, waiting: 2, approved: 1, issued: 1, refused: 1 });
  assert.deepEqual(view.requests.stages.map((row) => [row.label, row.count]), [['Finance', 2]]);
  assert.deepEqual([view.requests.longestWait, view.requests.daysToApprove, view.requests.daysToIssue, view.requests.late], [6, 4, 12, 1]);
  assert.equal(view.attention.find((row) => row.key === 'approval').tone, 'warning');
  assert.match(view.attention.find((row) => row.key === 'issue').detail, /1 past the date needed/);
  assert.equal(show({ requests }, { project: 'Other' }).requests.total, 0);
});

test('records of a BG that is filtered out, or gone, are left out with it', () => {
  const guarantees = [bg('1'), bg('2', { projectName: 'Hillview', requestId: 'r2' })];
  const records = {
    guarantees,
    extensions: [{ id: 'e1', bgId: '1', status: 'COMPLETED', previousExpiryDate: at(0), approvedExpiryDate: at(90), additionalCommission: 50 }, { id: 'e2', bgId: '2', status: 'PENDING_APPROVAL' }, { id: 'e3', bgId: 'gone', status: 'PENDING_APPROVAL' }],
    documents: [{ id: 'd1', requestId: 'r2', documentType: 'Bank advice', status: 'ACTIVE' }, { id: 'd2', bgId: '1', documentType: 'Copy', status: 'ARCHIVED' }, { id: 'd3', bgId: 'gone', documentType: 'Copy' }],
  };
  const all = show(records);
  assert.deepEqual([all.extensions.open, all.extensions.done, all.extensions.averageDays, all.extensions.commission], [1, 1, 90, 50]);
  assert.deepEqual([all.documents.total, all.documents.covered, all.documents.without], [1, 1, 1]);
  const one = show(records, { project: 'Riverside' });
  assert.deepEqual([one.extensions.open, one.documents.total, one.register.live], [0, 0, 1]);
});

test('where the originals are: each live BG in one place', () => {
  const guarantees = [bg('1'), bg('2', { beneficiaryAcknowledged: false }), bg('3', { originalDispatched: false, beneficiaryAcknowledged: false }), bg('4', { originalReceived: false, originalDispatched: false }), bg('5', { originalReturned: true })];
  assert.deepEqual(show({ guarantees }).originals.map((row) => [row.key, row.count]), [['bank', 1], ['held', 1], ['sent', 1], ['acknowledged', 1], ['returned', 1]]);
});

test('long lists fold into one last line and still add up; money is short', () => {
  const lines = Array.from({ length: 9 }, (_, index) => ({ key: `${index}`, label: `P${index}`, count: 1, amount: (index + 1) * 10 }));
  const folded = foldBGLines(lines, 6);
  assert.equal(folded.length, 6);
  assert.deepEqual([folded[0].label, folded[5].label, folded[5].key, folded[5].count], ['P8', 'Others (4)', '', 4]);
  assert.equal(folded.reduce((sum, row) => sum + row.amount, 0), 450);
  assert.equal(bgShort(40947890), '₹4.09 Cr');
});

test('the parts are set like columns: hidden, renamed, moved, and a new one still arrives', () => {
  const defs = BG_DASHBOARD_PARTS.dashboard.columns;
  const standard = bgDashboardParts({});
  assert.equal(standard.length, defs.length);
  assert.ok(standard.every((part) => part.visible));
  const rows = [{ ...standard[2], label: 'To do' }, ...standard.filter((_, index) => index !== 2).map((part) => (part.key === 'claims' ? { ...part, visible: false } : part))];
  const kept = normaliseBGSettings({ columns: { dashboard: trimColumnsOf(defs, rows) } }).columns;
  assert.deepEqual(bgDashboardParts(kept), rows);
  const older = { dashboard: kept.dashboard.filter((part) => part.key !== 'documents') };
  const order = bgDashboardParts(older).map((part) => part.key);
  assert.equal(order.indexOf('documents'), order.indexOf('originals') + 1, 'one added since takes its usual place');
});
