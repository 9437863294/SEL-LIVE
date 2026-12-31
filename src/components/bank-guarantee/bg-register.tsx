"use client";

/** The register of issued guarantees and requests, and the list of requests waiting for approval. */

import Link from "next/link";
import { useMemo, useState } from "react";
import { Download, FilePlus2, Plus } from "lucide-react";
import {
  BGDecisionButtons,
  useBGApproval,
  useBGStepApproval,
} from "@/components/bank-guarantee/bg-decisions";
import {
  arrangeColumns,
  BG_LIST,
  BG_PINNED,
  BGDenied,
  BGFailed,
  BGLoading,
  BGNotice,
  BGStatus,
  DateText,
  DaysLeft,
  downloadSheets,
  RefreshButton,
  useBG,
  useBGRecords,
} from "@/components/bank-guarantee/bg-kit";
import BGStepsWaiting, {
  BG_WAITING_STEPS,
  waitingBGSteps,
} from "@/components/bank-guarantee/steps-waiting";
import { DailyStatStrip } from "@/components/daily-requisition/module-shell";
import { SearchSelect } from "@/components/bill-tracking/bt-pickers";
import { CellLink, DataList } from "@/components/shared/data-list";
import { FilterBar } from "@/components/shared/filter-bar";
import { PageHeader } from "@/components/shared/page-header";
import { TableCard } from "@/components/shared/table-card";
import { Button } from "@/components/ui/button";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  BG_COLLECTIONS,
  BG_STEP_ENDED,
  bgBaseAmount,
  bgLabel,
  daysToBgDate,
  formatBgCurrency,
  isClosedBg,
  liveBgStatus,
  toBgDate,
  toBgDateInput,
  type BGRequest,
  type BankGuarantee,
} from "@/lib/bank-guarantee";

import {
  BG_NEEDS,
  BG_STEP_NEEDS,
  bgHasNeed,
  isBGNeed,
  isBGStepNeed,
} from "@/lib/bank-guarantee-dashboard";

const NAMES = [BG_COLLECTIONS.guarantees, BG_COLLECTIONS.requests];
const time = (value: unknown) => toBgDate(value)?.getTime() || 0;
const LINK = "font-medium text-indigo-700 hover:underline";
const unique = (values: Array<string | undefined>) =>
  [...new Set(values.filter((value): value is string => Boolean(value)))]
    .sort()
    .map((value) => ({ value, label: value }));

/** What the register opens on when the dashboard sends somebody here. */
export interface BGRegisterStart {
  tab?: string;
  show?: string;
  bank?: string;
  project?: string;
  beneficiary?: string;
  purpose?: string;
}
export default function BGRegister({
  mode = "register",
  start = {},
}: {
  mode?: "register" | "approvals";
  start?: BGRegisterStart;
}) {
  const { may, mayAddDirect, settings, waiting } = useBG();
  const approvalOf = useBGApproval();
  const stepIsMine = useBGStepApproval();
  const approvals = mode === "approvals";
  // Who approves the changes to issued BGs decides them here, with or without the requests.
  const seesRequests = may("View", "Pending Approvals");
  const mayView = approvals
    ? seesRequests ||
      may("Approve", "Extension & Amendment") ||
      may("Approve", "Cancellation & Release")
    : may("View", "BG Register");
  const mayExport = may("Export", "BG Register");
  const { rows, loading, failed, busy, reload } = useBGRecords(
    NAMES,
    !waiting && mayView,
  );
  const [tab, setTab] = useState(
    start.tab === "requests" ? "requests" : "guarantees",
  );
  const [search, setSearch] = useState("");
  const [bank, setBank] = useState(start.bank ?? "");
  const [project, setProject] = useState(start.project ?? "");
  const [beneficiary, setBeneficiary] = useState(start.beneficiary ?? "");
  const [purpose, setPurpose] = useState(start.purpose ?? "");
  // Null until somebody chooses: the register then opens as Data Control says.
  const [chosenState, setState] = useState<string | null>(
    isBGNeed(start.show) || isBGStepNeed(start.show) ? start.show : null,
  );
  // Read only when they are asked for: what waits for approval, or one kind of thing under way.
  const beside = useMemo<readonly string[]>(
    () =>
      approvals
        ? BG_WAITING_STEPS
        : isBGStepNeed(chosenState)
          ? [BG_COLLECTIONS[BG_STEP_NEEDS[chosenState].records]]
          : [],
    [approvals, chosenState],
  );
  const steps = useBGRecords(beside, !waiting && mayView && beside.length > 0);

  const guarantees = useMemo(
    () =>
      rows<BankGuarantee>(BG_COLLECTIONS.guarantees)
        .map((bg) => ({
          ...bg,
          status: liveBgStatus(bg, settings.extensionDueDays),
        }))
        .sort((a, b) =>
          settings.data.registerOrder === "expiry"
            ? // Live ones by what runs out first; closed ones after them.
              Number(isClosedBg(a)) - Number(isClosedBg(b)) ||
              time(a.currentExpiryDate) - time(b.currentExpiryDate)
            : settings.data.registerOrder === "amount"
              ? bgBaseAmount(b) - bgBaseAmount(a)
              : time(b.issueDate) - time(a.issueDate),
        ),
    [rows, settings.data.registerOrder, settings.extensionDueDays],
  );
  const requests = useMemo(
    () =>
      rows<BGRequest>(BG_COLLECTIONS.requests).sort(
        (a, b) => time(b.requestDate) - time(a.requestDate),
      ),
    [rows],
  );

  if (waiting) return <BGLoading />;
  if (!mayView)
    return (
      <BGDenied
        what={approvals ? "see pending approvals" : "see the BG register"}
      />
    );

  const showing = approvals || tab === "requests" ? "requests" : "guarantees";
  const state =
    chosenState ??
    (showing === "guarantees" && settings.data.registerShows === "live"
      ? "LIVE"
      : "");
  const underWay = isBGStepNeed(state)
    ? new Set(
        steps
          .rows(BG_COLLECTIONS[BG_STEP_NEEDS[state].records])
          .filter((row) => !BG_STEP_ENDED.includes(String(row.status)))
          .map((row) => String(row.bgId)),
      )
    : null;
  const waitingSteps = approvals ? waitingBGSteps(steps.rows) : [];
  const reloadAll = () => {
    reload();
    if (beside.length) steps.reload();
  };
  const term = search.trim().toLowerCase();
  const holds = (texts: Array<string | undefined>) =>
    !term || texts.join(" ").toLowerCase().includes(term);
  const shownGuarantees = guarantees.filter(
    (bg) =>
      (!bank || bg.bankName === bank) &&
      (!project || bg.projectName === project) &&
      (!beneficiary || bg.beneficiaryName === beneficiary) &&
      (!purpose || bg.purpose === purpose) &&
      (!state ||
        (state === "LIVE"
          ? !isClosedBg(bg)
          : underWay
            ? underWay.has(bg.id)
            : isBGNeed(state)
              ? bgHasNeed(bg, state)
              : bg.status === state)) &&
      holds([
        bg.bankBgNumber,
        bg.internalReferenceNumber,
        bg.beneficiaryName,
        bg.projectName,
        bg.bankName,
        bg.contractReference,
      ]),
  );
  const waitingRequests = requests.filter((request) =>
    request.status.startsWith("PENDING_"),
  );
  const shownRequests = (approvals ? waitingRequests : requests).filter(
    (request) =>
      (!bank || request.preferredBankName === bank) &&
      (!project || request.projectName === project) &&
      (!beneficiary || request.beneficiaryName === beneficiary) &&
      (!purpose || request.purpose === purpose) &&
      (!state || request.status === state) &&
      holds([
        request.referenceNumber,
        request.beneficiaryName,
        request.projectName,
        request.contractNumber,
        request.preferredBankName,
      ]),
  );
  const open = shownGuarantees.filter((bg) => !isClosedBg(bg));
  const mine =
    waitingRequests.filter((request) => approvalOf(request).actions.length > 0)
      .length +
    waitingSteps.filter(({ kind, step }) => stepIsMine(kind, step)).length;

  const high = settings.data.highValueAmount;
  const money = (value: number, currency: string) => (
    <span className="whitespace-nowrap font-medium tabular-nums">
      {formatBgCurrency(value, currency)}
    </span>
  );
  const guaranteeColumns = arrangeColumns<BankGuarantee>(
    settings.columns,
    "guarantees",
    [
      {
        key: "reference",
        header: "Reference",
        cell: (bg) => bg.internalReferenceNumber || "-",
      },
      {
        key: "contract",
        header: "Contract",
        cell: (bg) => bg.contractNumber || bg.contractReference || "-",
      },
      {
        key: "margin",
        header: "Margin held",
        align: "right",
        cell: (bg) =>
          money(
            bg.fdMarginAmount + bg.cashMarginAmount + bg.otherCollateralAmount,
            bg.currency,
          ),
      },
      {
        key: "issue",
        header: "Issue date",
        cell: (bg) => <DateText date={bg.issueDate} />,
      },
      {
        key: "holder",
        header: "Original is with",
        cell: (bg) => bg.currentCustodian || "-",
      },
      {
        key: "addedBy",
        header: "Added by",
        cell: (bg) => bg.createdByName || "-",
      },
      { key: "remarks", header: "Remarks", cell: (bg) => bg.remarks || "-" },
      {
        key: "number",
        header: "BG number",
        mobile: "title",
        cell: (bg) => (
          <CellLink href={`/bank-guarantee/${bg.id}`} className={LINK}>
            {bg.bankBgNumber}
          </CellLink>
        ),
      },
      { key: "bank", header: "Bank", cell: (bg) => bg.bankName },
      {
        key: "beneficiary",
        header: "Beneficiary",
        cell: (bg) => bg.beneficiaryName,
      },
      { key: "project", header: "Project", cell: (bg) => bg.projectName },
      {
        key: "purpose",
        header: "Purpose",
        className: "hidden xl:table-cell",
        cell: (bg) => bgLabel(bg.purpose),
      },
      {
        key: "amount",
        header: "Amount",
        align: "right",
        cell: (bg) => money(bg.currentAmount, bg.currency),
      },
      {
        key: "expiry",
        header: "Expiry",
        cell: (bg) => <DateText date={bg.currentExpiryDate} />,
      },
      {
        key: "days",
        header: "Days left",
        align: "right",
        cell: (bg) =>
          isClosedBg(bg) ? "-" : <DaysLeft date={bg.currentExpiryDate} />,
      },
      {
        key: "claim",
        header: "Claim expiry",
        cell: (bg) => <DateText date={bg.currentClaimExpiryDate} />,
      },
      {
        key: "status",
        header: "Status",
        mobile: "aside",
        cell: (bg) => <BGStatus status={bg.status} />,
      },
    ],
  );
  const requestColumns = arrangeColumns<BGRequest>(
    settings.columns,
    "requests",
    [
      {
        key: "asked",
        header: "Requested on",
        cell: (request) => <DateText date={request.requestDate} />,
      },
      {
        key: "purpose",
        header: "Purpose",
        cell: (request) => bgLabel(request.purpose),
      },
      {
        key: "contract",
        header: "Contract",
        cell: (request) =>
          request.contractNumber || request.contractReference || "-",
      },
      {
        key: "margin",
        header: "Required margin",
        align: "right",
        cell: (request) =>
          money(request.requiredMarginAmount, request.currency),
      },
      {
        key: "claim",
        header: "Claim expiry",
        cell: (request) => <DateText date={request.proposedClaimExpiryDate} />,
      },
      {
        key: "number",
        header: "Request",
        mobile: "title",
        cell: (request) => (
          <CellLink href={`/bank-guarantee/${request.id}`} className={LINK}>
            {request.referenceNumber}
          </CellLink>
        ),
      },
      {
        key: "beneficiary",
        header: "Beneficiary",
        cell: (request) => request.beneficiaryName,
      },
      {
        key: "project",
        header: "Project",
        cell: (request) => request.projectName,
      },
      {
        key: "bank",
        header: "Bank",
        cell: (request) => request.preferredBankName,
      },
      {
        key: "amount",
        header: "Amount",
        align: "right",
        cell: (request) => money(request.requestedAmount, request.currency),
      },
      {
        key: "expiry",
        header: "Expiry",
        cell: (request) => <DateText date={request.proposedExpiryDate} />,
      },
      {
        key: "by",
        header: "Requested by",
        cell: (request) => request.requestedByName || "-",
      },
      {
        key: "stage",
        header: "Waiting for",
        cell: (request) => approvalOf(request).position?.stage.name ?? "-",
      },
      {
        key: "status",
        header: "Status",
        mobile: "aside",
        cell: (request) => <BGStatus status={request.status} />,
      },
      ...(approvals
        ? [
            {
              key: "decide",
              header: "Decide",
              className: BG_PINNED,
              align: "right" as const,
              mobile: "footer" as const,
              cell: (request: BGRequest) => (
                <span className="inline-flex justify-end gap-1">
                  <BGDecisionButtons
                    request={request}
                    onDone={reload}
                    compact
                  />
                </span>
              ),
            },
          ]
        : []),
    ],
  );

  const toolbar = (
    <FilterBar
      search={{
        value: search,
        onChange: setSearch,
        placeholder: "Search number, party, project…",
      }}
      activeCount={
        [bank, project, beneficiary, purpose, chosenState].filter(Boolean)
          .length
      }
      onClear={() => {
        setSearch("");
        setBank("");
        setProject("");
        setBeneficiary("");
        setPurpose("");
        setState(null);
      }}
    >
      <SearchSelect
        aria-label="Bank"
        value={bank}
        onChange={setBank}
        emptyLabel="All banks"
        options={unique(
          showing === "requests"
            ? requests.map((row) => row.preferredBankName)
            : guarantees.map((row) => row.bankName),
        )}
      />
      <SearchSelect
        aria-label="Project"
        value={project}
        onChange={setProject}
        emptyLabel="All projects"
        options={unique(
          (showing === "requests" ? requests : guarantees).map(
            (row) => row.projectName,
          ),
        )}
      />
      <SearchSelect
        aria-label="Beneficiary"
        value={beneficiary}
        onChange={setBeneficiary}
        emptyLabel="All beneficiaries"
        options={unique(
          (showing === "requests" ? requests : guarantees).map(
            (row) => row.beneficiaryName,
          ),
        )}
      />
      <SearchSelect
        aria-label="Purpose"
        value={purpose}
        onChange={setPurpose}
        emptyLabel="All purposes"
        options={unique(
          (showing === "requests" ? requests : guarantees).map(
            (row) => row.purpose,
          ),
        ).map(({ value }) => ({ value, label: bgLabel(value) }))}
      />
      {!approvals && (
        <SearchSelect
          aria-label="Status"
          value={state}
          onChange={setState}
          emptyLabel="All statuses"
          options={[
            ...(showing === "guarantees"
              ? [{ value: "LIVE", label: "All live BGs" }]
              : []),
            ...unique(
              (showing === "requests" ? requests : guarantees).map(
                (row) => row.status,
              ),
            ).map(({ value }) => ({ value, label: bgLabel(value) })),
            ...(showing === "guarantees"
              ? [
                  ...Object.entries(BG_NEEDS)
                    // "Extension due" is a status of its own already.
                    .filter(([key]) => key !== "due" || state === "due")
                    .map(([value, label]) => ({ value, label })),
                  ...Object.entries(BG_STEP_NEEDS)
                    // So are the others, as a rule; an amendment leaves the status alone.
                    .filter(([key]) => key === "amending" || state === key)
                    .map(([value, { label }]) => ({ value, label })),
                ]
              : []),
          ]}
        />
      )}
    </FilterBar>
  );
  const exportAll = () =>
    downloadSheets(`bank-guarantee-register-${toBgDateInput(new Date())}`, [
      {
        name: "BG Register",
        columns: [
          ["number", "BG Number"],
          ["reference", "Internal Reference"],
          ["bank", "Bank"],
          ["beneficiary", "Beneficiary"],
          ["project", "Project"],
          ["purpose", "Purpose"],
          ["currency", "Currency"],
          ["amount", "Current Amount"],
          ["base", `Amount in ${settings.baseCurrency}`],
          ["issue", "Issue Date"],
          ["expiry", "Expiry Date"],
          ["days", "Days Left"],
          ["claim", "Claim Expiry"],
          ["status", "Status"],
        ],
        rows: shownGuarantees.map((bg) => ({
          number: bg.bankBgNumber,
          reference: bg.internalReferenceNumber,
          bank: bg.bankName,
          beneficiary: bg.beneficiaryName,
          project: bg.projectName,
          purpose: bgLabel(bg.purpose),
          currency: bg.currency,
          amount: bg.currentAmount,
          base: bgBaseAmount(bg),
          issue: toBgDateInput(bg.issueDate),
          expiry: toBgDateInput(bg.currentExpiryDate),
          days: isClosedBg(bg) ? "" : daysToBgDate(bg.currentExpiryDate),
          claim: toBgDateInput(bg.currentClaimExpiryDate),
          status: bgLabel(bg.status),
        })),
      },
      {
        name: "BG Requests",
        columns: [
          ["reference", "Reference"],
          ["beneficiary", "Beneficiary"],
          ["project", "Project"],
          ["contract", "Contract"],
          ["bank", "Bank"],
          ["currency", "Currency"],
          ["amount", "Amount"],
          ["margin", "Margin"],
          ["stage", "Waiting For"],
          ["status", "Status"],
        ],
        rows: requests.map((request) => ({
          reference: request.referenceNumber,
          beneficiary: request.beneficiaryName,
          project: request.projectName,
          contract: request.contractNumber,
          bank: request.preferredBankName,
          currency: request.currency,
          amount: request.requestedAmount,
          margin: request.requiredMarginAmount,
          stage: approvalOf(request).position?.stage.name ?? "",
          status: bgLabel(request.status),
        })),
      },
    ]);
  const requestList = (
    <TableCard
      className={BG_LIST}
      title={approvals ? "Requests waiting for approval" : "BG requests"}
      count={shownRequests.length}
      noun="request"
      toolbar={toolbar}
    >
      <DataList
        frameless
        dense
        rows={shownRequests}
        columns={requestColumns}
        cardHref={
          approvals ? undefined : (request) => `/bank-guarantee/${request.id}`
        }
        empty={
          <p className="p-8 text-center text-sm text-muted-foreground">
            {approvals && !waitingRequests.length
              ? "Nothing is waiting for approval."
              : "No BG requests match."}
          </p>
        }
      />
    </TableCard>
  );

  return (
    <div className="space-y-4">
      <PageHeader
        title={approvals ? "Pending BG Approvals" : "BG Register"}
        actions={
          <>
            {!approvals && mayAddDirect && (
              <Button
                asChild
                variant={settings.approvalRequired ? "outline" : "default"}
              >
                <Link href="/bank-guarantee/register/new">
                  <Plus className="mr-2 h-4 w-4" />
                  Add BG
                </Link>
              </Button>
            )}
            {!approvals && may("Add", "BG Requests") && (
              <Button
                asChild
                className="max-sm:px-2 max-sm:text-xs"
                variant={settings.approvalRequired ? "default" : "outline"}
              >
                <Link href="/bank-guarantee/new?entry=request">
                  <FilePlus2 className="mr-2 h-4 w-4" />
                  New Request
                </Link>
              </Button>
            )}
            {!approvals && mayExport && (
              <Button variant="outline" onClick={() => void exportAll()}>
                <Download className="mr-2 h-4 w-4" />
                Export
              </Button>
            )}
            <RefreshButton busy={busy || steps.busy} onClick={reloadAll} />
          </>
        }
      />
      {approvals && !settings.approvalRequired && (
        <BGNotice>
          Approval is turned off in BG Settings, so nothing new will come here.
          What is already waiting can still be decided.
        </BGNotice>
      )}
      {failed || (beside.length > 0 && steps.failed) ? (
        <BGFailed onRetry={reloadAll} />
      ) : loading || steps.loading ? (
        <BGLoading />
      ) : approvals ? (
        <>
          <DailyStatStrip
            items={[
              ...(seesRequests
                ? [{ label: "Requests waiting", value: waitingRequests.length }]
                : []),
              { label: "Changes waiting", value: waitingSteps.length },
              { label: "Waiting for you", value: mine },
              ...(seesRequests ? [{
                label: `Requested amount (${settings.baseCurrency})`,
                value: formatBgCurrency(
                  waitingRequests.reduce(
                    (sum, row) =>
                      sum + row.requestedAmount * Number(row.exchangeRate || 1),
                    0,
                  ),
                  settings.baseCurrency,
                ),
              }] : []),
            ]}
          />
          {seesRequests && requestList}
          <BGStepsWaiting steps={waitingSteps} onDone={steps.reload} />
        </>
      ) : (
        <>
          <DailyStatStrip
            items={[
              { label: "Live BGs", value: open.length },
              {
                label: `Live amount (${settings.baseCurrency})`,
                value: formatBgCurrency(
                  open.reduce((sum, bg) => sum + bgBaseAmount(bg), 0),
                  settings.baseCurrency,
                ),
              },
              {
                label: `Extension due in ${settings.extensionDueDays} days`,
                value: open.filter((bg) => bg.status === "EXTENSION_DUE")
                  .length,
              },
              {
                label: "Past expiry",
                value: open.filter(
                  (bg) => (daysToBgDate(bg.currentExpiryDate) ?? 0) < 0,
                ).length,
              },
            ]}
          />
          <Tabs
            value={tab}
            onValueChange={(next) => {
              setTab(next);
              setState(null);
            }}
          >
            <TabsList>
              <TabsTrigger value="guarantees">
                Issued BGs ({guarantees.length})
              </TabsTrigger>
              <TabsTrigger value="requests">
                Requests ({requests.length})
              </TabsTrigger>
            </TabsList>
            <TabsContent value="guarantees">
              <TableCard
                className={BG_LIST}
                title="Issued BGs"
                count={shownGuarantees.length}
                total={guarantees.length}
                noun="BG"
                toolbar={toolbar}
                footer={
                  high > 0 ? (
                    <span className="inline-flex items-center gap-2">
                      <span
                        aria-hidden="true"
                        className="h-3 w-3 rounded-sm border border-amber-300 bg-amber-50"
                      />
                      {formatBgCurrency(high, settings.baseCurrency)} and more
                    </span>
                  ) : undefined
                }
              >
                <DataList
                  frameless
                  dense
                  rows={shownGuarantees}
                  columns={guaranteeColumns}
                  rowClassName={(bg) =>
                    high > 0 && bgBaseAmount(bg) >= high
                      ? "bg-amber-50"
                      : undefined
                  }
                  cardHref={(bg) => `/bank-guarantee/${bg.id}`}
                  empty={
                    <p className="p-8 text-center text-sm text-muted-foreground">
                      {guarantees.length
                        ? "No BGs match."
                        : "No BG in the register yet."}
                    </p>
                  }
                />
              </TableCard>
            </TabsContent>
            <TabsContent value="requests">{requestList}</TabsContent>
          </Tabs>
        </>
      )}
    </div>
  );
}
