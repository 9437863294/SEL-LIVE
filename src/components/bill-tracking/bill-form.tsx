'use client';

/**
 * Create / edit a bill (`/bill-tracking/bills/new`, `/bill-tracking/bills/[id]/edit`).
 *
 * The calculation panel previews GST, deductions and net with the same functions the server uses,
 * but it is only a preview: the API recomputes every derived figure from the submitted source values
 * and ignores anything else. Editing sends the version the form loaded, so a bill changed by someone
 * else in the meantime is refused instead of silently overwritten.
 *
 * GST is entered as a type (CGST + SGST, IGST or none), a rate and the component amounts. The type is
 * suggested from the SEL registration that raises the bill and the client's state — the same
 * attribution chain the rest of the app uses — and can be changed. Percentage deductions follow their
 * configured base (e.g. Income TDS on taxable less mobilisation advance) as the figures change.
 */

import { useState } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { Calculator, ClipboardCheck, ListPlus, Plus, ReceiptIndianRupee, RefreshCw, RotateCcw, Save, Undo2 } from 'lucide-react';

import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Switch } from '@/components/ui/switch';
import { Textarea } from '@/components/ui/textarea';
import { PageHeader } from '@/components/shared/page-header';
import { useBackNavigation } from '@/hooks/use-back-navigation';
import { useToast } from '@/hooks/use-toast';
import { markNextNavigationAsReplace } from '@/lib/navigation-history';
import { addDays, deriveBillTotals, isRetentionKind, protectedChanges } from '@/lib/bill-tracking/calculations';
import { amountsLocked, stepLabel } from '@/lib/bill-tracking/workflow';
import { categoryName, sortedCategories, subCategoriesFor } from '@/lib/bill-tracking/categories';
import type { CertificationComparison, SuggestedNote } from '@/lib/bill-tracking/certification';
import { formatBillNumber } from '@/lib/bill-tracking/defaults';
import { documentName, filedYear, isFinancialYear, missingText, parseAmount, usualDeductionTypes } from '@/lib/bill-tracking/form-helpers';
import { computeDeductions, keepsIssuedLines, splitGst, suggestGst, totalFromComponents, type RegistrationSetup } from '@/lib/bill-tracking/gst';
import { formatINR, roundMoney, subtractMoney, sumMoney, toPaise } from '@/lib/bill-tracking/money';
import { projectDeductionTypes } from '@/lib/bill-tracking/deduction-types';
import { VALUE_BASIS_AS_IS, billValueBase, isAsIs, takesValueBasis, taxableFromValue, termsProblem, valueBasisRuleFor, valueFromTaxable, valueHeads } from '@/lib/bill-tracking/value-basis';
import { noteDeductionBase, type GroupNote } from '@/lib/bill-tracking/note-rules';
import { formatRate } from '@/lib/bill-tracking/retention';
import { claimOfRetentionBill, isRetentionBillOf } from '@/lib/bill-tracking/retention-bill';
import { EMPTY_REGISTRATION } from '@/lib/gst-registrations';
import { GST_RATES } from '@/lib/statutory';
import { cn } from '@/lib/utils';
import { GST_TYPE_LABELS, TRANSACTION_TYPE_LABELS, TRANSACTION_TYPES, type Bill, type BillDeduction, type BillTrackingConfig, type BillTransactionType, type BillValueBasis, type GstType, type ValueBasisTerms } from '@/lib/bill-tracking/types';

import { SaveWithdrawn, newRequestId, useCheckedSave } from './bt-checks';
import { btFetch, useBt, useBtQuery, useLookups, type Lookups } from './bt-client';
import { PersonSelect, SearchSelect, WeekSelect, useProjectOptions, weekLabel, type PickOption } from './bt-pickers';
import { Amount, BtError, BtLoading, FormField, FormSection, NotRaisedYet, Notice, Term, dateText } from './bt-ui';
import { DeductionEditor, ProjectDeductionsNotice, deductionInputs as toDeductionInputs, emptyDeductionRow, num, rowsFromDeductions, str, usualDeductionRows, type DeductionRow } from './deduction-editor';
import { CLEAR_OF_BAR, FORM_GRID, FigureBox, FormBar, MoneyInput, RecalculateGst, amountRows, useLeaveGuard } from './form-kit';
import { ValueBasisPanel, type ValueBasisFields } from './value-basis-ui';
import { listNames } from './note-rules-settings';

/** `legacy` = a bill imported with a single GST figure, not yet split. */
type GstChoice = GstType | 'legacy';

interface FormState {
  billSerialNumber: string;
  autoNumber: boolean;
  transactionType: BillTransactionType;
  againstBillId: string;
  /** A note settling a debit note's own certification: that debit note ('' = none). */
  adjustsNoteId: string;
  gstInvoiceNumber: string;
  billDate: string;
  /** The year typed over the bill date's; null until someone types in the box (`filedYear`). */
  financialYear: string | null;
  submissionDate: string;
  passedDate: string;
  dueDate: string;
  expectedPaymentDate: string;
  projectId: string;
  clientId: string;
  dgmOffice: string;
  /** Picked by hand: a change of project keeps them. Otherwise they follow the project. */
  clientPicked: boolean;
  dgmPicked: boolean;
  description: string;
  /** Main category, chosen before the sub category. */
  categoryId: string;
  billTypeId: string;
  taxableAmount: string;
  /**
   * Invoice only: the value basis (`value-basis.ts`) — on, the value of the work executed, the
   * discount, the share billed as taxable and the share "% of Value" heads take, as typed. A change of
   * project, sub category or kind starts it from the rule covering the bill (`ruleId`).
   */
  basisOn: boolean;
  basisExecuted: string;
  basisDiscount: string;
  basisTaxableShare: string;
  basisValueShare: string;
  basisRuleId: string;
  basisRuleName: string;
  /** Which was typed last: the value executed (the taxable follows it) or the taxable (the value follows). */
  basisDriver: 'value' | 'taxable';
  /** '' = follow the suggestion. */
  gstType: GstChoice | '';
  gstRate: string;
  /** '' = the attribution chain decides. */
  gstRegistrationId: string;
  /** Component amounts typed by hand (from the invoice) instead of computed. */
  gstManual: boolean;
  /** The rate is typed ("Other") rather than picked from the standard rates. */
  gstRateCustom: boolean;
  cgstAmount: string;
  sgstAmount: string;
  igstAmount: string;
  legacyGstAmount: string;
  deductions: DeductionRow[];
  targetWeek: string;
  collectionOwnerId: string;
  currentStage: string;
  remarks: string;
  retentionExpectedReleaseDate: string;
  /** Retention bill only: the retention head it releases ('' = not tied to a rate)… */
  releasesTypeId: string;
  /** …and the rate it was held at; '' = the head's fixed amounts. */
  releasesRate: string;
  /** Retention bill only: the retention it claims back — in place of a taxable (`retention-bill.ts`). */
  retentionClaimed: string;
  taxableOrAdvance: string;
  changeReason: string;
}

interface InvoiceOption {
  id: string;
  billSerialNumber?: string;
  gstInvoiceNumber?: string;
  billDate: string;
  description?: string;
  billTypeId?: string;
  billTypeName: string;
  billCategory: string;
  taxableAmount: number;
  gstAmount: number;
  gstType?: GstType;
  gstPercent?: number;
  cgstAmount?: number;
  sgstAmount?: number;
  igstAmount?: number;
  grossAmount: number;
  netReceivable: number;
  /** The client has certified it — the note can be filled to match. */
  certified?: boolean;
  /** The deductions that apply to it (the certified ones once certified): what a note rule counts as held. */
  deductions?: BillDeduction[];
  /** The live notes against it, with their deductions: a note rule takes a debit note's of the invoice plus them. */
  notes?: (GroupNote & Pick<Bill, 'gstInvoiceNumber' | 'billSerialNumber'>)[];
}

/** What the bill page returns that the note form needs to match a certification. */
interface CertifiedInvoice {
  bill: Bill;
  certification: CertificationComparison | null;
}

const isNote = (type: BillTransactionType) => type === 'credit_note' || type === 'debit_note';

type BasisFields = ValueBasisFields;

/** A saved (or no) value basis as the form holds it. */
const basisFields = (basis: BillValueBasis | undefined): BasisFields => ({
  basisOn: Boolean(basis),
  basisExecuted: str(basis?.executedValue),
  basisDiscount: str(basis?.discountPercent ?? VALUE_BASIS_AS_IS.discountPercent),
  basisTaxableShare: str(basis?.taxableShare ?? VALUE_BASIS_AS_IS.taxableShare),
  basisValueShare: str(basis?.valueShare ?? VALUE_BASIS_AS_IS.valueShare),
  basisRuleId: basis?.ruleId ?? '',
  basisRuleName: basis?.ruleName ?? '',
  basisDriver: 'taxable',
});

/** The terms as typed. */
const basisTerms = (state: Pick<FormState, 'basisDiscount' | 'basisTaxableShare' | 'basisValueShare'>): ValueBasisTerms => ({
  discountPercent: num(state.basisDiscount),
  taxableShare: num(state.basisTaxableShare),
  valueShare: num(state.basisValueShare),
});

/**
 * Keeps the value executed and the taxable in step after either, or a term, changes: the one typed
 * last stays and the other follows (`basisDriver`). Nothing moves while the terms do not hold.
 */
function syncBasis(state: FormState): FormState {
  if (!state.basisOn) return state;
  const terms = basisTerms(state);
  if (termsProblem(terms)) return state;
  if (state.basisDriver === 'value') {
    const executed = num(state.basisExecuted);
    return executed > 0 ? { ...state, taxableAmount: String(taxableFromValue(executed, terms)), gstManual: false } : state;
  }
  const taxable = num(state.taxableAmount);
  return { ...state, basisExecuted: taxable > 0 ? String(valueFromTaxable(taxable, terms)) : '' };
}

/**
 * After a change of project, sub category or kind (and on a new bill): the value basis of the rule
 * covering the bill (`valueBasisRuleFor`), the value following the taxable already typed. No rule
 * drops a basis that came from one; a basis set by hand stays while the bill is an invoice.
 */
function withBasisRule(state: FormState, config: BillTrackingConfig): FormState {
  if (!takesValueBasis(state.transactionType)) return state.basisOn ? { ...state, ...basisFields(undefined) } : state;
  const found = valueBasisRuleFor(config, state.projectId, state.billTypeId, state.transactionType);
  if (!found) return state.basisRuleId ? { ...state, ...basisFields(undefined) } : state;
  if (state.basisOn && state.basisRuleId === found.rule.id) return state;
  const { rule } = found;
  return syncBasis({
    ...state,
    basisOn: true,
    basisDiscount: str(rule.discountPercent),
    basisTaxableShare: str(rule.taxableShare),
    basisValueShare: str(rule.valueShare),
    basisRuleId: rule.id,
    basisRuleName: rule.name,
    // A value already typed keeps driving; otherwise the taxable typed (if any) gives the value.
    basisDriver: state.basisOn && state.basisDriver === 'value' && num(state.basisExecuted) > 0 ? 'value' : 'taxable',
  });
}

/**
 * A retention bill's claim as the form starts it. One saved before retention bills had a claim of
 * their own is read as one (`claimOfRetentionBill`): the workbook's negative retention line, or a
 * taxable typed for the retention, becomes the claim — shown, so it is checked before saving.
 */
const retentionClaimOf = (bill: Bill): ReturnType<typeof claimOfRetentionBill<BillDeduction>> =>
  isRetentionBillOf(bill.transactionType, bill) ? claimOfRetentionBill(bill) : { claim: undefined, lines: bill.deductions ?? [], from: null };

/**
 * The registration a bill was issued under, as the only one to choose from. Read from the bill where it
 * has been switched off since: the lookups list the active ones only.
 */
function issuedRegistration(bill: Bill, setup: RegistrationSetup | undefined): RegistrationSetup {
  const id = bill.gstRegistrationId ?? '';
  const gstin = bill.gstRegistrationGstin ?? '';
  const label = bill.gstRegistrationLabel ?? 'the registration on the bill';
  const registration = setup?.registrations.find((entry) => entry.id === id) ?? { ...EMPTY_REGISTRATION, id, gstin, stateCode: gstin.slice(0, 2), stateName: label, label, active: false };
  return {
    registrations: [registration],
    attribution: { order: ['entry'], enabled: { entry: true, project: false, department: false, default: false }, defaultRegistrationId: '', tdsGrouping: 'company' },
    maps: setup?.maps ?? { byProject: {}, byDepartment: {} },
  };
}

function fromBill(bill: Bill, config: BillTrackingConfig, lookups: Pick<Lookups, 'projects' | 'gstSetup'>): FormState {
  const project = lookups.projects.find((entry) => entry.id === bill.projectId);
  const retention = retentionClaimOf(bill);
  const claimBill = isRetentionBillOf(bill.transactionType, bill);
  return {
    billSerialNumber: bill.billSerialNumber ?? '',
    autoNumber: false,
    transactionType: bill.transactionType,
    againstBillId: bill.againstBillId ?? '',
    adjustsNoteId: bill.adjustsNoteId ?? '',
    gstInvoiceNumber: bill.gstInvoiceNumber ?? '',
    billDate: bill.billDate,
    financialYear: null,
    submissionDate: bill.submissionDate ?? '',
    passedDate: bill.passedDate ?? '',
    dueDate: bill.dueDate ?? '',
    expectedPaymentDate: bill.expectedPaymentDate ?? '',
    projectId: bill.projectId,
    clientId: bill.clientId ?? '',
    dgmOffice: bill.dgmOffice ?? '',
    // Saved values that differ from the project's were picked by hand.
    clientPicked: Boolean(bill.clientId) && bill.clientId !== project?.clientId,
    dgmPicked: Boolean(bill.dgmOffice) && bill.dgmOffice !== project?.dgmOffice,
    description: bill.description ?? '',
    categoryId: config.billTypes.find((type) => type.id === bill.billTypeId)?.categoryId ?? bill.billCategory ?? '',
    billTypeId: bill.billTypeId ?? '',
    // A retention bill has no taxable or GST: what was typed there earlier is its claim now.
    taxableAmount: claimBill ? '0' : String(bill.taxableAmount ?? ''),
    // The basis as saved — never the rule's terms now, so an edit leaves the bill's figures as issued.
    ...basisFields(bill.valueBasis),
    // A bill saved without a GST type keeps its single figure (none, for a non-GST row): never the
    // suggested type and rate, which would change it on a save that only meant to edit remarks.
    gstType: claimBill ? 'none' : (bill.gstType ?? 'legacy'),
    gstRate: str(bill.gstPercent ?? config.settings.defaultGstRate),
    // The registration that raised it stays chosen. One switched off since is not in the list: it is
    // left blank here, and kept while the project and client stay (`keepsRegistration`).
    gstRegistrationId: bill.gstRegistrationId && lookups.gstSetup?.registrations.some((entry) => entry.id === bill.gstRegistrationId) ? bill.gstRegistrationId : '',
    gstManual: Boolean(bill.gstType),
    gstRateCustom: bill.gstPercent !== undefined && !(GST_RATES as readonly number[]).includes(bill.gstPercent),
    cgstAmount: str(bill.cgstAmount),
    sgstAmount: str(bill.sgstAmount),
    igstAmount: str(bill.igstAmount),
    legacyGstAmount: claimBill ? '0' : String(bill.gstAmount ?? 0),
    deductions: rowsFromDeductions(retention.lines, projectDeductionTypes(config, bill.projectId)),
    targetWeek: bill.targetWeek ?? '',
    collectionOwnerId: bill.collectionOwnerId ?? '',
    currentStage: bill.currentStage ?? '',
    remarks: bill.remarks ?? '',
    retentionExpectedReleaseDate: bill.retentionExpectedReleaseDate ?? '',
    // Loaded so a save sends it back — an update rewrites the whole bill.
    releasesTypeId: bill.releasesRetention?.deductionTypeId ?? '',
    releasesRate: str(bill.releasesRetention?.rate ?? undefined),
    retentionClaimed: str(retention.claim),
    taxableOrAdvance: bill.taxableOrAdvance ?? '',
    changeReason: '',
  };
}

/**
 * The note that makes the raised bill plus its notes equal the client's certification: its type,
 * taxable and GST components. No deduction lines — the certified deductions already apply to the
 * invoice itself; a change of deductions takes no note. Matching a certified debit note, `source` is
 * that note: the new one goes against its invoice and names it.
 */
function withSuggestedNote(state: FormState, note: SuggestedNote, source: Pick<Bill, 'id' | 'projectId' | 'billTypeId' | 'billCategory'>, config: BillTrackingConfig): FormState {
  const type = config.billTypes.find((entry) => entry.id === source.billTypeId);
  return {
    ...state,
    transactionType: note.transactionType,
    againstBillId: note.againstBillId ?? (note.adjustsNoteId ? '' : source.id),
    adjustsNoteId: note.adjustsNoteId ?? '',
    projectId: source.projectId,
    categoryId: type?.categoryId ?? source.billCategory ?? state.categoryId,
    billTypeId: type?.id ?? state.billTypeId,
    taxableAmount: String(note.taxableAmount),
    gstType: note.gstType ?? 'legacy',
    gstRate: str(note.gstPercent ?? num(state.gstRate)),
    gstRateCustom: note.gstPercent !== undefined && !(GST_RATES as readonly number[]).includes(note.gstPercent),
    gstManual: Boolean(note.gstType),
    cgstAmount: str(note.cgstAmount),
    sgstAmount: str(note.sgstAmount),
    igstAmount: str(note.igstAmount),
    legacyGstAmount: String(note.gstAmount),
    deductions: [],
    description: note.description,
  };
}

/**
 * The suggested note with a saved note's own figures added back. The suggestion is what is still
 * unmatched with that note already counted, so the note itself must carry the suggestion plus what it
 * holds now. Null when the two cancel out: without the note the invoice already matches. A taxable and
 * a GST that go opposite ways still take two notes: this one keeps the taxable.
 */
function withSavedNote(note: SuggestedNote, saved: Bill): SuggestedNote | null {
  const add = (a: number | undefined, b: number | undefined) => (a === undefined && b === undefined ? undefined : sumMoney([a ?? 0, b ?? 0]));
  const taxableAmount = sumMoney([note.taxableAmount, saved.taxableAmount]);
  const gstAmount = sumMoney([note.gstAmount, note.gstToFollow ?? 0, saved.gstAmount]);
  if (toPaise(taxableAmount) === 0 && toPaise(gstAmount) === 0) return null;
  const transactionType = taxableAmount < 0 || (toPaise(taxableAmount) === 0 && gstAmount < 0) ? 'credit_note' : 'debit_note';
  const nil = (part: number | undefined) => (part === undefined ? undefined : 0);
  if (Math.sign(toPaise(taxableAmount)) * Math.sign(toPaise(gstAmount)) < 0) {
    return { ...note, transactionType, taxableAmount, gstAmount: 0, cgstAmount: nil(note.cgstAmount), sgstAmount: nil(note.sgstAmount), igstAmount: nil(note.igstAmount), netAmount: taxableAmount, gstToFollow: gstAmount };
  }
  // The GST left for a second note came as one figure: with it on this note, the parts are split afresh.
  const half = roundMoney(gstAmount / 2);
  const parts = !note.gstToFollow
    ? { cgstAmount: add(note.cgstAmount, saved.cgstAmount), sgstAmount: add(note.sgstAmount, saved.sgstAmount), igstAmount: add(note.igstAmount, saved.igstAmount) }
    : note.gstType === 'igst'
      ? { igstAmount: gstAmount }
      : { cgstAmount: half, sgstAmount: subtractMoney(gstAmount, half) };
  return { ...note, transactionType, taxableAmount, gstAmount, ...parts, netAmount: sumMoney([taxableAmount, gstAmount]), gstToFollow: undefined };
}

export default function BillForm({ billId }: { billId?: string }) {
  const params = useSearchParams();
  const editing = Boolean(billId);
  // `?match=1&against=<bill>`: a note pre-filled to match that bill's client certification.
  const matchId = !billId && params.get('match') === '1' ? params.get('against') : null;
  const { data, loading, error } = useBtQuery<{ bill: Bill }>(billId ? `bills/${billId}` : null);
  const { data: matched, loading: matchLoading, error: matchError } = useBtQuery<CertifiedInvoice>(matchId ? `bills/${matchId}` : null);
  if (editing && loading) return <BtLoading label="Loading bill…" />;
  if (editing && error) return <BtError message={error} />;
  if (matchId && matchLoading) return <BtLoading label="Working out the note from the certification…" />;
  if (matchId && matchError) return <BtError message={matchError} />;
  const prefill = matched?.certification?.suggestedNote ? { note: matched.certification.suggestedNote, invoice: matched.bill } : undefined;
  return <BillFormInner key={data?.bill.id ?? (prefill ? `match-${matchId}` : 'new')} existing={data?.bill} prefill={prefill} />;
}

function BillFormInner({ existing, prefill }: { existing?: Bill; prefill?: { note: SuggestedNote; invoice: Bill } }) {
  const lookups = useLookups();
  const { can } = useBt();
  const router = useRouter();
  const params = useSearchParams();
  const { toast } = useToast();
  const { config } = lookups;

  const [form, setForm] = useState<FormState>(() => {
    if (existing) return fromBill(existing, config, lookups);
    const blank: FormState = {
          billSerialNumber: '',
          autoNumber: config.settings.numbering.enabled,
          transactionType: TRANSACTION_TYPES.find((type) => type === params.get('type')) ?? 'invoice',
          againstBillId: params.get('against') ?? '',
          adjustsNoteId: '',
          gstInvoiceNumber: '',
          billDate: lookups.today,
          financialYear: null,
          submissionDate: '',
          passedDate: '',
          dueDate: '',
          expectedPaymentDate: '',
          projectId: params.get('project') ?? (lookups.projects.length === 1 ? lookups.projects[0].id : ''),
          clientId: '',
          dgmOffice: '',
          clientPicked: false,
          dgmPicked: false,
          description: '',
          categoryId: '',
          billTypeId: '',
          taxableAmount: '',
          ...basisFields(undefined),
          gstType: '',
          gstRate: String(config.settings.defaultGstRate),
          gstRegistrationId: '',
          gstManual: false,
          gstRateCustom: false,
          cgstAmount: '',
          sgstAmount: '',
          igstAmount: '',
          legacyGstAmount: '0',
          deductions: [],
          targetWeek: '',
          collectionOwnerId: '',
          currentStage: '',
          remarks: '',
          retentionExpectedReleaseDate: '',
          releasesTypeId: '',
          releasesRate: '',
          retentionClaimed: '',
          taxableOrAdvance: '',
          changeReason: '',
        };
    return prefill ? withSuggestedNote(blank, prefill.note, prefill.invoice, config) : withBasisRule(blank, config);
  });
  /** Set when the figures came from a client certification — said so above the form, with any GST left for a second note. */
  const [matchedFrom, setMatchedFrom] = useState<{ reference: string; gstToFollow?: number } | null>(() =>
    prefill ? { reference: prefill.invoice.gstInvoiceNumber || prefill.invoice.billSerialNumber || 'the invoice', gstToFollow: prefill.note.gstToFollow } : null,
  );
  const [matching, setMatching] = useState(false);
  /** A balance debit note's deductions are to be worked out again, not kept as issued. */
  const [rework, setRework] = useState(false);
  const [saving, setSaving] = useState(false);
  const [isSaved, setIsSaved] = useState(false);
  // One id for this form's save: sent again after a lost reply, the bill is not created twice.
  const [requestId] = useState(newRequestId);
  const checkedSave = useCheckedSave();
  // Dates & planning is optional, so it starts folded; its header lists whatever is set inside.
  const [planningOpen, setPlanningOpen] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  // A form: the arrow and Cancel go back where it was opened from and leave it out of the history, so
  // the browser's Back never reopens it. With something typed they ask first.
  const [opened] = useState(() => JSON.stringify(form));
  const hasUnsaved = !isSaved && (rework || JSON.stringify(form) !== opened);
  const back = useBackNavigation(existing ? `/bill-tracking/bills/${existing.id}` : '/bill-tracking/bills', { replace: true, fallbackLabel: existing ? 'Back to the bill' : 'Back to the bill register' });
  const leave = useLeaveGuard(back, hasUnsaved, existing ? 'Your changes to this bill will be lost.' : 'What you have entered will be lost.');
  const projectOptions = useProjectOptions({ active: true, keep: form.projectId });
  const set = <K extends keyof FormState>(key: K, value: FormState[K]) => setForm((current) => ({ ...current, [key]: value }));

  const withRuleBasis = (state: FormState) => withBasisRule(state, config);
  /** A change of one basis field, the value executed and the taxable kept in step. */
  const setBasis = (patch: Partial<BasisFields>) => setForm((current) => syncBasis({ ...current, ...patch }));

  const project = lookups.projects.find((entry) => entry.id === form.projectId);
  // The deduction heads as this project uses them: the master, with any settings of the project’s own.
  const deductionTypes = projectDeductionTypes(config, form.projectId);
  const activeTypes = deductionTypes.filter((type) => type.active || existing?.deductions.some((line) => line.deductionTypeId === type.id));
  // A sub category already on the bill stays selectable on its own project even if since narrowed.
  const keepTypeFor = (projectId: string) => (existing && existing.projectId === projectId ? existing.billTypeId : undefined);
  const subCategories = subCategoriesFor(config.billTypes, form.categoryId, form.projectId, keepTypeFor(form.projectId));
  const clientId = form.clientId || project?.clientId || '';
  const client = lookups.clients.find((entry) => entry.id === clientId);

  const changeProject = (projectId: string) =>
    setForm((current) => {
      const next = lookups.projects.find((entry) => entry.id === projectId);
      return withRuleBasis({
        ...current,
        projectId,
        // The client and DGM office follow the project unless picked by hand; blank = the project's.
        clientId: current.clientPicked ? current.clientId : next?.clientId || '',
        dgmOffice: current.dgmPicked ? current.dgmOffice : next?.dgmOffice || '',
        billTypeId: subCategoriesFor(config.billTypes, current.categoryId, projectId, keepTypeFor(projectId)).some((type) => type.id === current.billTypeId) ? current.billTypeId : '',
        againstBillId: '',
        adjustsNoteId: '',
      });
    });

  /* ── retention bill: a claim, not a taxable ──────────────────────────── */
  // The server's own test: the sub category is a retention bill, or the bill is entered as one.
  const billType = config.billTypes.find((type) => type.id === form.billTypeId);
  const isRetention = isRetentionBillOf(form.transactionType, billType);
  // It claims back retention billed and taxed on the original invoices: no taxable, no GST.
  const retentionClaimed = isRetention ? roundMoney(num(form.retentionClaimed)) : undefined;
  // How a retention bill saved before it had a claim was read (said above the claim, to be checked).
  const claimSource = existing && isRetention && existing.retentionClaimed === undefined ? retentionClaimOf(existing).from : null;

  /* ── value basis (invoices) ───────────────────────────────────────────── */
  const taxable = isRetention ? 0 : num(form.taxableAmount);
  const basisAllowed = takesValueBasis(form.transactionType) && !isRetention;
  const termsNow = basisTerms(form);
  const termsWrong = termsProblem(termsNow);
  const basisProblemText = form.basisOn && basisAllowed ? (termsWrong ? `Value basis: ${termsWrong}` : num(form.basisExecuted) > 0 ? null : 'Value basis: enter the value of the work executed (100%), or the taxable.') : null;
  // What is sent and stored: terms that change nothing are no basis at all (the server drops them too).
  const valueBasis: BillValueBasis | undefined =
    form.basisOn && basisAllowed && !basisProblemText && !isAsIs(termsNow) ? { executedValue: roundMoney(num(form.basisExecuted)), ...termsNow, ruleId: form.basisRuleId || undefined, ruleName: form.basisRuleName || undefined } : undefined;
  const valueBase = valueBasis ? billValueBase({ taxableAmount: taxable, valueBasis }) : undefined;
  // The rule that covers this bill now — offered on a bill whose basis differs from it (an older bill).
  const coveringRule = basisAllowed ? valueBasisRuleFor(config, form.projectId, form.billTypeId, form.transactionType) : undefined;

  /* ── GST ──────────────────────────────────────────────────────────────── */
  // A bill keeps the registration it was issued under while its project and client stay, even one switched
  // off since, unless another is chosen — as the server does (`issuedUnder`).
  const isIssuedHere = Boolean(existing?.gstRegistrationId) && existing?.projectId === form.projectId && (existing?.clientId ?? '') === clientId;
  const keepsRegistration = isIssuedHere && (!form.gstRegistrationId || form.gstRegistrationId === existing?.gstRegistrationId);
  const issuedSetup = keepsRegistration && existing ? issuedRegistration(existing, lookups.gstSetup) : undefined;
  const suggestion = suggestGst(issuedSetup ?? lookups.gstSetup, { projectId: form.projectId || undefined, chosenRegistrationId: (keepsRegistration ? existing?.gstRegistrationId : form.gstRegistrationId) || undefined, clientGstin: client?.gstin });
  const gstChoice: GstChoice = isRetention ? 'none' : form.gstType || suggestion.gstType;
  const rate = gstChoice === 'none' || gstChoice === 'legacy' ? 0 : num(form.gstRate);
  const computedGst = splitGst(taxable, gstChoice === 'legacy' ? 'none' : gstChoice, rate);
  const components =
    gstChoice === 'legacy'
      ? { cgstAmount: 0, sgstAmount: 0, igstAmount: 0 }
      : form.gstManual
        ? { cgstAmount: num(form.cgstAmount), sgstAmount: num(form.sgstAmount), igstAmount: num(form.igstAmount) }
        : { cgstAmount: computedGst.cgstAmount, sgstAmount: computedGst.sgstAmount, igstAmount: computedGst.igstAmount };
  const gstTotal = gstChoice === 'legacy' ? num(form.legacyGstAmount) : totalFromComponents(gstChoice, components);
  // Said (with the way back) only where the typed parts are not what the taxable gives.
  const isGstTyped = form.gstManual && (['cgstAmount', 'sgstAmount', 'igstAmount'] as const).some((key) => toPaise(components[key]) !== toPaise(computedGst[key]));
  const editComponent = (key: 'cgstAmount' | 'sgstAmount' | 'igstAmount', value: string) =>
    setForm((current) => ({
      ...current,
      gstManual: true,
      // Typing one component starts from the computed figures for the others.
      cgstAmount: current.gstManual ? current.cgstAmount : str(computedGst.cgstAmount),
      sgstAmount: current.gstManual ? current.sgstAmount : str(computedGst.sgstAmount),
      igstAmount: current.gstManual ? current.igstAmount : str(computedGst.igstAmount),
      [key]: value,
    }));

  /* ── credit / debit note: the invoice it is against ───────────────────── */
  const note = isNote(form.transactionType);
  // The invoice the note was opened with is always listed, however old (the list holds the 200 latest).
  // Fixed for the form's life, so picking another invoice does not reload the list.
  const [linkedInvoiceId] = useState(() => (existing ? (existing.againstBillId ?? '') : prefill ? (prefill.note.againstBillId ?? (prefill.note.adjustsNoteId ? '' : prefill.invoice.id)) : params.get('against') || ''));
  const { data: invoiceData, loading: invoicesLoading, error: invoiceError } = useBtQuery<{ bills: InvoiceOption[] }>(
    note && form.projectId ? `bills/invoices?project=${form.projectId}${existing ? `&exclude=${existing.id}` : ''}${linkedInvoiceId ? `&include=${linkedInvoiceId}` : ''}` : null,
  );
  const invoices = invoiceData?.bills ?? [];
  const againstInvoice = invoices.find((invoice) => invoice.id === form.againstBillId);
  const invoiceOptions: PickOption[] = invoices.map((invoice) => ({
    value: invoice.id,
    label: invoice.gstInvoiceNumber || invoice.billSerialNumber || 'No number',
    detail: [dateText(invoice.billDate), formatINR(invoice.grossAmount), invoice.billTypeName].join(' · '),
    keywords: [invoice.billSerialNumber ?? '', invoice.description ?? '', String(invoice.grossAmount)],
  }));
  // The invoice the note names, until the list is in.
  if (form.againstBillId && !againstInvoice && invoicesLoading) invoiceOptions.push({ value: form.againstBillId, label: (existing?.againstBillId === form.againstBillId && existing.againstBillRef) || 'Loading invoices…' });
  const againstReference = againstInvoice ? againstInvoice.gstInvoiceNumber || againstInvoice.billSerialNumber : undefined;
  // The debit note this note settles the certification of, by its number.
  const adjustedNote = form.adjustsNoteId ? againstInvoice?.notes?.find((entry) => entry.id === form.adjustsNoteId) : undefined;
  const adjustedReference = !form.adjustsNoteId
    ? undefined
    : adjustedNote
      ? adjustedNote.gstInvoiceNumber || adjustedNote.billSerialNumber || 'the debit note'
      : existing?.adjustsNoteId === form.adjustsNoteId
        ? existing.adjustsNoteRef
        : prefill?.note.adjustsNoteId === form.adjustsNoteId
          ? prefill.invoice.gstInvoiceNumber || prefill.invoice.billSerialNumber
          : undefined;

  /* ── deductions ───────────────────────────────────────────────────────── */
  const gross = Math.round((taxable + gstTotal) * 100) / 100;
  const deductionInputs = toDeductionInputs(form.deductions);
  // GST on a deduction is split like the bill's own: IGST on an IGST bill, otherwise CGST + SGST.
  const deductionGstType: GstType = gstChoice === 'igst' ? 'igst' : 'cgst-sgst';
  // A debit note under a note rule takes the rule's heads of the invoice plus its notes, as the server will.
  const noteBase = noteDeductionBase(config.settings.noteRules, { id: existing?.id, transactionType: form.transactionType, billDate: form.billDate, createdAt: existing?.createdAt, taxableAmount: taxable, gstAmount: gstTotal }, againstInvoice, againstInvoice?.notes ?? [], deductionTypes);
  // An edit that changes neither the lines nor the figures they were worked out on keeps them as issued,
  // as the server will (`keepsIssuedLines`) — so the preview shows what will actually be saved.
  // Lines taken of the invoice plus its notes go out of date when those change: "Work out again" sends
  // `reworkDeductions`, and the lines are not kept.
  const isBalanceNote = form.transactionType === 'debit_note' && Boolean(existing?.deductions?.some((line) => line.invoiceBase !== undefined));
  const isReworked = rework && isBalanceNote;
  const keepLines =
    existing !== undefined &&
    !isReworked &&
    keepsIssuedLines(
      existing,
      {
        transactionType: form.transactionType,
        billDate: form.billDate,
        againstBillId: note ? form.againstBillId || undefined : undefined,
        gstType: gstChoice === 'legacy' ? undefined : gstChoice,
        taxableAmount: taxable,
        gstAmount: gstTotal,
        cgstAmount: components.cgstAmount,
        sgstAmount: components.sgstAmount,
        igstAmount: components.igstAmount,
        valueBase,
      },
      deductionInputs,
    );
  const deductionLines = keepLines && existing ? existing.deductions : computeDeductions(deductionInputs, deductionTypes, { taxable, gross, value: valueBase, roundToRupee: config.settings.roundDeductionsToRupee, gstType: deductionGstType, invoiceBase: noteBase });
  const ruleHeadNames = (noteBase?.deductionTypeIds ?? []).flatMap((id) => deductionTypes.find((type) => type.id === id)?.name ?? []);
  const ruleHeads = listNames(ruleHeadNames, Infinity) || 'Its deductions';

  // The rows are the deductions as raised. Once the client has certified the bill its certified
  // deductions apply instead, so the net and outstanding previewed follow them, as the server's will.
  const certification = existing?.certification;
  const totals = deriveBillTotals(
    { taxableAmount: taxable, gstAmount: gstTotal, retentionClaimed, deductions: deductionLines, collections: existing?.collections ?? [], certification, paymentStatusOverride: existing?.paymentStatusOverride },
    { tolerance: config.settings.tolerance, roundNetToRupee: config.settings.roundNetToRupee },
  );

  // A retention bill claims retention back; it never deducts retention.
  const offeredTypes = isRetention ? activeTypes.filter((type) => !isRetentionKind(type.kind)) : activeTypes;
  const usualFor = { transactionType: form.transactionType, isRetentionBill: isRetention, usedTypeIds: form.deductions.map((row) => row.deductionTypeId) };
  // The last bill of the same project and sub category: the heads and rates this one most likely carries.
  const { data: recent } = useBtQuery<{ rows: Bill[] }>(
    form.projectId && billType && form.transactionType !== 'credit_note' ? `bills?fy=all&project=${form.projectId}&billType=${encodeURIComponent(billType.name)}&txn=${form.transactionType}&sort=billDate&dir=desc&pageSize=2` : null,
  );
  const lastBill = billType ? recent?.rows.find((row) => row.id !== existing?.id && row.projectId === form.projectId && row.billTypeId === form.billTypeId) : undefined;
  const usualTypes = lastBill ? usualDeductionTypes(offeredTypes, usualFor, lastBill.deductions) : [];
  const addUsualDeductions = () => setForm((current) => ({ ...current, deductions: [...current.deductions.filter((row) => row.deductionTypeId), ...usualDeductionRows(offeredTypes, usualFor, lastBill?.deductions ?? [], config.settings.defaultGstRate)] }));
  const addDeduction = () => setForm((current) => ({ ...current, deductions: [...current.deductions, emptyDeductionRow()] }));
  const setDeductionRows = (update: (rows: DeductionRow[]) => DeductionRow[]) => setForm((current) => ({ ...current, deductions: update(current.deductions) }));

  /* ── credit / debit note ──────────────────────────────────────────────── */
  const creditFullInvoice = (invoice: InvoiceOption) =>
    setForm((current) => {
      const type = config.billTypes.find((entry) => entry.id === invoice.billTypeId);
      const split = Boolean(invoice.gstType);
      return {
        ...current,
        taxableAmount: String(-invoice.taxableAmount),
        gstType: invoice.gstType ?? 'legacy',
        gstRate: str(invoice.gstPercent ?? num(current.gstRate)),
        gstManual: split,
        cgstAmount: str(invoice.cgstAmount !== undefined ? -invoice.cgstAmount : undefined),
        sgstAmount: str(invoice.sgstAmount !== undefined ? -invoice.sgstAmount : undefined),
        igstAmount: str(invoice.igstAmount !== undefined ? -invoice.igstAmount : undefined),
        legacyGstAmount: String(-invoice.gstAmount),
        categoryId: current.categoryId || type?.categoryId || invoice.billCategory,
        billTypeId: current.billTypeId || (type ? type.id : ''),
        description: current.description || `Credit against invoice ${invoice.gstInvoiceNumber || invoice.billSerialNumber}`,
      };
    });

  const matchCertification = async (invoice: InvoiceOption) => {
    setMatching(true);
    try {
      const detail = await btFetch<CertifiedInvoice>(`bills/${invoice.id}`);
      const suggestion = detail.certification?.suggestedNote;
      if (!suggestion) {
        toast({
          title: detail.certification?.summary.state === 'matched' ? 'Already matched' : 'Nothing to match',
          description: detail.certification?.summary.state === 'matched' ? 'This invoice and its notes already match the client certification in taxable and GST. Its certified deductions apply without a note.' : 'The client has not certified this invoice yet.',
        });
        return;
      }
      // Editing a note already counted against this invoice: the suggestion leaves its saved figures in,
      // so add them back — the note carries the whole difference, not just what is left over.
      const counted = existing && isNote(existing.transactionType) && existing.againstBillId === invoice.id && !existing.outsideCertification && !existing.adjustsNoteId;
      const target = counted ? withSavedNote(suggestion, existing) : suggestion;
      if (!target) {
        toast({ title: 'This note is not needed', description: 'Without it, the invoice and its other notes already match the client certification in taxable and GST.' });
        return;
      }
      // Only the taxable and GST are filled: deduction lines and a description already entered stay.
      setForm((current) => ({ ...withSuggestedNote(current, target, detail.bill, config), deductions: current.deductions, description: current.description || target.description }));
      setMatchedFrom({ reference: invoice.gstInvoiceNumber || invoice.billSerialNumber || 'the invoice', gstToFollow: target.gstToFollow });
    } catch (caught) {
      toast({ title: 'Could not load the certification', description: caught instanceof Error ? caught.message : String(caught), variant: 'destructive' });
    } finally {
      setMatching(false);
    }
  };

  /* ── retention bill: the retention it releases ────────────────────────── */
  const savedReleaseTypeId = existing?.releasesRetention?.deductionTypeId;
  const retentionTypes = deductionTypes.filter((type) => isRetentionKind(type.kind) && (type.active || type.id === savedReleaseTypeId)).sort((a, b) => a.sequence - b.sequence);
  const releaseType = deductionTypes.find((type) => type.id === form.releasesTypeId);
  // "30" or "30%"; blank = the head's fixed amounts.
  const releaseRate = form.releasesRate.trim() === '' ? null : Number(form.releasesRate.replace(/[%\s]/g, ''));
  const releaseRateInvalid = isRetention && Boolean(form.releasesTypeId) && releaseRate !== null && !(Number.isFinite(releaseRate) && releaseRate > 0 && releaseRate <= 100);
  const rateSuggestions = [...new Set([releaseType?.defaultPercent, 10, 30].filter((value): value is number => typeof value === 'number'))];
  const releaseHint = !form.releasesTypeId
    ? 'Which retention this bill recovers. Receipts on it then release that retention, rate by rate.'
    : releaseRateInvalid
      ? undefined
      : `Receipts on this bill release ${releaseType?.name ?? 'this head'}${releaseRate === null ? ' · fixed amount' : ` @ ${formatRate(releaseRate)}%`}.`;

  /* ── dates ────────────────────────────────────────────────────────────── */
  const creditDays = project?.creditDays ?? client?.paymentTermsDays ?? config.settings.defaultCreditDays;
  const computedDue = form.billDate ? addDays(form.submissionDate || form.billDate, creditDays) : '';
  const year = filedYear(form.financialYear, form.billDate, existing);
  const isYearWrong = year.send !== undefined && !isFinancialYear(year.send);

  // The lock and the change check are the server's own (`amountsLocked`, `protectedChanges`), run on the
  // bill as this form will send it — so the reason box shows exactly when the server will ask for one.
  const locked = Boolean(existing && amountsLocked(existing, config.settings));
  const preview = {
    taxableAmount: taxable,
    retentionClaimed,
    valueBasis,
    gstType: gstChoice === 'legacy' ? undefined : gstChoice,
    gstAmount: gstTotal,
    cgstAmount: gstChoice === 'cgst-sgst' ? components.cgstAmount : 0,
    sgstAmount: gstChoice === 'cgst-sgst' ? components.sgstAmount : 0,
    igstAmount: gstChoice === 'igst' ? components.igstAmount : 0,
    // The server stores the registration the attribution chain resolves — the chosen one, if any — but
    // keeps the one a bill was issued under, and leaves a bill stored without one (imported rows)
    // without, until someone chooses one.
    gstRegistrationId: keepsRegistration ? existing?.gstRegistrationId : existing && !existing.gstRegistrationId && !form.gstRegistrationId ? undefined : suggestion.registration?.id,
    deductions: deductionLines,
    gstInvoiceNumber: form.gstInvoiceNumber,
    billDate: form.billDate,
    projectId: form.projectId,
    transactionType: form.transactionType,
    againstBillId: note ? form.againstBillId || undefined : undefined,
    adjustsNoteId: note ? form.adjustsNoteId || undefined : undefined,
  };
  const protectedChanged = existing && locked ? protectedChanges(existing, preview).length > 0 : false;

  /* ── what still stops the save, said beside the button ────────────────── */
  const needsInvoice = form.transactionType === 'credit_note' && existing?.source !== 'excel_import';
  const canSave = existing ? can('Bills', 'Edit', existing.projectId) && (!form.projectId || can('Bills', 'Edit', form.projectId)) : can('Bills', 'Add', form.projectId || undefined);
  const isBlankAmount = isRetention ? !(toPaise(retentionClaimed ?? 0) > 0) : parseAmount(form.taxableAmount) === null;
  const missing = missingText(
    [
      ...(form.projectId ? [] : ['project']),
      ...(form.categoryId ? [] : ['main category']),
      ...(form.billTypeId ? [] : ['sub category']),
      ...(needsInvoice && !form.againstBillId ? ['invoice this credit note is against'] : []),
    ],
    [
      ...(form.billDate ? [] : ['bill date']),
      ...(isBlankAmount ? [isRetention ? 'retention claimed' : 'taxable amount'] : []),
      ...(protectedChanged && !form.changeReason.trim() ? ['reason for the change'] : []),
    ],
  );
  const title = documentName(form.transactionType, isRetention);
  const problem = !canSave
    ? `You do not have the right to ${existing ? 'edit' : 'add'} bills${form.projectId ? ' on this project' : ''}.`
    : (missing ??
      (releaseRateInvalid
        ? 'Correct the rate of the retention released: above 0 and up to 100, or blank.'
        : isYearWrong
          ? 'Write the financial year as 2026-27.'
          : protectedChanged && existing && !can('Bills', 'Edit After Approval', existing.projectId)
            ? 'These figures are locked: changing them needs the right Bills · Edit After Approval.'
            : basisProblemText));

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (problem || saving) return;
    setSaving(true);
    setSaveError(null);
    const body = {
      billSerialNumber: form.autoNumber && !existing ? undefined : form.billSerialNumber,
      autoNumber: !existing && form.autoNumber,
      serialNumber: existing?.serialNumber,
      transactionType: form.transactionType,
      againstBillId: note ? form.againstBillId || undefined : undefined,
      adjustsNoteId: note ? form.adjustsNoteId || undefined : undefined,
      gstInvoiceNumber: form.gstInvoiceNumber,
      billDate: form.billDate,
      financialYear: year.send,
      submissionDate: form.submissionDate,
      passedDate: form.passedDate,
      dueDate: existing ? undefined : form.dueDate,
      expectedPaymentDate: form.expectedPaymentDate,
      projectId: form.projectId,
      clientId: form.clientId || undefined,
      dgmOffice: form.dgmOffice,
      description: form.description,
      billTypeId: form.billTypeId,
      taxableAmount: taxable,
      retentionClaimed,
      valueBasis,
      gstType: gstChoice === 'legacy' ? undefined : gstChoice,
      gstPercent: gstChoice === 'legacy' ? undefined : rate,
      gstAmount: gstTotal,
      cgstAmount: gstChoice === 'cgst-sgst' ? components.cgstAmount : undefined,
      sgstAmount: gstChoice === 'cgst-sgst' ? components.sgstAmount : undefined,
      igstAmount: gstChoice === 'igst' ? components.igstAmount : undefined,
      // Left out while the bill keeps the one it was issued under: naming it would have the server work it out again.
      gstRegistrationId: keepsRegistration ? undefined : form.gstRegistrationId || undefined,
      deductions: deductionInputs,
      reworkDeductions: isReworked || undefined,
      targetWeek: form.targetWeek,
      collectionOwnerId: form.collectionOwnerId || undefined,
      currentStage: form.currentStage,
      remarks: form.remarks,
      retentionExpectedReleaseDate: form.retentionExpectedReleaseDate,
      // Always sent for a retention bill: an update rewrites the whole bill, so leaving it out drops it.
      releasesRetention: isRetention && form.releasesTypeId ? { deductionTypeId: form.releasesTypeId, rate: releaseRate } : undefined,
      taxableOrAdvance: form.taxableOrAdvance,
      changeReason: form.changeReason,
      expectedVersion: existing?.version,
      requestId: existing ? undefined : requestId,
    };
    try {
      const result = await checkedSave.run((acknowledged) =>
        existing ? btFetch<{ id: string }>(`bills/${existing.id}`, { method: 'PUT', body: { ...body, acknowledged } }) : btFetch<{ id: string }>('bills', { body: { ...body, acknowledged } }),
      );
      setIsSaved(true);
      toast({ title: `${title.charAt(0).toUpperCase()}${title.slice(1)} ${existing ? 'updated' : 'saved'}` });
      markNextNavigationAsReplace();
      router.replace(`/bill-tracking/bills/${result.id}`);
    } catch (caught) {
      // Gone back from a warning: the form stays as it was, with nothing to report.
      if (!(caught instanceof SaveWithdrawn)) setSaveError(caught instanceof Error ? caught.message : 'Could not save the bill.');
      setSaving(false);
    }
  };

  // Every field takes one column of its section's grid (FORM_GRID).
  const field = (label: React.ReactNode, control: React.ReactNode, { hint, info, id, className }: { hint?: React.ReactNode; info?: React.ReactNode; id?: string; className?: string } = {}) => (
    <FormField label={label} hint={hint} info={info} htmlFor={id} className={className}>
      {control}
    </FormField>
  );

  // What Dates & planning holds, for its folded header — the due date it will get, always.
  const ownerName = lookups.users.find((user) => user.id === form.collectionOwnerId)?.name;
  const planningParts = [
    existing ? `Due ${dateText(existing.dueDate)}` : form.dueDate ? `Due ${dateText(form.dueDate)}` : computedDue ? `Due ${dateText(computedDue)} (${creditDays} credit days)` : null,
    form.submissionDate ? `Submitted ${dateText(form.submissionDate)}` : null,
    form.passedDate ? `Passed ${dateText(form.passedDate)}` : null,
    form.expectedPaymentDate ? `Payment expected ${dateText(form.expectedPaymentDate)}` : null,
    ownerName ? `Owner: ${ownerName}` : null,
    form.currentStage ? `Stage: ${form.currentStage}` : null,
    form.targetWeek ? `Target ${weekLabel(form.targetWeek)}` : null,
    form.taxableOrAdvance ? `Bill / PI: ${form.taxableOrAdvance}` : null,
    form.remarks.trim() ? 'Remarks added' : null,
  ].filter((part): part is string => Boolean(part));
  const planningSummary = planningParts.length ? (
    <span className="flex flex-wrap gap-1.5">
      {planningParts.map((part) => (
        <span key={part} className="rounded-full border border-slate-200 bg-slate-50 px-2 py-0.5 text-[11px] font-medium text-slate-600">
          {part}
        </span>
      ))}
    </span>
  ) : (
    'Nothing set yet. The due date will come from the bill date and the credit days.'
  );

  const registrations = lookups.gstSetup?.registrations ?? [];
  // Whether the registration a bill was issued under is still one of those offered.
  const isIssuedListed = registrations.some((registration) => registration.id === existing?.gstRegistrationId);
  const amounts = amountRows(gstChoice);
  /** The number is generated by the server on save. */
  const isNumbered = !existing && config.settings.numbering.enabled && form.autoNumber;
  const saveButton = (className: string) => (
    <Button type="submit" className={cn('gap-1.5', className)} disabled={saving || problem !== null}>
      <Save className="h-4 w-4" />
      {saving ? 'Saving…' : note ? 'Save note' : 'Save bill'}
    </Button>
  );

  return (
    <form onSubmit={submit} className={cn('space-y-4', CLEAR_OF_BAR)}>
      <PageHeader icon={ReceiptIndianRupee} title={existing ? `Edit ${title} ${existing.billSerialNumber ?? ''}`.trim() : `New ${title}`} backHref={back.href} backLabel={back.label} onBackClick={leave.onClick} />

      {matchedFrom ? (
        <Notice tone="blue" title={`Filled to match the client certification of ${matchedFrom.reference}`}>
          {matchedFrom.gstToFollow ? (
            <>
              The certified taxable and GST move opposite ways, so they take two notes. This one is for the taxable. The GST of <b className="whitespace-nowrap">{formatINR(matchedFrom.gstToFollow)}</b> goes on a second note afterwards: save this one, then raise it from the certification again.
            </>
          ) : (
            <>Check the taxable and GST against the client’s certificate, add the note number and date, then save. {form.adjustsNoteId ? 'The debit note' : 'The invoice'} will then show as matched. No deductions are needed here: the certified ones already apply.</>
          )}
        </Notice>
      ) : null}

      {existing?.certification ? (
        <Notice tone="blue" title="The client has certified this bill">
          This form changes the bill as raised. The client’s certified figures stay as they are on the bill page, under Certification.
        </Notice>
      ) : null}

      {existing && locked ? (
        <Notice tone="amber" title={`This bill is at “${stepLabel(config.settings, existing.workflowStatus)}”`}>
          Changing its amounts, GST, deductions, invoice number, date or project needs the right <b>Edit After Approval</b> and a reason. Everything else can be edited freely.
        </Notice>
      ) : null}

      <div className="grid grid-cols-1 gap-4 xl:grid-cols-[minmax(0,1fr)_320px]">
        <div className="min-w-0 space-y-4">
          <FormSection step={1} title="Identification" description="The bill and GST invoice numbers, the bill date and what kind of document it is.">
              <div className={FORM_GRID}>
                {field(
                  'Bill number',
                  isNumbered ? (
                    <div className="flex h-10 items-center truncate rounded-md border border-dashed px-3 text-sm text-muted-foreground">Generated on save</div>
                  ) : (
                    <Input id="billSerialNumber" value={form.billSerialNumber} onChange={(event) => set('billSerialNumber', event.target.value)} placeholder="e.g. 175" />
                  ),
                  {
                    id: isNumbered ? undefined : 'billSerialNumber',
                    info: isNumbered ? (
                      <>
                        The next free number, for example <b className="break-all">{formatBillNumber(config.settings.numbering.pattern, year.year || lookups.currentFy, 1, config.settings.numbering.padding)}</b>. The pattern is <span className="break-all">{config.settings.numbering.pattern}</span>, from Settings.
                      </>
                    ) : existing?.source === 'excel_import' ? (
                      'The number in the imported workbook.'
                    ) : undefined,
                  },
                )}
                {!existing && config.settings.numbering.enabled
                  ? field(
                      'Auto-number',
                      <div className="flex h-10 items-center gap-2">
                        <Switch checked={form.autoNumber} onCheckedChange={(value) => set('autoNumber', value)} aria-label="Generate the bill number" />
                        <span className="text-sm text-muted-foreground">{form.autoNumber ? 'Generate' : 'Type my own'}</span>
                      </div>,
                    )
                  : null}
                {field('GST invoice / note no.', <Input id="gst-invoice" value={form.gstInvoiceNumber} onChange={(event) => set('gstInvoiceNumber', event.target.value)} placeholder="Blank if there is no GST" />, { id: 'gst-invoice' })}
                {field('Bill date *', <Input id="bill-date" type="date" required value={form.billDate} onChange={(event) => set('billDate', event.target.value)} />, { id: 'bill-date', hint: year.year && !isYearWrong ? <span>Filed under FY {year.year}</span> : undefined })}
                {field(
                  'Transaction type',
                  <Select value={form.transactionType} onValueChange={(value) => setForm((current) => withRuleBasis({ ...current, transactionType: value as BillTransactionType, againstBillId: isNote(value as BillTransactionType) ? current.againstBillId : '' }))}>
                    <SelectTrigger aria-label="Transaction type">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {TRANSACTION_TYPES.map((type) => (
                        <SelectItem key={type} value={type}>
                          {TRANSACTION_TYPE_LABELS[type]}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>,
                )}
                {can('Bills', 'Approve', form.projectId || undefined)
                  ? field('Financial year', <Input id="financial-year" value={year.shown} onChange={(event) => set('financialYear', event.target.value)} placeholder={year.year || '2026-27'} />, {
                      id: 'financial-year',
                      info: 'Taken from the bill date. Type another only to file the bill under a different year.',
                      hint: isYearWrong ? <span className="text-rose-700">Write it as 2026-27.</span> : undefined,
                    })
                  : null}
              </div>
          </FormSection>

          <FormSection step={2} title="Project & category" description="Choose the main category first — its sub categories are the ones enabled for the project.">
              <div className={FORM_GRID}>
                {field(
                  'Project *',
                  <SearchSelect id="project" aria-label="Project" value={form.projectId} onChange={changeProject} options={projectOptions} placeholder="Choose a project" searchPlaceholder="Name, site code or place" />,
                  { id: 'project', hint: lookups.projects.length === 0 ? <span className="text-amber-800">No project is assigned to you in Access Management.</span> : undefined },
                )}
                {field(
                  'Main category *',
                  <Select value={form.categoryId} onValueChange={(value) => setForm((current) => withRuleBasis({ ...current, categoryId: value, billTypeId: '' }))}>
                    <SelectTrigger aria-label="Main category">
                      <SelectValue placeholder="Choose main category" />
                    </SelectTrigger>
                    <SelectContent className="max-h-80">
                      {sortedCategories(config.billCategories)
                        .filter((category) => category.active || category.id === form.categoryId)
                        .map((category) => (
                          <SelectItem key={category.id} value={category.id}>
                            {category.name}
                          </SelectItem>
                        ))}
                    </SelectContent>
                  </Select>,
                )}
                {field(
                  'Sub category *',
                  <Select value={form.billTypeId} onValueChange={(value) => setForm((current) => withRuleBasis({ ...current, billTypeId: value }))} disabled={!form.categoryId || !form.projectId}>
                    <SelectTrigger aria-label="Sub category">
                      <SelectValue placeholder={!form.projectId ? 'Choose the project first' : !form.categoryId ? 'Choose the main category first' : subCategories.length ? 'Choose sub category' : 'None for this project'} />
                    </SelectTrigger>
                    <SelectContent className="max-h-80">
                      {subCategories.map((type) => (
                        <SelectItem key={type.id} value={type.id}>
                          {type.name}
                          {type.isRetentionBill ? ' · retention' : ''}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>,
                  { hint: form.projectId && form.categoryId && subCategories.length === 0 ? <span className="text-amber-800">None under {categoryName(form.categoryId, config.billCategories)} for this project. Add one in Settings, Bill categories.</span> : undefined },
                )}
                {field(
                  'Client',
                  <SearchSelect
                    id="client"
                    aria-label="Client"
                    value={form.clientId}
                    onChange={(value) => setForm((current) => ({ ...current, clientId: value, clientPicked: value !== '' }))}
                    options={lookups.clients.map((entry) => ({ value: entry.id, label: entry.name, detail: entry.gstin ? `GSTIN ${entry.gstin}` : undefined }))}
                    emptyLabel={project?.clientName ? `From project (${project.clientName})` : 'None'}
                    searchPlaceholder="Name or GSTIN"
                  />,
                  { id: 'client', hint: client ? <span>{client.gstin ? `GSTIN ${client.gstin}` : 'No GSTIN on the client master'}</span> : undefined },
                )}
                {field('DGM office', <Input id="dgm-office" value={form.dgmOffice} onChange={(event) => setForm((current) => ({ ...current, dgmOffice: event.target.value, dgmPicked: event.target.value.trim() !== '' }))} placeholder={project?.dgmOffice ?? 'e.g. Rayagada'} list="bt-dgm-offices" />, { id: 'dgm-office' })}
                <datalist id="bt-dgm-offices">
                  {lookups.dgmOffices.map((office) => (
                    <option key={office} value={office} />
                  ))}
                </datalist>
                {field('Description', <Input id="bill-description" value={form.description} onChange={(event) => set('description', event.target.value)} placeholder="e.g. RA Bill 4, civil works" />, { id: 'bill-description' })}
              </div>

              {/* One invoice often holds retention at two rates (10% and 30%); a retention bill says which one it recovers. */}
              {isRetention ? (
                <div className="rounded-lg border border-slate-200 bg-slate-50/60 p-3">
                  <div className={FORM_GRID}>
                    {field(
                      'Releases retention',
                      <Select value={form.releasesTypeId || 'none'} onValueChange={(value) => set('releasesTypeId', value === 'none' ? '' : value)}>
                        <SelectTrigger id="releases-type" aria-label="Retention this bill releases">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent className="max-h-80">
                          <SelectItem value="none">Not tied to a rate</SelectItem>
                          {retentionTypes.map((type) => (
                            <SelectItem key={type.id} value={type.id}>
                              {type.name}
                              {type.active ? '' : ' · inactive'}
                            </SelectItem>
                          ))}
                          {form.releasesTypeId && !retentionTypes.some((type) => type.id === form.releasesTypeId) ? <SelectItem value={form.releasesTypeId}>{releaseType?.name ?? 'A removed head'} — choose another</SelectItem> : null}
                        </SelectContent>
                      </Select>,
                      { hint: releaseHint, id: 'releases-type' },
                    )}
                    {field(
                      'Rate %',
                      <Input id="releases-rate" inputMode="decimal" list="bt-release-rates" placeholder="Fixed" disabled={!form.releasesTypeId} value={form.releasesRate} onChange={(event) => set('releasesRate', event.target.value)} />,
                      { hint: releaseRateInvalid ? <span className="text-rose-700">Above 0 and up to 100.</span> : 'Blank = the head’s fixed amounts.', id: 'releases-rate' },
                    )}
                    <datalist id="bt-release-rates">
                      {rateSuggestions.map((value) => (
                        <option key={value} value={String(value)} />
                      ))}
                    </datalist>
                  </div>
                </div>
              ) : null}

              {note ? (
                <div className="rounded-lg border border-violet-200 bg-violet-50/60 p-3">
                  <div className="grid grid-cols-1 gap-3 md:grid-cols-[minmax(0,1fr)_auto] md:items-end">
                    {field(
                      `Against invoice${needsInvoice ? ' *' : ''}`,
                      <SearchSelect
                        id="against-invoice"
                        aria-label="Against invoice"
                        className="bg-white"
                        value={form.againstBillId}
                        // Another invoice: a debit note this note settled is against the old one, so the link goes.
                        onChange={(value) => setForm((current) => ({ ...current, againstBillId: value, adjustsNoteId: value === current.againstBillId ? current.adjustsNoteId : '' }))}
                        disabled={!form.projectId}
                        options={invoiceOptions}
                        placeholder={!form.projectId ? 'Choose the project first' : invoicesLoading ? 'Loading invoices…' : 'Choose the invoice'}
                        emptyLabel={needsInvoice ? undefined : 'Not linked'}
                        searchPlaceholder="Number, date, amount or sub category"
                        noMatch={invoicesLoading ? 'Loading invoices…' : 'No invoice matches.'}
                      />,
                      {
                        id: 'against-invoice',
                        info: form.transactionType === 'credit_note' ? 'A credit note reduces what is receivable on this project: enter its amounts as negative values.' : 'A debit note adds to what is receivable. Linking it to an invoice is optional.',
                        hint: invoiceError ? (
                          <span className="text-rose-700">The invoices could not be loaded: {invoiceError}</span>
                        ) : form.projectId && !invoicesLoading && invoices.length === 0 ? (
                          <span className="text-amber-800">This project has no invoice to raise a note against.</span>
                        ) : undefined,
                      },
                    )}
                    {againstInvoice && (againstInvoice.certified || form.transactionType === 'credit_note') ? (
                      <div className="flex flex-wrap gap-2">
                        {againstInvoice.certified ? (
                          <Button type="button" variant="outline" className="gap-1.5 border-violet-300 text-violet-800" disabled={matching} onClick={() => void matchCertification(againstInvoice)}>
                            <ClipboardCheck className="h-4 w-4" /> {matching ? 'Working it out…' : 'Match the client certification'}
                          </Button>
                        ) : null}
                        {form.transactionType === 'credit_note' ? (
                          <Button type="button" variant="outline" className="gap-1.5" onClick={() => creditFullInvoice(againstInvoice)}>
                            <RotateCcw className="h-4 w-4" /> Credit the full invoice
                          </Button>
                        ) : null}
                      </div>
                    ) : null}
                  </div>
                  {againstInvoice ? (
                    <p className="mt-2 text-xs text-violet-900">
                      Invoice {againstInvoice.gstInvoiceNumber || againstInvoice.billSerialNumber}: taxable {formatINR(againstInvoice.taxableAmount)}, GST {formatINR(againstInvoice.gstAmount)}, net {formatINR(againstInvoice.netReceivable)}
                      {againstInvoice.certified ? ' after the client’s certified deductions' : ''}.
                    </p>
                  ) : null}
                  {form.adjustsNoteId ? (
                    <div className="mt-2 flex flex-wrap items-center justify-between gap-2 rounded-md border border-violet-200 bg-white px-3 py-2 text-xs text-violet-900">
                      <span className="min-w-0">
                        Settles the client’s certification of debit note <b>{adjustedReference ?? 'chosen earlier'}</b>, not of the invoice.
                      </span>
                      <Button type="button" variant="ghost" size="sm" className="h-7 text-violet-800" onClick={() => set('adjustsNoteId', '')}>
                        Unlink
                      </Button>
                    </div>
                  ) : null}
                </div>
              ) : null}
          </FormSection>

          {/*
            Two parts, as the client's certification form has them. First how GST is charged — the
            registration, the type and the rate — with why beneath. Then the amounts as the invoice
            reads them: taxable and each GST component, then the total GST and the gross they make
            (`amountRows`), each a right-aligned rupee figure.
          */}
          <FormSection
            step={3}
            title={isRetention ? 'Retention claimed' : 'Amount & GST'}
            description={isRetention ? 'No taxable or GST: the retention was billed and taxed on the original invoices.' : 'The registration and client GSTIN decide CGST + SGST or IGST; type over a component to match the invoice.'}
          >
            {isRetention ? (
              <div className="space-y-3">
                {claimSource === 'taxable' && existing ? (
                  <Notice tone="amber" title="Check the amount claimed">
                    This retention bill was saved with a taxable of {formatINR(existing.taxableAmount)}
                    {toPaise(existing.gstAmount) !== 0 ? ` and GST of ${formatINR(existing.gstAmount)}` : ''}. A retention bill has neither, so the taxable is taken as the retention claimed. Correct it if it differs, then save.
                  </Notice>
                ) : claimSource === 'lines' && existing ? (
                  <Notice tone="amber" title="Check the amount claimed">
                    This retention bill was saved as a negative retention deduction, which counted the retention off twice. It is now the retention claimed: save to store it that way.
                  </Notice>
                ) : null}
                <div className="rounded-lg border border-slate-200 bg-slate-50/50 p-3 sm:p-4">
                  <div className={amounts.grid}>
                    {field('Retention claimed *', <MoneyInput id="retention-claimed" required aria-label="Retention claimed" value={form.retentionClaimed} onChange={(value) => set('retentionClaimed', value)} />, {
                      id: 'retention-claimed',
                      info: 'The retention the client deducted from earlier bills that this bill claims back. It adds nothing to taxable or GST; receipts on this bill release it.',
                    })}
                    {field(certification ? 'Net as raised' : 'Net receivable', <FigureBox value={totals.raisedNetReceivable} strong />, { info: 'Claimed less the deductions below.' })}
                  </div>
                </div>
              </div>
            ) : (
              <>
              <div className={FORM_GRID}>
                {field(
                  'SEL GST registration',
                  <Select value={form.gstRegistrationId || (keepsRegistration && isIssuedListed ? existing?.gstRegistrationId : 'auto')} onValueChange={(value) => set('gstRegistrationId', value === 'auto' ? '' : value)}>
                    <SelectTrigger aria-label="SEL GST registration" className="[&>span]:truncate [&>span]:text-left">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent className="max-h-72">
                      {/* Left alone, a bill keeps the registration it was issued under, so "Automatic" is not a choice there. */}
                      {!isIssuedHere ? (
                        <SelectItem value="auto">Automatic{suggestion.registration && !form.gstRegistrationId ? ` (${suggestion.registration.label || suggestion.registration.stateName})` : ''}</SelectItem>
                      ) : !isIssuedListed ? (
                        <SelectItem value="auto">{existing?.gstRegistrationLabel || existing?.gstRegistrationGstin || 'As issued'} (no longer active)</SelectItem>
                      ) : null}
                      {registrations.map((registration) => (
                        <SelectItem key={registration.id} value={registration.id}>
                          {registration.label || registration.stateName} · {registration.gstin}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>,
                  { hint: registrations.length || keepsRegistration ? undefined : <span className="text-amber-800">None is set up in Expenses, GST registrations.</span> },
                )}
                {field(
                  'GST type',
                  <Select value={gstChoice} onValueChange={(value) => setForm((current) => ({ ...current, gstType: value as GstChoice, gstManual: false }))}>
                    <SelectTrigger aria-label="GST type">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {(['cgst-sgst', 'igst', 'none'] as GstType[]).map((type) => (
                        <SelectItem key={type} value={type}>
                          {GST_TYPE_LABELS[type]}
                          {!form.gstType && suggestion.gstType === type ? ' (suggested)' : ''}
                        </SelectItem>
                      ))}
                      {gstChoice === 'legacy' || (existing && !existing.gstType && existing.gstAmount) ? <SelectItem value="legacy">Not split (as imported)</SelectItem> : null}
                    </SelectContent>
                  </Select>,
                )}
                {gstChoice !== 'none' && gstChoice !== 'legacy'
                  ? field(
                      'GST rate %',
                      <Select
                        value={form.gstRateCustom || !GST_RATES.map(String).includes(form.gstRate) ? 'custom' : form.gstRate}
                        onValueChange={(value) => setForm((current) => (value === 'custom' ? { ...current, gstRateCustom: true } : { ...current, gstRate: value, gstRateCustom: false, gstManual: false }))}
                      >
                        <SelectTrigger aria-label="GST rate">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          {GST_RATES.map((option) => (
                            <SelectItem key={option} value={String(option)}>
                              {option}%
                            </SelectItem>
                          ))}
                          <SelectItem value="custom">Other rate…</SelectItem>
                        </SelectContent>
                      </Select>,
                      {
                        hint:
                          form.gstRateCustom || !GST_RATES.map(String).includes(form.gstRate) ? (
                            <Input className="mt-1 h-8" inputMode="decimal" aria-label="GST rate (other)" placeholder="Type the rate %" autoFocus={form.gstRateCustom} value={form.gstRate} onChange={(event) => setForm((current) => ({ ...current, gstRate: event.target.value, gstManual: false }))} />
                          ) : undefined,
                      },
                    )
                  : null}
              </div>
              <p className="-mt-1 text-xs text-slate-500">{keepsRegistration ? suggestion.reason.replace(/^Chosen on this bill/, 'Issued under') : suggestion.reason}</p>

              {basisAllowed ? (
                <ValueBasisPanel
                  fields={form}
                  onChange={setBasis}
                  onRemove={() => setForm((current) => ({ ...current, ...basisFields(undefined) }))}
                  onApplyRule={() => setForm((current) => withBasisRule({ ...current, basisOn: false, basisRuleId: '' }, config))}
                  onStart={() => setBasis({ basisOn: true, basisDiscount: '0', basisTaxableShare: '90', basisValueShare: '100', basisRuleId: '', basisRuleName: '', basisDriver: 'taxable' })}
                  terms={termsNow}
                  taxable={taxable}
                  valueBase={valueBase}
                  problem={basisProblemText}
                  coveringRule={coveringRule}
                  valueHeadNames={valueHeads(deductionTypes).map((type) => type.name)}
                />
              ) : null}

              <div className="rounded-lg border border-slate-200 bg-slate-50/50 p-3 sm:p-4">
                <div className={amounts.grid}>
                  {field(
                    <Term tip="Pre-GST value of the work or supply billed. Negative for a credit note.">Taxable amount *</Term>,
                    // A new taxable recomputes the GST components, as the certification form does: typed ones
                    // would otherwise stay at the old figure.
                    // With a value basis, the value executed follows a typed taxable.
                    <MoneyInput required aria-label="Taxable amount" value={form.taxableAmount} onChange={(value) => setForm((current) => syncBasis({ ...current, taxableAmount: value, gstManual: false, basisDriver: 'taxable' }))} />,
                    { className: amounts.taxable, hint: form.transactionType === 'credit_note' && taxable > 0 ? (
                      <button
                        type="button"
                        className="font-medium text-violet-700 hover:underline"
                        onClick={() =>
                          setForm((current) => {
                            // Typed GST turns negative with the taxable, so the note stays one consistent credit.
                            const negative = (value: string) => (num(value) > 0 ? String(-num(value)) : value);
                            return { ...current, taxableAmount: String(-taxable), cgstAmount: negative(current.cgstAmount), sgstAmount: negative(current.sgstAmount), igstAmount: negative(current.igstAmount), legacyGstAmount: negative(current.legacyGstAmount) };
                          })
                        }
                      >
                        Credit notes are negative: make it <span className="whitespace-nowrap">−{formatINR(taxable)}</span>
                      </button>
                    ) : undefined },
                  )}
                  {gstChoice === 'legacy'
                    ? field('GST (total, not split)', <MoneyInput aria-label="GST amount" value={form.legacyGstAmount} onChange={(value) => set('legacyGstAmount', value)} />, { info: 'Choose a GST type above to split it into CGST / SGST or IGST.' })
                    : gstChoice === 'cgst-sgst' ? (
                      <>
                        {field(`CGST @ ${computedGst.cgstRate}%`, <MoneyInput aria-label="CGST amount" value={form.gstManual ? form.cgstAmount : String(components.cgstAmount)} onChange={(value) => editComponent('cgstAmount', value)} />, { className: amounts.part })}
                        {field(`SGST @ ${computedGst.sgstRate}%`, <MoneyInput aria-label="SGST amount" value={form.gstManual ? form.sgstAmount : String(components.sgstAmount)} onChange={(value) => editComponent('sgstAmount', value)} />, { className: amounts.part })}
                      </>
                    ) : gstChoice === 'igst' ? (
                      field(`IGST @ ${computedGst.igstRate}%`, <MoneyInput aria-label="IGST amount" value={form.gstManual ? form.igstAmount : String(components.igstAmount)} onChange={(value) => editComponent('igstAmount', value)} />)
                    ) : null}
                  {gstChoice === 'cgst-sgst' || gstChoice === 'igst'
                    ? field('Total GST', <FigureBox value={gstTotal} />, {
                        className: amounts.total,
                        info: 'Worked out from the taxable. Type over a component to match the invoice.',
                        hint: isGstTyped ? <RecalculateGst source="the invoice" onRecalculate={() => set('gstManual', false)} /> : undefined,
                      })
                    : null}
                  {field('Gross', <FigureBox value={gross} strong />, { className: amounts.total, info: 'Taxable + GST.' })}
                </div>
              </div>
              </>
            )}
          </FormSection>

          <FormSection
            step={4}
            title={certification ? 'Deductions as raised' : 'Deductions'}
            description="A % line follows its configured base (e.g. Income TDS on taxable less mobilisation advance); typing an amount makes it fixed. A negative deduction adds to the net."
            actions={
              <>
                {isBalanceNote && (keepLines || isReworked) ? (
                  <Button type="button" size="sm" variant="outline" className="gap-1.5" disabled={!againstInvoice} onClick={() => setRework(!isReworked)}>
                    {isReworked ? <Undo2 className="h-4 w-4" /> : <RefreshCw className="h-4 w-4" />} {isReworked ? 'Keep as issued' : 'Work out again'}
                  </Button>
                ) : null}
                {usualTypes.length ? (
                  <Button type="button" size="sm" variant="outline" className="gap-1.5" title={`${usualTypes.map((type) => `${type.name} ${type.defaultPercent}%`).join(', ')}, as on ${lastBill?.gstInvoiceNumber || lastBill?.billSerialNumber || 'the last bill'}`} onClick={addUsualDeductions}>
                    <ListPlus className="h-4 w-4" /> Same as last bill
                  </Button>
                ) : null}
                <Button type="button" size="sm" variant="outline" className="gap-1.5" onClick={addDeduction}>
                  <Plus className="h-4 w-4" /> Add deduction
                </Button>
              </>
            }
            bodyClassName="space-y-3 p-3 sm:p-4"
          >
            {certification ? (
              <Notice tone="blue" title="The client’s certified deductions apply">
                These are the deductions as raised. The net receivable and outstanding follow the certified ones: change those on the bill page, under Certification.
              </Notice>
            ) : noteBase ? (
              <Notice tone="blue" title={`Note rule: ${noteBase.rule.name}`}>
                {ruleHeads} {ruleHeadNames.length === 1 ? 'is' : 'are'} taken of {againstReference ? `invoice ${againstReference}` : 'the invoice'} plus its notes up to this one: {formatINR(noteBase.taxable)} taxable, {formatINR(noteBase.gross)} gross.
                {noteBase.rule.countInCertification ? null : ' This note is left out of the invoice’s certification check.'}
              </Notice>
            ) : note && againstInvoice?.certified ? (
              <Notice tone="blue">
                The client’s certified deductions already apply to {againstReference ? `invoice ${againstReference}` : 'the invoice'}. Add a deduction here only if the client deducts something on the note itself.
              </Notice>
            ) : null}
            {isReworked && existing ? (
              <Notice tone="amber" title="Deductions worked out again">
                From the invoice and its notes as they stand now: {formatINR(totals.raisedTotalDeduction)} in all, {formatINR(existing.raisedTotalDeduction ?? existing.totalDeduction)} as issued. Save to keep it.
              </Notice>
            ) : null}
            <ProjectDeductionsNotice config={config} projectId={form.projectId} projectName={project?.name} />
            <DeductionEditor
              rows={form.deductions}
              setRows={setDeductionRows}
              lines={deductionLines}
              activeTypes={offeredTypes}
              deductionTypes={deductionTypes}
              gstType={deductionGstType}
              totalDeduction={totals.raisedTotalDeduction}
              defaultGstRate={config.settings.defaultGstRate}
              // No slab hint where it would mislead: a note follows its invoice's slabs, and a certified
              // bill's raised lines no longer count in the slabs (its certified ones do). A line a note
              // rule takes of the invoice plus its notes counts at its own rate, so it has a hint.
              bases={note || certification ? undefined : { taxable, gross, value: valueBase }}
              hasValueBasis={valueBase !== undefined}
              invoiceBase={noteBase ? { deductionTypeIds: noteBase.deductionTypeIds, reference: againstReference ?? 'the invoice' } : undefined}
            />
          </FormSection>

          {/*
            Optional, so folded until wanted: closed, a line says what is set (the due date the bill
            will get, the owner, the stage…) so nothing set here goes unseen; open, the dates on one
            line and the follow-up on another, then the remarks.
          */}
          <FormSection
            step={5}
            title="Dates & planning"
            description="Optional. Dates drive ageing and the due date; owner, stage and target week drive follow-up."
            collapsible={{ open: planningOpen, onOpenChange: setPlanningOpen, summary: planningSummary }}
          >
              <fieldset className="space-y-3">
                <legend className="mb-1 text-[11px] font-semibold uppercase tracking-wide text-slate-400">Dates</legend>
                {/* The dates on one line from a laptop up — four, or five with the retention release. */}
                <div className={cn('grid grid-cols-1 gap-4 sm:grid-cols-2', totals.retentionDeducted !== 0 ? 'lg:grid-cols-5' : 'lg:grid-cols-4')}>
                  {field('Submission date', <Input id="submission-date" type="date" value={form.submissionDate} onChange={(event) => set('submissionDate', event.target.value)} />, { id: 'submission-date' })}
                  {field('Bill passed date', <Input id="passed-date" type="date" value={form.passedDate} onChange={(event) => set('passedDate', event.target.value)} />, { id: 'passed-date' })}
                  {existing
                    ? field('Due date', <div className="flex h-10 items-center rounded-md border bg-slate-50 px-3 text-sm">{dateText(existing.dueDate)}</div>, { info: 'Revise it from the bill page, with a reason.' })
                    : field(
                        'Due date',
                        <Input id="due-date" type="date" value={form.dueDate} onChange={(event) => set('dueDate', event.target.value)} />,
                        {
                          id: 'due-date',
                          info: computedDue ? (
                            <>
                              Left blank, it is <b>{dateText(computedDue)}</b>: the {form.submissionDate ? 'submission' : 'bill'} date plus {creditDays} credit days.
                            </>
                          ) : undefined,
                        },
                      )}
                  {field('Expected payment date', <Input id="expected-date" type="date" value={form.expectedPaymentDate} onChange={(event) => set('expectedPaymentDate', event.target.value)} />, { id: 'expected-date' })}
                  {totals.retentionDeducted !== 0 ? field('Retention release', <Input id="release-date" type="date" value={form.retentionExpectedReleaseDate} onChange={(event) => set('retentionExpectedReleaseDate', event.target.value)} />, { id: 'release-date', info: 'When the client is expected to release the retention held on this bill.' }) : null}
                </div>
              </fieldset>
              <fieldset className="space-y-3 border-t border-slate-100 pt-4">
                <legend className="mb-1 text-[11px] font-semibold uppercase tracking-wide text-slate-400">Follow-up</legend>
                <div className={FORM_GRID}>
                  {field('Collection owner', <PersonSelect id="collection-owner" aria-label="Collection owner" value={form.collectionOwnerId} onChange={(value) => set('collectionOwnerId', value)} />, { id: 'collection-owner' })}
                  {field(
                    'Stage',
                    <Select value={form.currentStage || 'none'} onValueChange={(value) => set('currentStage', value === 'none' ? '' : value)}>
                      <SelectTrigger aria-label="Stage">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="none">—</SelectItem>
                        {config.stages
                          .filter((stage) => stage.active || stage.name === form.currentStage)
                          .sort((a, b) => a.sequence - b.sequence)
                          .map((stage) => (
                            <SelectItem key={stage.id} value={stage.name}>
                              {stage.name}
                            </SelectItem>
                          ))}
                      </SelectContent>
                    </Select>,
                  )}
                  {field('Target week', <WeekSelect id="target-week" aria-label="Target week" value={form.targetWeek} onChange={(value) => set('targetWeek', value)} emptyLabel="Not set" />, { id: 'target-week' })}
                  {field('Bill / PI', <Input id="bill-or-pi" value={form.taxableOrAdvance} onChange={(event) => set('taxableOrAdvance', event.target.value.toUpperCase())} placeholder={`BILL or ${config.settings.piMarker}`} />, { id: 'bill-or-pi', info: 'PI rows feed the PI report.' })}
                </div>
              </fieldset>
              <div className="border-t border-slate-100 pt-4">
                {field('Remarks', <Textarea id="bill-remarks" rows={2} value={form.remarks} onChange={(event) => set('remarks', event.target.value)} />, { id: 'bill-remarks' })}
              </div>
              {!existing ? <p className="text-xs text-muted-foreground">Attach the invoice and supporting documents from the bill page after saving.</p> : null}
          </FormSection>

          {protectedChanged ? (
            <Card className="border-amber-200 bg-amber-50">
              <CardContent className="space-y-2 p-4">
                <Label htmlFor="change-reason" className="font-semibold text-amber-900">
                  Reason for changing an approved bill *
                </Label>
                <Textarea id="change-reason" required rows={2} value={form.changeReason} onChange={(event) => set('changeReason', event.target.value)} placeholder="Recorded in the audit trail" />
              </CardContent>
            </Card>
          ) : null}
        </div>

        <div id="bill-calculation" className="space-y-3 xl:sticky xl:top-[calc(var(--app-header-offset,4rem)+1rem)] xl:self-start">
          <FormSection icon={Calculator} title="Calculation" description="Worked out as you type. The figures are worked out again when the bill is saved." className="border-emerald-200" bodyClassName="space-y-2 p-4 text-sm">
              {/* A retention bill has no taxable, GST or gross: its claim is what the deductions come off. */}
              {isRetention ? (
                <Row label="Retention claimed" value={retentionClaimed ?? 0} strong />
              ) : (
                <>
                  <Row label="Taxable" value={taxable} />
                  {gstChoice === 'cgst-sgst' ? (
                    <>
                      <Row label={`CGST @ ${computedGst.cgstRate}%`} value={components.cgstAmount} muted />
                      <Row label={`SGST @ ${computedGst.sgstRate}%`} value={components.sgstAmount} muted />
                    </>
                  ) : gstChoice === 'igst' ? (
                    <Row label={`IGST @ ${computedGst.igstRate}%`} value={components.igstAmount} muted />
                  ) : null}
                  <Row label="GST" value={gstTotal} />
                  <Row label="Gross" value={totals.grossAmount} strong />
                </>
              )}
              {deductionLines.map((line) => (
                <Row key={line.id} label={`− ${line.deductionTypeName}${line.gstAmount ? ' (incl. GST)' : ''}`} value={-line.amount} muted />
              ))}
              <Row label={certification ? 'Total deduction as raised' : 'Total deduction'} value={-totals.raisedTotalDeduction} />
              <div className="my-1 h-px bg-slate-200" />
              {/* Certified: the client's deductions replace the rows above, so its net moves by the difference. */}
              {certification && toPaise(totals.raisedTotalDeduction) !== toPaise(totals.totalDeduction) ? (
                <>
                  <Row label="Net as raised" value={totals.raisedNetReceivable} strong />
                  <Row label={`Client deducted ${totals.totalDeduction > totals.raisedTotalDeduction ? 'more' : 'less'}`} value={subtractMoney(totals.raisedTotalDeduction, totals.totalDeduction)} />
                </>
              ) : null}
              <Row label={config.settings.roundNetToRupee ? 'Net receivable (rounded)' : 'Net receivable'} value={totals.netReceivable} strong />
              {existing ? (
                <>
                  <Row label="Received" value={totals.totalReceived} />
                  {existing.unraised ? (
                    <div className="flex items-center justify-between gap-2">
                      <span>Outstanding</span>
                      <NotRaisedYet />
                    </div>
                  ) : (
                    <Row label="Outstanding" value={totals.outstandingAmount} strong />
                  )}
                </>
              ) : null}
          </FormSection>
          {/* Beside the form the panel is always in view, so Save sits under it; below `xl` it is in the bar. */}
          <div className="hidden space-y-2 xl:block">
            <BtError message={saveError} />
            <div className="flex gap-2">
              <Button asChild variant="outline" className="flex-1">
                <Link href={back.href} onClick={leave.onClick}>
                  Cancel
                </Link>
              </Button>
              {saveButton('flex-1')}
            </div>
            {problem ? <p className="text-xs text-amber-800">{problem}</p> : null}
          </div>
        </div>
      </div>

      <FormBar label={certification ? 'Net receivable, as certified' : 'Net receivable'} value={totals.netReceivable} panelId="bill-calculation" problem={problem} error={saveError}>
        <Button asChild variant="outline" className="hidden sm:inline-flex">
          <Link href={back.href} onClick={leave.onClick}>
            Cancel
          </Link>
        </Button>
        {saveButton('shrink-0')}
      </FormBar>
      {leave.dialog}
      {checkedSave.dialog}
    </form>
  );
}

function Row({ label, value, strong, muted }: { label: string; value: number; strong?: boolean; muted?: boolean }) {
  return (
    <div className={`flex items-center justify-between gap-2 ${muted ? 'text-xs text-muted-foreground' : ''}`}>
      <span className="min-w-0">{label}</span>
      <Amount value={value} className={strong ? 'font-semibold text-slate-900' : undefined} signed />
    </div>
  );
}
