'use client';

import { useMemo, useState, type ReactNode } from 'react';
import { Check, CheckCheck, Copy, Download, MonitorSmartphone, Package, Pencil, Plus, ScrollText } from 'lucide-react';

import { ChangeTable } from '@/components/application-update-status/change-table';
import { HrAccessDenied, HrDataList, HrLoader, type HrListColumn } from '@/components/hr/hr-ui';
import { Figure, FigureStrip } from '@/components/server-monitoring/figures';
import { ConfirmDialog } from '@/components/shared/confirm-dialog';
import { FilterBar } from '@/components/shared/filter-bar';
import { FormDialog } from '@/components/shared/form-dialog';
import { InfoTip } from '@/components/shared/info-tip';
import { humanizeField } from '@/components/shared/record-history';
import { StatusBadge } from '@/components/shared/status-badge';
import { TableCard } from '@/components/shared/table-card';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Textarea } from '@/components/ui/textarea';
import { useCompanyProfile } from '@/hooks/use-company-profile';
import { useToast } from '@/hooks/use-toast';
import { hasPermission } from '@/lib/access-control';
import {
  APP_CATEGORIES,
  WINDOWS_AGENT_RESOURCES,
  canCategoriseApplications,
  canExport,
  canManageVersions,
  canViewAudit,
  canViewDevices,
  compareVersions,
  type AgentUpdateRing,
  type AppCategory,
  type WindowsAgentVersion,
  type WindowsAppCatalogEntry,
  type WindowsAuditAction,
  type WindowsAuditLog,
} from '@/lib/windows-agent';
import {
  fetchAgentVersions,
  fetchAppCatalog,
  fetchAuditLogs,
  fetchDevices,
  publishAgentVersion,
  setAppCategory,
  updateAgentVersion,
  withdrawAgentVersion,
} from '@/lib/windows-agent-service';
import { cn } from '@/lib/utils';
import { EXCEL_TIME, excelTime, exportRegister } from './export';
import { PeriodFilter, addDays, usePeriod } from './filters';
import { explainFailure, useWindowsAgent, useWindowsAgentAction, useWindowsAgentQuery } from './hooks';
import { AgentHeader, CategoryBadge, DateTime, EmptyRows, LoadFailed, Notice, Value, categoryLabel, dayLabel } from './ui';

/* ════════════════════════════════════════════════════════════════════════════════════════════
 * Application catalogue (§22)
 * ════════════════════════════════════════════════════════════════════════════════════════════ */

const sourceOf = (entry: WindowsAppCatalogEntry): string =>
  entry.autoDiscovered ? 'Needs review' : entry.isBuiltIn ? 'Built in' : 'Set by an administrator';

export function ApplicationCatalogPage({ needsReview = false }: { needsReview?: boolean }) {
  const { viewer, actor, loading } = useWindowsAgent();
  const { run, pending } = useWindowsAgentAction();
  const [search, setSearch] = useState('');
  const [category, setCategory] = useState<string>('all');
  const [source, setSource] = useState<string>(needsReview ? 'review' : 'all');
  const [ticked, setTicked] = useState<ReadonlySet<string>>(() => new Set());
  const [renaming, setRenaming] = useState<WindowsAppCatalogEntry | null>(null);

  const allowed = hasPermission(viewer.permissions, WINDOWS_AGENT_RESOURCES.applications, 'View');
  const canEdit = canCategoriseApplications(viewer);

  const catalog = useWindowsAgentQuery('Loading the application catalogue', fetchAppCatalog, [], {
    enabled: allowed && !loading,
  });

  const rows = useMemo(() => {
    const needle = search.trim().toLowerCase();
    return (catalog.data ?? [])
      .filter((entry) => category === 'all' || entry.category === category)
      .filter((entry) => source === 'all' || entry.autoDiscovered)
      .filter((entry) => !needle || entry.displayName.toLowerCase().includes(needle) || entry.id.includes(needle))
      // Anything auto-discovered first: those are what somebody actually needs to look at.
      .sort((left, right) => Number(right.autoDiscovered) - Number(left.autoDiscovered) || left.displayName.localeCompare(right.displayName));
  }, [catalog.data, search, category, source]);

  if (loading) return <HrLoader label="Loading applications" />;
  if (!allowed) return <HrAccessDenied what="the application catalogue" />;

  const all = catalog.data ?? [];
  const unreviewed = all.filter((entry) => entry.autoDiscovered).length;
  const chosen = all.filter((entry) => ticked.has(entry.id));

  const tick = (id: string) =>
    setTicked((current) => {
      const next = new Set(current);
      if (!next.delete(id)) next.add(id);
      return next;
    });

  /** Ten at a time: a hundred ticked programs would otherwise open two hundred writes at once. */
  const applyToChosen = async (label: string, categoryOf: (entry: WindowsAppCatalogEntry) => AppCategory) => {
    const ok = await run(label, async () => {
      for (let index = 0; index < chosen.length; index += 10) {
        await Promise.all(chosen.slice(index, index + 10).map((entry) => setAppCategory(actor, entry, categoryOf(entry))));
      }
    });
    if (ok) setTicked(new Set());
    catalog.refresh();
  };
  const programs = (count: number) => `${count} ${count === 1 ? 'program' : 'programs'}`;

  const columns: HrListColumn<WindowsAppCatalogEntry>[] = [
    ...(canEdit
      ? [
          {
            header: 'Tick',
            className: 'w-12',
            mobile: 'aside' as const,
            cell: (row: WindowsAppCatalogEntry) => (
              <Checkbox checked={ticked.has(row.id)} onCheckedChange={() => tick(row.id)} aria-label={`Tick ${row.displayName}`} className="h-5 w-5 sm:h-4 sm:w-4" />
            ),
          },
        ]
      : []),
    { header: 'Program', mobile: 'title', cell: (row) => <span className="font-medium">{row.displayName}</span> },
    { header: 'Process', mobile: 'detail', cell: (row) => <span className="font-mono text-xs text-muted-foreground">{row.id}</span> },
    {
      header: 'Source',
      mobile: 'detail',
      cell: (row) => (row.autoDiscovered ? <StatusBadge status="Needs review" /> : <span className="text-muted-foreground">{sourceOf(row)}</span>),
    },
    { header: 'Last seen', className: 'hidden lg:table-cell', mobile: 'detail', cell: (row) => <DateTime value={row.lastSeenAt} /> },
    {
      header: 'Category',
      mobile: canEdit ? 'footer' : 'detail',
      cell: (row) =>
        canEdit ? (
          <Select
            value={row.category}
            disabled={pending}
            onValueChange={async (value) => {
              await run(`${row.displayName} is now ${categoryLabel(value as AppCategory)}`, () => setAppCategory(actor, row, value as AppCategory));
              catalog.refresh();
            }}
          >
            <SelectTrigger className="h-9 w-full text-left sm:h-8 sm:w-44" aria-label={`Category of ${row.displayName}`}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {APP_CATEGORIES.map((entry) => (
                <SelectItem key={entry} value={entry}>
                  {categoryLabel(entry)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        ) : (
          <CategoryBadge category={row.category} />
        ),
    },
    ...(canEdit
      ? [
          {
            header: 'Actions',
            align: 'right' as const,
            mobile: 'footer' as const,
            cell: (row: WindowsAppCatalogEntry) => (
              <span className="flex justify-end gap-1.5">
                {row.autoDiscovered ? (
                  <Button
                    size="sm"
                    variant="outline"
                    className="h-8"
                    disabled={pending}
                    title="The category is right as it is"
                    onClick={async () => {
                      await run(`${row.displayName} is reviewed`, () => setAppCategory(actor, row, row.category));
                      catalog.refresh();
                    }}
                  >
                    <Check className="mr-1.5 h-3.5 w-3.5" aria-hidden />
                    Reviewed
                  </Button>
                ) : null}
                <Button size="sm" variant="ghost" className="h-8" disabled={pending} onClick={() => setRenaming(row)}>
                  <Pencil className="mr-1.5 h-3.5 w-3.5" aria-hidden />
                  Rename
                </Button>
              </span>
            ),
          },
        ]
      : []),
  ];

  const exportExcel = () =>
    run('The Excel file is ready', () =>
      exportRegister({
        file: 'windows-agent-applications',
        title: 'Application catalogue',
        columns: [
          { header: 'Program', key: 'program', width: 34 },
          { header: 'Process', key: 'process', width: 28 },
          { header: 'Category', key: 'category', width: 18 },
          { header: 'Source', key: 'source', width: 24 },
          { header: 'First seen', key: 'firstSeen', width: 20, numFmt: EXCEL_TIME },
          { header: 'Last seen', key: 'lastSeen', width: 20, numFmt: EXCEL_TIME },
        ],
        rows: rows.map((row) => ({
          program: row.displayName,
          process: row.id,
          category: categoryLabel(row.category),
          source: sourceOf(row),
          firstSeen: excelTime(row.firstSeenAt),
          lastSeen: excelTime(row.lastSeenAt),
        })),
        covers: {
          Category: category === 'all' ? 'All' : categoryLabel(category as AppCategory),
          Shown: source === 'all' ? 'Every program' : 'Needs review only',
          Search: search.trim() || 'None',
        },
        madeBy: viewer.userName,
      }),
    );

  return (
    <div className="space-y-5">
      <AgentHeader title="Applications" icon={MonitorSmartphone} />

      {unreviewed > 0 ? (
        <Notice
          title={`${programs(unreviewed)} ${unreviewed === 1 ? 'needs' : 'need'} review`}
          action={
            source === 'all' ? (
              <Button type="button" size="sm" variant="outline" onClick={() => setSource('review')}>
                Show {unreviewed === 1 ? 'it' : 'them'}
              </Button>
            ) : null
          }
        >
          They were found on people’s computers and carry the category the software guessed. Reports use that until somebody confirms or changes it.
        </Notice>
      ) : null}

      <TableCard
        title="Programs"
        description="Every program the agents have seen in use. The category decides where its time is counted in the reports. It describes the software, never the person using it."
        descriptionAs="info"
        count={catalog.data ? rows.length : undefined}
        total={catalog.data ? all.length : undefined}
        noun="program"
        toolbar={
          <div className="space-y-2.5">
            <FilterBar
              search={{ value: search, onChange: setSearch, placeholder: 'Search name or process' }}
              activeCount={(category === 'all' ? 0 : 1) + (source === 'all' ? 0 : 1)}
              onClear={() => {
                setSearch('');
                setCategory('all');
                setSource('all');
              }}
              actions={
                canExport(viewer, WINDOWS_AGENT_RESOURCES.applications) ? (
                  <Button variant="outline" size="sm" onClick={exportExcel} disabled={!rows.length || pending}>
                    <Download className="mr-2 h-4 w-4" aria-hidden />
                    Export
                  </Button>
                ) : null
              }
            >
              <Select value={category} onValueChange={setCategory}>
                <SelectTrigger aria-label="Category" className="text-left">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All categories</SelectItem>
                  {APP_CATEGORIES.map((entry) => (
                    <SelectItem key={entry} value={entry}>
                      {categoryLabel(entry)}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <Select value={source} onValueChange={setSource}>
                <SelectTrigger aria-label="Reviewed or not" className="text-left">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">Reviewed or not</SelectItem>
                  <SelectItem value="review">Needs review</SelectItem>
                </SelectContent>
              </Select>
            </FilterBar>

            {canEdit && rows.length > 0 ? (
              <div className="flex flex-wrap items-center gap-2 text-xs">
                <Button type="button" size="sm" variant="ghost" className="h-8 px-2" onClick={() => setTicked(new Set([...ticked, ...rows.map((row) => row.id)]))}>
                  Tick all {rows.length} shown
                </Button>
                {chosen.length > 0 ? (
                  <>
                    <span className="font-semibold text-foreground">{chosen.length} ticked</span>
                    <Select
                      value=""
                      disabled={pending}
                      onValueChange={(value) => void applyToChosen(`${programs(chosen.length)} set to ${categoryLabel(value as AppCategory)}`, () => value as AppCategory)}
                    >
                      <SelectTrigger className="h-8 w-44 text-left text-xs" aria-label="Set one category for the ticked programs">
                        <SelectValue placeholder="Set category for all" />
                      </SelectTrigger>
                      <SelectContent>
                        {APP_CATEGORIES.map((entry) => (
                          <SelectItem key={entry} value={entry}>
                            {categoryLabel(entry)}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                    <Button type="button" size="sm" variant="outline" className="h-8" disabled={pending} onClick={() => void applyToChosen(`${programs(chosen.length)} marked as reviewed`, (entry) => entry.category)}>
                      <CheckCheck className="mr-1.5 h-3.5 w-3.5" aria-hidden />
                      Mark as reviewed
                    </Button>
                    <Button type="button" size="sm" variant="ghost" className="h-8 px-2" onClick={() => setTicked(new Set())}>
                      Untick
                    </Button>
                  </>
                ) : null}
              </div>
            ) : null}
          </div>
        }
      >
        {catalog.error ? (
          <LoadFailed error={catalog.error} onRetry={catalog.refresh} className="m-4" />
        ) : catalog.loading ? (
          <HrLoader />
        ) : (
          <HrDataList
            rows={rows}
            columns={columns}
            dense
            frameless
            rowClassName={(row) => (ticked.has(row.id) ? 'bg-primary/5' : undefined)}
            empty={
              all.length === 0 ? (
                <EmptyRows title="No programs recorded yet">The list fills itself as the agents report what people use.</EmptyRows>
              ) : (
                <EmptyRows title={source === 'review' && unreviewed === 0 ? 'Everything is reviewed' : 'No program matches these filters'} />
              )
            }
          />
        )}
      </TableCard>

      {renaming ? (
        <RenameProgramDialog
          entry={renaming}
          onClose={() => setRenaming(null)}
          onSaved={() => {
            setRenaming(null);
            catalog.refresh();
          }}
        />
      ) : null}
    </div>
  );
}

function RenameProgramDialog({ entry, onClose, onSaved }: { entry: WindowsAppCatalogEntry; onClose: () => void; onSaved: () => void }) {
  const { actor } = useWindowsAgent();
  const { run, pending } = useWindowsAgentAction();
  const [name, setName] = useState(entry.displayName);
  const next = name.trim();
  return (
    <FormDialog
      open
      size="sm"
      onOpenChange={(open) => !open && onClose()}
      title="Rename program"
      submitting={pending}
      submitDisabled={!next || next === entry.displayName}
      onSubmit={async () => {
        if (await run(`${entry.displayName} is now called ${next}`, () => setAppCategory(actor, entry, entry.category, next))) onSaved();
      }}
    >
      <div className="space-y-1.5">
        <Label htmlFor="wa-program-name">Name in reports</Label>
        <Input id="wa-program-name" value={name} maxLength={80} autoFocus onChange={(event) => setName(event.target.value)} />
        <p className="text-xs text-muted-foreground">
          Process: <span className="font-mono">{entry.id}</span>
        </p>
      </div>
    </FormDialog>
  );
}

/* ════════════════════════════════════════════════════════════════════════════════════════════
 * Agent versions (§43)
 * ════════════════════════════════════════════════════════════════════════════════════════════ */

/** The rings a build can be released to. A held PC is in none of them. */
const RELEASE_RINGS: { value: AgentUpdateRing; label: string; help: string }[] = [
  { value: 'PILOT', label: 'Pilot', help: 'First to get a new build' },
  { value: 'EARLY', label: 'Early', help: 'Next, once the pilot is settled' },
  { value: 'BROAD', label: 'Broad', help: 'Everybody else' },
];
const ringsInWords = (rings: readonly AgentUpdateRing[] | undefined): string =>
  RELEASE_RINGS.filter((ring) => rings?.includes(ring.value)).map((ring) => ring.label).join(', ');

const VERSION = /^\d+\.\d+\.\d+$/;
const SHA256 = /^[0-9a-f]{64}$/i;
const computers = (count: number) => `${count} ${count === 1 ? 'computer' : 'computers'}`;

export function AgentVersionsPage() {
  const { viewer, actor, loading } = useWindowsAgent();
  const { run, pending } = useWindowsAgentAction();
  const { toast } = useToast();
  const [publishing, setPublishing] = useState(false);
  const [editing, setEditing] = useState<WindowsAgentVersion | null>(null);
  const [withdrawing, setWithdrawing] = useState<WindowsAgentVersion | null>(null);

  const allowed = canManageVersions(viewer) || hasPermission(viewer.permissions, WINDOWS_AGENT_RESOURCES.versions, 'View');
  // The database accepts a change to a build only from Publish, so Withdraw alone cannot act.
  const canPublish = canManageVersions(viewer);
  const canSeeFleet = canViewDevices(viewer);

  const versions = useWindowsAgentQuery('Loading agent versions', fetchAgentVersions, [], { enabled: allowed && !loading });
  const fleet = useWindowsAgentQuery('Loading devices', fetchDevices, [], { enabled: allowed && canSeeFleet && !loading });

  const running = useMemo(() => {
    const byVersion = new Map<string, number>();
    let unknown = 0;
    let total = 0;
    for (const device of fleet.data ?? []) {
      if (device.status === 'RETIRED') continue;
      total += 1;
      if (device.agentVersion) byVersion.set(device.agentVersion, (byVersion.get(device.agentVersion) ?? 0) + 1);
      else unknown += 1;
    }
    return { byVersion, unknown, total };
  }, [fleet.data]);

  if (loading) return <HrLoader label="Loading agent versions" />;
  if (!allowed) return <HrAccessDenied what="agent versions" />;

  const rows = versions.data ?? [];
  const live = rows.filter((version) => version.channel !== 'WITHDRAWN' && !version.withdrawnAt);
  const newest = live.reduce<string | null>((best, version) => (best === null || compareVersions(version.version, best) > 0 ? version.version : best), null);
  const older = newest ? [...running.byVersion].reduce((sum, [version, count]) => (compareVersions(version, newest) < 0 ? sum + count : sum), 0) : 0;
  const current = newest ? [...running.byVersion].reduce((sum, [version, count]) => (compareVersions(version, newest) >= 0 ? sum + count : sum), 0) : 0;
  const published = new Set(rows.map((version) => version.version));
  const unlisted = [...running.byVersion].filter(([version]) => !published.has(version)).sort((left, right) => compareVersions(right[0], left[0]));

  const copyHash = (hash: string) =>
    navigator.clipboard.writeText(hash).then(
      () => toast({ title: 'SHA-256 copied' }),
      () => toast({ variant: 'destructive', title: 'It could not be copied', description: hash }),
    );

  return (
    <div className="space-y-5">
      <AgentHeader
        title="Agent versions"
        icon={Package}
        actions={
          canPublish ? (
            <Button size="sm" onClick={() => setPublishing(true)}>
              <Plus className="mr-2 h-4 w-4" aria-hidden />
              Publish a build
            </Button>
          ) : null
        }
      />

      <Notice title="Computers will not update themselves yet">
        An agent installs a build only if its installer is signed with the company’s code-signing certificate, and no build is signed yet. Until there is a certificate, install new versions by hand.
      </Notice>

      {canSeeFleet && fleet.data ? (
        <FigureStrip label="Versions in use" columns={4}>
          <Figure label="Newest build" value={newest ?? 'None published'} detail={newest ? `Released to ${ringsInWords(live.find((version) => version.version === newest)?.rings) || 'no ring'}` : undefined} />
          <Figure label="On the newest" value={newest ? current : '—'} tone="healthy" detail={`of ${computers(running.total)} in the register`} />
          <Figure label="On an older one" value={newest ? String(older) : '—'} tone={older > 0 ? 'warning' : 'plain'} says="Behind" detail="By the version each last reported" />
          <Figure label="Version not known" value={running.unknown} detail="Enrolled, but never reported" />
        </FigureStrip>
      ) : null}

      <TableCard
        title="Published builds"
        description="A build is offered to the update rings it is released to. Each computer checks 15 minutes after it starts and every 6 hours after that. It compares the installer with the SHA-256 given here before running it."
        descriptionAs="info"
        count={versions.data ? rows.length : undefined}
        noun="build"
        footer={
          unlisted.length > 0 ? (
            <span>
              Also in use, but not published here: {unlisted.map(([version, count]) => `${version} on ${computers(count)}`).join(', ')}.
            </span>
          ) : null
        }
      >
        {versions.error ? (
          <LoadFailed error={versions.error} onRetry={versions.refresh} className="m-4" />
        ) : versions.loading ? (
          <HrLoader />
        ) : (
          <HrDataList<WindowsAgentVersion>
            rows={rows}
            dense
            frameless
            columns={[
              { header: 'Version', mobile: 'title', cell: (row) => <span className="font-mono font-semibold">{row.version}</span> },
              {
                header: 'State',
                mobile: 'aside',
                cell: (row) => (
                  <StatusBadge status={row.channel} tone={row.channel === 'STABLE' ? 'success' : row.channel === 'WITHDRAWN' ? 'danger' : 'info'}>
                    {row.channel === 'STABLE' ? 'Released' : row.channel === 'WITHDRAWN' ? 'Withdrawn' : 'Beta'}
                  </StatusBadge>
                ),
              },
              { header: 'Rings', mobile: 'detail', cell: (row) => <Value>{ringsInWords(row.rings)}</Value> },
              ...(canSeeFleet
                ? [{ header: 'Computers', align: 'right' as const, mobile: 'detail' as const, cell: (row: WindowsAgentVersion) => <span className="tabular-nums">{fleet.data ? running.byVersion.get(row.version) ?? 0 : '—'}</span> }]
                : []),
              { header: 'Compulsory below', className: 'hidden xl:table-cell', mobile: 'detail', cell: (row) => <Value>{row.minimumSupportedVersion}</Value> },
              { header: 'Published', mobile: 'detail', cell: (row) => <DateTime value={row.publishedAt} /> },
              { header: 'By', className: 'hidden lg:table-cell', mobile: 'detail', cell: (row) => <Value>{row.createdByName}</Value> },
              {
                header: 'SHA-256',
                className: 'hidden 2xl:table-cell',
                mobile: 'detail',
                cell: (row) => (
                  <button type="button" className="inline-flex items-center gap-1.5 rounded font-mono text-xs text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" title={row.packageSha256} aria-label={`Copy the SHA-256 of ${row.version}`} onClick={() => void copyHash(row.packageSha256)}>
                    {row.packageSha256.slice(0, 10)}…
                    <Copy className="h-3 w-3" aria-hidden />
                  </button>
                ),
              },
              {
                header: 'Notes',
                className: 'hidden 2xl:table-cell max-w-[18rem]',
                mobile: 'detail',
                cell: (row) => (
                  <span className="line-clamp-2 text-xs text-muted-foreground" title={row.releaseNotes || undefined}>
                    {row.releaseNotes || '—'}
                  </span>
                ),
              },
              ...(canPublish
                ? [
                    {
                      header: 'Actions',
                      align: 'right' as const,
                      mobile: 'footer' as const,
                      cell: (row: WindowsAgentVersion) =>
                        row.channel === 'WITHDRAWN' ? null : (
                          <span className="flex justify-end gap-1.5">
                            <Button size="sm" variant="outline" className="h-8" disabled={pending} onClick={() => setEditing(row)}>
                              Change rollout
                            </Button>
                            <Button size="sm" variant="ghost" className="h-8 text-destructive" disabled={pending} onClick={() => setWithdrawing(row)}>
                              Withdraw
                            </Button>
                          </span>
                        ),
                    },
                  ]
                : []),
            ]}
            empty={<EmptyRows title="No builds published">Build the installer with windows/SEL.Agent.Installer/build.ps1, then publish it with the SHA-256 the script prints.</EmptyRows>}
          />
        )}
      </TableCard>

      {publishing ? (
        <PublishVersionDialog
          taken={published}
          onClose={() => setPublishing(false)}
          onPublished={() => {
            setPublishing(false);
            versions.refresh();
          }}
        />
      ) : null}

      {editing ? (
        <EditRolloutDialog
          version={editing}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null);
            versions.refresh();
          }}
        />
      ) : null}

      <ConfirmDialog
        open={withdrawing !== null}
        onOpenChange={(open) => !open && setWithdrawing(null)}
        destructive
        title={`Withdraw ${withdrawing?.version ?? 'this build'}?`}
        description="No other computer will be offered it. Computers that already installed it keep it, and it cannot be released again under the same number."
        confirmLabel="Withdraw"
        onConfirm={async () => {
          if (!withdrawing) return;
          const ok = await run(`${withdrawing.version} is withdrawn`, () => withdrawAgentVersion(actor, withdrawing));
          if (!ok) throw new Error('not withdrawn');
          versions.refresh();
        }}
      />
    </div>
  );
}

function RingPicker({ rings, onChange }: { rings: AgentUpdateRing[]; onChange: (rings: AgentUpdateRing[]) => void }) {
  return (
    <fieldset className="space-y-1.5">
      <legend className="text-sm font-medium">Released to</legend>
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
        {RELEASE_RINGS.map((ring) => (
          <label key={ring.value} className={cn('flex cursor-pointer items-start gap-2 rounded-md border p-2.5', rings.includes(ring.value) && 'border-primary/40 bg-primary/5')}>
            <Checkbox className="mt-0.5" checked={rings.includes(ring.value)} onCheckedChange={(checked) => onChange(checked === true ? [...rings, ring.value] : rings.filter((entry) => entry !== ring.value))} />
            <span className="min-w-0 text-sm">
              <span className="block font-medium">{ring.label}</span>
              <span className="block text-xs text-muted-foreground">{ring.help}</span>
            </span>
          </label>
        ))}
      </div>
      {rings.length === 0 ? <Problem>Choose at least one ring, or no computer will be offered this build.</Problem> : null}
    </fieldset>
  );
}

function Problem({ children }: { children?: ReactNode }) {
  return children ? <p className="text-xs text-destructive">{children}</p> : null;
}

/** What "Compulsory below" does, beside both of its boxes. */
const COMPULSORY_TIP =
  'Leave it empty for an ordinary release. With a number here, every computer on something older is offered this build at once — even one that is held, or whose policy has automatic updates off. Meant for security fixes.';

function EditRolloutDialog({ version, onClose, onSaved }: { version: WindowsAgentVersion; onClose: () => void; onSaved: () => void }) {
  const { actor } = useWindowsAgent();
  const { run, pending } = useWindowsAgentAction();
  const [rings, setRings] = useState<AgentUpdateRing[]>(() => (version.rings ?? []).filter((ring) => ring !== 'HELD'));
  const [notes, setNotes] = useState(version.releaseNotes ?? '');
  const [minimum, setMinimum] = useState(version.minimumSupportedVersion ?? '');
  const minimumProblem = minimum && !VERSION.test(minimum) ? 'Three numbers, such as 1.4.2.' : null;
  return (
    <FormDialog
      open
      size="lg"
      onOpenChange={(open) => !open && onClose()}
      title={`Rollout of ${version.version}`}
      submitting={pending}
      submitDisabled={rings.length === 0 || minimumProblem !== null}
      onSubmit={async () => {
        const ok = await run(`Rollout of ${version.version} saved`, () => updateAgentVersion(actor, version, { rings, releaseNotes: notes.trim(), minimumSupportedVersion: minimum || null }));
        if (ok) onSaved();
      }}
    >
      <RingPicker rings={rings} onChange={setRings} />
      <div className="space-y-1.5">
        <div className="flex items-center gap-1.5">
          <Label htmlFor="wa-edit-minimum">Compulsory for anything older than</Label>
          <InfoTip label="About compulsory builds">{COMPULSORY_TIP}</InfoTip>
        </div>
        <Input id="wa-edit-minimum" className="sm:max-w-[12rem]" value={minimum} onChange={(event) => setMinimum(event.target.value.trim())} placeholder="Not compulsory" />
        <Problem>{minimumProblem}</Problem>
      </div>
      <div className="space-y-1.5">
        <Label htmlFor="wa-edit-notes">Release notes</Label>
        <Textarea id="wa-edit-notes" rows={4} value={notes} onChange={(event) => setNotes(event.target.value)} />
      </div>
    </FormDialog>
  );
}

function PublishVersionDialog({ taken, onClose, onPublished }: { taken: ReadonlySet<string>; onClose: () => void; onPublished: () => void }) {
  const { profile } = useCompanyProfile();
  const { actor } = useWindowsAgent();
  const { run, pending } = useWindowsAgentAction();

  const [version, setVersion] = useState('');
  const [packageUrl, setPackageUrl] = useState('');
  const [packageSha256, setPackageSha256] = useState('');
  const [signatureSubject, setSignatureSubject] = useState('');
  const [releaseNotes, setReleaseNotes] = useState('');
  const [sizeMb, setSizeMb] = useState('');
  const [minimum, setMinimum] = useState('');
  const [rings, setRings] = useState<AgentUpdateRing[]>(['PILOT']);

  // Each is empty until something is typed: a form that opens full of red is not read.
  const problems = {
    version: version && !VERSION.test(version) ? 'Three numbers, such as 1.4.2.' : taken.has(version) ? 'This version is already published. Raise the number.' : null,
    url: packageUrl && !/^https:\/\/\S+$/.test(packageUrl) ? 'The address must start with https://.' : null,
    sha: packageSha256 && !SHA256.test(packageSha256) ? `A SHA-256 is 64 characters of 0–9 and a–f. This has ${packageSha256.length}.` : null,
    size: sizeMb && !(Number(sizeMb) > 0) ? 'A size in MB, such as 118.5.' : null,
    minimum: minimum && !VERSION.test(minimum) ? 'Three numbers, such as 1.4.2.' : null,
  };
  const ready = Boolean(version && packageUrl && packageSha256 && signatureSubject.trim()) && rings.length > 0 && Object.values(problems).every((problem) => !problem);

  return (
    <FormDialog
      open
      size="xl"
      onOpenChange={(open) => !open && onClose()}
      title="Publish an agent build"
      submitLabel="Publish"
      submitting={pending}
      submitDisabled={!ready}
      onSubmit={async () => {
        const ok = await run(`${version} is published`, () =>
          publishAgentVersion(actor, {
            version,
            channel: 'STABLE',
            releaseNotes: releaseNotes.trim(),
            packageUrl,
            packageSha256: packageSha256.toLowerCase(),
            signatureSubject: signatureSubject.trim(),
            packageSizeBytes: sizeMb ? Math.round(Number(sizeMb) * 1024 * 1024) : null,
            rings,
            minimumSupportedVersion: minimum || null,
          }),
        );
        if (ok) onPublished();
      }}
    >
      <RingPicker rings={rings} onChange={setRings} />
      <p className="text-xs text-muted-foreground">Start with Pilot alone. Releasing it to more computers later is one change; taking it back off them is not.</p>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <div className="space-y-1.5">
          <Label htmlFor="wa-version">Version</Label>
          <Input id="wa-version" value={version} onChange={(event) => setVersion(event.target.value.trim())} placeholder="1.4.2" />
          <Problem>{problems.version}</Problem>
        </div>
        <div className="space-y-1.5">
          <div className="flex items-center gap-1.5">
            <Label htmlFor="wa-subject">Signed by</Label>
            <InfoTip label="About the signature">The name on the code-signing certificate. An agent refuses an installer signed by anybody else.</InfoTip>
          </div>
          <Input id="wa-subject" value={signatureSubject} onChange={(event) => setSignatureSubject(event.target.value)} placeholder={profile.legalName} />
        </div>
      </div>
      <div className="space-y-1.5">
        <Label htmlFor="wa-url">Address of the installer</Label>
        <Input id="wa-url" value={packageUrl} onChange={(event) => setPackageUrl(event.target.value.trim())} placeholder="https://…/SEL.Agent-1.4.2.msi" />
        <Problem>{problems.url}</Problem>
      </div>
      <div className="space-y-1.5">
        <div className="flex items-center gap-1.5">
          <Label htmlFor="wa-sha">SHA-256</Label>
          <InfoTip label="About the SHA-256">build.ps1 prints it. If it is wrong, every computer refuses the installer and nothing here says so.</InfoTip>
        </div>
        <Input id="wa-sha" value={packageSha256} onChange={(event) => setPackageSha256(event.target.value.trim())} placeholder="Printed by build.ps1" className="font-mono text-xs" />
        <Problem>{problems.sha}</Problem>
      </div>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <div className="space-y-1.5">
          <Label htmlFor="wa-size">Size in MB (optional)</Label>
          <Input id="wa-size" inputMode="decimal" value={sizeMb} onChange={(event) => setSizeMb(event.target.value.trim())} />
          <Problem>{problems.size}</Problem>
        </div>
        <div className="space-y-1.5">
          <div className="flex items-center gap-1.5">
            <Label htmlFor="wa-minimum">Compulsory for anything older than</Label>
            <InfoTip label="About compulsory builds">{COMPULSORY_TIP}</InfoTip>
          </div>
          <Input id="wa-minimum" value={minimum} onChange={(event) => setMinimum(event.target.value.trim())} placeholder="Not compulsory" />
          <Problem>{problems.minimum}</Problem>
        </div>
      </div>
      <div className="space-y-1.5">
        <Label htmlFor="wa-notes">Release notes (optional)</Label>
        <Textarea id="wa-notes" value={releaseNotes} onChange={(event) => setReleaseNotes(event.target.value)} rows={3} />
      </div>
    </FormDialog>
  );
}

/* ════════════════════════════════════════════════════════════════════════════════════════════
 * Audit log (§50)
 * ════════════════════════════════════════════════════════════════════════════════════════════ */

/** Every action in plain words. A `Record`, so a new action cannot be added without its words. */
export const AUDIT_ACTION_LABELS: Record<WindowsAuditAction, string> = {
  DEVICE_REGISTERED: 'Computer enrolled',
  DEVICE_APPROVED: 'Computer approved',
  DEVICE_BLOCKED: 'Computer blocked',
  DEVICE_UNBLOCKED: 'Computer unblocked',
  DEVICE_RETIRED: 'Computer retired',
  DEVICE_RENAMED: 'Computer renamed',
  DEVICE_UPDATED: 'Computer details changed',
  DEVICE_DISABLED: 'Computer switched off in the register',
  DEVICE_MAINTENANCE: 'Computer put in maintenance',
  DEVICE_RESTORED: 'Computer back in service',
  DEVICE_RING_CHANGED: 'Update ring changed',
  DEVICE_SECRET_ROTATED: 'Agent installed again on the computer',
  ASSIGNMENT_ADDED: 'Sign-in access set',
  ASSIGNMENT_REVOKED: 'Sign-in restriction removed',
  FORCE_REAUTH: 'Made to sign in again',
  FORCE_SIGNOUT: 'Signed out by an administrator',
  POLICY_CREATED: 'Policy created',
  POLICY_UPDATED: 'Policy changed',
  POLICY_DELETED: 'Policy deleted',
  APP_CATEGORY_CHANGED: 'Program classified',
  NOTIFICATION_SENT: 'Notification sent',
  NOTIFICATION_CANCELLED: 'Notification cancelled',
  AGENT_VERSION_PUBLISHED: 'Build published',
  AGENT_VERSION_UPDATED: 'Rollout changed',
  AGENT_VERSION_WITHDRAWN: 'Build withdrawn',
  AGENT_UPDATE_TRIGGERED: 'Update ring changed',
  MAINTENANCE_ACCESS_GRANTED: 'Maintenance access opened',
  MAINTENANCE_ACCESS_REVOKED: 'Maintenance access ended',
  MAINTENANCE_ACCESS_EXPIRED: 'Maintenance access ran out',
  DEVICE_SECURITY_TAMPER_DETECTED: 'Security check failed',
  DEVICE_SECURITY_RESTORED: 'Security checks passing again',
  DEVICE_SECURITY_POLICY_UPDATED: 'Security controls changed',
  ENROLLMENT_CODE_CREATED: 'Enrolment code created',
  ENROLLMENT_CODE_DISABLED: 'Enrolment code switched off',
  ENROLLMENT_CODE_ENABLED: 'Enrolment code switched on',
  SETTINGS_UPDATED: 'Module settings changed',
  ATTENDANCE_CORRECTED: 'Attendance corrected',
  CONTACT_SAVED: 'Work contact saved',
  CONTACT_REMOVED: 'Work contact removed',
  SESSION_EDITED: 'Session edited',
  RETENTION_PURGE: 'Old activity deleted',
  AGENT_EXIT_APPROVED: 'Closing the agent approved',
  AGENT_UNINSTALL_APPROVED: 'Removing the agent approved',
  AGENT_SERVICE_STOP_APPROVED: 'Stopping the service approved',
};

const KIND_LABELS: Record<string, string> = {
  device: 'Computer',
  policy: 'Policy',
  notification: 'Notification',
  version: 'Agent build',
  session: 'Session',
  appCatalog: 'Program',
  userAccess: 'Computer access',
  enrollmentCode: 'Enrolment code',
  settings: 'Settings',
  activity: 'Activity records',
  attendance: 'Attendance',
  dailyActivity: 'Attendance',
  contact: 'Work contact',
};

/** A stored constant as words: `HEARTBEAT_TIMEOUT` → "Heartbeat timeout". */
const CONSTANT = /^[A-Z][A-Z0-9]*(_[A-Z0-9]+)*$/;
const constantInWords = (value: string) => value.charAt(0) + value.slice(1).toLowerCase().replaceAll('_', ' ');
const actionLabel = (action: string) => AUDIT_ACTION_LABELS[action as WindowsAuditAction] ?? constantInWords(action);
const kindLabel = (kind: string) => KIND_LABELS[kind] ?? humanizeField(kind);
/** The security job writes its findings as codes; everybody else writes a sentence. */
const reasonText = (reason: string | null): string =>
  reason && reason.split(', ').every((part) => part.length > 3 && CONSTANT.test(part)) ? reason.split(', ').map(constantInWords).join(', ') : reason ?? '';

const IST = new Intl.DateTimeFormat('en-GB', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', hour12: true, timeZone: 'Asia/Kolkata' });
type NameOf = (id: string) => string;
const isMap = (value: unknown): value is Record<string, unknown> => value !== null && typeof value === 'object' && !Array.isArray(value);

/** One recorded value as a person would say it: ids as names, times in the office's clock. */
function inWords(value: unknown, nameOf: NameOf): string {
  if (value === null || value === undefined || value === '') return '—';
  if (typeof value === 'boolean') return value ? 'Yes' : 'No';
  if (typeof value === 'number') return value.toLocaleString('en-IN');
  if (Array.isArray(value)) return value.length ? value.map((item) => inWords(item, nameOf)).join(', ') : 'None';
  if (isMap(value)) {
    const parts = Object.entries(value).filter(([, item]) => item !== null && item !== undefined);
    return parts.length ? parts.map(([key, item]) => `${humanizeField(key)}: ${inWords(item, nameOf)}`).join('; ') : '—';
  }
  const text = String(value);
  if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(text) && !Number.isNaN(Date.parse(text))) return IST.format(new Date(text));
  if (/^\d{4}-\d{2}-\d{2}$/.test(text)) return dayLabel(text);
  if (text.length > 2 && CONSTANT.test(text)) return constantInWords(text);
  return nameOf(text);
}

/** What changed, field by field; fields that stayed the same are counted, not listed. */
function changesIn(log: WindowsAuditLog, nameOf: NameOf): { changes: Record<string, { from: unknown; to: unknown }>; same: number } {
  const { oldValue, newValue } = log;
  if (!isMap(oldValue) && !isMap(newValue)) return { changes: { [kindLabel(log.targetType)]: { from: inWords(oldValue, nameOf), to: inWords(newValue, nameOf) } }, same: 0 };
  const before = isMap(oldValue) ? oldValue : {};
  const after = isMap(newValue) ? newValue : {};
  const changes: Record<string, { from: unknown; to: unknown }> = {};
  let same = 0;
  for (const key of new Set([...Object.keys(before), ...Object.keys(after)])) {
    const [from, to] = [inWords(before[key], nameOf), inWords(after[key], nameOf)];
    if (from === to) same += 1;
    else changes[key] = { from, to };
  }
  return { changes, same };
}

function AuditDetails({ log, nameOf }: { log: WindowsAuditLog; nameOf: NameOf }) {
  const recorded = [log.oldValue, log.newValue].filter((value) => value !== null && value !== undefined);
  const { changes, same } = changesIn(log, nameOf);
  // Only one side was recorded: a "previous value" column of dashes would claim it had been empty.
  const only = recorded.length === 1 ? recorded[0] : null;
  return (
    <div className="space-y-2.5 px-1 py-2 text-sm sm:px-4 sm:py-3">
      {log.reason ? (
        <p>
          <span className="font-semibold">Reason:</span> {reasonText(log.reason)}
        </p>
      ) : null}
      {recorded.length === 0 ? (
        <p className="text-muted-foreground">No values were recorded with this action.</p>
      ) : only !== null ? (
        <div>
          <p className="mb-1.5 text-xs font-semibold text-muted-foreground">{log.newValue === null || log.newValue === undefined ? 'What it was' : 'What was recorded'}</p>
          {isMap(only) ? (
            <dl className="grid grid-cols-1 gap-x-6 gap-y-2 sm:grid-cols-2 lg:grid-cols-3">
              {Object.entries(only).map(([key, value]) => (
                <div key={key} className="min-w-0">
                  <dt className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">{humanizeField(key)}</dt>
                  <dd className="break-words">{inWords(value, nameOf)}</dd>
                </div>
              ))}
            </dl>
          ) : (
            <p className="break-words">{inWords(only, nameOf)}</p>
          )}
        </div>
      ) : Object.keys(changes).length === 0 ? (
        <p className="text-muted-foreground">Saved again without a change.</p>
      ) : (
        <ChangeTable changes={changes} />
      )}
      {same > 0 && only === null ? (
        <p className="text-xs text-muted-foreground">
          {same} other {same === 1 ? 'field' : 'fields'} stayed the same.
        </p>
      ) : null}
      {log.ipAddress ? <p className="text-xs text-muted-foreground">From the address {log.ipAddress}</p> : null}
    </div>
  );
}

const AUDIT_PAGE = 300;
/** The instant a work date begins in India, as the log stores its times. */
const startOfDay = (day: string) => new Date(`${day}T00:00:00+05:30`).toISOString();

export function AuditLogPage() {
  const { viewer, directoryById, loading } = useWindowsAgent();
  const { run, pending } = useWindowsAgentAction();
  const period = usePeriod('30d');
  const [search, setSearch] = useState('');
  const [action, setAction] = useState('all');
  const [person, setPerson] = useState('all');
  const [openId, setOpenId] = useState<string | null>(null);
  /** Pages after the first, for the period they were read for. */
  const [older, setOlder] = useState<{ key: string; rows: WindowsAuditLog[]; done: boolean } | null>(null);
  const [fetchingOlder, setFetchingOlder] = useState(false);
  const [olderError, setOlderError] = useState<string | null>(null);

  const allowed = canViewAudit(viewer);
  const start = startOfDay(period.from);
  const end = startOfDay(addDays(period.to, 1));
  const key = `${start}|${end}`;

  const logs = useWindowsAgentQuery('Loading the audit log', () => fetchAuditLogs(AUDIT_PAGE, end), [end], {
    enabled: allowed && !loading,
  });
  const devices = useWindowsAgentQuery('Loading devices', fetchDevices, [], {
    // To name the computers in an access change, on screen and in the export.
    enabled: allowed && !loading && canViewDevices(viewer),
  });

  const { read, complete } = useMemo(() => {
    const first = logs.data ?? [];
    const more = older?.key === key ? older : null;
    const everything = [...first, ...(more?.rows ?? [])];
    const last = everything[everything.length - 1];
    return {
      read: everything,
      complete: first.length < AUDIT_PAGE || Boolean(more?.done) || (last !== undefined && last.at < start),
    };
  }, [logs.data, older, key, start]);

  const inPeriod = useMemo(() => read.filter((row) => row.at >= start), [read, start]);
  const actions = useMemo(() => [...new Set(inPeriod.map((row) => row.action))].sort((left, right) => actionLabel(left).localeCompare(actionLabel(right))), [inPeriod]);
  const people = useMemo(() => [...new Map(inPeriod.map((row) => [row.actorId, row.actorName || row.actorId]))].sort((left, right) => left[1].localeCompare(right[1])), [inPeriod]);

  const rows = useMemo(() => {
    const needle = search.trim().toLowerCase();
    return inPeriod.filter(
      (row) =>
        (action === 'all' || row.action === action) &&
        (person === 'all' || row.actorId === person) &&
        (!needle || [actionLabel(row.action), row.actorName, row.targetLabel, row.reason].some((text) => (text ?? '').toLowerCase().includes(needle))),
    );
  }, [inPeriod, action, person, search]);

  const nameOf = useMemo<NameOf>(() => {
    const names = new Map((devices.data ?? []).map((device) => [device.id, device.deviceName]));
    return (id) => directoryById.get(id)?.name ?? names.get(id) ?? id;
  }, [devices.data, directoryById]);

  if (loading) return <HrLoader label="Loading the audit log" />;
  if (!allowed) return <HrAccessDenied what="the Windows Agent audit log" />;

  const loadOlder = async () => {
    const last = read[read.length - 1];
    if (!last) return;
    setFetchingOlder(true);
    setOlderError(null);
    try {
      // `~` sorts after the time itself, so rows written in the same instant as the last one are
      // asked for again rather than skipped; the ones already here are dropped by id.
      const page = await fetchAuditLogs(AUDIT_PAGE, `${last.at}~`);
      const known = new Set(read.map((row) => row.id));
      const fresh = page.filter((row) => !known.has(row.id));
      setOlder((current) => ({ key, rows: [...(current?.key === key ? current.rows : []), ...fresh], done: page.length < AUDIT_PAGE || fresh.length === 0 }));
    } catch (error) {
      setOlderError(explainFailure(error));
    } finally {
      setFetchingOlder(false);
    }
  };

  const exportExcel = () =>
    run('The Excel file is ready', () =>
      exportRegister({
        file: `windows-agent-audit-log-${period.from}-to-${period.to}`,
        title: 'Windows Agent audit log',
        columns: [
          { header: 'When', key: 'when', width: 20, numFmt: EXCEL_TIME },
          { header: 'Action', key: 'action', width: 32 },
          { header: 'By', key: 'by', width: 24 },
          { header: 'Target', key: 'target', width: 30 },
          { header: 'Kind', key: 'kind', width: 18 },
          { header: 'Reason', key: 'reason', width: 40 },
          { header: 'Before', key: 'before', width: 40 },
          { header: 'After', key: 'after', width: 40 },
        ],
        rows: rows.map((row) => ({
          when: excelTime(row.at),
          action: actionLabel(row.action),
          by: row.actorName,
          target: row.targetLabel,
          kind: kindLabel(row.targetType),
          reason: reasonText(row.reason),
          before: inWords(row.oldValue, nameOf),
          after: inWords(row.newValue, nameOf),
        })),
        covers: {
          Period: `${dayLabel(period.from)} to ${dayLabel(period.to)}`,
          Action: action === 'all' ? 'All' : actionLabel(action),
          Person: person === 'all' ? 'Everybody' : people.find(([id]) => id === person)?.[1] ?? person,
          Search: search.trim() || 'None',
        },
        madeBy: viewer.userName,
        note: complete ? undefined : 'Older entries of this period had not been loaded, and are not in this file.',
      }),
    );

  return (
    <div className="space-y-5">
      <AgentHeader title="Audit log" icon={ScrollText} />

      <TableCard
        title="What administrators did"
        icon={ScrollText}
        description="Every administrative action in this module, and what the system did by itself. Entries can be added and never changed or removed. Open a row to see the values before and after."
        descriptionAs="info"
        count={logs.data ? rows.length : undefined}
        total={logs.data ? inPeriod.length : undefined}
        toolbar={
          <FilterBar
            search={{ value: search, onChange: setSearch, placeholder: 'Search action, person, target or reason', className: 'sm:w-72' }}
            activeCount={(action === 'all' ? 0 : 1) + (person === 'all' ? 0 : 1) + (period.preset === '30d' ? 0 : 1)}
            onClear={() => {
              setSearch('');
              setAction('all');
              setPerson('all');
              period.setPreset('30d');
            }}
            actions={
              canExport(viewer, WINDOWS_AGENT_RESOURCES.audit) ? (
                <Button variant="outline" size="sm" onClick={exportExcel} disabled={!rows.length || pending}>
                  <Download className="mr-2 h-4 w-4" aria-hidden />
                  Export
                </Button>
              ) : null
            }
          >
            <PeriodFilter period={period} />
            <Select value={action} onValueChange={setAction}>
              <SelectTrigger aria-label="Action" className="text-left">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All actions</SelectItem>
                {action !== 'all' && !actions.includes(action as WindowsAuditAction) ? <SelectItem value={action}>{actionLabel(action)}</SelectItem> : null}
                {actions.map((entry) => (
                  <SelectItem key={entry} value={entry}>
                    {actionLabel(entry)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <Select value={person} onValueChange={setPerson}>
              <SelectTrigger aria-label="Person" className="text-left">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">Everybody</SelectItem>
                {person !== 'all' && !people.some(([id]) => id === person) ? <SelectItem value={person}>{nameOf(person)}</SelectItem> : null}
                {people.map(([id, name]) => (
                  <SelectItem key={id} value={id}>
                    {name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </FilterBar>
        }
        footer={
          logs.data && !complete ? (
            <div className="flex flex-wrap items-center gap-2">
              <Button type="button" size="sm" variant="outline" onClick={() => void loadOlder()} disabled={fetchingOlder}>
                {fetchingOlder ? 'Loading…' : 'Load older'}
              </Button>
              <span className={cn(olderError && 'text-destructive')} role={olderError ? 'alert' : undefined}>
                {olderError ?? 'This period has older entries. Filters and the export cover only what is loaded.'}
              </span>
            </div>
          ) : null
        }
      >
        {logs.error ? (
          <LoadFailed error={logs.error} onRetry={logs.refresh} className="m-4" />
        ) : logs.loading ? (
          <HrLoader />
        ) : (
          <HrDataList<WindowsAuditLog>
            rows={rows}
            dense
            frameless
            onRowClick={(row) => setOpenId((current) => (current === row.id ? null : row.id))}
            expandedId={openId}
            renderExpanded={(row) => <AuditDetails log={row} nameOf={nameOf} />}
            columns={[
              { header: 'When', mobile: 'detail', cell: (row) => <DateTime value={row.at} /> },
              {
                header: 'Action',
                mobile: 'title',
                cell: (row) => (
                  // The row opens on a click; this is the same thing for a keyboard.
                  <button
                    type="button"
                    className="rounded text-left font-medium hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    aria-expanded={openId === row.id}
                    onClick={(event) => {
                      event.stopPropagation();
                      setOpenId((current) => (current === row.id ? null : row.id));
                    }}
                  >
                    {actionLabel(row.action)}
                  </button>
                ),
              },
              { header: 'By', mobile: 'detail', cell: (row) => <Value>{row.actorName}</Value> },
              { header: 'Target', mobile: 'detail', cell: (row) => <Value>{row.targetLabel}</Value> },
              { header: 'Kind', className: 'hidden md:table-cell', mobile: 'detail', cell: (row) => <span className="text-muted-foreground">{kindLabel(row.targetType)}</span> },
              {
                header: 'Reason',
                className: 'hidden lg:table-cell max-w-[22rem]',
                mobile: 'detail',
                cell: (row) => (
                  <span className="block truncate text-muted-foreground" title={reasonText(row.reason) || undefined}>
                    {reasonText(row.reason) || '—'}
                  </span>
                ),
              },
            ]}
            empty={
              inPeriod.length === 0 ? (
                <EmptyRows title="Nothing was done in this period">Administrative actions appear here as they happen.</EmptyRows>
              ) : (
                <EmptyRows title="No entry matches these filters" />
              )
            }
          />
        )}
      </TableCard>
    </div>
  );
}
