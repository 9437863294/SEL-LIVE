"use client";

/**
 * BOQ Item 360°: what has happened to this line, and what is it waiting on? Every stage keeps its
 * own register; this page joins the eleven of them for one item (`boq-item-records.ts`).
 */

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useParams, useSearchParams } from "next/navigation";
import { AlertTriangle, ArrowRight, CheckCircle2, Clock, ExternalLink, FileText, Route, SearchX } from "lucide-react";
import { collection, getDocsFromServer, query, where } from "firebase/firestore";
import {
  boqItemStory,
  fetchBoqItemRecords,
  type BoqItemCivilRecord,
  type BoqItemRecords,
} from "@/components/project-management/boq/boq-item-records";
import { BoqRefusal } from "@/components/project-management/boq/boq-project";
import { DprStat, DprStatStrip } from "@/components/project-management/dpr/reports-parts";
import { PmExportButton } from "@/components/project-management/pm-export-button";
import { PmAccessDenied, PmLoadError, PmSelectProject, PmStateCard } from "@/components/project-management/pm-page-states";
import { PmDataList, PmEmptyState, PmSectionHead, type PmListColumn } from "@/components/project-management/pm-shell";
import { pmStatusTone } from "@/components/project-management/pm-status-tones";
import { PINNED_COLUMN } from "@/components/project-management/register-tools";
import { PageHeader } from "@/components/shared/page-header";
import { StatusBadge, type StatusTone } from "@/components/shared/status-badge";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { useAuthorization } from "@/hooks/useAuthorization";
import { useBackNavigation } from "@/hooks/use-back-navigation";
import { formatINR, formatINRCompact } from "@/lib/bill-tracking/money";
import type { QuantityLedger } from "@/lib/boq-quantity-control";
import type { TraceStage } from "@/lib/boq-traceability";
import { db } from "@/lib/firebase";
import {
  boqCellExport,
  boqCheckLabel,
  boqIsoDate,
  boqSlNo,
  formatBoqDate,
  type BoqRegisterItem,
} from "@/lib/project-management-boq-register";
import { DOCUMENT_COLLECTION, type ProjectManagementDocument } from "@/lib/project-management-documents";
import { formatQuantity, toNumber } from "@/lib/quantity-format";
import { formatGateDate } from "@/lib/supply-gates";
import { cn } from "@/lib/utils";

const text = (value: unknown) => String(value ?? "").trim();

/**
 * A stage's own vocabulary: "active" is the stage in hand, not an active record, and "pending" is
 * every one after it that is not done. Such a register may hold something already (a measurement
 * before the survey), so it does not say "not started".
 */
const STAGE_STATUS: Record<TraceStage["status"], { label: string; tone: StatusTone }> = {
  done: { label: "Done", tone: "success" },
  active: { label: "In progress", tone: "info" },
  blocked: { label: "Held up", tone: "danger" },
  pending: { label: "Not done yet", tone: "neutral" },
  na: { label: "Does not apply", tone: "neutral" },
};

/**
 * Where each stage lives, so somebody can go straight to it. MDCC, Dispatch Instructions, GRN and
 * MVAC have no index page; their registers are the `/documents` screens.
 */
const STAGE_ROUTES: Partial<Record<TraceStage["key"], string>> = {
  survey: "survey",
  indent: "indent",
  rfq: "rfq",
  po: "purchase-orders",
  drawing: "mdl",
  mc: "manufacturing-clearance",
  inspection: "inspections",
  mdcc: "mdcc/documents",
  di: "dispatch-instructions/documents",
  grn: "grn/documents",
  mvac: "mvac/documents",
};

/** The permission each stage's register checks; a stage links only for someone who may open it. */
const STAGE_RESOURCES: Partial<Record<TraceStage["key"], string>> = {
  survey: "Project Management.Survey",
  indent: "Project Management.Indent",
  rfq: "Project Management.RFQ",
  po: "Project Management.Purchase Orders",
  drawing: "Project Management.MDL",
  mc: "Project Management.Manufacturing Clearance",
  inspection: "Project Management.Inspections",
  mdcc: "Project Management.MDCC",
  di: "Project Management.Dispatch Instructions",
  grn: "Project Management.GRN",
  mvac: "Project Management.MVAC",
};

/** The stages delivered through Civil or Erection, whose page and permission follow the scope. */
const SCOPE_STAGES: ReadonlySet<TraceStage["key"]> = new Set(["workOrder", "workPackage", "jmc"]);

/* ── Loading ────────────────────────────────────────────────────────────────────────────────── */

function useItemRecords({ mappingId, boqItemId, enabled }: { mappingId: string; boqItemId: string; enabled: boolean }) {
  const [records, setRecords] = useState<BoqItemRecords | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [isRetrying, setIsRetrying] = useState(false);
  /** Bumped to read again; the effect below does the reading. */
  const [attempts, setAttempts] = useState(0);

  useEffect(() => {
    if (!enabled || !mappingId || !boqItemId) return;
    let stale = false;
    fetchBoqItemRecords(mappingId, boqItemId)
      .then((next) => {
        if (stale) return;
        setRecords(next);
        setError(null);
      })
      .catch((failure: unknown) => {
        if (!(failure instanceof BoqRefusal)) console.error("Failed to load the BOQ item:", failure);
        if (stale) return;
        setError(
          failure instanceof BoqRefusal
            ? failure.message
            : "This item and its records could not be read. Check your connection, then try again.",
        );
      })
      .finally(() => {
        if (!stale) setIsRetrying(false);
      });
    return () => {
      stale = true;
    };
  }, [attempts, boqItemId, enabled, mappingId]);

  const retry = useCallback(() => {
    setIsRetrying(true);
    setAttempts((count) => count + 1);
  }, []);
  return { records, error, retry, isRetrying };
}

function ItemSkeleton() {
  return (
    <div className="space-y-4" aria-busy="true" aria-label="Loading the BOQ item">
      <Skeleton className="h-28 w-full rounded-2xl" />
      <Skeleton className="h-16 w-full rounded-2xl" />
      <div className="space-y-2">
        {Array.from({ length: 8 }, (_, index) => (
          <Skeleton key={index} className="h-11 w-full" />
        ))}
      </div>
    </div>
  );
}

/* ── The item itself ────────────────────────────────────────────────────────────────────────── */

const FACTS = [
  "ERP SL NO",
  "Scope 1",
  "Scope 2",
  "Category 1",
  "Category 2",
  "Category 3",
  "Sub-Division",
  "Site",
  "Start Date",
  "End Date",
] as const;

function ItemCard({ item }: { item: BoqRegisterItem }) {
  const facts = FACTS.map((key) => {
    const date = key.endsWith("Date") ? boqIsoDate(item[key]) : "";
    return [key, date ? formatBoqDate(date) : text(item[key])] as const;
  }).filter(([, value]) => value);

  return (
    <section
      aria-label="The item"
      className="min-w-0 space-y-3 rounded-2xl border border-border/60 bg-card p-4 shadow-sm sm:p-5"
    >
      <p className="whitespace-pre-line break-words text-sm">
        {text(item.Description) || "This item has no description."}
      </p>
      {facts.length ? (
        <dl className="flex flex-wrap gap-x-6 gap-y-2">
          {facts.map(([label, value]) => (
            <div key={label} className="min-w-0">
              <dt className="text-xs text-muted-foreground">{label}</dt>
              <dd className="break-words text-sm font-medium">{value}</dd>
            </div>
          ))}
        </dl>
      ) : null}
    </section>
  );
}

/** What it is waiting on: the question this page exists to answer. */
function Standing({ current, href }: { current: TraceStage | null; href?: string }) {
  if (!current) {
    return (
      <p className="flex items-start gap-2 rounded-2xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800">
        <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
        Every stage that applies to this item is done.
      </p>
    );
  }
  const isHeld = current.status === "blocked";
  const isUnderWay = current.status === "active";
  const Icon = isHeld ? AlertTriangle : isUnderWay ? Clock : ArrowRight;
  const why = ((isHeld && current.blockedReason) || current.detail || "").replace(/\.+$/, "");
  return (
    <div
      className={cn(
        "flex flex-wrap items-center gap-x-3 gap-y-2 rounded-2xl border px-4 py-3 text-sm",
        isHeld
          ? "border-rose-200 bg-rose-50 text-rose-800"
          : isUnderWay
            ? "border-sky-200 bg-sky-50 text-sky-800"
            : "border-amber-200 bg-amber-50 text-amber-800",
      )}
    >
      <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
      <p className="min-w-0 flex-1 basis-[12rem] break-words">
        {isHeld ? "Held up at " : isUnderWay ? "In progress: " : "Next: "}
        <strong>{current.label}</strong>
        {why ? `. ${why}` : ""}.
      </p>
      {href ? (
        <Button asChild variant="outline" size="sm" className="bg-card">
          <Link href={href}>Open {current.label}</Link>
        </Button>
      ) : null}
    </div>
  );
}

/* ── Quantities ─────────────────────────────────────────────────────────────────────────────── */

function Quantities({ ledger, unit }: { ledger: QuantityLedger; unit: string }) {
  // Only a quantity the checks object to is coloured: a survey may well differ from the BOQ.
  const flagged = new Map(ledger.exceptions.map((exception) => [exception.rung, exception.severity]));
  return (
    <section className="min-w-0">
      <PmSectionHead
        title="Quantities"
        info="What each stage has recorded, against the stage before it and against the approved scope: the surveyed quantity (the BOQ quantity until there is a survey), the tolerance in Settings and any approved variation."
      />
      <div className="space-y-3">
        <div className="overflow-hidden rounded-lg border border-border/60 bg-card shadow-sm">
          {/* Three columns fit a phone once the cell padding tightens and the stage may wrap. */}
          <Table className="max-sm:[--table-cell-px:0.5rem] max-sm:[--table-cell-py:0.625rem]">
            <TableHeader>
              <TableRow>
                <TableHead>Stage</TableHead>
                <TableHead className="text-right">Quantity{unit ? ` (${unit})` : ""}</TableHead>
                <TableHead className="text-right">Against the one before</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {ledger.rungs.map((rung) => {
                const severity = flagged.get(rung.key);
                const change = rung.deltaFromPrevious;
                return (
                  <TableRow key={rung.key}>
                    <TableCell className="sm:whitespace-nowrap">{rung.label}</TableCell>
                    <TableCell
                      className={cn(
                        "text-right tabular-nums",
                        severity === "critical" && "font-semibold text-rose-600",
                        severity === "warning" && "font-semibold text-amber-700",
                      )}
                    >
                      {rung.qty != null ? formatQuantity(rung.qty) : "—"}
                    </TableCell>
                    <TableCell className="text-right tabular-nums">
                      {change == null ? "—" : change ? `${change > 0 ? "+" : ""}${formatQuantity(change)}` : "Same"}
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        </div>

        {ledger.exceptions.length ? (
          <ul className="space-y-2">
            {ledger.exceptions.map((exception) => (
              <li
                key={`${exception.rung}-${exception.comparedTo}`}
                className={cn(
                  "flex items-start gap-2 rounded-2xl border px-4 py-3 text-sm",
                  exception.severity === "critical"
                    ? "border-rose-200 bg-rose-50 text-rose-800"
                    : "border-amber-200 bg-amber-50 text-amber-800",
                )}
              >
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                <span className="min-w-0 break-words">
                  <strong>{boqCheckLabel(exception.severity)}:</strong> {exception.message}
                </span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="flex items-start gap-2 rounded-2xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800">
            <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
            Every recorded quantity agrees with the stage before it and stays within the approved scope.
          </p>
        )}
      </div>
    </section>
  );
}

/* ── Work orders, measurements and bills ────────────────────────────────────────────────────── */

const civilRecordColumns = (unit: string): PmListColumn<BoqItemCivilRecord>[] => [
  { header: "Reference", className: "whitespace-nowrap", mobile: "title", cell: (record) => record.reference || "No number" },
  { header: "Type", className: "whitespace-nowrap", mobile: "title", cell: (record) => record.kind },
  {
    header: "Status",
    mobile: "aside",
    cell: (record) => (record.status ? <StatusBadge status={record.status} tone={pmStatusTone(record.status)} /> : "—"),
  },
  { header: "Date", className: "whitespace-nowrap", cell: (record) => formatGateDate(record.date) },
  {
    header: "Subcontractor",
    className: "max-w-56",
    cell: (record) =>
      record.party ? (
        <span className="line-clamp-2 break-words" title={record.party}>
          {record.party}
        </span>
      ) : (
        "—"
      ),
  },
  {
    header: unit ? `Quantity (${unit})` : "Quantity",
    align: "right",
    className: "whitespace-nowrap tabular-nums",
    cell: (record) => formatQuantity(record.qty),
  },
  {
    header: "Certified",
    align: "right",
    className: "whitespace-nowrap tabular-nums",
    cell: (record) => (record.certifiedQty != null ? formatQuantity(record.certifiedQty) : "—"),
  },
];

/* ── Documents ──────────────────────────────────────────────────────────────────────────────── */

const DOCUMENT_COLUMNS: PmListColumn<ProjectManagementDocument>[] = [
  {
    header: "File",
    className: "max-w-sm",
    mobile: "title",
    cell: (document) => (
      <span className="line-clamp-2 break-words" title={document.fileName}>
        {document.fileName}
      </span>
    ),
  },
  { header: "Category", className: "whitespace-nowrap", mobile: "aside", cell: (document) => document.category || "—" },
  { header: "Uploaded by", cell: (document) => document.uploadedByName || "—" },
  {
    header: "Uploaded on",
    className: "whitespace-nowrap",
    cell: (document) => formatGateDate(boqIsoDate(document.uploadedAt)),
  },
  {
    header: "Open",
    align: "right",
    className: "w-20",
    mobile: "footer",
    cell: (document) => (
      <Button variant="ghost" size="sm" asChild className="max-sm:min-h-11 max-sm:flex-1">
        <a href={document.fileUrl} target="_blank" rel="noreferrer" aria-label={`Open ${document.fileName}`}>
          <ExternalLink className="h-4 w-4" aria-hidden="true" />
          <span className="ml-2 sm:hidden">Open</span>
        </a>
      </Button>
    ),
  },
];

/** Read on its own: the files are the document vault's, and the rest of the page does not need them. */
function ItemDocuments({ boqItemId }: { boqItemId: string }) {
  const [documents, setDocuments] = useState<ProjectManagementDocument[] | null>(null);
  const [hasFailed, setHasFailed] = useState(false);
  const [isRetrying, setIsRetrying] = useState(false);
  const [attempts, setAttempts] = useState(0);

  useEffect(() => {
    let stale = false;
    getDocsFromServer(query(collection(db, DOCUMENT_COLLECTION), where("linkedId", "==", boqItemId)))
      .then((snapshot) => {
        if (stale) return;
        setDocuments(
          snapshot.docs
            .map((entry) => ({ ...entry.data(), id: entry.id }) as ProjectManagementDocument)
            .filter((document) => document.linkedType === "BOQ Item"),
        );
        setHasFailed(false);
      })
      .catch((failure: unknown) => {
        console.error("Failed to load the documents of the BOQ item:", failure);
        if (!stale) setHasFailed(true);
      })
      .finally(() => {
        if (!stale) setIsRetrying(false);
      });
    return () => {
      stale = true;
    };
  }, [attempts, boqItemId]);

  return (
    <section className="min-w-0">
      <PmSectionHead title="Documents" info="The files linked to this item in the project’s documents." />
      {hasFailed ? (
        <PmLoadError
          message="The documents of this item could not be read."
          retrying={isRetrying}
          onRetry={() => {
            setIsRetrying(true);
            setAttempts((count) => count + 1);
          }}
        />
      ) : documents ? (
        <PmDataList
          rows={documents}
          columns={DOCUMENT_COLUMNS}
          dense
          empty={<PmEmptyState icon={FileText} title="No documents linked to this item yet" />}
        />
      ) : (
        <Skeleton className="h-24 w-full rounded-lg" />
      )}
    </section>
  );
}

/* ── The page ───────────────────────────────────────────────────────────────────────────────── */

type StageRow = TraceStage & { id: string };

function ItemStory({
  records,
  item,
  mappingId,
  story,
}: {
  records: BoqItemRecords;
  item: BoqRegisterItem;
  mappingId: string;
  story: ReturnType<typeof boqItemStory>;
}) {
  const { can } = useAuthorization();
  const { isErection, boqQty, surveyedQty, stages, progressPct, current, ledger, civilRecords } = story;
  const unit = text(item.Unit);
  const budgetPrice = toNumber(item["Budget Price"]);
  // At the BOQ quantity, as the BOQ list and Costing have it; the survey is said beside it.
  const totalBudget = budgetPrice * boqQty;
  const applicable = stages.filter((stage) => stage.status !== "na");
  const scopeResource = isErection ? "Project Management.Erection" : "Project Management.Civil";

  /** A link only where the register behind it would open for this person. */
  const stageHref = (stage: TraceStage): string | undefined => {
    if (stage.status === "na") return undefined;
    const isScopeStage = SCOPE_STAGES.has(stage.key);
    // Erection's work packages have a page of their own; Civil's are on its dashboard.
    const scopeRoute = isErection ? (stage.key === "workPackage" ? "erection/work-packages" : "erection") : "civil";
    const route = isScopeStage ? scopeRoute : STAGE_ROUTES[stage.key];
    const resource = isScopeStage ? scopeResource : STAGE_RESOURCES[stage.key];
    if (!route || !resource || !can("View", resource)) return undefined;
    return `/project-management/${route}?project=${encodeURIComponent(mappingId)}`;
  };

  const detailOf = (stage: TraceStage) => (stage.status === "blocked" && stage.blockedReason) || stage.detail || "";
  const stageColumns: PmListColumn<StageRow>[] = [
    { header: "Stage", className: "min-w-32 font-medium", mobile: "title", cell: (stage) => stage.label },
    {
      header: "Status",
      mobile: "aside",
      cell: (stage) => (
        <StatusBadge tone={STAGE_STATUS[stage.status].tone}>{STAGE_STATUS[stage.status].label}</StatusBadge>
      ),
    },
    { header: "Date", className: "whitespace-nowrap", cell: (stage) => formatGateDate(stage.date) },
    {
      header: "Reference",
      className: "max-w-44",
      cell: (stage) =>
        stage.reference ? (
          <span className="block truncate" title={stage.reference}>
            {stage.reference}
          </span>
        ) : (
          "—"
        ),
    },
    {
      header: unit ? `Quantity (${unit})` : "Quantity",
      align: "right",
      className: "whitespace-nowrap tabular-nums",
      cell: (stage) => (stage.qty != null ? formatQuantity(stage.qty) : "—"),
    },
    {
      header: "Detail",
      className: "min-w-44 max-w-sm",
      // A sentence, so on a phone it wraps under the stage's name instead of being cut in the grid.
      mobile: "title",
      cell: (stage) => (
        <span className={cn("break-words", stage.status === "blocked" && "font-medium text-rose-600")}>
          {detailOf(stage) || <span className="max-sm:hidden">—</span>}
        </span>
      ),
    },
    {
      header: "Who",
      className: "min-w-32 max-w-48",
      cell: (stage) =>
        stage.actor ? (
          <span className="line-clamp-2 break-words" title={stage.actor}>
            {stage.actor}
          </span>
        ) : (
          "—"
        ),
    },
    {
      header: "Open",
      align: "right",
      className: PINNED_COLUMN,
      // On a phone the whole card opens the stage.
      mobile: "omit",
      cell: (stage) => {
        const href = stageHref(stage);
        return href ? (
          <Button variant="ghost" size="icon" asChild className="h-8 w-8">
            <Link href={href} aria-label={`Open ${stage.label}`} title={`Open ${stage.label}`}>
              <ExternalLink className="h-4 w-4" aria-hidden="true" />
            </Link>
          </Button>
        ) : null;
      },
    },
  ];

  return (
    <div className="min-w-0 space-y-5">
      <ItemCard item={item} />
      <DprStatStrip label="Figures of this item" columns={6}>
        <DprStat label="BOQ quantity" value={formatQuantity(boqQty)} detail={unit || "no unit"} accent="#7c3aed" />
        <DprStat
          label="Surveyed quantity"
          value={surveyedQty != null ? formatQuantity(surveyedQty) : "—"}
          detail={surveyedQty != null ? unit || "no unit" : "not surveyed yet"}
          accent="#0891b2"
        />
        <DprStat
          label="Can still be ordered"
          value={formatQuantity(ledger.availableToOrder)}
          detail={unit || "no unit"}
          accent="#0284c7"
        />
        <DprStat
          label="Budget price"
          value={budgetPrice ? formatINR(budgetPrice) : "—"}
          detail={unit ? `per ${unit}` : "per unit"}
          accent="#64748b"
        />
        <DprStat
          label="Total budget"
          value={budgetPrice ? <span title={formatINR(totalBudget)}>{formatINRCompact(totalBudget)}</span> : "—"}
          detail={
            budgetPrice && surveyedQty != null && surveyedQty !== boqQty
              ? `${formatINRCompact(budgetPrice * surveyedQty)} as surveyed`
              : "at the BOQ quantity"
          }
          accent="#475569"
        />
        <DprStat
          label="Stages done"
          value={`${progressPct}%`}
          detail={`${applicable.filter((stage) => stage.status === "done").length} of ${applicable.length}`}
          accent="#059669"
        />
      </DprStatStrip>

      <Standing current={current} href={current ? stageHref(current) : undefined} />

      <section className="min-w-0">
        <PmSectionHead
          title="Lifecycle"
          info="Every stage this item passes through, with the record and the date behind it. A stage that does not apply is not counted in the percentage."
          actions={
            can("Export", "Project Management.BOQ") ? (
              <PmExportButton
                filename={`boq-item-${boqSlNo(item) || item.id}-${records.project.name}`}
                sheetName="Lifecycle"
                build={() => ({
                  columns: [
                    { header: "Stage", key: "stage", width: 28 },
                    { header: "Status", key: "status", width: 16 },
                    { header: "Date", key: "date", width: 14, numFmt: "dd-mmm-yyyy" },
                    { header: "Reference", key: "reference", width: 26 },
                    { header: "Quantity", key: "quantity", width: 14 },
                    { header: "Unit", key: "unit", width: 10 },
                    { header: "Detail", key: "detail", width: 52 },
                    { header: "Who", key: "who", width: 28 },
                  ],
                  rows: stages.map((stage) => {
                    const iso = boqIsoDate(stage.date);
                    return {
                      stage: stage.label,
                      status: STAGE_STATUS[stage.status].label,
                      date: iso ? boqCellExport({ kind: "date", iso }) : null,
                      reference: stage.reference ?? "",
                      quantity: stage.qty ?? null,
                      unit: stage.qty != null ? unit : "",
                      detail: detailOf(stage),
                      who: stage.actor ?? "",
                    };
                  }),
                })}
              />
            ) : null
          }
        />
        <PmDataList
          rows={stages.map((stage) => ({ ...stage, id: stage.key }))}
          columns={stageColumns}
          dense
          rowClassName={(stage) => (stage.status === "na" ? "opacity-60" : undefined)}
          cardHref={(stage) => stageHref(stage) ?? ""}
        />
      </section>

      <Quantities ledger={ledger} unit={unit} />

      {civilRecords.length && can("View", scopeResource) ? (
        <section className="min-w-0">
          <PmSectionHead
            title="Work orders, measurements and bills"
            info="From this project’s Subcontractors Management and JMC registers. Cancelled and rejected ones are listed too, but not counted above."
          />
          <PmDataList rows={civilRecords} columns={civilRecordColumns(unit)} dense />
        </section>
      ) : null}

      {can("View", "Project Management.Documents") ? <ItemDocuments boqItemId={item.id} /> : null}
    </div>
  );
}

function BoqItem({ mappingId, boqItemId }: { mappingId: string; boqItemId: string }) {
  const { can, isLoading: isAuthLoading } = useAuthorization();
  const canView = can("View", "Project Management.BOQ");
  const { records, error, retry, isRetrying } = useItemRecords({
    mappingId,
    boqItemId,
    enabled: !isAuthLoading && canView,
  });
  const costingHref = `/project-management/boq/costing?project=${encodeURIComponent(mappingId)}`;
  const back = useBackNavigation(costingHref, { fallbackLabel: "Back to BOQ costing" });
  const item = records?.item;
  const story = useMemo(() => (records?.item ? boqItemStory(records, records.item) : null), [records]);
  const serial = item ? boqSlNo(item) || text(item["ERP SL NO"]) : "";

  return (
    <main className="min-h-[calc(100dvh-4rem)] min-w-0 space-y-4 p-4 sm:p-6">
      <PageHeader
        title={serial ? `BOQ item ${serial}` : "BOQ item"}
        icon={Route}
        backHref={back.href}
        backLabel={back.label}
        onBackClick={back.onClick}
      />
      {isAuthLoading ? (
        <ItemSkeleton />
      ) : !canView ? (
        <PmAccessDenied what="view BOQ items" />
      ) : !mappingId ? (
        <PmSelectProject what="see its BOQ items" />
      ) : error ? (
        <PmLoadError message={error} onRetry={retry} retrying={isRetrying} />
      ) : !records ? (
        <ItemSkeleton />
      ) : !item || !story ? (
        <PmStateCard
          icon={SearchX}
          title="This item is no longer in the BOQ"
          text="It may have been deleted, or the link belongs to another project."
          action={
            <Button asChild>
              <Link href={costingHref}>Open BOQ costing</Link>
            </Button>
          }
        />
      ) : (
        <ItemStory records={records} item={item} mappingId={mappingId} story={story} />
      )}
    </main>
  );
}

export default function BoqItem360Page() {
  const { boqItemId } = useParams() as { boqItemId: string };
  const mappingId = useSearchParams()?.get("project") ?? "";
  // Another item starts again: never one item's stages under another's name.
  return <BoqItem key={`${mappingId}/${boqItemId}`} mappingId={mappingId} boqItemId={boqItemId} />;
}
