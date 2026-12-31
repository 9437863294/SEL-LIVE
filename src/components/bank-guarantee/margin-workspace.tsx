"use client";

/** Fixed deposits held as margin: what is held now, and holding more for a request or an issued BG. */

import { useMemo, useState } from "react";
import { Plus } from "lucide-react";
import {
  BG_LIST,
  BGDenied,
  BGFailed,
  BGLoading,
  BGNotice,
  DateText,
  FormField,
  RefreshButton,
  useBG,
  useBGRecords,
} from "@/components/bank-guarantee/bg-kit";
import { SearchSelect } from "@/components/bill-tracking/bt-pickers";
import { DailyStatStrip } from "@/components/daily-requisition/module-shell";
import { DataList } from "@/components/shared/data-list";
import { FilterBar } from "@/components/shared/filter-bar";
import { FormDialog } from "@/components/shared/form-dialog";
import { PageHeader } from "@/components/shared/page-header";
import { StatusBadge } from "@/components/shared/status-badge";
import { TableCard } from "@/components/shared/table-card";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { useToast } from "@/hooks/use-toast";
import {
  BG_COLLECTIONS,
  bgLabel,
  bgToday,
  formatBgCurrency,
  formatBgDate,
  isClosedBg,
  toBgDate,
  toBgDateInput,
  type BGRequest,
  type BankGuarantee,
} from "@/lib/bank-guarantee";
import { reserveBGFdMargin } from "@/lib/bank-guarantee-service";
import {
  FD_COLLECTIONS,
  RESERVED_ASSIGNMENT_STATUSES,
  assignmentOutstanding,
  isActiveFd,
  type FDAssignment,
  type FixedDeposit,
} from "@/lib/fixed-deposit";

const NAMES = [
  BG_COLLECTIONS.requests,
  BG_COLLECTIONS.guarantees,
  FD_COLLECTIONS.deposits,
  FD_COLLECTIONS.assignments,
];
/** A request or an issued guarantee, as the dialog needs it. */
interface Holder {
  id: string;
  issued: boolean;
  number: string;
  party: string;
  projectId: string;
  projectName: string;
  bankId: string;
  bankName: string;
  amount: number;
  marginPercentage: number;
  required: number;
  until: unknown;
  purpose: string;
}
const HOLDING = [...RESERVED_ASSIGNMENT_STATUSES, "ACTIVE", "PARTIALLY_RELEASED"];

export default function BGMarginWorkspace({
  holderId: only,
  onHeld,
}: {
  /** On the page of one request or BG: just the button and its dialog, for that one. */
  holderId?: string;
  onHeld?: () => unknown;
}) {
  const { toast } = useToast();
  const { actor, may, settings, waiting } = useBG();
  const mayView = may("View", "Margin & FD Linkage");
  const mayHold =
    may("Reserve", "Margin & FD Linkage") || may("Assign", "Margin & FD Linkage");
  const [open, setOpen] = useState(false);
  const { rows, loading, failed, busy, reload } = useBGRecords(
    NAMES,
    !waiting && (only ? open : mayView),
  );
  const [holderId, setHolderId] = useState(only ?? "");
  const [chosen, setChosen] = useState<Record<string, number>>({});
  const [remarks, setRemarks] = useState("");
  const [exception, setException] = useState(false);
  const [saving, setSaving] = useState(false);
  const [search, setSearch] = useState("");

  const assignments = rows<FDAssignment>(FD_COLLECTIONS.assignments).filter(
    (row) => row.instrumentType === "BG",
  );
  const deposits = useMemo(
    () =>
      rows<FixedDeposit>(FD_COLLECTIONS.deposits)
        .filter((fd) => isActiveFd(fd) && Number(fd.availableAmount || 0) > 0)
        .sort(
          (a, b) =>
            (toBgDate(a.maturityDate)?.getTime() || 0) -
            (toBgDate(b.maturityDate)?.getTime() || 0),
        ),
    [rows],
  );
  if (only && (waiting || !mayHold)) return null;
  if (waiting) return <BGLoading />;
  if (!only && !mayView) return <BGDenied what="see BG margins" />;

  const heldFor = (id: string) =>
    assignments
      .filter((row) => row.instrumentId === id && HOLDING.includes(row.status))
      .reduce((sum, row) => sum + assignmentOutstanding(row), 0);
  const holders: Holder[] = [
    ...rows<BGRequest>(BG_COLLECTIONS.requests)
      .filter(
        (row) =>
          (row.status === "APPROVED" || row.status.startsWith("PENDING_")) &&
          ["FD", "COMBINED"].includes(row.marginType),
      )
      .map((row) => ({
        id: row.id,
        issued: false,
        number: row.referenceNumber,
        party: row.beneficiaryName,
        projectId: row.projectId,
        projectName: row.projectName,
        bankId: row.preferredBankId,
        bankName: row.preferredBankName,
        amount: row.requestedAmount,
        marginPercentage: row.marginPercentage,
        required: Math.max(
          0,
          row.requiredMarginAmount -
            Number(row.cashMarginAmount || 0) -
            Number(row.otherCollateralAmount || 0),
        ),
        until: row.proposedClaimExpiryDate,
        purpose: row.purpose,
      })),
    ...rows<BankGuarantee>(BG_COLLECTIONS.guarantees)
      .filter((row) => !isClosedBg(row))
      .map((row) => ({
        id: row.id,
        issued: true,
        number: row.bankBgNumber,
        party: row.beneficiaryName,
        projectId: row.projectId,
        projectName: row.projectName,
        bankId: row.bankId,
        bankName: row.bankName,
        amount: row.currentAmount,
        marginPercentage: row.marginPercentage,
        required: Math.max(
          Number(row.fdMarginAmount || 0),
          row.requiredMarginAmount -
            Number(row.cashMarginAmount || 0) -
            Number(row.otherCollateralAmount || 0),
          0,
        ),
        until: row.currentClaimExpiryDate,
        purpose: row.purpose,
      })),
  ];
  const holder = holders.find((row) => row.id === holderId);
  const already = holder ? heldFor(holder.id) : 0;
  const needed = holder ? Math.max(0, holder.required - already) : 0;
  const total = Object.values(chosen).reduce((sum, value) => sum + value, 0);
  const usable = deposits
    .map((fd) => ({
      ...fd,
      available: Number(fd.availableAmount || 0),
      otherBank: fd.bankId !== holder?.bankId,
      early:
        (toBgDate(fd.maturityDate)?.getTime() || 0) <
        (toBgDate(holder?.until)?.getTime() || 0),
    }))
    .filter((fd) => settings.allowCrossBankFdWithApproval || !fd.otherBank);
  const picked = usable.filter((fd) => fd.id in chosen);
  const unusual =
    picked.some((fd) => fd.otherBank || fd.early) ||
    (total > 0 && Math.abs(total - needed) > 0.01);
  const mayExcept = may("Override", "Margin & FD Linkage");
  const money = (value: number) => formatBgCurrency(value);

  const start = () => {
    setHolderId(only ?? "");
    setChosen({});
    setRemarks("");
    setException(false);
    setOpen(true);
  };
  const hold = async () => {
    if (!holder) return;
    setSaving(true);
    try {
      await reserveBGFdMargin(
        {
          issued: holder.issued,
          instrumentId: holder.id,
          instrumentNumber: holder.number,
          bankId: holder.bankId,
          bankName: holder.bankName,
          projectId: holder.projectId,
          projectName: holder.projectName,
          partyName: holder.party,
          instrumentAmount: holder.amount,
          marginPercentage: holder.marginPercentage,
          requiredMarginAmount: needed,
          assignmentDate: bgToday(),
          obligationEndDate: toBgDateInput(holder.until),
          expectedReleaseDate: toBgDateInput(holder.until),
          purpose: holder.purpose,
          remarks,
          exceptionApproved: unusual && exception,
          exceptionReason: unusual && exception ? remarks : "",
          items: picked.map((fd) => ({ fdId: fd.id, amount: chosen[fd.id] })),
        },
        actor,
      );
      toast({
        title: holder.issued ? "Deposits linked to the BG" : "Margin reserved",
        description: `${money(total)} for ${holder.number}`,
      });
      setOpen(false);
      reload();
      await onHeld?.();
    } catch (error) {
      toast({
        title: "The deposits were not held",
        description: error instanceof Error ? error.message : "Try again.",
        variant: "destructive",
      });
    } finally {
      setSaving(false);
    }
  };
  const term = search.trim().toLowerCase();
  const shown = assignments.filter(
    (row) =>
      !term ||
      `${row.fdNumber} ${row.instrumentNumber} ${row.partyName} ${row.projectName} ${row.bankName}`
        .toLowerCase()
        .includes(term),
  );
  const sum = (statuses: string[]) =>
    assignments
      .filter((row) => statuses.includes(row.status))
      .reduce((value, row) => value + assignmentOutstanding(row), 0);

  const page = only ? (
    <Button type="button" size="sm" onClick={start}>
      <Plus className="mr-1.5 h-4 w-4" />
      Hold Deposits
    </Button>
  ) : (
    <>
      <PageHeader
        title="Margin & FD Linkage"
        actions={
          <>
            {mayHold && (
              <Button onClick={start} disabled={loading}>
                <Plus className="mr-2 h-4 w-4" />
                Hold Deposits
              </Button>
            )}
            <RefreshButton busy={busy} onClick={reload} />
          </>
        }
      />
      {failed ? (
        <BGFailed onRetry={reload} />
      ) : loading ? (
        <BGLoading />
      ) : (
        <>
          <DailyStatStrip
            items={[
              { label: "Deposits with room", value: deposits.length },
              {
                label: "Free to use",
                value: money(
                  deposits.reduce(
                    (value, fd) => value + Number(fd.availableAmount || 0),
                    0,
                  ),
                ),
              },
              {
                label: "Reserved for requests",
                value: money(sum([...RESERVED_ASSIGNMENT_STATUSES])),
              },
              {
                label: "Held for issued BGs",
                value: money(sum(["ACTIVE", "PARTIALLY_RELEASED"])),
              },
            ]}
          />
          <TableCard className={BG_LIST}
            title="Deposits held for BGs"
            count={shown.length}
            total={assignments.length}
            noun="deposit"
            toolbar={
              <FilterBar
                search={{
                  value: search,
                  onChange: setSearch,
                  placeholder: "Search FD, BG, party…",
                }}
              />
            }
          >
            <DataList
              frameless
              dense
              rows={shown}
              columns={[
                { header: "FD", mobile: "title", cell: (row) => <span className="font-medium">{row.fdNumber}</span> },
                { header: "Bank", cell: (row) => row.bankName },
                { header: "BG or request", cell: (row) => row.instrumentNumber },
                { header: "Beneficiary", cell: (row) => row.partyName || "-" },
                { header: "Project", cell: (row) => row.projectName || "-" },
                { header: "Assigned", align: "right", cell: (row) => <span className="tabular-nums">{money(row.assignmentAmount)}</span> },
                {
                  header: "Held now",
                  align: "right",
                  cell: (row) => (
                    <span className="font-medium tabular-nums">
                      {money(HOLDING.includes(row.status) ? assignmentOutstanding(row) : 0)}
                    </span>
                  ),
                },
                { header: "Until", cell: (row) => <DateText date={row.obligationEndDate} /> },
                {
                  header: "Status",
                  mobile: "aside",
                  cell: (row) => <StatusBadge status={row.status}>{bgLabel(row.status)}</StatusBadge>,
                },
              ]}
              empty={
                <p className="p-8 text-center text-sm text-muted-foreground">
                  No deposit is held for a BG.
                </p>
              }
            />
          </TableCard>
        </>
      )}
    </>
  );
  return (
    <div className={only ? undefined : "space-y-4"}>
      {page}
      <FormDialog
        open={open}
        onOpenChange={(next) => !saving && setOpen(next)}
        size="xl"
        title="Hold Deposits as Margin"
        submitLabel={holder?.issued ? "Link Deposits" : "Reserve Deposits"}
        submitting={saving}
        submitDisabled={
          !holder ||
          total <= 0 ||
          (unusual && (!exception || !remarks.trim()))
        }
        onSubmit={(event) => {
          event.preventDefault();
          void hold();
        }}
      >
        <div className="space-y-4">
          {only && failed && <BGFailed onRetry={reload} />}
          {only && loading && <BGLoading />}
          {only && !loading && !failed && !holder && (
            <BGNotice>
              This request asks for no fixed deposit as margin, or it is not at
              the stage where one is held.
            </BGNotice>
          )}
          {!only && <FormField id="bg-margin-for" label="For" required>
            <SearchSelect
              id="bg-margin-for"
              value={holderId}
              onChange={(value) => {
                setHolderId(value);
                setChosen({});
                setException(false);
              }}
              placeholder="Choose a request or an issued BG"
              searchPlaceholder="Number, beneficiary or project"
              options={holders.map((row) => ({
                value: row.id,
                label: `${row.number} · ${row.party}`,
                detail: `${row.issued ? "Issued BG" : "Request"} · ${row.projectName}`,
              }))}
            />
          </FormField>}
          {holder && (
            <>
              <DailyStatStrip
                items={[
                  { label: "FD margin needed", value: money(holder.required) },
                  { label: "Held already", value: money(already) },
                  { label: "Chosen now", value: money(total) },
                  {
                    label: "Still short",
                    value: money(Math.max(0, needed - total)),
                    tone: needed - total > 0.01 ? "text-amber-700" : undefined,
                  },
                ]}
              />
              <DataList
                dense
                rows={usable}
                maxHeightClassName="sm:max-h-72"
                columns={[
                  {
                    header: "Use",
                    mobile: "aside",
                    cell: (fd) => (
                      <Checkbox
                        aria-label={`Use ${fd.fdNumber}`}
                        checked={fd.id in chosen}
                        onCheckedChange={(on) =>
                          setChosen((now) => {
                            const next = { ...now };
                            if (on)
                              next[fd.id] = Math.min(
                                fd.available,
                                Math.max(0, needed - total) || fd.available,
                              );
                            else delete next[fd.id];
                            return next;
                          })
                        }
                      />
                    ),
                  },
                  { header: "FD", mobile: "title", cell: (fd) => fd.fdNumber },
                  {
                    header: "Bank",
                    cell: (fd) => (
                      <span className={fd.otherBank ? "text-amber-700" : ""}>
                        {fd.bankName}
                        {fd.otherBank ? " (another bank)" : ""}
                      </span>
                    ),
                  },
                  {
                    header: "Matures",
                    cell: (fd) => (
                      <span className={fd.early ? "text-rose-700" : ""}>
                        {formatBgDate(fd.maturityDate)}
                        {fd.early ? " (before the claim ends)" : ""}
                      </span>
                    ),
                  },
                  { header: "Free", align: "right", cell: (fd) => <span className="tabular-nums">{money(fd.available)}</span> },
                  {
                    header: "Amount",
                    align: "right",
                    className: "w-40",
                    cell: (fd) => (
                      <Input
                        type="number"
                        min="0"
                        max={fd.available}
                        aria-label={`Amount from ${fd.fdNumber}`}
                        className="h-8"
                        disabled={!(fd.id in chosen)}
                        value={chosen[fd.id] || ""}
                        onChange={(event) =>
                          setChosen((now) => ({
                            ...now,
                            [fd.id]: Math.min(
                              fd.available,
                              Math.max(0, Number(event.target.value)),
                            ),
                          }))
                        }
                      />
                    ),
                  },
                ]}
                empty={
                  <p className="p-6 text-center text-sm text-muted-foreground">
                    No deposit has room
                    {settings.allowCrossBankFdWithApproval
                      ? "."
                      : " at this bank."}
                  </p>
                }
              />
              {unusual && (
                <BGNotice>
                  {Math.abs(total - needed) > 0.01
                    ? "The amount is not what is still needed. "
                    : ""}
                  {picked.some((fd) => fd.otherBank)
                    ? "A deposit of another bank is chosen. "
                    : ""}
                  {picked.some((fd) => fd.early)
                    ? "A deposit matures before the claim period ends. "
                    : ""}
                  {mayExcept
                    ? "Tick the exception and say why to go on."
                    : "Only somebody who may override can go on."}
                </BGNotice>
              )}
              {unusual && mayExcept && (
                <label className="flex items-center gap-2 rounded-md border px-3 py-2 text-sm">
                  <Checkbox
                    checked={exception}
                    onCheckedChange={(value) => setException(Boolean(value))}
                  />
                  Hold it as an exception
                </label>
              )}
              <FormField
                id="bg-margin-remarks"
                label={unusual ? "Reason" : "Remarks"}
                required={unusual}
              >
                <Textarea
                  id="bg-margin-remarks"
                  value={remarks}
                  onChange={(event) => setRemarks(event.target.value)}
                />
              </FormField>
            </>
          )}
        </div>
      </FormDialog>
    </div>
  );
}
