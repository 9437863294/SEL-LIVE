"use client";

/**
 * The paper copy of one indent, on the company letterhead: what is asked for, by when, by whom, what
 * was decided at each approval stage, and lines to sign on. Sites keep these in a file, so a copy of
 * an indent that is not approved says so under its title.
 */

import { useState } from "react";
import { useParams, useSearchParams } from "next/navigation";
import { FileX2 } from "lucide-react";
import { approvalLogsInOrder, approvalOutcome } from "@/components/indent/approval-trail";
import {
  IndentAccessDenied,
  IndentLoadingState,
  IndentPageShell,
  IndentProjectNotFound,
} from "@/components/indent/indent-page-shell";
import { loadIndent } from "@/components/indent/load-indents";
import {
  PrintOption,
  PrintSheet,
  rememberPrintOption,
  rememberedPrintOption,
} from "@/components/indent/print-sheet";
import { useProjectManagementIndentContext } from "@/components/indent/use-indent-host-context";
import { usePrintOnce } from "@/components/indent/use-print-once";
import { useProjectData } from "@/components/indent/use-project-data";
import { PmLoadError, PmStateCard } from "@/components/project-management/pm-page-states";
import { LetterheadPage, PrintedOnLine, SignatureBlock } from "@/components/shared/company-letterhead";
import { useCompanyProfile } from "@/hooks/use-company-profile";
import { useAuthorization } from "@/hooks/useAuthorization";
import { formatIsoDate } from "@/lib/iso-date";
import { indentLineRef, type IndentRecord } from "@/lib/project-management-indent-register";
import { INDENT_PERMISSION_RESOURCE } from "@/lib/project-management-indent-workflow";
import { endedLine, formatMoment } from "@/lib/project-management-supply-deadline";
import { formatRate, formatRupees } from "@/lib/project-management-supply-money";
import { formatQuantity } from "@/lib/quantity-format";

const RATES_OPTION = "indent-rates";
const HISTORY_OPTION = "indent-history";

const head = "border border-slate-500 bg-slate-100 px-1.5 py-1 text-left font-semibold";
const cell = "border border-slate-500 px-1.5 py-1 align-top";
const number = "whitespace-nowrap text-right tabular-nums";

/** Said under the title of every copy that is not of an approved indent. */
function standing(indent: IndentRecord): string | undefined {
  if (indent.status === "Approved") return undefined;
  if (indent.status === "Draft") return "Draft, not submitted for approval";
  if (indent.status === "Submitted") {
    return `Not approved yet, waiting at ${indent.currentStepName || "review"}`;
  }
  if (indent.status !== "Cancelled") return indent.status;
  const line = endedLine("Cancelled", indent.cancelledByName, indent.cancelledAt);
  return indent.cancelledReason ? `${line}: ${indent.cancelledReason}` : line;
}

export default function IndentPrintPage() {
  const indentId = String(useParams()?.indentId ?? "");
  const mappingId = useSearchParams()?.get("project") ?? "";
  const { can, isLoading: isAuthLoading } = useAuthorization();
  const canView = can("View", INDENT_PERMISSION_RESOURCE);
  const { context, notFound, failed, retry, projectName } = useProjectManagementIndentContext(mappingId);
  const projectId = context.globalProjectId;
  const { loading: isLetterheadLoading } = useCompanyProfile();

  const { data, error, isReloading, reload } = useProjectData(
    !isAuthLoading && canView && projectId && indentId ? `${projectId}/${indentId}` : "",
    async () => ({ indent: await loadIndent(projectId, indentId) }),
  );
  const indent = data?.indent ?? null;

  const [showsRates, setShowsRates] = useState(() => rememberedPrintOption(RATES_OPTION));
  const [showsHistory, setShowsHistory] = useState(() => rememberedPrintOption(HISTORY_OPTION));

  usePrintOnce(Boolean(indent) && !isLetterheadLoading, indent ? `Indent ${indent.indentNumber}` : "");

  if (!isAuthLoading && !canView) {
    return <IndentAccessDenied description="You do not have permission to view indents. Ask an administrator to give you access." />;
  }
  if (failed || error) {
    return (
      <IndentPageShell>
        <PmLoadError
          message={`The indent could not be loaded. ${error || "Check the internet and try again."}`}
          onRetry={failed ? retry : reload}
          retrying={isReloading}
        />
      </IndentPageShell>
    );
  }
  if (notFound) {
    return (
      <IndentProjectNotFound description="Choose a project to print its indents." href="/project-management" />
    );
  }
  if (!data) return <IndentLoadingState />;
  if (!indent) {
    return (
      <IndentPageShell>
        <PmStateCard
          icon={FileX2}
          title="This indent no longer exists"
          text="It may have been deleted since the register was opened."
        />
      </IndentPageShell>
    );
  }

  const logs = approvalLogsInOrder(indent.actionLogs);

  return (
    <PrintSheet
      controls={
        <>
          <PrintOption
            id="print-rates"
            checked={showsRates}
            onChange={(checked) => {
              setShowsRates(checked);
              rememberPrintOption(RATES_OPTION, checked);
            }}
          >
            Rates and value
          </PrintOption>
          {logs.length ? (
            <PrintOption
              id="print-history"
              checked={showsHistory}
              onChange={(checked) => {
                setShowsHistory(checked);
                rememberPrintOption(HISTORY_OPTION, checked);
              }}
            >
              Approval history
            </PrintOption>
          ) : null}
        </>
      }
    >
      <LetterheadPage
        title="Material Indent"
        subtitle={standing(indent)}
        meta={[
          { label: "Indent No.", value: indent.indentNumber },
          { label: "Indent date", value: formatIsoDate(indent.indentDate) },
          { label: "Project", value: projectName || "—" },
          { label: "Required by", value: formatIsoDate(indent.requiredDate) },
          { label: "Raised by", value: indent.createdByName || "—" },
          { label: "Status", value: indent.status },
        ]}
      >
        <table className="mt-4 w-full border-collapse text-[9pt]">
          <thead>
            <tr>
              <th className={`${head} w-8`}>Sl.</th>
              <th className={head}>BOQ SL No</th>
              <th className={head}>Description</th>
              <th className={head}>Unit</th>
              <th className={`${head} text-right`}>BOQ qty</th>
              <th className={`${head} text-right`}>Indent qty</th>
              {showsRates ? (
                <>
                  <th className={`${head} text-right`}>Budget rate</th>
                  <th className={`${head} text-right`}>Value</th>
                </>
              ) : null}
            </tr>
          </thead>
          <tbody className="print-rows">
            {indent.items.map((line, index) => (
              <tr key={line.lineId || `${line.boqItemId}-${index}`}>
                <td className={`${cell} tabular-nums`}>{index + 1}</td>
                <td className={cell}>{indentLineRef(line)}</td>
                <td className={`${cell} break-words`}>{line.description || "—"}</td>
                <td className={cell}>{line.unit || "—"}</td>
                <td className={`${cell} ${number}`}>{line.nonBoq ? "—" : formatQuantity(line.boqQty)}</td>
                <td className={`${cell} ${number} font-semibold`}>{formatQuantity(line.requestedQty)}</td>
                {showsRates ? (
                  <>
                    <td className={`${cell} ${number}`}>{formatRate(line.budgetPrice)}</td>
                    <td className={`${cell} ${number}`}>{formatRupees(line.lineTotal)}</td>
                  </>
                ) : null}
              </tr>
            ))}
            {showsRates ? (
              <tr>
                <td className={`${cell} text-right font-semibold`} colSpan={7}>
                  Total
                </td>
                <td className={`${cell} ${number} font-semibold`}>{formatRupees(indent.totalAmount)}</td>
              </tr>
            ) : null}
          </tbody>
        </table>

        {indent.remarks ? (
          <p className="mt-3 whitespace-pre-wrap break-words text-[9pt]">
            <span className="font-semibold">Remarks: </span>
            {indent.remarks}
          </p>
        ) : null}

        {showsHistory && logs.length ? (
          <section className="mt-4">
            <h2 className="mb-1 text-[9pt] font-semibold">Approval history</h2>
            <table className="w-full border-collapse text-[8.5pt]">
              <thead>
                <tr>
                  <th className={head}>Stage</th>
                  <th className={head}>Decision</th>
                  <th className={head}>By</th>
                  <th className={head}>Date and time</th>
                  <th className={head}>Comment</th>
                </tr>
              </thead>
              <tbody className="print-rows">
                {logs.map((log, index) => (
                  <tr key={index}>
                    <td className={cell}>{log.stepName || "—"}</td>
                    <td className={cell}>{approvalOutcome(log.action)}</td>
                    <td className={cell}>{log.userName || "—"}</td>
                    <td className={`${cell} whitespace-nowrap`}>{formatMoment(log.timestamp)}</td>
                    <td className={`${cell} whitespace-pre-wrap break-words`}>{log.comment || "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </section>
        ) : null}

        <SignatureBlock className="break-inside-avoid" />
        <PrintedOnLine className="mt-4" />
      </LetterheadPage>
    </PrintSheet>
  );
}
