"use client";

/** BG Settings: a card for each thing that can be set, and the page behind it. */

import Link from "next/link";
import {
  BellRing,
  ChevronRight,
  ClipboardCheck,
  Database,
  FileText,
  Landmark,
  ScrollText,
  SlidersHorizontal,
  Tags,
  UserRound,
  type LucideIcon,
} from "lucide-react";
import {
  BGDenied,
  BGLoading,
  BGNotice,
  useBG,
} from "@/components/bank-guarantee/bg-kit";
import BGMasterSettings, {
  type Master,
} from "@/components/bank-guarantee/settings-masters";
import {
  DataControlSettings,
  FieldControlSettings,
} from "@/components/bank-guarantee/settings-control";
import {
  ApprovalSettings,
  DocumentSettings,
  ListSettings,
  ReminderSettings,
} from "@/components/bank-guarantee/settings-pages";
import { PageHeader, SectionHeader } from "@/components/shared/page-header";
import { StatusBadge } from "@/components/shared/status-badge";
import { Card } from "@/components/ui/card";
import { namesNobody, type BGSettings } from "@/lib/bank-guarantee-config";

interface Item {
  section: string;
  title: string;
  about: string;
  icon: LucideIcon;
  /** How it stands now, when one word says it. */
  now?: (settings: BGSettings) => string;
}
const GROUPS: Array<{ title: string; items: Item[] }> = [
  {
    title: "How the module works",
    items: [
      {
        section: "approval",
        title: "Approval",
        about: "On or off, the stages, and who approves",
        icon: ClipboardCheck,
        now: (settings) => (settings.approvalRequired ? "On" : "Off"),
      },
      {
        section: "field-control",
        title: "Field Control",
        about: "Show, require or rename fields, and choose register columns",
        icon: SlidersHorizontal,
      },
      {
        section: "data-control",
        title: "Data Control",
        about: "Dates, editing and deleting, entry rules, checks and notices",
        icon: Database,
      },
      {
        section: "documents",
        title: "Documents",
        about: "What each step asks for",
        icon: FileText,
      },
      {
        section: "lists",
        title: "Lists",
        about: "Purposes, currencies, who holds originals",
        icon: Tags,
      },
      {
        section: "reminders",
        title: "Reminders",
        about: "When, and who is told",
        icon: BellRing,
        now: (settings) =>
          !settings.reminders.enabled
            ? "Off"
            : namesNobody(settings.reminders.tell)
              ? "Nobody named"
              : "On",
      },
    ],
  },
  {
    title: "Records the forms choose from",
    items: [
      {
        section: "limits",
        title: "Bank Limits",
        about: "BG and LC limits of each bank account",
        icon: Landmark,
      },
      {
        section: "beneficiaries",
        title: "Beneficiaries",
        about: "Who guarantees are given to",
        icon: UserRound,
      },
      {
        section: "contracts",
        title: "Contracts & Tenders",
        about: "Contract values and the BG they need",
        icon: ScrollText,
      },
    ],
  },
];
const PAGES: Record<string, () => React.ReactNode> = {
  approval: () => <ApprovalSettings />,
  "field-control": () => <FieldControlSettings />,
  "data-control": () => <DataControlSettings />,
  documents: () => <DocumentSettings />,
  lists: () => <ListSettings />,
  reminders: () => <ReminderSettings />,
  ...Object.fromEntries(
    (["limits", "beneficiaries", "contracts"] as Master[]).map((master) => [
      master,
      () => <BGMasterSettings master={master} />,
    ]),
  ),
};

export default function BGSettingsHub({ section }: { section?: string }) {
  const { may, settings, waiting } = useBG();
  if (waiting) return <BGLoading />;
  if (!may("View", "Settings")) return <BGDenied what="see BG settings" />;
  if (section && PAGES[section]) return PAGES[section]();
  return (
    <div className="space-y-5">
      <PageHeader title="BG Settings" />
      {section && <BGNotice>There is no such settings page.</BGNotice>}
      {GROUPS.map((group) => (
        <section key={group.title}>
          <SectionHeader title={group.title} />
          <ul className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3">
            {group.items.map(({ section: to, title, about, icon: Icon, now }) => {
              const state = now?.(settings);
              return (
                <li key={to}>
                  <Link
                    href={`/bank-guarantee/settings/${to}`}
                    className="block h-full rounded-xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  >
                    <Card className="flex h-full items-center gap-3 p-4 transition-colors hover:border-indigo-300">
                      <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-indigo-50 text-indigo-700">
                        <Icon className="h-5 w-5" aria-hidden="true" />
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="block font-semibold">{title}</span>
                        <span className="block text-xs text-muted-foreground">
                          {about}
                        </span>
                      </span>
                      {state && (
                        <StatusBadge
                          tone={
                            state === "On"
                              ? "success"
                              : state === "Off"
                                ? "neutral"
                                : "warning"
                          }
                        >
                          {state}
                        </StatusBadge>
                      )}
                      <ChevronRight
                        className="h-4 w-4 shrink-0 text-muted-foreground"
                        aria-hidden="true"
                      />
                    </Card>
                  </Link>
                </li>
              );
            })}
          </ul>
        </section>
      ))}
    </div>
  );
}
