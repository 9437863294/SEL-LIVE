// Who may have a bill read, and what reaches Claude. Run with --import ./tests/helpers/server-module-hooks.mjs.
import test, { beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { FakeFirestore } from './helpers/fake-firestore.mjs';

process.env.ANTHROPIC_API_KEY = 'test-key';
const reads = [];
const bill = { isBill: true, vendorName: 'Sample Telecom', vendorGstin: '', buyerGstin: '', billNumber: 'T-9', accountNumber: '', hsnSac: '', description: 'Mobile plan', subHead: 'telephone', billDate: '2026-12-05', dueDate: '', periodStart: '', periodEnd: '', totalAmount: '2360', taxableAmount: '2000', gstAmount: '360', arrears: '', gstRate: '18', gstType: 'cgst-sgst', reverseCharge: false, unclear: [] };
globalThis.fetch = async (url, init) => {
  assert.match(String(url), /^https:\/\/api\.anthropic\.com\/v1\/messages/);
  reads.push(JSON.parse(init.body));
  return new Response(JSON.stringify({ id: 'msg_1', type: 'message', role: 'assistant', model: 'claude-opus-5-6', content: [{ type: 'text', text: JSON.stringify(bill) }], stop_reason: 'end_turn', stop_sequence: null, usage: { input_tokens: 1, output_tokens: 1 } }), { status: 200, headers: { 'content-type': 'application/json' } });
};
const rp = await import('../src/app/api/recurring-payments/bill-scan/route.ts');
const expenses = await import('../src/app/api/expenses/bill-scan/route.ts');

const person = (over = {}) => ({ userId: 'u1', userName: 'Asha Sample', userEmail: null, organizationId: 'default', roleNames: [], access: { permissions: {} }, ...over });
const upload = (fields, bytes = '%PDF-1.7 sample', name = 'bill.pdf', type = 'application/pdf') => {
  const form = new FormData();
  for (const [key, value] of Object.entries(fields)) form.append(key, value);
  if (bytes !== null) form.append('file', new Blob([bytes], { type }), name);
  return new Request('http://localhost/api', { method: 'POST', body: form });
};
const send = async (route, request) => { const response = await route.POST(request); return { status: response.status, body: await response.json() }; };
const at = (path) => globalThis.__db.collection(path.split('/')[0]).doc(path.split('/')[1]);
const put = (path, data) => at(path).set(data);

beforeEach(async () => {
  reads.length = 0;
  globalThis.__logs = [];
  globalThis.__db = new FakeFirestore();
  globalThis.__authenticate = async () => person();
  await put('paymentObligations/p1', { organizationId: 'default', title: 'Mobile plan — Dec 2026', assignees: ['u1'] });
  await put('departments/hr', { name: 'HR' });
  await put('departments/pur', { name: 'Purchase' });
  await put('subAccountHeads/s1', { name: 'Telephone', headId: 'h1' });
});

test('whoever holds the payment may have its bill read; the bill is sent as a document and nothing is stored', async () => {
  const { status, body } = await send(rp, upload({ paymentId: 'p1' }));
  assert.equal(status, 200, JSON.stringify(body));
  assert.equal(body.scan.totalAmount, 2360);
  assert.equal(body.scan.subHead, '', 'no list was given, so no sub-head is taken');
  assert.equal(reads.length, 1);
  assert.equal(reads[0].messages[0].content[0].type, 'document');
  assert.equal(reads[0].output_config.format.type, 'json_schema');
  assert.deepEqual((await at('paymentObligations/p1').get()).data().assignees, ['u1']);
  const [log] = globalThis.__logs;
  assert.equal(log.action, 'Bill Read by AI');
  assert.doesNotMatch(JSON.stringify(log), /T-9|2360|Sample Telecom/, 'the log carries nothing off the bill');
});

test('nobody else may, nor for a payment that is gone, nor when it is switched off', async () => {
  globalThis.__authenticate = async () => person({ userId: 'u2' });
  assert.equal((await send(rp, upload({ paymentId: 'p1' }))).status, 403);
  globalThis.__authenticate = async () => person();
  assert.equal((await send(rp, upload({ paymentId: 'nope' }))).status, 403);
  assert.equal((await send(rp, upload({ paymentId: 'a/b' }))).status, 400);
  await put('recurringPaymentSettings/default', { controls: { billScanning: false } });
  const off = await send(rp, upload({ paymentId: 'p1' }));
  assert.equal(off.status, 403);
  assert.match(off.body.error, /switched off/);
  assert.equal(reads.length, 0, 'nothing was sent to Claude');
});

test('a file that is not what it says is refused before it is sent', async () => {
  assert.equal((await send(rp, upload({ paymentId: 'p1' }, 'MZ program'))).status, 422);
  assert.equal((await send(rp, upload({ paymentId: 'p1' }, 'hello', 'bill.txt', 'text/plain'))).status, 422);
  assert.equal((await send(rp, upload({ paymentId: 'p1' }, null))).status, 400);
  assert.equal(reads.length, 0);
});

test('Expenses reads a bill only for somebody who may raise a request there', async () => {
  assert.equal((await send(expenses, upload({}))).status, 403, 'no right in any department');
  globalThis.__authenticate = async () => person({ access: { permissions: { 'Expenses.Departments.hr': ['Create'] } } });
  assert.equal((await send(expenses, upload({ departmentId: 'pur' }))).status, 403, 'not in that department');
  assert.equal((await send(expenses, upload({}))).status, 200, 'before a department is chosen, any one will do');
  reads.length = 0;
  const { status, body } = await send(expenses, upload({ departmentId: 'hr' }));
  assert.equal(status, 200, JSON.stringify(body));
  assert.equal(body.scan.subHead, 'Telephone', 'the list on record, in its own spelling');
  assert.match(reads[0].messages[0].content[1].text, /Sub-heads of account: Telephone/);
  await put('expensesSettings/module-config', { data: { billScanning: false } });
  assert.equal((await send(expenses, upload({ departmentId: 'hr' }))).status, 403);
});

test('each says whether the server can read bills', async () => {
  for (const route of [rp, expenses]) assert.deepEqual(await (await route.GET(new Request('http://localhost/api'))).json(), { configured: true });
  const key = process.env.ANTHROPIC_API_KEY;
  process.env.ANTHROPIC_API_KEY = '';
  assert.deepEqual(await (await rp.GET(new Request('http://localhost/api'))).json(), { configured: false });
  process.env.ANTHROPIC_API_KEY = key;
});
