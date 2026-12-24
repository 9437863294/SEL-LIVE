"use client";
export const dynamic = "force-dynamic";

/**
 * The MVAC summary: the certificates that match the filters, what they come to, where they stand and
 * whose material they cover.
 *
 * It reads the module's shared register with the dashboard's own arithmetic, so the two never
 * disagree. The filters are for the whole report: every figure on it, and the Excel file, is of the
 * certificates they leave.
 */

import { useMemo, useState } from "react";
import { useSearchParams } from "next/navigation";
import { BarChart4, SearchX } from "lucide-react";
import { useAuth } from "@/components/auth/AuthProvider";
import { FilterDates } from "@/components/indent/filter-dates";
import { WorkbookExportButton } from "@/components/indent/workbook-export-button";
import {
  ACTIONS_COLUMN,
  CLOSE_TABLE,
  FLEXIBLE_COLUMN,
  PrintLink,
  RowButtons,
  WIDE_ONLY,
} from "@/components/jmc/record-table";
import { MvacCertificateDialog, mvacRunOf } from "@/components/mvac/mvac-certificate-details";
import { MvacLoadingState, MvacPageShell } from "@/components/mvac/mvac-page-shell";
import { mvacTrail, useMvacRecords, useMvacRegister } from "@/components/mvac/mvac-shell";
import { MvacUnitBars } from "@/components/mvac/mvac-unit-bars";
import { DprStat, DprStatStrip } from "@/components/project-management/dpr/reports-parts";
import { PmLoadError } from "@/components/project-management/pm-page-states";
import { PmDataList, PmEmptyState, type PmListColumn } from "@/components/project-management/pm-shell";
import { ROW_BUTTON } from "@/components/project-management/register-tools";
import { supplyGate, useSupplyProject } from "@/components/project-management/supply-document-shared";
import { usePaging } from "@/components/project-management/use-paging";
import { FilterBar } from "@/components/shared/filter-bar";
import { InfoTip } from "@/components/shared/info-tip";
import { PageHeader } from "@/components/shared/page-header";
import { Pager } from "@/components/shared/pager";
import { StatusBadge } from "@/components/shared/status-badge";
import { Button } from "@/components/ui/button";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { useAuthorization } from "@/hooks/useAuthorization";
import { useBackNavigation } from "@/hooks/use-back-navigation";
import { formatIsoDate, todayIso } from "@/lib/iso-date";
import {
  isMvacUnrecorded,
  mvacPlace,
  mvacPlaceText,
  summariseMvacRegister,
  type MvacItemLike,
} from "@/lib/project-management-mvac-dashboard";
import {
  PM_MVAC_PERMISSION_RESOURCE,
  mvacPrintHref,
  mvacTabHref,
} from "@/lib/project-management-mvac-module";
import {
  addUnitTotals,
  filterSupplyRegister,
  sortSupplyRegister,
  supplyRegisterOptions,
  supplyRegisterSheets,
  supplyTotalText,
  type SupplyRegisterRecord,
  type SupplyTotalField,
  type SupplyUnitTotal,
} from "@/lib/project-management-supply-register";
import { formatQuantity } from "@/lib/quantity-format";

interface SummaryRow {
  id: string;
  record: SupplyRegisterRecord;
  stage: string;
}

/** A Radix Select has no empty value, so "every vendor" needs one of its own. */
const EVERY = "all";
const NO_FILTERS = { search: "", vendor: "", status: "", stage: "", from: "", to: "" };

/** A total may take a second line between two units, never between a figure and its unit. */
const total = (totals: readonly SupplyUnitTotal[], field: SupplyTotalField, className?: string) => (
  <span className={className} title={supplyTotalText(totals, field)}>
    {supplyTotalText(totals, field, 2)
      .split(" + ")
      .map((part) => part.replaceAll(" ", "\u00a0"))
      .join(" + ")}
  </span>
);

/** One drop-down of the filter row, "every …" first. */
function SummaryFilter({
  label,
  every,
  value,
  options,
  onChange,
}: {
  label: string;
  every: string;
  value: string;
  options: ReadonlyArray<{ value: string; label: string }>;
  onChange: (value: string) => void;
}) {
  return (
    <Select value={value || EVERY} onValueChange={(next) => onChange(next === EVERY ? "" : next)}>
      <SelectTrigger aria-label={label} className="text-left sm:w-44">
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        <SelectItem value={EVERY}>{every}</SelectItem>
        {options.map((option) => (
          <SelectItem key={option.value} value={option.value}>
            {option.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

const asOptions = (values: Iterable<string>) =>
  [...new Set(values)]
    .filter(Boolean)
    .sort((a, b) => a.localeCompare(b, "en", { sensitivity: "base", numeric: true }))
    .map((value) => ({ value, label: value }));

export default function MvacSummaryPage() {
  const mappingId = useSearchParams()?.get("project") ?? "";
  const { users } = useAuth();
  const { can, isLoading: isAuthLoading } = useAuthorization();
  const project = useSupplyProject(mappingId);
  const register = useMvacRegister();
  const records = useMvacRecords();
  const { steps } = register;
  const back = useBackNavigation(mvacTabHref("reports", mappingId), { fallbackLabel: "Back to MVAC reports" });

  const [filters, setFilters] = useState(NO_FILTERS);
  const [opened, setOpened] = useState<SupplyRegisterRecord | null>(null);

  const rows = useMemo(
    () =>
      sortSupplyRegister(records, "newest").map((record): SummaryRow => ({
        id: record.id,
        record,
        stage: mvacPlaceText(mvacPlace(mvacRunOf(record), steps), steps),
      })),
    [records, steps],
  );
  const options = useMemo(
    () => ({
      vendors: supplyRegisterOptions(records).vendors,
      statuses: asOptions(rows.map((row) => row.record.status)),
      stages: asOptions(rows.map((row) => (row.stage === "—" ? "" : row.stage))),
    }),
    [records, rows],
  );

  const shown = useMemo(() => {
    const found = new Set(
      filterSupplyRegister(records, {
        view: "all",
        search: filters.search,
        vendor: filters.vendor,
        po: "",
        from: filters.from,
        to: filters.to,
      }).map((record) => record.id),
    );
    return rows.filter(
      (row) =>
        found.has(row.id) &&
        (!filters.status || row.record.status === filters.status) &&
        (!filters.stage || row.stage === filters.stage),
    );
  }, [records, rows, filters]);
  const paging = usePaging(shown);
  const setFilter = (key: keyof typeof NO_FILTERS, value: string) => {
    setFilters((current) => ({ ...current, [key]: value }));
    paging.pager.onPage(1);
  };
  const activeFilters = [filters.vendor, filters.status, filters.stage, filters.from, filters.to].filter(Boolean).length;

  const reading = useMemo(
    () =>
      summariseMvacRegister({
        docs: shown.map((row) => mvacRunOf(row.record)),
        items: shown.flatMap((row) => row.record.items) as unknown as MvacItemLike[],
        steps,
        now: new Date(),
      }),
    [shown, steps],
  );
  const byVendor = useMemo(() => {
    const vendors = new Map<string, { id: string; name: string; count: number; totals: SupplyUnitTotal[] }>();
    for (const { record } of shown) {
      if (record.status === "Draft" || record.status === "Cancelled") continue;
      const vendor = vendors.get(record.vendorKey) ?? {
        id: record.vendorKey || "none",
        name: record.vendorName || "No vendor on the certificate",
        count: 0,
        totals: [],
      };
      vendor.count += 1;
      vendor.totals = addUnitTotals([vendor.totals, record.totals]);
      vendors.set(record.vendorKey, vendor);
    }
    return [...vendors.values()].sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
  }, [shown]);

  if (isAuthLoading || project.isResolving) return <MvacLoadingState blocks={2} />;
  const gate = supplyGate({
    isAuthLoading,
    canView: can("View Reports", PM_MVAC_PERMISSION_RESOURCE),
    project,
    permission: "see MVAC reports",
    purpose: "see its joint acceptance summary",
    skeleton: null,
  });
  if (!gate && register.isLoading) return <MvacLoadingState blocks={2} />;
  const canShow = !gate && register.isReady;

  const columns: PmListColumn<SummaryRow>[] = [
    {
      header: "MVAC No.",
      className: "whitespace-nowrap",
      mobile: "title",
      cell: ({ record }) => <span className="font-medium">{record.docNumber}</span>,
    },
    {
      header: "Status",
      mobile: "aside",
      cell: ({ record }) => (
        <StatusBadge status={record.status} tone={isMvacUnrecorded(mvacRunOf(record)) ? "warning" : undefined} />
      ),
    },
    { header: "Date", className: "whitespace-nowrap", cell: ({ record }) => formatIsoDate(record.docDate) },
    {
      header: "Vendor",
      className: FLEXIBLE_COLUMN,
      cell: ({ record }) => (
        <span className="block truncate" title={record.vendorName}>
          {record.vendorName || "—"}
        </span>
      ),
    },
    {
      header: "Items",
      align: "right",
      className: WIDE_ONLY,
      cell: ({ record }) => <span className="tabular-nums">{formatQuantity(record.items.length)}</span>,
    },
    { header: "Submitted", align: "right", cell: ({ record }) => total(record.totals, "presentedQty", "tabular-nums") },
    {
      header: "Accepted",
      align: "right",
      cell: ({ record }) => total(record.totals, "acceptedQty", "font-semibold tabular-nums text-emerald-700"),
    },
    {
      header: "Not accepted",
      align: "right",
      cell: ({ record }) => total(record.totals, "notAcceptedQty", "tabular-nums text-rose-700"),
    },
    {
      header: "Stage",
      className: "max-w-[10rem] min-[1700px]:max-w-[14rem]",
      cell: ({ stage }) => (
        <span className="block truncate" title={stage}>
          {stage}
        </span>
      ),
    },
    {
      header: "Actions",
      align: "right",
      className: ACTIONS_COLUMN,
      mobile: "footer",
      cell: ({ record }) => (
        <RowButtons>
          <Button type="button" variant="outline" size="sm" className={ROW_BUTTON} onClick={() => setOpened(record)}>
            Details
          </Button>
          <PrintLink href={mvacPrintHref(mappingId, record.id)} label={`Print ${record.docNumber}`} />
        </RowButtons>
      ),
    },
  ];

  return (
    <MvacPageShell>
      <PageHeader
        title="MVAC summary"
        icon={BarChart4}
        breadcrumbs={mvacTrail(mappingId, project.projectName)}
        backHref={back.href}
        backLabel={back.label}
        onBackClick={back.onClick}
      />
      {gate}
      {!gate && register.loadError ? (
        <PmLoadError
          message={register.loadError}
          onRetry={() => void register.reload()}
          retrying={register.isRefreshing}
        />
      ) : null}

      {canShow ? (
        <>
          <FilterBar
            search={{
              value: filters.search,
              onChange: (value) => setFilter("search", value),
              placeholder: "Number, item, vendor…",
              label: "Search certificates",
            }}
            activeCount={activeFilters}
            onClear={() => {
              setFilters(NO_FILTERS);
              paging.pager.onPage(1);
            }}
            summary={`${formatQuantity(shown.length)} of ${formatQuantity(rows.length)} ${rows.length === 1 ? "certificate" : "certificates"}`}
            actions={
              <WorkbookExportButton
                filename={`mvac-summary-${project.projectName}-${todayIso()}`}
                disabled={!shown.length}
                build={() => {
                  const [documents, lines] = supplyRegisterSheets(
                    "mvac",
                    shown.map((row) => row.record),
                    todayIso(),
                  );
                  const stageOf = new Map(shown.map((row) => [row.record.docNumber, row.stage]));
                  return [
                    {
                      ...documents,
                      columns: [...documents.columns, { header: "Stage", key: "stage", width: 28 }],
                      rows: documents.rows.map((row) => ({ ...row, stage: stageOf.get(String(row.number)) ?? "" })),
                    },
                    lines,
                  ];
                }}
              />
            }
          >
            <SummaryFilter
              label="Vendor"
              every="Every vendor"
              value={filters.vendor}
              options={options.vendors}
              onChange={(value) => setFilter("vendor", value)}
            />
            <SummaryFilter
              label="Status"
              every="Every status"
              value={filters.status}
              options={options.statuses}
              onChange={(value) => setFilter("status", value)}
            />
            <SummaryFilter
              label="Stage"
              every="Every stage"
              value={filters.stage}
              options={options.stages}
              onChange={(value) => setFilter("stage", value)}
            />
            <FilterDates
              what="MVAC date"
              from={filters.from}
              to={filters.to}
              onFrom={(value) => setFilter("from", value)}
              onTo={(value) => setFilter("to", value)}
            />
          </FilterBar>

          <DprStatStrip label="These certificates in figures" columns={6}>
            <DprStat
              label="Raised"
              value={formatQuantity(reading.count)}
              detail={`${formatQuantity(reading.lines)} ${reading.lines === 1 ? "item" : "items"}`}
              accent="#7c3aed"
            />
            <DprStat label="At a stage" value={formatQuantity(reading.inWorkflow)} accent="#0284c7" />
            <DprStat label="Signed off" value={formatQuantity(reading.completed)} accent="#059669" />
            <DprStat label="Rejected" value={formatQuantity(reading.rejected)} accent="#e11d48" />
            <DprStat
              label="Not recorded yet"
              value={formatQuantity(reading.unrecorded)}
              detail="acceptance, off every stage"
              accent="#d97706"
            />
            <DprStat
              label="Drafts and cancelled"
              value={formatQuantity(reading.drafts + reading.cancelled)}
              detail="hold no quantity"
              accent="#64748b"
            />
          </DprStatStrip>

          <MvacUnitBars totals={reading.totals} empty="These certificates submit no quantity." />

          {reading.stages.length ? (
            <section className="space-y-2">
              <h2 className="text-sm font-semibold">By stage</h2>
              <PmDataList
                dense
                rows={reading.stages}
                columns={[
                  { header: "Stage", mobile: "title", cell: (stage) => stage.name },
                  {
                    header: "Waiting",
                    align: "right",
                    cell: (stage) => <span className="tabular-nums">{formatQuantity(stage.waiting)}</span>,
                  },
                  {
                    header: "Quantity waiting",
                    align: "right",
                    cell: (stage) => total(stage.waitingTotals, "presentedQty", "tabular-nums"),
                  },
                  {
                    header: "Passed this stage",
                    align: "right",
                    cell: (stage) => <span className="tabular-nums">{formatQuantity(stage.cleared)}</span>,
                  },
                ]}
              />
            </section>
          ) : null}

          {byVendor.length ? (
            <section className="space-y-2">
              <h2 className="flex items-center gap-1.5 text-sm font-semibold">
                By vendor
                <InfoTip label="About the vendors">
                  As the certificate names them. One that covers several vendors is listed as that; its details name
                  each. Drafts and cancelled certificates are left out.
                </InfoTip>
              </h2>
              <PmDataList
                dense
                rows={byVendor}
                columns={[
                  { header: "Vendor", mobile: "title", cell: (vendor) => vendor.name },
                  {
                    header: "Certificates",
                    align: "right",
                    cell: (vendor) => <span className="tabular-nums">{formatQuantity(vendor.count)}</span>,
                  },
                  {
                    header: "Submitted",
                    align: "right",
                    cell: (vendor) => total(vendor.totals, "presentedQty", "tabular-nums"),
                  },
                  {
                    header: "Accepted",
                    align: "right",
                    cell: (vendor) => total(vendor.totals, "acceptedQty", "tabular-nums"),
                  },
                ]}
              />
            </section>
          ) : null}

          <section className="space-y-2">
            <h2 className="text-sm font-semibold">Certificates</h2>
            <PmDataList
              dense
              rows={paging.rows}
              columns={columns}
              tableClassName={CLOSE_TABLE}
              empty={
                rows.length ? (
                  <PmEmptyState
                    icon={SearchX}
                    title="No certificate matches"
                    description="Change or clear the filters to see more of them."
                  />
                ) : (
                  <PmEmptyState
                    title="No certificate has been raised yet"
                    description="Every MVAC raised on this project is summed up here."
                  />
                )
              }
            />
            <Pager {...paging.pager} />
          </section>
        </>
      ) : null}

      {opened ? (
        <MvacCertificateDialog
          record={opened}
          records={records}
          steps={steps}
          people={users}
          mappingId={mappingId}
          onClose={() => setOpened(null)}
        />
      ) : null}
    </MvacPageShell>
  );
}
