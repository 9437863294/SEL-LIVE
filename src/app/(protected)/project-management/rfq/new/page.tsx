"use client";

/**
 * New RFQ. Opened from an approved indent (`?indent={id}`) it starts with that indent's items chosen.
 */

import { useSearchParams } from "next/navigation";
import { FilePlus2 } from "lucide-react";
import { collection, doc, getDoc, getDocs } from "firebase/firestore";
import { db } from "@/lib/firebase";
import { fetchIndents } from "@/components/indent/load-indents";
import { useProjectData } from "@/components/indent/use-project-data";
import { PmLoadError } from "@/components/project-management/pm-page-states";
import { loadRfqs } from "@/components/rfq/load-rfqs";
import { RfqForm } from "@/components/rfq/rfq-form";
import {
  RfqAccessDenied,
  RfqLoadingState,
  RfqPageShell,
  RfqProjectNotFound,
} from "@/components/rfq/rfq-page-shell";
import { useProjectManagementRfqContext } from "@/components/rfq/use-rfq-host-context";
import { PageHeader } from "@/components/shared/page-header";
import { useBackNavigation } from "@/hooks/use-back-navigation";
import { useAuthorization } from "@/hooks/useAuthorization";
import { todayIso } from "@/lib/iso-date";
import { normalizeIndent } from "@/lib/project-management-indent-register";
import { INDENT_PERMISSION_RESOURCE } from "@/lib/project-management-indent-workflow";
import { rfqSources, type RfqVendor } from "@/lib/project-management-rfq-form";
import { RFQ_PERMISSION_RESOURCE } from "@/lib/project-management-rfq-workflow";
import { VENDOR_COLLECTIONS } from "@/lib/vendor-management";

const text = (value: unknown): string => String(value ?? "").trim();

async function loadForm(projectId: string, indentId: string) {
  const [project, indents, rfqs, vendorSnapshot] = await Promise.all([
    getDoc(doc(db, "projects", projectId)),
    fetchIndents(projectId),
    loadRfqs(projectId),
    getDocs(collection(db, VENDOR_COLLECTIONS.vendors)),
  ]);
  const sources = rfqSources(
    // The oldest indents hold one item with no line of its own, which an RFQ cannot point back to.
    indents
      .filter((entry) => Array.isArray(entry.data.items))
      .map((entry) => normalizeIndent(entry.id, entry.data as unknown as Record<string, unknown>)),
    rfqs,
    indentId,
  );
  const vendors = vendorSnapshot.docs
    .map((entry) => ({ id: entry.id, data: entry.data() }))
    .filter(({ data }) => data.status === "Active")
    .map(
      ({ id, data }): RfqVendor => ({
        id,
        vendorName: text(data.vendorName) || "Vendor without a name",
        category: text(data.category),
        email: text(data.email),
        contactPerson: text(data.contactPerson),
      }),
    )
    .sort((left, right) => left.vendorName.localeCompare(right.vendorName));
  return {
    // The project's own name, which its mapping only has a copy of.
    globalProjectName: text(project.data()?.projectName),
    sources,
    vendors,
    start: {
      rfqDate: todayIso(),
      chosen: sources.find((source) => source.id === indentId)?.lines.map((line) => line.key) ?? [],
    },
  };
}

export default function NewRfqPage() {
  const search = useSearchParams();
  const mappingId = search?.get("project") ?? "";
  const indentId = search?.get("indent") ?? "";

  const { can, isLoading: isAuthLoading } = useAuthorization();
  const canAdd = can("Add", RFQ_PERMISSION_RESOURCE);
  const { context, isResolving, notFound, failed, retry, projectName, globalProjectName } =
    useProjectManagementRfqContext(mappingId);
  const back = useBackNavigation(context.rfqHref(), { fallbackLabel: "Back to RFQ" });
  const projectId = context.globalProjectId;

  const key = !isAuthLoading && canAdd && projectId ? `${projectId}/${indentId}` : "";
  const { data, error, isReloading, reload } = useProjectData(key, () => loadForm(projectId, indentId));

  if (isAuthLoading || isResolving) return <RfqLoadingState blocks={3} />;
  if (!canAdd) {
    return <RfqAccessDenied title="New RFQ" description="You do not have permission to create RFQs. Ask an administrator to give you access." />;
  }
  if (failed || (error && !data)) {
    return (
      <RfqPageShell>
        <PageHeader
          title="New RFQ"
          icon={FilePlus2}
          backHref={back.href}
          backLabel={back.label}
          onBackClick={back.onClick}
        />
        <PmLoadError
          message={`The form could not be opened. ${error || "Check the internet and try again."}`}
          onRetry={failed ? retry : reload}
          retrying={isReloading}
        />
      </RfqPageShell>
    );
  }
  if (notFound) {
    return <RfqProjectNotFound description="Choose a project before raising an RFQ." href="/project-management" />;
  }
  if (!data) return <RfqLoadingState blocks={3} />;

  return (
    <RfqForm
      key={key}
      context={context}
      projectName={projectName}
      globalProjectName={data.globalProjectName || globalProjectName}
      back={back}
      sources={data.sources}
      vendors={data.vendors}
      start={data.start}
      canSend={can("Send", RFQ_PERMISSION_RESOURCE)}
      newIndentHref={
        can("Add", INDENT_PERMISSION_RESOURCE)
          ? `/project-management/indent/new?project=${encodeURIComponent(mappingId)}`
          : null
      }
    />
  );
}
