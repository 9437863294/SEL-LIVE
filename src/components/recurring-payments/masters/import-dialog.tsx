'use client';

import { useId, useMemo, useState } from 'react';
import { collection, doc, serverTimestamp, writeBatch } from 'firebase/firestore';
import { AlertTriangle, CheckCircle2, Download, FileSpreadsheet, Loader2 } from 'lucide-react';
import { db } from '@/lib/firebase';
import { useAuth } from '@/components/auth/AuthProvider';
import { useToast } from '@/hooks/use-toast';
import { currency, RP_COLLECTIONS, type RecurringPaymentMaster } from '@/lib/recurring-payments';
import { logRecurringActivity } from '@/lib/recurring-payments-activity';
import { FormDialog } from '@/components/shared/form-dialog';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { DialogClose } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { checkMasterRows, downloadMasterTemplate, masterKey, MAX_IMPORT_ROWS, readMasterFile, type ImportCheck, type ImportLists } from './master-sheet';
import { countOf } from './master-utils';

/**
 * Import masters from Excel or CSV: choose a file, read every problem in it row by row, and import
 * once there are none. Everything arrives as a draft.
 */
export function ImportMastersDialog({
  open,
  onOpenChange,
  masters,
  lists,
  onImported,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  masters: RecurringPaymentMaster[];
  lists: ImportLists;
  onImported: () => void;
}) {
  const { user } = useAuth();
  const { toast } = useToast();
  const fileId = useId();
  const skipId = useId();
  const organizationId = user?.organizationId || 'default';
  const [fileName, setFileName] = useState('');
  const [check, setCheck] = useState<ImportCheck | null>(null);
  const [fileError, setFileError] = useState('');
  const [skipExisting, setSkipExisting] = useState(true);
  const [busy, setBusy] = useState<'reading' | 'saving' | null>(null);

  const existing = useMemo(() => new Set(masters.map((master) => masterKey(master.title || '', master.vendorName || ''))), [masters]);
  const already = check?.candidates.filter((candidate) => candidate.exists) ?? [];
  const ready = check ? check.candidates.filter((candidate) => !skipExisting || !candidate.exists) : [];
  const badRows = new Set(check?.problems.map((problem) => problem.row)).size;

  const reset = () => {
    setFileName('');
    setCheck(null);
    setFileError('');
    setSkipExisting(true);
  };

  async function read(file: File | undefined) {
    if (!file || !user) return;
    reset();
    setFileName(file.name);
    setBusy('reading');
    try {
      setCheck(
        checkMasterRows(await readMasterFile(file), lists, {
          organizationId,
          organizationName: user.organizationName || '',
          userId: user.id,
          existing,
        }),
      );
    } catch (error) {
      setFileError(error instanceof Error ? error.message : 'The file could not be read.');
    } finally {
      setBusy(null);
    }
  }

  async function save() {
    if (!user || !check || check.problems.length || !ready.length) return;
    setBusy('saving');
    try {
      const batch = writeBatch(db);
      const refs = ready.map(({ record }) => {
        const ref = doc(collection(db, RP_COLLECTIONS.masters));
        batch.set(ref, record);
        return ref;
      });
      await batch.commit();
      // The masters are in; a missing first line in their history must not read as a failed import.
      const history = writeBatch(db);
      ready.forEach(({ record }, index) =>
        history.set(doc(collection(refs[index], RP_COLLECTIONS.auditLogs)), {
          organizationId,
          masterId: refs[index].id,
          action: 'Master created',
          summary: `Imported as a draft from ${fileName}`,
          newValue: { status: 'Draft', amount: record.amount, baseAmount: record.amount, frequency: record.frequency },
          userId: user.id,
          userName: user.name || '',
          createdAt: serverTimestamp(),
        }),
      );
      await history.commit().catch(() => undefined);
      logRecurringActivity(user, 'Import Masters', { count: ready.length, file: fileName, titles: ready.slice(0, 20).map((candidate) => candidate.title) });
      toast({ title: `${countOf(ready.length, 'draft master')} imported`, description: 'Check and activate each one before automation uses it.' });
      reset();
      onOpenChange(false);
      onImported();
    } catch (error) {
      toast({ title: 'Nothing was imported', description: error instanceof Error ? error.message : 'Please try again.', variant: 'destructive' });
    } finally {
      setBusy(null);
    }
  }

  return (
    <FormDialog
      open={open}
      onOpenChange={(next) => {
        if (!next) reset();
        onOpenChange(next);
      }}
      title="Import masters"
      size="xl"
      submitting={busy === 'saving'}
      footer={
        <>
          <DialogClose asChild>
            <Button type="button" variant="outline" disabled={busy === 'saving'}>Cancel</Button>
          </DialogClose>
          <Button type="button" onClick={save} disabled={busy !== null || !check || check.problems.length > 0 || !ready.length}>
            {busy === 'saving' && <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden="true" />}
            {check && !check.problems.length ? `Import ${countOf(ready.length, 'draft')}` : 'Import'}
          </Button>
        </>
      }
    >
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-[1fr_auto] sm:items-end">
        <div className="space-y-1.5">
          <Label htmlFor={fileId}>Excel or CSV file, up to {MAX_IMPORT_ROWS} rows</Label>
          <Input
            id={fileId}
            type="file"
            accept=".xlsx,.csv,text/csv"
            disabled={busy !== null}
            onChange={(event) => {
              const file = event.target.files?.[0];
              // Cleared, so choosing the same file again after correcting it is read again.
              event.target.value = '';
              void read(file);
            }}
          />
        </div>
        <Button
          type="button"
          variant="outline"
          onClick={() => downloadMasterTemplate(lists).catch(() => toast({ title: 'The template could not be made', variant: 'destructive' }))}
        >
          <Download className="mr-2 h-4 w-4" aria-hidden="true" />
          Template
        </Button>
      </div>

      {fileName && (
        <p className="flex min-w-0 items-center gap-2 text-sm" role="status">
          {busy === 'reading' ? <Loader2 className="h-4 w-4 shrink-0 animate-spin" aria-hidden="true" /> : <FileSpreadsheet className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />}
          <span className="truncate font-medium" title={fileName}>{fileName}</span>
          {check && <span className="shrink-0 text-muted-foreground">{countOf(check.candidates.length, 'row')}</span>}
        </p>
      )}

      {fileError && (
        <p className="flex items-start gap-2 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2.5 text-sm text-rose-800" role="alert">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          {fileError}
        </p>
      )}

      {check && check.problems.length > 0 && (
        <div className="space-y-2">
          <p className="flex items-start gap-2 text-sm font-medium text-rose-700" role="alert">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
            {countOf(check.problems.length, 'problem')} in {countOf(badRows, 'row')}. Nothing is imported until every row is right: correct the file and choose it again.
          </p>
          <div className="overflow-hidden rounded-lg border">
            <Table containerClassName="max-h-72" stickyHeader>
              <TableHeader>
                <TableRow>
                  <TableHead className="text-right">Row</TableHead>
                  <TableHead>Master</TableHead>
                  <TableHead>Column</TableHead>
                  <TableHead>Problem</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {check.problems.map((problem, index) => (
                  <TableRow key={`${problem.row}-${problem.column}-${index}`}>
                    <TableCell className="text-right tabular-nums">{problem.row}</TableCell>
                    <TableCell><span className="block max-w-[12rem] truncate" title={problem.title}>{problem.title}</span></TableCell>
                    <TableCell className="whitespace-nowrap">{problem.column}</TableCell>
                    <TableCell className="min-w-[14rem]">{problem.message}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        </div>
      )}

      {check && !check.problems.length && (
        <div className="space-y-3">
          <p className="flex items-start gap-2 text-sm font-medium text-emerald-700" role="status">
            <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
            Every row is right. Masters are imported as drafts.
          </p>
          {already.length > 0 && (
            <label htmlFor={skipId} className="flex items-start gap-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2.5 text-sm text-amber-900">
              <Checkbox id={skipId} className="mt-0.5" checked={skipExisting} onCheckedChange={(value) => setSkipExisting(value === true)} />
              <span>
                Leave out {countOf(already.length, 'row')} whose title and vendor are already in the register: {already.slice(0, 5).map((candidate) => candidate.title).join(', ')}
                {already.length > 5 ? ` and ${already.length - 5} more` : ''}
              </span>
            </label>
          )}
          {ready.length > 0 && (
            <div className="overflow-hidden rounded-lg border">
              <Table containerClassName="max-h-72" stickyHeader>
                <TableHeader>
                  <TableRow>
                    <TableHead className="text-right">Row</TableHead>
                    <TableHead>Master</TableHead>
                    <TableHead>Vendor</TableHead>
                    <TableHead>Frequency</TableHead>
                    <TableHead className="text-right">Amount</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {ready.map((candidate) => (
                    <TableRow key={candidate.row}>
                      <TableCell className="text-right tabular-nums">{candidate.row}</TableCell>
                      <TableCell><span className="block max-w-[16rem] truncate" title={candidate.title}>{candidate.title}</span></TableCell>
                      <TableCell><span className="block max-w-[12rem] truncate" title={candidate.vendor}>{candidate.vendor}</span></TableCell>
                      <TableCell>{candidate.record.frequency}</TableCell>
                      <TableCell className="text-right tabular-nums">{currency(candidate.record.amount)}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          )}
        </div>
      )}
    </FormDialog>
  );
}
