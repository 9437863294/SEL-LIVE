"use client";

/**
 * One purchase order: where it stands, its figures, items, supply, terms and history, and everything
 * that can be done to it. The page reads it (`load-po-record.ts`) and hands it over.
 */

import { useRef, useState } from "react";
import Link from "next/link";
import {
  Ban,
  CalendarDays,
  ChevronDown,
  FileText,
  MoreHorizontal,
  PackageCheck,
  Pencil,
  Printer,
  ShoppingCart,
  Trash2,
  Truck,
} from "lucide-react";
import { useAuth } from "@/components/auth/AuthProvider";
import { stageActions } from "@/components/indent/approval-support";
import type { PoRecord } from "@/components/po/load-po-record";
import { PoPageShell } from "@/components/po/po-page-shell";
import {
  PoCancelDialog,
  PoDatesDialog,
  PoDeleteDialog,
  PoIssueDialog,
  PoReceiveDialog,
  type PoDialogName,
  type PoDialogProps,
} from "@/components/po/po-record-dialogs";
import { PoRecordChecks, PoRecordItems, PoRecordSupply, PoRecordTerms } from "@/components/po/po-record-lines";
import {
  PoApprovalHistory,
  PoOrderFacts,
  PoRecordFigures,
  PoRecordNotice,
  PoVendorFacts,
} from "@/components/po/po-record-overview";
import { PoSection } from "@/components/po/po-section";
import { PoSignedCopy } from "@/components/po/po-signed-copy";
import { poTrail } from "@/components/po/use-po-host-context";
import { usePoIssueAction } from "@/components/po/use-po-issue-action";
import { PmLoadError } from "@/components/project-management/pm-page-states";
import { pmStatusTone } from "@/components/project-management/pm-status-tones";
import { PageHeader } from "@/components/shared/page-header";
import { RecordHistory } from "@/components/shared/record-history";
import { StatusBadge } from "@/components/shared/status-badge";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import type { BackNavigation } from "@/hooks/use-back-navigation";
import { useAuthorization } from "@/hooks/useAuthorization";
import type { PoTarget } from "@/lib/project-management-po-actions";
import { canEditPo, poIssueStanding } from "@/lib/project-management-po-record";
import {
  PO_ISSUE_ACTIONS,
  canActOnPoIssue,
  openIssueActions,
  type PmPoContext,
} from "@/lib/project-management-po-workflow";
import { PO_PERMISSION_RESOURCE } from "@/lib/purchase-orders";
import { RFQ_PERMISSION_RESOURCE } from "@/lib/rfq";

/** Each item is tall enough for a thumb. */
const MENU = "w-64 [&>[role=menuitem]]:min-h-10";

export function PoRecordView({
  context,
  projectName,
  record,
  today,
  error,
  isReloading,
  loadedAt,
  onReload,
  back,
}: {
  context: PmPoContext;
  projectName: string;
  record: PoRecord;
  /** `YYYY-MM-DD`, when the order was read. */
  today: string;
  /** The last try to read it again failed; what is on screen is from before. */
  error: string;
  isReloading: boolean;
  loadedAt: number;
  onReload: () => void;
  back: BackNavigation;
}) {
  const { can } = useAuthorization();
  const { user, users } = useAuth();
  const menuButton = useRef<HTMLButtonElement>(null);
  const [dialog, setDialog] = useState<PoDialogName | null>(null);
  const acting = usePoIssueAction({ context, projectName, steps: record.steps, onChanged: onReload });

  const { po, steps, requests } = record;
  const standing = poIssueStanding(po, requests);
  const isDraft = po.status === "Draft";
  const canChange = can("Edit", PO_PERMISSION_RESOURCE);
  const editHref = canChange && canEditPo(standing, po) ? context.poHref(`${po.id}/edit`) : undefined;
  // One that was sent back can be sent again; it then starts at the first stage.
  const isSentBack = standing.kind === "correction";
  const canIssue = isDraft && standing.kind !== "waiting" && can("Issue", PO_PERMISSION_RESOURCE);
  const canReceive = po.status === "Issued" && can("Receive", PO_PERMISSION_RESOURCE);
  const canCancel = (isDraft || po.status === "Issued") && can("Cancel", PO_PERMISSION_RESOURCE);
  const canDelete = isDraft && can("Delete", PO_PERMISSION_RESOURCE);

  // A reviewer who opened the order to look at it can decide on it here.
  const waiting = standing.kind === "waiting" || standing.kind === "correction" ? standing.request : null;
  const decisions =
    waiting && user && canActOnPoIssue(waiting, user.id)
      ? openIssueActions(waiting, stageActions(steps[waiting.currentStepIndex], PO_ISSUE_ACTIONS))
      : [];

  const printHref = context.poHref(`${po.id}/print`);
  const target: PoTarget | null = user ? { globalProjectId: context.globalProjectId, projectName, po, user } : null;
  const dialogProps: PoDialogProps | null = target && {
    target,
    record,
    standing,
    menuButton,
    onDone: onReload,
    onClose: () => setDialog(null),
  };

  return (
    <PoPageShell>
      <PageHeader
        title={po.poNumber || "Purchase order"}
        icon={ShoppingCart}
        badge={<StatusBadge status={po.status} tone={pmStatusTone(po.status)} className="shrink-0" />}
        breadcrumbs={poTrail({ context, projectName }, true)}
        backHref={back.href}
        backLabel={back.label}
        onBackClick={back.onClick}
        actions={
          <>
            {canIssue ? (
              <Button type="button" disabled={isReloading} onClick={() => setDialog("issue")}>
                <Truck className="mr-2 h-4 w-4" aria-hidden="true" />
                {steps.length && isSentBack ? (
                  "Send again"
                ) : steps.length ? (
                  <>
                    {/* Short on a phone, so that the three buttons share a line. */}
                    <span className="sm:hidden">Send for approval</span>
                    <span className="hidden sm:inline">Send for issue approval</span>
                  </>
                ) : (
                  "Mark as issued"
                )}
              </Button>
            ) : null}
            {canReceive ? (
              <Button type="button" disabled={isReloading} onClick={() => setDialog("receive")}>
                <PackageCheck className="mr-2 h-4 w-4" aria-hidden="true" />
                Mark as received
              </Button>
            ) : null}
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button type="button" variant="outline">
                  <Printer className="mr-2 h-4 w-4" aria-hidden="true" />
                  Print
                  <ChevronDown className="ml-1.5 h-3.5 w-3.5 max-sm:hidden" aria-hidden="true" />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className={MENU}>
                <DropdownMenuItem asChild>
                  <a href={`${printHref}&copy=vendor`} target="_blank" rel="noopener">
                    <Printer className="mr-2 h-4 w-4" aria-hidden="true" />
                    Copy for the vendor
                  </a>
                </DropdownMenuItem>
                <DropdownMenuItem asChild>
                  <a href={printHref} target="_blank" rel="noopener">
                    <FileText className="mr-2 h-4 w-4" aria-hidden="true" />
                    Copy for approval, with budget
                  </a>
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
            {canChange || canCancel || canDelete ? (
              // Not modal: its items open dialogs, which must not find the page still switched off.
              <DropdownMenu modal={false}>
                <DropdownMenuTrigger asChild>
                  <Button ref={menuButton} type="button" variant="outline">
                    <MoreHorizontal className="h-4 w-4 sm:mr-2" aria-hidden="true" />
                    <span className="max-sm:sr-only">More</span>
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" className={MENU}>
                  {editHref ? (
                    <DropdownMenuItem asChild>
                      <Link href={editHref}>
                        <Pencil className="mr-2 h-4 w-4" aria-hidden="true" />
                        Edit the order
                      </Link>
                    </DropdownMenuItem>
                  ) : null}
                  {canChange ? (
                    <DropdownMenuItem onSelect={() => setDialog("dates")}>
                      <CalendarDays className="mr-2 h-4 w-4" aria-hidden="true" />
                      Change delivery dates
                    </DropdownMenuItem>
                  ) : null}
                  {canChange && (canCancel || canDelete) ? <DropdownMenuSeparator /> : null}
                  {canCancel ? (
                    <DropdownMenuItem className="text-rose-700" onSelect={() => setDialog("cancel")}>
                      <Ban className="mr-2 h-4 w-4" aria-hidden="true" />
                      Cancel the order
                    </DropdownMenuItem>
                  ) : null}
                  {canDelete ? (
                    <DropdownMenuItem className="text-rose-700" onSelect={() => setDialog("delete")}>
                      <Trash2 className="mr-2 h-4 w-4" aria-hidden="true" />
                      Delete the draft
                    </DropdownMenuItem>
                  ) : null}
                </DropdownMenuContent>
              </DropdownMenu>
            ) : null}
          </>
        }
      />

      {error ? (
        <PmLoadError
          message={`The order could not be read again, so this may be out of date. ${error}`}
          onRetry={onReload}
          retrying={isReloading}
        />
      ) : null}

      <PoRecordNotice
        record={record}
        standing={standing}
        loadedAt={loadedAt}
        users={users}
        actions={
          waiting && decisions.length
            ? decisions.map((action) => (
                <Button
                  key={action.name}
                  type="button"
                  size="sm"
                  variant={action.name === "Approve" ? "default" : "outline"}
                  disabled={isReloading}
                  onClick={() => acting.ask(waiting, action)}
                >
                  {action.name}
                </Button>
              ))
            : undefined
        }
      />

      <PoRecordFigures record={record} standing={standing} today={today} />

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        <PoOrderFacts
          record={record}
          rfqHref={
            can("View", RFQ_PERMISSION_RESOURCE)
              ? (rfqId) =>
                  `/project-management/rfq/${encodeURIComponent(rfqId)}?project=${encodeURIComponent(context.mappingId)}`
              : undefined
          }
          onChangeDates={canChange ? () => setDialog("dates") : undefined}
          className="lg:col-span-2"
        />
        <PoVendorFacts record={record} />
      </div>

      <PoRecordItems record={record} editHref={editHref} />
      <PoRecordSupply record={record} onReload={onReload} isReloading={isReloading} />

      <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-3">
        <div className="min-w-0 space-y-4 lg:col-span-2">
          <PoRecordTerms record={record} editHref={editHref && `${editHref}&at=terms`} />
          <PoRecordChecks record={record} />
        </div>
        <div className="min-w-0 space-y-4">
          <PoApprovalHistory record={record} />
          {target ? (
            <PoSignedCopy
              target={target}
              canUpload={canChange || can("Issue", PO_PERMISSION_RESOURCE)}
              onStored={onReload}
            />
          ) : null}
        </div>
      </div>

      <PoSection
        id="po-history-title"
        title="History"
        info="What was done to this order, by whom and when, newest first. Changes made before 23 December 2026 were not kept with the order; they are in Application Update Status."
      >
        {/* A new key after each reading, so what was just done is in it. */}
        <RecordHistory key={loadedAt} recordId={po.id} recordRef={po.poNumber} module={context.activityModule} />
      </PoSection>

      {dialogProps && dialog === "issue" ? <PoIssueDialog {...dialogProps} context={context} today={today} /> : null}
      {dialogProps && dialog === "dates" ? <PoDatesDialog {...dialogProps} /> : null}
      {dialogProps && dialog === "receive" ? <PoReceiveDialog {...dialogProps} /> : null}
      {dialogProps && dialog === "cancel" ? <PoCancelDialog {...dialogProps} /> : null}
      {dialogProps && dialog === "delete" ? (
        <PoDeleteDialog {...dialogProps} onDone={() => back.go({ replace: true })} />
      ) : null}
      {acting.dialog}
    </PoPageShell>
  );
}
