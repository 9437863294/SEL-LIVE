'use client';

/**
 * Vendors from an Excel or CSV file: choose the file, see every row and what is wrong with it, then
 * write the ones ticked. Nothing is written before the preview, and all of it goes in one batch, so a
 * failed import leaves nothing half done.
 */

import { useRef, useState } from 'react';
import { collection, doc, serverTimestamp, writeBatch } from 'firebase/firestore';
import { AlertTriangle, CheckCircle2, Copy, Download, FileSpreadsheet, Loader2, Upload, XCircle, type LucideIcon } from 'lucide-react';
import { useAuth } from '@/components/auth/AuthProvider';
import { FormDialog } from '@/components/shared/form-dialog';
import { InfoTip } from '@/components/shared/info-tip';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { useAuthorization } from '@/hooks/useAuthorization';
import { useToast } from '@/hooks/use-toast';
import { db } from '@/lib/firebase';
import { RP_COLLECTIONS, maskAccount } from '@/lib/recurring-payments';
import { logRecurringActivity } from '@/lib/recurring-payments-activity';
import { exportWorkbook } from '@/lib/report-excel';
import { cn } from '@/lib/utils';
import { useFieldControl, validateFieldControlRequirements } from '../use-field-control';
import { normalizeVendor } from './vendor-data';
import { MAX_VENDOR_IMPORT_ROWS, VENDOR_IMPORT_COLUMNS, parseCsv, readVendorRows, type VendorImportResult, type VendorImportState } from './vendor-import';
import type { RecurringVendor } from './vendor-rules';

const STATES: Record<VendorImportState, { label: string; icon: LucideIcon; className: string }> = {
  ready: { label: 'Ready', icon: CheckCircle2, className: 'text-emerald-700' },
  possible: { label: 'Check first', icon: AlertTriangle, className: 'text-amber-700' },
  duplicate: { label: 'Already there', icon: Copy, className: 'text-muted-foreground' },
  error: { label: 'Cannot import', icon: XCircle, className: 'text-rose-700' },
};

/** The first sheet as rows of cells, blank rows kept so row numbers match what Excel shows. */
async function readGrid(file: File): Promise<unknown[][]> {
  if (/\.csv$/i.test(file.name)) return parseCsv(await file.text());
  // Imported on demand: it is a large dependency and only this dialog needs it.
  const ExcelJS = (await import('exceljs')).default;
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(await file.arrayBuffer());
  const sheet = workbook.worksheets.find((candidate) => /vendor/i.test(candidate.name)) ?? workbook.worksheets[0];
  const grid: unknown[][] = [];
  sheet?.eachRow({ includeEmpty: true }, (row) => {
    grid[row.number - 1] = Array.from(((row.values as unknown[] | undefined) ?? []).slice(1));
  });
  return Array.from(grid, (row) => row ?? []);
}

const count = (value: number, noun: string) => `${value} ${noun}${value === 1 ? '' : 's'}`;

export function VendorImportDialog({ open, onOpenChange, vendors }: { open: boolean; onOpenChange: (open: boolean) => void; vendors: RecurringVendor[] }) {
  const { user } = useAuth();
  const { can } = useAuthorization();
  const { toast } = useToast();
  const { field } = useFieldControl('vendor');
  const fileInput = useRef<HTMLInputElement>(null);
  const [fileName, setFileName] = useState('');
  const [result, setResult] = useState<VendorImportResult | null>(null);
  const [chosen, setChosen] = useState<ReadonlySet<number>>(new Set());
  const [reading, setReading] = useState(false);
  const [saving, setSaving] = useState(false);

  function reset() {
    setFileName('');
    setResult(null);
    setChosen(new Set());
  }

  function close(next: boolean) {
    if (!next) reset();
    onOpenChange(next);
  }

  async function downloadTemplate() {
    try {
      await exportWorkbook('vendor-import-template.xlsx', [
        // Text cells throughout: Excel otherwise drops leading zeros and rounds long account numbers.
        { name: 'Vendors', columns: VENDOR_IMPORT_COLUMNS.map((column) => ({ header: column.header, key: column.field, width: column.width, numFmt: '@' })), rows: [] },
        {
          name: 'How to fill it',
          columns: [{ header: 'Column', key: 'column', width: 20 }, { header: 'What to write', key: 'hint', width: 74 }, { header: 'For example', key: 'sample', width: 34 }],
          rows: VENDOR_IMPORT_COLUMNS.map((column) => ({ column: column.header, hint: column.hint, sample: column.sample })),
        },
      ]);
    } catch {
      toast({ title: 'The template could not be made', variant: 'destructive' });
    }
  }

  async function readFile(event: React.ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    setReading(true);
    try {
      const next = readVendorRows(await readGrid(file), vendors, (values) => validateFieldControlRequirements('vendor', values, field) ?? (values.name ? null : field('name').label));
      setFileName(file.name);
      setResult(next);
      setChosen(new Set(next.rows.filter((row) => row.state === 'ready').map((row) => row.rowNo)));
    } catch {
      reset();
      toast({ title: 'The file could not be read', description: 'Use an .xlsx or .csv file. An older .xls file has to be saved as .xlsx first.', variant: 'destructive' });
    } finally {
      setReading(false);
    }
  }

  const rows = result?.rows ?? [];
  const picked = rows.filter((row) => chosen.has(row.rowNo));

  async function importRows() {
    if (!user || !picked.length) return;
    if (!can('Add', 'Recurring Payments.Vendors')) return toast({ title: 'You do not have permission to add vendors', variant: 'destructive' });
    const organizationId = user.organizationId || 'default';
    setSaving(true);
    try {
      const batch = writeBatch(db);
      for (const { values } of picked) {
        const reference = doc(collection(db, RP_COLLECTIONS.vendors));
        const vendor = normalizeVendor(values);
        batch.set(reference, { ...vendor, organizationId, createdAt: serverTimestamp(), createdBy: user.id, updatedAt: serverTimestamp(), updatedBy: user.id });
        batch.set(doc(collection(reference, RP_COLLECTIONS.auditLogs)), {
          organizationId,
          vendorId: reference.id,
          action: 'Vendor created',
          summary: `${vendor.name} imported from ${fileName}`,
          page: '/recurring-payments/vendors',
          recordId: reference.id,
          previousValue: null,
          newValue: { bankName: vendor.bankName || '', maskedAccountNumber: vendor.maskedAccountNumber || '', ifsc: vendor.ifsc || '' },
          bankChanged: false,
          userId: user.id,
          userName: user.name || '',
          createdAt: serverTimestamp(),
        });
      }
      await batch.commit();
      logRecurringActivity(user, 'Import Vendors', { count: picked.length, file: fileName, vendors: picked.slice(0, 20).map((row) => row.values.name) });
      toast({ title: `${count(picked.length, 'vendor')} imported` });
      close(false);
    } catch (error) {
      toast({ title: 'Nothing was imported', description: error instanceof Error ? error.message : 'Please try again.', variant: 'destructive' });
    } finally {
      setSaving(false);
    }
  }

  const toggle = (rowNo: number, on: boolean) =>
    setChosen((current) => {
      const next = new Set(current);
      if (on) next.add(rowNo);
      else next.delete(rowNo);
      return next;
    });

  return (
    <FormDialog
      open={open}
      onOpenChange={close}
      size={rows.length ? '2xl' : 'md'}
      title="Import vendors"
      onSubmit={rows.length ? importRows : undefined}
      submitLabel={picked.length ? `Import ${count(picked.length, 'vendor')}` : 'Import'}
      submitDisabled={!picked.length}
      submitting={saving}
    >
      <div className="flex flex-wrap items-center gap-2">
        <input ref={fileInput} type="file" accept=".xlsx,.csv" className="hidden" onChange={readFile} aria-label="Vendor file" />
        <Button type="button" variant={rows.length ? 'outline' : 'default'} onClick={() => fileInput.current?.click()} disabled={reading || saving}>
          {reading ? <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden="true" /> : <Upload className="mr-2 h-4 w-4" aria-hidden="true" />}
          {fileName ? 'Choose another file' : 'Choose file'}
        </Button>
        <Button type="button" variant="outline" onClick={downloadTemplate}>
          <Download className="mr-2 h-4 w-4" aria-hidden="true" />
          Template
        </Button>
        <InfoTip label="About the vendor file">
          An .xlsx or .csv file with one vendor in each row and the headings of the template, in any order. Up to {MAX_VENDOR_IMPORT_ROWS} vendors at a time. Only the last four digits of an account number are kept.
        </InfoTip>
        {fileName && <span className="inline-flex min-w-0 items-center gap-1.5 text-sm text-muted-foreground"><FileSpreadsheet className="h-4 w-4 shrink-0" aria-hidden="true" /><span className="truncate">{fileName}</span></span>}
      </div>

      {result?.error && (
        <p role="alert" className="flex items-start gap-2 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-800">
          <XCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          {result.error}
        </p>
      )}

      {rows.length > 0 && (
        <>
          <ul className="flex flex-wrap gap-x-5 gap-y-1 text-sm">
            {(Object.keys(STATES) as VendorImportState[]).map((state) => {
              const { icon: Icon, label, className } = STATES[state];
              return (
                <li key={state} className={cn('inline-flex items-center gap-1.5', className)}>
                  <Icon className="h-4 w-4" aria-hidden="true" />
                  {label}: <b className="tabular-nums">{rows.filter((row) => row.state === state).length}</b>
                </li>
              );
            })}
          </ul>
          {!!result?.ignoredHeaders.length && <p className="text-sm text-amber-700">Not read, because no vendor field has this heading: {result.ignoredHeaders.join(', ')}.</p>}
          <div className="max-h-[50vh] overflow-auto rounded-lg border">
            <Table containerClassName="overflow-visible">
              <TableHeader>
                <TableRow>
                  <TableHead className="w-10"><span className="sr-only">Import</span></TableHead>
                  <TableHead>Row</TableHead>
                  <TableHead>Result</TableHead>
                  <TableHead>Vendor</TableHead>
                  <TableHead>Notes</TableHead>
                  <TableHead>Category</TableHead>
                  <TableHead>GSTIN</TableHead>
                  <TableHead>PAN</TableHead>
                  <TableHead>Account</TableHead>
                  <TableHead>IFSC</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {rows.map((row) => {
                  const { icon: Icon, label, className } = STATES[row.state];
                  return (
                    <TableRow key={row.rowNo}>
                      <TableCell>
                        <Checkbox
                          checked={chosen.has(row.rowNo)}
                          disabled={row.state === 'error' || row.state === 'duplicate'}
                          onCheckedChange={(checked) => toggle(row.rowNo, checked === true)}
                          aria-label={`Import row ${row.rowNo}, ${row.values.name || 'no name'}`}
                        />
                      </TableCell>
                      <TableCell className="tabular-nums">{row.rowNo}</TableCell>
                      <TableCell><span className={cn('inline-flex items-center gap-1.5 whitespace-nowrap font-medium', className)}><Icon className="h-4 w-4" aria-hidden="true" />{label}</span></TableCell>
                      <TableCell className="font-medium"><span className="block max-w-[14rem] truncate" title={row.values.name}>{row.values.name || '—'}</span></TableCell>
                      <TableCell className="min-w-[15rem]">{row.notes.join('. ') || '—'}</TableCell>
                      <TableCell className="whitespace-nowrap">{row.values.category || '—'}</TableCell>
                      <TableCell className="whitespace-nowrap">{row.values.gstin || '—'}</TableCell>
                      <TableCell className="whitespace-nowrap">{row.values.pan || '—'}</TableCell>
                      <TableCell className="whitespace-nowrap">{maskAccount(row.values.maskedAccountNumber) || '—'}</TableCell>
                      <TableCell className="whitespace-nowrap">{row.values.ifsc || '—'}</TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          </div>
        </>
      )}
    </FormDialog>
  );
}
