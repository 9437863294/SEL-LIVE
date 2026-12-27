'use client';

/**
 * Import history (`/bill-tracking/import/history`), one import job (`/bill-tracking/import/[jobId]`)
 * and its reconciliation (`/bill-tracking/import/[jobId]/reconciliation`).
 *
 * A job shows every row's outcome (imported, updated, skipped, failed, pending), resumes an
 * interrupted import or abandons it, retries failed rows, downloads the error rows, and — for an
 * administrator — rolls the whole import back, which the server refuses if any imported bill was
 * worked on since.
 */

import { Fragment, useState } from 'react';
import Link from 'next/link';
import { Ban, GitCompare, History, Loader2, RotateCcw } from 'lucide-react';

import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Textarea } from '@/components/ui/textarea';
import { ClampedText } from '@/components/shared/clamped-text';
import { ConfirmDialog } from '@/components/shared/confirm-dialog';
import { PageHeader, SectionHeader } from '@/components/shared/page-header';
import { StatusBadge, type StatusTone } from '@/components/shared/status-badge';
import { PM_DIALOG } from '@/components/project-management/pm-shell';
import { useToast } from '@/hooks/use-toast';
import { IMPORT_COLUMNS, type ImportCell } from '@/lib/bill-tracking/import';
import type { ImportJobStatus, ImportRowAction, ImportRowState } from '@/lib/bill-tracking/types';
import type { ImportJobRecord, ImportRowRecord, ProcessResult, Reconciliation, ReconciliationLine } from '@/lib/bill-tracking/server/import-service';

import { btFetch, useBt, useBtQuery } from './bt-client';
import { BtTable, type BtColumn } from './bt-table';
import { Amount, BtEmpty, BtError, BtLoading, FormField, InfoTip, Notice, TruncatedText, dateTimeText, ExportMenu } from './bt-ui';
import { FinancialPanel, downloadErrorRows } from './import-wizard';

const JOB_TONES: Record<ImportJobStatus, StatusTone> = { previewed: 'neutral', importing: 'progress', completed: 'success', partial: 'warning', failed: 'danger', rolled_back: 'neutral' };
const JOB_LABELS: Record<ImportJobStatus, string> = { previewed: 'Previewed', importing: 'Importing / paused', completed: 'Completed', partial: 'Completed with failures', failed: 'Failed', rolled_back: 'Rolled back' };
/** An abandoned import ends as partly imported, whether or not a row failed. */
const jobLabel = (job: ImportJobRecord) => (job.status === 'partial' && job.abandonedAt ? 'Abandoned, partly imported' : JOB_LABELS[job.status]);
const JobBadge = ({ job }: { job: ImportJobRecord }) => <StatusBadge tone={JOB_TONES[job.status]}>{jobLabel(job)}</StatusBadge>;

const countText = (value: number) => value.toLocaleString('en-IN');
const rowsText = (value: number) => `${countText(value)} row${value === 1 ? '' : 's'}`;

export function ImportHistory() {
  const { data, loading, error, reload } = useBtQuery<{ jobs: ImportJobRecord[] }>('import/jobs');
  const columns: BtColumn<ImportJobRecord>[] = [
    { key: 'job', header: 'Job', pinned: true, mobile: 'title', cell: (job) => <Link className="font-medium text-emerald-700 hover:underline" href={`/bill-tracking/import/${job.id}`}>{job.jobNumber}</Link> },
    { key: 'file', header: 'File', cell: (job) => <TruncatedText text={job.fileName} className="max-w-[220px]" /> },
    { key: 'fy', header: 'FY', cell: (job) => job.financialYear ?? '—' },
    { key: 'by', header: 'Uploaded by', cell: (job) => job.uploadedByName ?? job.uploadedBy },
    { key: 'at', header: 'Uploaded', sortValue: (job) => job.uploadedAt, cell: (job) => <span className="whitespace-nowrap">{dateTimeText(job.uploadedAt)}</span> },
    { key: 'detected', header: 'Detected', align: 'right', cell: (job) => countText(job.rowsDetected) },
    { key: 'imported', header: 'Imported', align: 'right', cell: (job) => countText(job.rowsImported) },
    { key: 'updated', header: 'Updated', align: 'right', cell: (job) => countText(job.rowsUpdated) },
    { key: 'dup', header: 'Duplicates', align: 'right', cell: (job) => countText(job.rowsDuplicate) },
    { key: 'failed', header: 'Failed', align: 'right', cell: (job) => (job.rowsFailed ? <span className="font-semibold text-rose-700">{countText(job.rowsFailed)}</span> : 0) },
    { key: 'status', header: 'Status', mobile: 'aside', cell: (job) => <JobBadge job={job} /> },
  ];
  return (
    <div className="space-y-4">
      <PageHeader icon={History} title="Import history" backHref="/bill-tracking/import" backLabel="Import" description="Every workbook import with its outcome. Open one to resume, review rows, reconcile or roll back." />
      <BtError message={error} onRetry={reload} />
      {loading && !data ? <BtLoading /> : !data ? null : <BtTable rows={data.jobs} columns={columns} storageKey="import-history" rowHref={(job) => `/bill-tracking/import/${job.id}`} empty={<BtEmpty title="No imports yet." action={<Button asChild size="sm"><Link href="/bill-tracking/import">Import a workbook</Link></Button>} />} />}
    </div>
  );
}

const ROW_LABELS: Record<ImportRowState, string> = { pending: 'Pending', imported: 'Imported', updated: 'Updated', skipped: 'Skipped', failed: 'Failed', rolled_back: 'Rolled back' };
const ACTION_LABELS: Record<ImportRowAction, string> = { import: 'Import', import_new: 'Import as new', update: 'Update existing', skip: 'Skip' };
const ROW_TONES: Record<string, StatusTone> = { pending: 'progress', imported: 'success', updated: 'info', skipped: 'neutral', failed: 'danger', rolled_back: 'neutral' };

/** What a row's issues are, the reason it was left out or failed first. */
const rowIssues = (row: ImportRowRecord) => [row.error, row.skipReason ?? (row.state === 'skipped' ? row.duplicate?.reason : undefined), ...row.issues.map((issue) => issue.message)].filter(Boolean).join(' · ');

type RunTotals = ProcessResult['outcome'];

/** "12 rows imported, 3 left out as already in SEL LIVE, 2 still failing." */
const totalsText = (totals: RunTotals, stillFailing: string) => {
  const parts = [
    totals.imported + totals.updated ? `${rowsText(totals.imported + totals.updated)} ${totals.updated ? (totals.imported ? 'imported or updated' : 'updated') : 'imported'}` : null,
    totals.skipped ? `${rowsText(totals.skipped)} left out, already in SEL LIVE` : null,
    totals.failed ? `${rowsText(totals.failed)} ${stillFailing}` : null,
  ].filter(Boolean);
  return parts.length ? `${parts.join(', ')}.` : 'No row was left to try.';
};

export function ImportJobPage({ jobId }: { jobId: string }) {
  const { can } = useBt();
  const { toast } = useToast();
  const { data, loading, error, reload } = useBtQuery<{ job: ImportJobRecord; rows: ImportRowRecord[] }>(`import/jobs/${jobId}`);
  const [running, setRunning] = useState(false);
  const [rollback, setRollback] = useState(false);
  const [reason, setReason] = useState('');
  const [rollbackError, setRollbackError] = useState<string | null>(null);
  const [rollingBack, setRollingBack] = useState(false);
  const [abandoning, setAbandoning] = useState(false);
  const [abandonError, setAbandonError] = useState<string | null>(null);

  const resume = async (retryFailed: boolean) => {
    setRunning(true);
    const totals: RunTotals = { imported: 0, updated: 0, skipped: 0, failed: 0 };
    const stillFailing = retryFailed ? 'still failing' : 'failed';
    try {
      // A retried row that fails again stays failed, so the next call goes on after the last row tried.
      let afterRow = 0;
      for (;;) {
        const result: ProcessResult = await btFetch<ProcessResult>(`import/jobs/${jobId}/process`, { body: { chunkSize: 40, retryFailed, afterRow } });
        for (const key of Object.keys(totals) as (keyof RunTotals)[]) totals[key] += result.outcome[key];
        if (!result.hasMore || result.processed === 0) break;
        if (retryFailed) afterRow = result.lastRow;
      }
      toast({ title: retryFailed ? 'Failed rows retried' : 'Import finished', description: totalsText(totals, stillFailing), variant: totals.failed ? 'destructive' : undefined });
    } catch (caught) {
      const soFar = Object.values(totals).some(Boolean) ? ` Before that: ${totalsText(totals, stillFailing)}` : '';
      toast({ title: 'Could not continue', description: `${caught instanceof Error ? caught.message : 'The request failed.'}${soFar}`, variant: 'destructive' });
    } finally {
      setRunning(false);
      reload();
    }
  };

  const abandon = async () => {
    setAbandonError(null);
    try {
      const { skipped } = await btFetch<{ skipped: number }>(`import/jobs/${jobId}/abandon`, { method: 'POST' });
      toast({ title: 'Import abandoned', description: `${rowsText(skipped)} left out.` });
      reload();
    } catch (caught) {
      setAbandonError(caught instanceof Error ? caught.message : 'The import could not be abandoned.');
      throw caught;
    }
  };

  const rollBack = async () => {
    setRollbackError(null);
    setRollingBack(true);
    try {
      const result = await btFetch<{ deleted: number; restored: number }>(`import/jobs/${jobId}/rollback`, { body: { reason: reason.trim() } });
      setRollback(false);
      toast({ title: 'Import rolled back', description: `${countText(result.deleted)} removed, ${countText(result.restored)} restored.` });
      reload();
    } catch (caught) {
      setRollbackError(caught instanceof Error ? caught.message : 'Rollback failed.');
    } finally {
      setRollingBack(false);
    }
  };

  if (loading && !data) return <BtLoading />;
  if (!data) return <BtError message={error ?? 'Import not found.'} onRetry={reload} />;
  const { job, rows } = data;
  // The sheet's own headings label its cells; jobs started before they were kept fall back to the standard ones.
  const headings = (job as ImportJobRecord & { headings?: string[] }).headings ?? IMPORT_COLUMNS.map((column) => column.label);

  const columns: BtColumn<ImportRowRecord & { id: string }>[] = [
    { key: 'row', header: 'Row', pinned: true, mobile: 'title', sortValue: (row) => row.row, cell: (row) => <span className="font-medium">{row.row}</span> },
    {
      key: 'bill',
      header: 'Bill',
      cell: (row) => {
        // A row left out as a duplicate opens the bill it repeats.
        const billId = row.billId ?? (row.state === 'skipped' ? row.duplicate?.existingBillId : undefined);
        const reference = row.parsed.gstInvoiceNumber || row.parsed.billSerialNumber;
        return billId ? <Link className="whitespace-nowrap text-emerald-700 hover:underline" href={`/bill-tracking/bills/${billId}`}>{reference || 'Open'}</Link> : <span className="whitespace-nowrap">{reference || '—'}</span>;
      },
    },
    { key: 'project', header: 'Project', cell: (row) => <TruncatedText text={row.parsed.projectName ?? row.parsed.projectExcelName} className="max-w-[180px]" /> },
    { key: 'net', header: 'Net', align: 'right', cell: (row) => <Amount value={row.parsed.calculated.net} signed /> },
    { key: 'received', header: 'Received', align: 'right', cell: (row) => <Amount value={row.parsed.calculated.received} /> },
    { key: 'action', header: 'Action', cell: (row) => <span className="whitespace-nowrap">{ACTION_LABELS[row.action] ?? row.action}</span> },
    { key: 'state', header: 'Outcome', mobile: 'aside', cell: (row) => <StatusBadge tone={ROW_TONES[row.state] ?? 'neutral'}>{ROW_LABELS[row.state] ?? row.state}</StatusBadge> },
    // A phone card keeps each value to one line; what went wrong needs its two.
    { key: 'issues', header: 'Issues', className: 'min-w-[220px] max-w-[360px]', cell: (row) => <ClampedText text={rowIssues(row)} lines={2} className={`whitespace-normal text-xs ${row.state === 'failed' ? 'text-rose-700' : 'text-muted-foreground'}`} /> },
  ];

  return (
    <div className="space-y-4">
      <PageHeader
        icon={History}
        title={`Import ${job.jobNumber}`}
        backHref="/bill-tracking/import/history"
        backLabel="History"
        badge={<JobBadge job={job} />}
        meta={[
          { label: 'File', value: <TruncatedText text={job.fileName} className="max-w-[16rem]" /> },
          { label: 'Sheet', value: job.sheetName },
          { label: 'Uploaded', value: `${dateTimeText(job.uploadedAt)} · ${job.uploadedByName ?? job.uploadedBy}` },
          { label: 'Checksum', value: `${job.checksum.slice(0, 12)}…` },
        ]}
        actions={
          <div className="flex flex-wrap gap-2">
            {job.status !== 'rolled_back' ? (
              <Button asChild size="sm" className="gap-1.5">
                <Link href={`/bill-tracking/import/${job.id}/reconciliation`}>
                  <GitCompare className="h-4 w-4" /> Reconciliation
                </Link>
              </Button>
            ) : null}
            {job.rowsPending > 0 && can('Import', 'Import') ? (
              <Button size="sm" variant="outline" disabled={running} onClick={() => void resume(false)}>
                {running ? <Loader2 className="mr-1.5 h-4 w-4 animate-spin" /> : null}Resume import
              </Button>
            ) : null}
            {job.status === 'importing' && can('Import', 'Import') ? (
              <Button size="sm" variant="outline" className="gap-1.5 text-rose-700" disabled={running} onClick={() => { setAbandonError(null); setAbandoning(true); }}>
                <Ban className="h-4 w-4" /> Abandon
              </Button>
            ) : null}
            {job.rowsFailed > 0 && job.status !== 'rolled_back' && can('Import', 'Import') ? (
              <Button size="sm" variant="outline" disabled={running} onClick={() => void resume(true)}>
                {running && job.rowsPending === 0 ? <Loader2 className="mr-1.5 h-4 w-4 animate-spin" /> : null}Retry failed rows
              </Button>
            ) : null}
            <Button size="sm" variant="outline" onClick={() => downloadErrorRows(rows, headings, `${job.jobNumber}-error-rows`)} disabled={!rows.some((row) => row.state === 'failed' || row.issues.some((issue) => issue.level === 'error'))}>
              Download error rows
            </Button>
            {can('Import', 'Rollback') && job.status !== 'rolled_back' && job.status !== 'importing' ? (
              <Button size="sm" variant="outline" className="gap-1.5 text-rose-700" disabled={running} onClick={() => setRollback(true)}>
                <RotateCcw className="h-4 w-4" /> Roll back
              </Button>
            ) : null}
          </div>
        }
      />
      {job.status === 'rolled_back' ? <Notice tone="blue" title="Rolled back">{dateTimeText(job.rolledBackAt)} · {job.rollbackReason}</Notice> : null}
      {job.rowsPending > 0 && !running ? <Notice tone="amber" title={`${rowsText(job.rowsPending)} still pending`}>The import stopped before finishing (a closed tab or a timeout). Resume it, and bills already in SEL LIVE are not added twice. Or abandon it to leave these rows out.</Notice> : null}

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4 xl:grid-cols-8">
        {[
          ['Detected', job.rowsDetected],
          ['Valid', job.rowsValid],
          ['Warnings', job.rowsWarning],
          ['Duplicates', job.rowsDuplicate],
          ['Imported', job.rowsImported],
          ['Updated', job.rowsUpdated],
          ['Skipped', job.rowsSkipped],
          ['Failed', job.rowsFailed],
        ].map(([label, value]) => (
          <div key={label as string} className="rounded-xl border border-slate-200 bg-white p-3 shadow-sm">
            <p className="text-[11px] uppercase text-muted-foreground">{label}</p>
            <p className="text-lg font-semibold tabular-nums">{countText(value as number)}</p>
          </div>
        ))}
      </div>

      <BtTable
        caption={
          <span className="flex items-center gap-1.5">
            Rows <InfoTip label="About these rows">The original cells of every row are kept with the import, so each bill can be traced back to the row it came from.</InfoTip>
          </span>
        }
        rows={rows.map((row) => ({ ...row, id: String(row.row) }))}
        columns={columns}
        storageKey="import-rows"
        dense
        rowClassName={(row) => (row.state === 'failed' ? 'bg-rose-50' : undefined)}
        empty={<BtEmpty title="No rows." />}
      />

      <ConfirmDialog
        open={abandoning}
        onOpenChange={setAbandoning}
        destructive
        title={`Abandon import ${job.jobNumber}?`}
        description={`${rowsText(job.rowsPending)} still pending will be left out. Bills already imported or updated stay as they are, and you can roll the import back afterwards. This cannot be undone.`}
        confirmLabel="Abandon import"
        onConfirm={abandon}
      >
        <BtError message={abandonError} />
      </ConfirmDialog>

      <Dialog open={rollback} onOpenChange={(open) => (rollingBack ? undefined : setRollback(open))}>
        <DialogContent className={PM_DIALOG.content}>
          <DialogHeader className={PM_DIALOG.header}>
            <DialogTitle>Roll back {job.jobNumber}</DialogTitle>
            <DialogDescription>Bills this import created are soft-deleted and their imported receipts cancelled; bills it updated are restored to their previous values. Refused if any of them has been changed since, or has a later note or retention release. Everything stays in the audit trail.</DialogDescription>
          </DialogHeader>
          <div className={PM_DIALOG.body}>
            <FormField label="Reason *" htmlFor="rollback-reason">
              <Textarea id="rollback-reason" rows={3} value={reason} onChange={(event) => setReason(event.target.value)} />
            </FormField>
            <BtError message={rollbackError} />
          </div>
          <DialogFooter className={PM_DIALOG.footer}>
            <Button variant="outline" disabled={rollingBack} onClick={() => setRollback(false)}>
              Cancel
            </Button>
            <Button variant="destructive" disabled={rollingBack || reason.trim().length < 3} onClick={() => void rollBack()}>
              {rollingBack ? <Loader2 className="mr-1.5 h-4 w-4 animate-spin" /> : null}Roll back
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

export function ReconciliationPage({ jobId }: { jobId: string }) {
  const { data, loading, error, reload } = useBtQuery<Reconciliation>(`import/jobs/${jobId}/reconciliation`);
  const [expanded, setExpanded] = useState<string | null>(null);
  if (loading && !data) return <BtLoading label="Reconciling…" />;
  if (!data) return <BtError message={error ?? 'Not found.'} onRetry={reload} />;

  const lineTable = (title: string, lines: ReconciliationLine[], filterKey: 'project' | 'billType' | 'month') => (
    <Card className="border-slate-200 bg-white shadow-sm">
      <CardContent className="space-y-2 p-4">
        <SectionHeader descriptionAs="info" title={title} as="h3" />
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="bg-slate-50 text-[11px] font-semibold uppercase tracking-wider text-slate-500">
              <tr>
                <th className="px-3 py-2 text-left">{filterKey === 'project' ? 'Project' : filterKey === 'billType' ? 'Bill type' : 'Month'}</th>
                <th className="px-3 py-2 text-right">Bills</th>
                <th className="px-3 py-2 text-right">Excel net</th>
                <th className="px-3 py-2 text-right">SEL LIVE net</th>
                <th className="px-3 py-2 text-right">Difference</th>
                <th className="px-3 py-2 text-right">Excel received</th>
                <th className="px-3 py-2 text-right">SEL LIVE received</th>
              </tr>
            </thead>
            <tbody>
              {lines.map((line) => {
                const difference = Math.round((line.live.net - line.excel.net) * 100) / 100;
                const id = `${filterKey}:${line.key}`;
                const rows = data.differences.filter((row) => (filterKey === 'project' ? row.project === line.label : filterKey === 'billType' ? (row.billType ?? 'Unclassified') === line.label : (row.month ?? 'No date') === line.label));
                return (
                  <Fragment key={id}>
                    <tr className="border-t border-slate-100">
                      <td className="px-3 py-1.5">
                        <div className="flex items-center gap-2">
                          <TruncatedText text={line.label} className="max-w-[160px] sm:max-w-[280px]" />
                          {rows.length ? (
                            <button type="button" className="shrink-0 whitespace-nowrap text-xs font-medium text-emerald-700 hover:underline" onClick={() => setExpanded(expanded === id ? null : id)} aria-expanded={expanded === id}>
                              {rowsText(rows.length)} differ{rows.length === 1 ? 's' : ''}
                            </button>
                          ) : null}
                        </div>
                      </td>
                      <td className="px-3 py-1.5 text-right tabular-nums">{countText(line.live.bills)}</td>
                      <td className="px-3 py-1.5 text-right"><Amount value={line.excel.net} /></td>
                      <td className="px-3 py-1.5 text-right"><Amount value={line.live.net} /></td>
                      <td className={`px-3 py-1.5 text-right ${difference ? 'font-semibold text-amber-700' : 'text-muted-foreground'}`}><Amount value={difference} signed /></td>
                      <td className="px-3 py-1.5 text-right"><Amount value={line.excel.received} /></td>
                      <td className="px-3 py-1.5 text-right"><Amount value={line.live.received} /></td>
                    </tr>
                    {expanded === id ? (
                      <tr className="bg-slate-50">
                        <td colSpan={7} className="px-4 py-2">
                          {/* Held to the screen's width at the left, so it reads without scrolling the table sideways. */}
                          <ul className="sticky left-4 w-fit max-w-[calc(100vw-6rem)] space-y-1 text-xs sm:max-w-3xl">
                            {rows.map((row) => (
                              <li key={row.row}>
                                Row {row.row}{' '}
                                {row.billId ? <Link className="text-emerald-700 hover:underline" href={`/bill-tracking/bills/${row.billId}`}>{row.reference ?? 'bill'}</Link> : row.reference} — net <Amount value={row.excelNet} /> → <Amount value={row.liveNet} />, received <Amount value={row.excelReceived} /> → <Amount value={row.liveReceived} />. {row.explanation.join(' ')}
                              </li>
                            ))}
                          </ul>
                        </td>
                      </tr>
                    ) : null}
                  </Fragment>
                );
              })}
            </tbody>
          </table>
        </div>
      </CardContent>
    </Card>
  );

  return (
    <div className="space-y-4">
      <PageHeader
        icon={GitCompare}
        title={`Reconciliation · ${data.job.jobNumber}`}
        backHref={`/bill-tracking/import/${jobId}`}
        backLabel="Import job"
        description={`${data.job.fileName} — workbook figures against the bills as they stand in SEL LIVE now.`}
        badge={<StatusBadge tone={data.reconciled ? 'success' : 'warning'}>{data.reconciled ? 'Every difference explained' : 'Unexplained differences'}</StatusBadge>}
        actions={
          <ExportMenu
            spec={() => ({
              title: `Reconciliation ${data.job.jobNumber}`,
              fileName: `reconciliation-${data.job.jobNumber}`,
              rows: data.differences.map((row) => ({ ...row, id: String(row.row) })),
              columns: [
                { key: 'row', label: 'Sheet Row', value: (row) => row.row },
                { key: 'reference', label: 'Bill', value: (row) => row.reference },
                { key: 'project', label: 'Project', value: (row) => row.project },
                { key: 'excelNet', label: 'Excel Net', value: (row) => row.excelNet, money: true },
                { key: 'liveNet', label: 'SEL LIVE Net', value: (row) => row.liveNet, money: true },
                { key: 'excelReceived', label: 'Excel Received', value: (row) => row.excelReceived, money: true },
                { key: 'liveReceived', label: 'SEL LIVE Received', value: (row) => row.liveReceived, money: true },
                { key: 'explanation', label: 'Explanation', value: (row) => row.explanation.join(' ') },
              ],
            })}
          />
        }
      />
      <Notice tone={data.reconciled ? 'emerald' : 'amber'} title={data.reconciled ? 'Migration reconciles' : 'Review the differences below'}>
        {data.differences.length === 0
          ? 'Every imported row matches the workbook exactly.'
          : `${rowsText(data.differences.length)} differ${data.differences.length === 1 ? 's' : ''} from the workbook. Each is listed with the reason the import recorded — typically a net typed over the sheet’s formula, or work done on the bill since the import.`}
      </Notice>
      <FinancialPanel excel={data.totals.excel} calculated={data.totals.live} tolerance={0} liveLabel="SEL LIVE" />
      {lineTable('By project', data.byProject, 'project')}
      {lineTable('By bill type', data.byBillType, 'billType')}
      {lineTable('By month', data.byMonth, 'month')}
    </div>
  );
}

export type { ImportCell };
