/**
 * Labour Compliance — the server end to end, against an in-memory Firestore and Storage, with
 * greytHR answered by a fake `fetch`. The flows build on each other in order. Run: npm run test:compliance
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import ExcelJS from 'exceljs';
import JSZip from 'jszip';

import { FakeFirestore } from './helpers/fake-firestore.mjs';

globalThis.__db = new FakeFirestore({ serialTransactions: true });
const db = globalThis.__db;

/* ── greytHR ── */

process.env.GREYTHR_USERNAME = 'test';
process.env.GREYTHR_PASSWORD = 'test';
delete process.env.ANTHROPIC_API_KEY;
const greythr = { muster: [], salary: [], firstPage: 0, failMuster: false, calls: [] };
const reply = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
globalThis.fetch = async (input) => {
  const url = new URL(String(input));
  greythr.calls.push(url.pathname);
  const page = Number(url.searchParams.get('page'));
  if (url.pathname.includes('client-token')) return reply({ access_token: 'token', expires_in: 3599 });
  if (url.pathname.endsWith('/muster')) return greythr.failMuster ? reply({ message: 'no' }, 400) : reply({ data: page ? [] : greythr.muster, pages: { hasNext: false } });
  if (url.pathname.includes('/salary/statement/')) {
    const size = 4;
    const at = Math.max(0, page - greythr.firstPage);
    return reply({ data: greythr.salary.slice(at * size, (at + 1) * size) });
  }
  throw new Error(`unexpected request to ${url.pathname}`);
};

const { addLabour, bootstrap, deploy, orderDetail, removeDeployment, saveDeployment, saveOrder, savePrincipal, saveSettings } = await import('../src/lib/compliance/server/setup.ts');
const { dashboard, packAction, packView } = await import('../src/lib/compliance/server/packs.ts');
const { readFile, removeFile, saveUpload, zipPack } = await import('../src/lib/compliance/server/files.ts');
const { employeeList, personDetail, savePerson } = await import('../src/lib/compliance/server/people.ts');
const { findRoute, COMPLIANCE_ROUTES } = await import('../src/lib/compliance/server/routes.ts');

const ALL = { view: true, edit: true, generate: true, download: true, submit: true, reopen: true, setup: true, aadhaar: true };
let clock = Date.parse('2026-07-10T06:00:00.000Z');
const as = (rights = ALL, today = '2026-07-10', organizationId = 'org') => ({ userId: 'u1', userName: 'Asha', userEmail: null, organizationId, rights: { ...Object.fromEntries(Object.keys(ALL).map((key) => [key, false])), view: true, ...rights }, now: new Date((clock += 1000)).toISOString(), today });
const refuses = (promise, status, pattern) => assert.rejects(promise, (error) => { assert.equal(error.name, 'ComplianceError', error.stack); assert.equal(error.status, status, error.message); if (pattern) assert.match(error.message, pattern); return true; });

const employee = (id, name, over = {}) => db.seed('employees', id, { employeeId: id, employeeNo: `E${id}`, name, designation: 'Fitter', department: 'Site', gender: 'Male', dateOfBirth: '1990-01-01', dateOfJoin: '2024-04-01', location: 'Berhampur', status: 'Active', employmentState: 'Active', ...over });
employee('101', 'Anil Das');
employee('102', 'Bina Rao', { gender: 'Female' });
employee('103', 'Chandan Sahu', { dateOfBirth: '' });
employee('104', 'Dipu Naik');
db.seed('employees', 'salaryrow', { employeeId: 'E101', name: 'Anil Das', salaryMonth: '2026-06', status: 'Active' });
db.seed('employeeSensitive', '101', { statutory: { fatherName: 'R Das' }, pf: { uan: '100200300400', esiNumber: '' }, identities: { AADHAR: { documentNo: '1234 5678 9012' } }, addresses: { permanentaddress: { line1: 'Lane 1', city: 'Berhampur', pin: '760001' } } });

const muster = (employeeId, label) => ({ employeeId: Number(employeeId), records: Array.from({ length: 30 }, (_, index) => { const date = `2026-06-${String(index + 1).padStart(2, '0')}`; const [first, second = first] = label(index + 1).split('/'); return { summary: { attendanceDate: `${date}T00:00:00`, session1Label: first, session2Label: second } }; }) });
const slip = (no, lines) => lines.map(([description, amount, type = 'INCOME']) => ({ employeeNo: no, employeeName: 'x', itemName: description, description, amount, type }));
greythr.muster = [muster('101', (day) => (day % 7 === 0 ? 'WO' : 'P')), muster('102', (day) => (day % 7 === 0 ? 'WO' : 'P')), muster('103', (day) => (day % 7 === 0 ? 'WO' : 'P')), muster('999', () => 'P')];
greythr.salary = [...slip('E101', [['BASIC', 15000], ['HRA', 6000], ['GROSS', 21000], ['PF', 1800, 'DEDUCT'], ['NET PAY', 19200]]), ...slip('E102', [['BASIC', 12000], ['SITE ALLOWANCE', 2000], ['GROSS', 14000], ['PF', 1440, 'DEDUCT']]), ...slip('E999', [['BASIC', 1]])];

const RATES = { 'Un Skilled': 472, 'Semi Skilled': 522, Skilled: 572, 'High Skilled': 622 };
const ids = {};
const pack = () => `${ids.po1}_2026-06`;
const item = (view, key) => view.pack.items.find((entry) => entry.key === key);
const has = (view, key) => view.problems.some((entry) => entry.key === key);

test('a principal employer and two POs', async () => {
  const principal = { shortName: 'TPSODL', legalName: 'TP SOUTHERN ODISHA DISTRIBUTION LIMITED', printedName: '', portalName: 'BAMS', active: true };
  await refuses(savePrincipal(as({ edit: true }), principal), 403, /Manage Setup/);
  ids.principal = (await savePrincipal(as(), principal)).principal.id;
  await refuses(savePrincipal(as(), { ...principal, shortName: 'tpsodl' }), 409);
  const start = (await bootstrap(as())).newOrder;
  const order = { poNumber: '4500012345', title: 'Line work', shortName: 'TPSODL 12345', principalId: ids.principal, placeOfWork: 'Berhampur', contractor: 'SEL, Bhubaneswar', establishment: start.establishment, establishmentFormal: start.establishmentFormal, startDate: '2026-04-01', endDate: null, vendorCode: '', status: 'active', submissionDueDay: start.submissionDueDay, wageRates: [{ effectiveFrom: '2026-04-01', rates: RATES }], rules: start.rules, profile: start.profile };
  await refuses(saveOrder(as(), { ...order, wageRates: 'none' }), 400);
  await refuses(saveOrder(as(), { ...order, principalId: 'missing' }), 404);
  ids.po1 = (await saveOrder(as(), order)).order.id;
  await refuses(saveOrder(as(), { ...order, shortName: 'Other' }), 409, /already here/);
  ids.po2 = (await saveOrder(as(), { ...order, poNumber: '4500067890', shortName: 'TPSODL 67890' })).order.id;
  await refuses(orderDetail(as(ALL, '2026-07-10', 'someone-else'), ids.po1), 404);
});

test('deployments: several people at once, no overlaps, ended rather than removed', async () => {
  const list = (await employeeList(as())).employees;
  assert.deepEqual(list.map((row) => row.name), ['Anil Das', 'Bina Rao', 'Chandan Sahu', 'Dipu Naik'], 'salary rows are not people');
  const terms = { from: '2026-04-01', group: 'employee', wageType: 'monthly', skill: 'Skilled' };
  assert.deepEqual(await deploy(as(), ids.po1, { ...terms, employeeIds: ['101', '102', 'nobody'] }), { added: 2, skipped: ['nobody'] });
  assert.equal((await deploy(as(), ids.po1, { ...terms, employeeIds: ['101'] })).added, 0, 'already here');
  await deploy(as(), ids.po1, { from: '2026-04-01', group: 'labour', wageType: 'daily', skill: 'Un Skilled', employeeIds: ['103'] });
  const { deployments } = await orderDetail(as(), ids.po1);
  assert.deepEqual(deployments.map((entry) => [entry.employeeName, entry.serial, entry.paySource]), [['Anil Das', 1, 'greythr'], ['Bina Rao', 2, 'greythr'], ['Chandan Sahu', 3, 'rules']]);
  ids.bina = deployments[1].id;
  ids.chandan = deployments[2].id;
  await refuses(saveDeployment(as(), ids.bina, { to: '2026-03-01' }), 400, /before the first/);
  await saveDeployment(as(), ids.chandan, { otherAllowance: 600 });
});

test('person details: greytHR first, typed over here, Aadhaar masked', async () => {
  const { person } = await personDetail(as(), '101', false);
  assert.equal(person.value.father, 'R Das');
  assert.equal(person.value.sex, 'MALE');
  assert.equal(person.value.aadhaar, '•••• •••• 9012');
  assert.ok(!JSON.stringify(person).includes('123456789012'));
  await refuses(personDetail(as({ edit: true }), '101', true), 403, /View Aadhaar/);
  assert.equal((await personDetail(as(), '101', true)).person.value.aadhaar, '123456789012');
  await savePerson(as(), '101', { bamsId: 'B-77', father: 'Ramesh Das', location: 'Berhampur' });
  assert.deepEqual(db.read('compliancePeople', '101').fields, { bamsId: 'B-77', father: 'Ramesh Das' }, 'a value equal to greytHR’s is not kept');
  await savePerson(as(), '101', { father: '' });
  assert.equal((await personDetail(as(), '101', false)).person.value.father, 'R Das', 'cleared: back to greytHR');
  assert.deepEqual(db.read('employeeSensitive', '101').statutory, { fatherName: 'R Das' }, 'the mirror is never written');
});

test('fetching a month: every payslip line arrives, and nothing else in the app is written', async () => {
  let view = await packView(as(), pack());
  assert.ok(has(view, 'no-attendance'));
  const stored = JSON.stringify([...db._store].filter(([path]) => /^employee/.test(path)));
  for (const firstPage of [0, 1]) {
    greythr.firstPage = firstPage;
    ({ view } = await packAction(as(), pack(), { action: 'refresh' }));
    assert.equal(view.people[0].gross, 21000, `pages counted from ${firstPage}`);
    assert.equal(view.people[0].d.pf, 1800);
  }
  assert.equal(JSON.stringify([...db._store].filter(([path]) => /^employee/.test(path))), stored);
  assert.equal(view.fetched.attendance.from, 'greythr');
  const [anil, bina, chandan] = view.people;
  assert.equal(anil.paidDays, 30);
  assert.equal(anil.present, 26);
  assert.equal(chandan.paidDays, 26, 'daily wages: no weekly offs');
  assert.equal(chandan.gross, 26 * 472 + 600);
  assert.ok(!JSON.stringify(view).includes('123456789012') && !JSON.stringify(view).includes('100200300400'), 'identity numbers stay on the server');
  assert.ok(has(view, 'pay-items') && has(view, 'gross'));
  assert.equal(bina.gross, 12000);
  const { settings } = await bootstrap(as());
  assert.equal(settings.seenPayItems['SITE ALLOWANCE'], 'INCOME');
  await saveSettings(as(), { attendance: settings.attendance, payItems: { 'SITE ALLOWANCE': 'spl' }, challanReading: true, dueSoonDays: 5 });
  view = await packView(as(), pack());
  assert.equal(view.people[1].gross, 14000, 'placed without fetching again');
  assert.ok(!has(view, 'pay-items') && !has(view, 'gross'));
  assert.deepEqual(view.problems.find((entry) => entry.key === 'details').names, ['Bina Rao', 'Chandan Sahu'], 'Anil has every detail');
});

test('greytHR out of reach: attendance already in the app is used, pay stays as it was', async () => {
  greythr.failMuster = true;
  db.seed('employeeSwipes', '101_2026-06', { employeeId: '101', month: '2026-06', days: [{ date: '2026-06-01', session1: 'P', session2: 'P' }] });
  const { result, view } = await packAction(as(), pack(), { action: 'refresh' });
  assert.equal(result.attendance.from, 'stored');
  assert.ok(result.attendance.problem);
  assert.equal(view.people[0].present, 1);
  assert.equal(view.people[0].gross, 21000);
  greythr.failMuster = false;
  await packAction(as(), pack(), { action: 'refresh' });
});

test('typed figures, incidents, remittance and bank', async () => {
  const send = (body) => packAction(as(), pack(), body);
  await refuses(packAction(as({ view: true }), pack(), { action: 'remit', heads: [{ head: 'pf', employer: 1, employee: 1, challan: '', date: '' }] }), 403);
  let { view } = await send({ action: 'people', people: [{ employeeId: '103', paidDays: 25.5, otherAllow: 0 }] });
  assert.equal(view.people[2].gross, 25.5 * 472);
  ({ view } = await send({ action: 'people', people: [{ employeeId: '103', paidDays: null, otherAllow: null }] }));
  assert.equal(view.people[2].gross, 26 * 472 + 600, 'cleared: back to attendance and the usual allowance');
  const overtime = { employeeId: '103', date: '2026-06-10', hours: 2, rate: 59, otRate: 118 };
  await refuses(send({ action: 'add-incident', kind: 'ot', entry: { ...overtime, date: '2026-07-01' } }), 400, /not in June 2026/);
  await refuses(send({ action: 'add-incident', kind: 'ot', entry: { ...overtime, employeeId: '104' } }), 400, /not deployed/);
  ({ view } = await send({ action: 'add-incident', kind: 'ot', entry: overtime }));
  assert.equal(view.people[2].e.ot, 236);
  const entryId = view.pack.incidents.ot[0].id;
  ({ view } = await send({ action: 'edit-incident', kind: 'ot', entryId, entry: { ...overtime, hours: 3 } }));
  assert.equal(view.people[2].e.ot, 354);
  ({ view } = await send({ action: 'add-incident', kind: 'ot', entry: { ...overtime, employeeId: '101' } }));
  assert.ok(has(view, 'incident-pay'), 'a payslip that does not show the overtime is pointed out');
  ({ view } = await send({ action: 'remove-incident', kind: 'ot', entryId: view.pack.incidents.ot[1].id }));
  assert.ok(!has(view, 'incident-pay'));
  ({ view } = await send({ action: 'remit', heads: [{ head: 'pf', employer: null, employee: null, challan: '26083', date: '2026-05-10' }] }));
  assert.ok(has(view, 'remit-early-pf'));
  assert.equal(view.remit.pf.employee, view.totals.pf);
  ({ view } = await send({ action: 'remit', heads: [{ head: 'pf', employer: 5000, employee: null, challan: '26083', date: '2026-07-09' }] }));
  assert.equal(view.remit.pf.employer, 5000);
  assert.ok(!has(view, 'remit-early-pf') && !has(view, 'remit-pf'));
  ({ view } = await send({ action: 'bank', rows: [{ employeeId: '101', payDate: '2026-07-05', utr: 'UTR1' }] }));
  assert.equal(view.people[0].utr, 'UTR1');
});

test('generating: files in Storage, each asking to be made again only when its own figures change', async () => {
  await refuses(packAction(as({ edit: true }), pack(), { action: 'generate', items: null }), 403);
  let { view } = await packAction(as(), pack(), { action: 'generate', items: null });
  assert.equal(view.pack.status, 'generated');
  assert.equal(view.pack.items.filter((entry) => entry.type === 'generated' && entry.files.length).length, 10);
  assert.ok(globalThis.__bucket.files.has(`compliance/${ids.po1}/2026-06/muster.xlsx`));
  assert.equal(item(view, 'muster').files[0].name, 'TPSODL 12345 June 2026 - Combined Wages Cum Muster Roll.xlsx');
  const book = new ExcelJS.Workbook();
  await book.xlsx.load(globalThis.__bucket.files.get(`compliance/${ids.po1}/2026-06/muster.xlsx`).bytes);
  const sheet = book.getWorksheet('McW');
  assert.equal(sheet.getCell('B8').value, 'Anil Das');
  assert.equal(sheet.getCell('M8').value, '123456789012', 'Form A prints the number in full');
  assert.equal(sheet.getCell('K8').value, 'B-77');
  ({ view } = await packAction(as(), pack(), { action: 'remit', heads: [{ head: 'esi', employer: null, employee: null, challan: '99', date: '2026-07-09' }] }));
  assert.deepEqual(view.pack.items.filter((entry) => entry.outdated).map((entry) => entry.key), ['muster'], 'only the muster prints challans');
  assert.equal(view.pack.status, 'draft');
  await refuses(packAction(as(), pack(), { action: 'submit', date: '2026-07-10', reference: '', remarks: '', accepted: true }), 409, /older figures/);
  ({ view } = await packAction(as(), pack(), { action: 'generate', items: ['muster'] }));
  assert.equal(view.pack.status, 'generated');
  assert.equal(view.history.filter((entry) => /^Generated/.test(entry.action)).length, 2);
});

const uploadRequest = (itemKey, name, bytes) => { const form = new FormData(); form.set('itemKey', itemKey); form.set('file', new File([bytes], name)); return new Request('http://x', { method: 'POST', body: form }); };

test('attachments, downloads and the zip', async () => {
  await refuses(saveUpload(as(), pack(), uploadRequest('muster', 'a.pdf', '%PDF-1')), 400, /not on this PO/);
  await refuses(saveUpload(as(), pack(), uploadRequest('pf-challan', 'a.exe', 'MZ')), 422);
  await refuses(saveUpload(as(), pack(), uploadRequest('pf-challan', 'a.pdf', 'not a pdf')), 422, /not what its name says/);
  const { file } = await saveUpload(as(), pack(), uploadRequest('pf-challan', 'challan.pdf', '%PDF-1.7 pf'));
  await saveUpload(as(), pack(), uploadRequest('pf-challan', 'challan.pdf', '%PDF-1.7 pf again'));
  await refuses(readFile(as({ edit: true }), file.id), 403, /Download Registers/);
  await refuses(readFile(as(ALL, '2026-07-10', 'someone-else'), file.id), 404);
  const response = await readFile(as(), file.id);
  assert.equal(await response.text(), '%PDF-1.7 pf');
  await refuses(packAction(as(), pack(), { action: 'read-challan', itemKey: 'pf-ecr', fileId: file.id }), 400, /Only a PF or ESIC challan/);
  await refuses(packAction(as(), pack(), { action: 'read-challan', itemKey: 'pf-challan', fileId: file.id }), 503, /AI is not set up/);
  const zip = await JSZip.loadAsync(await (await zipPack(as(), pack())).arrayBuffer());
  const names = Object.values(zip.files).filter((entry) => !entry.dir).map((entry) => entry.name);
  assert.equal(names.length, 12);
  assert.equal(new Set(names).size, 12);
  await refuses(removeFile(as(), `${pack()}__muster`), 400, /generated register/);
  await removeFile(as(), file.id);
  assert.equal(item(await packView(as(), pack()), 'pf-challan').files.length, 1);
  await refuses(readFile(as(), file.id), 404);
});

test('two POs on the same day, a month split between them, and a register switched off', async () => {
  await deploy(as(), ids.po2, { employeeIds: ['102'], from: '2026-06-16', group: 'employee', wageType: 'monthly', skill: 'Skilled' });
  let view = await packView(as(), pack());
  const double = view.problems.find((entry) => entry.key.startsWith('double-'));
  assert.match(double.text, /Bina Rao .* TPSODL 67890/);
  await saveDeployment(as(), ids.bina, { to: '2026-06-15' });
  view = await packView(as(), pack());
  assert.ok(!view.problems.some((entry) => entry.key.startsWith('double-')));
  await packAction(as(), `${ids.po2}_2026-06`, { action: 'refresh' });
  const other = await packView(as(), `${ids.po2}_2026-06`);
  assert.equal(view.people[1].gross + other.people[0].gross, 14000, 'one payslip, shared');
  assert.equal(view.people[1].codes[15], '');
  assert.equal(other.people[0].codes[14], '');

  const { order } = await orderDetail(as(), ids.po2);
  await saveOrder(as(), { profile: order.profile.map((entry) => (entry.key === 'accidents' ? { ...entry, enabled: false } : entry)) }, ids.po2);
  await refuses(packAction(as(), `${ids.po2}_2026-06`, { action: 'generate', items: ['accidents'] }), 400, /not on this PO/);
  const made = (await packAction(as(), `${ids.po2}_2026-06`, { action: 'generate', items: null })).view;
  assert.equal(item(made, 'accidents'), undefined);
  assert.equal(made.pack.items.filter((entry) => entry.type === 'generated').length, 9);
  assert.ok(!globalThis.__bucket.files.has(`compliance/${ids.po2}/2026-06/accidents.xlsx`));
});

test('submitting locks the figures; reopening is recorded', async () => {
  const send = (body, rights) => packAction(as(rights), pack(), body);
  await send({ action: 'generate', items: null });
  const submit = { action: 'submit', date: '2026-07-10', reference: 'BAMS-1', remarks: '', accepted: false };
  await refuses(send(submit, { edit: true, generate: true }), 403);
  await refuses(send(submit), 409, /still open/);
  await refuses(send({ ...submit, accepted: true, date: '2026-07-11' }), 400, /future/);
  let { view } = await send({ ...submit, accepted: true });
  assert.equal(view.pack.status, 'submitted');
  const totals = view.totals;
  for (const body of [{ action: 'refresh' }, { action: 'generate', items: null }, { action: 'people', people: [{ employeeId: '101', paidDays: 1, otherAllow: null }] }]) await refuses(send(body), 409, /locked/);
  await refuses(saveUpload(as(), pack(), uploadRequest('pf-ecr', 'e.txt', 'x')), 409, /locked/);
  await refuses(removeDeployment(as(), ids.chandan), 409, /submitted pack/);
  // Later changes to the PO, a person or a deployment cannot reach what was submitted.
  await savePerson(as(), '103', { father: 'New Name' });
  await saveOrder(as(), { wageRates: [{ effectiveFrom: '2026-04-01', rates: { ...RATES, 'Un Skilled': 999 } }] }, ids.po1);
  view = await packView(as(), pack());
  assert.deepEqual(view.totals, totals);
  assert.ok(globalThis.__db.read('compliancePacks', pack()).totals.gross === totals.gross);
  ({ view } = await send({ action: 'verify', date: '2026-07-10', remarks: '' }));
  assert.equal(view.pack.status, 'verified');
  await refuses(send({ action: 'reopen', reason: 'Wrong rate' }, { edit: true, submit: true }), 403, /Reopen/);
  await refuses(send({ action: 'reopen', reason: ' ' }), 400);
  ({ view } = await send({ action: 'reopen', reason: 'Wrong rate' }));
  assert.equal(view.pack.status, 'draft');
  assert.match(view.history[0].detail, /BAMS-1.*Wrong rate/);
  assert.notEqual(view.totals.gross, totals.gross, 'open again: today’s rates');
});

test('the dashboard: due dates and what is waiting', async () => {
  const card = async (today) => (await dashboard(as(ALL, today), '2026-06')).cards.find((entry) => entry.orderId === ids.po1);
  assert.deepEqual([(await card('2026-07-05')).dueState, (await card('2026-07-10')).dueState, (await card('2026-07-16')).dueState], ['later', 'soon', 'overdue']);
  assert.equal((await card('2026-07-10')).due, '2026-07-15');
  assert.deepEqual((await dashboard(as(), '2026-03')).cards, [], 'before the POs began');
  await refuses(packView(as(), `${ids.po1}_2026-08`), 400, /not started/);
  await refuses(packView(as(), `${ids.po1}_2026-03`), 400, /does not cover/);
  await refuses(packView(as(), 'nonsense'), 404);
});

test('labour: added here, attendance marked by hand, pay worked out, and in every register', async () => {
  const { order } = await orderDetail(as(), ids.po1);
  const fields = Object.fromEntries(Object.entries(order).filter(([key]) => !/^(id|organizationId|created|updated)/.test(key)));
  const make = async (poNumber) => (await saveOrder(as(), { ...fields, poNumber, shortName: `Labour ${poNumber}`, wageRates: [{ effectiveFrom: '2026-04-01', rates: RATES }] })).order.id;
  const [one, two] = [await make('L1'), await make('L2')];
  const june = `${one}_2026-06`;
  const terms = { from: '2026-06-03', group: 'labour', wageType: 'daily', skill: 'Un Skilled', pf: true, esi: 'auto', salary: { basic: 0, da: 0, hra: 0, conv: 0, spl: 0 }, otherAllowance: 0, dayRate: 0 };
  const add = (name, over = {}, details = {}, labourNo = '', rights) => addLabour(as(rights), one, { labour: { name, labourNo, designation: 'Helper' }, details, terms: { ...terms, ...over } });

  await refuses(add('Ravi', {}, {}, '', { edit: true }), 403, /Manage Setup/);
  const ravi = await add('Ravi Das', {}, { father: 'K Das', sex: 'MALE', aadhaar: '1111 2222 3333' });
  assert.equal(ravi.labourNo, 'L-001');
  await refuses(add('Other', {}, { aadhaar: '111122223333' }), 409, /already on Ravi Das/);
  await refuses(add('Other', {}, {}, 'l-001'), 409, /already Ravi Das's number/);
  await refuses(add('Other', {}, {}, 'E101'), 409, /employee's number \(Anil Das\)/);
  const suna = await add('Suna Naik', { dayRate: 450, skill: 'Skilled' });
  const maya = await add('Maya Sahu', { wageType: 'monthly', salary: { basic: 9000, da: 0, hra: 3000, conv: 0, spl: 0 }, skill: '' });
  assert.deepEqual([suna.labourNo, maya.labourNo], ['L-002', 'L-003']);
  assert.ok(!db.read('employees', ravi.employeeId), 'nothing is written among the employees');

  await refuses(packAction(as(), june, { action: 'refresh' }), 400, /nothing to fetch/);
  let view = await packView(as(), june);
  assert.ok(!has(view, 'no-attendance') && !has(view, 'no-pay-fetch'), 'nothing is waited for from greytHR');
  assert.equal(view.problems.find((entry) => entry.key === 'unmarked').go, 'attendance');
  assert.deepEqual(view.people.map((row) => [row.name, row.byHand, row.onOrder.indexOf(true)]), [['Ravi Das', true, 2], ['Suna Naik', true, 2], ['Maya Sahu', true, 2]]);

  const month = Array.from({ length: 30 }, (_, at) => ((at + 1) % 7 === 0 ? 'WO' : 'P'));
  const marks = (employeeId, codes = month, first = 3) => ({ employeeId, days: Object.fromEntries(codes.map((code, at) => [at + 1, code]).filter(([day]) => day >= first)) });
  const send = (rows, today = '2026-07-10', rights) => packAction(as(rights, today), june, { action: 'attendance', rows });
  await refuses(send([marks(ravi.employeeId)], undefined, { generate: true }), 403);
  await refuses(send([marks(ravi.employeeId, [...month, 'P'])]), 400, /30 days/);
  await refuses(send([{ employeeId: ravi.employeeId, days: { 5: 'X' } }]), 400, /not valid/);
  await refuses(send([{ employeeId: ravi.employeeId, days: { 0: 'P' } }]), 400, /not valid/);
  await refuses(send([marks(ravi.employeeId, month, 1)]), 400, /not on this PO on 01 June/);
  await refuses(send([marks('102')]), 400, /not deployed/);
  await refuses(send([marks(ravi.employeeId)], '2026-06-20'), 400, /21 June 2026 has not come yet/);
  ({ view } = await send([marks(ravi.employeeId), marks(suna.employeeId), marks(maya.employeeId)]));
  // Two people with the month open, each saving one day: both stay.
  await send([{ employeeId: ravi.employeeId, days: { 10: 'A' } }]);
  ({ view } = await send([{ employeeId: ravi.employeeId, days: { 11: 'HD' } }]));
  assert.deepEqual(view.people[0].codes.slice(8, 12), ['P', 'A', 'HD', 'P']);
  ({ view } = await send([{ employeeId: ravi.employeeId, days: { 10: 'P', 11: 'P' } }]));
  const [first, second, third] = view.people;
  assert.deepEqual(first.codes.slice(0, 4), ['', '', 'P', 'P'], 'days before joining stay empty');
  assert.equal(first.paidDays, 24);
  assert.equal(first.gross, 24 * 472);
  assert.equal(second.gross, 24 * 450);
  assert.equal(third.gross, Math.round((9000 * 28) / 30) + Math.round((3000 * 28) / 30), 'monthly: weekly offs are paid');
  assert.deepEqual(view.problems.find((entry) => entry.key === 'under-minimum').names, ['Suna Naik']);
  assert.ok(!has(view, 'unmarked') && !has(view, 'unpaid'));
  assert.ok(!JSON.stringify(view).includes('111122223333'));

  // The same person on the other PO: the days are marked there, and a day in both is pointed out.
  const list = await employeeList(as());
  assert.equal(list.nextLabourNo, 'L-004');
  assert.equal(list.employees.find((entry) => entry.id === suna.employeeId).labour, true);
  await deploy(as(), two, { employeeIds: [suna.employeeId, '104'], from: '2026-06-25', group: 'employee', wageType: 'monthly', skill: '' });
  const other = (await orderDetail(as(), two)).deployments;
  assert.deepEqual([other[0].dayRate, other[0].wageType, other[0].skill, other[0].group, other[0].labour], [450, 'daily', 'Skilled', 'labour', true], 'on the terms they had');
  assert.ok(!(await packView(as(), june)).problems.some((entry) => entry.key.startsWith('double-')), 'not marked there yet');
  await packAction(as(), `${two}_2026-06`, { action: 'attendance', rows: [marks(suna.employeeId, month, 25)] });
  assert.deepEqual((await packView(as(), june)).problems.find((entry) => entry.key.startsWith('double-')).names, ['25-06', '26-06', '27-06', '29-06', '30-06']);

  // An employee whose attendance is marked here, and who is paid by greytHR.
  await refuses(packAction(as(), `${two}_2026-06`, { action: 'attendance', rows: [marks('104', month, 25)] }), 400, /comes from greytHR/);
  await saveDeployment(as(), other[1].id, { attendance: 'manual' });
  view = (await packAction(as(), `${two}_2026-06`, { action: 'attendance', rows: [marks('104', month, 25)] })).view;
  assert.equal(view.people[1].present, 5);
  await saveDeployment(as(), other[0].id, { attendance: 'greythr', paySource: 'greythr' });
  assert.equal((await orderDetail(as(), two)).deployments[0].attendance, 'manual', 'a labourer is never waited for from greytHR');

  // Their own details, and the registers.
  await refuses(savePerson(as(), '101', { labour: { name: 'X', labourNo: 'X', designation: '' } }), 400, /come from greytHR/);
  await refuses(savePerson(as(), suna.employeeId, { aadhaar: '111122223333' }), 409, /already on Ravi Das/);
  await savePerson(as(), suna.employeeId, { labour: { name: 'Suna Kumar Naik', labourNo: 'T-9', designation: 'Rigger' }, aadhaar: '444455556666' });
  const { person } = await personDetail(as(), suna.employeeId, false);
  assert.deepEqual([person.name, person.employeeNo, person.value.aadhaar, person.labour], ['Suna Kumar Naik', 'T-9', '•••• •••• 6666', true]);
  await packAction(as(), june, { action: 'generate', items: null });
  const book = new ExcelJS.Workbook();
  await book.xlsx.load(globalThis.__bucket.files.get(`compliance/${one}/2026-06/muster.xlsx`).bytes);
  const sheet = book.getWorksheet('McW');
  assert.deepEqual([sheet.getCell('B8').value, sheet.getCell('B9').value], ['Ravi Das', 'Suna Kumar Naik']);
  await packAction(as(), june, { action: 'submit', date: '2026-07-10', reference: '', remarks: '', accepted: true });
  await refuses(send([marks(ravi.employeeId)]), 409, /locked/);
  assert.equal((await packView(as(), june)).people[0].gross, 24 * 472, 'the submitted copy reads the same');

  // Removed as a mistake: the identity numbers go with the last PO they were on, and not before.
  const mistake = await add('Wrong Person', {}, { aadhaar: '777788889999' }).then((done) => done, () => null);
  await refuses(removeDeployment(as(), ravi.deploymentId), 409, /submitted pack/);
  await packAction(as(), june, { action: 'reopen', reason: 'Test' });
  await removeDeployment(as(), mistake.deploymentId);
  assert.equal(db.read('compliancePeople', mistake.employeeId), undefined);
  await removeDeployment(as(), other[0].id);
  assert.ok(db.read('compliancePeople', suna.employeeId), 'still on the first PO');
});

test('a payslip shared with a PO that is marked by hand waits for those days', async () => {
  // Bina: greytHR attendance on the first PO to the 15th, marked by hand on the second from the 16th.
  const second = (await orderDetail(as(), ids.po2)).deployments.find((entry) => entry.employeeId === '102');
  const problem = (view) => view.problems.find((entry) => entry.key.startsWith('split-'));
  assert.equal(problem(await packView(as(), pack())), undefined);
  await saveDeployment(as(), second.id, { attendance: 'manual' });
  let first = await packView(as(), pack());
  assert.match(problem(first).text, /Bina Rao's payslip is shared with TPSODL 67890, where 15 days are not marked yet/);
  await packAction(as(), pack(), { action: 'generate', items: null });
  await refuses(packAction(as(), pack(), { action: 'submit', date: '2026-07-10', reference: '', remarks: '', accepted: true }), 409, /payslip is shared/);
  // Absent for ten of the days: the shares follow what was marked, and still make up one payslip.
  const days = Object.fromEntries(Array.from({ length: 15 }, (_, at) => [at + 16, at < 10 ? 'A' : 'P']));
  const other = (await packAction(as(), `${ids.po2}_2026-06`, { action: 'attendance', rows: [{ employeeId: '102', days }] })).view;
  first = await packView(as(), pack());
  assert.equal(problem(first), undefined);
  const gross = [first, other].map((view) => view.people.find((row) => row.id === '102').gross);
  assert.equal(gross[0] + gross[1], 14000);
  assert.equal(gross[0], 10500, '15 of the 20 paid days');
  assert.equal(problem(other), undefined);
});

test('every path in the table is reachable, and no other', () => {
  for (const key of Object.keys(COMPLIANCE_ROUTES)) { const [method, path] = key.split(' '); assert.equal(findRoute(method, path.replace(':id', 'abc_2026-06').split('/')).handler, COMPLIANCE_ROUTES[key], key); }
  for (const path of ['files/../x', 'packs/a b', 'nothing', 'packs/x/y/z']) assert.equal(findRoute('GET', path.split('/')), null, path);
});
