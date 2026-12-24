import assert from 'node:assert/strict';
import test from 'node:test';

const {
  overduePurchaseOrders,
  poBudgetByScope,
  poBudgetByVendor,
  poBudgetLines,
  poBudgetTotals,
  poLineCount,
  poReportSheets,
  poValueByMonth,
  poValueByStatus,
} = await import('../src/lib/project-management-po-reports.ts');

const TODAY = '2026-12-23';

const boq = new Map([
  ['B1', { id: 'B1', 'BOQ SL No': '1.1', Description: 'Conductor', Unit: 'Km', 'Scope 1': 'Line', 'Budget Price': 100 }],
  ['B2', { id: 'B2', 'BOQ SL No': '1.2', Description: 'Insulator', Unit: 'Nos', 'Budget Price': '1,000' }],
  ['B3', { id: 'B3', 'BOQ SL No': '1.3', Description: 'No budget price' }],
]);

const order = (id, patch = {}) => ({
  id,
  poNumber: `PO-${id}`,
  poDate: '2026-12-01',
  vendorId: 'v1',
  vendorName: 'Alpha',
  items: [],
  totalAmount: 0,
  status: 'Issued',
  ...patch,
});

const line = (boqItemId, qty, amount) => ({ boqItemId, description: '', unit: '', qty, rate: 0, amount });

const orders = [
  order('1', { items: [line('B1', 10, 900), line('B2', 2, 2500), line('B3', 1, 5), line('', 1, 7)], totalAmount: 3412 }),
  order('2', { vendorName: 'ALPHA LTD', items: [line('B1', 5, 400)], totalAmount: 400, poDate: '2026-09-15', endDate: '2026-12-01' }),
  order('3', { status: 'Cancelled', items: [line('B1', 100, 1)], totalAmount: 1, endDate: '2026-01-01' }),
];

test('only standing lines with a budget price are compared, and each keeps its own id', () => {
  const lines = poBudgetLines(orders, boq);
  assert.deepEqual(lines.map((entry) => entry.id), ['1:0', '1:1', '2:0']);
  assert.deepEqual(lines.map((entry) => entry.variance), [100, -500, 100]);
  assert.equal(lines[0].description, 'Conductor');
  assert.equal(lines[1].scope, 'Ungrouped');
  assert.equal(poLineCount(orders), 5);
});

test('the totals and the percentage are against the budget, and nothing divides by zero', () => {
  assert.deepEqual(poBudgetTotals(poBudgetLines(orders, boq)), {
    budget: 3500,
    purchase: 3800,
    variance: -300,
    variancePercent: -8.6,
  });
  assert.equal(poBudgetTotals([]).variancePercent, 0);
});

test('a vendor is one vendor whatever its name was when the order was raised', () => {
  const lines = poBudgetLines(orders, boq);
  assert.deepEqual(poBudgetByVendor(lines), [{ key: 'v1', label: 'Alpha', budget: 3500, purchase: 3800, percentUsed: 109 }]);
  assert.deepEqual(poBudgetByScope(lines).map((group) => [group.label, group.percentUsed]), [['Ungrouped', 125], ['Line', 87]]);
});

test('months without an order are kept, cancelled orders and bad dates are not', () => {
  const months = poValueByMonth([...orders, order('4', { poDate: '2026-13-01', totalAmount: 9 }), order('5', { poDate: '', totalAmount: 9 })]);
  assert.deepEqual(months.map((entry) => [entry.month, entry.label, entry.amount, entry.count]), [
    ['2026-09', 'Sep 26', 400, 1],
    ['2026-10', 'Oct 26', 0, 0],
    ['2026-11', 'Nov 26', 0, 0],
    ['2026-12', 'Dec 26', 3412, 1],
  ]);
  assert.deepEqual(poValueByMonth([]), []);
  // One mistyped year does not stretch the chart back to it.
  assert.equal(poValueByMonth([order('6', { poDate: '1926-12-01' }), order('7')]).length, 36);
});

test('a year turns over from December to January', () => {
  const months = poValueByMonth([order('1', { poDate: '2025-12-31' }), order('2', { poDate: '2026-01-01' })]);
  assert.deepEqual(months.map((entry) => entry.month), ['2025-12', '2026-01']);
});

test('the split by status is the one place a cancelled order counts', () => {
  assert.deepEqual(poValueByStatus(orders), [
    { name: 'Issued', value: 3812, count: 2 },
    { name: 'Cancelled', value: 1, count: 1 },
  ]);
});

test('the workbook has the lines behind every figure', () => {
  const lines = poBudgetLines(orders, boq);
  const sheets = poReportSheets(orders, lines, TODAY);
  assert.deepEqual(sheets.map((sheet) => [sheet.name, sheet.rows.length]), [
    ['Against budget', 3],
    ['By vendor', 1],
    ['By scope', 2],
    ['By month', 4],
    ['Overdue', 1],
  ]);
  assert.equal(sheets[4].rows[0].days, 22);
  assert.deepEqual(overduePurchaseOrders(orders, TODAY).map((po) => po.id), ['2']);
  for (const sheet of sheets) {
    const keys = new Set(sheet.columns.map((column) => column.key));
    for (const row of sheet.rows) for (const key of Object.keys(row)) assert.ok(keys.has(key), `${sheet.name}: ${key}`);
  }
});
