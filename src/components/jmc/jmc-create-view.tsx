"use client";

/**
 * Raising a JMC: the screen. The page above it owns the reading, the rules and the save.
 *
 * What the client has already certified stands beside what is being measured on every line, with what
 * is left between them, because the certificate is refused, or paid short, when the two are confused.
 */

import { useMemo, useState, type MouseEvent, type ReactNode, type RefObject } from "react";
import Link from "next/link";
import {
  CalendarDays,
  CheckCircle2,
  FileCheck2,
  FilePlus,
  FolderOpen,
  Hash,
  History,
  ListOrdered,
  Loader2,
  Plus,
  Printer,
  Send,
  Trash2,
} from "lucide-react";
import {
  jmcFormTotals,
  jmcMoney,
  jmcRowNote,
  jmcScopeKey,
  jmcScopeText,
  type JmcBoqLine,
  type JmcFormRow,
} from "@/lib/project-management-jmc-register";
import { parseQtyInput, plural, qtyWithUnit, unitTotalText } from "@/lib/project-management-mc-register";
import { formatQuantity } from "@/lib/quantity-format";
import { CertificateField, atFault } from "@/components/jmc/certificate-form";
import { JmcItemsDialog } from "@/components/jmc/jmc-item-picker";
import { JmcPageShell } from "@/components/jmc/jmc-page-shell";
import {
  ACTIONS_COLUMN,
  CLOSE_TABLE,
  FLEXIBLE_COLUMN,
  PROBLEM_ROW,
  ROOMY_ONLY,
  TWO_LINE_HEAD,
  WIDE_ONLY,
} from "@/components/jmc/record-table";
import { StageRun } from "@/components/jmc/stage-desk";
import {
  ENTRY_FIELD_COLOURS,
  ENTRY_FIELD_INPUT,
  EntryItemsFooter,
  EntryRowNumber,
} from "@/components/project-management/entry-form-kit";
import { PmStateCard } from "@/components/project-management/pm-page-states";
import { PmDataList, PmEmptyState, type PmListColumn } from "@/components/project-management/pm-shell";
import { usePaging } from "@/components/project-management/use-paging";
import { InfoTip } from "@/components/shared/info-tip";
import { PageHeader, type HeaderCrumb } from "@/components/shared/page-header";
import { Pager } from "@/components/shared/pager";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";

const CARD = "rounded-2xl border border-border/60 bg-card p-4 shadow-sm sm:p-5";
const ROWS_PER_PAGE = 100;

/** A field that shows something and cannot be typed in. */
interface ShownField {
  value: string;
  /** What stands in it while there is no value. */
  placeholder?: string;
  problem?: ReactNode;
  note?: ReactNode;
}

export interface JmcCreateViewProps {
  crumbs: HeaderCrumb[];
  back: { href: string; label: string; onClick: (event: MouseEvent<HTMLAnchorElement>) => void };
  /** Anything that has to be said before the form: a failed read, a workflow with no stages. */
  notices?: ReactNode;
  /** Holds the fields, so the first mistake can be found and shown. */
  formRef: RefObject<HTMLDivElement | null>;
  /** How often a save has been refused: each time, the list turns to the first line at fault. */
  refusals: number;
  /** The configured stages; null while they are not known. */
  steps: readonly string[] | null;
  projectId: string;
  /** The projects this person may raise a JMC on. */
  projects: ReadonlyArray<{ id: string; projectName?: string }>;
  onProject: (projectId: string) => void;
  number: ShownField;
  order: ShownField;
  date: { value: string; problem?: string; note?: string };
  onDate: (date: string) => void;
  /** The project's BOQ; null while it is not known. */
  lines: readonly JmcBoqLine[] | null;
  /** It is being read for the first time. */
  isReading: boolean;
  rows: readonly JmcFormRow[];
  onRows: (rows: JmcFormRow[]) => void;
  /** What is wrong with each line, by item id. */
  rowProblems: ReadonlyMap<string, string>;
  itemsProblem?: string;
  isSaving: boolean;
  onSave: () => void;
}

/** A row of the form with its item found; `line` is missing when it has left the BOQ. */
type FormLine = JmcFormRow & {
  index: number;
  line: JmcBoqLine | undefined;
  problem: string | undefined;
  amount: number;
};

export function JmcCreateView({
  crumbs,
  back,
  notices,
  formRef,
  refusals,
  steps,
  projectId,
  projects,
  onProject,
  number,
  order,
  date,
  onDate,
  lines,
  isReading,
  rows: formRows,
  onRows,
  rowProblems,
  itemsProblem,
  isSaving,
  onSave,
}: JmcCreateViewProps) {
  const [isPicking, setIsPicking] = useState(false);
  const disabled = isSaving || !lines;

  const lineById = useMemo(() => new Map((lines ?? []).map((line) => [line.id, line])), [lines]);
  const onForm = useMemo(() => new Set(formRows.map((row) => row.id)), [formRows]);
  const rows = formRows.map((row, index): FormLine => {
    const line = lineById.get(row.id);
    return {
      ...row,
      index,
      line,
      problem: rowProblems.get(row.id),
      amount: Math.max(0, parseQtyInput(row.qty) ?? 0) * (line?.rate ?? 0),
    };
  });
  const paging = usePaging(rows, ROWS_PER_PAGE);
  const { onPage, pageSize } = paging.pager;
  const [answered, setAnswered] = useState(refusals);
  if (refusals !== answered) {
    setAnswered(refusals);
    const atFaultIndex = rows.findIndex((row) => row.problem);
    if (atFaultIndex >= 0) onPage(Math.floor(atFaultIndex / pageSize) + 1);
  }
  const totals = jmcFormTotals(formRows, lineById);
  const hasSeveralScopes =
    new Set(rows.flatMap(({ line }) => (line ? [jmcScopeKey(line)] : []))).size > 1;

  const columns: PmListColumn<FormLine>[] = [
    {
      header: "#",
      className: cn("w-10", ROOMY_ONLY),
      mobile: "omit",
      cell: (row) => <EntryRowNumber index={row.index} />,
    },
    {
      header: "ERP SL No",
      className: cn("whitespace-nowrap", WIDE_ONLY),
      cell: ({ line }) => line?.erpSlNo || "—",
    },
    {
      header: "BOQ SL No",
      className: "min-w-[3.75rem] whitespace-nowrap",
      headClassName: TWO_LINE_HEAD,
      cell: ({ line }) => line?.boqSlNo || "—",
    },
    {
      header: "Description",
      className: FLEXIBLE_COLUMN,
      mobile: "title",
      cell: ({ line }) => (
        <span
          className="block font-medium max-sm:line-clamp-4 sm:line-clamp-3 min-[1400px]:line-clamp-2"
          title={line?.description}
        >
          {line ? line.description || "—" : "No longer in the BOQ"}
        </span>
      ),
    },
    ...(hasSeveralScopes
      ? [
          {
            header: "Scope",
            cell: ({ line }) => (
              <span
                className="block truncate sm:max-w-[7rem] min-[1700px]:max-w-[11rem]"
                title={line ? jmcScopeText(line) : undefined}
              >
                {line ? jmcScopeText(line) : "—"}
              </span>
            ),
          } satisfies PmListColumn<FormLine>,
        ]
      : []),
    { header: "Unit", mobile: "omit", cell: ({ line }) => line?.unit || "—" },
    {
      header: "BOQ quantity",
      align: "right",
      headClassName: TWO_LINE_HEAD,
      cell: ({ line }) => (
        <span className="whitespace-nowrap tabular-nums">
          {line && line.boqQty > 0 ? formatQuantity(line.boqQty) : "—"}
        </span>
      ),
    },
    {
      header: "Certified so far",
      align: "right",
      headClassName: TWO_LINE_HEAD,
      cell: ({ line }) => <span className="tabular-nums">{line ? formatQuantity(line.certifiedQty) : "—"}</span>,
    },
    {
      header: "Left to certify",
      align: "right",
      headClassName: TWO_LINE_HEAD,
      mobile: "omit",
      cell: ({ line }) => (
        <span className="font-semibold tabular-nums">
          {line && line.balanceQty !== null ? formatQuantity(line.balanceQty) : "—"}
        </span>
      ),
    },
    {
      header: "Rate",
      align: "right",
      cell: ({ line }) => <span className="whitespace-nowrap tabular-nums">{line ? jmcMoney(line.rate) : "—"}</span>,
    },
    {
      header: "Executed now",
      align: "right",
      mobile: "footer",
      cell: ({ id, qty, line, problem, amount }) => {
        const note = jmcRowNote({ id, qty }, line);
        return (
          <div className="w-full sm:min-w-[9rem]">
            {/* On a phone what is left stands beside the box it limits; there is no column for it. */}
            <div className="mb-1 flex items-baseline justify-between gap-2 text-xs sm:hidden">
              <span className="font-medium">Executed now{line?.unit ? ` (${line.unit})` : ""}</span>
              <span className="text-muted-foreground">
                {line?.balanceQty == null
                  ? "No BOQ quantity"
                  : `Left to certify: ${qtyWithUnit(line.balanceQty, line.unit)}`}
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
                onRows(formRows.map((row) => (row.id === id ? { ...row, qty: event.target.value } : row)))
              }
              aria-label={`Executed quantity of ${line?.boqSlNo ?? ""} ${line?.description ?? "this item"}`}
              aria-invalid={Boolean(problem)}
              data-problem={problem ? "true" : undefined}
              className={cn(
                "h-11 text-right text-base font-semibold tabular-nums sm:h-9 sm:text-sm",
                problem && "border-rose-500",
              )}
            />
            {problem || note ? (
              <p
                className={cn(
                  "mt-1 text-left text-xs font-medium",
                  problem ? "text-rose-700" : "text-amber-700",
                )}
                aria-live="polite"
              >
                {problem || note}
              </p>
            ) : null}
            <p className="mt-1.5 flex justify-between gap-2 text-sm sm:hidden">
              <span className="text-muted-foreground">Amount</span>
              <span className="font-semibold tabular-nums">{jmcMoney(amount)}</span>
            </p>
          </div>
        );
      },
    },
    {
      header: "Amount",
      align: "right",
      mobile: "omit",
      cell: ({ amount }) => <span className="whitespace-nowrap font-medium tabular-nums">{jmcMoney(amount)}</span>,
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
          disabled={isSaving}
          onClick={() => onRows(formRows.filter((row) => row.id !== id))}
          aria-label={`Take ${line?.boqSlNo ?? "this item"} off`}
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
    <JmcPageShell>
      <PageHeader
        sticky
        title="Create JMC"
        icon={FilePlus}
        breadcrumbs={crumbs}
        backHref={back.href}
        backLabel={back.label}
        onBackClick={back.onClick}
        actions={
          <Button type="button" disabled={disabled} onClick={onSave}>
            {isSaving ? (
              <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden="true" />
            ) : (
              <Send className="mr-2 h-4 w-4" aria-hidden="true" />
            )}
            {isSaving ? "Raising…" : "Raise JMC"}
          </Button>
        }
      />

      <div ref={formRef} className="space-y-4">
        {notices}

        {steps?.length ? (
          <section aria-label="Where it goes" className={cn(CARD, "space-y-3")}>
            <StageRun raiseLabel="Create JMC" steps={steps} at={-1} />
            <p className="text-sm text-muted-foreground">Raising it hands it to {steps[0]}.</p>
          </section>
        ) : null}

        <section aria-label="Certificate details" className={CARD}>
          {/* The number and the work order are long; a date is not. */}
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-[minmax(0,1.2fr)_minmax(0,1.3fr)_minmax(0,1.1fr)_minmax(0,0.8fr)]">
            <CertificateField
              id="jmc-project"
              label="Project"
              icon={FolderOpen}
              colour={ENTRY_FIELD_COLOURS[0]}
              required
            >
              <Select value={projectId} onValueChange={onProject} disabled={isSaving}>
                <SelectTrigger
                  id="jmc-project"
                  className={cn(ENTRY_FIELD_INPUT, "text-left [&>span]:truncate")}
                  style={{ borderLeftColor: ENTRY_FIELD_COLOURS[0] }}
                >
                  <SelectValue placeholder="Choose a project" />
                </SelectTrigger>
                <SelectContent>
                  {projects.map((project) => (
                    <SelectItem key={project.id} value={project.id}>
                      {project.projectName || "Project without a name"}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </CertificateField>
            <CertificateField
              id="jmc-number"
              label="JMC No."
              icon={Hash}
              colour={ENTRY_FIELD_COLOURS[1]}
              info="Comes from the number series of the first item's scope, and is given when the JMC is raised. It cannot be typed."
              problem={number.problem}
              note={number.note}
            >
              <Input
                id="jmc-number"
                readOnly
                value={number.value}
                placeholder={number.placeholder}
                title={number.value || undefined}
                className={cn(ENTRY_FIELD_INPUT, "bg-muted/50", number.problem && "border-rose-500")}
                style={number.problem ? undefined : { borderLeftColor: ENTRY_FIELD_COLOURS[1] }}
                {...atFault("jmc-number", number.problem)}
              />
            </CertificateField>
            <CertificateField
              id="jmc-order"
              label="Work order No."
              icon={ListOrdered}
              colour={ENTRY_FIELD_COLOURS[2]}
              problem={order.problem}
            >
              <Input
                id="jmc-order"
                readOnly
                value={order.value}
                placeholder={order.placeholder}
                title={order.value || undefined}
                className={cn(ENTRY_FIELD_INPUT, "truncate bg-muted/50", order.problem && "border-rose-500")}
                style={order.problem ? undefined : { borderLeftColor: ENTRY_FIELD_COLOURS[2] }}
                {...atFault("jmc-order", order.problem)}
              />
            </CertificateField>
            <CertificateField
              id="jmc-date"
              label="JMC date"
              icon={CalendarDays}
              colour={ENTRY_FIELD_COLOURS[3]}
              required
              problem={date.problem}
              note={date.note}
            >
              <Input
                id="jmc-date"
                type="date"
                value={date.value}
                disabled={isSaving}
                onChange={(event) => onDate(event.target.value)}
                className={cn(ENTRY_FIELD_INPUT, date.problem && "border-rose-500")}
                style={date.problem ? undefined : { borderLeftColor: ENTRY_FIELD_COLOURS[3] }}
                {...atFault("jmc-date", date.problem)}
              />
            </CertificateField>
          </div>
        </section>

        <section aria-label="Items" className="space-y-3">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-[15px] font-semibold tracking-tight sm:text-base">Items</h2>
            <InfoTip label="About the items">
              One row for each BOQ item. Enter what was measured this time under Executed now. Only what the
              client certifies later counts against the BOQ quantity.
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

          {!lines && isReading ? (
            <Skeleton className="h-48 w-full rounded-xl" />
          ) : lines ? (
            <PmDataList
              dense
              rows={paging.rows}
              columns={columns}
              tableClassName={CLOSE_TABLE}
              rowClassName={(row) => (row.problem ? PROBLEM_ROW : undefined)}
              empty={
                <PmEmptyState
                  icon={FileCheck2}
                  title={lines.length ? "Nothing on this JMC yet" : "This project has no BOQ yet"}
                  description={
                    lines.length
                      ? "Add the BOQ items that were measured."
                      : "A JMC measures BOQ items, so the BOQ has to be added first."
                  }
                  action={lines.length ? addButton : undefined}
                />
              }
              foot={
                <EntryItemsFooter
                  itemCount={rows.length}
                  withQtyCount={totals.measured}
                  totalLabel="Total amount"
                  total={jmcMoney(totals.amount)}
                  action={addButton}
                  note={totals.measured ? `Executed now: ${unitTotalText(totals.units)}` : undefined}
                />
              }
            />
          ) : null}
          {rows.length > ROWS_PER_PAGE ? <Pager {...paging.pager} /> : null}
        </section>
      </div>

      {isPicking && lines ? (
        <JmcItemsDialog
          lines={lines}
          onForm={onForm}
          onAdd={(chosen) => {
            onRows([...formRows, ...chosen.map((line) => ({ id: line.id, qty: "" }))]);
            setIsPicking(false);
          }}
          onClose={() => setIsPicking(false)}
        />
      ) : null}
    </JmcPageShell>
  );
}

/** What a JMC that has just been raised came to, and where to go from here. */
export function JmcRaisedCard({
  jmcNo,
  projectName,
  itemCount,
  amount,
  stage,
  printHref,
  logHref,
  onAnother,
}: {
  jmcNo: string;
  projectName: string;
  itemCount: number;
  amount: number;
  /** The stage it went to. */
  stage: string;
  /** Empty when it cannot be printed. */
  printHref: string;
  /** Empty when it was raised on another project than the one open. */
  logHref: string;
  onAnother: () => void;
}) {
  return (
    <PmStateCard
      icon={CheckCircle2}
      title={`${jmcNo} raised`}
      text={`${plural(itemCount, "item")} worth ${jmcMoney(amount)} on ${projectName}, now with ${stage}.`}
      action={
        <>
          <Button type="button" onClick={onAnother}>
            <FilePlus className="mr-2 h-4 w-4" aria-hidden="true" />
            Raise another
          </Button>
          {printHref ? (
            <Button asChild variant="outline">
              <a href={printHref} target="_blank" rel="noopener noreferrer">
                <Printer className="mr-2 h-4 w-4" aria-hidden="true" />
                Print
              </a>
            </Button>
          ) : null}
          {logHref ? (
            <Button asChild variant="outline">
              <Link href={logHref}>
                <History className="mr-2 h-4 w-4" aria-hidden="true" />
                JMC log
              </Link>
            </Button>
          ) : null}
        </>
      }
    />
  );
}
