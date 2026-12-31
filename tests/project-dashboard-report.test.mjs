/** The Project Dashboard's Excel and PDF: the figures of the page, typed, escaped, and nothing closed shown as a zero. */

import assert from 'node:assert/strict';
import { test } from 'node:test';

import ExcelJS from 'exceljs';

import { contractWorth, projectReturn } from '../src/lib/project-dashboard/figures.ts';
import { DEFAULT_ROI_RULES, roiStatement } from '../src/lib/project-dashboard/roi.ts';
import { projectReport, reportName } from '../src/lib/project-dashboard/report.ts';
import { niceTop, printedReport } from '../src/lib/project-dashboard/report-print.ts';
import { reportSheets } from '../src/lib/project-dashboard/report-sheets.ts';
import { buildWorkbookBuffer } from '../src/lib/report-excel.ts';

const TODAY = '2026-12-31';
const on = (figures, leftOut = 0) => ({ state: 'shown', figures, leftOut });
const no = (needs) => ({ state: 'closed', needs });
const next = (date, days, what) => ({ date, days, what });

/** ₹1,000 paid from Cash Credit on 1 December and the rest from elsewhere; nothing received until today. */
const roi = (rules = {}, over = {}) => {
  const its = { ...DEFAULT_ROI_RULES, counts: 'cc', rateFrom: 'own', rates: [{ from: '', pct: 1 }], ...rules };
  const statement = roiStatement({ receipts: [{ date: TODAY, amount: 1590, isToCc: false, isCash: true }], payments: [{ date: '2026-12-01', amount: 1000, from: { cc: 'a' } }, { date: '2026-11-01', amount: 1000, from: 'other' }], accounts: [{ id: 'a', name: 'SBI CC', rates: [] }] }, its, TODAY);
  return { roi: on({ statement, toCome: { toReceive: 0, retention: 0, toPay: 0 }, ifs: { settled: { pct: statement.roiAfter, left: statement.after, aDay: 0 }, received: null, released: null, paid: null }, rules: its, isOwn: false, onDashboard: true, columns: {}, ...over }) };
};
const sections = () => ({
  roi: roi({ charge: false }),
  overview: {
    project: { id: 'p1', name: 'BOUDH <b>& PHULBANI', code: 'BP-01', site: 'Phulbani', status: 'Active' }, mappingId: 'm1',
    contract: on({ client: 'OPTCL', value: 5000000, starts: '2025-01-01', ends: '2027-04-06', daysLeft: 96, status: 'Active', manager: 'S. K. Mohanty' }), controls: no('Project Management › Project Controls'),
  },
  scopes: {
    closed: [], boq: on({ value: 11050, other: 50, unpriced: 0 }),
    scopes: [
      { key: 'supply', lines: 1, total: 1000, done: 250, left: 750, donePct: 25, agreed: 0, agreedPct: 0, ordered: 600, orderedPct: 60, aheadPoints: null },
      { key: 'civil', lines: 1, total: 10000, done: 4000, left: 6000, donePct: 40, agreed: 1000, agreedPct: 10, ordered: null, orderedPct: null, aheadPoints: -7.5 },
    ],
  },
  billing: {
    billing: on({
      billed: 1770, taxable: 1500, received: 1590, outstanding: 180, overdue: 180, retentionHeld: 30, retentionOverdue: 0, awaitingCertification: 1, unraised: { count: 0, net: 0 }, collectedThisMonth: 590,
      months: [{ month: '2026-12', billed: 1770, received: 1590 }], categories: [{ key: 'civil', label: 'Civil', amount: 1770 }], ageing: [{ label: '0-30 days', amount: 0, count: 0 }, { label: '31–60', amount: 180, count: 1 }], ageingBasis: 'due',
    }),
  },
  spend: { spend: on({ paid: 2000, paidThisMonth: 1000, waiting: 40, waitingCount: 1, heads: [{ label: 'Material', count: 1, amount: 1980 }, { label: 'Fuel', count: 1, amount: 20 }], months: [{ month: '2026-12', paid: 1000 }, { month: '2026-11', paid: 1000 }] }), site: on({ received: 500, spent: 465, balance: 35, lastSpent: '2026-12-28' }) },
  orders: { orders: on({ count: 1, value: 600, received: 150, late: 1, drafts: 0 }), workOrders: on({ count: 0, value: 0, billed: 0, balance: 0 }), bills: no('Subcontractors Management › Billing') },
  guarantees: { guarantees: on({ running: 1, amount: 400000, margin: 40000, fdMargin: 0, expired: 0, soon: 1, next: next('2027-01-10', 10, 'Performance'), purposes: [], requests: 0, requested: 0 }, 2), credits: on({ running: 0, amount: 0, outstanding: 0, overdue: 0, overdueAmount: 0, next: null }) },
  insurance: { policies: on({ inForce: 1, sumInsured: 9000000, premium: 45000, expired: 0, soon: 0, next: next('2027-07-19', 200, 'Marine') }), licences: on({ inForce: 0, expired: 0, toRenew: 0, next: null }) },
  vehicles: { vehicles: on({ total: 3, active: 2, maintenance: 1, onTrip: 0, types: [{ label: 'Pickup', count: 3, amount: 0 }] }), papers: on({ expired: 1, soon: 0, missing: 1, insured: 2, uninsured: 1 }), trips: on({ now: 0, month: 0, km: 0, cost: 0 }) },
  people: { staff: on({ working: 0, departments: [] }), match: 'none', labour: on({ date: '2026-12-30', people: 42 }), vacancies: on({ positions: 0, requirements: 0 }) },
});
const report = (over = {}) => projectReport({ ...sections(), ...over }, { name: 'BOUDH', code: null }, TODAY);
const of = (figures, label) => figures.find((figure) => figure.label === label);
const about = { letterheadHtml: '<header>SEL</header>', footerHtml: '', today: TODAY, takenOn: '31 Dec 2026, 9:00 am', by: 'Asha <x>' };

test('the strip: the figures of the page, in its order', () => {
  const { money } = report();
  assert.deepEqual(money.map((figure) => [figure.label, figure.value]), [['Contract value', 11050], ['Billed, with GST', 1770], ['Received', 1590], ['Outstanding', 180], ['Spent', 2000], ['Waiting to be paid', 40], ['ROI', -20.5], ['Work done', 38.6]]);
  assert.deepEqual([of(money, 'ROI').tone, of(money, 'ROI').kind], ['danger', 'percent']);
  assert.match(of(money, 'ROI').note, /410 received less spent$/);
});

test('ROI: received less spent against spent, and only where both are known in full', () => {
  const both = (received, paid, leftOut = 0) => {
    const it = projectReturn({ billing: on({ received }) }, { spend: on({ paid }, leftOut), site: no('x') }, null);
    return it && { net: it.net, roiPct: it.roiPct };
  };
  assert.deepEqual(both(1590, 2000), { net: -410, roiPct: -20.5 });
  assert.deepEqual(both(1250, 1000), { net: 250, roiPct: 25 });
  assert.deepEqual(both(0, 1000), { net: -1000, roiPct: -100 }, 'nothing received yet is all of it still out');
  assert.deepEqual(both(1000, 1000), { net: 0, roiPct: 0 });
  assert.deepEqual(both(0.3, 0.1), { net: 0.2, roiPct: 200 }, 'paise do not drift');
  assert.deepEqual(both(1590, 0), { net: 1590, roiPct: null }, 'nothing spent is not an endless return');
  assert.equal(both(1590, 2000, 1), null, 'a part of the spending would show a better return than there is');
  assert.equal(projectReturn({ billing: no('Bill Tracking › Dashboard') }, sections().spend, roi()), null);
  assert.equal(projectReturn(sections().billing, { ...sections().spend, spend: no('Daily Requisition › Reports') }, roi()), null);
  assert.equal(projectReturn(null, undefined, undefined), null);
});

test('ROI in the files: why it is not there, and the rupees behind it', () => {
  const { spend } = sections();
  const spent = (figures, leftOut) => report({ roi: { roi: no('Project Dashboard › ROI') }, spend: { ...spend, spend: on({ ...spend.spend.figures, ...figures }, leftOut) } });
  const roi = (whole) => of(whole.money, 'ROI');
  assert.deepEqual([roi(spent({ paid: 0 })).value, roi(spent({ paid: 0 })).note.startsWith('Nothing spent yet. '), of(spent({ paid: 0 }).moreMoney, 'Received less spent').value], [null, true, 1590]);
  assert.deepEqual([roi(spent({}, 3)).value, roi(spent({}, 3)).note, of(spent({}, 3).moreMoney, 'Received less spent')], [null, 'Not known in full', undefined]);
  assert.ok(printedReport(report(), about).includes('-20.5%'));
});

test('ROI after interest: on the page and in the files, with what was taken off', async () => {
  const { billing, spend } = sections();
  const back = projectReturn(billing, spend, roi());
  // 30 days of 31 on ₹1,000 at 1%: the receipt of the 31st pays it back that day.
  assert.deepEqual(back, { net: -419.68, roiPct: -21, measuredOn: 'what was spent', noReturn: 'Nothing spent yet', interest: 9.68, isBeforeInterest: false, isShort: false });
  const whole = report({ roi: roi() });
  assert.deepEqual([of(whole.money, 'ROI').value, of(whole.money, 'ROI').tone], [-21, 'danger']);
  assert.match(of(whole.money, 'ROI').note, /₹4(20|19\.68) after interest$/);
  assert.deepEqual(['Received less spent', 'Paid from CC accounts', 'Interest on CC money so far', 'Left after interest'].map((label) => of(whole.moreMoney, label).value), [-410, 1000, 9.68, -419.68]);
  assert.match(whole.roiNote, /less spent and the interest on the bank’s CC money in the project, as a percentage of what was spent/);
  assert.ok(printedReport(whole, about).includes('interest on the bank’s CC money'));
  assert.ok(reportSheets(whole, { on: TODAY, by: '' })[0].rows.some((row) => row.label === 'ROI' && /percentage of what was spent/.test(row.note)));
});

test('ROI without its interest says so: no right to it, not read, or set to show before interest here', () => {
  const { billing, spend } = sections();
  const closed = { roi: no('Project Dashboard › ROI') };
  for (const its of [closed, null, roi({}, { onDashboard: false })]) assert.deepEqual([projectReturn(billing, spend, its).roiPct, projectReturn(billing, spend, its).isBeforeInterest], [-20.5, true]);
  assert.equal(projectReturn(billing, spend, roi({ charge: false })).isBeforeInterest, false, 'switched off is nothing missing');
  const whole = report({ roi: closed });
  assert.match(of(whole.money, 'ROI').note, /before interest$/);
  assert.ok(whole.missing.some((line) => /Interest on CC money \(Project Dashboard › ROI\)/.test(line)));
  assert.match(report({ roi: undefined }).missing[0], /Could not be read.*ROI/);
});

test('a CC account with no rate is said, on the page and in the file', () => {
  const whole = report({ roi: roi({ rateFrom: 'bank' }) });
  assert.ok(whole.attention.some((line) => /No interest rate is recorded.*SBI CC/.test(line.title) && line.href === '/bank-balance/interest-rate'));
  assert.match(of(whole.moreMoney, 'Interest on CC money so far').note, /No interest rate is recorded.*SBI CC/);
});

test('the typed contract value stands in only where the BOQ is known to have none', () => {
  const { overview, scopes } = sections();
  assert.deepEqual([contractWorth(scopes, overview).value, contractWorth({ ...scopes, boq: on({ value: 0, other: 0, unpriced: 3 }) }, overview)], [11050, { value: 5000000, source: 'typed', other: 0, unpriced: 0 }]);
  assert.equal(contractWorth({ ...scopes, boq: no('Project Management › BOQ') }, overview).value, null, 'closed is not "none"');
  assert.equal(contractWorth(null, overview).value, null);
});

test('closed, failed and empty parts are named, and never a zero', () => {
  const whole = report({ billing: { billing: no('Bill Tracking › Dashboard') }, vehicles: undefined });
  assert.equal(of(whole.money, 'Received').value, null);
  assert.match(of(whole.money, 'Received').note, /Bill Tracking › Dashboard/);
  assert.deepEqual([of(whole.money, 'ROI').value, of(whole.money, 'ROI').note], [null, 'Takes both Received and Spent']);
  assert.equal(whole.modules.find((entry) => entry.title === 'Vehicles').without, 'failed');
  assert.equal(whole.modules.find((entry) => entry.title === 'Letters of credit').without, 'none');
  assert.match(whole.missing[0], /Could not be read.*Vehicles/);
  assert.match(whole.missing[1], /Billing \(Bill Tracking › Dashboard\).*Risks, quality and safety/);
  assert.match(whole.missing[2], /greytHR/);
  assert.ok(!whole.modules.some((entry) => entry.title === 'Employees'), 'not counted is not nobody');
  assert.deepEqual(whole.months.at(-1), { month: '2026-12', billed: null, received: null, spent: 1000 });
  assert.match(projectReport(sections(), { name: 'B', code: null }, TODAY, ['billing']).missing[0], /^Older figures.*Billing\.$/, 'a refresh that failed is said');
  const nothing = projectReport({}, { name: 'Boudh', code: 'B-1' }, TODAY);
  assert.deepEqual([nothing.project, nothing.attention, nothing.months, nothing.money.every((figure) => figure.value === null)], ['Boudh', null, [], true]);
});

test('Excel: real numbers, dates and percentages, in a file that opens', async () => {
  const sheets = reportSheets(report(), { on: TODAY, by: 'Asha' });
  assert.deepEqual(sheets.map((sheet) => sheet.name), ['Summary', 'Work status', 'Needs attention', 'Month by month', 'Spent by head', 'Billed by category', 'Outstanding by age']);
  const book = new ExcelJS.Workbook();
  await book.xlsx.load(await buildWorkbookBuffer(sheets));
  const rows = [];
  book.getWorksheet('Summary').eachRow((row) => rows.push({ section: row.getCell(1).value, label: row.getCell(2).value, value: row.getCell(3).value, format: row.getCell(3).numFmt, note: row.getCell(4).value }));
  const row = (label, section) => rows.find((entry) => entry.label === label && (!section || entry.section === section));
  assert.deepEqual([row('Contract value').value, row('Contract value').format], [11050, '#,##0.00']);
  assert.deepEqual([row('Work done').value, row('Work done').format], [0.386, '0.0%']);
  assert.deepEqual([row('ROI').value, row('ROI').format, row('Received less spent').value], [-0.205, '0.0%', -410]);
  assert.match(rows.find((entry) => entry.section === 'About this file' && entry.label === 'ROI').note, /percentage of what was spent/, 'the file says what the ROI is measured against');
  assert.deepEqual([row('Next expiry', 'Bank guarantees').value.toISOString().slice(0, 10), row('Next expiry', 'Bank guarantees').format], ['2027-01-10', 'dd-mmm-yyyy']);
  assert.equal(row('Running', 'Vehicles').format, '#,##0');
  assert.match(row('In guarantees').note, /Without 2 that are not open/);
  assert.equal(row('Not open', 'Subcontractor bills').note, 'It takes Subcontractors Management › Billing.');
  const heads = book.getWorksheet('Spent by head');
  assert.deepEqual([heads.getRow(4).getCell(1).value, heads.getRow(4).getCell(2).value], ['Total', 2000]);
  assert.equal(book.getWorksheet('Month by month').rowCount, 13);
});

test('a workbook without cell formats is written as before', async () => {
  const book = new ExcelJS.Workbook();
  await book.xlsx.load(await buildWorkbookBuffer([{ name: 'A', columns: [{ header: 'Amount', key: 'amount', numFmt: '0.00' }], rows: [{ amount: 5 }] }]));
  assert.deepEqual([book.getWorksheet('A').getCell('A2').value, book.getWorksheet('A').getCell('A2').numFmt], [5, '0.00']);
});

test('paper: names are escaped, zeros say nothing, and what is left out is said', () => {
  const html = printedReport(report(), about);
  assert.ok(html.includes('BOUDH &lt;b&gt;&amp; PHULBANI') && !html.includes('BOUDH <b>&') && html.includes('Asha &lt;x&gt;'));
  assert.ok(html.includes('<title>Project dashboard - BOUDH b & PHULBANI - 2026-12-31</title>'.replace('& P', '&amp; P')), 'the name the PDF is saved under');
  assert.ok(html.includes('Nothing recorded for this project: Letters of credit, Licences, Company-vehicle trips, Hiring, Subcontract work orders.'));
  assert.ok(html.includes('31–60 days') && !/\byou\b/.test(html), 'it is read by others than its maker');
  assert.ok(html.includes('7.5 points behind') && html.includes('Subcontractors Management › Billing'));
  assert.ok(!/undefined|NaN|\[object/.test(html));
  assert.ok(!/undefined|NaN|\[object/.test(printedReport(projectReport({}, { name: 'B', code: null }, TODAY), about)));
});

test('less common states say what the page says', () => {
  const { vehicles, insurance, scopes, guarantees } = sections();
  const of1 = (whole, title) => whole.modules.find((entry) => entry.title === title);
  // The other papers are in order, and the insurance is not open: that is not "nothing recorded".
  const papers = of1(report({ vehicles: { ...vehicles, papers: on({ expired: 0, soon: 0, missing: 0, insured: null, uninsured: null }, 2) } }), 'Vehicle papers');
  assert.deepEqual([papers.without, of(papers.figures, 'Vehicle insurance').value, papers.remark], [undefined, 'Not open', 'Without 2 that are not open']);
  const cover = of1(report({ insurance: { ...insurance, policies: on({ inForce: 1, sumInsured: 0, premium: 0, expired: 0, soon: 0, next: null }) } }), 'Insurance policies');
  assert.deepEqual([cover.figures[0].label, of(cover.figures, 'Premium').value, of(cover.figures, 'Sum insured').note], ['In force', null, 'Not recorded']);
  const unpriced = report({ scopes: { ...scopes, closed: ['Erection'], scopes: [{ ...scopes.scopes[0], total: 0, done: 0, left: 0, donePct: null }, scopes.scopes[1]] } });
  const work = reportSheets(unpriced, { on: TODAY, by: '' }).find((sheet) => sheet.name === 'Work status').rows;
  assert.deepEqual([work[0].total, work.at(-1).note], [undefined, 'Without Erection']);
  assert.match(work[0].note, /no price/);
  assert.match(printedReport(unpriced, about), /no price, so progress/);
  assert.match(projectReport({ scopes: { ...scopes, boq: on({ value: 0, other: 0, unpriced: 1 }) } }, { name: 'B', code: null }, TODAY).money[0].note, /could not be read/);
  assert.match(report({ orders: undefined }).missing[0], /Purchase orders; Subcontract work orders; Subcontractor bills/);
  assert.match(of(of1(report({ guarantees: { ...guarantees, guarantees: on({ ...guarantees.guarantees.figures, purposes: [{ label: 'Performance', count: 1, amount: 400000 }] }) } }), 'Bank guarantees').figures, 'By purpose').value, /Performance ₹4 L/);
});

test('a month below zero keeps its bar inside the chart', () => {
  const { billing } = sections();
  billing.billing.figures.months = [{ month: '2026-12', billed: -900, received: 100 }];
  const html = printedReport(report({ billing }), about);
  for (const [, y, height] of html.matchAll(/<rect x="[\d.]+" y="([-\d.]+)" width="[\d.]+" height="([\d.]+)"/g)) assert.ok(Number(y) >= 0 && Number(y) + Number(height) <= 190, `${y} + ${height}`);
  assert.deepEqual([niceTop(0), niceTop(1.2), niceTop(77), niceTop(1000)], [1, 1.5, 80, 1000]);
});

test('the file name holds nothing Windows refuses', () => {
  assert.equal(reportName('132/33 kV: "Boudh"', TODAY), 'Project dashboard - 132 33 kV Boudh - 2026-12-31');
});
