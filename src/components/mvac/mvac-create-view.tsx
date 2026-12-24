"use client";

/**
 * Raising an MVAC: the screen. The page above it owns the register, the rules and the save.
 *
 * It is Create JMC's form with the one difference MVAC has: a JMC measures contract lines, an MVAC
 * accepts material that has arrived, so what is added is what a GRN has accepted and no certificate
 * has taken, across every vendor.
 */

import { useMemo, useState, type MouseEvent, type ReactNode, type RefObject } from "react";
import {
  CalendarDays,
  FilePlus,
  FileText,
  Loader2,
  PackageSearch,
  Paperclip,
  Plus,
  Save,
  Send,
  Trash2,
  UserCheck,
} from "lucide-react";
import { parseQtyInput, qtyWithUnit } from "@/lib/project-management-mc-register";
import { mvacFormTotals, type MvacFormRow, type MvacLine } from "@/lib/project-management-mvac-lines";
import { supplyTotalText, type SupplyAttachment } from "@/lib/project-management-supply-register";
import { formatQuantity } from "@/lib/quantity-format";
import { CertificateField, atFault } from "@/components/jmc/certificate-form";
import {
  ACTIONS_COLUMN,
  CLOSE_TABLE,
  FLEXIBLE_COLUMN,
  PROBLEM_ROW,
  ROOMY_ONLY,
} from "@/components/jmc/record-table";
import { StageRun } from "@/components/jmc/stage-desk";
import { MvacGrnChips, MvacItemsDialog } from "@/components/mvac/mvac-item-selector";
import { MvacPageShell } from "@/components/mvac/mvac-page-shell";
import {
  ENTRY_FIELD_COLOURS,
  ENTRY_FIELD_INPUT,
  EntryItemsFooter,
  EntryRowNumber,
} from "@/components/project-management/entry-form-kit";
import { PmDataList, PmEmptyState, type PmListColumn } from "@/components/project-management/pm-shell";
import {
  SupplyFileList,
  SupplyFilePicker,
  type SupplyUploads,
} from "@/components/project-management/supply-document-files";
import type { PMFieldSetting } from "@/components/project-management/use-field-control";
import { usePaging } from "@/components/project-management/use-paging";
import { InfoTip } from "@/components/shared/info-tip";
import { PageHeader, type HeaderCrumb } from "@/components/shared/page-header";
import { Pager } from "@/components/shared/pager";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";

const CARD = "rounded-2xl border border-border/60 bg-card p-4 shadow-sm sm:p-5";
const ROWS_PER_PAGE = 100;

/** The details Settings › Field Control can rename; all but the date it can also hide or make compulsory. */
export type MvacDetail = "docDate" | "counterparty" | "remarks";

export interface MvacFormValues {
  docDate: string;
  counterparty: string;
  remarks: string;
  rows: MvacFormRow[];
  /** The files a draft already carries. */
  files: SupplyAttachment[];
}

export interface MvacCreateViewProps {
  title: string;
  crumbs: HeaderCrumb[];
  back: { href: string; label: string; onClick: (event: MouseEvent<HTMLAnchorElement>) => void };
  /** Anything that has to be said before the form: a failed read, a missing right. */
  notices?: ReactNode;
  /** Holds the fields, so the first mistake can be found and shown. */
  formRef: RefObject<HTMLDivElement | null>;
  /** How often a save has been refused: each time, the list turns to the first item at fault. */
  refusals: number;
  /** The configured stages; null while they are not known. */
  steps: readonly string[] | null;
  /** Every ordered item, those that cannot be chosen included. */
  lines: readonly MvacLine[];
  form: MvacFormValues;
  onChange: (change: Partial<MvacFormValues>) => void;
  uploads: SupplyUploads;
  fields: Record<MvacDetail, PMFieldSetting>;
  /** What is wrong with each item, by row id. */
  rowProblems: ReadonlyMap<string, string>;
  detailProblems: Partial<Record<MvacDetail, string>>;
  dateNote?: string;
  itemsProblem?: string;
  canRaise: boolean;
  saving: "draft" | "raise" | null;
  onSave: (submit: boolean) => void;
}

/** A row of the form with its item found; `line` is missing when its order has been withdrawn. */
type FormLine = MvacFormRow & { index: number; line: MvacLine | undefined; problem: string | undefined };

export function MvacCreateView({
  title,
  crumbs,
  back,
  notices,
  formRef,
  refusals,
  steps,
  lines,
  form,
  onChange,
  uploads,
  fields,
  rowProblems,
  detailProblems,
  dateNote,
  itemsProblem,
  canRaise,
  saving,
  onSave,
}: MvacCreateViewProps) {
  const [isPicking, setIsPicking] = useState(false);
  const disabled = !canRaise || saving !== null;

  const lineById = useMemo(() => new Map(lines.map((line) => [line.id, line])), [lines]);
  const onForm = useMemo(() => new Set(form.rows.map((row) => row.id)), [form.rows]);
  const rows = form.rows.map(
    (row, index): FormLine => ({ ...row, index, line: lineById.get(row.id), problem: rowProblems.get(row.id) }),
  );
  const paging = usePaging(rows, ROWS_PER_PAGE);
  const { onPage, pageSize } = paging.pager;
  const [answered, setAnswered] = useState(refusals);
  if (refusals !== answered) {
    setAnswered(refusals);
    const atFaultIndex = rows.findIndex((row) => row.problem);
    if (atFaultIndex >= 0) onPage(Math.floor(atFaultIndex / pageSize) + 1);
  }
  const totals = mvacFormTotals(form.rows, lineById);
  const canAddMore = lines.some((line) => line.availability.state === "ready" && !onForm.has(line.id));

  const addItems = (chosen: readonly MvacLine[]) => {
    // Accepting all of it is the usual case, and the figure the person then agrees to or cuts down.
    onChange({
      rows: [
        ...form.rows,
        ...chosen.map((line) => ({ id: line.id, qty: String(line.ledger.availableQty) })),
      ],
    });
    setIsPicking(false);
  };

  const columns: PmListColumn<FormLine>[] = [
    {
      header: "#",
      className: cn("w-10", ROOMY_ONLY),
      mobile: "omit",
      cell: (row) => <EntryRowNumber index={row.index} />,
    },
    {
      header: "Item",
      className: FLEXIBLE_COLUMN,
      mobile: "title",
      cell: ({ line }) => (
        <span
          className="block font-medium sm:line-clamp-3 min-[1400px]:line-clamp-2"
          title={line?.ledger.itemDescription}
        >
          {line?.ledger.itemDescription || "Item no longer on an order"}
        </span>
      ),
    },
    {
      header: "Purchase order",
      className: "whitespace-nowrap",
      cell: ({ line }) => <span title={line?.ledger.poNumber}>{line?.ledger.poNumber || "—"}</span>,
    },
    {
      header: "Vendor",
      cell: ({ line }) => (
        <span
          className="block truncate sm:max-w-[8rem] min-[1700px]:max-w-[16rem]"
          title={line?.vendorName || undefined}
        >
          {line?.vendorName || "—"}
        </span>
      ),
    },
    {
      header: "From GRN",
      cell: ({ line }) => <MvacGrnChips grns={line?.grns ?? []} unit={line?.ledger.unit} />,
    },
    {
      header: "Received",
      align: "right",
      cell: ({ line }) => (
        <span className="whitespace-nowrap tabular-nums">
          {line ? formatQuantity(line.ledger.upstreamQty) : "—"}
          <span className="sm:hidden"> {line?.ledger.unit}</span>
        </span>
      ),
    },
    {
      header: "Available",
      align: "right",
      mobile: "omit",
      cell: ({ line }) => (
        <span className="font-semibold tabular-nums">{line ? formatQuantity(line.ledger.availableQty) : "—"}</span>
      ),
    },
    { header: "Unit", mobile: "omit", cell: ({ line }) => line?.ledger.unit || "—" },
    {
      header: "Quantity",
      align: "right",
      mobile: "footer",
      cell: ({ id, qty, line, problem }) => (
        <div className="w-full sm:min-w-[9rem]">
          {/* On a phone the balance stands beside the box it limits; there is no column for it. */}
          <div className="mb-1 flex items-baseline justify-between gap-2 text-xs sm:hidden">
            <span className="font-medium">Quantity{line?.ledger.unit ? ` (${line.ledger.unit})` : ""}</span>
            <span className="text-muted-foreground">
              Available: {line ? qtyWithUnit(line.ledger.availableQty, line.ledger.unit) : "—"}
            </span>
          </div>
          {/* Text, not a number field: a mouse wheel over one of those changes it unnoticed. */}
          <Input
            type="text"
            inputMode="decimal"
            autoComplete="off"
            value={qty}
            disabled={disabled || !line}
            onFocus={(event) => event.target.select()}
            onChange={(event) =>
              onChange({
                rows: form.rows.map((row) => (row.id === id ? { ...row, qty: event.target.value } : row)),
              })
            }
            aria-label={`Quantity of ${line?.ledger.itemDescription ?? "this item"}`}
            aria-invalid={Boolean(problem)}
            data-problem={problem ? "true" : undefined}
            className={cn(
              "h-11 text-right text-base font-semibold tabular-nums sm:h-9 sm:text-sm",
              problem && "border-rose-500",
            )}
          />
          {problem ? (
            <p className="mt-1 text-left text-xs font-medium text-rose-700" aria-live="polite">
              {problem}
            </p>
          ) : null}
        </div>
      ),
    },
    {
      header: "Remove",
      className: ACTIONS_COLUMN,
      align: "right",
      mobile: "aside",
      cell: ({ id, line }) => (
        <Button
          type="button"
          variant="ghost"
          size="icon"
          disabled={disabled}
          onClick={() => onChange({ rows: form.rows.filter((row) => row.id !== id) })}
          aria-label={`Take ${line?.ledger.itemDescription ?? "this item"} off`}
          title="Take off"
          className="text-muted-foreground hover:text-rose-700 max-sm:-mr-2 max-sm:-mt-2 max-sm:h-11 max-sm:w-11 sm:h-8 sm:w-8"
        >
          <Trash2 className="h-4 w-4" aria-hidden="true" />
        </Button>
      ),
    },
  ];

  const addButton = (
    <Button
      type="button"
      variant="outline"
      size="sm"
      disabled={disabled}
      onClick={() => setIsPicking(true)}
      className="max-sm:h-11 max-sm:w-full"
    >
      <Plus className="mr-1.5 h-4 w-4" aria-hidden="true" />
      Add items
    </Button>
  );

  return (
    <MvacPageShell>
      <PageHeader
        sticky
        title={title}
        icon={FilePlus}
        breadcrumbs={crumbs}
        backHref={back.href}
        backLabel={back.label}
        onBackClick={back.onClick}
        actions={
          canRaise ? (
            <>
              <Button type="button" variant="outline" disabled={disabled} onClick={() => onSave(false)}>
                {saving === "draft" ? (
                  <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden="true" />
                ) : (
                  <Save className="mr-2 h-4 w-4" aria-hidden="true" />
                )}
                {saving === "draft" ? "Saving…" : "Save draft"}
              </Button>
              <Button type="button" disabled={disabled || !steps} onClick={() => onSave(true)}>
                {saving === "raise" ? (
                  <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden="true" />
                ) : (
                  <Send className="mr-2 h-4 w-4" aria-hidden="true" />
                )}
                {saving === "raise" ? "Raising…" : "Raise MVAC"}
              </Button>
            </>
          ) : undefined
        }
      />

      <div ref={formRef} className="space-y-4">
        {notices}

        {steps ? (
          <section aria-label="Where it goes" className={cn(CARD, "space-y-3")}>
            {steps.length ? <StageRun raiseLabel="Create MVAC" steps={steps} at={-1} /> : null}
            <p className="text-sm text-muted-foreground">
              {steps.length
                ? `Raising it hands it to ${steps[0]}. A draft stays here and holds no quantity until it is raised.`
                : "No approval stages are set up, so a raised certificate goes straight to the register. A draft holds no quantity until it is raised."}
            </p>
          </section>
        ) : null}

        <section aria-label="Certificate details" className={CARD}>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <CertificateField
              id="mvac-date"
              label={fields.docDate.label}
              icon={CalendarDays}
              colour={ENTRY_FIELD_COLOURS[3]}
              required
              info="The day of the joint inspection. The MVAC number is given when it is saved, and carries this date."
              problem={detailProblems.docDate}
              note={dateNote}
            >
              <Input
                id="mvac-date"
                type="date"
                value={form.docDate}
                disabled={disabled}
                onChange={(event) => onChange({ docDate: event.target.value })}
                className={cn(ENTRY_FIELD_INPUT, detailProblems.docDate && "border-rose-500")}
                style={detailProblems.docDate ? undefined : { borderLeftColor: ENTRY_FIELD_COLOURS[3] }}
                {...atFault("mvac-date", detailProblems.docDate)}
              />
            </CertificateField>
            {fields.counterparty.visible ? (
              <CertificateField
                id="mvac-counterparty"
                label={fields.counterparty.label}
                icon={UserCheck}
                colour={ENTRY_FIELD_COLOURS[2]}
                required={fields.counterparty.required}
                problem={detailProblems.counterparty}
                className="lg:col-span-3"
              >
                <Input
                  id="mvac-counterparty"
                  value={form.counterparty}
                  placeholder="Who signs for the client"
                  disabled={disabled}
                  onChange={(event) => onChange({ counterparty: event.target.value })}
                  className={cn(ENTRY_FIELD_INPUT, detailProblems.counterparty && "border-rose-500")}
                  style={detailProblems.counterparty ? undefined : { borderLeftColor: ENTRY_FIELD_COLOURS[2] }}
                  {...atFault("mvac-counterparty", detailProblems.counterparty)}
                />
              </CertificateField>
            ) : null}
            {fields.remarks.visible ? (
              <CertificateField
                id="mvac-remarks"
                label={fields.remarks.label}
                icon={FileText}
                colour="#64748b"
                required={fields.remarks.required}
                problem={detailProblems.remarks}
                className="sm:col-span-2 lg:col-span-4"
              >
                <Textarea
                  id="mvac-remarks"
                  rows={2}
                  value={form.remarks}
                  placeholder="What was observed, who attended, conditions at site"
                  disabled={disabled}
                  onChange={(event) => onChange({ remarks: event.target.value })}
                  className={detailProblems.remarks ? "border-rose-500" : undefined}
                  {...atFault("mvac-remarks", detailProblems.remarks)}
                />
              </CertificateField>
            ) : null}
            <div className="min-w-0 space-y-2 sm:col-span-2 lg:col-span-4">
              <p className="flex items-center gap-2 text-xs font-extrabold text-muted-foreground">
                <span
                  className="grid h-5 w-5 shrink-0 place-items-center rounded-[7px] text-white"
                  style={{ backgroundColor: ENTRY_FIELD_COLOURS[1] }}
                  aria-hidden="true"
                >
                  <Paperclip className="h-3 w-3" />
                </span>
                Files
              </p>
              {form.files.length ? (
                <SupplyFileList
                  files={form.files}
                  disabled={disabled}
                  onRemove={(file) =>
                    onChange({ files: form.files.filter((entry) => entry.storagePath !== file.storagePath) })
                  }
                />
              ) : null}
              <SupplyFilePicker uploads={uploads} disabled={disabled} />
            </div>
          </div>
        </section>

        <section aria-label="Items" className="space-y-3">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-[15px] font-semibold tracking-tight sm:text-base">Items</h2>
            <InfoTip label="About the items">
              One row for each ordered item, whoever supplied it. Only what a GRN has accepted, and no other
              certificate has taken, can be added.
            </InfoTip>
          </div>
          {itemsProblem ? (
            <p
              role="alert"
              tabIndex={-1}
              data-problem="true"
              className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-sm font-medium text-rose-800 focus:outline-none"
            >
              {itemsProblem}
            </p>
          ) : null}

          <PmDataList
            dense
            rows={paging.rows}
            columns={columns}
            tableClassName={CLOSE_TABLE}
            rowClassName={(row) => (row.problem ? PROBLEM_ROW : undefined)}
            empty={
              <PmEmptyState
                icon={PackageSearch}
                title={canAddMore ? "Nothing on this certificate yet" : "Nothing is waiting for joint acceptance"}
                description={
                  canAddMore
                    ? "Add the items the client has accepted at site."
                    : "An item can be added once a GRN has accepted it at site and no other certificate holds it."
                }
                action={addButton}
              />
            }
            foot={
              <EntryItemsFooter
                itemCount={rows.length}
                withQtyCount={rows.filter((row) => (parseQtyInput(row.qty) ?? 0) > 0).length}
                totalLabel="Total quantity"
                total={supplyTotalText(totals, "presentedQty", 3)}
                action={addButton}
              />
            }
          />
          {rows.length > ROWS_PER_PAGE ? <Pager {...paging.pager} /> : null}
        </section>
      </div>

      {isPicking ? (
        <MvacItemsDialog lines={lines} onForm={onForm} onAdd={addItems} onClose={() => setIsPicking(false)} />
      ) : null}
    </MvacPageShell>
  );
}
