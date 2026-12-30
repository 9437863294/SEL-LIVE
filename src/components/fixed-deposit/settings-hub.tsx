"use client";

/** FD Settings: a card for each thing that can be set, and the page behind it. */

import Link from "next/link";
import {
  BellRing,
  ChevronRight,
  ClipboardCheck,
  Database,
  FileText,
  SlidersHorizontal,
  Tags,
  type LucideIcon,
} from "lucide-react";
import {
  BGDenied,
  BGLoading,
  BGNotice,
} from "@/components/bank-guarantee/bg-kit";
import { useFD } from "@/components/fixed-deposit/fd-kit";
import {
  ApprovalSettings,
  DataControlSettings,
  DocumentSettings,
  FieldControlSettings,
  ListSettings,
  ReminderSettings,
} from "@/components/fixed-deposit/settings-pages";
import { PageHeader } from "@/components/shared/page-header";
import { StatusBadge } from "@/components/shared/status-badge";
import { Card } from "@/components/ui/card";
import type { FDSettings } from "@/lib/fixed-deposit-config";

const ITEMS: Array<{
  section: string;
  title: string;
  about: string;
  icon: LucideIcon;
  page: () => React.ReactNode;
  /** How it stands now, when one word says it. */
  now?: (settings: FDSettings) => string;
}> = [
  {
    section: "approval",
    title: "Approval",
    about: "On or off, for what, the stages, and who approves",
    icon: ClipboardCheck,
    page: () => <ApprovalSettings />,
    now: (settings) => (settings.approvalRequired ? "On" : "Off"),
  },
  {
    section: "field-control",
    title: "Field Control",
    about: "Show, require or rename fields, and choose register columns",
    icon: SlidersHorizontal,
    page: () => <FieldControlSettings />,
  },
  {
    section: "data-control",
    title: "Data Control",
    about: "Dates, checks, editing and deleting, numbering and notices",
    icon: Database,
    page: () => <DataControlSettings />,
  },
  {
    section: "documents",
    title: "Documents",
    about: "What each step asks for",
    icon: FileText,
    page: () => <DocumentSettings />,
  },
  {
    section: "lists",
    title: "Lists",
    about: "FD types, purposes, sources of funds, currencies",
    icon: Tags,
    page: () => <ListSettings />,
  },
  {
    section: "reminders",
    title: "Reminders",
    about: "When, and who is told",
    icon: BellRing,
    page: () => <ReminderSettings />,
    now: (settings) => (settings.reminders.enabled ? "On" : "Off"),
  },
];

export default function FDSettingsHub({ section }: { section?: string }) {
  const { may, settings, waiting } = useFD();
  if (waiting) return <BGLoading />;
  if (!may("View", "Settings")) return <BGDenied what="see FD settings" />;
  const chosen = ITEMS.find((item) => item.section === section);
  if (chosen) return chosen.page();
  return (
    <div className="space-y-5">
      <PageHeader title="FD Settings" />
      {section && <BGNotice>There is no such settings page.</BGNotice>}
      <ul className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3">
        {ITEMS.map(({ section: to, title, about, icon: Icon, now }) => {
          const state = now?.(settings);
          return (
            <li key={to}>
              <Link
                href={`/fixed-deposit/settings/${to}`}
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
                    <StatusBadge tone={state === "On" ? "success" : "neutral"}>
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
    </div>
  );
}
