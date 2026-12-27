import 'server-only';

/**
 * Workbook import on the server.
 *
 *   preview  — stateless. Re-parses the grid the browser read against the live masters, classifies
 *              duplicates against existing bills, and returns the preview. Writes nothing.
 *   start    — the user confirmed the preview. Parses again (the browser's preview is never
 *              trusted), refuses the import while any selected row has an error or an undecided
 *              duplicate, then records the job, its rows, remembered project mappings and any new
 *              bill types. Still no bills.
 *   process  — imports the next chunk of pending rows, one transaction per row. Bill and receipt ids
 *              are derived from the job and row (`imp-<job>-<row>`), so re-running a chunk after a
 *              timeout finds the bill already there and marks the row imported instead of
 *              duplicating it. The browser calls this until nothing is pending. A paused job may be
 *              resumed days later, so a row is first checked against the bills there now: one added
 *              since is not created a second time.
 *   abandon  — ends a paused job: the rows still pending are left out, what was imported stays.
 *   rollback — soft-deletes what the job created and restores what it updated, but only if none of
 *              those bills has been changed since (receipt, edit, follow-up all bump `version`) and
 *              nothing recorded since rests on the ones it created (a note, a retention release).
 *
 * Each row keeps its original cells, so the import is traceable back to the sheet row it came from.
 */

import { FieldValue, type DocumentReference } from 'firebase-admin/firestore';

import { getFirebaseAdminBucket } from '@/lib/firebase-admin';

import { RETENTION_KINDS, compareNet, deductionsOfKind, deriveBillTotals, financialYearOf, monthKeyOf, protectedChanges } from '../calculations.ts';
import { withConfigDefaults } from '../defaults.ts';
import { amountsLocked, stepLabel } from '../workflow.ts';
import {
  classifyDuplicate,
  DEDUCTION_IMPORT_COLUMNS,
  defaultRowAction,
  excelTotals,
  IMPORT_COLUMNS,
  isFormulaCell,
  parseImportRows,
  projectKey,
  againstInvoiceFromDescription,
  matchBillType,
  provisionalBillType,
  readSheetLayout,
  type ExistingBillKey,
  type ImportCell,
  type ImportColumnMap,
  type ImportFieldKey,
  type ParsedImportRow,
  type ProjectMatch,
} from '../import.ts';
import { isNoteType } from '../certification.ts';
import { legacyDeductionCode } from '../legacy-export.ts';
import { formatINR, roundMoney, subtractMoney, sumMoney, toPaise } from '../money.ts';
import { effectiveRetentionClaim, isRetentionBillOf, releasedByReceipt, splitLegacyClaim } from '../retention-bill.ts';
import { buildSearchTokens } from '../reports.ts';
import { billValueBase, valueBasisProblem, valueFromTaxable } from '../value-basis.ts';
import type { ImportPreviewInput } from '../schemas';
import type {
  Bill,
  BillCollection,
  BillDeduction,
  BillImportJob,
  BillTrackingConfig,
  BillTypeMaster,
  ImportReconciliationTotals,
  ImportRowAction,
  ImportRowState,
  ProjectNameMapping,
} from '../types';
import { calculationOptions, computeDueDate, derivedFields, inWords, logReopened, reopenedStep } from './bills';
import { BtError, db, type BtContext } from './context';
import { readReleases, syncReleases } from './retention-releases';
import { billRecordRef, BT_COLLECTIONS, clean, configRef, diffFields, invalidateConfig, loadClients, loadConfig, loadProjects, loadScopedBills, logActivity, logActivityTx, nowIso, type ProjectRecord } from './store';

type StoredBill = Bill & { organizationId: string };
/** `headings`: the sheet's own column headings, so the error-rows CSV labels its cells as the sheet did. */
type StoredJob = ImportJobRecord & { organizationId: string; columnMap: ImportColumnMap; headerRow: number; headings?: string[] };

/** A job as the screens read it: with who abandoned it and when, once it was ended with rows still pending. */
export type ImportJobRecord = BillImportJob & { abandonedAt?: string; abandonedBy?: string; abandonedByName?: string };

export interface PreviewRow extends Omit<ParsedImportRow, 'projectMatch' | 'raw'> {
  duplicate: ReturnType<typeof classifyDuplicate>;
  action: ImportRowAction | 'review';
}

export interface ImportPreview {
  sheetName: string;
  headerRow: number;
  headings: string[];
  columnMap: ImportColumnMap;
  unmappedHeadings: string[];
  missingRequired: string[];
  rows: PreviewRow[];
  blankRows: number;
  staleRows: { row: number; netAmount: number }[];
  projects: (Omit<ProjectMatch, 'candidates'> & { key: string; rows: number; candidates: { id: string; name: string; score: number }[] })[];
  unknownBillTypes: string[];
  summary: {
    detected: number;
    valid: number;
    warning: number;
    error: number;
    duplicateExact: number;
    duplicatePossible: number;
    toImport: number;
    toUpdate: number;
    toSkip: number;
    undecided: number;
    receipts: number;
  };
  excelTotals: ImportReconciliationTotals;
  calculatedTotals: ImportReconciliationTotals;
}

function applyColumnOverrides(map: ImportColumnMap, overrides: Record<string, number>): ImportColumnMap {
  const next: ImportColumnMap = { ...map };
  for (const [key, index] of Object.entries(overrides)) {
    if (!IMPORT_COLUMNS.some((column) => column.key === key)) continue;
    // Taking a column for one field frees it from whichever field had it.
    for (const [other, value] of Object.entries(next)) if (value === index && other !== key) delete next[other as ImportFieldKey];
    if (index < 0) delete next[key as ImportFieldKey];
    else next[key as ImportFieldKey] = index;
  }
  return next;
}

const raisedNet = (bill: Pick<Bill, 'raisedNetReceivable' | 'netReceivable'>): number => bill.raisedNetReceivable ?? bill.netReceivable;

/**
 * A bill's figures as raised: its raised deductions (and the retention among them), the net they give
 * and that net less what was received. The workbook knows nothing of a client certification on the
 * bill — whose deductions replace the raised ones in what it is paid — so the import compares the
 * sheet with these. (A bill stored before 2026-10-27 has no raised fields; its stored totals were
 * still the raised figures.)
 */
const asRaised = (bill: Bill) => {
  const net = raisedNet(bill);
  // The sheet writes a retention bill's claim as a negative retention line: compare like with like.
  const claim = bill.retentionClaimed ?? 0;
  return {
    deduction: sumMoney([bill.raisedTotalDeduction ?? bill.totalDeduction, -claim]),
    net,
    retention: sumMoney([deductionsOfKind(bill.deductions ?? [], RETENTION_KINDS), -claim]),
    shortfall: subtractMoney(net, bill.totalReceived),
  };
};

/** Whether the sheet says anything for a field: it has the column, and the cell is not a formula with no saved result. */
const sheetSays = (columnMap: ImportColumnMap, cells: readonly ImportCell[], key: ImportFieldKey): boolean => {
  const index = columnMap[key];
  return index !== undefined && !isFormulaCell(cells[index] ?? null);
};

/** A sheet row's deductions beside a bill's, column by column as the sheet lays them out. */
interface LineComparison {
  /** The sheet column a line is written in: its head's own, or Other (`legacyDeductionCode`). */
  codeOf: (line: BillDeduction) => string;
  /** The sheet says what this column deducts. */
  says: (code: string) => boolean;
}

const columnTotal = (lines: readonly BillDeduction[], code: string, { codeOf }: LineComparison) => sumMoney(lines.filter((line) => codeOf(line) === code).map((line) => line.amount));

/**
 * The same deduction amounts in a column of the sheet — it carries only columns and amounts. One at ₹0
 * deducts nothing, so a certified ₹0 line and a blank cell agree, and so does a column the sheet lacks.
 */
const sameInColumn = (sheet: readonly BillDeduction[], stored: readonly BillDeduction[], code: string, comparison: LineComparison) =>
  !comparison.says(code) || toPaise(columnTotal(sheet, code, comparison)) === toPaise(columnTotal(stored, code, comparison));

const sameDeductionAmounts = (sheet: readonly BillDeduction[], stored: readonly BillDeduction[], comparison: LineComparison) =>
  DEDUCTION_IMPORT_COLUMNS.every((column) => sameInColumn(sheet, stored, column.deductionCode as string, comparison));

/**
 * A bill's deduction lines after a sheet row updates it: the stored lines of every column whose amount
 * the sheet leaves as it is — with their %, the GST on them and what they were taken of, none of which
 * a sheet can carry — and the sheet's own line for a column whose amount it changes.
 */
function updatedLines(sheet: readonly BillDeduction[], stored: readonly BillDeduction[], comparison: LineComparison): BillDeduction[] {
  const same = (line: BillDeduction) => sameInColumn(sheet, stored, comparison.codeOf(line), comparison);
  const lines = stored.filter(same);
  for (const line of sheet) {
    if (same(line)) continue;
    // Two lines of a bill may not share an id, and a kept line may have been imported with this one's.
    let id = line.id;
    while (lines.some((entry) => entry.id === id)) id = `${id}-x`;
    lines.push({ ...line, id });
  }
  return lines;
}

/**
 * A bill's GST parts for the sheet's GST total, split the way the bill is: CGST + SGST halves (an odd
 * paisa to SGST) or all IGST. A "No GST" bill the sheet gives GST keeps it as one unsplit figure, as an
 * imported legacy bill does. Nothing changes while the total is the same.
 */
function gstPartsFor(bill: Pick<Bill, 'gstType' | 'gstAmount'>, gstAmount: number): Partial<Pick<Bill, 'gstType' | 'cgstAmount' | 'sgstAmount' | 'igstAmount'>> {
  if (toPaise(gstAmount) === toPaise(bill.gstAmount ?? 0)) return {};
  if (bill.gstType === 'cgst-sgst') {
    const cgstAmount = roundMoney(gstAmount / 2);
    return { cgstAmount, sgstAmount: subtractMoney(gstAmount, cgstAmount), igstAmount: 0 };
  }
  if (bill.gstType === 'igst') return { cgstAmount: 0, sgstAmount: 0, igstAmount: roundMoney(gstAmount) };
  if (bill.gstType === 'none') return { gstType: undefined, cgstAmount: 0, sgstAmount: 0, igstAmount: 0 };
  return {};
}

/** What a live bill is recognised by — as a duplicate of a row, or as the invoice a note names. */
const LIVE_BILL_FIELDS = ['projectId', 'projectNameSnapshot', 'transactionType', 'billSerialNumber', 'gstInvoiceNumber', 'billDate', 'billTypeName', 'taxableAmount', 'netReceivable', 'raisedNetReceivable', 'importFingerprint', 'importJobId', 'createdAt'] as const;
type LiveBill = Pick<Bill, 'id' | (typeof LIVE_BILL_FIELDS)[number]>;

const existingKeys = (bills: readonly LiveBill[]): ExistingBillKey[] =>
  bills.map((bill) => ({
    id: bill.id,
    projectId: bill.projectId,
    billSerialNumber: bill.billSerialNumber,
    gstInvoiceNumber: bill.gstInvoiceNumber,
    billDate: bill.billDate,
    billTypeName: bill.billTypeName,
    taxableAmount: bill.taxableAmount,
    // A sheet row's net is its own deduction columns' net, so the same bill matches on its raised net.
    netReceivable: raisedNet(bill),
    // …and a workbook exported from SEL LIVE carries the net it is paid (the certified deductions').
    paidNetReceivable: toPaise(bill.netReceivable) !== toPaise(raisedNet(bill)) ? bill.netReceivable : undefined,
    importFingerprint: bill.importFingerprint,
    projectNameSnapshot: bill.projectNameSnapshot,
  }));

const calculatedTotalsOf = (rows: readonly ParsedImportRow[]): ImportReconciliationTotals => ({
  bills: rows.length,
  taxable: sumMoney(rows.map((row) => row.taxableAmount)),
  gst: sumMoney(rows.map((row) => row.gstAmount)),
  gross: sumMoney(rows.map((row) => row.calculated.gross)),
  // Deductions and retention as the sheet adds them up: a retention bill's claim is its negative retention line there.
  deduction: sumMoney(rows.map((row) => sumMoney([row.calculated.totalDeduction, -(row.retentionClaimed ?? 0)]))),
  net: sumMoney(rows.map((row) => row.calculated.net)),
  received: sumMoney(rows.map((row) => row.calculated.received)),
  outstanding: sumMoney(rows.map((row) => row.calculated.outstanding)),
  retention: sumMoney(rows.flatMap((row) => [...row.deductions.filter((line) => line.code.startsWith('RET_')).map((line) => line.amount), -(row.retentionClaimed ?? 0)])),
});

interface Analysis {
  preview: ImportPreview;
  parsed: ParsedImportRow[];
  projects: ProjectRecord[];
  config: BillTrackingConfig;
}

async function analyse(context: BtContext, input: ImportPreviewInput): Promise<Analysis> {
  context.require('Import', 'Import');
  const config = await loadConfig(context.organizationId);
  const [projects, clients, existing] = await Promise.all([loadProjects(context, config.projectProfiles), loadClients(), loadScopedBills(context)]);
  const clientName = new Map(clients.map((client) => [client.id, client.name]));
  const grid = input.grid as ImportCell[][];
  const autoLayout = readSheetLayout(grid, input.headerRow);
  const columnMap = applyColumnOverrides(autoLayout.columnMap, input.columnOverrides);
  const used = new Set(Object.values(columnMap));
  const parsed = parseImportRows(
    grid,
    { headerRow: autoLayout.headerRow, columnMap },
    {
      projects: projects.map((project) => ({ id: project.id, name: project.name, code: project.code, clientName: project.clientName ?? (project.clientId ? clientName.get(project.clientId) : undefined), dgmOffice: project.dgmOffice })),
      billTypes: config.billTypes,
      billCategories: config.billCategories,
      deductionTypes: config.deductionTypes,
      projectMappings: config.projectMappings,
      tolerance: config.settings.tolerance,
      roundNetToRupee: config.settings.roundNetToRupee,
      piMarker: config.settings.piMarker,
    },
    { projectOverrides: input.projectOverrides, confirmedFuzzy: input.confirmedFuzzy },
  );

  const keys = existingKeys(existing);
  const rows: PreviewRow[] = parsed.rows.map((row, index) => {
    const duplicate = classifyDuplicate(row, keys, parsed.rows.slice(0, index));
    const chosen = input.rowActions[String(row.row)];
    const fallback = defaultRowAction(duplicate.kind);
    // "Update existing" only makes sense against a bill already in SEL LIVE.
    const action = chosen === 'update' && !duplicate.existingBillId ? fallback : (chosen ?? fallback);
    const { projectMatch: _match, raw: _raw, ...rest } = row;
    return { ...rest, duplicate, action };
  });

  const rowsByProject = new Map<string, number>();
  parsed.rows.forEach((row) => rowsByProject.set(projectKey(row.projectExcelName), (rowsByProject.get(projectKey(row.projectExcelName)) ?? 0) + 1));
  const selected = parsed.rows.filter((row, index) => rows[index].action !== 'skip');

  const preview: ImportPreview = {
    sheetName: input.sheetName,
    headerRow: autoLayout.headerRow,
    headings: autoLayout.headings,
    columnMap,
    unmappedHeadings: autoLayout.headings.filter((heading, index) => heading && !used.has(index)),
    missingRequired: IMPORT_COLUMNS.filter((column) => column.required && columnMap[column.key] === undefined).map((column) => column.label),
    rows,
    blankRows: parsed.blankRows,
    staleRows: parsed.staleRows,
    projects: parsed.projects.map((match) => ({
      ...match,
      key: projectKey(match.excelName),
      rows: rowsByProject.get(projectKey(match.excelName)) ?? 0,
      candidates: match.candidates.map((candidate) => ({ id: candidate.project.id, name: candidate.project.name, score: Math.round(candidate.score * 100) / 100 })),
    })),
    unknownBillTypes: parsed.unknownBillTypes,
    summary: {
      detected: rows.length,
      valid: rows.filter((row) => row.validation === 'valid').length,
      warning: rows.filter((row) => row.validation === 'warning').length,
      error: rows.filter((row) => row.validation === 'error').length,
      duplicateExact: rows.filter((row) => row.duplicate.kind === 'exact').length,
      duplicatePossible: rows.filter((row) => row.duplicate.kind === 'possible').length,
      toImport: rows.filter((row) => row.action === 'import' || row.action === 'import_new').length,
      toUpdate: rows.filter((row) => row.action === 'update').length,
      toSkip: rows.filter((row) => row.action === 'skip').length,
      undecided: rows.filter((row) => row.action === 'review').length,
      receipts: rows.filter((row) => row.action !== 'skip' && row.action !== 'update' && toPaise(row.calculated.received) !== 0).length,
    },
    excelTotals: excelTotals(selected),
    calculatedTotals: calculatedTotalsOf(selected),
  };
  return { preview, parsed: parsed.rows, projects, config };
}

export async function previewImport(context: BtContext, input: ImportPreviewInput): Promise<ImportPreview> {
  return (await analyse(context, input)).preview;
}

/* ── start ───────────────────────────────────────────────────────────────── */

interface StartOptions {
  rememberMappings: boolean;
  addUnknownBillTypes: boolean;
}

export async function startImport(context: BtContext, input: ImportPreviewInput, options: StartOptions): Promise<{ jobId: string; preview: ImportPreview }> {
  const { preview, parsed, config } = await analyse(context, input);
  if (preview.missingRequired.length) throw new BtError(`Map the required columns first: ${preview.missingRequired.join(', ')}.`);
  const blocking = preview.rows.filter((row) => row.action !== 'skip' && (row.validation === 'error' || row.action === 'review'));
  if (blocking.length) {
    throw new BtError(`${blocking.length} selected row(s) still have errors or an undecided duplicate (rows ${blocking.slice(0, 12).map((row) => row.row).join(', ')}${blocking.length > 12 ? '…' : ''}). Fix or skip them first.`, 422);
  }
  if (!preview.rows.some((row) => row.action !== 'skip')) throw new BtError('Every row is set to skip — there is nothing to import.');
  // A row's bill date, and the date of the receipt it brings in, must both be in open months.
  const closedMonth = (dateKey: string | undefined) => (dateKey && config.settings.closedMonths.includes(monthKeyOf(dateKey)) ? monthKeyOf(dateKey) : null);
  const closedOf = (row: PreviewRow) =>
    [closedMonth(row.billDate), row.action !== 'update' && toPaise(row.calculated.received) !== 0 ? closedMonth(row.receiptDate ?? row.billDate) : null].filter((month): month is string => Boolean(month));
  const closedRows = preview.rows.filter((row) => row.action !== 'skip' && closedOf(row).length);
  if (closedRows.length && !context.can('Settings', 'Close Month')) {
    throw new BtError(`${closedRows.length} row(s) are dated, or bring a receipt dated, in closed months (${[...new Set(closedRows.flatMap(closedOf))].join(', ')}). Reopen those months or skip the rows.`, 423);
  }

  const firestore = db();
  const jobRef = firestore.collection(BT_COLLECTIONS.importJobs).doc();
  const counterRef = firestore.collection(BT_COLLECTIONS.counters).doc(`${context.organizationId}_import`);
  const grid = input.grid as ImportCell[][];
  const financialYears = [...new Set(preview.rows.filter((row) => row.financialYear).map((row) => row.financialYear as string))];

  // Configuration first: the sub categories the rows will post to, and the mappings to remember.
  // A sub category the workbook introduces is created under its inferred main category for the
  // projects that use it; a known one used on a project it is not enabled for is enabled there.
  const imported = preview.rows.filter((row) => row.action !== 'skip' && row.billTypeName && row.projectId);
  const projectsUsing = (name: string) => [...new Set(imported.filter((row) => row.billTypeName === name).map((row) => row.projectId as string))];
  // Remembered for the next workbook: a project chosen by hand, or a suggestion the user confirmed — and
  // only for an Excel name some imported row uses. An unconfirmed guess, or one whose rows were all
  // skipped, is never remembered.
  const importedNames = new Set(imported.map((row) => projectKey(row.projectExcelName)));
  const confirmed = new Set(input.confirmedFuzzy);
  const toRemember = options.rememberMappings
    ? preview.projects.filter((match) => match.project && importedNames.has(match.key) && (match.kind === 'override' || (match.kind === 'fuzzy' && confirmed.has(match.key))))
    : [];
  if (options.addUnknownBillTypes || toRemember.length) {
    // Read fresh in a transaction, never the cached copy, and write only these two lists: a month closed
    // or a setting saved meanwhile is never reverted. `settings.updatedAt` moves on, so a Settings page
    // opened before the import is refused as stale instead of deleting what the import added.
    const ref = configRef(firestore, context.organizationId);
    const changed = await firestore.runTransaction(async (transaction) => {
      const snapshot = await transaction.get(ref);
      const fresh = withConfigDefaults(snapshot.exists ? (snapshot.data() as Partial<BillTrackingConfig>) : null);
      const billTypes: BillTypeMaster[] = fresh.billTypes.map((type) => ({ ...type, projectIds: [...type.projectIds] }));
      if (options.addUnknownBillTypes) {
        for (const name of preview.unknownBillTypes) {
          billTypes.push({ id: `bt-imp-${projectKey(name)}-${Date.now().toString(36)}`, ...provisionalBillType(name, fresh.billCategories, projectsUsing(name)) });
        }
        for (const row of imported) {
          if (!row.billTypeId) continue;
          const type = billTypes.find((entry) => entry.id === row.billTypeId);
          if (type && type.projectIds.length && !type.projectIds.includes(row.projectId as string)) type.projectIds.push(row.projectId as string);
        }
      }
      const mappings: ProjectNameMapping[] = [...fresh.projectMappings];
      for (const match of toRemember) {
        const project = match.project as NonNullable<typeof match.project>;
        const index = mappings.findIndex((entry) => entry.key === match.key);
        if (index >= 0 && mappings[index].projectId === project.id) continue;
        const entry: ProjectNameMapping = { key: match.key, excelName: match.excelName, projectId: project.id, projectName: project.name, createdBy: context.userId, createdAt: nowIso() };
        if (index >= 0) mappings[index] = entry;
        else mappings.push(entry);
      }
      if (JSON.stringify(billTypes) === JSON.stringify(fresh.billTypes) && JSON.stringify(mappings) === JSON.stringify(fresh.projectMappings)) return false;
      transaction.set(ref, clean({ billTypes, projectMappings: mappings, settings: { updatedAt: nowIso(), updatedBy: context.userId } }), { merge: true });
      return true;
    });
    if (changed) invalidateConfig(context.organizationId);
  }

  const jobNumber = await firestore.runTransaction(async (transaction) => {
    const counter = await transaction.get(counterRef);
    const next = (counter.exists ? Number(counter.data()?.value ?? 0) : 0) + 1;
    transaction.set(counterRef, { value: next, updatedAt: nowIso() }, { merge: true });
    return `IMP-${new Date().getFullYear()}-${String(next).padStart(4, '0')}`;
  });

  const job: Omit<StoredJob, 'id'> = clean({
    organizationId: context.organizationId,
    jobNumber,
    fileName: input.fileName,
    fileSize: input.fileSize,
    checksum: input.checksum,
    sheetName: input.sheetName,
    headerRow: preview.headerRow,
    headings: preview.headings,
    columnMap: preview.columnMap,
    financialYear: financialYears.length === 1 ? financialYears[0] : financialYears.join(', '),
    rowsDetected: preview.summary.detected,
    rowsValid: preview.summary.valid,
    rowsWarning: preview.summary.warning,
    rowsFailed: 0,
    rowsDuplicate: preview.summary.duplicateExact + preview.summary.duplicatePossible,
    rowsImported: 0,
    rowsUpdated: 0,
    rowsSkipped: preview.summary.toSkip,
    rowsPending: preview.summary.toImport + preview.summary.toUpdate,
    status: 'importing',
    excelTotals: preview.excelTotals,
    uploadedBy: context.userId,
    uploadedByName: context.userName,
    uploadedAt: nowIso(),
  });
  await jobRef.set(job);

  // Rows in batches of 400 (Firestore's batch limit is 500 writes).
  const byRow = new Map(parsed.map((row) => [row.row, row]));
  for (let start = 0; start < preview.rows.length; start += 400) {
    const batch = firestore.batch();
    for (const row of preview.rows.slice(start, start + 400)) {
      const parsedRow = byRow.get(row.row) as ParsedImportRow;
      const { projectMatch: _match, ...storedParsed } = parsedRow;
      batch.set(
        jobRef.collection(BT_COLLECTIONS.importRows).doc(String(row.row).padStart(5, '0')),
        clean({
          row: row.row,
          cells: grid[row.row - 1] ?? [],
          parsed: storedParsed,
          duplicate: row.duplicate,
          action: row.action,
          state: (row.action === 'skip' ? 'skipped' : 'pending') as ImportRowState,
          validation: row.validation,
          issues: row.issues,
        }),
      );
    }
    await batch.commit();
  }

  await logActivity(context, {
    entityType: 'import',
    entityId: jobRef.id,
    action: 'import_started',
    recordRef: jobNumber,
    summary: `Import ${jobNumber} started from ${input.fileName}: ${preview.summary.toImport} to import, ${preview.summary.toUpdate} to update, ${preview.summary.toSkip} skipped`,
  });
  return { jobId: jobRef.id, preview };
}

/** Keeps the original workbook alongside the job (never modified). */
export async function storeImportFile(context: BtContext, jobId: string, file: File): Promise<void> {
  context.require('Import', 'Import');
  const jobRef = db().collection(BT_COLLECTIONS.importJobs).doc(jobId);
  const job = (await jobRef.get()).data() as StoredJob | undefined;
  if (!job || job.organizationId !== context.organizationId) throw new BtError('Import job not found.', 404);
  if (file.size > 25 * 1024 * 1024) throw new BtError('Workbooks are limited to 25 MB.', 413);
  const bytes = Buffer.from(await file.arrayBuffer());
  const digest = Buffer.from(await globalThis.crypto.subtle.digest('SHA-256', bytes)).toString('hex');
  if (digest !== job.checksum) throw new BtError('This file does not match the workbook that was previewed.', 409);
  const storagePath = `bill-tracking/${context.organizationId}/imports/${jobId}/${job.fileName.replace(/[^A-Za-z0-9._-]+/g, '_')}`;
  await getFirebaseAdminBucket().file(storagePath).save(bytes, { contentType: file.type || 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', resumable: false });
  await jobRef.update({ storagePath });
}

/* ── process ─────────────────────────────────────────────────────────────── */

interface StoredRow {
  row: number;
  cells: ImportCell[];
  parsed: Omit<ParsedImportRow, 'projectMatch'>;
  duplicate: ReturnType<typeof classifyDuplicate>;
  action: ImportRowAction;
  state: ImportRowState;
  billId?: string;
  collectionId?: string;
  importVersion?: number;
  previous?: Partial<Bill>;
  error?: string;
  /** Why a row chosen for import was left out after all: added by someone else meanwhile, or the import abandoned. */
  skipReason?: string;
  issues: ParsedImportRow['issues'];
}

/** Every record a job creates carries its id: bills `imp-<job>-<row>`, their receipts `…-c` and releases `…-r`. */
const importedPrefix = (jobId: string) => `imp-${jobId}-`;
const importedBillId = (jobId: string, row: number) => `${importedPrefix(jobId)}${row}`;
/** The sub category a row without one is imported under. */
const UNCLASSIFIED = 'UNCLASSIFIED';
/** A row still to be imported: one imported, abandoned or rolled back meanwhile is left as it is. */
const isWaiting = (row: Pick<StoredRow, 'state'>) => row.state === 'pending' || row.state === 'failed';

function deductionsOf(row: StoredRow['parsed'], config: BillTrackingConfig): BillDeduction[] {
  return row.deductions.map((line, index) => {
    const type = config.deductionTypes.find((entry) => entry.code === line.code || entry.id === line.deductionTypeId);
    return clean({
      id: `d${index + 1}-${line.code}`,
      deductionTypeId: type?.id ?? line.deductionTypeId ?? line.code,
      deductionTypeName: type?.name ?? line.name,
      kind: type?.kind ?? 'other',
      amount: line.amount,
    });
  });
}

/**
 * The source values an "update existing" row writes, kept for the rollback — never receipts, never
 * workflow, never the transaction type (SEL LIVE knows a debit note or an advance better than the
 * sheet does, and a certified invoice may not become a note). The GST parts follow the GST total.
 */
const SHEET_FIELDS = ['taxableAmount', 'retentionClaimed', 'gstAmount', 'gstType', 'cgstAmount', 'sgstAmount', 'igstAmount', 'deductions', 'gstInvoiceNumber', 'billSerialNumber', 'serialNumber', 'billDate', 'financialYear', 'description', 'billTypeId', 'billTypeName', 'billCategory', 'billCategoryName', 'isRetentionBill', 'legacyStatus', 'importedNetAmount', 'importedTotalDeduction', 'importedReceived', 'targetWeek', 'receivedWeek', 'currentStage', 'remarks', 'typeV2', 'taxableOrAdvance', 'netMismatch', 'valueBasis', 'valueBase'] as const;
/** With what follows from them or marks the import itself: put back with them, but no change of the bill to report. */
const SOURCE_FIELDS = [...SHEET_FIELDS, 'workflowStatus', 'legacyTimestamp', 'searchTokens', 'importFingerprint', 'importJobId', 'importRowNumber'] as const;

/** The values a row gives its bill (`processImport`). */
type SheetValues = Pick<Bill, 'financialYear' | 'billDate' | 'billTypeName' | 'billCategory' | 'isRetentionBill' | 'taxableAmount' | 'gstAmount' | 'deductions'> & Partial<Bill>;

/**
 * What an "update existing" row changes on its bill. A sheet holds one figure per column, so what it
 * cannot say stays as the bill has it:
 *
 * - a blank text cell, a column the sheet does not have, a formula with no saved result;
 * - a retention bill's claim, when the row gives neither a claim nor a value billed in its place;
 * - the deduction lines of a column whose amount is the same (`updatedLines`);
 * - the GST split while its total is the same; another total is split the same way (`gstPartsFor`);
 * - the value basis: another taxable is the same share of another value, so its terms still hold.
 *
 * A sheet exported from SEL LIVE carries a certified bill's certified lines and claim. Those are the
 * certification's, which is kept: they must not overwrite the ones as raised, which the
 * raised-vs-certified comparison still needs.
 *
 * A key that comes back `undefined` is to be removed from the bill.
 */
function changesFromRow(bill: StoredBill, values: SheetValues, says: (key: ImportFieldKey) => boolean, config: BillTrackingConfig): Partial<Bill> {
  const { taxableAmount: _taxable, gstAmount: _gst, deductions: sheetLines, retentionClaimed: readClaim, financialYear, billTypeId, billTypeName, billCategory, billCategoryName, isRetentionBill, ...plain } = values;
  const taxableAmount = says('taxableAmount') ? values.taxableAmount : bill.taxableAmount;
  const gstAmount = says('gstAmount') ? values.gstAmount : bill.gstAmount;
  const billsValue = toPaise(taxableAmount) !== 0 || toPaise(gstAmount) !== 0;
  const typeGiven = billTypeName !== UNCLASSIFIED;
  // A row billing value under an ordinary sub category is no retention bill, whatever the bill was entered as.
  const isRetention = isRetentionBillOf(bill.transactionType, typeGiven ? { isRetentionBill } : bill) && !(typeGiven && !isRetentionBill && billsValue);

  const codes = new Map(config.deductionTypes.map((type) => [type.id, type.code]));
  const comparison: LineComparison = {
    codeOf: (line) => legacyDeductionCode(line.deductionTypeId, codes),
    says: (code) => DEDUCTION_IMPORT_COLUMNS.some((column) => column.deductionCode === code && says(column.key)),
  };
  const inRetentionColumn = (line: BillDeduction) => comparison.codeOf(line).startsWith('RET_');
  // A bill entered as a retention bill under an ordinary sub category: the row was not read for a claim.
  const split = isRetention && readClaim === undefined ? splitLegacyClaim(sheetLines, inRetentionColumn) : { claim: readClaim ?? 0, lines: sheetLines };
  const sheetClaim = split.claim > 0 ? split.claim : undefined;
  const isCertifiedCopy =
    Boolean(bill.certification) &&
    sameDeductionAmounts(split.lines, bill.certification?.deductions ?? [], comparison) &&
    (sheetClaim === undefined || toPaise(sheetClaim) === toPaise(effectiveRetentionClaim(bill)));
  // An old retention bill keeps its claim as a negative line; once it is read as the claim, the line goes.
  const storedLines = sheetClaim === undefined ? (bill.deductions ?? []) : (bill.deductions ?? []).filter((line) => !inRetentionColumn(line));
  const deductions = isCertifiedCopy ? (bill.deductions ?? []) : updatedLines(split.lines, storedLines, comparison);
  const claim = isCertifiedCopy ? bill.retentionClaimed : (sheetClaim ?? (isRetention && !billsValue ? bill.retentionClaimed : undefined));

  let basis: Pick<Partial<Bill>, 'valueBasis' | 'valueBase'> = {};
  if (bill.valueBasis && (isRetention || toPaise(taxableAmount) !== toPaise(bill.taxableAmount))) {
    const valueBasis = { ...bill.valueBasis, executedValue: valueFromTaxable(taxableAmount, bill.valueBasis) };
    // No value stands behind a taxable of zero or less, and a retention bill bills none.
    basis = isRetention || valueBasisProblem(valueBasis, taxableAmount) ? { valueBasis: undefined, valueBase: undefined } : { valueBasis, valueBase: billValueBase({ taxableAmount, valueBasis }) };
  }

  return {
    ...clean(plain),
    ...(typeGiven ? clean({ billTypeId, billTypeName, billCategory, billCategoryName }) : {}),
    isRetentionBill: isRetention,
    // The year follows the date; an approver may have filed the bill under another, so it moves only with the date.
    ...(values.billDate === bill.billDate ? {} : { financialYear }),
    taxableAmount,
    gstAmount,
    ...gstPartsFor(bill, gstAmount),
    deductions,
    ...(claim === bill.retentionClaimed ? {} : { retentionClaimed: claim }),
    ...basis,
  };
}

export interface ProcessResult {
  job: ImportJobRecord;
  processed: number;
  /** What became of the rows of this call. */
  outcome: { imported: number; updated: number; skipped: number; failed: number };
  /** The last row tried, to go on after (`afterRow`). */
  lastRow: number;
  /** Rows of the same kind are left beyond it. */
  hasMore: boolean;
}

/**
 * Imports the next rows of a job: the pending ones, or — `retryFailed` — the failed ones, whose cause may
 * since be fixed (a reopened month, a project granted). A row that fails again stays failed, so a retry
 * goes on after the last row it tried (`afterRow`) and each failed row is tried once per press.
 */
export async function processImport(context: BtContext, jobId: string, chunkSize: number, retryFailed = false, afterRow = 0): Promise<ProcessResult> {
  context.require('Import', 'Import');
  const firestore = db();
  const jobRef = firestore.collection(BT_COLLECTIONS.importJobs).doc(jobId);
  const jobSnapshot = await jobRef.get();
  const job = jobSnapshot.data() as StoredJob | undefined;
  if (!job || job.organizationId !== context.organizationId) throw new BtError('Import job not found.', 404);
  if (job.status === 'rolled_back') throw new BtError('This import was rolled back.', 409);

  const config = await loadConfig(context.organizationId);
  const projects = await loadProjects(context, config.projectProfiles);
  const clients = await loadClients();
  const projectById = new Map(projects.map((project) => [project.id, project]));
  const options = calculationOptions(config);

  const live = liveBillsReader(context);

  // Sorted here rather than with orderBy so the rows subcollection needs no composite index.
  const candidates = await jobRef.collection(BT_COLLECTIONS.importRows).where('state', '==', retryFailed ? 'failed' : 'pending').get();
  const waiting = candidates.docs.filter((doc) => Number(doc.data().row) > afterRow).sort((a, b) => Number(a.data().row) - Number(b.data().row));
  const pending = waiting.slice(0, chunkSize);
  const outcome: ProcessResult['outcome'] = { imported: 0, updated: 0, skipped: 0, failed: 0 };
  let lastRow = afterRow;

  for (const rowDoc of pending) {
    const stored = rowDoc.data() as StoredRow;
    const row = stored.parsed;
    lastRow = stored.row;
    try {
      const project = row.projectId ? projectById.get(row.projectId) : undefined;
      if (!project) throw new BtError(`Project for "${row.projectExcelName}" is not available to you.`);
      if (!row.billDate) throw new BtError('Bill date missing.');
      if (config.settings.closedMonths.includes(monthKeyOf(row.billDate)) && !context.can('Settings', 'Close Month')) throw new BtError(`${monthKeyOf(row.billDate)} is closed.`);
      const billType = config.billTypes.find((type) => type.id === row.billTypeId) ?? (row.billTypeName ? matchBillType(row.billTypeName, config.billTypes, project.id) : undefined);
      const category = config.billCategories.find((entry) => entry.id === (billType?.categoryId ?? row.billCategory));
      const client = project.clientId ? clients.find((entry) => entry.id === project.clientId) : undefined;
      const deductions = deductionsOf(row, config);
      const sourceValues = {
        financialYear: row.financialYear ?? financialYearOf(row.billDate),
        serialNumber: row.serialNumber,
        billSerialNumber: row.billSerialNumber,
        transactionType: row.transactionType,
        gstInvoiceNumber: row.gstInvoiceNumber,
        billDate: row.billDate,
        description: row.description,
        billTypeId: billType?.id,
        billTypeName: billType?.name ?? row.billTypeName ?? UNCLASSIFIED,
        billCategory: billType?.categoryId ?? row.billCategory,
        billCategoryName: category?.name,
        isRetentionBill: billType?.isRetentionBill ?? row.isRetentionBill,
        taxableAmount: row.taxableAmount,
        // A retention bill's claim — the sheet's negative retention line, read as one (`parseImportRows`).
        retentionClaimed: row.retentionClaimed,
        gstAmount: row.gstAmount,
        deductions,
        targetWeek: row.targetWeek,
        receivedWeek: row.receivedWeek,
        currentStage: row.stage,
        remarks: row.remarks,
        typeV2: row.typeV2,
        taxableOrAdvance: row.taxableOrAdvance,
        legacyStatus: row.legacyStatus,
        legacyTimestamp: row.legacyTimestamp,
        importedNetAmount: row.imported.netAmount,
        importedTotalDeduction: row.imported.totalDeduction,
        importedReceived: row.imported.received,
        // The sheet's net against the net of its own deduction columns — the bill as raised. Never the
        // totals below: a certified bill being updated is paid against its certified deductions.
        netMismatch: row.netMismatch && row.imported.netAmount !== undefined ? { imported: row.imported.netAmount, calculated: row.calculated.net } : undefined,
      };

      if (stored.action === 'update') {
        const billId = stored.duplicate.existingBillId as string;
        const billRef = firestore.collection(BT_COLLECTIONS.bills).doc(billId);
        const updated = await firestore.runTransaction(async (transaction): Promise<StoredBill | undefined> => {
          const [billSnapshot, rowSnapshot] = await transaction.getAll(billRef, rowDoc.ref);
          if (!isWaiting(rowSnapshot.data() as StoredRow)) return undefined;
          const bill = { ...(billSnapshot.data() as StoredBill), id: billId };
          if (!billSnapshot.exists || bill.organizationId !== context.organizationId || bill.isDeleted) throw new BtError('The bill to update no longer exists.');
          context.require('Bills', 'Edit', bill.projectId);
          // The month the bill is dated in now must be open too, not only the sheet's date for it.
          if (config.settings.closedMonths.includes(monthKeyOf(bill.billDate)) && !context.can('Settings', 'Close Month')) {
            throw new BtError(`This bill is dated in ${monthKeyOf(bill.billDate)}, which is closed.`, 423);
          }
          const previous = Object.fromEntries(SOURCE_FIELDS.map((key) => [key, bill[key] ?? null]));
          const { transactionType: _sheetType, netMismatch: sheetMismatch, ...sheetValues } = sourceValues;
          const fromRow = changesFromRow(bill, sheetValues, (key) => sheetSays(job.columnMap, stored.cells, key), config);
          const merged: StoredBill = { ...bill, ...fromRow };
          // The same lock as the bill form's: a bill past its amount-lock step changes its figures only
          // with Edit After Approval. Without it the row is left, failed, for someone who holds it.
          const changes = protectedChanges(bill, merged);
          if (changes.length && amountsLocked(bill, config.settings) && !context.can('Bills', 'Edit After Approval', bill.projectId)) {
            const at = bill.workflowStatus === 'returned' ? (bill.returnedFrom ?? 'draft') : bill.workflowStatus;
            throw new BtError(`This bill is at “${stepLabel(config.settings, at)}”: changing ${changes.join(', ')} needs Edit After Approval, so the row was left for someone who holds it.`, 403);
          }
          const totals = deriveBillTotals(merged, options);
          // What the sheet could not say was kept, so its net may be the bill's though its own columns do not add up to it.
          const agrees = sheetMismatch && [totals.raisedNetReceivable, totals.netReceivable].some((net) => compareNet(net, sheetMismatch.imported, options.tolerance).matches);
          merged.netMismatch = agrees ? undefined : sheetMismatch;
          const releases = await readReleases(transaction, [merged]);
          // Money owed again on a closed bill puts it back to work, as an edit does.
          const reopened = reopenedStep(bill, totals, config.settings);
          const version = (bill.version ?? 1) + 1;
          transaction.update(billRef, {
            ...Object.fromEntries(Object.entries({ ...fromRow, netMismatch: merged.netMismatch }).map(([key, value]) => [key, value === undefined ? FieldValue.delete() : clean(value)])),
            ...derivedFields(totals),
            ...(reopened ? { workflowStatus: reopened } : {}),
            searchTokens: buildSearchTokens(merged),
            importJobId: jobId,
            importRowNumber: row.row,
            importFingerprint: row.fingerprint,
            version,
            updatedAt: nowIso(),
            updatedBy: context.userId,
            updatedByName: context.userName,
          });
          transaction.update(rowDoc.ref, { state: 'updated', billId, importVersion: version, previous: clean(previous), error: FieldValue.delete() });
          syncReleases(transaction, context, { ...merged, netReceivable: totals.netReceivable }, releases.get(billId), config);
          logReopened(transaction, context, bill, reopened, config.settings, 'the workbook changed its amounts');
          logActivityTx(transaction, context, {
            entityType: 'bill', entityId: billId, billId, projectId: bill.projectId, action: 'bill_updated_by_import', recordRef: billRecordRef(merged),
            summary: `Updated from ${job.fileName} row ${row.row} (${job.jobNumber})`,
            ...diffFields({ ...bill }, { ...merged, netReceivable: totals.netReceivable }, [...SHEET_FIELDS, 'netReceivable']),
          });
          return { ...merged, ...derivedFields(totals), importJobId: jobId, importFingerprint: row.fingerprint };
        });
        if (updated) {
          live.keep(updated);
          outcome.updated += 1;
        }
        continue;
      }

      // import / import_new
      const billId = importedBillId(jobId, row.row);
      const billRef = firestore.collection(BT_COLLECTIONS.bills).doc(billId);
      const repeated = duplicateSinceStart(await live.of(project.id), stored, job, jobId, billId);
      if (repeated) {
        await rowDoc.ref.update({ state: 'skipped', duplicate: clean(repeated.duplicate), skipReason: repeated.reason, error: FieldValue.delete() });
        outcome.skipped += 1;
        continue;
      }
      const againstInvoice = isNoteType(row.transactionType) ? invoiceNamed(await live.of(project.id), row.description) : undefined;
      const hasReceipt = toPaise(row.calculated.received) !== 0;
      // The receipt is checked against its own date, as a receipt recorded by hand is.
      const receiptMonth = hasReceipt ? monthKeyOf(row.receiptDate ?? (row.billDate as string)) : null;
      if (receiptMonth && config.settings.closedMonths.includes(receiptMonth) && !context.can('Settings', 'Close Month')) throw new BtError(`The receipt is dated in ${receiptMonth}, which is closed.`, 423);
      const collectionRef = firestore.collection(BT_COLLECTIONS.collections).doc(`${billId}-c`);
      const imported = await firestore.runTransaction(async (transaction): Promise<LiveBill | undefined> => {
        const [existing, rowSnapshot] = await transaction.getAll(billRef, rowDoc.ref);
        if (!isWaiting(rowSnapshot.data() as StoredRow)) return undefined;
        if (existing.exists) {
          // A previous attempt committed the bill but not the row state: record it, don't duplicate.
          transaction.update(rowDoc.ref, { state: 'imported', billId, importVersion: Number(existing.data()?.version ?? 1), error: FieldValue.delete() });
          return { ...(existing.data() as StoredBill), id: billId };
        }
        context.require('Bills', 'Add', project.id);
        const receiptDate = row.receiptDate ?? row.billDate as string;
        const collections = hasReceipt ? [clean({ collectionId: collectionRef.id, receiptDate, amount: row.calculated.received, status: 'verified' as const })] : [];
        const totals = deriveBillTotals({ taxableAmount: row.taxableAmount, gstAmount: row.gstAmount, retentionClaimed: row.retentionClaimed, deductions, collections }, options);
        const dueDate = computeDueDate(row.billDate as string, project, client, config);
        const bill: Omit<StoredBill, 'id'> = clean({
          ...sourceValues,
          organizationId: context.organizationId,
          dueDate,
          originalDueDate: dueDate,
          againstBillId: againstInvoice?.id,
          againstBillRef: againstInvoice ? againstInvoice.gstInvoiceNumber || againstInvoice.billSerialNumber : undefined,
          againstBillDate: againstInvoice?.billDate,
          projectId: project.id,
          projectNameSnapshot: project.name,
          clientId: project.clientId,
          clientNameSnapshot: client?.name ?? project.clientName,
          dgmOffice: project.dgmOffice,
          ...derivedFields(totals),
          lastReceiptDate: totals.lastReceiptDate,
          collections,
          // Legacy bills were raised long ago; they enter at follow-up (or closed when paid).
          workflowStatus: totals.paymentStatus === 'received' ? 'closed' : 'payment_followup',
          source: 'excel_import',
          importJobId: jobId,
          importRowNumber: row.row,
          importFingerprint: row.fingerprint,
          searchTokens: buildSearchTokens({ ...sourceValues, projectNameSnapshot: project.name, clientNameSnapshot: client?.name ?? project.clientName, dgmOffice: project.dgmOffice }),
          version: 1,
          createdAt: nowIso(),
          createdBy: context.userId,
          createdByName: context.userName,
          updatedAt: nowIso(),
          updatedBy: context.userId,
          updatedByName: context.userName,
          isDeleted: false,
        });
        transaction.set(billRef, bill);
        if (hasReceipt) {
          const collection: Omit<BillCollection, 'id'> & { organizationId: string } = clean({
            organizationId: context.organizationId,
            financialYear: financialYearOf(receiptDate),
            receiptDate,
            amount: row.calculated.received,
            allocatedAmount: row.calculated.received,
            unallocatedAmount: 0,
            allocations: [clean({ billId, billSerialNumber: row.billSerialNumber, gstInvoiceNumber: row.gstInvoiceNumber, projectId: project.id, projectNameSnapshot: project.name, amount: row.calculated.received })],
            billIds: [billId],
            projectIds: [project.id],
            clientId: project.clientId,
            remarks: `Imported from ${job.fileName} row ${row.row}${row.receiptDate ? '' : ' (no receipt date on the sheet — bill date used)'}`,
            status: 'verified',
            source: 'excel_import',
            importJobId: jobId,
            createdBy: context.userId,
            createdByName: context.userName,
            createdAt: nowIso(),
            verifiedBy: context.userId,
            verifiedByName: context.userName,
            verifiedAt: nowIso(),
            updatedAt: nowIso(),
          });
          transaction.set(collectionRef, collection);
          if (bill.isRetentionBill) {
            transaction.set(firestore.collection(BT_COLLECTIONS.retention).doc(`${billId}-r`), clean({
              organizationId: context.organizationId, projectId: project.id, projectNameSnapshot: project.name, retentionBillId: billId, collectionId: collectionRef.id,
              kind: 'retention_invoice', releaseDate: receiptDate, amount: releasedByReceipt({ retentionClaimed: row.retentionClaimed, netReceivable: totals.netReceivable }, row.calculated.received), remarks: `Imported receipt on retention bill (row ${row.row})`,
              status: 'active', createdBy: context.userId, createdByName: context.userName, createdAt: nowIso(),
            }));
          }
        }
        transaction.update(rowDoc.ref, { state: 'imported', billId, collectionId: hasReceipt ? collectionRef.id : FieldValue.delete(), importVersion: 1, error: FieldValue.delete() });
        logActivityTx(transaction, context, {
          entityType: 'bill', entityId: billId, billId, projectId: project.id, action: 'bill_imported', recordRef: billRecordRef(row),
          summary: `Imported from ${job.fileName} row ${row.row} (${job.jobNumber})`, next: { netReceivable: totals.netReceivable, received: totals.totalReceived },
        });
        return { ...bill, id: billId };
      });
      if (imported) {
        live.keep(imported);
        outcome.imported += 1;
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Import failed';
      console.error(`[bill-tracking:import] job ${jobId} row ${stored.row}: ${error instanceof BtError ? message : (error as Error)?.name ?? 'error'}`);
      await rowDoc.ref.update({ state: 'failed', error: message.slice(0, 500) });
      outcome.failed += 1;
    }
  }

  const refreshed = await refreshJobCounts(jobRef);
  if (refreshed.rowsPending === 0) await linkLeftoverNotes(context, jobId, refreshed, live);
  return { job: refreshed, processed: pending.length, outcome, lastRow, hasMore: waiting.length > pending.length };
}

/**
 * The live bills of a project, read once per run and kept up to date with what the run itself writes:
 * a row may repeat one of them, and a note names one of them. Only the fields those two need.
 */
interface LiveBills {
  of: (projectId: string) => Promise<LiveBill[]>;
  /** A bill the run has just created or updated. */
  keep: (bill: LiveBill) => void;
}

function liveBillsReader(context: BtContext): LiveBills {
  const byProject = new Map<string, LiveBill[]>();
  return {
    of: async (projectId) => {
      const known = byProject.get(projectId);
      if (known) return known;
      const found = await db().collection(BT_COLLECTIONS.bills).where('organizationId', '==', context.organizationId).where('projectId', '==', projectId).where('isDeleted', '==', false).select(...LIVE_BILL_FIELDS).get();
      const bills = found.docs.map((doc) => ({ ...(doc.data() as Omit<LiveBill, 'id'>), id: doc.id }));
      byProject.set(projectId, bills);
      return bills;
    },
    keep: (bill) => {
      const known = byProject.get(bill.projectId);
      if (!known) return;
      const index = known.findIndex((entry) => entry.id === bill.id);
      if (index >= 0) known[index] = bill;
      else known.push(bill);
    },
  };
}

/**
 * The invoice a legacy credit/debit note names in its description ("Against Inv No -OD-168/…"), when it
 * is in SEL LIVE for the same project.
 */
function invoiceNamed(bills: readonly LiveBill[], description: string | undefined): LiveBill | undefined {
  const key = projectKey(againstInvoiceFromDescription(description) ?? '');
  return key ? bills.find((bill) => !isNoteType(bill.transactionType) && projectKey(bill.gstInvoiceNumber ?? '') === key) : undefined;
}

/**
 * The bill a row about to be created would repeat, when it came after the import started — duplicates are
 * decided on the preview, and a paused job may be resumed days later. The same rules as the preview's
 * (`classifyDuplicate`). Left out: this import's own bills, since repeats within the file were shown on
 * the preview; and, for a row the user chose to import although it was a duplicate, the bills there then.
 */
function duplicateSinceStart(bills: readonly LiveBill[], stored: StoredRow, job: Pick<StoredJob, 'uploadedAt'>, jobId: string, billId: string): { duplicate: StoredRow['duplicate']; reason: string } | undefined {
  // Created by an earlier attempt that did not get to mark the row: it is this row, not a repeat of it.
  if (bills.some((bill) => bill.id === billId)) return undefined;
  const isDecided = stored.duplicate.kind !== 'new';
  const since = bills.filter((bill) => bill.importJobId !== jobId && !bill.id.startsWith(importedPrefix(jobId)) && (!isDecided || bill.createdAt >= job.uploadedAt));
  const duplicate = classifyDuplicate(stored.parsed as ParsedImportRow, existingKeys(since), []);
  if (duplicate.kind === 'new') return undefined;
  const found = since.find((bill) => bill.id === duplicate.existingBillId);
  const reference = (found && billRecordRef(found)) || 'no number';
  const reason =
    duplicate.kind === 'exact'
      ? `Left out: this bill (${reference}) was added to SEL LIVE after this import started.`
      : `Left out: a bill with the same project, type and invoice/bill number (${reference}) was added or changed after this import started, with another date or amount. Import the workbook again to update that bill or add this row as a new one.`;
  return { duplicate, reason };
}

/**
 * Links the notes an import brought in before the invoice they name: one listed above its invoice, or
 * whose invoice failed and was retried. Run when no row is left to import. A note changed since is left
 * to whoever changed it. The link is the import's own work, so the row's version moves with the bill's
 * and a rollback still sees a bill nobody has touched.
 */
async function linkLeftoverNotes(context: BtContext, jobId: string, job: ImportJobRecord, live: LiveBills): Promise<void> {
  const firestore = db();
  const jobRef = firestore.collection(BT_COLLECTIONS.importJobs).doc(jobId);
  const rows = await jobRef.collection(BT_COLLECTIONS.importRows).where('state', '==', 'imported').select('row', 'billId', 'importVersion', 'parsed.transactionType', 'parsed.description').get();
  const named = rows.docs.filter((doc) => {
    const { parsed } = doc.data() as StoredRow;
    return isNoteType(parsed.transactionType) && againstInvoiceFromDescription(parsed.description);
  });
  for (const rowDoc of named) {
    const row = rowDoc.data() as StoredRow;
    const billRef = firestore.collection(BT_COLLECTIONS.bills).doc(row.billId as string);
    try {
      const isUnlinked = (bill: StoredBill | undefined): bill is StoredBill => Boolean(bill && !bill.isDeleted && !bill.againstBillId && (bill.version ?? 1) === (row.importVersion ?? 1));
      const note = (await billRef.get()).data() as StoredBill | undefined;
      if (!isUnlinked(note)) continue;
      const invoice = invoiceNamed(await live.of(note.projectId), row.parsed.description);
      if (!invoice) continue;
      const reference = invoice.gstInvoiceNumber || invoice.billSerialNumber;
      await firestore.runTransaction(async (transaction) => {
        const bill = (await transaction.get(billRef)).data() as StoredBill | undefined;
        if (!isUnlinked(bill)) return;
        const version = (bill.version ?? 1) + 1;
        transaction.update(billRef, clean({ againstBillId: invoice.id, againstBillRef: reference, againstBillDate: invoice.billDate, version, updatedAt: nowIso(), updatedBy: context.userId, updatedByName: context.userName }));
        transaction.update(rowDoc.ref, { importVersion: version });
        logActivityTx(transaction, context, {
          entityType: 'bill', entityId: billRef.id, billId: billRef.id, projectId: bill.projectId, action: 'note_linked_by_import', recordRef: billRecordRef(bill),
          summary: `Linked to invoice ${reference}, named in its description (${job.jobNumber} row ${row.row})`,
        });
      });
    } catch (error) {
      // The rows are in; a note left unlinked can be linked by hand, so the import is not failed for it.
      console.error(`[bill-tracking:import] job ${jobId} row ${row.row}: note not linked: ${(error as Error)?.name ?? 'error'}`);
    }
  }
}

/* ── abandon ─────────────────────────────────────────────────────────────── */

/**
 * Ends an import with rows still pending: they are left out, and what was imported stays. The job then
 * counts as partly imported, so it can be rolled back — which a running one cannot.
 */
export async function abandonImport(context: BtContext, jobId: string): Promise<{ job: ImportJobRecord; skipped: number }> {
  context.require('Import', 'Import');
  const firestore = db();
  const jobRef = firestore.collection(BT_COLLECTIONS.importJobs).doc(jobId);
  const job = (await jobRef.get()).data() as StoredJob | undefined;
  if (!job || job.organizationId !== context.organizationId) throw new BtError('Import job not found.', 404);
  if (job.status !== 'importing') throw new BtError('This import has already finished, so there is nothing to abandon.', 409);

  const pending = await jobRef.collection(BT_COLLECTIONS.importRows).where('state', '==', 'pending').select('state').get();
  let skipped = 0;
  for (const group of chunked(pending.docs, 200)) {
    // Read again with the write: the import may be running in another tab, and a row it has just imported stays imported.
    skipped += await firestore.runTransaction(async (transaction) => {
      const rows = (await transaction.getAll(...group.map((doc) => doc.ref))).filter((row) => (row.data() as StoredRow | undefined)?.state === 'pending');
      for (const row of rows) transaction.update(row.ref, { state: 'skipped', skipReason: 'Left out: the import was abandoned before it reached this row.' });
      return rows.length;
    });
  }
  await jobRef.update({ abandonedAt: nowIso(), abandonedBy: context.userId, abandonedByName: context.userName });
  const refreshed = await refreshJobCounts(jobRef);
  await linkLeftoverNotes(context, jobId, refreshed, liveBillsReader(context));
  await logActivity(context, {
    entityType: 'import',
    entityId: jobId,
    action: 'import_abandoned',
    recordRef: job.jobNumber,
    summary: `Import ${job.jobNumber} abandoned: ${skipped} row(s) left out, ${refreshed.rowsImported} imported and ${refreshed.rowsUpdated} updated before that`,
  });
  return { job: refreshed, skipped };
}

async function refreshJobCounts(jobRef: DocumentReference): Promise<ImportJobRecord> {
  const [current, rows] = await Promise.all([jobRef.get(), jobRef.collection(BT_COLLECTIONS.importRows).select('state', 'duplicate.kind').get()]);
  const job = { ...(current.data() as ImportJobRecord), id: current.id };
  const count = (state: ImportRowState) => rows.docs.filter((doc) => doc.data().state === state).length;
  const pending = count('pending');
  const failed = count('failed');
  const update = {
    rowsImported: count('imported'),
    rowsUpdated: count('updated'),
    rowsSkipped: count('skipped'),
    rowsFailed: failed,
    rowsPending: pending,
    // A row may be found a duplicate only when its turn comes (`duplicateSinceStart`).
    rowsDuplicate: rows.docs.filter((doc) => ['exact', 'possible'].includes((doc.data() as StoredRow).duplicate?.kind)).length,
    status: (pending > 0 ? 'importing' : failed > 0 || job.abandonedAt ? 'partial' : 'completed') as BillImportJob['status'],
    ...(pending === 0 ? { completedAt: nowIso() } : {}),
  };
  await jobRef.update(update);
  return { ...job, ...update };
}

/* ── history, rows, rollback ─────────────────────────────────────────────── */

export async function listImportJobs(context: BtContext): Promise<ImportJobRecord[]> {
  context.require('Import', 'View');
  const snapshot = await db().collection(BT_COLLECTIONS.importJobs).where('organizationId', '==', context.organizationId).get();
  return snapshot.docs
    .map((doc) => {
      const { columnMap: _map, ...job } = doc.data() as StoredJob;
      return { ...job, id: doc.id };
    })
    .sort((a, b) => b.uploadedAt.localeCompare(a.uploadedAt));
}

export async function loadImportJob(context: BtContext, jobId: string): Promise<{ job: ImportJobRecord; rows: StoredRow[] }> {
  context.require('Import', 'View');
  const jobRef = db().collection(BT_COLLECTIONS.importJobs).doc(jobId);
  const snapshot = await jobRef.get();
  const job = snapshot.data() as StoredJob | undefined;
  if (!job || job.organizationId !== context.organizationId) throw new BtError('Import job not found.', 404);
  const rows = await jobRef.collection(BT_COLLECTIONS.importRows).orderBy('row').get();
  return { job: { ...job, id: snapshot.id }, rows: rows.docs.map((doc) => doc.data() as StoredRow) };
}

export async function rollbackImport(context: BtContext, jobId: string, reason: string): Promise<{ deleted: number; restored: number }> {
  context.require('Import', 'Rollback');
  const firestore = db();
  const config = await loadConfig(context.organizationId);
  const { job, rows } = await loadImportJob(context, jobId);
  if (job.status === 'rolled_back') throw new BtError('This import has already been rolled back.', 409);
  if (job.status === 'importing') throw new BtError('Finish or abandon the running import before rolling it back.', 409);
  const touched = rows.filter((row) => row.state === 'imported' || row.state === 'updated');

  // Refuse if anything the import wrote has been worked on since. A bill it updated may have had
  // receipts before the import — its version alone says whether anything happened since.
  const changed: string[] = [];
  const closed = new Set<string>();
  const created: StoredBill[] = [];
  const isClosed = (dateKey: unknown) => typeof dateKey === 'string' && config.settings.closedMonths.includes(monthKeyOf(dateKey));
  for (const group of chunked(touched, 100)) {
    const snapshots = await firestore.getAll(...group.map((row) => firestore.collection(BT_COLLECTIONS.bills).doc(row.billId as string)));
    snapshots.forEach((snapshot, index) => {
      const row = group[index];
      const bill = snapshot.data() as StoredBill | undefined;
      if (!bill) return;
      context.requireProject(bill.projectId);
      if (row.state === 'imported') created.push({ ...bill, id: snapshot.id });
      if ((bill.version ?? 1) !== (row.importVersion ?? 1) || (row.state === 'imported' && bill.collections.some((entry) => !entry.collectionId.startsWith(importedPrefix(jobId))))) {
        changed.push(`row ${row.row} (${bill.gstInvoiceNumber || bill.billSerialNumber || snapshot.id})`);
      }
      // Rolling back deletes or rewrites records dated in these months: a month closed since is respected.
      const dates = row.state === 'imported' ? [bill.billDate, row.collectionId ? (row.parsed.receiptDate ?? row.parsed.billDate) : undefined] : [bill.billDate, row.previous?.billDate];
      for (const date of dates) if (isClosed(date)) closed.add(monthKeyOf(date as string));
    });
  }
  if (changed.length) {
    throw new BtError(`${changed.length} bill(s) from this import have been changed since (${changed.slice(0, 8).join(', ')}${changed.length > 8 ? '…' : ''}). Roll back is refused so that later work is not lost.`, 409, { changed });
  }
  const { inTheWay, ownReleases } = await restingOn(context, jobId, created);
  if (inTheWay.length) {
    throw new BtError(`${inTheWay.length} bill(s) from this import have records added since (${inTheWay.slice(0, 8).join('; ')}${inTheWay.length > 8 ? '…' : ''}). Delete or re-link the notes, and cancel the receipts and releases, before rolling back.`, 409, { inTheWay });
  }
  if (closed.size && !context.can('Settings', 'Close Month')) {
    throw new BtError(`Rolling back would change bills or receipts dated in closed months (${[...closed].sort().join(', ')}). Reopen those months first.`, 423);
  }

  let deleted = 0;
  let restored = 0;
  const billRefOf = (row: StoredRow) => firestore.collection(BT_COLLECTIONS.bills).doc(row.billId as string);
  const rowRefOf = (row: StoredRow) => firestore.collection(BT_COLLECTIONS.importJobs).doc(jobId).collection(BT_COLLECTIONS.importRows).doc(String(row.row).padStart(5, '0'));
  for (const group of chunked(touched.filter((row) => row.state === 'imported'), 120)) {
    const batch = firestore.batch();
    for (const row of group) {
      batch.update(billRefOf(row), { isDeleted: true, deletedAt: nowIso(), deletedBy: context.userId, deleteReason: `Import ${job.jobNumber} rolled back: ${reason}`, paymentStatus: 'cancelled', outstandingAmount: 0, updatedAt: nowIso() });
      if (row.collectionId) {
        batch.update(firestore.collection(BT_COLLECTIONS.collections).doc(row.collectionId), { status: 'cancelled', cancelledBy: context.userId, cancelledAt: nowIso(), cancelReason: `Import rolled back: ${reason}`, updatedAt: nowIso() });
      }
      const releaseId = `${row.billId}-r`;
      if (ownReleases.has(releaseId)) {
        batch.update(firestore.collection(BT_COLLECTIONS.retention).doc(releaseId), { status: 'cancelled', cancelledBy: context.userId, cancelledAt: nowIso(), cancelReason: 'Import rolled back' });
      }
      batch.update(rowRefOf(row), { state: 'rolled_back' });
      deleted += 1;
    }
    await batch.commit();
  }
  // A bill put back takes its totals, and the releases its receipts made, with it.
  for (const group of chunked(touched.filter((row) => row.state === 'updated'), 40)) {
    restored += await firestore.runTransaction(async (transaction) => {
      const snapshots = await transaction.getAll(...group.map(billRefOf));
      const bills = group.flatMap((row, index) => {
        if (!row.previous || !snapshots[index].exists) return [];
        const bill = { ...(snapshots[index].data() as StoredBill), id: snapshots[index].id };
        const merged: StoredBill = { ...bill, ...row.previous };
        const totals = deriveBillTotals(merged, calculationOptions(config));
        return [{ row, previous: row.previous, version: (bill.version ?? 1) + 1, merged: { ...merged, netReceivable: totals.netReceivable }, totals }];
      });
      const releases = await readReleases(transaction, bills.map((entry) => entry.merged));
      for (const { row, previous, version, merged, totals } of bills) {
        transaction.update(billRefOf(row), clean({
          ...Object.fromEntries(Object.entries(previous).map(([key, value]) => [key, value === null ? FieldValue.delete() : value])),
          // An import made before the tokens were kept: worked out again from the values put back.
          ...(previous.searchTokens ? {} : { searchTokens: buildSearchTokens(merged) }),
          ...derivedFields(totals),
          version,
          updatedAt: nowIso(),
          updatedBy: context.userId,
        }));
        syncReleases(transaction, context, merged, releases.get(merged.id), config);
      }
      for (const row of group) transaction.update(rowRefOf(row), { state: 'rolled_back' });
      return bills.length;
    });
  }
  await firestore.collection(BT_COLLECTIONS.importJobs).doc(jobId).update({ status: 'rolled_back', rolledBackAt: nowIso(), rolledBackBy: context.userId, rollbackReason: reason });
  await logActivity(context, { entityType: 'import', entityId: jobId, action: 'import_rolled_back', recordRef: job.jobNumber, summary: `Import ${job.jobNumber} rolled back: ${deleted} bill(s) removed, ${restored} restored`, reason });
  return { deleted, restored };
}

/**
 * What has come to rest, since the import, on the bills it created: credit and debit notes, receipts and
 * retention releases. The things a bill cannot be deleted under (`dependentsOf`), read for all of them
 * together — an import is hundreds of bills — and leaving out what this import brought in itself, which
 * goes with them (`ownReleases`: its releases still active).
 */
async function restingOn(context: BtContext, jobId: string, bills: readonly StoredBill[]): Promise<{ inTheWay: string[]; ownReleases: Set<string> }> {
  const isOwn = (id: string) => id.startsWith(importedPrefix(jobId));
  const pointingAt = async (collection: string, field: string) => {
    const snapshots = await Promise.all(chunked(bills.map((bill) => bill.id), 30).map((ids) => db().collection(collection).where(field, 'in', ids).get()));
    return snapshots.flatMap((snapshot) => snapshot.docs.map((doc) => ({ ...doc.data(), id: doc.id }) as Record<string, unknown> & { id: string })).filter((entry) => entry.organizationId === context.organizationId);
  };
  const [notesAgainst, notesSettling, releasedBy, releasedAgainst] = await Promise.all([
    pointingAt(BT_COLLECTIONS.bills, 'againstBillId'),
    pointingAt(BT_COLLECTIONS.bills, 'adjustsNoteId'),
    pointingAt(BT_COLLECTIONS.retention, 'retentionBillId'),
    pointingAt(BT_COLLECTIONS.retention, 'againstBillId'),
  ]);
  const notes = [...notesAgainst, ...notesSettling].filter((note) => !note.isDeleted && !isOwn(note.id));
  const releases = [...releasedBy, ...releasedAgainst].filter((release) => release.status === 'active');
  const count = (ids: string[], one: string, many: string) => {
    const size = new Set(ids).size;
    return size ? `${size} ${size === 1 ? one : many}` : '';
  };
  const inTheWay = bills.flatMap((bill) => {
    const parts = [
      count(notes.filter((note) => note.againstBillId === bill.id || note.adjustsNoteId === bill.id).map((note) => note.id), 'credit/debit note', 'credit/debit notes'),
      count((bill.collections ?? []).filter((entry) => entry.status !== 'cancelled' && !isOwn(entry.collectionId)).map((entry) => entry.collectionId), 'receipt', 'receipts'),
      count(releases.filter((release) => !isOwn(release.id) && (release.retentionBillId === bill.id || release.againstBillId === bill.id)).map((release) => release.id), 'retention release', 'retention releases'),
    ].filter(Boolean);
    return parts.length ? [`row ${bill.importRowNumber} (${billRecordRef(bill) ?? bill.id}): ${inWords(parts)}`] : [];
  });
  return { inTheWay, ownReleases: new Set(releases.filter((release) => isOwn(release.id)).map((release) => release.id)) };
}

const chunked = <T>(items: readonly T[], size: number): T[][] => {
  const chunks: T[][] = [];
  for (let index = 0; index < items.length; index += size) chunks.push(items.slice(index, index + size));
  return chunks;
};

/* ── reconciliation ──────────────────────────────────────────────────────── */

export interface ReconciliationLine {
  key: string;
  label: string;
  excel: ImportReconciliationTotals;
  live: ImportReconciliationTotals;
}

export interface ReconciliationRow {
  row: number;
  billId?: string;
  project: string;
  billType?: string;
  month?: string;
  reference?: string;
  excelNet: number;
  liveNet: number;
  excelReceived: number;
  liveReceived: number;
  excelOutstanding: number;
  liveOutstanding: number;
  explanation: string[];
}

export interface Reconciliation {
  job: ImportJobRecord;
  totals: ReconciliationLine;
  byProject: ReconciliationLine[];
  byBillType: ReconciliationLine[];
  byMonth: ReconciliationLine[];
  differences: ReconciliationRow[];
  reconciled: boolean;
}

/**
 * Workbook vs SEL LIVE for one import: the sheet's own figures (its Net, Total Deduction and
 * Shortfall columns) against the bills as they stand now, read as raised (`asRaised`). Every row
 * whose figures differ is listed with the reason the import recorded (net mismatch, rounding within
 * tolerance, legacy status), so the migration is accepted only when each difference is explained.
 */
export async function reconcileImport(context: BtContext, jobId: string): Promise<Reconciliation> {
  const { job, rows } = await loadImportJob(context, jobId);
  const touched = rows.filter((row) => row.state === 'imported' || row.state === 'updated');
  const bills = new Map<string, StoredBill>();
  for (const group of chunked(touched, 100)) {
    const snapshots = await db().getAll(...group.map((row) => db().collection(BT_COLLECTIONS.bills).doc(row.billId as string)));
    snapshots.forEach((snapshot) => snapshot.exists && bills.set(snapshot.id, { ...(snapshot.data() as StoredBill), id: snapshot.id }));
  }

  // A certification's deductions would otherwise read as an import difference — "unexplained", or rounding.
  const liveTotals = (list: StoredBill[]): ImportReconciliationTotals => ({
    bills: list.length,
    taxable: sumMoney(list.map((bill) => bill.taxableAmount)),
    gst: sumMoney(list.map((bill) => bill.gstAmount)),
    gross: sumMoney(list.map((bill) => bill.grossAmount)),
    deduction: sumMoney(list.map((bill) => asRaised(bill).deduction)),
    net: sumMoney(list.map((bill) => asRaised(bill).net)),
    received: sumMoney(list.map((bill) => bill.totalReceived)),
    // Shortfall, not "outstanding after tolerance": the workbook keeps rupee differences, so compare like with like.
    outstanding: sumMoney(list.map((bill) => asRaised(bill).shortfall)),
    retention: sumMoney(list.map((bill) => asRaised(bill).retention)),
  });

  const line = (key: string, label: string, subset: StoredRow[]): ReconciliationLine => ({
    key,
    label,
    excel: excelTotals(subset.map((row) => row.parsed as ParsedImportRow)),
    live: liveTotals(subset.map((row) => bills.get(row.billId as string)).filter((bill): bill is StoredBill => Boolean(bill) && !bill?.isDeleted)),
  });
  const groupBy = (keyOf: (row: StoredRow) => string, labelOf: (row: StoredRow) => string) => {
    const groups = new Map<string, StoredRow[]>();
    touched.forEach((row) => groups.set(keyOf(row), [...(groups.get(keyOf(row)) ?? []), row]));
    return [...groups.entries()].map(([key, subset]) => line(key, labelOf(subset[0]), subset)).sort((a, b) => a.label.localeCompare(b.label));
  };

  const differences: ReconciliationRow[] = [];
  for (const row of touched) {
    const bill = bills.get(row.billId as string);
    const parsed = row.parsed;
    const excelNet = parsed.imported.netAmount ?? parsed.calculated.net;
    const excelReceived = parsed.imported.received ?? 0;
    const excelOutstanding = parsed.imported.difference ?? subtractMoney(excelNet, excelReceived);
    const live = bill ? asRaised(bill) : undefined;
    const liveNet = live?.net ?? 0;
    const liveReceived = bill?.totalReceived ?? 0;
    const liveOutstanding = live?.shortfall ?? 0;
    if (toPaise(excelNet) === toPaise(liveNet) && toPaise(excelReceived) === toPaise(liveReceived) && toPaise(excelOutstanding) === toPaise(liveOutstanding)) continue;
    const explanation: string[] = [];
    if (!bill || bill.isDeleted) explanation.push('Bill no longer exists in SEL LIVE.');
    if (parsed.netMismatch) explanation.push(`Sheet net was typed over the formula: ${formatINR(excelNet)}, calculated ${formatINR(parsed.calculated.net)}.`);
    else if (toPaise(excelNet) !== toPaise(liveNet) && Math.abs(excelNet - liveNet) <= 1) explanation.push('Rounding within the ₹1 tolerance.');
    // An export of a certified bill, brought back: the bill keeps its raised figures beside the certified ones (`changesFromRow`).
    else if (bill?.certification && toPaise(excelNet) !== toPaise(liveNet) && toPaise(excelNet) === toPaise(bill.netReceivable)) explanation.push('The sheet carries the deductions the client certified; the figures here are the bill as raised.');
    if (bill && bill.version !== row.importVersion) explanation.push('Bill has been edited or received against since the import.');
    if (toPaise(excelReceived) !== toPaise(liveReceived) && bill?.version === row.importVersion) explanation.push('Receipt total differs from the sheet.');
    if (!explanation.length) explanation.push('Unexplained — review this row.');
    differences.push({
      row: row.row,
      billId: row.billId,
      project: bill?.projectNameSnapshot ?? parsed.projectExcelName,
      billType: parsed.billTypeName,
      month: parsed.billDate ? monthKeyOf(parsed.billDate) : undefined,
      reference: parsed.gstInvoiceNumber ?? parsed.billSerialNumber,
      excelNet,
      liveNet,
      excelReceived,
      liveReceived,
      excelOutstanding,
      liveOutstanding,
      explanation,
    });
  }

  return {
    job,
    totals: line('all', 'All imported rows', touched),
    byProject: groupBy((row) => row.parsed.projectId ?? row.parsed.projectExcelName, (row) => bills.get(row.billId as string)?.projectNameSnapshot ?? row.parsed.projectExcelName),
    byBillType: groupBy((row) => row.parsed.billTypeName ?? '—', (row) => row.parsed.billTypeName ?? 'Unclassified'),
    byMonth: groupBy((row) => (row.parsed.billDate ? monthKeyOf(row.parsed.billDate) : '—'), (row) => (row.parsed.billDate ? monthKeyOf(row.parsed.billDate) : 'No date')),
    differences: differences.sort((a, b) => a.row - b.row),
    reconciled: differences.every((row) => !row.explanation.includes('Unexplained — review this row.')),
  };
}

export type { StoredRow as ImportRowRecord };
