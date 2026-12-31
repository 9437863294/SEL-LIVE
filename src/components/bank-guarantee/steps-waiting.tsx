"use client";

/** The extensions, amendments and cancellations of issued BGs that wait for an approver, beside the requests in Pending Approvals. */

import {
  BGStepDecision,
  type BGDecidedKind,
} from "@/components/bank-guarantee/bg-decisions";
import {
  BG_LIST,
  BG_PINNED,
  DateText,
  type Row,
} from "@/components/bank-guarantee/bg-kit";
import { CellLink, DataList } from "@/components/shared/data-list";
import { TableCard } from "@/components/shared/table-card";
import {
  BG_COLLECTIONS,
  bgLabel,
  bgTabHref,
  formatBgDate,
  toBgDate,
} from "@/lib/bank-guarantee";

export const BG_WAITING_STEPS = [
  BG_COLLECTIONS.extensions,
  BG_COLLECTIONS.amendments,
  BG_COLLECTIONS.cancellations,
] as const;
const KINDS = ["extensions", "amendments", "cancellations"] as const;
const NAME = {
  extensions: "Extension",
  amendments: "Amendment",
  cancellations: "Cancellation",
};
export interface BGWaitingStep {
  id: string;
  kind: BGDecidedKind;
  step: Row;
}
/** The oldest first: it has waited the longest. */
export const waitingBGSteps = (
  rows: (name: string) => Row[],
): BGWaitingStep[] =>
  KINDS.flatMap((kind) =>
    rows(BG_COLLECTIONS[kind])
      .filter((step) => step.status === "PENDING_APPROVAL")
      .map((step) => ({ id: `${kind}-${step.id}`, kind, step })),
  ).sort(
    (a, b) =>
      (toBgDate(a.step.createdAt)?.getTime() || 0) -
      (toBgDate(b.step.createdAt)?.getTime() || 0),
  );
const changeOf = ({ kind, step }: BGWaitingStep) =>
  kind === "extensions"
    ? `Expiry to ${formatBgDate(step.proposedExpiryDate)}`
    : kind === "amendments"
      ? `${bgLabel(step.amendmentType)}: ${step.proposedValue || "-"}`
      : "Close the BG";

export default function BGStepsWaiting({
  steps,
  onDone,
}: {
  steps: BGWaitingStep[];
  onDone: () => void;
}) {
  return (
    <TableCard
      className={BG_LIST}
      title="Changes to issued BGs"
      count={steps.length}
      noun="change"
      scroll="natural"
    >
      <DataList
        frameless
        dense
        rows={steps}
        columns={[
          {
            header: "BG number",
            mobile: "title",
            cell: ({ kind, step }) => (
              <CellLink
                href={bgTabHref(
                  String(step.bgId),
                  kind === "amendments" ? "extensions" : kind,
                )}
                className="font-medium text-indigo-700 hover:underline"
              >
                {step.bgNumber || "-"}
              </CellLink>
            ),
          },
          { header: "Asked for", mobile: "aside", cell: ({ kind }) => NAME[kind] },
          { header: "Change", cell: changeOf },
          { header: "Beneficiary", cell: ({ step }) => step.beneficiaryName || "-" },
          { header: "Project", cell: ({ step }) => step.projectName || "-" },
          { header: "Reason", cell: ({ step }) => step.reason || "-" },
          { header: "Asked by", cell: ({ step }) => step.createdByName || "-" },
          { header: "Asked on", cell: ({ step }) => <DateText date={step.createdAt} /> },
          {
            header: "Decide",
            align: "right",
            className: BG_PINNED,
            mobile: "footer",
            cell: ({ kind, step }) => (
              <span className="inline-flex flex-wrap justify-end gap-1.5 sm:flex-nowrap">
                <BGStepDecision kind={kind} row={step} onDone={onDone} />
              </span>
            ),
          },
        ]}
        empty={
          <p className="p-8 text-center text-sm text-muted-foreground">
            No extension, amendment or cancellation is waiting for approval.
          </p>
        }
      />
    </TableCard>
  );
}
