"use client";

/**
 * The columns of each register, one value to a column. A field the settings hide has none. On a phone
 * a row is a card: the title with its number, the status and the level at its corner, and the four
 * facts somebody looks for; the rest is on the record.
 */

import Link from "next/link";
import {
  ControlStatusBadge,
  DueBadge,
  GradeBadge,
  RiskBandChip,
  formatDay,
} from "@/components/project-management/controls/controls-ui";
import type { PmListColumn } from "@/components/project-management/pm-shell";
import { formatINR } from "@/lib/bill-tracking/money";
import {
  CONTROL_REGISTERS,
  milestoneSlipDays,
  riskScore,
  type ControlRecord,
  type ControlRegisterKey,
  type ControlsSettings,
} from "@/lib/project-management-controls";
import { controlGrade, slipWords, type ControlScope } from "@/lib/project-management-controls-register";
import { cn } from "@/lib/utils";

type Column = PmListColumn<ControlRecord>;

/** What the title column is called: the thing each row is. */
const TITLE_HEADERS: Readonly<Record<ControlRegisterKey, string>> = {
  risks: "Risk",
  issues: "Issue",
  ncr: "Non-conformance",
  safety: "Event",
  milestones: "Milestone",
};

const NOWRAP = "whitespace-nowrap";

/**
 * A register is read on a laptop first. What only adds detail to a row waits for a screen that has
 * room for it; until then it is on the record itself and in the Excel file.
 */
const FROM_WIDTH = {
  1440: "hidden min-[1440px]:table-cell",
  1536: "hidden 2xl:table-cell",
  1720: "hidden min-[1720px]:table-cell",
  1900: "hidden min-[1900px]:table-cell",
} as const;

const from = (width: keyof typeof FROM_WIDTH, column: Column | false): Column | false =>
  column && { ...column, className: cn(column.className, FROM_WIDTH[width]) };
const Blank = () => <span className="text-muted-foreground">—</span>;

/** A long name keeps to one line in the table and is whole on hover. */
function Text({ value }: { value: unknown }) {
  const text = String(value ?? "").trim();
  return text ? (
    <span className="block truncate sm:max-w-[11rem]" title={text}>
      {text}
    </span>
  ) : (
    <Blank />
  );
}

/** A link on a desktop, so it can be reached by Tab and opened in a new tab; on a phone the card is the button. */
function TitleCell({ record, href, onOpen }: { record: ControlRecord; href: string; onOpen: (id: string) => void }) {
  const title = String(record.values.title ?? "") || record.number;
  return (
    <>
      <span className="mb-0.5 block text-[11px] font-bold tabular-nums text-violet-600 sm:hidden">{record.number}</span>
      <span className="sm:hidden">{title}</span>
      <Link
        href={href}
        prefetch={false}
        title={title}
        // The row opens the record as well; a click for a new tab must open only that.
        onClick={(event) => event.stopPropagation()}
        onNavigate={(event) => {
          event.preventDefault();
          onOpen(record.id);
        }}
        className="hidden rounded-sm font-semibold text-foreground [overflow-wrap:anywhere] hover:text-violet-700 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:line-clamp-2"
      >
        {title}
      </Link>
    </>
  );
}

export function registerColumns({
  register,
  scope,
  settings,
  today,
  hrefFor,
  onOpen,
}: {
  register: ControlRegisterKey;
  /** Which records are listed: an open one was never achieved, and a closed one is no longer due. */
  scope: ControlScope;
  settings: ControlsSettings;
  today: string;
  hrefFor: (id: string) => string;
  onOpen: (id: string) => void;
}): Column[] {
  const { fields, dueField } = CONTROL_REGISTERS[register];
  const modes = settings.registers[register].fieldModes;
  const isShown = (key: string) => modes[key] !== "hidden";
  const labelOf = (key: string) => fields.find((field) => field.key === key)?.label ?? key;

  const text = (key: string, mobile: Column["mobile"] = "omit", header = labelOf(key)): Column | false =>
    isShown(key) && { header, cell: (record) => <Text value={record.values[key]} />, mobile };
  const date = (key: string, mobile: Column["mobile"] = "omit", header = labelOf(key)): Column | false =>
    isShown(key) && {
      header,
      cell: (record) => <span className="tabular-nums">{formatDay(record.values[key])}</span>,
      className: NOWRAP,
      mobile,
    };

  const number: Column = {
    header: "No.",
    cell: (record) => <span className="font-semibold tabular-nums">{record.number}</span>,
    className: NOWRAP,
    mobile: "omit",
  };
  const title: Column = {
    header: TITLE_HEADERS[register],
    cell: (record) => <TitleCell record={record} href={hrefFor(record.id)} onOpen={onOpen} />,
    className: "sm:min-w-[12rem] sm:max-w-[24rem]",
    mobile: "title",
  };
  const status: Column = {
    header: "Status",
    cell: (record) => <ControlStatusBadge status={record.status} />,
    className: NOWRAP,
    mobile: "aside",
  };
  const grade = (header: string): Column => ({
    header,
    cell: (record) => {
      const value = controlGrade(record);
      return value ? <GradeBadge grade={value} /> : <Blank />;
    },
    className: NOWRAP,
    mobile: "aside",
  });
  const due: Column | false = scope !== "closed" && isShown(dueField) && {
    header: "Due",
    cell: (record) => <DueBadge record={record} today={today} dueSoonDays={settings.dueSoonDays} />,
    className: NOWRAP,
  };
  const owner = text("owner", "detail", "Responsible");

  // What somebody scans for first stands first: a table wider than the screen hides its right end.
  const sets: Record<ControlRegisterKey, Array<Column | false>> = {
    risks: [
      number,
      title,
      {
        header: "Score",
        align: "right",
        cell: (record) => <span className="font-bold tabular-nums">{riskScore(record) ?? "—"}</span>,
        mobile: "omit",
      },
      {
        header: "Risk level",
        cell: (record) => {
          const score = riskScore(record);
          if (score === null) return <Blank />;
          return (
            <>
              <RiskBandChip score={score} withScore className="sm:hidden" />
              <RiskBandChip score={score} className="hidden sm:inline-flex" />
            </>
          );
        },
        className: NOWRAP,
        mobile: "aside",
      },
      status,
      due,
      owner,
      from(1720, date("dueDate", "detail")),
      isShown("costExposure") && {
        header: "Cost exposure",
        align: "right",
        cell: (record) =>
          typeof record.values.costExposure === "number" ? (
            <span className="tabular-nums">{formatINR(record.values.costExposure)}</span>
          ) : (
            <Blank />
          ),
        className: NOWRAP,
        mobile: "omit",
      },
      from(1440, text("category", "detail")),
      from(1720, text("response")),
    ],
    issues: [
      number,
      title,
      grade("Priority"),
      status,
      due,
      owner,
      from(1720, date("dueDate", "detail")),
      text("category"),
      text("location", "detail"),
      from(1720, date("raisedOn")),
    ],
    ncr: [
      number,
      title,
      grade("Severity"),
      status,
      due,
      owner,
      from(1900, date("dueDate", "detail")),
      from(1440, text("category")),
      text("location", "detail"),
      from(1720, text("contractor", "omit", "Contractor")),
      from(1720, date("raisedOn")),
    ],
    safety: [
      number,
      title,
      grade("Type"),
      status,
      date("eventDate", "detail"),
      due,
      owner,
      from(1900, date("dueDate")),
      from(1720, text("category")),
      from(1536, text("location", "detail")),
      from(1440, isShown("lostDays") && {
        header: "Days lost",
        align: "right",
        cell: (record) =>
          typeof record.values.lostDays === "number" ? (
            <span className="tabular-nums">{record.values.lostDays.toLocaleString("en-IN")}</span>
          ) : (
            <Blank />
          ),
        className: NOWRAP,
        mobile: "omit",
      }),
    ],
    milestones: [
      number,
      title,
      status,
      due,
      date("baselineDate", "detail", "Baseline"),
      date("forecastDate", "detail", "Forecast"),
      scope !== "open" && date("actualDate", "omit"),
      {
        header: "Slip",
        cell: (record) => {
          const slip = milestoneSlipDays(record);
          if (slip === null) return <Blank />;
          return <span className={cn("tabular-nums", slip > 0 && "font-semibold text-rose-700")}>{slipWords(slip)}</span>;
        },
        className: NOWRAP,
      },
      text("owner", "omit", "Responsible"),
      from(scope === "all" ? 1536 : 1440, text("category")),
    ],
  };
  return sets[register].filter((column): column is Column => column !== false);
}
