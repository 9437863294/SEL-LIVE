import test from 'node:test';
import assert from 'node:assert/strict';
import { buildIcs, escapeIcsText, foldIcsLine } from '../src/components/recurring-payments/calendar/ics.ts';
import { addMonthsTo, daysOf, figuresOf, spanOf, stepSpan, toneOf, weeksOf } from '../src/components/recurring-payments/calendar/calendar-model.ts';
import { NO_SCOPE, formatSpan, itemFromCycle, itemFromPayment, matchesScope, scopeFromQuery, weekStartOf } from '../src/components/recurring-payments/route-reports/due-items.ts';
import { buildForecast, horizonPeriods, monthPeriods, splitForecast, weekPeriods } from '../src/components/recurring-payments/route-reports/forecast.ts';

const today = '2026-12-25'; // a Friday
const payment = (over = {}) => ({
  id: 'x', masterId: 'm1', cycleKey: 'k', title: 'Office rent', vendorName: 'Sample Estates', category: 'Rent', projectId: 'p1', projectName: 'Old name',
  dueDate: '2026-12-28', expectedAmount: 1000, paidAmount: 0, status: 'Awaiting Bill', amountType: 'Fixed', ...over,
});
const raised = (over) => itemFromPayment(payment(over));
const cycle = (over = {}) => itemFromCycle({ id: 'm1_2027-01', masterId: 'm1', title: 'Office rent', cycleLabel: 'Jan 2027', vendorName: 'Sample Estates', category: 'Rent', amountType: 'Fixed', amount: 700, dueDate: '2027-01-05', ...over });

test('calendar text is escaped, and lines fold at 75 bytes without cutting a character', () => {
  assert.equal(escapeIcsText('Rent, Hall; A\\B\nLine'), 'Rent\\, Hall\\; A\\\\B\\nLine');
  const line = `SUMMARY:${'₹1,000 — Rent '.repeat(12)}`;
  const folded = foldIcsLine(line).split('\r\n');
  assert.ok(folded.length > 1);
  for (const part of folded) assert.ok(Buffer.byteLength(part, 'utf8') <= 75);
  assert.ok(folded.slice(1).every((part) => part.startsWith(' ')));
  assert.equal(folded.map((part, index) => (index ? part.slice(1) : part)).join(''), line);
});

test('an exported payment is an all-day event that ends the next day', () => {
  const text = buildIcs('Payments', [{ uid: 'a@x', date: '2026-12-31', summary: 'Rent', tentative: true }], new Date('2026-12-25T06:30:00Z'));
  assert.match(text, /DTSTART;VALUE=DATE:20261231\r\nDTEND;VALUE=DATE:20270101\r\n/);
  assert.match(text, /DTSTAMP:20261225T063000Z\r\n/);
  assert.match(text, /STATUS:TENTATIVE\r\n/);
  assert.ok(text.endsWith('END:VCALENDAR\r\n'));
  assert.ok(!/[^\r]\n/.test(text));
});

test('weeks start on Sunday and spans step by month and week', () => {
  assert.equal(weekStartOf(today), '2026-12-20');
  assert.equal(weekStartOf('2026-12-20'), '2026-12-20');
  assert.deepEqual([spanOf('month', '2027-02-10').from, spanOf('month', '2027-02-10').to], ['2027-02-01', '2027-02-28']);
  assert.deepEqual([spanOf('week', today).from, spanOf('week', today).to], ['2026-12-20', '2026-12-26']);
  // From the 31st, the next month is January, not a skipped one.
  assert.equal(stepSpan('month', '2027-01-31', 1), '2027-02-01');
  assert.equal(addMonthsTo('2027-01-15', -1), '2026-12-01');
  const weeks = weeksOf(spanOf('month', today));
  assert.equal(weeks.length, 5);
  assert.deepEqual(weeks[0].slice(0, 3), [null, null, '2026-12-01']);
  assert.equal(weeks.flat().filter(Boolean).length, 31);
  assert.equal(formatSpan('2027-01-03', '2027-01-09'), '3–9 Jan');
});

test('the calendar figures leave voided payments out and keep planned ones apart', () => {
  const items = [
    raised({ id: 'a', dueDate: '2026-12-03', status: 'Overdue', billAmount: 1500, settledAmount: 500, paidAmount: 500 }),
    raised({ id: 'b', dueDate: '2026-12-03', status: 'Closed', billAmount: 900, settledAmount: 900, paidAmount: 850 }),
    raised({ id: 'c', dueDate: '2026-12-28', status: 'Cancelled', expectedAmount: 99999 }),
    cycle({ dueDate: '2026-12-30' }),
  ];
  const figures = figuresOf(items);
  assert.deepEqual(figures.toPay, { amount: 1000, count: 1 });
  assert.deepEqual(figures.overdue, { amount: 1000, count: 1 });
  assert.deepEqual(figures.paid, { amount: 1350, count: 2 });
  assert.deepEqual(figures.planned, { amount: 700, count: 1 });
  assert.equal(figures.busiest.date, '2026-12-03');
  assert.equal(figures.busiest.total, 2400);
  assert.equal(daysOf(items)[0].items[0].id, 'a');
  assert.equal(toneOf({ status: 'Waived' }), 'voided');
});

test('filters accept an id or a name, and find a renamed project', () => {
  const lookups = { projects: [{ id: 'p1', name: 'New name' }], departments: [], people: [{ id: 'u1', name: 'Asha' }] };
  const matches = (over, query) => matchesScope(raised(over), scopeFromQuery(new URLSearchParams(query)), lookups);
  assert.ok(matches({}, 'project=p1'));
  assert.ok(matches({}, 'project=New+name'));
  assert.ok(matches({}, 'project=Old+name'));
  assert.ok(matches({ projectId: '', projectName: 'New name' }, 'project=p1'));
  assert.ok(!matches({}, 'project=p2'));
  assert.ok(matches({ projectId: '', projectName: '' }, 'project=Not+recorded'));
  assert.ok(!matches({}, 'project=Not+recorded'));
  assert.ok(matches({ assignedTo: 'u1' }, 'owner=u1') && !matches({}, 'owner=u1'));
  assert.ok(matchesScope(raised(), { ...NO_SCOPE, search: 'estates', min: '1000', max: '1000' }, lookups));
  assert.ok(!matchesScope(raised(), { ...NO_SCOPE, min: '1001' }, lookups));
});

test('forecast periods join up and stop where asked', () => {
  const weeks = horizonPeriods('8w', today, { from: '', to: '' }).periods;
  assert.equal(weeks.length, 8);
  assert.deepEqual([weeks[0].from, weeks[0].to, weeks[1].from, weeks[7].to], [today, '2026-12-26', '2026-12-27', '2027-02-13']);
  const months = horizonPeriods('3m', today, { from: '', to: '' }).periods;
  assert.deepEqual(months.map((month) => [month.from, month.to]), [[today, '2026-12-31'], ['2027-01-01', '2027-01-31'], ['2027-02-01', '2027-02-28']]);
  assert.equal(months[1].label, 'January 2027');
  assert.equal(monthPeriods('2027-01-01', '2026-12-31').length, 0);
  assert.equal(weekPeriods('2027-01-02', '2027-01-03').length, 2);
  // Dates in the past are the opening lines' business, not the forecast's.
  assert.equal(horizonPeriods('custom', today, { from: '2026-01-01', to: '2027-01-10' }).periods[0].from, today);
});

test('the forecast opens with what is past due, tells the amounts apart and finds the shortfall', () => {
  const items = [
    raised({ id: 'late', dueDate: '2026-12-01', status: 'Overdue', billAmount: 400 }),
    raised({ id: 'grace', dueDate: '2026-12-24', status: 'Pending Approval', billAmount: 100 }),
    raised({ id: 'bill', dueDate: '2026-12-28', status: 'Pending Approval', billAmount: 1200, settledAmount: 200 }),
    raised({ id: 'variable', dueDate: '2027-01-02', amountType: 'Variable', expectedAmount: 300 }),
    raised({ id: 'done', dueDate: '2026-12-28', status: 'Closed', billAmount: 5000 }),
    cycle(),
  ];
  const { periods } = horizonPeriods('3m', today, { from: '', to: '' });
  const { lines, total, shortAt } = buildForecast(items, periods, today, 1600);
  assert.deepEqual(lines.map((line) => [line.kind, line.total]), [['overdue', 400], ['grace', 100], ['period', 1000], ['period', 1000], ['period', 0]]);
  const january = lines[3];
  assert.deepEqual([january.billed, january.fixed, january.estimated, january.notRaised, january.cumulative, january.left], [0, 700, 300, 700, 2500, -900]);
  assert.equal(total, 2500);
  assert.equal(shortAt.key, '2027-01');
  assert.equal(buildForecast(items, periods, today, null).shortAt, null);
  const split = splitForecast(lines, (item) => (item.planned ? 'Planned' : item.projectName || ''));
  assert.deepEqual(split.map((row) => [row.name, row.total]), [['Old name', 1800], ['Planned', 700]]);
  assert.deepEqual(split[0].amounts, [400, 100, 1000, 300, 0]);
});
