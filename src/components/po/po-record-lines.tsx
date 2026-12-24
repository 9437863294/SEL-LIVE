"use client";

/**
 * What a purchase order is for: its items set against the BOQ and the budget, how far each has come
 * through supply, its terms, and what it falls short of in the client's contract and the BOQ.
 */

import type { ReactNode } from "react";
import Link from "next/link";
import { AlertTriangle, Check, ListChecks, Pencil } from "lucide-react";
import { WorkbookExportButton } from "@/components/indent/workbook-export-button";
import type { PoRecord } from "@/components/po/load-po-record";
import { PO_CELL, PO_LIST_CARD, PO_LIST_IN_CARD, PoFact, PoSection } from "@/components/po/po-section";
import { PoValueBreakdown } from "@/components/po/po-value";
import {
  PmDataList,
  PmEmptyState,
  PmTableFoot,
  type PmListColumn,
} from "@/components/project-management/pm-shell";
import { pmStatusTone } from "@/components/project-management/pm-status-tones";
import { ClampedText } from "@/components/shared/clamped-text";
import { StatusBadge } from "@/components/shared/status-badge";
import { TableCard } from "@/components/shared/table-card";
import { Button } from "@/components/ui/button";
import type { MdlOverallStatus } from "@/lib/mdl";
import { poValue } from "@/lib/project-management-po-commercial";
import {
  PO_SUPPLY_STAGES,
  poStageTotals,
  type PoLineProgress,
  type PoStageProgress,
} from "@/lib/project-management-po-progress";
import {
  PO_SUPPLY_EXPORT_COLUMNS,
  poBudget,
  poNextStageName,
  poSupplyExportRows,
  poTermFacts,
  type PoCommitmentException,
} from "@/lib/project-management-po-record";
import { PO_LINE_EXPORT_COLUMNS, formatMoney, poLineExportRows } from "@/lib/project-management-po-register";
import {
  formatQuantity,
  resolvePoLineId,
  toNumber,
  type FlowDownObligation,
  type PurchaseOrderItem,
} from "@/lib/purchase-orders";
import { cn } from "@/lib/utils";

const NUMBER_CELL = `${PO_CELL} whitespace-nowrap tabular-nums`;
const LINE_CELL = "w-8 px-2 tabular-nums text-muted-foreground";
const DESCRIPTION_CELL = "min-w-[11rem] max-w-md px-2 2xl:min-w-[16rem]";
/** Wide enough for its heading on two lines. */
const SL_NO_CELL = `${PO_CELL} min-w-[3.4rem] whitespace-nowrap`;
/** A document's number, which may be broken at its hyphens. */
const SOURCE_CELL = `${PO_CELL} min-w-[6.7rem] [td&]:text-xs 2xl:whitespace-nowrap`;

const dash = <span className="text-muted-foreground">—</span>;
const quantityOr = (value: unknown): ReactNode =>
  value === undefined || value === null || value === "" ? dash : formatQuantity(toNumber(value));

/* ── the items ──────────────────────────────────────────────────────────────────────────────── */

interface LineRow {
  id: string;
  number: number;
  item: PurchaseOrderItem;
  slNo: string;
  budgetPrice: number;
  drawing: MdlOverallStatus | undefined;
}

/** Opens the order for changing. */
function EditLink({ href, children }: { href: string; children: ReactNode }) {
  return (
    <Button asChild variant="outline" size="sm">
      <Link href={href}>
        <Pencil className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
        {children}
      </Link>
    </Button>
  );
}

export function PoRecordItems({
  record,
  editHref,
}: {
  record: PoRecord;
  /** Left out when the order cannot be changed, or not by this person. */
  editHref?: string;
}) {
  const { po, boq, drawings, progress } = record;
  const slNoOf = (boqItemId: string) => boq.get(boqItemId)?.slNo ?? "";
  const rows: LineRow[] = (po.items ?? []).map((item, index) => ({
    id: resolvePoLineId(item, index),
    number: index + 1,
    item,
    slNo: item.boqItemId ? slNoOf(item.boqItemId) : "",
    budgetPrice: item.boqItemId ? (boq.get(item.boqItemId)?.budgetPrice ?? 0) : 0,
    drawing: item.boqItemId ? drawings?.get(item.boqItemId) : undefined,
  }));
  const budget = poBudget(po, boq);
  const value = poValue(po);
  /** One source for every line is named once, under Order; a column would only repeat it. */
  const isOneSource = (key: "sourceRfqNumber" | "sourceIndentNumber") =>
    new Set(rows.map((row) => row.item[key] ?? "")).size < 2;
  const hasSources = !isOneSource("sourceRfqNumber") || !isOneSource("sourceIndentNumber");

  // A column that would be empty all the way down is left out.
  const columns: Array<PmListColumn<LineRow> & { isEmpty?: boolean }> = [
    { header: "#", className: LINE_CELL, mobile: "omit", cell: (row) => row.number },
    {
      header: "BOQ SL No",
      className: SL_NO_CELL,
      isEmpty: rows.every((row) => !row.slNo),
      cell: (row) => row.slNo || dash,
    },
    {
      header: "Description",
      className: DESCRIPTION_CELL,
      mobile: "title",
      cell: (row) => <ClampedText text={row.item.description} empty="Item without a description" />,
    },
    { header: "Unit", className: PO_CELL, cell: (row) => row.item.unit || dash },
    {
      header: "BOQ Qty",
      align: "right",
      className: NUMBER_CELL,
      isEmpty: rows.every((row) => row.item.boqQty === undefined),
      cell: (row) => quantityOr(row.item.boqQty),
    },
    {
      header: "Indent Qty",
      align: "right",
      className: NUMBER_CELL,
      isEmpty: rows.every((row) => row.item.indentQty === undefined),
      cell: (row) => quantityOr(row.item.indentQty),
    },
    {
      header: "PO Qty",
      align: "right",
      className: NUMBER_CELL,
      cell: (row) => <span className="font-medium">{formatQuantity(toNumber(row.item.qty))}</span>,
    },
    {
      header: "Cancelled Qty",
      align: "right",
      className: NUMBER_CELL,
      isEmpty: rows.every((row) => !toNumber(row.item.cancelledQty)),
      cell: (row) => formatQuantity(toNumber(row.item.cancelledQty)),
    },
    { header: "Rate", align: "right", className: NUMBER_CELL, cell: (row) => formatMoney(row.item.rate) },
    {
      header: "Amount",
      align: "right",
      className: NUMBER_CELL,
      mobile: "aside",
      cell: (row) => <span className="font-semibold max-sm:text-sm">{formatMoney(row.item.amount)}</span>,
    },
    {
      header: "Budget Price",
      align: "right",
      className: NUMBER_CELL,
      cell: (row) => (row.budgetPrice ? formatMoney(row.budgetPrice) : dash),
    },
    {
      header: "Total Budget Price",
      align: "right",
      // Beside the sources there is no room for it on a laptop; the export always has it.
      className: cn(NUMBER_CELL, hasSources && "min-[640px]:max-[1535px]:hidden"),
      cell: (row) => (row.budgetPrice ? formatMoney(row.budgetPrice * toNumber(row.item.qty)) : dash),
    },
    {
      header: "Drawing",
      className: PO_CELL,
      isEmpty: rows.every((row) => !row.drawing),
      cell: (row) => (row.drawing ? <StatusBadge status={row.drawing} tone={pmStatusTone(row.drawing)} /> : dash),
    },
    {
      header: "Source RFQ",
      className: SOURCE_CELL,
      isEmpty: isOneSource("sourceRfqNumber"),
      cell: (row) => row.item.sourceRfqNumber || dash,
    },
    {
      header: "Source Indent",
      className: SOURCE_CELL,
      isEmpty: isOneSource("sourceIndentNumber"),
      cell: (row) => row.item.sourceIndentNumber || dash,
    },
  ];

  return (
    <TableCard
      title="Items"
      count={rows.length}
      description={
        po.status === "Draft"
          ? "Items, quantities, rates, dates and terms can be changed while the order is a draft and no reviewer has it. That takes the right Purchase Orders › Edit."
          : undefined
      }
      descriptionAs="info"
      scroll="natural"
      className={PO_LIST_CARD}
      actions={
        <>
          {editHref ? <EditLink href={editHref}>Edit the order</EditLink> : null}
          <WorkbookExportButton
            filename={`${po.poNumber || "purchase-order"} items`}
            disabled={!rows.length}
            build={() => [
              { name: "Items", columns: PO_LINE_EXPORT_COLUMNS, rows: poLineExportRows([po], slNoOf) },
              ...(progress?.length
                ? [{ name: "Supply", columns: PO_SUPPLY_EXPORT_COLUMNS, rows: poSupplyExportRows(po, progress, slNoOf) }]
                : []),
            ]}
          />
        </>
      }
    >
      {drawings === null ? (
        <p className="px-4 py-2 text-sm text-amber-800 max-sm:px-0 sm:border-b sm:px-5">
          The drawing statuses could not be read. Reload the page to see them.
        </p>
      ) : null}
      <PmDataList
        dense
        rows={rows}
        columns={columns.filter((column) => !column.isEmpty)}
        className={PO_LIST_IN_CARD}
        empty={<PmEmptyState title="This order has no items" />}
        foot={
          <PmTableFoot
            left={
              budget.missing < rows.length ? (
                <>
                  At budget prices <span className="font-semibold tabular-nums">{formatMoney(budget.value)}</span>
                </>
              ) : (
                "No budget prices"
              )
            }
            right={
              // With terms on it, the sums below start from the same figure.
              value.hasTerms ? null : (
                <>
                  Order value <span className="font-semibold tabular-nums">{formatMoney(po.totalAmount)}</span>
                </>
              )
            }
          />
        }
      />
      {value.hasTerms ? (
        <div className="px-3 py-3 max-sm:mt-2.5 max-sm:rounded-2xl max-sm:border max-sm:border-border/60 max-sm:bg-card sm:border-t sm:px-5">
          <PoValueBreakdown value={value} className="sm:ml-auto sm:max-w-sm" />
        </div>
      ) : null}
    </TableCard>
  );
}

/* ── how far they have come ─────────────────────────────────────────────────────────────────── */

interface SupplyRow {
  id: string;
  number: number;
  item: PurchaseOrderItem;
  slNo: string;
  progress: PoLineProgress;
}

function StageCell({ stage }: { stage: PoStageProgress }) {
  if (!stage.isNeeded) return <span className="text-muted-foreground">Not needed</span>;
  if (stage.recorded) return <StatusBadge status={stage.recorded} tone={pmStatusTone(stage.recorded)} />;
  if (!stage.passedQty) return <span className="text-muted-foreground">0</span>;
  return stage.isFull ? (
    <span className="inline-flex items-center gap-1 font-medium text-emerald-700">
      <Check className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
      {formatQuantity(stage.passedQty)}
      <span className="sr-only">in full</span>
    </span>
  ) : (
    <span className="font-medium">{formatQuantity(stage.passedQty)}</span>
  );
}

/** Left out for a draft, against which nothing can be cleared or received. */
export function PoRecordSupply({
  record: { po, boq, progress },
  onReload,
  isReloading,
}: {
  record: PoRecord;
  onReload: () => void;
  isReloading: boolean;
}) {
  if (po.status === "Draft") return null;
  if (!progress) {
    return (
      <PoSection id="po-supply-title" title="Supply">
        <div className="flex flex-col items-start gap-3 text-sm sm:flex-row sm:items-center">
          <p className="min-w-0 flex-1 text-amber-800">
            How far the items have come could not be read. Check the internet and try again.
          </p>
          <Button type="button" variant="outline" size="sm" disabled={isReloading} onClick={onReload}>
            {isReloading ? "Reading…" : "Try again"}
          </Button>
        </div>
      </PoSection>
    );
  }

  const progressOf = new Map(progress.map((line) => [line.lineId, line]));
  const rows: SupplyRow[] = (po.items ?? []).flatMap((item, index) => {
    const id = resolvePoLineId(item, index);
    const line = progressOf.get(id);
    return line
      ? [{ id, number: index + 1, item, slNo: item.boqItemId ? (boq.get(item.boqItemId)?.slNo ?? "") : "", progress: line }]
      : [];
  });
  const received = poStageTotals(progress).find((stage) => stage.key === "grn");

  const columns: PmListColumn<SupplyRow>[] = [
    { header: "#", className: LINE_CELL, mobile: "omit", cell: (row) => row.number },
    { header: "BOQ SL No", className: SL_NO_CELL, cell: (row) => row.slNo || dash },
    {
      header: "Description",
      className: DESCRIPTION_CELL,
      mobile: "title",
      cell: (row) => <ClampedText text={row.item.description} empty="Item without a description" />,
    },
    { header: "Unit", className: PO_CELL, cell: (row) => row.item.unit || dash },
    {
      header: "On Order",
      align: "right",
      className: NUMBER_CELL,
      cell: (row) => <span className="font-medium">{formatQuantity(row.progress.orderedQty)}</span>,
    },
    ...PO_SUPPLY_STAGES.map(
      ({ key, label }): PmListColumn<SupplyRow> => ({
        header: label,
        align: "right",
        className: NUMBER_CELL,
        cell: (row) => <StageCell stage={row.progress.stages[key]} />,
      }),
    ),
    {
      header: "Next Step",
      className: "min-w-[8.5rem] px-2",
      mobile: "aside",
      cell: ({ progress: line }) => {
        if (!line.next) return <span className="font-medium text-emerald-700 max-sm:text-sm">Complete</span>;
        const waiting = line.stages[line.next].waitingQty;
        return (
          <span className="max-sm:text-sm">
            {poNextStageName(line)}
            {waiting ? `, ${formatQuantity(waiting)} waiting` : ""}
          </span>
        );
      },
    },
  ];

  return (
    <TableCard
      title="Supply"
      description="The quantity of each item that has passed each step. Received counts what the site accepted on its GRN. The percentages at the top of the page are by order value: 40% means items worth 40% of the order have passed. A status in place of a quantity was typed on the step's old register, which kept none."
      descriptionAs="info"
      scroll="natural"
      className={PO_LIST_CARD}
    >
      <PmDataList
        dense
        rows={rows}
        columns={columns}
        className={PO_LIST_IN_CARD}
        empty={
          <PmEmptyState
            icon={ListChecks}
            title="Nothing is awaited"
            description="Every item of this order was cancelled."
          />
        }
        foot={
          received?.lineCount ? (
            <PmTableFoot
              left={`${received.fullCount.toLocaleString("en-IN")} of ${received.lineCount.toLocaleString("en-IN")} items received in full`}
            />
          ) : undefined
        }
      />
    </TableCard>
  );
}

/* ── terms ──────────────────────────────────────────────────────────────────────────────────── */

export function PoRecordTerms({
  record: { po },
  editHref,
}: {
  record: PoRecord;
  /** Opens the order for changing, at its terms. Left out when it cannot be changed. */
  editHref?: string;
}) {
  return (
    <PoSection
      id="po-terms-title"
      title="Terms"
      actions={editHref ? <EditLink href={editHref}>Change terms</EditLink> : null}
    >
      <dl className="grid grid-cols-2 gap-x-4 gap-y-3 sm:grid-cols-3">
        {poTermFacts(po).map(({ label, value }) => (
          <PoFact key={label} label={label}>
            {value}
          </PoFact>
        ))}
      </dl>
      {po.terms?.trim() ? (
        <p className="mt-4 whitespace-pre-line break-words border-t border-border/60 pt-3 text-sm">{po.terms.trim()}</p>
      ) : (
        <p className="mt-4 border-t border-border/60 pt-3 text-sm text-muted-foreground">No other terms are written on it.</p>
      )}
    </PoSection>
  );
}

/* ── checks ─────────────────────────────────────────────────────────────────────────────────── */

const FLOW_DOWN_COLUMNS: PmListColumn<FlowDownObligation & { id: string }>[] = [
  { header: "Obligation", className: "font-medium", mobile: "title", cell: (row) => row.label },
  { header: "Client Requires", cell: (row) => row.clientValue },
  { header: "This Order", cell: (row) => row.poValue },
  {
    header: "Status",
    mobile: "aside",
    cell: (row) =>
      row.status === "gap" ? (
        <StatusBadge status="Gap" tone="danger">
          <AlertTriangle className="h-3 w-3" aria-hidden="true" /> Gap
        </StatusBadge>
      ) : row.status === "ok" ? (
        <StatusBadge status="Covered" tone="success" />
      ) : (
        <StatusBadge status="Confirm yourself" tone="neutral" />
      ),
  },
];

const COMMITMENT_COLUMNS: PmListColumn<PoCommitmentException & { id: string }>[] = [
  { header: "BOQ SL No", className: SL_NO_CELL, cell: (row) => row.boqSlNo },
  {
    header: "Description",
    className: DESCRIPTION_CELL,
    mobile: "title",
    cell: (row) => <ClampedText text={row.description} />,
  },
  { header: "BOQ Value", align: "right", className: NUMBER_CELL, cell: (row) => formatMoney(row.boqValue) },
  {
    header: "Committed",
    align: "right",
    className: NUMBER_CELL,
    cell: (row) => formatMoney(row.committedValue),
  },
  {
    header: "Over By",
    align: "right",
    className: NUMBER_CELL,
    mobile: "aside",
    cell: (row) => (
      <span className="font-semibold text-rose-700 max-sm:text-sm">{formatMoney(row.committedValue - row.boqValue)}</span>
    ),
  },
];

/** Each left out when it has nothing to show. */
export function PoRecordChecks({
  record: { client, clientFailed, obligations, commitments },
}: {
  record: PoRecord;
}) {
  return (
    <>
      {clientFailed ? (
        <PoSection id="po-contract-title" title="Client's contract check">
          <p className="text-sm text-amber-800">
            The client&apos;s contract terms could not be read, so this order is not checked against them. Reload the page to
            try again.
          </p>
        </PoSection>
      ) : obligations.length ? (
        <TableCard
          title="Client's contract check"
          description={`Whether this order asks at least as much of the vendor as ${client?.name ? `${client.name}'s contract` : "the client's contract"} asks of the company. A gap is the company's own risk.`}
          descriptionAs="info"
          scroll="natural"
          className={PO_LIST_CARD}
        >
          <PmDataList
            dense
            rows={obligations.map((row) => ({ ...row, id: row.key }))}
            columns={FLOW_DOWN_COLUMNS}
            className={PO_LIST_IN_CARD}
          />
        </TableCard>
      ) : null}
      {commitments.length ? (
        <TableCard
          title="Ordered above the BOQ value"
          description="Items whose issued and received orders in this project, together with this one, come to more than their BOQ value at budget prices and the tolerance set under Settings. Other drafts are not counted."
          descriptionAs="info"
          count={commitments.length}
          noun="item"
          scroll="natural"
          className={PO_LIST_CARD}
        >
          <PmDataList
            dense
            rows={commitments.map((row) => ({ ...row, id: row.boqItemId }))}
            columns={COMMITMENT_COLUMNS}
            className={PO_LIST_IN_CARD}
          />
        </TableCard>
      ) : null}
    </>
  );
}
