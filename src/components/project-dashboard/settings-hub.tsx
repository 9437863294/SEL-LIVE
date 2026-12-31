'use client';

/** Project Dashboard › Settings: a card for each thing that can be set, and the page behind it. */

import { useState } from 'react';
import Link from 'next/link';
import { ChevronRight, Database, Percent, SlidersHorizontal, type LucideIcon } from 'lucide-react';

import { BGDenied, BGLoading, BGNotice } from '@/components/bank-guarantee/bg-kit';
import { BtError } from '@/components/bill-tracking/bt-ui';
import { PageHeader } from '@/components/shared/page-header';
import { StatusBadge } from '@/components/shared/status-badge';
import { Card } from '@/components/ui/card';
import type { RoiSettings } from '@/lib/project-dashboard/roi-settings';

import { useProjectChoices, useRoiSettings } from './api';
import { DataControlSettings, FieldControlSettings, InterestSettings, type SettingsPageProps } from './settings-pages';

const ITEMS: { section: string; title: string; about: string; icon: LucideIcon; Page: (props: SettingsPageProps) => React.ReactNode; now?: (settings: RoiSettings) => string }[] = [
  { section: 'interest', title: 'Interest', about: 'The rate on CC money; by the day, week or month; and ROI on all spending or on cash flow', icon: Percent, Page: InterestSettings, now: (settings) => (settings.rules.charge ? 'On' : 'Off') },
  { section: 'data-control', title: 'Data Control', about: 'What counts as paid from CC, and what pays it back', icon: Database, Page: DataControlSettings },
  { section: 'field-control', title: 'Field Control', about: 'The figures and columns of the ROI page: shown, named and in what order', icon: SlidersHorizontal, Page: FieldControlSettings },
];

function Body({ section }: { section?: string }) {
  const { data, error, refused, loading, version, reload, save } = useRoiSettings();
  const projects = useProjectChoices();
  const [target, setTarget] = useState<string | null>(null);
  if (refused) return <BGDenied what="see the Project Dashboard settings" />;
  if (error) return <BtError message={error} onRetry={reload} />;
  if (loading || !data) return <BGLoading />;
  const chosen = ITEMS.find((item) => item.section === section);
  // Saved, the page starts again from what is stored.
  if (chosen) return <chosen.Page key={`${chosen.section}|${version}`} answer={data} projects={projects.data ?? []} target={target} onTarget={setTarget} save={save} />;
  const own = Object.keys(data.settings.own).length;
  return (
    <div className="space-y-5">
      <PageHeader title="Project Dashboard Settings" backHref="/project-dashboard" backLabel="Back to Project Dashboard" />
      {section ? <BGNotice>There is no such settings page.</BGNotice> : null}
      <ul className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3">
        {ITEMS.map(({ section: to, title, about, icon: Icon, now }) => {
          const state = now?.(data.settings);
          return (
            <li key={to}>
              <Link href={`/project-dashboard/settings/${to}`} className="block h-full rounded-xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
                <Card className="flex h-full items-center gap-3 p-4 transition-colors hover:border-indigo-300">
                  <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-indigo-50 text-indigo-700">
                    <Icon className="h-5 w-5" aria-hidden="true" />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block font-semibold">{title}</span>
                    <span className="block text-xs text-muted-foreground">
                      {about}
                      {to === 'interest' && own ? `. ${own} ${own === 1 ? 'project has' : 'projects have'} rules of their own` : ''}
                    </span>
                  </span>
                  {state ? <StatusBadge tone={state === 'On' ? 'success' : 'neutral'}>{state}</StatusBadge> : null}
                  <ChevronRight className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />
                </Card>
              </Link>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

export default function RoiSettingsHub({ section }: { section?: string }) {
  return (
    <main className="w-full px-2 py-4 sm:px-3 md:px-4">
      <Body section={section} />
    </main>
  );
}
