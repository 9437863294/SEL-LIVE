'use client';

/** A report as it is read and printed: plain figures, small charts that print as they are, and tables. */

import { fullDay, moment } from '@/lib/server-monitoring/format';
import type { Report, ReportSection, ReportTable } from '@/lib/server-monitoring/ops/reports';

/** Bars over time drawn as an SVG, so that they print sharp and at any width. */
function Chart({ chart }: { chart: ReportSection['charts'][number] }) {
  const known = chart.values.filter((value): value is number => value !== null);
  if (!known.length) return null;
  const top = Math.max(...known);
  const width = 600;
  const height = 120;
  const step = width / chart.values.length;
  const write = (value: number) => `${value.toLocaleString('en-IN', { maximumFractionDigits: value < 10 ? 2 : 0 })}${chart.unit === '%' ? '%' : chart.unit ? ` ${chart.unit}` : ''}`;
  const at = chart.values.indexOf(top);
  return (
    <figure className="min-w-0 break-inside-avoid rounded-lg border border-slate-200 p-3">
      <figcaption className="mb-1 text-xs font-semibold text-slate-700">{chart.title}</figcaption>
      <p className="mb-2 text-[11px] text-slate-600">
        Highest: {write(top)}, {chart.labels[at]}
      </p>
      <svg viewBox={`0 0 ${width} ${height}`} className="h-28 w-full" preserveAspectRatio="none" role="img" aria-label={`${chart.title}. Highest ${write(top)}, ${chart.labels[at]}.`}>
        {chart.values.map((value, i) => (value === null ? null : <rect key={i} x={i * step + step * 0.1} width={Math.max(0.5, step * 0.8)} y={height - (top ? (value / top) * (height - 2) : 0)} height={top ? (value / top) * (height - 2) : 0} fill="#2a78d6" />))}
        <line x1="0" x2={width} y1={height} y2={height} stroke="#94a3b8" strokeWidth="1" vectorEffect="non-scaling-stroke" />
      </svg>
      <div className="mt-1 flex justify-between text-[10px] text-slate-600">
        <span>{chart.labels[0]}</span>
        {chart.labels.length > 1 ? <span>{chart.labels.at(-1)}</span> : null}
      </div>
    </figure>
  );
}

function Table({ table }: { table: ReportTable & { title: string } }) {
  return (
    <div className="min-w-0">
      <h4 className="mb-1 text-xs font-semibold text-slate-700">{table.title}</h4>
      {table.rows.length ? (
        <div className="overflow-x-auto print:overflow-visible">
          <table className="w-full border-collapse text-xs">
            <thead className="table-header-group">
              <tr>
                {table.columns.map((column) => (
                  <th key={column.label} scope="col" className={`border-b border-slate-300 px-2 py-1 font-semibold text-slate-700 ${column.right ? 'text-right' : 'text-left'}`}>
                    {column.label}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {table.rows.map((row, i) => (
                <tr key={i} className="break-inside-avoid">
                  {row.map((cell, j) => (
                    <td key={j} className={`border-b border-slate-100 px-2 py-1 align-top ${table.columns[j]?.right ? 'whitespace-nowrap text-right tabular-nums' : 'break-words'}`}>
                      {cell === null ? 'No data' : typeof cell === 'number' ? cell.toLocaleString('en-IN', { maximumFractionDigits: 2 }) : cell}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <p className="text-xs text-slate-600">Nothing in this period.</p>
      )}
    </div>
  );
}

export const reportMeta = (report: Report): Array<{ label: string; value: string }> => [
  { label: 'Period', value: report.period },
  ...(report.comparedWith ? [{ label: 'Compared with', value: report.comparedWith }] : []),
  ...(report.service ? [{ label: 'Service', value: report.service }] : []),
  ...(report.environment ? [{ label: 'Environment', value: report.environment }] : []),
  ...(report.project ? [{ label: 'Project', value: report.project }] : []),
  { label: 'Made', value: `${fullDay(report.generatedAt)}, ${moment(report.generatedAt).split(', ').at(-1)}, by ${report.generatedBy}` },
];

export function ReportBody({ report }: { report: Report }) {
  return (
    <div className="flex min-w-0 flex-col gap-6 text-slate-900">
      {report.summary.length ? (
        <section className="break-inside-avoid">
          <h3 className="mb-1.5 text-sm font-bold">Summary</h3>
          <ul className="list-disc space-y-1 pl-5 text-sm">
            {report.summary.map((line) => (
              <li key={line}>{line}</li>
            ))}
          </ul>
        </section>
      ) : null}
      {report.sections.map((section) => (
        <section key={section.part} className="flex min-w-0 flex-col gap-3">
          <h3 className="break-after-avoid border-b border-slate-300 pb-1 text-sm font-bold">{section.title}</h3>
          {section.text.map((line) => (
            <p key={line} className="text-sm">
              {line}
            </p>
          ))}
          {section.figures.length ? (
            <dl className="grid grid-cols-2 gap-x-4 gap-y-3 sm:grid-cols-4 print:grid-cols-4">
              {section.figures.map((figure) => (
                <div key={figure.label} className="min-w-0 break-inside-avoid">
                  <dt className="text-[11px] font-semibold text-slate-600">{figure.label}</dt>
                  <dd className="text-sm font-bold tabular-nums">{figure.value}</dd>
                  {figure.note ? <dd className="text-[11px] text-slate-600">{figure.note}</dd> : null}
                </div>
              ))}
            </dl>
          ) : null}
          {section.charts.length ? (
            <div className="grid grid-cols-1 gap-3 lg:grid-cols-2 print:grid-cols-2">
              {section.charts.map((chart) => (
                <Chart key={chart.title} chart={chart} />
              ))}
            </div>
          ) : null}
          {section.tables.map((table) => (
            <Table key={table.title} table={table} />
          ))}
        </section>
      ))}
      {report.missing.length ? (
        <section className="text-xs text-slate-600">
          <h3 className="font-semibold">Not in this report</h3>
          <p>{report.missing.join('; ')}.</p>
        </section>
      ) : null}
      <p className="text-xs text-slate-600">Sources: {report.sources.join(', ')}. Times are India Standard Time. “No data” means it was not measured; it does not mean zero.</p>
    </div>
  );
}
