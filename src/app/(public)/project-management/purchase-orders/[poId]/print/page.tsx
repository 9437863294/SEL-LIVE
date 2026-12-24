"use client";

/**
 * A purchase order on paper. `?copy=vendor` is the copy sent to the vendor; without it, the copy
 * signed inside the company, with the budget price beside every rate.
 *
 * Outside the Project Management layout, so it brings the open-project scope itself. It shows rates
 * and budget prices, so it answers to the same right as the purchase order register.
 */

import { useEffect, useState } from "react";
import { useParams, useSearchParams } from "next/navigation";
import { FileSearch } from "lucide-react";
import { PrintSheet } from "@/components/indent/print-sheet";
import { usePrintOnce } from "@/components/indent/use-print-once";
import { useProjectData } from "@/components/indent/use-project-data";
import { loadPoPrint } from "@/components/po/load-po-record";
import { replaceQuery } from "@/components/po/po-address";
import { PoPageShell } from "@/components/po/po-page-shell";
import { PoApprovalCopy, PoVendorCopy } from "@/components/po/po-print-copies";
import { PoScreen } from "@/components/po/po-screen";
import { useProjectManagementPoContext, type PmPoContextState } from "@/components/po/use-po-host-context";
import { PmLoadError, PmStateCard } from "@/components/project-management/pm-page-states";
import { PmProjectScopeProvider } from "@/components/project-management/pm-project-scope-provider";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { useCompanyProfile } from "@/hooks/use-company-profile";
import { useAuthorization } from "@/hooks/useAuthorization";
import {
  companyGstins,
  gstinsForOrder,
  poCopyStanding,
  profileForCopy,
  projectGstin,
  vendorCopyGaps,
  type PoCopy,
} from "@/lib/project-management-po-print";
import { PO_PERMISSION_RESOURCE } from "@/lib/purchase-orders";

export default function PrintPurchaseOrderPage() {
  return (
    <PmProjectScopeProvider>
      <PrintPurchaseOrder />
    </PmProjectScopeProvider>
  );
}

function PrintPurchaseOrder() {
  const poId = String(useParams()?.poId ?? "");
  const mappingId = useSearchParams()?.get("project") ?? "";
  const { can, isLoading: isAuthLoading } = useAuthorization();
  const project = useProjectManagementPoContext(mappingId);

  return (
    <PoScreen
      header={null}
      isAuthLoading={isAuthLoading}
      allowed={can("View", PO_PERMISSION_RESOURCE)}
      what="view purchase orders"
      project={project}
      skeleton={<PaperSkeleton />}
    >
      <PrintedOrder key={`${mappingId}/${poId}`} poId={poId} project={project} />
    </PoScreen>
  );
}

function PaperSkeleton() {
  return (
    <div role="status" aria-label="Loading">
      <Skeleton className="mx-auto h-[80vh] w-full max-w-[210mm]" />
    </div>
  );
}

const COPIES: Array<{ value: PoCopy; label: string }> = [
  { value: "vendor", label: "For the vendor" },
  { value: "approval", label: "For approval, with budget" },
];

function PrintedOrder({
  poId,
  project: { context, projectName, globalProjectName },
}: {
  poId: string;
  project: PmPoContextState;
}) {
  const searchParams = useSearchParams();
  const copy: PoCopy = searchParams?.get("copy") === "vendor" ? "vendor" : "approval";
  const [openedAs] = useState(copy);
  const [pickedGstin, setPickedGstin] = useState("");
  const { profile, loading: isProfileLoading } = useCompanyProfile();

  const projectId = context.globalProjectId;
  const { data, error, isReloading, reload } = useProjectData(`${projectId}/${poId}`, async () => ({
    record: await loadPoPrint(projectId, poId),
  }));
  const record = data?.record ?? null;

  const gstins = record ? gstinsForOrder(record.registrations, profile, record.po.billToGstin) : [];
  // The order's own, when it names one.
  const gstin =
    pickedGstin ||
    (record ? record.po.billToGstin?.trim() || projectGstin(record.registrations, profile, projectId) : "");
  const billedTo = gstins.find((entry) => entry.gstin === gstin) ?? null;
  const isReady = Boolean(record) && !isProfileLoading;
  const isVendorCopy = copy === "vendor";
  const isVendorUnread = isVendorCopy && Boolean(record?.vendorFailed);
  const gaps =
    record && isReady && isVendorCopy && !isVendorUnread
      ? vendorCopyGaps({
          po: record.po,
          vendor: record.vendor,
          companyGstin: gstin,
          liveGstins: companyGstins(record.registrations, profile).map((entry) => entry.gstin),
        })
      : [];

  // The name a PDF is saved under.
  const title = record
    ? `${record.po.poNumber || "Purchase order"} ${isVendorCopy ? record.po.vendorName : "internal copy"}`
    : "";
  useEffect(() => {
    if (title) document.title = title;
  }, [title]);
  // Only the copy that was asked for opens the print dialog by itself, and only when it has nothing
  // to put right first.
  usePrintOnce(isReady && copy === openedAs && !isVendorUnread && !gaps.length, title);

  if (!record || !isReady) {
    return (
      <PoPageShell>
        {error ? (
          <PmLoadError
            message={`The purchase order could not be loaded. ${error}`}
            onRetry={reload}
            retrying={isReloading}
          />
        ) : data && !record ? (
          <PmStateCard
            icon={FileSearch}
            title="Purchase order not found"
            text="It may have been deleted, or it belongs to another project."
          />
        ) : (
          <PaperSkeleton />
        )}
      </PoPageShell>
    );
  }

  const shownProject = record.projectName || globalProjectName || projectName;
  const printedProfile = profileForCopy(profile, billedTo, poCopyStanding(record.po) ? record.po.status : "");

  return (
    <PrintSheet
      orientation={isVendorCopy ? "portrait" : "landscape"}
      controls={
        <>
          <Choice
            id="po-print-copy"
            label="Copy"
            value={copy}
            options={COPIES}
            onChange={(value) => {
              const query = new URLSearchParams(searchParams?.toString());
              if (value === "vendor") query.set("copy", "vendor");
              else query.delete("copy");
              replaceQuery(query.toString());
            }}
          />
          {isVendorCopy && gstins.length > 1 ? (
            <Choice
              id="po-print-gstin"
              label="Billed to"
              value={gstin}
              options={gstins.map((entry) => ({ value: entry.gstin, label: `${entry.label}: ${entry.gstin}` }))}
              onChange={setPickedGstin}
            />
          ) : null}
          {isVendorUnread ? (
            <div role="alert" className="order-last flex basis-full flex-wrap items-center gap-x-3 gap-y-1 text-sm text-amber-800">
              The vendor&apos;s address and GSTIN could not be read, so they are missing from this copy.
              <Button type="button" variant="outline" size="sm" disabled={isReloading} onClick={reload}>
                {isReloading ? "Reading…" : "Try again"}
              </Button>
            </div>
          ) : null}
          {gaps.length ? (
            <ul className="order-last basis-full space-y-0.5 text-sm text-amber-800" aria-label="Before you send it">
              {gaps.map((gap) => (
                <li key={gap}>{gap}</li>
              ))}
            </ul>
          ) : null}
        </>
      }
    >
      {isVendorCopy ? (
        <PoVendorCopy
          record={record}
          projectName={shownProject}
          profile={printedProfile}
          billedTo={billedTo}
        />
      ) : (
        <PoApprovalCopy record={record} projectName={shownProject} profile={printedProfile} />
      )}
    </PrintSheet>
  );
}

function Choice({
  id,
  label,
  value,
  options,
  onChange,
}: {
  id: string;
  label: string;
  value: string;
  options: Array<{ value: string; label: string }>;
  onChange: (value: string) => void;
}) {
  return (
    <div className="flex min-w-0 items-center gap-2">
      <Label htmlFor={id} className="shrink-0">
        {label}
      </Label>
      <Select value={value} onValueChange={onChange}>
        <SelectTrigger id={id} className="w-72 min-w-0 max-w-full text-left">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {options.map((option) => (
            <SelectItem key={option.value} value={option.value}>
              {option.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  );
}
