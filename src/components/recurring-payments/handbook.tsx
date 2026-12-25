'use client';

import { useMemo, useState } from 'react';
import Link from 'next/link';
import { BookOpen } from 'lucide-react';
import { SearchInput } from '@/components/shared/filter-bar';
import { PageHeader, SectionHeader } from '@/components/shared/page-header';
import { StatusBadge } from '@/components/shared/status-badge';
import { Card } from '@/components/ui/card';
import { useAuthorization } from '@/hooks/useAuthorization';
import { cn } from '@/lib/utils';
import { handbookSections, type HandbookEntry, type HandbookSection } from './handbook-content';
import { RpEmpty } from './rp-ui';
import { useRpSettings, useWorkflowSteps } from './use-rp-data';

/** Sections cut down to the entries that hold every word searched for; a section's or group's own name counts. */
function search(sections: HandbookSection[], text: string): HandbookSection[] {
  const words = text.toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return sections;
  return sections
    .map((section) => ({
      ...section,
      groups: section.groups
        .map((group) => ({
          ...group,
          entries: group.entries.filter((entry) => {
            const whole = [section.title, group.name, entry.title, entry.text, entry.who].filter(Boolean).join(' ').toLowerCase();
            return words.every((word) => whole.includes(word));
          }),
        }))
        .filter((group) => group.entries.length > 0),
    }))
    .filter((section) => section.groups.length > 0);
}

const entriesIn = (sections: HandbookSection[]) => sections.reduce((sum, section) => sum + section.groups.reduce((total, group) => total + group.entries.length, 0), 0);

export default function RecurringPaymentsHandbook() {
  const { can } = useAuthorization();
  const { settings } = useRpSettings();
  const steps = useWorkflowSteps();
  const [query, setQuery] = useState('');
  const sections = useMemo(() => handbookSections(settings, steps), [settings, steps]);
  const found = useMemo(() => search(sections, query), [sections, query]);
  const count = entriesIn(found);
  const canOpen = (entry: HandbookEntry) => Boolean(entry.href) && (!entry.resource || can(entry.action ?? 'View', `Recurring Payments.${entry.resource}`));

  return (
    <div className="space-y-4">
      <PageHeader icon={BookOpen} title="Handbook" breadcrumbs={[{ label: 'Recurring Payments', href: '/recurring-payments' }]} />

      <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-[13rem_minmax(0,1fr)]">
        <Card className="min-w-0 p-3 print:hidden lg:sticky lg:top-[calc(var(--app-header-offset,4rem)_+_1rem)]">
          <SearchInput value={query} onChange={setQuery} placeholder="Search the handbook" />
          <p className="mt-2 px-1 text-xs text-muted-foreground" aria-live="polite">
            {query.trim() ? `${count} ${count === 1 ? 'entry' : 'entries'} found` : 'Contents'}
          </p>
          <nav aria-label="Handbook contents" className="mt-1 grid grid-cols-2 gap-x-2 sm:grid-cols-3 lg:grid-cols-1">
            {found.map((section) => (
              <a key={section.id} href={`#handbook-${section.id}`} className="flex min-w-0 items-center gap-2 rounded-md px-1 py-1.5 text-[13px] font-medium text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
                <section.icon className="h-4 w-4 shrink-0" aria-hidden="true" />
                <span className="min-w-0 truncate" title={section.title}>{section.title}</span>
              </a>
            ))}
          </nav>
        </Card>

        <div className="min-w-0 space-y-4">
          {found.map((section) => (
            <Card key={section.id} id={`handbook-${section.id}`} className="min-w-0 scroll-mt-24 p-4 sm:p-5">
              <SectionHeader title={section.title} icon={section.icon} />
              <div className="space-y-5">
                {section.groups.map((group) => (
                  <div key={group.name ?? section.id}>
                    {group.name && <h3 className="mb-1 text-xs font-semibold uppercase tracking-wide text-muted-foreground">{group.name}</h3>}
                    {section.numbered && !query.trim() ? (
                      <ol className="divide-y">
                        {group.entries.map((entry, index) => (
                          <li key={`${index}-${entry.title}`} className="flex gap-3 py-3 first:pt-1 last:pb-0">
                            <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-muted text-xs font-semibold tabular-nums" aria-hidden="true">{index + 1}</span>
                            <EntryText entry={entry} stacked />
                          </li>
                        ))}
                      </ol>
                    ) : (
                      <ul className="divide-y">
                        {group.entries.map((entry, index) => (
                          <li key={`${index}-${entry.title}`} className="py-2.5 first:pt-1 last:pb-0">
                            <EntryText entry={entry} href={canOpen(entry) ? entry.href : undefined} stacked={section.id === 'questions'} />
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                ))}
              </div>
            </Card>
          ))}
          {!found.length && <RpEmpty className="min-h-56">Nothing in the handbook matches “{query.trim()}”. Try one word, such as reminder or approval.</RpEmpty>}
        </div>
      </div>
    </div>
  );
}

/** A name and what it means: side by side from `md`, or one above the other when `stacked`. */
function EntryText({ entry, href, stacked = false }: { entry: HandbookEntry; href?: string; stacked?: boolean }) {
  return (
    <div className={cn('grid min-w-0 flex-1 grid-cols-1 gap-x-4 gap-y-1 text-sm', !stacked && 'md:grid-cols-[13rem_minmax(0,1fr)]')}>
      <div className="min-w-0">
        {entry.status ? (
          <StatusBadge status={entry.title} />
        ) : href ? (
          <Link href={href} className="font-semibold text-foreground underline decoration-border underline-offset-4 hover:decoration-foreground">
            {entry.title}
          </Link>
        ) : (
          <span className="font-semibold text-foreground">{entry.title}</span>
        )}
        {entry.who && <span className={cn('text-xs text-muted-foreground', stacked ? 'ml-2' : 'block')}>{entry.who}</span>}
      </div>
      <p className="min-w-0 leading-relaxed text-muted-foreground">{entry.text}</p>
    </div>
  );
}
