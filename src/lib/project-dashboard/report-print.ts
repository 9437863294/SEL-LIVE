/**
 * The Project Dashboard on paper: a document of its own on the company's letterhead, for the print
 * window, where "Save as PDF" makes the file. A4 upright. Widths are shares of the page, because the
 * print window may be set to another size than the one asked for.
 *
 * Pure: text in, HTML out. Every value is escaped; the letterhead and the footer arrive as HTML from
 * the company profile, which escapes its own.
 */

import { formatINR, formatINRCompact } from '../bill-tracking/money.ts';
import { escapeHtml } from '../print-table-report.ts';
import { dayText, type MoneyMonth } from './attention.ts';
import { foldLines } from './figures.ts';
import { reportName, type ProjectReport, type ReportFigure, type ReportModule } from './report.ts';

export interface PrintedBy {
  letterheadHtml: string;
  footerHtml: string;
  /** 'YYYY-MM-DD' */
  today: string;
  /** When the figures were read, in words: the day and the time. */
  takenOn: string;
  by: string;
}

/** Rows of a ranked list on paper; the rest is added together. The whole list is in the Excel file. */
const RANKED = 8;
const COLOUR = { billed: '#2a78d6', received: '#1baf7a', spent: '#eb6834' } as const;
const SCOPE = { supply: ['Supply', 'received at site', 'accepted by the client'], civil: ['Civil', 'work done', 'certified by the client'], erection: ['Erection', 'work done', 'certified by the client'] } as const;

const hard = (text: string): string => escapeHtml(text).replace(/ /g, '&nbsp;');
const short = (value: number): string => hard(formatINRCompact(value));
const percent = (value: number | null): string => (value === null ? '—' : `${value.toFixed(1)}%`);

function valueText(figure: ReportFigure, isShort = true): string {
  if (figure.value === null) return '';
  if (figure.kind === 'money') return isShort ? short(Number(figure.value)) : hard(formatINR(Number(figure.value)));
  if (figure.kind === 'count') return hard(Number(figure.value).toLocaleString('en-IN'));
  if (figure.kind === 'percent') return percent(Number(figure.value));
  return figure.kind === 'date' ? hard(dayText(String(figure.value)) || String(figure.value)) : escapeHtml(figure.value);
}

const toned = (figure: ReportFigure): string => (figure.tone ? ` class="${figure.tone}"` : '');

const factsLine = (facts: readonly ReportFigure[]): string =>
  `<p class="facts">${facts.map((fact) => `<span><i>${escapeHtml(fact.label)}</i> ${valueText(fact)}${fact.note ? ` <small>${escapeHtml(fact.note)}</small>` : ''}</span>`).join('')}</p>`;

const strip = (figures: readonly ReportFigure[]): string =>
  `<div class="strip">${figures.map((figure) => `<div><i>${escapeHtml(figure.label)}</i><b${toned(figure)}>${figure.value === null ? '—' : valueText(figure)}</b><small${figure.value !== null ? toned(figure) : ''}>${escapeHtml(figure.note ?? '')}</small></div>`).join('')}</div>`;

const section = (title: string, body: string, note = ''): string => `<section><h2>${escapeHtml(title)}${note ? ` <small>${note}</small>` : ''}</h2>${body}</section>`;

const track = (value: number | null, colour: string): string => `<div class="track"><div style="width:${Math.min(100, Math.max(0, value ?? 0)).toFixed(1)}%;background:${colour}"></div></div>`;

function workTable({ work, workTotal, workNote }: ProjectReport): string {
  if (!work.length) return '';
  const row = (name: string, about: string, total: number, done: number, donePct: number | null, left: number, agreed: string, plan: string, className = '') =>
    `<tr${className}><td><b>${name}</b>${about}</td><td class="r">${short(total)}</td><td class="r">${short(done)}</td><td class="bar">${track(donePct, '#2563eb')}<span>${percent(donePct)}</span></td><td class="r">${short(left)}</td><td class="r">${agreed}</td><td>${plan}</td></tr>`;
  const rows = work.map((scope) => {
    const [name, done, agreed] = SCOPE[scope.key];
    if (!scope.lines) return `<tr><td><b>${name}</b></td><td colspan="6" class="quiet">No ${name} line in the BOQ</td></tr>`;
    if (!scope.total) return `<tr><td><b>${name}</b><small>${scope.lines.toLocaleString('en-IN')} BOQ line${scope.lines === 1 ? '' : 's'}</small></td><td colspan="6" class="warning">The BOQ lines have no price, so progress cannot be shown in rupees</td></tr>`;
    const plan = scope.aheadPoints === null ? (scope.ordered !== null ? `${short(scope.ordered)} ordered, ${percent(scope.orderedPct)}` : '<span class="quiet">No projection</span>') : scope.aheadPoints === 0 ? 'On plan' : `<span${scope.aheadPoints < 0 ? ' class="warning"' : ''}>${Math.abs(scope.aheadPoints).toLocaleString('en-IN')} points ${scope.aheadPoints < 0 ? 'behind' : 'ahead'}</span>`;
    return row(name, `<small>${scope.lines.toLocaleString('en-IN')} BOQ line${scope.lines === 1 ? '' : 's'}, ${done}</small>`, scope.total, scope.done, scope.donePct, scope.left, `${short(scope.agreed)}<small>${percent(scope.agreedPct)} ${agreed}</small>`, plan);
  });
  // One scope on its own is its own total.
  const total = workTotal && work.length > 1 ? row('Total', '', workTotal.total, workTotal.done, workTotal.donePct, workTotal.left, '', '', ' class="total"') : '';
  return section('Work status', `<table class="work"><thead><tr><th>Scope</th><th class="r">Total value</th><th class="r">Done</th><th>Done %</th><th class="r">Left to do</th><th class="r">Agreed</th><th>Plan or orders</th></tr></thead><tbody>${rows.join('')}${total}</tbody></table>`, escapeHtml(workNote));
}

function attention(report: ProjectReport): string {
  if (!report.attention) return '';
  const body = report.attention.length
    ? `<ul class="find">${report.attention.map((line) => `<li class="${line.tone}"><b>${escapeHtml(line.title)}</b> ${escapeHtml(line.detail)}</li>`).join('')}</ul>`
    : '<p class="quiet">Nothing is expired, overdue or due soon in what this report holds.</p>';
  return section('Needs attention', body, report.attention.length ? String(report.attention.length) : '');
}

/** A round number at or over `value`, for the top of the axis. */
export function niceTop(value: number): number {
  if (value <= 0) return 1;
  const step = 10 ** Math.floor(Math.log10(value));
  return ([1, 1.5, 2, 3, 4, 5, 6, 8, 10].find((times) => times * step >= value) ?? 10) * step;
}

/* The chart's months stand over the columns of the table under it: both give the names 10% and share the rest by twelve. */
const NAMES = 10;
const WIDE = 1000;
const TALL = 190;

const SIDES = [['billed', 'Billed (net)'], ['received', 'Received'], ['spent', 'Spent']] as const;

function monthChart(months: readonly MoneyMonth[]): string {
  const sides = SIDES.filter(([key]) => months.some((point) => point[key] !== null));
  const values = months.flatMap((point) => sides.map(([key]) => point[key] ?? 0));
  if (!values.some(Boolean)) return section('Billed, received and spent, month by month', '<p class="quiet">Nothing in the last twelve months.</p>');
  // A credit note can take a month below zero, and its bar then hangs from the line.
  const over = Math.max(...values, 0);
  const top = over > 0 ? niceTop(over) : 0;
  const under = Math.min(...values, 0);
  const bottom = under < 0 ? -niceTop(-under) : 0;
  const y = (value: number) => 8 + ((top - value) / (top - bottom)) * (TALL - 16);
  const left = (WIDE * NAMES) / 100;
  const each = (WIDE - left) / months.length;
  const bar = Math.min(18, (each - 16) / sides.length);
  const lines = [...new Set([top, top / 2, 0, bottom])].map((value) => `<line x1="${left}" x2="${WIDE}" y1="${y(value).toFixed(1)}" y2="${y(value).toFixed(1)}" stroke="${value === 0 ? '#94a3b8' : '#e2e8f0'}"/><text x="${left - 8}" y="${(y(value) + 4).toFixed(1)}" text-anchor="end">${escapeHtml(formatINRCompact(value).replace('₹', ''))}</text>`);
  const bars = months.flatMap((point, index) =>
    sides.map(([key], side) => {
      const value = point[key] ?? 0;
      const x = left + index * each + (each - sides.length * (bar + 2) + 2) / 2 + side * (bar + 2);
      return value ? `<rect x="${x.toFixed(1)}" y="${Math.min(y(value), y(0)).toFixed(1)}" width="${bar.toFixed(1)}" height="${Math.max(1, Math.abs(y(value) - y(0))).toFixed(1)}" rx="2" fill="${COLOUR[key]}"/>` : '';
    }),
  );
  const name = (month: string) => new Intl.DateTimeFormat('en-US', { month: 'short', year: '2-digit', timeZone: 'UTC' }).format(new Date(`${month}-01T00:00:00Z`));
  const cell = (value: number | null) => (value === null ? '—' : value === 0 ? '0' : hard(formatINRCompact(value).replace('₹', '')));
  return section(
    'Billed, received and spent, month by month',
    `<svg viewBox="0 0 ${WIDE} ${TALL}" role="img" aria-label="Billed, received and spent each month">${lines.join('')}${bars.join('')}</svg>
<table class="months"><colgroup><col style="width:${NAMES}%">${months.map(() => '<col>').join('')}</colgroup><thead><tr><th></th>${months.map((point) => `<th>${name(point.month)}</th>`).join('')}</tr></thead>
<tbody>${sides.map(([key, label]) => `<tr><td><s style="background:${COLOUR[key]}"></s>${label}</td>${months.map((point) => `<td>${cell(point[key])}</td>`).join('')}</tr>`).join('')}</tbody></table>`,
    'in rupees',
  );
}

function ranked(title: string, lines: readonly { label: string; amount: number }[] | null, colour: string): string {
  if (!lines) return '';
  const held = lines.filter((line) => line.amount);
  if (!held.length) return '';
  const rows = foldLines(held.map((line) => ({ ...line, count: 0 })), RANKED);
  const most = Math.max(...rows.map((line) => Math.abs(line.amount)));
  return section(title, `<table class="rank"><tbody>${rows.map((line) => `<tr><td>${escapeHtml(line.label)}</td><td class="bar">${track((Math.abs(line.amount) / most) * 100, line.amount < 0 ? '#be123c' : colour)}</td><td class="r">${short(line.amount)}</td></tr>`).join('')}</tbody></table>`);
}

/** The facts after a register's first figure. What is nought or not recorded says nothing on paper; the Excel file has it. */
const details = (figures: readonly ReportFigure[]): string =>
  figures.filter((figure) => figure.value !== null && figure.value !== '' && figure.value !== 0)
    .map((figure) => `<span${toned(figure)}>${escapeHtml(figure.label)} <b>${valueText(figure)}</b>${figure.note ? ` (${escapeHtml(figure.note)})` : ''}</span>`).join('');

function registers(modules: readonly ReportModule[]): string {
  const held = modules.filter((entry) => entry.figures.length);
  const none = modules.filter((entry) => entry.without === 'none').map((entry) => (entry.remark ? `${entry.title} (${entry.remark.toLowerCase()})` : entry.title));
  if (!held.length && !none.length) return '';
  const rows = held.map(({ title, figures, remark }) => {
    const [first, ...rest] = figures as [ReportFigure, ...ReportFigure[]];
    return `<tr><td><b>${escapeHtml(title)}</b></td><td><b${toned(first)}>${valueText(first)}</b><small>${escapeHtml([first.label, first.note].filter(Boolean).join(' · '))}</small></td><td class="many">${details(rest)}${remark ? `<span class="warning">${escapeHtml(remark)}</span>` : ''}</td></tr>`;
  });
  return section(
    'What stands behind the project',
    `${rows.length ? `<table class="held"><thead><tr><th>Register</th><th>Figure</th><th>Details</th></tr></thead><tbody>${rows.join('')}</tbody></table>` : ''}${none.length ? `<p class="quiet">Nothing recorded for this project: ${escapeHtml(none.join(', '))}.</p>` : ''}`,
  );
}

const STYLES = `
@page { size: A4 portrait; margin: 11mm 10mm 12mm; }
* { box-sizing: border-box; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
body { margin: 0; background: #fff; color: #0f172a; font: 11px/1.4 "Segoe UI", Roboto, Helvetica, Arial, sans-serif; }
.sheet { max-width: 210mm; margin: 0 auto; padding: 16px; }
i, em { font-style: normal; } small { font-size: 9.5px; font-weight: 400; color: #64748b; } b { font-weight: 700; }
.top { display: flex; align-items: flex-end; justify-content: space-between; gap: 16px; margin: 12px 0 2px; }
.top p { margin: 0; font-size: 9.5px; font-weight: 700; letter-spacing: .06em; text-transform: uppercase; color: #64748b; }
h1 { margin: 0; font-size: 18px; line-height: 1.25; }
.top > small { text-align: right; white-space: nowrap; }
.facts { display: flex; flex-wrap: wrap; gap: 2px 14px; margin: 4px 0 10px; }
.facts i, .strip i { font-size: 9px; font-weight: 700; letter-spacing: .03em; text-transform: uppercase; color: #64748b; }
.strip { display: grid; grid-template-columns: repeat(4, 1fr); border: 1px solid #cbd5e1; border-radius: 8px; overflow: hidden; }
.strip > div { padding: 7px 10px; border-right: 1px solid #e2e8f0; min-width: 0; }
.strip > div:nth-child(4n) { border-right: 0; } .strip > div:nth-child(n+5) { border-top: 1px solid #e2e8f0; }
.strip i, .strip b, .strip small { display: block; } .strip b { font-size: 15px; line-height: 1.3; }
section { margin-top: 14px; }
h2 { margin: 0 0 5px; font-size: 12.5px; break-after: avoid; }
table { width: 100%; border-collapse: collapse; }
th { padding: 4px 6px; border-bottom: 1px solid #94a3b8; font-size: 9px; font-weight: 700; letter-spacing: .03em; text-transform: uppercase; text-align: left; color: #475569; }
td { padding: 5px 6px; border-bottom: 1px solid #e2e8f0; vertical-align: top; }
td small { display: block; } thead { display: table-header-group; } tr { break-inside: avoid; }
.r { text-align: right; font-variant-numeric: tabular-nums; }
.work td { vertical-align: middle; } .work .bar { width: 21%; } .total td { border-top: 1px solid #94a3b8; font-weight: 700; background: #f8fafc; }
.bar span { display: inline-block; width: 42px; text-align: right; font-variant-numeric: tabular-nums; }
.work .track { display: inline-block; width: calc(100% - 46px); vertical-align: middle; }
.track { height: 7px; border-radius: 4px; background: #e2e8f0; overflow: hidden; } .track div { height: 100%; border-radius: 4px; }
.find { margin: 0; padding: 0; list-style: none; } .find li { margin-top: 3px; padding: 3px 8px; border-left: 3px solid #d97706; background: #fffbeb; break-inside: avoid; } .find .danger { border-color: #e11d48; background: #fff1f2; color: inherit; } .find .warning { color: inherit; }
.danger { color: #be123c; } .warning { color: #b45309; } .quiet { color: #64748b; } p.quiet { margin: 5px 0 0; }
svg { display: block; width: 100%; height: auto; } svg text { font-size: 13px; fill: #64748b; }
.months { table-layout: fixed; } .months th, .months td { padding: 3px 1px; font-size: 8.5px; text-align: center; letter-spacing: 0; text-transform: none; font-variant-numeric: tabular-nums; }
.months td:first-child { text-align: left; white-space: nowrap; } .months s { display: inline-block; width: 7px; height: 7px; margin-right: 3px; border-radius: 2px; }
.together { break-inside: avoid; }
.lists { display: grid; grid-template-columns: 1fr 1fr; column-gap: 22px; } .lists section { break-inside: avoid; min-width: 0; }
.rank td { padding: 3px 4px; vertical-align: middle; } .rank td:first-child { width: 44%; padding-left: 0; } .rank .r { width: 21%; padding-right: 0; white-space: nowrap; }
.held td:first-child { width: 21%; } .held td:nth-child(2) { width: 23%; } .many span { display: inline-block; margin-right: 12px; }
.notes { margin-top: 14px; padding-top: 6px; border-top: 1px solid #cbd5e1; font-size: 9.5px; color: #475569; break-inside: avoid; } .notes p { margin: 0 0 3px; }
@media print { .sheet { max-width: none; padding: 0 1% 0 0; } }
`;

export function printedReport(report: ProjectReport, taken: PrintedBy): string {
  // Money out on the left, money in on the right: the short lists share a column.
  const lists = [ranked('Spent by head of account', report.heads, COLOUR.spent), ranked('Net billed by category', report.categories, COLOUR.billed) + ranked('Outstanding by age', report.ageing, '#5598e7')].filter(Boolean);
  const held = report.moreMoney.filter((figure) => /retention|certification|not raised/i.test(figure.label) && figure.value);
  const notes = [
    ...report.missing,
    `Spent is what Daily Requisition has paid on this project.${report.roiNote ? ` ${report.roiNote}` : ''} Work is in rupees of the BOQ: Supply is done when it is received at site, Civil and Erection as recorded in Daily Progress or certified in a JMC, whichever is more.`,
  ];
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(reportName(report.project, taken.today))}</title>
<style>${STYLES}</style>
</head>
<body>
<div class="sheet">
${taken.letterheadHtml}
<div class="top"><div><p>Project dashboard</p><h1>${escapeHtml(report.project)}</h1></div><small>As on ${escapeHtml(taken.takenOn)}${taken.by ? `<br>Taken by ${escapeHtml(taken.by)}` : ''}</small></div>
${factsLine(report.facts)}
${strip(report.money)}
${workTable(report)}
${attention(report)}
${report.months.length ? `<div class="together">${monthChart(report.months)}</div>` : ''}
${lists.length ? `<div class="lists">${lists.map((list) => `<div>${list}</div>`).join('')}</div>` : ''}
${held.length ? `<p class="facts" style="margin-top:8px">${held.map((figure) => `<span${toned(figure)}><i>${escapeHtml(figure.label)}</i> ${valueText(figure)}${figure.note ? ` <small>${escapeHtml(figure.note)}</small>` : ''}</span>`).join('')}</p>` : ''}
${registers(report.modules)}
<div class="notes">${notes.map((line) => `<p>${escapeHtml(line)}</p>`).join('')}</div>
${taken.footerHtml}
</div>
</body>
</html>`;
}
