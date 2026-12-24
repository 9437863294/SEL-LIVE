"use client";

/**
 * The paper copies of one RFQ: the enquiry to hand to a vendor, or (`?sheet=comparison`) the
 * comparative statement to sign and file.
 */

import { useState } from "react";
import { useParams, useSearchParams } from "next/navigation";
import { FileX2 } from "lucide-react";
import { PrintOption, PrintSheet } from "@/components/indent/print-sheet";
import { usePrintOnce } from "@/components/indent/use-print-once";
import { useProjectData } from "@/components/indent/use-project-data";
import { PmLoadError, PmStateCard } from "@/components/project-management/pm-page-states";
import { ComparisonPaper } from "@/components/rfq/comparison-paper";
import { EnquiryPaper } from "@/components/rfq/enquiry-paper";
import { loadRfq } from "@/components/rfq/load-rfqs";
import {
  RfqAccessDenied,
  RfqLoadingState,
  RfqPageShell,
  RfqProjectNotFound,
} from "@/components/rfq/rfq-page-shell";
import { useProjectManagementRfqContext } from "@/components/rfq/use-rfq-host-context";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useCompanyProfile } from "@/hooks/use-company-profile";
import { useAuthorization } from "@/hooks/useAuthorization";
import { todayIso } from "@/lib/iso-date";
import { RFQ_PERMISSION_RESOURCE } from "@/lib/project-management-rfq-workflow";

/** A Radix Select cannot hold an empty value. */
const NO_NAME = "no-name";

export default function RfqPrintPage() {
  const rfqId = String(useParams()?.rfqId ?? "");
  const search = useSearchParams();
  const mappingId = search?.get("project") ?? "";
  const isComparison = search?.get("sheet") === "comparison";
  const { can, isLoading: isAuthLoading } = useAuthorization();
  const canView = can("View", RFQ_PERMISSION_RESOURCE);
  const { context, notFound, failed, retry, projectName, globalProjectName } =
    useProjectManagementRfqContext(mappingId);
  const projectId = context.globalProjectId;
  const { loading: isLetterheadLoading } = useCompanyProfile();

  const { data, error, isReloading, reload } = useProjectData(
    !isAuthLoading && canView && projectId && rfqId ? `${projectId}/${rfqId}` : "",
    async () => ({ found: await loadRfq(projectId, rfqId), today: todayIso() }),
  );
  const found = data?.found ?? null;

  const [showsAmounts, setShowsAmounts] = useState(search?.get("shows") === "amount");
  const [vendorId, setVendorId] = useState(NO_NAME);

  // Nothing to compare until a quote is in, so there is nothing to send to the printer either.
  const isReady = Boolean(found) && !isLetterheadLoading && (!isComparison || Boolean(found?.comparison.vendors.length));
  usePrintOnce(isReady, found ? `${isComparison ? "Comparison" : "Enquiry"} ${found.rfq.rfqNumber}` : "");

  if (!isAuthLoading && !canView) {
    return <RfqAccessDenied description="You do not have permission to view RFQs. Ask an administrator to give you access." />;
  }
  if (failed || error) {
    return (
      <RfqPageShell>
        <PmLoadError
          message={`The RFQ could not be loaded. ${error || "Check the internet and try again."}`}
          onRetry={failed ? retry : reload}
          retrying={isReloading}
        />
      </RfqPageShell>
    );
  }
  if (notFound) {
    return <RfqProjectNotFound description="Choose a project to print its RFQs." href="/project-management" />;
  }
  if (!data) return <RfqLoadingState />;
  if (!found) {
    return (
      <RfqPageShell>
        <PmStateCard
          icon={FileX2}
          title="This RFQ no longer exists"
          text="It may have been deleted since the register was opened."
        />
      </RfqPageShell>
    );
  }

  const { rfq, quotes, comparison } = found;
  if (isComparison) {
    return comparison.vendors.length ? (
      <PrintSheet
        orientation="landscape"
        controls={
          <PrintOption id="print-amounts" checked={showsAmounts} onChange={setShowsAmounts}>
            Amounts instead of rates
          </PrintOption>
        }
      >
        <ComparisonPaper
          found={found}
          projectName={projectName}
          shows={showsAmounts ? "amount" : "rate"}
          today={data.today}
        />
      </PrintSheet>
    ) : (
      <RfqPageShell>
        <PmStateCard
          icon={FileX2}
          title="No quotes to compare yet"
          text="Enter at least one vendor's quote on the RFQ, then print the comparison."
        />
      </RfqPageShell>
    );
  }

  const names = new Map(quotes.map((quote) => [quote.vendorId, quote.vendorName]));
  const vendors = rfq.vendorIds.map((id, index) => ({ id, name: names.get(id) || rfq.vendorNames[index] || "Vendor" }));
  return (
    <PrintSheet
      controls={
        vendors.length ? (
          <div className="flex min-w-0 items-center gap-2 text-sm">
            <span id="print-vendor-label" className="shrink-0">
              Addressed to
            </span>
            <Select value={vendorId} onValueChange={setVendorId}>
              <SelectTrigger
                aria-labelledby="print-vendor-label"
                className="h-9 w-[14rem] max-w-full text-left [&>span]:min-w-0 [&>span]:truncate [&>svg]:shrink-0"
              >
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={NO_NAME}>A blank line</SelectItem>
                {vendors.map((vendor) => (
                  <SelectItem key={vendor.id} value={vendor.id}>
                    {vendor.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        ) : null
      }
    >
      <EnquiryPaper
        rfq={rfq}
        // The name vendors know the project by, as in the email.
        projectName={globalProjectName || projectName}
        vendorName={vendors.find((vendor) => vendor.id === vendorId)?.name ?? ""}
      />
    </PrintSheet>
  );
}
